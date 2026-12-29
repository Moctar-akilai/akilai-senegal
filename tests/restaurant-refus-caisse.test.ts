import { describe, expect, it, vi } from "vitest";
import { messagePaiementRecu } from "@/lib/restaurant/paiements/suivi-paiements";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { BaseMemoire } from "./base-memoire";
import { traiterMiseAJourCaisse } from "@/lib/restaurant/hubrise/commandes-caisse";
import { appliquerStatutCaisse, lireCommande, refuserCommande } from "@/lib/restaurant/commandes";
import { classerMotifRefus, messageSuivi, motifDepuisCaisse, phraseReouverture } from "@/lib/restaurant/commandes-commun";
import { CORPS_MODELES_SUIVI, texteMessageSuivi, TYPES_MESSAGES_SUIVI, messageSuiviParDefaut } from "@/lib/restaurant/suivi-messages-commun";
import { texteAllergieClient } from "@/lib/restaurant/allergie-commande-commun";
import { texteDemandeAvis, modeleRelance } from "@/lib/restaurant/fidelisation-commun";

// Test HubRise avec OrderLine, commande #020 (29/12) : « cancelled » de la
// caisse = décision du restaurant (commande refusée, client prévenu,
// remboursement automatique) ; « rejected » = refus du restaurant aussi
// (bouton « Rejetée » d'OrderLine, test #021). Refus par motif à la première personne.

// Messages interactifs : on enregistre le bouton demandé (le contenu Twilio
// n'est pas créé dans les tests).
const interactifsEnvoyes = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/restaurant/interactifs", async (original) => {
  const m = await original<typeof import("@/lib/restaurant/interactifs")>();
  return {
    ...m,
    envoyerInteractifWhatsApp: async (_s: unknown, entree: { interactif: unknown; corps: string }, deps: { envoyer?: (a: unknown, b: unknown) => Promise<unknown> }) => {
      interactifsEnvoyes.push(entree.interactif);
      return deps.envoyer?.(null, { corps: entree.corps, interactif: entree.interactif });
    },
  };
});

process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const T = new Date("2026-12-29T19:16:00Z"); // 20:16 à Paris

const ARTICLES = [{ type: "produit", ref_id: "p1", nom: "Burger Royal", quantite: 1, prix_unitaire: 12, options: [], total: 12 }];

function base(c: Record<string, unknown> = {}, opts: { paiement?: boolean } = {}) {
  const b = new BaseMemoire({});
  b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Europe/Paris" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "EUR", modes: ["livraison", "a_emporter"], livraison: { delai_minutes: 30 }, delai_acceptation_minutes: 10, preparation_minutes: 20, fuseau_horaire: "Europe/Paris" });
  b.inserer("restaurant_hubrise", { id: "h1", gestionnaire_id: G, etablissement_id: E, statut: "connecte", envoyer_commandes: true, location_id: "loc-1", jeton_chiffre: chiffrerCleApi("jeton") });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: CA, dernier_entrant_le: new Date(T.getTime() - 5 * 60_000).toISOString(), statut: "ouvert", ia_active: true });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Mohamed Diallo", telephone: "+33600000001" });
  b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33100000000", twilio_sous_compte_sid: "AC" + "1".repeat(32), statut: "en_ligne", numero_interne: false });
  b.inserer("restaurant_commandes", {
    id: ID, gestionnaire_id: G, etablissement_id: E, numero: 20, conversation_id: CONV, contact_id: CONTACT, canal: "whatsapp",
    statut: "nouvelle", mode: "a_emporter", articles: ARTICLES, devise: "EUR", sous_total: 12, frais_livraison: 0, total: 12,
    paiement_mode: "livraison", paiement_statut: "a_payer", suivi_client: {}, hubrise_statut: "envoyee", hubrise_order_id: "ord-1", recue_le: T.toISOString(),
    ...c,
  });
  if (opts.paiement) {
    b.inserer("restaurant_comptes_paiement", { id: "cp1", gestionnaire_id: G, etablissement_id: E, fournisseur: "stripe", mode_test: true, cles_chiffrees: chiffrerCleApi(JSON.stringify({ cle: "rk_test_x" })), statut: "connecte" });
    b.inserer("restaurant_paiements", { id: "pa1", gestionnaire_id: G, commande_id: ID, compte_id: "cp1", fournisseur: "stripe", reference_externe: "cs_test_1", montant: 12, statut: "payee", payee_le: T.toISOString() });
  }
  return b;
}
const ligne = (b: BaseMemoire) => b.table("restaurant_commandes")[0];
const commande = (b: BaseMemoire) => ({ ...lireCommande(ligne(b)), gestionnaire_id: G });

