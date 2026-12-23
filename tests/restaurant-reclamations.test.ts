import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import type { Conversation } from "@/lib/canaux/conversations";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import { calculerOffres, lireExperience, validerExperience } from "@/lib/restaurant/experience-commun";
import { messageSuivi, libelleHeureSuivi, instantSuivi } from "@/lib/restaurant/commandes-commun";
import { annulerGesteReclamation, gestesValables, listerDossiersReclamation, rappelerValidations, refuserGesteReclamation, validerGesteReclamation } from "@/lib/restaurant/reclamations";
import {
  accepteGeste,
  analyserCitation,
  calculerReclamations,
  ETAT_INITIAL,
  classerProbleme,
  deciderReclamation,
  motifTransfertImmediat,
  platsDepuisTexte,
  RECLAMATIONS_DEFAUT,
  refuseGeste,
  retractation,
  messageLieReclamation,
  detailLimite,
  validerReclamations,
  type EtatReclamation,
} from "@/lib/restaurant/reclamations-commun";

// Réclamations après une commande (migrations 060-061) : trois modes réglés
// par établissement, vérification d'après la commande, geste proportionnel
// validé par l'équipe, garde-fous communs, tout écrit par le serveur.

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CMD = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const YASSA = "dededede-dede-4ede-8ede-dededededed1";
const BISSAP = "dededede-dede-4ede-8ede-dededededed2";
const T = new Date("2026-12-23T20:30:00Z");
const plus = (min: number) => new Date(T.getTime() + min * 60_000);

const GESTES = {
  manquant: { type: "code", montant_type: "montant", valeur: 2000 },
  erreur: { type: "plat_offert" },
  retard: { type: "livraison_offerte" },
  qualite: { type: "code", montant_type: "pourcentage", valeur: 20 },
};

function base(reclamations: Record<string, unknown> = { mode: "equipe" }, p: { paiement?: string; total?: number; ton?: string } = {}) {
  const b = new BaseMemoire({ restaurant_reclamations: [{ colonnes: ["commande_id"] }] });
  b.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["restaurant"], fuseau_horaire: "Africa/Dakar" });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa", telephone: "+221770000001", memoire: {} });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", ia_active: true, ia_pause_raison: null, ia_pause_le: null, statut: "ouvert" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "XOF", experience: { ton: p.ton ?? "tutoiement", reclamations }, livraison: { delai_minutes: 30 } });
  b.inserer("restaurant_categories", { id: "cat-plats", gestionnaire_id: G, etablissement_id: E, nom: "Plats" });
  b.inserer("restaurant_categories", { id: "cat-boissons", gestionnaire_id: G, etablissement_id: E, nom: "Boissons" });
  b.inserer("restaurant_produits", { id: YASSA, gestionnaire_id: G, etablissement_id: E, categorie_id: "cat-plats", nom: "Yassa poulet", prix: 5000, statut: "en_vente" });
  b.inserer("restaurant_produits", { id: BISSAP, gestionnaire_id: G, etablissement_id: E, categorie_id: "cat-boissons", nom: "Bissap", prix: 1000, statut: "en_vente" });
  b.inserer("restaurant_produits", { id: "thiakry", gestionnaire_id: G, etablissement_id: E, categorie_id: "cat-plats", nom: "Thiakry", prix: 1500, statut: "en_vente" });
  b.inserer("restaurant_commandes", {
    id: CMD,
    gestionnaire_id: G,
    etablissement_id: E,
    contact_id: CONTACT,
    conversation_id: CONV,
    numero: 4,
    statut: "terminee",
    mode: "livraison",
    articles: [
      { id: "l1", type: "produit", ref_id: YASSA, nom: "Yassa poulet", quantite: 1, prix_unitaire: 5000, options: [], choix: [], remarque: null },
      { id: "l2", type: "produit", ref_id: BISSAP, nom: "Bissap", quantite: 1, prix_unitaire: 1000, options: [], choix: [], remarque: null },
    ],
    devise: "XOF",
    total: p.total ?? 7000,
    frais_livraison: 1000,
    paiement_mode: p.paiement ? "en_ligne" : "a_la_livraison",
    paiement_statut: p.paiement ?? "a_payer",
    paiement_fournisseur: p.paiement ? "paydunya" : null,
    terminee_le: plus(-25).toISOString(),
    reclamation_le: null,
    reclamation_geste: null,
    created_at: plus(-90).toISOString(),
  });
  // Message de bonne réception envoyé 5 min plus tôt.
  b.inserer("restaurant_avis", { id: "avis-1", gestionnaire_id: G, etablissement_id: E, commande_id: CMD, contact_id: CONTACT, conversation_id: CONV, nature: "reception", statut: "envoye", envoye_le: plus(-5).toISOString(), reponse_le: null });
  return b;
}

const AUTOMATISATION = {
  id: "88888888-8888-4888-8888-888888888888",
  gestionnaire_id: G,
  statut: "actif",
  nom: "Assistant",
  prompt: "",
  ton: "amical",
  outil_faq_actif: true,
  outil_prise_rdv_actif: false,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
  delai_reprise_ia_minutes: 120,
} satisfies AutomatisationAssistant;

