import { describe, expect, it, vi } from "vitest";
import { BaseMemoire, rpcMouvementCredits } from "./base-memoire";
import {
  avisDu,
  BOUTON_RECOMMANDER,
  calculerFidelisation,
  codeRelance,
  contactsDuCritere,
  estChoixRecommander,
  filtresAutomatiques,
  FIDELISATION_DEFAUT,
  lienAvisValide,
  modeleAvis,
  modeleRelance,
  motifSansAvis,
  texteDemandeAvis,
  texteOffreRelance,
  validerFidelisation,
  type CommandeFidelite,
  type ReglagesAvis,
} from "@/lib/restaurant/fidelisation-commun";
import { attribuerRelance, enregistrerClicAvis, preparerRelance, traiterAvis } from "@/lib/restaurant/fidelisation";
import { definitionFidelisation } from "@/lib/restaurant/modeles-suivi";
import { calculerOffres, codeExpire, validerExperience, EXPERIENCE_DEFAUT } from "@/lib/restaurant/experience-commun";
import { contactDansSegment, validerFiltres } from "@/lib/campagnes/segments-commun";
import { evaluerSegment } from "@/lib/campagnes/segments";
import { validerDefinition } from "@/lib/whatsapp/modeles";
import { panierDepuisCommande } from "@/lib/assistant/outils-restaurant";
import { construireMenuDisponible, etatCommande, type DonneesMenu, type Etablissement, type Produit } from "@/lib/restaurant/menu-commun";
import type { ArticlePanier } from "@/lib/restaurant/commandes-commun";

// Module Restaurant, R4 : fidélisation (avis Google, segments automatiques,
// relance « Ça fait longtemps ! », « Recommander pareil », statistiques).

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const T = new Date("2026-12-23T18:00:00Z");
const LIEN = "https://g.page/r/CabcdEFGH123/review";
const ilYa = (min: number) => new Date(T.getTime() - min * 60_000).toISOString();
const jours = (j: number) => new Date(T.getTime() - j * 86_400_000).toISOString();

const avisActif: ReglagesAvis = { actif: true, lien: LIEN, delai_minutes: 60 };
const commandeTerminee = { statut: "terminee", terminee_le: ilYa(90), reclamation_le: null, paiement_statut: "a_payer", contact_id: CONTACT };