function envois() {
  const textes: string[] = [];
  const interactifs: unknown[] = [];
  const envoyer = vi.fn(async (_c: unknown, p: { corps?: string; interactif?: unknown }) => {
    textes.push(p.corps ?? "");
    if (p.interactif) interactifs.push(p.interactif);
    return { sid: `SM${textes.length}`, status: "queued" } as never;
  });
  return { textes, interactifs, envoyer };
}

// Stripe simulé : session → payment_intent → remboursement.
function stripe(ok = true) {
  const appels: { url: string; methode: string; idempotence: string | null }[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    appels.push({ url, methode: init?.method ?? "GET", idempotence: h.get("Idempotency-Key") });
    if (url.includes("/checkout/sessions/")) return new Response(JSON.stringify({ id: "cs_test_1", payment_intent: "pi_1" }), { status: 200 });
    if (url.includes("/refunds")) return ok ? new Response(JSON.stringify({ id: "re_1" }), { status: 200 }) : new Response(JSON.stringify({ error: { message: "forbidden" } }), { status: 403 });
    return new Response("{}", { status: 404 });
  });
  return { fetch, appels };
}

describe("Caisse : « cancelled » = décision du restaurant", () => {
  it("annulée dans OrderLine : commande refusée, client prévenu à la première personne, sans parler de caisse", async () => {
    const b = base();
    const e = envois();
    const appliquer = (c: never, cible: never, details: never) => appliquerStatutCaisse(b.client(), c, cible, details, { envoyer: e.envoyer as never, maintenant: () => T });
    const r = await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "cancelled" } }, appliquer as never);
    expect(r).toBe("refusee");
    expect(ligne(b)).toMatchObject({ statut: "refusee", motif_refus: "Annulée dans la caisse", motif_refus_type: "libre" });
    expect(e.textes).toEqual(["Désolé Mohamed, je ne peux pas prendre ta commande #020 cette fois-ci 😔"]);
  });

  it("motif écrit dans la caisse (seller_notes) : rupture d'un plat de la commande → message de rupture avec le bouton du menu", async () => {
    const b = base();
    const e = envois();
    const appliquer = (c: never, cible: never, details: never) => appliquerStatutCaisse(b.client(), c, cible, details, { envoyer: e.envoyer as never, maintenant: () => T });
    await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "cancelled", seller_notes: "Plus de burger royal" } }, appliquer as never);
    expect(ligne(b)).toMatchObject({ statut: "refusee", motif_refus_type: "rupture", motif_refus_produit: "Burger Royal" });
    expect(e.textes[0]).toBe("Désolé Mohamed, je n'ai plus de Burger Royal ce soir 😔 Tu veux que je te propose autre chose ?");
    expect(interactifsEnvoyes.at(-1)).toEqual({ type: "boutons", boutons: [{ id: "MENU", titre: "Voir le menu" }] });
  });

  it("payée en ligne : remboursement automatique (Stripe, idempotent) et mention dans le message", async () => {
    const b = base({ paiement_mode: "en_ligne", paiement_statut: "payee", paiement_fournisseur: "stripe" }, { paiement: true });
    const e = envois();
    const s = stripe();
    const appliquer = (c: never, cible: never, details: never) => appliquerStatutCaisse(b.client(), c, cible, details, { envoyer: e.envoyer as never, paiements: { fetch: s.fetch as never }, maintenant: () => T });
    await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "cancelled" } }, appliquer as never);
    expect(ligne(b)).toMatchObject({ statut: "refusee", paiement_statut: "remboursee", remboursement: { automatique: true, reference: "re_1" } });
    expect(s.appels.find((a) => a.url.includes("/refunds"))?.idempotence).toBe(`akilai-remboursement-${ID}`);
    expect(e.textes[0]).toBe("Désolé Mohamed, je ne peux pas prendre ta commande #020 cette fois-ci 😔 Je te rembourse ton paiement : le remboursement est en cours.");
    expect(b.table("notifications").some((n) => n.type === "commande_a_rembourser")).toBe(false);
  });

  it("remboursement refusé par Stripe : « À rembourser » + notification avec la raison", async () => {
    const b = base({ paiement_mode: "en_ligne", paiement_statut: "payee", paiement_fournisseur: "stripe" }, { paiement: true });
    const s = stripe(false);
    await appliquerStatutCaisse(b.client(), commande(b) as never, "refusee", { confirmedTime: null, motif: null }, { envoyer: envois().envoyer as never, paiements: { fetch: s.fetch as never }, maintenant: () => T });
    expect(ligne(b)).toMatchObject({ paiement_statut: "a_rembourser", remboursement: { automatique: false } });
    const n = b.table("notifications").find((x) => x.type === "commande_a_rembourser");
    expect(n?.message).toMatch(/Refunds/);
  });
});