let minute = 0;
async function client(b: BaseMemoire, texte: string | null, p: { choix?: string; image?: boolean; media?: string } = {}) {
  minute += 1;
  const le = plus(minute);
  b.inserer("messages", {
    id: crypto.randomUUID(),
    conversation_id: CONV,
    gestionnaire_id: G,
    direction: "entrant",
    auteur: "client",
    type: p.image ? "image" : "texte",
    contenu: texte,
    metadonnees: p.choix ? { interactif_choix: `${texte} (${p.choix})` } : {},
    media_url: p.media ?? null,
    created_at: le.toISOString(),
  });
  const envoyer = vi.fn(async () => null);
  const envoyerInteractif = vi.fn(async () => null);
  const genererReponse = vi.fn(async () => ({ texte: "réponse de l'IA" }));
  const notifierEquipe = vi.fn(async () => ({ envoyes: 1 }));
  const conv = b.table("conversations")[0] as Record<string, unknown>;
  const resultat = await repondreAuClient({
    supabase: b.client(),
    conversation: { ...conv, channel_account_id: null, ia_reprise_prevue_le: null, dernier_entrant_le: le.toISOString() } as unknown as Conversation,
    automatisation: AUTOMATISATION,
    contactNom: "Awa",
    capacites: CAPACITES_WHATSAPP,
    envoyer,
    envoyerInteractif,
    genererReponse: genererReponse as never,
    googleCalendarConnecte: async () => false,
    notifierEquipe: notifierEquipe as never,
    maintenant: le,
  });
  const appel = (envoyerInteractif.mock.calls[0] ?? envoyer.mock.calls[0]) as unknown[] | undefined;
  return { resultat, texte: ((appel?.[0] as string) ?? "").replace(/[\u00a0\u202f]/g, " "), interactif: (envoyerInteractif.mock.calls[0] as unknown[] | undefined)?.[1] as { type: string; boutons?: { id: string; titre: string }[]; items?: { id: string; titre: string }[] } | undefined, genererReponse, notifierEquipe };
}

const reclamation = (b: BaseMemoire) => b.table("restaurant_reclamations")[0] as Record<string, unknown>;
const commande = (b: BaseMemoire) => b.table("restaurant_commandes")[0] as Record<string, unknown>;
const notifications = (b: BaseMemoire, type: string) => b.table("notifications").filter((n) => n.type === type) as Record<string, unknown>[];

const ASSISTANT = { mode: "assistant", gestes: GESTES, plafond: 3000 };
const SANS_VALIDATION = { ...ASSISTANT, valider_gestes: false };
const envoiOk = vi.fn(async () => null);

// Parcours complet « article manquant » : message, choix du Bissap, « C'est tout ».
async function bissapManquant(b: BaseMemoire) {
  const r1 = await client(b, "Oui mais il manquait la boisson");
  const r2 = await client(b, "Bissap", { choix: "RECL_PLAT:1" });
  const r3 = await client(b, "C'est tout", { choix: "RECL_PLATS_OK" });
  return { r1, r2, r3 };
}

describe("Rejeu du test réel du 23/12 à 21:11 : article absent de la commande → aucun geste", () => {
  // Commande #006 = 1 × Burger Royal seulement ; mode « Par l'assistant »,
  // code de 3 € pour un article manquant, plafond 5 €.
  function base006(reclamations: Record<string, unknown>) {
    const b = base(reclamations);
    const e = b.table("restaurant_etablissements")[0];
    e.devise = "EUR";
    const c = b.table("restaurant_commandes")[0];
    Object.assign(c, { numero: 6, devise: "EUR", total: 13, frais_livraison: 0, articles: [{ id: "l1", type: "produit", ref_id: "burger", nom: "Burger Royal", quantite: 1, prix_unitaire: 13, options: [], choix: [], remarque: null }] });
    b.inserer("restaurant_produits", { id: "burger", gestionnaire_id: G, etablissement_id: E, categorie_id: "cat-plats", nom: "Burger Royal", prix: 13, statut: "en_vente" });
    b.inserer("restaurant_produits", { id: "coca", gestionnaire_id: G, etablissement_id: E, categorie_id: "cat-boissons", nom: "Coca-cola", prix: 2.5, statut: "en_vente" });
    return b;
  }
  const REGLAGES_TEST = { mode: "assistant", gestes: { manquant: { type: "code", montant_type: "montant", valeur: 3 } }, plafond: 5, periode_jours: 30 };

  for (const valider of [true, false]) {
    it(`« Il manquait une boisson » : signalé poliment avec la commande, aucun geste ; s'il insiste, l'équipe (validation ${valider ? "activée" : "désactivée"})`, async () => {
      const b = base006({ ...REGLAGES_TEST, valider_gestes: valider });
      const r = await client(b, "Il manquait une boisson");
      expect(r.resultat).toBe("reponse");
      expect(r.genererReponse).not.toHaveBeenCalled();
      expect(r.texte).toBe("Je ne vois pas de boisson dans ta commande #006 : 1 × Burger Royal. Si un article de ta commande posait problème, choisis-le dans la liste.");
      expect(r.interactif?.items?.map((x) => x.titre)).toEqual(["Burger Royal"]);
      expect(reclamation(b)).toMatchObject({ statut: "collecte", type: "manquant", absents: ["boisson"], absent_signale: true, geste: null });
      expect(notifications(b, "reclamation_geste")).toHaveLength(0);
      expect(notifications(b, "reclamation_a_valider")).toHaveLength(0);

      const r2 = await client(b, "Si si il manquait bien une boisson");
      expect(r2.resultat).toBe("transfert");
      expect(reclamation(b)).toMatchObject({ statut: "transferee", motif_transfert: "article_absent", geste: null });
      expect(String(notifications(b, "reclamation_commande")[0].message)).toContain("cité mais absent de la commande : boisson");
      expect(await gestesValables(b.client(), G, CONTACT, E, plus(30))).toEqual([]);
    });
  }

  it("le client corrige en choisissant un article de sa commande : le recueil reprend, geste plafonné au prix de l'article", async () => {
    const b = base006({ ...REGLAGES_TEST, valider_gestes: false });
    await client(b, "Il manquait une boisson");
    const r = await client(b, "Burger Royal", { choix: "RECL_PLAT:0" });
    expect(r.texte).toContain("une réduction de 3,00 € sur ta prochaine commande");
    expect(reclamation(b)).toMatchObject({ statut: "proposee", verifie: true, absents: ["boisson"] });
  });
});

