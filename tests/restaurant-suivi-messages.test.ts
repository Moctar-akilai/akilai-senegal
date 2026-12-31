import { changerStatutCommande } from "@/lib/restaurant/commandes";
import { MOTS_METIER } from "@/lib/commandes/mots-metier";
import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { instantSuivi, messageSuivi, modelesPourSuivi, REGLAGES_DEFAUT, texteRecapitulatif, type Panier } from "@/lib/restaurant/commandes-commun";
import { envoyerSuiviClient, lireCommande } from "@/lib/restaurant/commandes";
import { appliquerEtat, changementLivreur, type CommandeLivraison } from "@/lib/restaurant/livraison/courses";
import { relancerTransfertsSansReponse } from "@/lib/canaux/conversations";
import { texteMessageSuivi, validerMessagesSuivi, CLES_MODELES_SUIVI, nomModeleSuivi } from "@/lib/restaurant/suivi-messages-commun";
import { validerExperience, EXPERIENCE_DEFAUT } from "@/lib/restaurant/experience-commun";
import { definitionModeleSuivi } from "@/lib/restaurant/modeles-suivi";
import { validerDefinition } from "@/lib/whatsapp/modeles";
import { commandeEnCoursDepuis, remerciement, texteEtatCommande, type ContexteRestaurant } from "@/lib/assistant/outils-restaurant";

// Finitions après le test réel du 23/12 à 15:02 (commande #002) : heure
// cohérente entre récapitulatif et acceptation, messages de suivi à la
// première personne au ton de l'établissement, « Merci » après la commande,
// lien de suivi du livreur.

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const FUSEAU = "Africa/Dakar";
// Commande #002 : reçue à 15:04:48, acceptée à 15:05:24 avec 15 min.
const RECUE = new Date("2026-12-23T15:04:48Z");
const ACCEPTEE = new Date("2026-12-23T15:05:24Z");
const LIEN = "https://stuart.followmy.delivery/245119/a1b2c3";
const LIEN2 = "https://stuart.followmy.delivery/245119/zz9988";

const commande002 = { numero: 2, mode: "livraison" as const, pret_estime_le: "2026-12-23T15:20:24Z", temps_estime_minutes: 15, motif_refus: null };

describe("1. heure : récapitulatif et acceptation cohérents", () => {
  it("d'où venait 16:00 : premier créneau de 15 min après préparation (20) + trajet (30) ; le récapitulatif dit maintenant « dès que possible (vers 15:55) »", () => {
    const panier = { etablissement_id: E, articles: [{ type: "produit", ref_id: "p1", nom: "Burger Royal", quantite: 1, prix_unitaire: 12, options: [], choix: [], remarque: null }], mode: "livraison", table_nom: null, creneau: null, adresse: { texte: "6 rue de la pomme", code_postal: "31000", ville: "Toulouse", quartier: null, zone: null, latitude: null, longitude: null }, paiement: "livraison", nom_client: null, remarque: null, vente_additionnelle: "aucune", recap_empreinte: null, recap_le: null } as unknown as Panier;
    const recap = texteRecapitulatif(panier, { devise: "EUR", frais: 3, zoneOfferte: false, creneau: null, estimation: new Date("2026-12-23T15:55:00Z"), paiementTexte: null, maintenant: RECUE, fuseau: FUSEAU, tutoiement: true });
    expect(recap).toContain("🕒 Livraison 3,00\u00a0€, vers 15:55");
    expect(recap).not.toContain("16:00");
    // Créneau choisi par le client : l'heure telle quelle.
    const choisi = texteRecapitulatif({ ...panier, creneau: "2026-12-23T19:30:00Z" }, { devise: "EUR", frais: 3, zoneOfferte: false, creneau: new Date("2026-12-23T19:30:00Z"), paiementTexte: null, maintenant: RECUE, fuseau: FUSEAU, tutoiement: true });
    expect(choisi).toContain("🕒 Livraison 3,00\u00a0€, pour 19:30");
  });

  it("acceptation en livraison : prête à 15:20 + 30 min de trajet = arrivée vers 15:50 (plus « livrée vers 15:20 »)", () => {
    expect(instantSuivi("acceptee", commande002, ACCEPTEE, 30)?.toISOString()).toBe("2026-12-23T15:50:24.000Z");
    const texte = messageSuivi("acceptee", commande002, "Restaurant test Akilai", ACCEPTEE, FUSEAU, { tutoiement: true, delaiLivraisonMinutes: 30 });
    expect(texte).toBe("Bonne nouvelle, j'ai lancé la préparation de ta commande #002 ! Elle arrivera chez toi vers 15:50.");
    expect(texte).not.toContain("Restaurant test Akilai a accepté");
  });

  it("arrivée donnée par le prestataire (Uber, Stuart) prioritaire ; à emporter : heure où elle est prête", () => {
    expect(instantSuivi("acceptee", { ...commande002, livraison_arrivee_eta: "2026-12-23T15:58:00Z" }, ACCEPTEE, 30)?.toISOString()).toBe("2026-12-23T15:58:00.000Z");
    expect(messageSuivi("acceptee", { ...commande002, mode: "a_emporter" }, "", ACCEPTEE, FUSEAU, { tutoiement: true, delaiLivraisonMinutes: 30 })).toBe("Bonne nouvelle, j'ai lancé la préparation de ta commande #002 ! Elle sera prête vers 15:20.");
  });
});

