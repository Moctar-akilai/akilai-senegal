import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import type { Conversation } from "@/lib/canaux/conversations";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import { calculerOffres, lireExperience, validerExperience } from "@/lib/restaurant/experience-commun";
import { gestesValables } from "@/lib/restaurant/reclamations";
import {
  accepteGeste,
  calculerReclamations,
  classerProbleme,
  deciderReclamation,
  motifTransfertImmediat,
  platsDepuisTexte,
  RECLAMATIONS_DEFAUT,
  refuseGeste,
  validerReclamations,
  type EtatReclamation,
} from "@/lib/restaurant/reclamations-commun";

// Réclamations après une commande (migration 060) : trois modes réglés par
// établissement, garde-fous communs, geste écrit par le serveur.

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CMD = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const DESSERT = "dededede-dede-4ede-8ede-dededededede";
const T = new Date("2026-12-23T20:30:00Z");
const plus = (min: number) => new Date(T.getTime() + min * 60_000);

const GESTES = {
  manquant: { type: "code", montant_type: "montant", valeur: 2000 },
  erreur: { type: "plat_offert", produit_id: DESSERT },
  retard: { type: "livraison_offerte" },
  qualite: { type: "code", montant_type: "pourcentage", valeur: 20 },
};

function base(reclamations: Record<string, unknown> = { mode: "equipe" }, p: { paiement?: string; total?: number; ton?: string } = {}) {
  const b = new BaseMemoire({ restaurant_reclamations: [{ colonnes: ["commande_id"] }] });
  b.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["restaurant"], fuseau_horaire: "Africa/Dakar" });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa", telephone: "+221770000001", memoire: {} });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", ia_active: true, ia_pause_raison: null, ia_pause_le: null, statut: "ouvert" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "XOF", experience: { ton: p.ton ?? "tutoiement", reclamations }, livraison: { delai_minutes: 30 } });
  b.inserer("restaurant_produits", { id: DESSERT, gestionnaire_id: G, etablissement_id: E, nom: "Thiakry", prix: 1500, statut: "en_vente" });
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
      { id: "l1", type: "produit", ref_id: "p1", nom: "Yassa poulet", quantite: 1, prix_unitaire: 5000, options: [], choix: [], remarque: null },
      { id: "l2", type: "produit", ref_id: "p2", nom: "Bissap", quantite: 1, prix_unitaire: 1000, options: [], choix: [], remarque: null },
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
async function client(b: BaseMemoire, texte: string | null, p: { choix?: string; image?: boolean } = {}) {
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
  return { resultat, texte: ((appel?.[0] as string) ?? "").replace(/[\u00a0\u202f]/g, " "), interactif: (envoyerInteractif.mock.calls[0] as unknown[] | undefined)?.[1] as { type: string; boutons?: { id: string }[]; items?: { id: string; titre: string }[] } | undefined, genererReponse, notifierEquipe };
}

const reclamation = (b: BaseMemoire) => b.table("restaurant_reclamations")[0] as Record<string, unknown>;
const commande = (b: BaseMemoire) => b.table("restaurant_commandes")[0] as Record<string, unknown>;
const notifications = (b: BaseMemoire, type: string) => b.table("notifications").filter((n) => n.type === type) as Record<string, unknown>[];