describe("Rejeu du test réel du 23/12 à 22:51 (commandes #007 et #008, « Par l'assistant » avec validation)", () => {
  // #007 = 1 × Burger Royal ; #008 = 1 × Burger Royal + 1 × Coca-cola.
  // Code de 3 € pour un article manquant, plafond 5 €, un geste par 30 jours.
  const REGLAGES_2251 = { mode: "assistant", gestes: { manquant: { type: "code", montant_type: "montant", valeur: 3 } }, plafond: 5, periode_jours: 30, valider_gestes: true };
  function base2251(articles: { ref: string; nom: string; prix: number }[], numero: number) {
    const b = base(REGLAGES_2251);
    b.table("restaurant_etablissements")[0].devise = "EUR";
    Object.assign(b.table("restaurant_commandes")[0], {
      numero,
      devise: "EUR",
      total: articles.reduce((s, a) => s + a.prix, 0),
      frais_livraison: 0,
      articles: articles.map((a, i) => ({ id: `l${i}`, type: "produit", ref_id: a.ref, nom: a.nom, quantite: 1, prix_unitaire: a.prix, options: [], choix: [], remarque: null })),
    });
    b.inserer("restaurant_produits", { id: "burger", gestionnaire_id: G, etablissement_id: E, categorie_id: "cat-plats", nom: "Burger Royal", prix: 12.5, statut: "en_vente" });
    b.inserer("restaurant_produits", { id: "coca", gestionnaire_id: G, etablissement_id: E, categorie_id: "cat-boissons", nom: "Coca-cola", prix: 2.5, statut: "en_vente" });
    // Pas de message de bonne réception : plainte écrite juste après la livraison.
    b.table("restaurant_avis").length = 0;
    return b;
  }
  const BURGER = { ref: "burger", nom: "Burger Royal", prix: 12.5 };
  const COCA = { ref: "coca", nom: "Coca-cola", prix: 2.5 };

  it("#007 : « Ah oui c'est vrai désolé » après « Je ne vois pas de boisson » → « Pas de souci, bon appétit ! », ni réclamation ni transfert", async () => {
    const b = base2251([BURGER], 7);
    const r1 = await client(b, "Il manquait un boisson");
    expect(r1.texte).toContain("Je ne vois pas de boisson dans ta commande #007 : 1 × Burger Royal.");
    const r2 = await client(b, "Ah oui c'est vrai désolé");
    expect(r2.resultat).toBe("reponse");
    expect(r2.texte).toBe("Pas de souci, bon appétit !");
    expect(r2.genererReponse).not.toHaveBeenCalled();
    expect(b.table("restaurant_reclamations")).toHaveLength(0);
    expect(commande(b)).toMatchObject({ reclamation_le: null, reclamation_resume: null });
    expect(notifications(b, "reclamation_commande")).toHaveLength(0);
    expect(notifications(b, "transfert_humain")).toHaveLength(0);
    expect(b.table("conversations")[0]).toMatchObject({ ia_active: true });
  });

  it("#007 : « Je voudrai commander » pendant une réclamation transférée → pris en charge par l'assistant ; un message sur la réclamation reste à l'équipe", async () => {
    const b = base2251([BURGER], 7);
    await client(b, "Il manquait un boisson");
    const r2 = await client(b, "Si si il manquait une boisson");
    expect(r2.resultat).toBe("transfert");
    expect(b.table("conversations")[0]).toMatchObject({ ia_active: false, ia_pause_raison: "transfert_outil" });

    // Avant : aucune réponse (IA en pause depuis le transfert).
    const r3 = await client(b, "Je voudrai commander");
    expect(r3.resultat).not.toBe("pause");
    expect(b.table("conversations")[0]).toMatchObject({ ia_active: true });
    expect(r3.texte).not.toBe("");

    // Message lié à la réclamation : rendu à l'équipe, IA de nouveau en pause.
    const r4 = await client(b, "Et pour la boisson qui manquait, j'attends toujours une réponse");
    expect(r4.resultat).toBe("transfert");
    expect(r4.texte).toContain("l'équipe qui s'occupe déjà de ta réclamation sur la commande #007");
    expect(r4.genererReponse).not.toHaveBeenCalled();
    expect(b.table("conversations")[0]).toMatchObject({ ia_active: false, ia_pause_raison: "transfert_outil" });

    // Pendant la pause, un message sur la réclamation n'a pas de réponse.
    const r5 = await client(b, "Il manque toujours la boisson");
    expect(r5.resultat).toBe("pause");
  });

  it("#008 : limite de gestes atteinte → raison détaillée et geste qui aurait été proposé, accordable d'un clic", async () => {
    const b = base2251([BURGER, COCA], 8);
    b.inserer("restaurant_reclamations", { id: "r006", gestionnaire_id: G, etablissement_id: E, commande_id: "c006", contact_id: CONTACT, statut: "acceptee", created_at: "2026-12-23T21:11:34Z", maj_le: "2026-12-23T21:12:43Z", valide_le: null, geste: { type: "code", montant_type: "montant", valeur: 3, cout: 3, code: "MERCIJFNXY", devise: "EUR", expire_le: "2027-01-22T21:12:43Z" } });
    await client(b, "J'ai reçu la commande mais il manque le coca");
    await client(b, "Coca-cola", { choix: "RECL_PLAT:1" });
    const r = await client(b, "C'est tout", { choix: "RECL_PLATS_OK" });
    expect(r.resultat).toBe("transfert");
    const rec = b.table("restaurant_reclamations").find((x) => x.commande_id === CMD)!;
    expect(rec).toMatchObject({ statut: "transferee", motif_transfert: "limite", motif_detail: "Limite atteinte : 1 geste sur 30 jours, dernier code MERCIJFNXY le 23/12" });
    expect(rec.geste).toMatchObject({ type: "code", valeur: 2.5, code: "" });
    const notif = String(notifications(b, "reclamation_commande")[0].message).replace(/[\u00a0\u202f]/g, " ");
    expect(notif).toContain("Limite atteinte : 1 geste sur 30 jours, dernier code MERCIJFNXY le 23/12");
    expect(notif).toContain("Geste qui aurait été proposé : une réduction de 2,50 €");
    expect(String(commande(b).reclamation_geste)).toContain("Limite atteinte");

    // Dossier sur l'écran Commandes, accordé d'un clic.
    const dossiers = await listerDossiersReclamation(b.client(), G, E, plus(10));
    const d = dossiers.find((x) => x.commandeId === CMD)!;
    expect(d).toMatchObject({ statut: "transferee", aDecider: true, motifDetail: "Limite atteinte : 1 geste sur 30 jours, dernier code MERCIJFNXY le 23/12" });
    const envoyerTexte = vi.fn(async () => null);
    const v = await validerGesteReclamation(b.client(), G, rec.id, { maintenant: plus(12), aleatoire: () => 0.1, envoyerTexte: envoyerTexte as never });
    expect(v.code).toMatch(/^MERCI[A-Z0-9]{5}$/);
    expect(b.table("restaurant_reclamations").find((x) => x.commande_id === CMD)).toMatchObject({ statut: "acceptee" });
    expect(envoyerTexte).toHaveBeenCalledTimes(1);
  });

  it("#008 : « Ne pas accorder » sur un dossier transféré : aucun code, aucun message automatique au client", async () => {
    const b = base2251([BURGER, COCA], 8);
    b.inserer("restaurant_reclamations", { id: "r006", gestionnaire_id: G, etablissement_id: E, commande_id: "c006", contact_id: CONTACT, statut: "acceptee", created_at: plus(-60).toISOString(), maj_le: plus(-60).toISOString(), geste: { type: "code", code: "MERCIJFNXY", expire_le: "2027-01-22T21:12:43Z" } });
    await client(b, "J'ai reçu la commande mais il manque le coca");
    await client(b, "Coca-cola", { choix: "RECL_PLAT:1" });
    await client(b, "C'est tout", { choix: "RECL_PLATS_OK" });
    const rec = b.table("restaurant_reclamations").find((x) => x.commande_id === CMD)!;
    const envoyerTexte = vi.fn(async () => null);
    const r = await refuserGesteReclamation(b.client(), G, rec.id, { maintenant: plus(12), envoyerTexte: envoyerTexte as never });
    expect(r.clientPrevenu).toBeNull();
    expect(envoyerTexte).not.toHaveBeenCalled();
    expect(b.table("restaurant_reclamations").find((x) => x.commande_id === CMD)).toMatchObject({ statut: "refusee" });
  });

  it("#008 : 35 min de préparation saisies à 22:56 → « vers 00:01 cette nuit » ; « demain » seulement le lendemain dans le fuseau", () => {
    const accepte = new Date("2026-12-23T22:56:01Z");
    const c = { numero: 8, mode: "livraison", pret_estime_le: new Date(accepte.getTime() + 35 * 60_000).toISOString(), livraison_arrivee_eta: null, motif_refus: null } as never;
    const t = messageSuivi("acceptee", c, "Restaurant", accepte, "Africa/Dakar", { delaiLivraisonMinutes: 30 });
    expect(t).toBe("Bonne nouvelle, on a lancé la préparation de ta commande #008 ! Elle arrivera chez toi vers 00:01 cette nuit.");
    // Départ du livreur 20 s plus tard : arrivée = départ + trajet.
    const depart = new Date("2026-12-23T22:56:20Z");
    expect(instantSuivi("en_livraison", c, depart, 30)?.toISOString()).toBe("2026-12-23T23:26:20.000Z");
    expect(libelleHeureSuivi("2026-12-23T23:30:00Z", accepte, "Africa/Dakar")).toBe("23:30");
    // Paris (UTC+1) : 23:30 UTC est déjà le 24 → le lendemain de 22:56 UTC (23:56 à Paris).
    expect(libelleHeureSuivi("2026-12-23T23:30:00Z", accepte, "Europe/Paris")).toBe("00:30 cette nuit");
    expect(libelleHeureSuivi("2026-12-24T12:30:00Z", accepte, "Africa/Dakar")).toBe("12:30 demain");
    expect(libelleHeureSuivi("2026-12-23T23:59:00Z", new Date("2026-12-23T08:00:00Z"), "Africa/Dakar")).toBe("23:59");
  });

  it("détecteurs : rétractation, message lié à la réclamation, texte de la limite", () => {
    for (const t of ["Ah oui c'est vrai désolé", "Autant pour moi", "Non c'est bon, tout va bien", "Désolé", "Je l'ai trouvée, elle était dans le sac", "Laisse tomber"]) expect(retractation(t), t).toBe(true);
    for (const t of ["Il manquait une boisson", "C'est vrai mais il manque le coca", "Le burger était froid", "Je veux être remboursé", "Bonjour"]) expect(retractation(t), t).toBe(false);
    expect(messageLieReclamation({ texte: "Je voudrais commander" })).toBe(false);
    expect(messageLieReclamation({ texte: "Il manque toujours le coca" })).toBe(true);
    expect(messageLieReclamation({ texte: null, image: true })).toBe(true);
    expect(detailLimite(1, 30, { code: "MERCIJFNXY", le: "2026-12-23T21:12:43Z" })).toBe("Limite atteinte : 1 geste sur 30 jours, dernier code MERCIJFNXY le 23/12");
  });
});