describe("2. messages de suivi : première personne, ton, mode, personnalisation", () => {
  const d = { numero: "#002", heure: "15:20" };
  it("rejeu du 31/12 à 12:54 : deux commandes prêtes à une seconde d'écart donnent deux messages distincts", () => {
    for (const mots of [MOTS_METIER.restaurant, MOTS_METIER.commerce])
      for (const mode of ["a_emporter", "sur_place", "livraison"] as const) {
        const [a, b] = ["#001", "#002"].map((numero) => texteMessageSuivi("prete", { numero, heure: null, mode }, { tutoiement: true, mots }));
        expect(a).toMatch(/^Ta commande #001 est prête, /);
        expect(b).toMatch(/^Ta commande #002 est prête, /);
      }
    expect(texteMessageSuivi("prete", { ...d, mode: "a_emporter" }, { tutoiement: false })).toBe("Votre commande #002 est prête, vous pouvez venir la récupérer !");
  });

  it("textes par défaut au tutoiement", () => {
    expect(texteMessageSuivi("envoyee", { ...d, mode: "livraison", heure: null }, { tutoiement: true })).toBe("C'est parti, ta commande #002 est transmise en cuisine 👨‍🍳");
    expect(texteMessageSuivi("acceptee", { ...d, mode: "a_emporter" }, { tutoiement: true })).toBe("Bonne nouvelle, j'ai lancé la préparation de ta commande #002 ! Elle sera prête vers 15:20.");
    expect(texteMessageSuivi("acceptee", { ...d, mode: "sur_place" }, { tutoiement: true })).toBe("Bonne nouvelle, j'ai lancé la préparation de ta commande #002 ! Je te l'apporte à ta table vers 15:20.");
    expect(texteMessageSuivi("refusee", { ...d, mode: "livraison", motif: "plat en rupture" }, { tutoiement: true })).toBe("Désolé, je ne peux pas prendre ta commande #002 cette fois-ci 😔");
    expect(texteMessageSuivi("prete", { ...d, mode: "a_emporter" }, { tutoiement: true })).toBe("Ta commande #002 est prête, tu peux venir la récupérer !");
    expect(texteMessageSuivi("prete", { ...d, mode: "sur_place" }, { tutoiement: true })).toBe("Ta commande #002 est prête, je te l'apporte à ta table !");
    expect(texteMessageSuivi("en_livraison", { ...d, mode: "livraison" }, { tutoiement: true })).toBe("Ta commande vient de partir avec le livreur 🛵 Elle arrive vers 15:20.");
    expect(texteMessageSuivi("livree", { ...d, mode: "livraison" }, { tutoiement: true })).toBe("Ta commande a été livrée. Bon appétit ! 😋");
    expect(texteMessageSuivi("annulee", { ...d, mode: "livraison", motif: "le délai de paiement est dépassé" }, { tutoiement: true })).toBe("J'ai annulé ta commande #002.");
  });

  it("vouvoiement, remboursement, jamais à la troisième personne", () => {
    const tous = (["envoyee", "acceptee", "refusee", "prete", "en_livraison", "livree", "annulee"] as const).map((t) => texteMessageSuivi(t, { ...d, mode: "livraison", rembourse: t === "refusee" }, { tutoiement: false }));
    expect(tous[1]).toBe("Bonne nouvelle, j'ai lancé la préparation de votre commande #002 ! Elle arrivera chez vous vers 15:20.");
    expect(tous[2]).toContain("Le remboursement est en cours.");
    for (const t of tous) {
      expect(t).not.toMatch(/\b(ta|ton|tu|toi)\b/i);
      expect(t).not.toMatch(/a accepté votre commande/);
    }
  });

  it("textes personnalisés : variables remplacées ; variable sans valeur → texte par défaut", () => {
    const perso = { acceptee: "C'est validé chef, ta commande {numero} sera là vers {heure} !", livree: "Livrée ! Régale-toi." };
    expect(texteMessageSuivi("acceptee", { ...d, mode: "livraison" }, { tutoiement: true, perso })).toBe("C'est validé chef, ta commande #002 sera là vers 15:20 !");
    expect(texteMessageSuivi("acceptee", { ...d, heure: null, mode: "livraison" }, { tutoiement: true, perso })).toBe("Bonne nouvelle, j'ai lancé la préparation de ta commande #002 !");
    expect(texteMessageSuivi("livree", { ...d, mode: "livraison" }, { tutoiement: true, perso })).toBe("Livrée ! Régale-toi.");
  });

  it("validation des textes (Réglages → Expérience)", () => {
    expect(validerMessagesSuivi({ acceptee: "  Merci {numero}  ", prete: "" })).toEqual({ acceptee: "Merci {numero}" });
    expect(validerMessagesSuivi({ acceptee: "Bonjour {client}" })).toMatch(/variable \{client\} inconnue/);
    expect(validerMessagesSuivi({ livree: "x".repeat(401) })).toMatch(/400 caractères/);
    const exp = validerExperience({ ...EXPERIENCE_DEFAUT, messages: { en_livraison: "On arrive vers {heure} ! {lien_suivi}" } }, "EUR");
    expect(typeof exp === "string" ? exp : exp.messages).toEqual({ en_livraison: "On arrive vers {heure} ! {lien_suivi}" });
  });

  it("modèles hors fenêtre : variantes tu/vous valides pour Meta, au ton de l'établissement d'abord, anciens modèles en repli", () => {
    for (const cle of CLES_MODELES_SUIVI) {
      for (const tu of [true, false]) {
        const def = definitionModeleSuivi(cle, tu);
        expect(def.nom).toBe(nomModeleSuivi(cle, tu));
        expect(() => validerDefinition(def), def.nom).not.toThrow();
      }
    }
    expect(modelesPourSuivi("acceptee", {}, false)).toEqual(["suivi_acceptee_v2_vous", "commande_acceptee"]);
    expect(modelesPourSuivi("envoyee", {})).toEqual([]);
  });
});

function base(dernierEntrant: string, commande: Record<string, unknown>, experience: Record<string, unknown> = {}) {
  const b = new BaseMemoire({});
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: CA, dernier_entrant_le: dernierEntrant, statut: "ouvert", ia_active: true });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa Diop", telephone: "+221770000001" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Restaurant test Akilai", experience: { ...EXPERIENCE_DEFAUT, ...experience }, livraison: { ...REGLAGES_DEFAUT.livraison, delai_minutes: 30 } });
  b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+221330000000", twilio_sous_compte_sid: "AC" + "1".repeat(32), statut: "en_ligne", numero_interne: false });
  b.inserer("restaurant_commandes", { id: ID, gestionnaire_id: G, etablissement_id: E, numero: 2, conversation_id: CONV, contact_id: CONTACT, canal: "whatsapp", statut: "acceptee", mode: "livraison", articles: [], devise: "EUR", sous_total: 20, frais_livraison: 4, total: 24, paiement_mode: "livraison", paiement_statut: "a_payer", suivi_client: {}, pret_estime_le: "2026-12-23T15:20:24Z", temps_estime_minutes: 15, ...commande });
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