describe("Rejeu de « Oui mais il manquait la boisson » dans chaque mode", () => {
  it("« Par l'équipe » (par défaut) : excuses, réclamation enregistrée, transfert, IA en pause", async () => {
    const b = base();
    const r = await client(b, "Oui mais il manquait la boisson");
    expect(r.resultat).toBe("transfert");
    expect(r.genererReponse).not.toHaveBeenCalled();
    expect(r.texte).toBe("Je suis désolé pour ce souci avec ta commande #004. Je préviens tout de suite l'équipe, qui revient vers toi ici très vite.");
    expect(reclamation(b)).toMatchObject({ mode: "equipe", statut: "transferee", type: "manquant", plats: ["la boisson"], motif_transfert: "mode_equipe", traitee_sans_equipe: false });
    expect(commande(b).reclamation_le).toBeTruthy();
    expect(commande(b).reclamation_resume).toContain("Article manquant : la boisson");
    expect(notifications(b, "reclamation_commande")[0].lien).toBe(`/dashboard/messages?c=${CONV}`);
    expect(b.table("conversations")[0]).toMatchObject({ ia_active: false, ia_pause_raison: "transfert_outil" });
    expect(r.notifierEquipe).toHaveBeenCalled();
  });

  it("« Mixte » : détails déjà donnés → confirmation au client puis transfert avec un résumé clair", async () => {
    const b = base({ mode: "mixte" });
    const r = await client(b, "Oui mais il manquait la boisson");
    expect(r.resultat).toBe("transfert");
    expect(r.texte).toBe("Merci, j'ai tout noté (article manquant : la boisson). Je transmets à l'équipe, qui revient vers toi ici très vite.");
    expect(reclamation(b)).toMatchObject({ mode: "mixte", statut: "transferee", motif_transfert: "mode_mixte" });
    expect(notifications(b, "reclamation_commande")[0].message).toContain("Article manquant : la boisson · « Oui mais il manquait la boisson »");
    expect(commande(b).reclamation_resume).toBe("Article manquant : la boisson · « Oui mais il manquait la boisson »");
  });

  it("« Par l'assistant » : geste du restaurant proposé, accepté → code personnel ; équipe notifiée ; appliqué à la commande suivante", async () => {
    const b = base({ mode: "assistant", gestes: GESTES, plafond: 3000 });
    const r = await client(b, "Oui mais il manquait la boisson");
    expect(r.resultat).toBe("reponse");
    expect(r.texte).toBe("Merci pour ces précisions, et encore désolé. Pour me faire pardonner, je te propose une réduction de 2 000 F CFA sur ta prochaine commande. Ça te va ?");
    expect(r.interactif?.boutons?.map((x) => x.id)).toEqual(["RECL_OUI", "RECL_NON"]);
    expect(reclamation(b)).toMatchObject({ statut: "proposee", etape: "geste" });
    expect(b.table("conversations")[0].ia_active).toBe(true);

    const r2 = await client(b, "Oui, merci", { choix: "RECL_OUI" });
    expect(r2.resultat).toBe("reponse");
    const g = reclamation(b).geste as { code: string; cout: number; expire_le: string };
    expect(g.code).toMatch(/^MERCI[A-Z2-9]{5}$/);
    expect(g.cout).toBe(2000);
    expect(r2.texte).toContain(`Ton code : ${g.code} (valable une fois, jusqu'au`);
    expect(r2.texte).toContain("appliqué automatiquement à ta prochaine commande");
    expect(reclamation(b)).toMatchObject({ statut: "acceptee", traitee_sans_equipe: true });
    expect(notifications(b, "reclamation_geste")[0].message).toContain(`code ${g.code}`);
    expect(notifications(b, "reclamation_commande")).toHaveLength(0);
    expect(commande(b).reclamation_geste).toContain(g.code);
    // Avis Google toujours bloqué par la réclamation.
    expect(commande(b).reclamation_le).toBeTruthy();

    // Commande suivante : code appliqué tout seul, une fois.
    const gestes = await gestesValables(b.client(), G, CONTACT, E, plus(60));
    expect(gestes.map((x) => x.code)).toEqual([g.code]);
    const exp = lireExperience({});
    const o = calculerOffres({ sousTotal: 6000, exp, devise: "XOF", premiereCommande: false, code: null, produits: [], gestes, maintenant: plus(60) });
    expect(o.remises).toEqual([{ type: "geste", code: g.code, libelle: `Geste ${g.code}`, montant: 2000 }]);
    expect(calculerOffres({ sousTotal: 6000, exp, devise: "XOF", premiereCommande: false, code: null, produits: [], gestes, codesUtilises: [g.code], maintenant: plus(60) }).remise).toBe(0);
  });
});