describe("Caisse : « rejected » = refus du restaurant (bouton « Rejetée » d'OrderLine)", () => {
  const rejeter = async (new_state: Record<string, unknown>, c: Record<string, unknown> = {}) => {
    const b = base(c);
    const e = envois();
    const appliquer = (x: never, cible: never, details: never) => appliquerStatutCaisse(b.client(), x, cible, details, { envoyer: e.envoyer as never, maintenant: () => T });
    const r = await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "rejected", ...new_state } }, appliquer as never);
    return { b, e, r };
  };

  it("rejeu de #021 (charge réelle : ni seller_notes ni champ personnalisé) : refusée, message libre à la première personne", async () => {
    const { b, e, r } = await rejeter({ seller_notes: null, custom_fields: {} });
    expect(r).toBe("refusee");
    expect(ligne(b)).toMatchObject({ statut: "refusee", motif_refus_type: "libre" });
    expect(e.textes).toEqual(["Désolé Mohamed, je ne peux pas prendre ta commande #020 cette fois-ci 😔"]);
    expect(b.table("notifications").some((n) => n.type === "caisse_erreur")).toBe(false);
  });

  it("cause de la convention EPOS (custom_fields.epos.rejection.cause) : affluence", async () => {
    const { e } = await rejeter({ custom_fields: { epos: { rejection: { cause: "Trop de commandes en ce moment" } } } });
    expect(e.textes[0]).toBe("Désolé Mohamed, je ne peux pas prendre ta commande #020 tout de suite : j'ai trop de commandes en ce moment 😔 Tu peux réessayer d'ici une trentaine de minutes.");
  });

  it("commande acceptée puis rejetée, message dans un champ personnalisé : rupture avec le bouton du menu", async () => {
    const { b, e } = await rejeter({ custom_fields: { orderline: { customer_message: "Désolé, plus de burger royal" } } }, { statut: "acceptee", acceptee_le: T.toISOString() });
    expect(ligne(b)).toMatchObject({ statut: "refusee", motif_refus_type: "rupture", motif_refus_produit: "Burger Royal" });
    expect(e.textes[0]).toContain("je n'ai plus de Burger Royal");
    expect(interactifsEnvoyes.at(-1)).toEqual({ type: "boutons", boutons: [{ id: "MENU", titre: "Voir le menu" }] });
  });

  it("note du restaurant (seller_notes) : fermeture ; payée en ligne : remboursée", async () => {
    const b = base({ paiement_mode: "en_ligne", paiement_statut: "payee", paiement_fournisseur: "stripe" }, { paiement: true });
    const e = envois();
    const s = stripe();
    const appliquer = (x: never, cible: never, details: never) => appliquerStatutCaisse(b.client(), x, cible, details, { envoyer: e.envoyer as never, paiements: { fetch: s.fetch as never }, maintenant: () => T });
    await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "rejected", seller_notes: "On est fermés ce soir" } }, appliquer as never);
    expect(ligne(b)).toMatchObject({ statut: "refusee", motif_refus_type: "fermeture", paiement_statut: "remboursee" });
    expect(e.textes[0]).toMatch(/^Désolé Mohamed, je ne peux pas prendre ta commande #020 : je suis fermé en ce moment 😔/);
    expect(e.textes[0]).toContain("Je te rembourse ton paiement");
  });

  it("commande déjà terminée : rien ne change", async () => {
    const { b, e, r } = await rejeter({}, { statut: "terminee" });
    expect(r).not.toBe("refusee");
    expect(ligne(b).statut).toBe("terminee");
    expect(e.envoyer).not.toHaveBeenCalled();
  });
});