describe("1. Avis Google : réglages et règles", () => {
  it("lien : https et domaines Google seulement ; délai 1 h par défaut ; activé exige un lien", () => {
    expect(lienAvisValide(LIEN)).toBe(LIEN);
    expect(lienAvisValide("https://search.google.com/local/writereview?placeid=ChIJ123")).toBeTruthy();
    expect(lienAvisValide("http://g.page/r/abc/review")).toBeNull();
    expect(lienAvisValide("https://exemple.com/avis")).toBeNull();
    expect(validerFidelisation({ avis: { actif: true, lien: "" } }, "XOF")).toMatch(/collez d'abord le lien/);
    const ok = validerFidelisation({ avis: { actif: true, lien: LIEN } }, "XOF");
    expect(ok).toMatchObject({ avis: { actif: true, lien: LIEN, delai_minutes: 60 }, inactif_jours: FIDELISATION_DEFAUT.inactif_jours });
    expect(validerFidelisation({ avis: { actif: false, delai_minutes: 5 } }, "EUR")).toMatch(/15 minutes/);
  });

  it("jamais après une commande refusée, annulée, remboursée, avec réclamation ou transfert ; au plus une fois tous les 30 jours", () => {
    const e = { reglages: avisActif, dernierAvisContact: null, transfertApresCommande: false, maintenant: T };
    expect(motifSansAvis(commandeTerminee, e)).toBeNull();
    expect(motifSansAvis({ ...commandeTerminee, statut: "refusee" }, e)).toMatch(/refusée ou annulée/);
    expect(motifSansAvis({ ...commandeTerminee, statut: "annulee" }, e)).toMatch(/refusée ou annulée/);
    expect(motifSansAvis({ ...commandeTerminee, reclamation_le: ilYa(30) }, e)).toMatch(/Réclamation/);
    expect(motifSansAvis({ ...commandeTerminee, paiement_statut: "a_rembourser" }, e)).toMatch(/remboursée/);
    expect(motifSansAvis(commandeTerminee, { ...e, transfertApresCommande: true })).toMatch(/transférée/);
    expect(motifSansAvis(commandeTerminee, { ...e, dernierAvisContact: jours(29) })).toMatch(/30 jours/);
    expect(motifSansAvis(commandeTerminee, { ...e, dernierAvisContact: jours(31) })).toBeNull();
    expect(motifSansAvis(commandeTerminee, { ...e, reglages: { ...avisActif, actif: false } })).toMatch(/désactivée/);
  });

  it("délai écoulé depuis « terminée » (1 h par défaut), jamais au-delà de 3 jours", () => {
    expect(avisDu({ terminee_le: ilYa(30) }, avisActif, T)).toBe(false);
    expect(avisDu({ terminee_le: ilYa(61) }, avisActif, T)).toBe(true);
    expect(avisDu({ terminee_le: jours(4) }, avisActif, T)).toBe(false);
  });

  it("même message pour tous, sans filtre de satisfaction ni contrepartie ; modèles utilitaires valides pour Meta", () => {
    for (const tu of [true, false]) {
      const t = texteDemandeAvis("Chez Awa", "https://app.akilai.sn/api/restaurant/avis/x", tu);
      expect(t).not.toMatch(/satisfait|content|note|étoile|remise|code|offert|cadeau|réduction/i);
      const m = modeleAvis(tu);
      expect(m.categorie).toBe("utilitaire");
      expect(m.corps).not.toMatch(/satisfait|remise|code|offert|cadeau|réduction/i);
      expect(() => validerDefinition({ ...definitionFidelisation(m) } as unknown as Record<string, unknown>)).not.toThrow();
    }
  });
});

function baseAvis(dernierEntrant: string, p: { modele?: boolean; avisPrecedent?: string; conversationPause?: { raison: string; le: string } } = {}) {
  const b = new BaseMemoire({ restaurant_avis: [{ colonnes: ["commande_id"] }] }, { appliquer_mouvement_credits: rpcMouvementCredits });
  b.inserer("conversations", {
    id: CONV,
    gestionnaire_id: G,
    contact_id: CONTACT,
    canal: "whatsapp",
    channel_account_id: CA,
    dernier_entrant_le: dernierEntrant,
    statut: "ouvert",
    ia_active: true,
    ia_pause_raison: p.conversationPause?.raison ?? null,
    ia_pause_le: p.conversationPause?.le ?? null,
  });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa Diop", telephone: "+221770000001" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "XOF", experience: { ton: "tutoiement" }, fidelisation: { avis: avisActif }, channel_account_id: CA });
  b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+221330000000", twilio_sous_compte_sid: "AC" + "1".repeat(32), statut: "en_ligne", numero_interne: false });
  b.inserer("tarifs_credits", { action: "message_modele", categorie: "utilitaire", pays: "*", credits: 1, cout_fournisseur_estime: 0.01, devise: "USD", actif: true });
  if (p.modele)
    b.inserer("modeles_whatsapp", { id: "m-avis", gestionnaire_id: G, channel_account_id: CA, nom: "avis_google_tu", langue: "fr", categorie: "utilitaire", categorie_meta: "utilitaire", corps: modeleAvis(true).corps, variables: [], statut: "approuve", twilio_content_sid: "HXavis" });
  if (p.avisPrecedent) b.inserer("restaurant_avis", { gestionnaire_id: G, etablissement_id: E, commande_id: "autre", contact_id: CONTACT, statut: "envoye", envoye_le: p.avisPrecedent });
  b.inserer("restaurant_commandes", { id: "cmd-1", gestionnaire_id: G, etablissement_id: E, numero: 12, conversation_id: CONV, contact_id: CONTACT, canal: "whatsapp", statut: "terminee", mode: "livraison", articles: [], devise: "XOF", total: 5000, paiement_statut: "a_payer", created_at: ilYa(180), terminee_le: ilYa(90), reclamation_le: null });
  return b;
}

const envois = () => {
  const textes: string[] = [];
  const envoyer = vi.fn(async (_c: unknown, p: { corps?: string }) => {
    textes.push(p.corps ?? "");
    return { sid: `SM${textes.length}`, status: "queued" } as never;
  });
  return { textes, envoyer };
};

describe("1. Avis Google : envoi par le job", () => {
  it("dans la fenêtre de 24 h : texte avec le lien suivi, une seule demande par commande", async () => {
    const b = baseAvis(ilYa(120));
    const e = envois();
    const r = await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => T });
    expect(r.envoyes).toBe(1);
    expect(e.textes[0]).toMatch(/^Merci d'avoir commandé chez Chez Awa ! Si tu as un moment/);
    const avis = b.table("restaurant_avis").find((a) => a.commande_id === "cmd-1")!;
    expect(avis).toMatchObject({ statut: "envoye", moyen: "session" });
    expect(e.textes[0]).toContain(`/api/restaurant/avis/${avis.jeton}`);
    // Second passage : rien de plus.
    const r2 = await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => T });
    expect(r2.envoyes).toBe(0);
    expect(e.envoyer).toHaveBeenCalledTimes(1);
  });

  it("hors fenêtre : modèle utilitaire approuvé avec numéro, restaurant et lien", async () => {
    const b = baseAvis(jours(3), { modele: true });
    const envoyerModele = vi.fn(async () => ({ sid: "SMm", statut: "queued" }));
    const r = await traiterAvis(b.client(), { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(r.envoyes).toBe(1);
    const envoi = (envoyerModele.mock.calls[0] as unknown[])[1] as { contentSid: string; variables: Record<string, string> };
    expect(envoi.contentSid).toBe("HXavis");
    expect(Object.values(envoi.variables)).toEqual(expect.arrayContaining(["#012", "Chez Awa"]));
    expect(b.table("restaurant_avis").find((a) => a.commande_id === "cmd-1")).toMatchObject({ statut: "envoye", moyen: "modele" });
  });

  it("hors fenêtre sans modèle approuvé : échec noté, rien n'est envoyé", async () => {
    const b = baseAvis(jours(3));
    const envoyerModele = vi.fn();
    await traiterAvis(b.client(), { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(envoyerModele).not.toHaveBeenCalled();
    expect(b.table("restaurant_avis").find((a) => a.commande_id === "cmd-1")?.statut).toBe("echec");
  });

  it("réclamation ou transfert après la commande, ou avis récent : ignorée, rien n'est envoyé", async () => {
    for (const b of [
      (() => {
        const x = baseAvis(ilYa(120));
        x.table("restaurant_commandes")[0].reclamation_le = ilYa(60);
        return x;
      })(),
      baseAvis(ilYa(120), { conversationPause: { raison: "transfert_outil", le: ilYa(100) } }),
      baseAvis(ilYa(120), { avisPrecedent: jours(10) }),
    ]) {
      const e = envois();
      const r = await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => T });
      expect(r.ignores).toBe(1);
      expect(e.envoyer).not.toHaveBeenCalled();
    }
  });

  it("clic : compté puis redirection vers le lien actuel ; jeton inconnu → null", async () => {
    const b = baseAvis(ilYa(120));
    const e = envois();
    await traiterAvis(b.client(), { envoyer: e.envoyer as never, maintenant: () => T });
    const jeton = b.table("restaurant_avis")[0].jeton as string;
    expect(await enregistrerClicAvis(b.client(), jeton, T)).toBe(LIEN);
    expect(await enregistrerClicAvis(b.client(), jeton, T)).toBe(LIEN);
    expect(b.table("restaurant_avis")[0]).toMatchObject({ nb_clics: 2, clic_le: T.toISOString() });
    expect(await enregistrerClicAvis(b.client(), "inconnu-mais-assez-long", T)).toBeNull();
    expect(await enregistrerClicAvis(b.client(), "../x", T)).toBeNull();
  });
});