describe("2. envoi dans la fenêtre de 24 h : texte libre, ton de l'établissement", () => {
  it("« Prête » touché deux fois : un seul message, avec le numéro de la commande", async () => {
    const b = base("2026-12-23T15:04:00Z", { mode: "a_emporter" });
    const e = envois();
    const toucher = () => changerStatutCommande(b.client(), G, { id: ID, statut: "prete" }, { envoyer: e.envoyer as never, maintenant: () => ACCEPTEE });
    const r = await Promise.allSettled([toucher(), toucher()]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(toucher()).rejects.toMatchObject({ status: 409 });
    expect(e.textes).toEqual(["Ta commande #002 est prête, tu peux venir la récupérer !"]);
  });

  it("acceptation au tutoiement avec l'heure d'arrivée ; au vouvoiement si réglé", async () => {
    const b = base("2026-12-23T15:04:00Z", {});
    const e = envois();
    await envoyerSuiviClient(b.client(), lireCommande(b.table("restaurant_commandes")[0]), "acceptee", { envoyer: e.envoyer as never, maintenant: () => ACCEPTEE });
    expect(e.textes[0]).toBe("Bonne nouvelle, j'ai lancé la préparation de ta commande #002 ! Elle arrivera chez toi vers 15:50.");

    const v = base("2026-12-23T15:04:00Z", {}, { ton: "vouvoiement" });
    const e2 = envois();
    await envoyerSuiviClient(v.client(), lireCommande(v.table("restaurant_commandes")[0]), "acceptee", { envoyer: e2.envoyer as never, maintenant: () => ACCEPTEE });
    expect(e2.textes[0]).toBe("Bonne nouvelle, j'ai lancé la préparation de votre commande #002 ! Elle arrivera chez vous vers 15:50.");
  });

  it("4. le restaurant livre lui-même : pas de lien, heure d'arrivée et livreur saisi dans la fiche", async () => {
    const b = base("2026-12-23T15:04:00Z", { statut: "en_livraison", livreur_nom: "Moussa", livreur_telephone: "77 123 45 67" });
    const e = envois();
    await envoyerSuiviClient(b.client(), lireCommande(b.table("restaurant_commandes")[0]), "en_livraison", { envoyer: e.envoyer as never, maintenant: () => new Date("2026-12-23T15:22:00Z") });
    expect(e.textes[0]).toBe("Ta commande vient de partir avec le livreur 🛵 Elle arrive vers 15:52. Ton livreur : Moussa (77 123 45 67).");
    expect(e.textes[0]).not.toContain("http");
  });
});

describe("4. lien de suivi du livreur (Uber Direct, Stuart)", () => {
  const connecteur = { prestataire: "stuart", table: "restaurant_stuart" } as never;
  const compte = { id: "s1", notifications: true, mode_test: true } as never;
  const lire = (b: BaseMemoire) => ({ ...lireCommande(b.table("restaurant_commandes")[0]), gestionnaire_id: G }) as CommandeLivraison;

  it("lien simulé récupéré par le prestataire et inclus dans « en route », avec l'arrivée estimée", async () => {
    const b = base("2026-12-23T15:04:00Z", { statut: "prete", livraison_prestataire: "stuart", livraison_statut: "vers_restaurant", livraison_id: "job1" });
    const e = envois();
    await appliquerEtat(b.client(), lire(b), connecteur, compte, { id: "job1", statut: "vers_client", suivi_url: LIEN, livreur: { nom: "Fatou", vehicule: "scooter", note: null }, arrivee_eta: "2026-12-23T15:41:00Z" } as never, { envoyer: e.envoyer as never, maintenant: () => new Date("2026-12-23T15:25:00Z") });
    const ligne = b.table("restaurant_commandes")[0];
    expect(ligne.livraison_suivi_url).toBe(LIEN);
    expect(ligne.statut).toBe("en_livraison");
    expect(e.textes.at(-1)).toBe(`Ta commande vient de partir avec le livreur 🛵 Elle arrive vers 15:41. Ton livreur : Fatou.\nSuis ton livreur en direct : ${LIEN}`);
  });

  it("le livreur change : nouveau livreur et nouveau lien renvoyés au client, une seule fois", async () => {
    const b = base("2026-12-23T15:04:00Z", { statut: "en_livraison", livraison_prestataire: "stuart", livraison_statut: "vers_client", livraison_id: "job1", livraison_suivi_url: LIEN, livraison_livreur: { nom: "Fatou", vehicule: null, note: null } });
    expect(changementLivreur({ livraison_suivi_url: LIEN, livraison_livreur: { nom: "Fatou", vehicule: null, note: null } }, { suivi_url: LIEN, livreur: { nom: "Fatou", vehicule: null, note: null } })).toBeNull();
    const e = envois();
    const etat = { id: "job1", statut: "vers_client", suivi_url: LIEN2, livreur: { nom: "Ibou", vehicule: null, note: null } } as never;
    await appliquerEtat(b.client(), lire(b), connecteur, compte, etat, { envoyer: e.envoyer as never, maintenant: () => new Date("2026-12-23T15:30:00Z") });
    expect(e.textes).toEqual([`Petit changement : c'est Ibou qui t'apporte ta commande.\nSuis ton livreur en direct : ${LIEN2}`]);
    await appliquerEtat(b.client(), lire(b), connecteur, compte, etat, { envoyer: e.envoyer as never, maintenant: () => new Date("2026-12-23T15:31:00Z") });
    expect(e.textes).toHaveLength(1);
  });
});

describe("3. « Merci » après une commande en cours : l'état de la commande, pas de nouvelle commande", () => {
  const ctx = (tutoiement = true) =>
    ({ tutoiement, etablissement: { reglages: { livraison: { delai_minutes: 30 } } }, creneaux: { fuseau: FUSEAU } }) as unknown as ContexteRestaurant;

  it("détection des remerciements et accusés de réception", () => {
    for (const t of ["Merci", "merci beaucoup !", "Ok super merci", "parfait", "👍", "Top"]) expect(remerciement(t), t).toBe(true);
    for (const t of ["Merci, je voudrais aussi un dessert", "Je veux commander", "Elle arrive quand ?", ""]) expect(remerciement(t), t).toBe(false);
  });

  it("état rappelé selon le statut, au ton de l'établissement", () => {
    const maintenant = new Date("2026-12-23T15:06:00Z");
    const c = { id: ID, numero: 2, statut: "acceptee" as const, mode: "livraison" as const, pret_estime_le: "2026-12-23T15:20:24Z" };
    expect(texteEtatCommande(ctx(), c, maintenant, "fr")).toBe("Avec plaisir ! Ta commande #002 est en préparation, elle arrivera chez toi vers 15:50.");
    expect(texteEtatCommande(ctx(false), c, maintenant, "fr")).toBe("Avec plaisir ! Votre commande #002 est en préparation, elle arrivera chez vous vers 15:50.");
    expect(texteEtatCommande(ctx(), { ...c, statut: "en_livraison", livraison_suivi_url: LIEN, livraison_arrivee_eta: "2026-12-23T15:41:00Z" }, maintenant, "fr")).toBe(`Avec plaisir ! Ta commande #002 est en route, elle arrive vers 15:41.\nSuis ton livreur en direct : ${LIEN}`);
    expect(texteEtatCommande(ctx(), { ...c, statut: "terminee" }, maintenant, "fr")).toBe("Avec plaisir, bon appétit ! 😋");
    for (const s of ["nouvelle", "acceptee", "prete", "en_livraison", "terminee"] as const) expect(texteEtatCommande(ctx(), { ...c, statut: s }, maintenant, "fr")).not.toMatch(/recommander|nouvelle commande|menu/i);
  });

  it("commande en cours : refusée, annulée ou terminée depuis plus de 30 min → plus en cours", () => {
    const m = new Date("2026-12-23T16:00:00Z");
    expect(commandeEnCoursDepuis({ id: ID, numero: 2, statut: "en_livraison", mode: "livraison" }, m)).not.toBeNull();
    expect(commandeEnCoursDepuis({ id: ID, numero: 2, statut: "refusee", mode: "livraison" }, m)).toBeNull();
    expect(commandeEnCoursDepuis({ id: ID, numero: 2, statut: "terminee", mode: "livraison", terminee_le: "2026-12-23T15:50:00Z" }, m)).not.toBeNull();
    expect(commandeEnCoursDepuis({ id: ID, numero: 2, statut: "terminee", mode: "livraison", terminee_le: "2026-12-23T15:10:00Z" }, m)).toBeNull();
  });
});

// Tests de paiement AkilAI Burger du 29/12 : « Je te rembourse ton paiement :
// le remboursement est en cours. » → « Le remboursement est en cours. » pour
// tous les motifs ; refus automatique (#010) avec son propre message.
describe("refus avec remboursement : une seule phrase, tous les motifs", () => {
  const base = { numero: 3, mode: "a_emporter" as const, pret_estime_le: null, temps_estime_minutes: null, motif_refus: "x" };
  const T = new Date("2026-12-29T21:37:00Z");
  const m = (c: Record<string, unknown>, tu = true) => messageSuivi("refusee", { ...base, ...c } as never, "AkilAI Burger", T, "Europe/Paris", { tutoiement: tu, prenom: "Mohamed", horaires: "Je rouvre demain à 11:30." });
  const paye = { paiement_statut: "a_rembourser" as const };

  it("motif libre : exemple exact", () => {
    expect(m({ motif_refus_type: "libre", ...paye })).toBe("Désolé Mohamed, je ne peux pas prendre ta commande #003 cette fois-ci 😔 Le remboursement est en cours.");
    expect(m({ motif_refus_type: "libre" })).toBe("Désolé Mohamed, je ne peux pas prendre ta commande #003 cette fois-ci 😔");
  });

  it("non acceptée dans le délai (#010) : message propre, remboursement seulement si payée", () => {
    expect(m({ numero: 10, refus_automatique: true, ...paye })).toBe("Désolé Mohamed, je n'ai pas pu confirmer ta commande #010 à temps 😔 Le remboursement est en cours.");
    expect(m({ numero: 10, refus_automatique: true })).toBe("Désolé Mohamed, je n'ai pas pu confirmer ta commande #010 à temps 😔");
    expect(m({ numero: 10, refus_automatique: true, ...paye }, false)).toBe("Désolé Mohamed, je n'ai pas pu confirmer votre commande #010 à temps 😔 Le remboursement est en cours.");
  });

  it("affluence, rupture, fermeture : la phrase de remboursement à la fin, jamais l'ancienne", () => {
    for (const c of [{ motif_refus_type: "affluence" }, { motif_refus_type: "rupture", motif_refus_produit: "Bacon BBQ" }, { motif_refus_type: "fermeture" }]) {
      const t = m({ ...c, ...paye });
      expect(t).toMatch(/ Le remboursement est en cours\.$/);
      expect(t).not.toMatch(/Je te rembourse|remboursement est en cours.*remboursement/);
      expect(m(c)).not.toMatch(/rembours/);
    }
  });

  it("annulation (caisse, paiement reçu sur une commande annulée) : même phrase", () => {
    const t = messageSuivi("annulee", { ...base, motif_annulation: "Annulée", paiement_statut: "a_rembourser" } as never, "AkilAI Burger", T, "Europe/Paris", { tutoiement: true });
    expect(t).toMatch(/ Le remboursement est en cours\.$/);
    expect(t).not.toMatch(/Je te rembourse/);
  });

  it("modèle hors fenêtre : « suivi_refusee_rembourse » d'abord pour une commande payée", () => {
    expect(modelesPourSuivi("refusee", { paiement_statut: "a_rembourser" }, true)[0]).toBe("suivi_refusee_rembourse_tu");
    expect(modelesPourSuivi("refusee", { paiement_statut: "a_payer" }, true)).not.toContain("suivi_refusee_rembourse_tu");
  });
});

// « Je reviens vers toi » n'est écrit qu'avec un transfert : si personne ne
// répond dans les 15 minutes, l'équipe est relancée une fois.
describe("transfert sans réponse de l'équipe : rappel unique à 15 minutes", () => {
  const T = new Date("2026-12-29T22:00:00Z");
  const avec = (humain: boolean) => {
    const b = new BaseMemoire();
    b.inserer("conversations", { id: CONV, gestionnaire_id: G, ia_active: false, ia_pause_raison: "transfert_outil", ia_pause_le: T.toISOString(), statut: "ouvert", transfert_relance_le: null });
    if (humain) b.inserer("messages", { id: crypto.randomUUID(), conversation_id: CONV, gestionnaire_id: G, auteur: "humain", created_at: new Date(T.getTime() + 5 * 60_000).toISOString() });
    return b;
  };
  it("15 minutes sans réponse : une notification, une seule fois ; équipe déjà là : rien", async () => {
    const b = avec(false);
    expect(await relancerTransfertsSansReponse(b.client(), new Date(T.getTime() + 14 * 60_000))).toBe(0);
    expect(await relancerTransfertsSansReponse(b.client(), new Date(T.getTime() + 16 * 60_000))).toBe(1);
    expect(await relancerTransfertsSansReponse(b.client(), new Date(T.getTime() + 30 * 60_000))).toBe(0);
    expect(b.table("notifications")).toMatchObject([{ type: "transfert_relance", titre: "Un client attend votre réponse", lien: `/dashboard/messages?c=${CONV}` }]);
    const r = avec(true);
    expect(await relancerTransfertsSansReponse(r.client(), new Date(T.getTime() + 16 * 60_000))).toBe(0);
    expect(r.table("notifications")).toHaveLength(0);
  });
});