describe("Paiement déclaré à HubRise", () => {
  const base0 = { total: 12.5, devise: "EUR", paiement_moyen: null, paiement_fournisseur: null, paiement_reference: null };
  it("à la livraison, sur place, lien : moyen de paiement avec un montant de 0 (non payé, écart = total)", async () => {
    const { paiementHubrise } = await import("@/lib/restaurant/hubrise/hubrise-commun");
    expect(paiementHubrise({ ...base0, paiement_mode: "livraison", paiement_statut: "a_payer" } as never)).toEqual({ name: "À régler à la livraison (non payé)", ref: "AKILAI_LIVRAISON", amount: "0.00 EUR" });
    expect(paiementHubrise({ ...base0, paiement_mode: "sur_place", paiement_statut: "a_payer" } as never)).toEqual({ name: "À régler sur place (non payé)", ref: "AKILAI_SUR_PLACE", amount: "0.00 EUR" });
    expect(paiementHubrise({ ...base0, paiement_mode: "lien", paiement_statut: "a_payer" } as never).amount).toBe("0.00 EUR");
  });
  it("réglé (en ligne avec transaction, ou marqué « Payée ») : montant total", async () => {
    const { paiementHubrise } = await import("@/lib/restaurant/hubrise/hubrise-commun");
    expect(paiementHubrise({ ...base0, paiement_mode: "en_ligne", paiement_statut: "payee", paiement_moyen: "carte", paiement_fournisseur: "stripe", paiement_reference: "pi_1" } as never)).toEqual({ name: "En ligne (carte)", ref: "AKILAI_STRIPE", amount: "12.50 EUR", info: { transaction_id: "pi_1", provider: "stripe" } });
    expect(paiementHubrise({ ...base0, paiement_mode: "livraison", paiement_statut: "payee" } as never)).toEqual({ name: "À régler à la livraison (réglé)", ref: "AKILAI_LIVRAISON", amount: "12.50 EUR" });
  });
});