describe("2. Segments automatiques du Restaurant", () => {
  const cmd = (contact: string, j: number, total = 5000, statut = "terminee"): CommandeFidelite => ({ contact_id: contact, etablissement_id: E, statut, total, created_at: jours(j) });
  const commandes = [
    cmd("nouveau", 3),
    cmd("habitue", 5),
    cmd("habitue", 20),
    cmd("habitue", 50),
    cmd("inactif", 80),
    cmd("inactif", 120),
    cmd("gros", 2, 30000),
    cmd("refuse", 2, 5000, "refusee"),
  ];
  const f = filtresAutomatiques(E, { ...FIDELISATION_DEFAUT, inactif_jours: 45 }, "XOF");

  it("nouveaux (1 commande), habitués (3+ sur 60 jours), inactifs (X jours), gros paniers ; commandes refusées ignorées", () => {
    expect([...contactsDuCritere(commandes, f.nouveaux, T)].sort()).toEqual(["gros", "nouveau"]);
    expect([...contactsDuCritere(commandes, f.habitues, T)]).toEqual(["habitue"]);
    expect([...contactsDuCritere(commandes, f.inactifs, T)]).toEqual(["inactif"]);
    expect([...contactsDuCritere(commandes, f.gros_paniers, T)]).toEqual(["gros"]);
  });

  it("filtre « restaurant » validé et utilisable comme un critère de segment (campagnes, fiche contact)", () => {
    expect(validerFiltres({ restaurant: { critere: "inactifs", etablissementId: E, jours: 45 } }).restaurant).toEqual({ critere: "inactifs", etablissementId: E, jours: 45 });
    expect(validerFiltres({ restaurant: { critere: "inconnu", etablissementId: E } }).restaurant).toBeUndefined();
    const fiche = { id: "inactif", nom: "Awa", telephone: "+221770000001", consentement_marketing: "oui", canal_origine: "whatsapp", statut: null, email: null, importe: false, dernier_message_le: null, etiquettes: [] } as never;
    expect(contactDansSegment(fiche, { restaurant: f.inactifs }, [], T, { commandes: commandes.filter((c) => c.contact_id === "inactif") })).toBe(true);
    expect(contactDansSegment(fiche, { restaurant: f.habitues }, [], T, { commandes: commandes.filter((c) => c.contact_id === "inactif") })).toBe(false);
  });

  it("evaluerSegment : commandes de l'établissement, puis accord marketing et STOP comme toute campagne", async () => {
    const b = new BaseMemoire();
    for (const [id, accord] of [
      ["inactif", "oui"],
      ["habitue", "oui"],
      ["inactif-sans-accord", "inconnu"],
    ] as const)
      b.inserer("contacts", { id, gestionnaire_id: G, nom: id, telephone: `+22177000${id.length}`, consentement_marketing: accord, canal_origine: "whatsapp", etiquettes: [] });
    for (const c of [...commandes, cmd("inactif-sans-accord", 90)]) b.inserer("restaurant_commandes", { gestionnaire_id: G, ...c });
    const r = await evaluerSegment(b.client(), G, { restaurant: f.inactifs }, T);
    expect(r.retenus.map((c) => c.id)).toEqual(["inactif"]);
    expect(r.exclus.map((x) => [x.contact.id, x.motif])).toEqual([["inactif-sans-accord", "sans_accord"]]);
  });
});