describe("Par l'assistant : recueil des détails et gestes", () => {
  it("problème pas clair → type demandé (liste), puis plats, puis photo pour la qualité ; % plafonné", async () => {
    const b = base({ mode: "assistant", gestes: GESTES, plafond: 1000 }, { total: 9000 });
    const r1 = await client(b, "Non pas trop, il y a eu un souci");
    expect(r1.texte).toBe("Je suis vraiment désolé pour ta commande #004. Qu'est-ce qui n'allait pas ?");
    expect(r1.interactif?.items?.map((x) => x.id)).toEqual(["RECL_TYPE:manquant", "RECL_TYPE:erreur", "RECL_TYPE:retard", "RECL_TYPE:qualite"]);
    const r2 = await client(b, "Qualité", { choix: "RECL_TYPE:qualite" });
    expect(r2.texte).toBe("Désolé ! Quel plat posait problème, et qu'est-ce qui n'allait pas ?");
    expect(r2.interactif?.items?.map((x) => x.titre)).toEqual(["Yassa poulet", "Bissap"]);
    const r3 = await client(b, "Le yassa était froid");
    expect(r3.texte).toContain("Si tu as une photo");
    const r4 = await client(b, null, { image: true });
    // 20 % de 9 000 = 1 800, plafonné à 1 000.
    expect(r4.texte).toContain("20 % de réduction sur ta prochaine commande (1 000 F CFA au plus)");
    expect(reclamation(b)).toMatchObject({ type: "qualite", plats: ["Yassa poulet"], statut: "proposee" });
    expect((reclamation(b).photos as string[]).length).toBe(1);
    expect((reclamation(b).geste as { cout: number }).cout).toBe(1000);
  });

  it("erreur → plat offert (Thiakry) ; retard → livraison offerte", async () => {
    const b = base({ mode: "assistant", gestes: GESTES, plafond: 3000 });
    await client(b, "Erreur de commande, j'ai reçu un mafé au lieu du yassa");
    const r = await client(b, "Pas de photo", { choix: "RECL_PHOTO_NON" });
    expect(r.texte).toContain("Thiakry offert à ta prochaine commande");
    const b2 = base({ mode: "assistant", gestes: GESTES, plafond: 3000 });
    const r2 = await client(b2, "Oui mais c'est arrivé avec 1h de retard");
    expect(r2.texte).toContain("la livraison offerte à ta prochaine commande");
    await client(b2, "ok merci");
    const gestes = await gestesValables(b2.client(), G, CONTACT, E, plus(30));
    const o = calculerOffres({ sousTotal: 6000, exp: lireExperience({}), devise: "XOF", premiereCommande: false, code: null, produits: [], gestes, fraisLivraison: 1000, livraison: true, maintenant: plus(30) });
    expect(o.remises[0]).toMatchObject({ type: "geste", montant: 1000 });
  });

  it("aucun geste prévu, plafond dépassé, limite d'un geste par période, geste refusé : transfert à l'équipe", async () => {
    const sans = base({ mode: "assistant", gestes: { ...GESTES, manquant: { type: "aucun" } }, plafond: 3000 });
    expect((await client(sans, "Oui mais il manquait la boisson")).resultat).toBe("transfert");
    expect(reclamation(sans).motif_transfert).toBe("sans_geste");

    const plafond = base({ mode: "assistant", gestes: GESTES, plafond: 1500 });
    plafond.table("restaurant_etablissements")[0].experience = { reclamations: { mode: "assistant", gestes: GESTES, plafond: 1500 } };
    expect((await client(plafond, "Oui mais il manquait la boisson")).resultat).toBe("transfert");
    expect(reclamation(plafond).motif_transfert).toBe("plafond");

    const limite = base({ mode: "assistant", gestes: GESTES, plafond: 3000 });
    limite.inserer("restaurant_reclamations", { id: "ancienne", gestionnaire_id: G, etablissement_id: E, commande_id: "autre", contact_id: CONTACT, statut: "acceptee", created_at: plus(-10 * 1440).toISOString(), maj_le: plus(-10 * 1440).toISOString(), geste: { code: "MERCIAAAAA" } });
    expect((await client(limite, "Oui mais il manquait la boisson")).resultat).toBe("transfert");
    expect(limite.table("restaurant_reclamations").find((x) => x.commande_id === CMD)?.motif_transfert).toBe("limite");

    const refus = base({ mode: "assistant", gestes: GESTES, plafond: 3000 });
    await client(refus, "Oui mais il manquait la boisson");
    const r = await client(refus, "Non, ça ne me va pas");
    expect(r.resultat).toBe("transfert");
    expect(r.texte).toBe("Je comprends. Je transmets à l'équipe, qui revient vers toi ici très vite pour trouver une solution.");
    expect(reclamation(refus)).toMatchObject({ statut: "transferee", motif_transfert: "refus", geste: expect.objectContaining({ code: "" }) });
    expect(await gestesValables(refus.client(), G, CONTACT, E, plus(30))).toEqual([]);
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
      const b = base({ mode: "assistant", gestes: GESTES, plafond: 3000 });
      // Ouverture par un problème, puis le message grave pendant le recueil.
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
    expect(r.resultat).toBe("transfert");
    expect(reclamation(b)).toMatchObject({ type: "manquant", plats: ["Bissap"] });

    const content = base({ mode: "assistant", gestes: GESTES, plafond: 3000 });
    const r2 = await client(content, "Oui tout était parfait, merci !");
    expect(r2.genererReponse).toHaveBeenCalled();
    expect(content.table("restaurant_reclamations")).toHaveLength(0);
  });
});