describe("Refus depuis AkilAI, par motif", () => {
  const refuser = async (body: Record<string, unknown>, c: Record<string, unknown> = {}) => {
    const b = base(c);
    const e = envois();
    await refuserCommande(b.client(), G, { id: ID, ...body }, { envoyer: e.envoyer as never, maintenant: () => T });
    return { b, e };
  };

  it("affluence", async () => {
    const { b, e } = await refuser({ type: "affluence" });
    expect(ligne(b).motif_refus_type).toBe("affluence");
    expect(e.textes[0]).toBe("Désolé Mohamed, je ne peux pas prendre ta commande #020 tout de suite : j'ai trop de commandes en ce moment 😔 Tu peux réessayer d'ici une trentaine de minutes.");
  });

  it("rupture : produit obligatoire, bouton « Voir le menu »", async () => {
    await expect(refuser({ type: "rupture" })).rejects.toThrow(/produit/);
    const { b, e } = await refuser({ type: "rupture", produit: "Burger Royal" });
    expect(ligne(b)).toMatchObject({ motif_refus_type: "rupture", motif_refus_produit: "Burger Royal" });
    expect(e.textes[0]).toBe("Désolé Mohamed, je n'ai plus de Burger Royal ce soir 😔 Tu veux que je te propose autre chose ?");
    expect(interactifsEnvoyes.at(-1)).toEqual({ type: "boutons", boutons: [{ id: "MENU", titre: "Voir le menu" }] });
  });

  it("motif libre : jamais « Raison : », note interne non transmise au client", async () => {
    const { b, e } = await refuser({ type: "libre", motif: "Cuisinier malade" });
    expect(ligne(b).motif_refus).toBe("Cuisinier malade");
    expect(e.textes[0]).toBe("Désolé Mohamed, je ne peux pas prendre ta commande #020 cette fois-ci 😔");
    expect(e.textes[0]).not.toContain("Cuisinier");
  });

  it("fermeture : prochains horaires d'ouverture (texte)", () => {
    const fermeture = texteMessageSuivi("refusee", { numero: "#020", mode: "a_emporter", heure: null, motifType: "fermeture", prenom: "Mohamed", horaires: phraseReouverture(new Date("2026-12-30T10:30:00Z"), T, "Europe/Paris") }, { tutoiement: true });
    expect(fermeture).toBe("Désolé Mohamed, je ne peux pas prendre ta commande #020 : je suis fermé en ce moment 😔 Je rouvre à 11:30 demain.");
    expect(texteMessageSuivi("refusee", { numero: "#020", mode: "a_emporter", heure: null, motifType: "fermeture", prenom: "Mohamed", horaires: null }, { tutoiement: false })).not.toMatch(/\{|rouvre/);
  });

  it("prénom inconnu : retiré proprement ; vouvoiement respecté", () => {
    expect(texteMessageSuivi("refusee", { numero: "#020", mode: "a_emporter", heure: null, motifType: "affluence" }, { tutoiement: false })).toBe("Désolé, je ne peux pas prendre votre commande #020 tout de suite : j'ai trop de commandes en ce moment 😔 Vous pouvez réessayer d'ici une trentaine de minutes.");
  });

  it("classement d'un texte libre (caisse ou ancien refus)", () => {
    expect(classerMotifRefus("Trop de commandes", ARTICLES as never).type).toBe("affluence");
    expect(classerMotifRefus("Nous sommes fermés", ARTICLES as never).type).toBe("fermeture");
    expect(classerMotifRefus("Plus de Burger Royal", ARTICLES as never)).toMatchObject({ type: "rupture", produit: "Burger Royal" });
    expect(classerMotifRefus("Plus de pizza", ARTICLES as never).type).toBe("libre");
    expect(motifDepuisCaisse(null, ARTICLES as never)).toMatchObject({ motif: "Annulée dans la caisse", type: "libre", produit: null });
  });

  it("messageSuivi : mention du remboursement seulement quand il est réel", () => {
    const c = { numero: 20, mode: "a_emporter", pret_estime_le: null, temps_estime_minutes: null, motif_refus: "x", motif_refus_type: "libre", paiement_statut: "remboursee", remboursement: { automatique: true } } as never;
    expect(messageSuivi("refusee", c, "Chez Awa", T, "Europe/Paris", { tutoiement: true, prenom: "Mohamed" })).toContain("Je te rembourse");
    const sans = { ...(c as object), paiement_statut: "a_payer", remboursement: null } as never;
    expect(messageSuivi("refusee", sans, "Chez Awa", T, "Europe/Paris", { tutoiement: true, prenom: "Mohamed" })).not.toContain("rembourse");
  });
});

// Le restaurant parle au client à la première personne du singulier, sans
// jamais parler de sa mécanique interne.
const INTERDITS = [/\bon\b/i, /le restaurant/i, /manuellement/i, /caisse/i, /l'équipe/i, /hubrise/i, /\bnous\b/i, /\bnotre\b/i];
// Établissement réglé sur le tutoiement : jamais de « vous » ni de « votre ».
const VOUVOIEMENT = /\b(vous|votre|vos)\b/i;
function verifier(texte: string, contexte: string, tu?: boolean) {
  for (const m of INTERDITS) expect(texte, `${contexte} : ${texte}`).not.toMatch(m);
  if (tu === true) expect(texte, `${contexte} (tutoiement) : ${texte}`).not.toMatch(VOUVOIEMENT);
}

describe("Vocabulaire des messages envoyés au client", () => {
  it("messages de suivi par défaut (tous types, modes, tons, motifs)", () => {
    for (const type of TYPES_MESSAGES_SUIVI) {
      for (const mode of ["livraison", "a_emporter", "sur_place"] as const) {
        for (const tu of [true, false]) {
          verifier(messageSuiviParDefaut(type, mode, tu, true, { moment: "ce soir", avecHoraires: true }), `${type}/${mode}/${tu}`, tu);
          const d = { numero: "#020", mode, heure: "20:40", prenom: "Mohamed", produit: "Burger Royal", horaires: "Je rouvre à 11:30 demain.", lien_suivi: "https://suivi.exemple.fr/x", livreur: "Fatou", montant: "12,00 €", lien_paiement: "https://pay.exemple.fr/x", articles: "1 Burger Royal", rembourse: true };
          for (const motifType of ["affluence", "rupture", "fermeture", "libre"] as const) {
            verifier(texteMessageSuivi(type as never, { ...d, motifType } as never, { tutoiement: tu }), `${type}/${mode}/${motifType}`, tu);
          }
        }
      }
    }
  });

  it("modèles Meta du suivi hors fenêtre", () => {
    for (const [cle, corps] of Object.entries(CORPS_MODELES_SUIVI)) {
      verifier(corps.tu, cle, true);
      verifier(corps.vous, cle);
    }
  });

  it("paiement reçu (test réel du 29/12, #001) : première personne, au ton de l'établissement", () => {
    expect(messagePaiementRecu("21,70 €", "#001", true, true)).toBe("Paiement de 21,70 € reçu, merci ! C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳");
    expect(messagePaiementRecu("21,70 €", "#001", false, true)).toBe("Paiement de 21,70 € reçu, merci ! C'est parti, votre commande #001 est transmise en cuisine 👨‍🍳");
    for (const tu of [true, false]) for (const enCuisine of [true, false]) {
      const t = messagePaiementRecu("21,70 €", "#001", tu, enCuisine);
      verifier(t, "paiement reçu", tu);
      expect(t).not.toMatch(/AkilAI Burger|transmise à|vous recevrez/);
    }
  });

  it("allergie, avis, relance", () => {
    for (const tu of [true, false]) {
      verifier(texteAllergieClient(["#004"], [{ type: "allergie", texte: "arachides" }] as never, ["Brochettes satay"], tu), "allergie", tu);
      verifier(texteDemandeAvis("Chez Awa", "https://g.page/r/x", tu), "avis", tu);
      verifier(modeleRelance(tu).corps, "relance", tu);
    }
  });
});

describe("Vocabulaire : sources des messages client", () => {
  // Textes écrits en dur dans les fichiers qui parlent au client : aucune
  // formulation à la troisième personne ni de mécanique interne. Les
  // notifications et consignes à l'IA sont ailleurs ou en commentaire.
  const FICHIERS = [
    "src/lib/restaurant/suivi-messages-commun.ts",
    "src/lib/restaurant/reclamations-commun.ts",
    "src/lib/restaurant/allergie-commande-commun.ts",
    "src/lib/restaurant/livraison/courses.ts",
    "src/lib/restaurant/paiements/suivi-paiements.ts",
    "src/lib/restaurant/hubrise/commandes-caisse.ts",
    "src/lib/assistant/outils-restaurant.ts",
  ];
  const PHRASES = /est transmise à \$\{|vous recevrez un message dès|chez nous|\bon (te|la|l'|vous|a )|nous vous|l'équipe va|le restaurant va|confirme manuellement|Confirmation manuelle|Nous sommes fermés|notre zone|Nous ne |pouvons-nous/;
  it.each(FICHIERS)("%s", async (f) => {
    const { readFileSync } = await import("node:fs");
    const lignes = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l) && !/console\./.test(l));
    expect(lignes.filter((l) => PHRASES.test(l))).toEqual([]);
  });

  it("réclamations", async () => {
    const r = await import("@/lib/restaurant/reclamations-commun");
    for (const tu of [true, false]) {
      for (const t of [
        r.texteReclamationEnAttente("#020", tu),
        r.texteRetractation(tu),
        r.texteExcusesEquipe("#020", tu),
        r.texteQuestionType("#020", tu),
        r.texteQuestionPhoto(tu),
        r.texteConfirmationMixte("article manquant : Coca", tu),
        r.texteTransmisValidation("article manquant : Coca", tu),
        r.texteGesteRefuse("#020", tu),
        r.texteAutreArticle(tu),
      ]) verifier(t, "réclamation");
    }
  });
});