describe("3. Relance « Ça fait longtemps ! »", () => {
  it("modèle marketing valide pour Meta, boutons de 20 caractères au plus, désinscription comprise", () => {
    for (const tu of [true, false]) {
      const m = modeleRelance(tu);
      expect(m.categorie).toBe("marketing");
      for (const bouton of m.boutons) expect(bouton.titre.length).toBeLessThanOrEqual(20);
      expect(m.boutons.map((x) => x.titre)).toEqual([BOUTON_RECOMMANDER, "Arrêter les promos"]);
      expect(() => validerDefinition({ ...definitionFidelisation(m) } as unknown as Record<string, unknown>)).not.toThrow();
    }
    expect(estChoixRecommander("recommander_pareil")).toBe(true);
    expect(estChoixRecommander("akilai_stop")).toBe(false);
  });

  it("offre : phrase jamais vide ; code RETOUR + 4 caractères lisibles", () => {
    expect(texteOffreRelance(null, "XOF", true, "")).toBe("Tes plats préférés t'attendent.");
    expect(texteOffreRelance({ code: "RETOURAB12", type: "pourcentage", valeur: 10, expireLe: "" }, "XOF", false, "06/01")).toBe(
      "Avec le code RETOURAB12, -10 % sur votre prochaine commande jusqu'au 06/01 (une fois par client)."
    );
    expect(codeRelance()).toMatch(/^RETOUR[A-HJ-NP-Z2-9]{4}$/);
  });

  it("codes : usage unique par client et date de fin respectés par le calcul des offres", () => {
    const exp = validerExperience(
      { ...EXPERIENCE_DEFAUT, offres: { ...EXPERIENCE_DEFAUT.offres, codes: [{ code: "RETOURAB12", type: "pourcentage", valeur: 10, minimum: 0, actif: true, usage_unique: true, expire_le: "2026-12-30T23:59:59.000Z", relance: true }] } },
      "XOF"
    );
    if (typeof exp === "string") throw new Error(exp);
    const code = exp.offres.codes[0];
    expect(code).toMatchObject({ usage_unique: true, relance: true });
    expect(codeExpire(code, T)).toBe(false);
    expect(codeExpire(code, new Date("2027-01-01T00:00:00Z"))).toBe(true);
    const base = { sousTotal: 10000, exp, premiereCommande: false, code: "retourab12", devise: "XOF" as const, produits: [] };
    expect(calculerOffres({ ...base, maintenant: T }).remises[0]).toMatchObject({ type: "code", code: "RETOURAB12", montant: 1000 });
    expect(calculerOffres({ ...base, codesUtilises: ["RETOURAB12"], maintenant: T }).erreurCode).toMatch(/une seule fois/);
    expect(calculerOffres({ ...base, maintenant: new Date("2027-01-02T00:00:00Z") }).erreurCode).toMatch(/n'est plus valable/);
  });

  function baseRelance(statutModele: string | null) {
    const b = new BaseMemoire();
    b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar", modules_actifs: ["restaurant"] });
    b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "XOF", experience: { ton: "tutoiement" }, fidelisation: {}, channel_account_id: CA, position: 0 });
    b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+221330000000", twilio_sous_compte_sid: "AC" + "1".repeat(32), statut: "en_ligne", numero_interne: false });
    if (statutModele)
      b.inserer("modeles_whatsapp", {
        id: "m-relance",
        gestionnaire_id: G,
        channel_account_id: CA,
        nom: "relance_ca_fait_longtemps_v2_tu",
        langue: "fr",
        categorie: "marketing",
        categorie_meta: "marketing",
        corps: modeleRelance(true).corps,
        variables: [{ nom: "prenom" }, { nom: "restaurant" }, { nom: "offre" }],
        boutons: modeleRelance(true).boutons,
        statut: statutModele,
        twilio_content_sid: "HXrelance",
      });
    return b;
  }

  it("modèle pas encore approuvé : rien n'est préparé", async () => {
    const r = await preparerRelance(baseRelance("en_attente").client(), G, { etablissement_id: E }, T);
    expect(r).toEqual({ etat: "modele_en_attente", modele: "relance_ca_fait_longtemps_v2_tu", statut: "en_attente" });
  });

  it("modèle approuvé : code à usage unique et durée limitée, brouillon de campagne vers les clients inactifs, marqué relance", async () => {
    const b = baseRelance("approuve");
    const r = await preparerRelance(b.client(), G, { etablissement_id: E, offre: { type: "pourcentage", valeur: "15", jours: 7 } }, T);
    expect(r.etat).toBe("brouillon");
    if (r.etat !== "brouillon") return;
    const code = (b.table("restaurant_etablissements")[0].experience as { offres: { codes: Record<string, unknown>[] } }).offres.codes[0];
    expect(code).toMatchObject({ code: r.code, type: "pourcentage", valeur: 15, usage_unique: true, relance: true, expire_le: new Date(T.getTime() + 7 * 86_400_000).toISOString() });
    const campagne = b.table("campagnes").find((c) => c.id === r.campagneId)!;
    expect(campagne).toMatchObject({ statut: "brouillon", origine: "relance_restaurant", etablissement_id: E, modele_id: "m-relance" });
    const segment = b.table("segments_contacts").find((s) => s.id === campagne.segment_id)!;
    expect(segment).toMatchObject({ automatique: `restaurant:inactifs:${E}`, filtres: { restaurant: { critere: "inactifs", etablissementId: E, jours: 45 } } });
    expect(JSON.stringify(campagne.variables)).toContain(r.code!);
  });

  it("commande passée dans les 7 jours après une relance du même établissement : rattachée à la campagne", async () => {
    const b = new BaseMemoire();
    b.inserer("campagnes", { id: "camp-relance", gestionnaire_id: G, origine: "relance_restaurant", etablissement_id: E });
    b.inserer("campagnes", { id: "camp-autre", gestionnaire_id: G, origine: null, etablissement_id: null });
    b.inserer("envois_campagne", { campagne_id: "camp-autre", gestionnaire_id: G, contact_id: CONTACT, statut: "livre", envoye_le: jours(1) });
    b.inserer("envois_campagne", { campagne_id: "camp-relance", gestionnaire_id: G, contact_id: CONTACT, statut: "livre", envoye_le: jours(3) });
    b.inserer("restaurant_commandes", { id: "cmd-r", gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT, statut: "nouvelle" });
    expect(await attribuerRelance(b.client(), { id: "cmd-r", gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT }, T)).toBe("camp-relance");
    expect(b.table("restaurant_commandes")[0].campagne_id).toBe("camp-relance");
    // Relance trop ancienne : rien.
    b.table("envois_campagne")[1].envoye_le = jours(8);
    b.table("restaurant_commandes")[0].campagne_id = null;
    expect(await attribuerRelance(b.client(), { id: "cmd-r", gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT }, T)).toBeNull();
  });
});