describe("Rejeu de « Oui mais il manquait la boisson » dans chaque mode", () => {
  it("« Par l'équipe » (par défaut) : excuses, réclamation enregistrée, transfert, IA en pause", async () => {
    const b = base();
    const r = await client(b, "Oui mais il manquait la boisson");
    expect(r.resultat).toBe("transfert");
    expect(r.genererReponse).not.toHaveBeenCalled();
    expect(r.texte).toBe("Je suis désolé pour ce souci avec ta commande #004. Je préviens tout de suite l'équipe, qui revient vers toi ici très vite.");
    expect(reclamation(b)).toMatchObject({ mode: "equipe", statut: "transferee", type: "manquant", plats: ["Bissap"], motif_transfert: "mode_equipe", traitee_sans_equipe: false });
    expect(commande(b).reclamation_le).toBeTruthy();
    expect(commande(b).reclamation_resume).toContain("Article manquant : 1 × Bissap");
    expect(notifications(b, "reclamation_commande")[0].lien).toBe(`/dashboard/messages?c=${CONV}`);
    expect(b.table("conversations")[0]).toMatchObject({ ia_active: false, ia_pause_raison: "transfert_outil" });
    expect(r.notifierEquipe).toHaveBeenCalled();
  });

  it("« Mixte » : articles de la commande affichés (liste), choix, puis transfert avec un résumé clair", async () => {
    const b = base({ mode: "mixte" });
    const { r1, r2, r3 } = await bissapManquant(b);
    expect(r1.resultat).toBe("reponse");
    expect(r1.texte).toBe("Désolé ! Voici ta commande #004 : 1 × Yassa poulet, 1 × Bissap. Quel article manquait ? Choisis-le dans la liste.");
    expect(r1.interactif?.items?.map((x) => x.id)).toEqual(["RECL_PLAT:0", "RECL_PLAT:1"]);
    expect(r2.texte).toBe("C'est noté. Un autre article était concerné ? Sinon, touche « C'est tout ».");
    expect(r2.interactif?.items?.map((x) => x.id)).toEqual(["RECL_PLATS_OK", "RECL_PLAT:0"]);
    expect(r3.resultat).toBe("transfert");
    expect(r3.texte).toBe("Merci, j'ai tout noté (article manquant : Bissap). Je transmets à l'équipe, qui revient vers toi ici très vite.");
    expect(reclamation(b)).toMatchObject({ mode: "mixte", statut: "transferee", motif_transfert: "mode_mixte", verifie: true });
    expect(commande(b).reclamation_resume).toBe("Article manquant : 1 × Bissap · « Oui mais il manquait la boisson »");
  });

  it("« Par l'assistant » (validation par l'équipe, par défaut) : demande transmise, dossier à valider, code après validation", async () => {
    const b = base(ASSISTANT);
    const { r3 } = await bissapManquant(b);
    expect(r3.resultat).toBe("reponse");
    expect(r3.texte).toBe("Merci, j'ai tout noté (article manquant : Bissap). Ta demande est transmise à l'équipe : tu auras une réponse ici rapidement.");
    expect(r3.interactif).toBeUndefined();
    // Geste proportionnel : 2 000 F CFA réglés, plafonnés au prix du Bissap (1 000).
    expect(reclamation(b)).toMatchObject({ statut: "a_valider", geste: expect.objectContaining({ type: "code", valeur: 1000, cout: 1000, code: "" }) });
    expect(b.table("conversations")[0].ia_active).toBe(true);
    expect(notifications(b, "reclamation_a_valider")[0]).toMatchObject({ titre: "Geste à valider : commande #004", lien: `/dashboard/restaurant/commandes?e=${E}#reclamations` });
    expect(String(commande(b).reclamation_geste).replace(/[\u00a0\u202f]/g, " ")).toMatch(/^À valider : une réduction de 1 000/);
    expect(await gestesValables(b.client(), G, CONTACT, E, plus(30))).toEqual([]);

    // Pendant l'attente, un autre message va à l'assistant.
    const attente = await client(b, "Vous avez des menus ce soir ?");
    expect(attente.genererReponse).toHaveBeenCalled();

    const dossiers = await listerDossiersReclamation(b.client(), G, E, plus(10));
    expect(dossiers[0]).toMatchObject({ statut: "a_valider", numero: "#004", articles: [{ nom: "Bissap", quantite: 1, montant: 1000 }] });

    const envoyerTexte = vi.fn(async () => null);
    const v = await validerGesteReclamation(b.client(), G, reclamation(b).id, { maintenant: plus(15), envoyerTexte: envoyerTexte as never });
    expect(v.clientPrevenu).toBe(true);
    expect(v.code).toMatch(/^MERCI[A-Z2-9]{5}$/);
    const texte = String((envoyerTexte.mock.calls[0] as unknown[])[2]).replace(/[\u00a0\u202f]/g, " ");
    expect(texte).toContain("Bonne nouvelle : l'équipe a validé ta demande pour la commande #004. Une réduction de 1 000 F CFA sur ta prochaine commande.");
    expect(texte).toContain(`Ton code : ${v.code}`);
    expect(reclamation(b)).toMatchObject({ statut: "acceptee", traitee_sans_equipe: true, client_prevenu: true });
    await expect(validerGesteReclamation(b.client(), G, reclamation(b).id, { maintenant: plus(16), envoyerTexte: envoyerTexte as never })).rejects.toThrow(/plus en attente/);

    const gestes = await gestesValables(b.client(), G, CONTACT, E, plus(60));
    const o = calculerOffres({ sousTotal: 6000, exp: lireExperience({}), devise: "XOF", premiereCommande: false, code: null, produits: [], gestes, maintenant: plus(60) });
    expect(o.remises).toEqual([{ type: "geste", code: v.code, libelle: `Geste ${v.code}`, montant: 1000 }]);
  });

  it("« Par l'assistant » sans validation : geste proposé au client, accepté → code personnel", async () => {
    const b = base(SANS_VALIDATION);
    const { r3 } = await bissapManquant(b);
    expect(r3.texte).toBe("Merci pour ces précisions, et encore désolé. Pour me faire pardonner, je te propose une réduction de 1 000 F CFA sur ta prochaine commande. Ça te va ?");
    expect(r3.interactif?.boutons?.map((x) => x.id)).toEqual(["RECL_OUI", "RECL_NON"]);
    const r4 = await client(b, "Oui, merci", { choix: "RECL_OUI" });
    const g = reclamation(b).geste as { code: string };
    expect(r4.texte).toContain(`Ton code : ${g.code}`);
    expect(reclamation(b)).toMatchObject({ statut: "acceptee", traitee_sans_equipe: true });
    expect(notifications(b, "reclamation_geste")).toHaveLength(1);
    expect(commande(b).reclamation_geste).toContain(g.code);
  });
});

