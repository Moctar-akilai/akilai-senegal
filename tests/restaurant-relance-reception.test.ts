import { describe, expect, it, vi } from "vitest";
import { BaseMemoire, rpcMouvementCredits } from "./base-memoire";
import { traiterPaiementsEnAttente } from "@/lib/restaurant/paiements/suivi-paiements";
import { instantRappelPaiement, texteRappelPaiement } from "@/lib/restaurant/paiements/paiements-commun";
import { lireReglagesPaiement, REGLAGES_DEFAUT, validerPaiement } from "@/lib/restaurant/commandes-commun";
import { lireReponseReception, traiterAvis } from "@/lib/restaurant/fidelisation";
import { instantReception, lireFidelisation, signaleProbleme, validerFidelisation } from "@/lib/restaurant/fidelisation-commun";
import { texteMessageSuivi, validerMessagesSuivi } from "@/lib/restaurant/suivi-messages-commun";

// Suite du test réel du 23/12 à 19:36 : relance du lien de paiement
// (Réglages → Paiement) et message de bonne réception (Fidélisation).

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CMD = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const PAI = "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0";
const T = new Date("2026-12-23T18:00:00Z");
const LIEN = "https://g.page/r/CabcdEFGH123/review";
const min = (m: number) => new Date(T.getTime() + m * 60_000);
const ilYa = (m: number) => new Date(T.getTime() - m * 60_000).toISOString();

function base(p: { experience?: Record<string, unknown>; fidelisation?: Record<string, unknown>; paiement?: Record<string, unknown>; dernierEntrant?: string } = {}) {
  const b = new BaseMemoire({ restaurant_avis: [{ colonnes: ["commande_id"] }] }, { appliquer_mouvement_credits: rpcMouvementCredits });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: CA, dernier_entrant_le: p.dernierEntrant ?? T.toISOString(), statut: "ouvert", ia_active: true, ia_pause_raison: null, ia_pause_le: null });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa", telephone: "+221770000001" });
  b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+221330000000", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
  b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar" });
  b.inserer("restaurant_etablissements", {
    id: E,
    gestionnaire_id: G,
    nom: "Chez Awa",
    devise: "XOF",
    experience: p.experience ?? { ton: "tutoiement" },
    fidelisation: p.fidelisation ?? {},
    paiement: p.paiement ?? {},
    livraison: { delai_minutes: 30 },
    channel_account_id: CA,
  });
  return b;
}

const envois = () => {
  const appels: { corps?: string; contentSid?: string; contentVariables?: Record<string, string> }[] = [];
  const envoyer = vi.fn(async (_c: unknown, p: { corps?: string; contentSid?: string; contentVariables?: Record<string, string> }) => {
    appels.push(p);
    return { sid: `SM${appels.length}`, status: "queued" } as never;
  });
  return { appels, envoyer };
};

// --- 4. Relance du paiement -------------------------------------------------------------

function commandeEnAttente(b: BaseMemoire, statut = "attente_paiement", obligatoire = true) {
  b.inserer("restaurant_commandes", { id: CMD, gestionnaire_id: G, etablissement_id: E, numero: 4, conversation_id: CONV, contact_id: CONTACT, statut, paiement_statut: "a_payer", paiement_mode: "en_ligne", mode: "livraison", devise: "XOF", total: 6000, articles: [], suivi_client: {}, created_at: T.toISOString() });
  b.inserer("restaurant_paiements", {
    id: PAI,
    gestionnaire_id: G,
    etablissement_id: E,
    commande_id: CMD,
    compte_id: null,
    fournisseur: "paydunya",
    mode_test: true,
    obligatoire,
    montant: 6000,
    devise: "XOF",
    statut: "en_attente",
    reference_externe: "tok_1",
    url: "https://paydunya.com/checkout/invoice/tok_1",
    expire_le: min(30).toISOString(),
    rappel_envoye_le: null,
    derniere_verification_le: null,
    created_at: T.toISOString(),
  });
}