describe("4. « Recommander pareil » : la dernière commande aux prix actuels", () => {
  const P1 = "00000000-0000-4000-8000-0000000000a1";
  const P2 = "00000000-0000-4000-8000-0000000000a2";
  const P3 = "00000000-0000-4000-8000-0000000000a3";
  const etab: Etablissement = { id: E, nom: "Chez Awa", adresse_id: null, devise: "XOF", horaires_mode: "ouverture", horaires_commande: {}, debut_service_soir: "16:00", fuseau_horaire: "Africa/Dakar", position: 0 };
  const produit = (id: string, nom: string, p: Partial<Produit> = {}): Produit => ({
    id,
    categorie_id: "c1",
    nom,
    description: null,
    photo_chemin: null,
    prix: 3000,
    taux_tva: null,
    position: 0,
    mentions: [],
    allergenes: [],
    service: "journee",
    jours: [1, 2, 3, 4, 5, 6, 7],
    statut: "en_vente",
    groupes_options: [],
    suggestions: [],
    ...p,
  });
  const donnees = (): DonneesMenu => ({
    etablissement: etab,
    categories: [{ id: "c1", nom: "Plats", description: null, position: 0 }],
    groupes: [],
    formules: [],
    produits: [produit(P1, "Thiéboudienne", { prix: 3500 }), produit(P2, "Yassa", { statut: "rupture" }), produit(P3, "Bissap", { prix: 1200 })],
  });
  const ancien = (id: string, nom: string, prix: number, quantite = 1): ArticlePanier => ({ id: `a-${id}`, type: "produit", ref_id: id, nom, quantite, prix_unitaire: prix, options: [], choix: [], remarque: null });

  it("plats encore disponibles aux prix actuels ; plat en rupture ou retiré signalé ; produit offert non repris", () => {
    const menu = construireMenuDisponible(donnees(), etatCommande(etab, null, [], T, "Africa/Dakar"));
    const r = panierDepuisCommande(menu, [
      ancien(P1, "Thiéboudienne", 3000, 2),
      ancien(P2, "Yassa", 3000),
      ancien("00000000-0000-4000-8000-0000000000ff", "Plat retiré", 2000),
      ancien(P3, "Bissap (offert)", 0),
    ]);
    expect(r.articles.map((a) => [a.nom, a.quantite, a.prix_unitaire])).toEqual([["Thiéboudienne", 2, 3500]]);
    expect(r.absents).toEqual(["Yassa", "Plat retiré"]);
  });
});