describe("Décision de l'équipe, annulation, rappel", () => {
  it("refus d'un clic : aucun code, client prévenu", async () => {
    const b = base(ASSISTANT);
    await bissapManquant(b);
    const envoyerTexte = vi.fn(async () => null);
    await refuserGesteReclamation(b.client(), G, reclamation(b).id, { maintenant: plus(10), envoyerTexte: envoyerTexte as never });
    expect(String((envoyerTexte.mock.calls[0] as unknown[])[2])).toBe("L'équipe a examiné ta demande pour la commande #004 et ne peut pas accorder de geste cette fois-ci. Elle reste disponible ici si tu veux en parler.");
    expect(reclamation(b)).toMatchObject({ statut: "refusee", geste: expect.objectContaining({ code: "" }) });
    expect(commande(b).reclamation_geste).toBe("Geste refusé par votre équipe");
    expect(await gestesValables(b.client(), G, CONTACT, E, plus(30))).toEqual([]);
  });

  it("annulation d'un code tant qu'il n'a pas servi ; refusée une fois utilisé", async () => {
    const b = base(ASSISTANT);
    await bissapManquant(b);
    const { code } = await validerGesteReclamation(b.client(), G, reclamation(b).id, { maintenant: plus(10), envoyerTexte: envoiOk as never });
    await annulerGesteReclamation(b.client(), G, reclamation(b).id, plus(20));
    expect(await gestesValables(b.client(), G, CONTACT, E, plus(30))).toEqual([]);
    expect(commande(b).reclamation_geste).toMatch(/\(annulé\)$/);
    await expect(annulerGesteReclamation(b.client(), G, reclamation(b).id, plus(21))).rejects.toThrow(/déjà annulé/);

    const b2 = base(ASSISTANT);
    await bissapManquant(b2);
    const v = await validerGesteReclamation(b2.client(), G, reclamation(b2).id, { maintenant: plus(10), envoyerTexte: envoiOk as never });
    b2.inserer("restaurant_commandes", { id: "suivante", gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT, statut: "nouvelle", remises: [{ type: "geste", code: v.code, montant: 1000 }], created_at: plus(40).toISOString() });
    await expect(annulerGesteReclamation(b2.client(), G, reclamation(b2).id, plus(50))).rejects.toThrow(/déjà été utilisé/);
    expect(code).toMatch(/^MERCI/);
  });

  it("rappel unique à l'équipe sans validation après le délai réglé (30 min par défaut)", async () => {
    const b = base(ASSISTANT);
    await bissapManquant(b);
    const t0 = Date.parse(String(reclamation(b).maj_le));
    const apres = (min: number) => new Date(t0 + min * 60_000);
    expect((await rappelerValidations(b.client(), apres(20))).rappels).toBe(0);
    expect((await rappelerValidations(b.client(), apres(31))).rappels).toBe(1);
    expect((await rappelerValidations(b.client(), apres(80))).rappels).toBe(0);
    expect(notifications(b, "reclamation_a_valider").map((n) => n.titre)).toEqual(["Geste à valider : commande #004", "Rappel : geste à valider, commande #004"]);
  });
});