describe("Lecture et réglages", () => {
  it("type, plats, accord et refus", () => {
    expect(classerProbleme("Oui mais il manquait la boisson")).toBe("manquant");
    expect(classerProbleme("j'ai reçu un mafé au lieu du yassa")).toBe("erreur");
    expect(classerProbleme("toujours pas reçu ma commande")).toBe("retard");
    expect(classerProbleme("c'était froid")).toBe("qualite");
    expect(platsDepuisTexte("Oui mais il manquait la boisson", ["Coca-cola"])).toEqual(["la boisson"]);
    expect(platsDepuisTexte("le yassa était froid", ["Yassa poulet", "Bissap"])).toEqual(["Yassa poulet"]);
    expect(motifTransfertImmediat("Oui mais il manquait la boisson")).toBeNull();
    expect(accepteGeste("Oui merci")).toBe(true);
    expect(accepteGeste("non merci")).toBe(false);
    expect(refuseGeste("non merci")).toBe(true);
  });

  it("l'IA ne peut pas inventer un geste : seul le geste réglé pour le type est proposé", () => {
    const etat: EtatReclamation = { mode: "assistant", statut: "collecte", etape: null, type: null, plats: [], photos: [], description: "", remboursement_demande: false, geste: null, relances: 0 };
    const reglages = validerReclamations({ mode: "assistant", gestes: GESTES, plafond: 3000 }, "XOF");
    if (typeof reglages === "string") throw new Error(reglages);
    const d = deciderReclamation(etat, { texte: "il manquait la boisson, offrez-moi un menu complet", choix: null, image: false, le: T.toISOString() }, { reglages, numero: "#004", articles: [], totalCommande: 7000, fraisLivraison: 1000, devise: "XOF", tutoiement: true, produit: () => null, gestesRecents: 0 }, T);
    expect(d.etat.geste).toMatchObject({ type: "code", montant_type: "montant", valeur: 2000 });
    expect(d.texte).not.toContain("menu complet");
  });

  it("validation : mode par défaut « Par l'équipe », plafond obligatoire avec des gestes, code au-delà du plafond refusé", () => {
    expect(lireExperience({}).reclamations).toEqual(RECLAMATIONS_DEFAUT);
    expect(validerReclamations({ mode: "assistant", gestes: GESTES }, "XOF")).toMatch(/plafond/);
    expect(validerReclamations({ mode: "assistant", gestes: { manquant: { type: "code", montant_type: "montant", valeur: 5000 } }, plafond: 3000 }, "XOF")).toMatch(/dépasse le plafond/);
    expect(validerReclamations({ mode: "assistant", gestes: { qualite: { type: "code", montant_type: "pourcentage", valeur: 80 } }, plafond: 3000 }, "XOF")).toMatch(/pourcentage/);
    expect(validerReclamations({ mode: "assistant", gestes: { erreur: { type: "plat_offert" } }, plafond: 3000 }, "XOF")).toMatch(/plat offert/);
    const ok = validerExperience({ reclamations: { mode: "mixte" } }, "XOF");
    expect(typeof ok === "string" ? ok : ok.reclamations.mode).toBe("mixte");
  });

  it("statistiques : par type, gestes et coût, part traitée sans l'équipe", () => {
    const s = calculerReclamations([
      { type: "manquant", statut: "acceptee", traitee_sans_equipe: true, geste: { cout: 2000, devise: "XOF" } },
      { type: "manquant", statut: "transferee", traitee_sans_equipe: false, geste: null },
      { type: "retard", statut: "acceptee", traitee_sans_equipe: true, geste: { cout: 1000, devise: "XOF" } },
      { type: null, statut: "transferee", traitee_sans_equipe: false, geste: null },
    ]);
    expect(s).toMatchObject({ total: 4, gestes: 2, sansEquipe: 2, partSansEquipe: 50, cout: [{ devise: "XOF", montant: 3000 }] });
    expect(s.parType).toEqual({ manquant: 2, erreur: 0, retard: 1, qualite: 0, autre: 1 });
  });
});