describe("5. Statistiques de fidélisation", () => {
  it("clients qui reviennent, commandes issues d'une relance, codes utilisés, avis demandés et clics", () => {
    const debut = new Date(T.getTime() - 30 * 86_400_000);
    const l = (contact: string, j: number, p: { campagne_id?: string; code?: string; statut?: string } = {}) => ({
      contact_id: contact,
      etablissement_id: E,
      statut: p.statut ?? "terminee",
      total: 5000,
      created_at: jours(j),
      campagne_id: p.campagne_id ?? null,
      remises: p.code ? [{ type: "code", code: p.code }] : [],
    });
    const s = calculerFidelisation(
      [l("a", 60), l("a", 10), l("b", 5), l("b", 2, { campagne_id: "camp", code: "RETOURAB12" }), l("c", 3), l("d", 4, { statut: "refusee" })],
      [
        { statut: "envoye", envoye_le: jours(5), clic_le: jours(5), created_at: jours(5) },
        { statut: "envoye", envoye_le: jours(4), clic_le: null, created_at: jours(4) },
        { statut: "ignore", envoye_le: null, clic_le: null, created_at: jours(4) },
      ],
      debut,
      T
    );
    expect(s).toEqual({ clients: 3, revenants: 2, tauxRetour: 67, commandesRelance: 1, codes: [{ code: "RETOURAB12", nombre: 1 }], codesUtilises: 1, avisDemandes: 2, avisClics: 1 });
  });
});