describe("Vérification, geste proportionnel, photo, fréquence", () => {
  it("qualité : photo obligatoire ; % plafonné au prix de l'article concerné ; photo gardée pour le dossier", async () => {
    const b = base({ ...SANS_VALIDATION, plafond: 3000 }, { total: 9000 });
    const r1 = await client(b, "Non pas trop, il y a eu un souci");
    expect(r1.texte).toBe("Je suis vraiment désolé pour ta commande #004. Qu'est-ce qui n'allait pas ?");
    expect(r1.interactif?.items?.map((x) => x.id)).toEqual(["RECL_TYPE:manquant", "RECL_TYPE:erreur", "RECL_TYPE:retard", "RECL_TYPE:qualite"]);
    const r2 = await client(b, "Qualité", { choix: "RECL_TYPE:qualite" });
    expect(r2.texte).toContain("Quel article posait problème ?");
    const r3 = await client(b, "Le bissap était chaud");
    expect(r3.texte).toContain("Si tu as une photo");
    const r4 = await client(b, null, { image: true, media: `${G}/${CONTACT}/SM1.jpg` });
    // 20 % de 9 000 = 1 800, plafonné au prix du Bissap (1 000).
    expect(r4.texte).toContain("20 % de réduction sur ta prochaine commande (1 000 F CFA au plus)");
    expect(reclamation(b)).toMatchObject({ type: "qualite", plats: ["Bissap"], photos: [`${G}/${CONTACT}/SM1.jpg`], statut: "proposee" });
    expect((reclamation(b).geste as { cout: number }).cout).toBe(1000);
  });

  it("qualité ou erreur sans photo : transfert à l'équipe", async () => {
    const b = base(ASSISTANT);
    await client(b, "Le yassa était froid");
    await client(b, "Yassa poulet", { choix: "RECL_PLAT:0" });
    await client(b, "C'est tout", { choix: "RECL_PLATS_OK" });
    const r = await client(b, "Pas de photo", { choix: "RECL_PHOTO_NON" });
    expect(r.resultat).toBe("transfert");
    expect(reclamation(b).motif_transfert).toBe("sans_photo");
  });

  it("plat offert : c'est l'article concerné qui est offert, pas un autre", async () => {
    const b = base(SANS_VALIDATION);
    b.table("restaurant_etablissements")[0].experience = { reclamations: { ...SANS_VALIDATION, plafond: 6000 } };
    await client(b, "Erreur de commande, j'ai reçu un mafé au lieu du yassa");
    const r1 = await client(b, "Yassa poulet", { choix: "RECL_PLAT:0" });
    expect(r1.texte).toContain("Un autre article");
    await client(b, "non c'est tout");
    const r = await client(b, null, { image: true, media: `${G}/${CONTACT}/SM2.jpg` });
    expect(r.texte).toContain("Yassa poulet offert à ta prochaine commande");
    expect(reclamation(b).geste).toMatchObject({ type: "plat_offert", produit_id: YASSA, cout: 5000 });
  });

  it("retard : pas de choix d'article, livraison offerte (plafonnée)", async () => {
    const b = base(SANS_VALIDATION);
    const r = await client(b, "Oui mais c'est arrivé avec 1h de retard");
    expect(r.texte).toContain("la livraison offerte à ta prochaine commande");
    await client(b, "ok merci");
    const gestes = await gestesValables(b.client(), G, CONTACT, E, plus(30));
    const o = calculerOffres({ sousTotal: 6000, exp: lireExperience({}), devise: "XOF", premiereCommande: false, code: null, produits: [], gestes, fraisLivraison: 1000, livraison: true, maintenant: plus(30) });
    expect(o.remises[0]).toMatchObject({ type: "geste", montant: 1000 });
  });

  it("au-delà de 2 réclamations sur 90 jours : transfert systématique avec l'historique", async () => {
    const b = base(ASSISTANT);
    for (const [i, jours] of [[1, 10], [2, 40]] as const) {
      b.inserer("restaurant_commandes", { id: `ancienne-${i}`, gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT, numero: i, statut: "terminee", created_at: plus(-jours * 1440).toISOString() });
      b.inserer("restaurant_reclamations", { id: `r-${i}`, gestionnaire_id: G, etablissement_id: E, commande_id: `ancienne-${i}`, contact_id: CONTACT, type: "manquant", statut: "transferee", created_at: plus(-jours * 1440).toISOString(), maj_le: plus(-jours * 1440).toISOString() });
    }
    const r = await client(b, "Oui mais il manquait la boisson");
    expect(r.resultat).toBe("transfert");
    const nouvelle = b.table("restaurant_reclamations").find((x) => x.commande_id === CMD)!;
    expect(nouvelle).toMatchObject({ motif_transfert: "frequence" });
    expect((nouvelle.historique as unknown[]).length).toBe(2);
    expect(String(notifications(b, "reclamation_commande")[0].message)).toContain("Déjà 2 réclamations sur 90 jours : #001 (article manquant");
  });

  it("aucun geste prévu, limite d'un geste par période, geste refusé : transfert à l'équipe", async () => {
    const sans = base({ ...ASSISTANT, gestes: { ...GESTES, manquant: { type: "aucun" } } });
    expect((await bissapManquant(sans)).r3.resultat).toBe("transfert");
    expect(reclamation(sans).motif_transfert).toBe("sans_geste");

    const limite = base(ASSISTANT);
    limite.inserer("restaurant_reclamations", { id: "ancienne", gestionnaire_id: G, etablissement_id: E, commande_id: "autre", contact_id: CONTACT, statut: "acceptee", created_at: plus(-10 * 1440).toISOString(), maj_le: plus(-10 * 1440).toISOString(), geste: { code: "MERCIAAAAA" } });
    expect((await bissapManquant(limite)).r3.resultat).toBe("transfert");
    expect(limite.table("restaurant_reclamations").find((x) => x.commande_id === CMD)?.motif_transfert).toBe("limite");

    const refus = base(SANS_VALIDATION);
    await bissapManquant(refus);
    const r = await client(refus, "Non, ça ne me va pas");
    expect(r.resultat).toBe("transfert");
    expect(r.texte).toBe("Je comprends. Je transmets à l'équipe, qui revient vers toi ici très vite pour trouver une solution.");
    expect(reclamation(refus)).toMatchObject({ statut: "transferee", motif_transfert: "refus" });
  });
});