describe("4. Relance d'un lien de paiement non payé", () => {
  it("réglage : 10 minutes par défaut, choisi dans une liste, toujours avant l'expiration du lien", () => {
    expect(lireReglagesPaiement({}).rappel_minutes).toBe(10);
    expect(REGLAGES_DEFAUT.paiement.rappel_minutes).toBe(10);
    expect(validerPaiement({ sur_place: true, delai_lien_minutes: 30, rappel_minutes: 15 })).toMatchObject({ rappel_minutes: 15 });
    expect(validerPaiement({ delai_lien_minutes: 15, rappel_minutes: 15 })).toMatch(/avant l'expiration/);
    expect(validerPaiement({ delai_lien_minutes: 30, rappel_minutes: 7 })).toMatch(/relance/);
    expect(instantRappelPaiement(T.toISOString(), min(30).toISOString(), 10)).toBe(min(10).getTime());
    expect(instantRappelPaiement(T.toISOString(), min(15).toISOString(), 20)).toBe(min(13).getTime());
  });

  it("10 min après la validation : un seul message avec le bouton « Payer », au ton de l'établissement", async () => {
    const b = base();
    commandeEnAttente(b);
    const e = envois();
    const deps = { envoyer: e.envoyer as never, creerContenu: (async () => "HXpayer") as never };
    expect((await traiterPaiementsEnAttente(b.client(), { ...deps, maintenant: () => min(9) })).rappels).toBe(0);
    expect((await traiterPaiementsEnAttente(b.client(), { ...deps, maintenant: () => min(10) })).rappels).toBe(1);
    expect(e.appels).toHaveLength(1);
    expect(e.appels[0].contentSid).toBe("HXpayer");
    expect(e.appels[0].contentVariables?.["2"]).toBe(PAI);
    expect(e.appels[0].contentVariables?.["1"]).toMatch(/^Ta commande #004 \(6.000 F CFA\) n'est pas encore payée, donc rien n'est parti en cuisine\. Elle t'attend quand tu veux ! Touche « Payer » ci-dessous/);
    expect(b.table("restaurant_paiements")[0].rappel_envoye_le).toBe(min(10).toISOString());
    // Une seule fois.
    expect((await traiterPaiementsEnAttente(b.client(), { ...deps, maintenant: () => min(20) })).rappels).toBe(0);
    expect(e.appels).toHaveLength(1);
  });

  it("paiement en ligne au choix (commande déjà en cuisine) : relancé aussi ; délai réglé à 20 min", async () => {
    const b = base({ paiement: { delai_lien_minutes: 30, rappel_minutes: 20 }, experience: { ton: "vouvoiement" } });
    commandeEnAttente(b, "acceptee", false);
    const e = envois();
    const deps = { envoyer: e.envoyer as never, creerContenu: (async () => "HXpayer") as never };
    expect((await traiterPaiementsEnAttente(b.client(), { ...deps, maintenant: () => min(15) })).rappels).toBe(0);
    expect((await traiterPaiementsEnAttente(b.client(), { ...deps, maintenant: () => min(20) })).rappels).toBe(1);
    expect(e.appels[0].contentVariables?.["1"]).toMatch(/^Petit rappel : le paiement en ligne de votre commande #004 .* n'est pas encore fait\. Touchez « Payer »/);
  });

  it("bouton refusé par Twilio : repli en texte avec le lien ; commande annulée : pas de relance", async () => {
    const b = base();
    commandeEnAttente(b);
    const e = envois();
    await traiterPaiementsEnAttente(b.client(), { envoyer: e.envoyer as never, creerContenu: (async () => Promise.reject(new Error("refus"))) as never, maintenant: () => min(10) } as never);
    expect(e.appels).toHaveLength(1);
    expect(e.appels[0].contentSid).toBeUndefined();
    expect(e.appels[0].corps).toContain(`/api/restaurant/payer/${PAI}`);

    const annulee = base();
    commandeEnAttente(annulee, "annulee");
    const e2 = envois();
    expect((await traiterPaiementsEnAttente(annulee.client(), { envoyer: e2.envoyer as never, maintenant: () => min(10) })).rappels).toBe(0);
    expect(e2.envoyer).not.toHaveBeenCalled();
    expect(texteRappelPaiement({ numero: "#004", montant: "6 000 F CFA", jusqua: "18:30", obligatoire: true, tutoiement: true })).not.toContain("http");
  });
});

// --- 5. Message de bonne réception -------------------------------------------------------

const receptionActive = { avis: { actif: true, lien: LIEN, delai_minutes: 60 }, reception: { actif: true, delai_minutes: 20 } };

function commande(b: BaseMemoire, p: Record<string, unknown> = {}) {
  b.inserer("restaurant_commandes", {
    id: CMD,
    gestionnaire_id: G,
    etablissement_id: E,
    numero: 4,
    conversation_id: CONV,
    contact_id: CONTACT,
    canal: "whatsapp",
    statut: "terminee",
    mode: "livraison",
    articles: [],
    devise: "XOF",
    total: 6000,
    paiement_statut: "a_payer",
    created_at: ilYa(90),
    terminee_le: ilYa(25),
    pret_estime_le: ilYa(70),
    livraison_arrivee_eta: null,
    reclamation_le: null,
    ...p,
  });
}

describe("5. Message de bonne réception", () => {
  it("réglages : désactivé par défaut, 20 minutes, entre 10 minutes et 24 heures ; texte personnalisable avec {lien_avis}", () => {
    expect(lireFidelisation({}).reception).toEqual({ actif: false, delai_minutes: 20 });
    expect(validerFidelisation({ reception: { actif: true, delai_minutes: 5 } }, "XOF")).toMatch(/entre 10 minutes/);
    expect(validerFidelisation({ reception: { actif: true, delai_minutes: 30 } }, "XOF")).toMatchObject({ reception: { actif: true, delai_minutes: 30 } });
    expect(validerMessagesSuivi({ reception: "Tout va bien ? Avis : {lien_avis}" })).toEqual({ reception: "Tout va bien ? Avis : {lien_avis}" });
  });

  it("20 min après « terminée » : un seul message, identique pour tous, au ton de l'établissement, avec le lien d'avis suivi", async () => {
    const b = base({ fidelisation: receptionActive });
    commande(b);
    const e = envois();
    const r = await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => T });
    expect(r.receptions).toBe(1);
    const a = b.table("restaurant_avis")[0];
    expect(a).toMatchObject({ nature: "reception", statut: "envoye", moyen: "session", conversation_id: CONV });
    expect(e.appels[0].corps).toBe(
      `Ta commande est bien arrivée ? 😊 S'il y a le moindre souci, réponds-moi ici et on s'en occupe. Et si tu t'es régalé, ton avis nous aide beaucoup : https://app.akilai.sn/api/restaurant/avis/${a.jeton}`
    );
    expect(e.appels[0].corps).not.toMatch(/satisfait|note|étoile|remise|code|offert|cadeau/i);
    // Une fois par commande.
    await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => min(30) });
    expect(e.envoyer).toHaveBeenCalledTimes(1);
  });

  it("pas encore 20 min : rien ; jamais passée en terminée : 20 min après l'heure d'arrivée estimée", async () => {
    const tot = base({ fidelisation: receptionActive });
    commande(tot, { terminee_le: ilYa(10) });
    const e = envois();
    expect((await traiterAvis(tot.client(), { envoyer: e.envoyer as never, maintenant: () => T })).receptions).toBe(0);

    const jamais = base({ fidelisation: receptionActive });
    // Prête à T-60, livraison 30 min → arrivée estimée T-30 ; +20 min → due.
    commande(jamais, { statut: "en_livraison", terminee_le: null, pret_estime_le: ilYa(60) });
    const e2 = envois();
    expect((await traiterAvis(jamais.client(), { envoyer: e2.envoyer as never, maintenant: () => T })).receptions).toBe(1);
    expect(instantReception({ statut: "en_livraison", terminee_le: null, mode: "livraison", created_at: ilYa(90), pret_estime_le: ilYa(60), livraison_arrivee_eta: ilYa(5), reclamation_le: null, contact_id: CONTACT }, { actif: true, delai_minutes: 20 }, 30)).toBe(min(15).getTime());
  });

  it("sans lien d'avis, ou avis demandé il y a moins de 30 jours : le message part sans la dernière phrase", async () => {
    const sansLien = base({ fidelisation: { reception: { actif: true, delai_minutes: 20 } }, experience: { ton: "vouvoiement" } });
    commande(sansLien, { mode: "a_emporter" });
    const e = envois();
    await traiterAvis(sansLien.client(), { envoyer: e.envoyer as never, maintenant: () => T });
    expect(e.appels[0].corps).toBe("Tout s'est bien passé avec votre commande ? 😊 S'il y a le moindre souci, répondez-moi ici et nous nous en occupons.");
    expect(sansLien.table("restaurant_avis")[0].jeton ?? null).toBeNull();

    const recent = base({ fidelisation: receptionActive });
    recent.inserer("restaurant_avis", { gestionnaire_id: G, etablissement_id: E, commande_id: "autre", contact_id: CONTACT, statut: "envoye", envoye_le: new Date(T.getTime() - 10 * 86_400_000).toISOString(), jeton: "x".repeat(24) });
    commande(recent);
    const e2 = envois();
    await traiterAvis(recent.client(), { envoyer: e2.envoyer as never, maintenant: () => T });
    expect(e2.appels[0].corps).not.toContain("avis");
  });

  it("jamais après un refus, une annulation ou une réclamation", async () => {
    for (const p of [{ statut: "refusee" }, { statut: "annulee" }, { reclamation_le: ilYa(30) }]) {
      const b = base({ fidelisation: receptionActive });
      commande(b, p);
      const e = envois();
      await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => T });
      expect(e.envoyer).not.toHaveBeenCalled();
    }
  });

  it("texte personnalisé (Réglages → Expérience → Messages de suivi) ; sans lien, sa phrase avec {lien_avis} est retirée", () => {
    const perso = { reception: "Alors, c'était bon ? Dis-moi s'il y a un souci. Ton avis compte : {lien_avis}" };
    expect(texteMessageSuivi("reception", { numero: "#004", mode: "livraison", heure: null, lienAvis: LIEN }, { tutoiement: true, perso })).toBe(`Alors, c'était bon ? Dis-moi s'il y a un souci. Ton avis compte : ${LIEN}`);
    expect(texteMessageSuivi("reception", { numero: "#004", mode: "livraison", heure: null, lienAvis: null }, { tutoiement: true, perso })).toBe("Alors, c'était bon ? Dis-moi s'il y a un souci.");
  });

  it("réponse avec un problème : commande « Réclamation » (suite dans tests/restaurant-reclamations) ; réponse positive : rien", async () => {
    expect(signaleProbleme("Il manque la boisson")).toBe(true);
    expect(signaleProbleme("c'était froid")).toBe(true);
    expect(signaleProbleme("toujours pas reçu")).toBe(true);
    expect(signaleProbleme("Oui super merci, pas de souci")).toBe(false);
    expect(signaleProbleme("Tout était parfait 😋")).toBe(false);
    expect(signaleProbleme("Tout était parfait mais il manque la sauce")).toBe(true);

    const b = base({ fidelisation: receptionActive });
    commande(b);
    const e = envois();
    await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => T });
    expect(await lireReponseReception(b.client(), { gestionnaireId: G, conversationId: CONV, texte: "Oui merci, c'était top", maintenant: min(5) })).toBeNull();
    expect(b.table("restaurant_avis")[0]).toMatchObject({ reponse_le: min(5).toISOString(), probleme_signale: false });

    const b2 = base({ fidelisation: receptionActive });
    commande(b2);
    await traiterAvis(b2.client(), { envoyer: envois().envoyer as never, maintenant: () => T });
    const r = await lireReponseReception(b2.client(), { gestionnaireId: G, conversationId: CONV, texte: "Il manque la boisson", maintenant: min(5) });
    expect(r).toEqual({ commandeId: CMD, numero: "#004", tutoiement: true });
    expect(b2.table("restaurant_commandes")[0].reclamation_le).toBe(min(5).toISOString());
    // La suite (équipe, mixte, geste) est décidée par reclamations.ts (migration 060).
    expect(b2.table("notifications").some((n) => n.type === "reclamation_commande")).toBe(false);
    // Une seule fois : la réponse suivante n'est plus lue.
    expect(await lireReponseReception(b2.client(), { gestionnaireId: G, conversationId: CONV, texte: "et c'était froid", maintenant: min(6) })).toBeNull();
  });
});