describe("Garde-fous communs à tous les modes", () => {
  it("remboursement demandé : jamais automatique, transfert ; payée en ligne → « À rembourser »", async () => {
    for (const mode of ["equipe", "mixte", "assistant"]) {
      const b = base({ mode, gestes: GESTES, plafond: 3000 }, { paiement: "payee" });
      const r = await client(b, "Il manquait la boisson, je veux être remboursé");
      expect(r.resultat).toBe("transfert");
      expect(r.texte).toContain("Je transmets ta demande de remboursement à l'équipe");
      expect(commande(b).paiement_statut).toBe("a_rembourser");
      expect(notifications(b, "commande_a_rembourser")).toHaveLength(1);
      expect(reclamation(b)).toMatchObject({ remboursement_demande: true, motif_transfert: "remboursement" });
    }
  });

  it("malaise, insultes, menace d'avis, client très mécontent : transfert immédiat même en mode assistant", async () => {
    const cas: [string, string][] = [
      ["J'ai été malade toute la nuit après votre plat", "sante"],
      ["Votre livreur est un connard", "insulte"],
      ["Je vais vous mettre une étoile sur Google", "menace"],
      ["C'est INADMISSIBLE, plus jamais", "colere"],
    ];
    for (const [texte, motif] of cas) {
      const b = base(ASSISTANT);
      await client(b, "Non, il y a eu un souci");
      const r = await client(b, texte);
      expect(r.resultat).toBe("transfert");
      expect(reclamation(b).motif_transfert).toBe(motif);
      if (motif === "sante") expect(r.texte).toContain("contacte un médecin ou les urgences");
    }
  });

  it("plainte écrite sans le message de bonne réception, juste après la commande ; réponse positive : rien", async () => {
    const b = base({ mode: "mixte" });
    b.table("restaurant_avis").length = 0;
    const r = await client(b, "Bonjour, il manquait le bissap dans ma commande");
    expect(r.resultat).toBe("reponse");
    expect(r.texte).toContain("Voici ta commande #004");
    expect(reclamation(b)).toMatchObject({ type: "manquant", statut: "collecte" });

    const content = base(ASSISTANT);
    const r2 = await client(content, "Oui tout était parfait, merci !");
    expect(r2.genererReponse).toHaveBeenCalled();
    expect(content.table("restaurant_reclamations")).toHaveLength(0);
  });
});

describe("Lecture et réglages", () => {
  const ARTICLES = [
    { nom: "Burger Royal", quantite: 1, montant: 13, ref_id: "b", type: "produit" as const, categorie: "Burgers" },
    { nom: "Coca-cola", quantite: 2, montant: 5, ref_id: "c", type: "produit" as const, categorie: "Boissons" },
  ];

  it("articles cités : dans la commande, absents, plats du menu, numéros", () => {
    expect(analyserCitation("Il manquait une boisson", [ARTICLES[0]])).toEqual({ trouves: [], absents: ["boisson"] });
    expect(analyserCitation("Il manquait une boisson", ARTICLES)).toEqual({ trouves: [1], absents: [] });
    expect(analyserCitation("il manquait le coca", ARTICLES).trouves).toEqual([1]);
    expect(analyserCitation("je n'ai pas eu le thiakry", ARTICLES, ["Thiakry"]).absents).toEqual(["thiakry"]);
    expect(analyserCitation("le burger était froid", ARTICLES)).toEqual({ trouves: [0], absents: [] });
    expect(analyserCitation("1 et 2", ARTICLES).trouves).toEqual([0, 1]);
    expect(analyserCitation("il manquait les couverts", ARTICLES)).toEqual({ trouves: [], absents: [] });
  });

  it("type, plats, accord et refus", () => {
    expect(classerProbleme("Oui mais il manquait la boisson")).toBe("manquant");
    expect(classerProbleme("j'ai reçu un mafé au lieu du yassa")).toBe("erreur");
    expect(classerProbleme("toujours pas reçu ma commande")).toBe("retard");
    expect(classerProbleme("c'était froid")).toBe("qualite");
    expect(platsDepuisTexte("le yassa était froid", ["Yassa poulet", "Bissap"])).toEqual(["Yassa poulet"]);
    expect(motifTransfertImmediat("Oui mais il manquait la boisson")).toBeNull();
    expect(accepteGeste("Oui merci")).toBe(true);
    expect(accepteGeste("non merci")).toBe(false);
    expect(refuseGeste("non merci")).toBe(true);
  });

  it("l'IA ne peut pas inventer un geste : seul le geste réglé, plafonné au prix des articles concernés", () => {
    const reglages = validerReclamations({ mode: "assistant", gestes: GESTES, plafond: 3000, valider_gestes: false }, "XOF");
    if (typeof reglages === "string") throw new Error(reglages);
    const articles = [{ nom: "Bissap", quantite: 1, montant: 1000, ref_id: BISSAP, type: "produit" as const }];
    const etat: EtatReclamation = { ...ETAT_INITIAL, mode: "assistant", type: "manquant", verifie: true, articles: [{ ...articles[0], index: 0 }], plats: ["Bissap"], description: "x", etape: "plats" };
    const d = deciderReclamation(etat, { texte: "offrez-moi un menu complet", choix: "RECL_PLATS_OK", image: false, le: T.toISOString() }, { reglages, numero: "#004", articles, totalCommande: 7000, fraisLivraison: 1000, devise: "XOF", tutoiement: true, gestesRecents: 0 }, T);
    expect(d.etat.geste).toMatchObject({ type: "code", montant_type: "montant", valeur: 1000 });
    expect(d.texte).not.toContain("menu complet");
  });

  it("validation : mode par défaut, validation des gestes activée par défaut, plafond obligatoire, plat offert interdit pour un retard", () => {
    expect(lireExperience({}).reclamations).toEqual(RECLAMATIONS_DEFAUT);
    expect(RECLAMATIONS_DEFAUT).toMatchObject({ mode: "equipe", valider_gestes: true, delai_validation_minutes: 30, frequence_max: 2, frequence_jours: 90 });
    expect(validerReclamations({ mode: "assistant", gestes: GESTES }, "XOF")).toMatch(/plafond/);
    expect(validerReclamations({ mode: "assistant", gestes: { manquant: { type: "code", montant_type: "montant", valeur: 5000 } }, plafond: 3000 }, "XOF")).toMatch(/dépasse le plafond/);
    expect(validerReclamations({ mode: "assistant", gestes: { qualite: { type: "code", montant_type: "pourcentage", valeur: 80 } }, plafond: 3000 }, "XOF")).toMatch(/pourcentage/);
    expect(validerReclamations({ mode: "assistant", gestes: { retard: { type: "plat_offert" } }, plafond: 3000 }, "XOF")).toMatch(/plat offert/);
    expect(validerReclamations({ mode: "mixte", frequence_max: 0 }, "XOF")).toMatch(/nombre de réclamations/);
    const ok = validerExperience({ reclamations: { mode: "mixte", valider_gestes: false, delai_validation_minutes: 60 } }, "XOF");
    expect(typeof ok === "string" ? ok : ok.reclamations).toMatchObject({ mode: "mixte", valider_gestes: false, delai_validation_minutes: 60 });
  });

  it("statistiques : par type, gestes et coût (codes annulés exclus), part traitée sans l'équipe", () => {
    const s = calculerReclamations([
      { type: "manquant", statut: "acceptee", traitee_sans_equipe: true, geste: { cout: 2000, devise: "XOF" } },
      { type: "manquant", statut: "transferee", traitee_sans_equipe: false, geste: null },
      { type: "retard", statut: "acceptee", traitee_sans_equipe: true, geste: { cout: 1000, devise: "XOF" } },
      { type: "erreur", statut: "acceptee", traitee_sans_equipe: true, geste: { cout: 500, devise: "XOF" }, geste_annule_le: T.toISOString() },
      { type: null, statut: "transferee", traitee_sans_equipe: false, geste: null },
    ]);
    expect(s).toMatchObject({ total: 5, gestes: 2, sansEquipe: 3, cout: [{ devise: "XOF", montant: 3000 }] });
    expect(s.parType).toEqual({ manquant: 2, erreur: 1, retard: 1, qualite: 0, autre: 1 });
  });
});
