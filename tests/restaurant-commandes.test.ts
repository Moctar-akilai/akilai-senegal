import { describe, expect, it } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { construireMenuDisponible, etatCommande, type Categorie, type DonneesMenu, type Etablissement, type Formule, type Produit } from "@/lib/restaurant/menu-commun";
import {
  empreintePanier,
  fraisLivraison,
  lienWhatsAppTable,
  panierVide,
  prochainCreneau,
  propositionVente,
  lireReglages,
  REGLAGES_DEFAUT,
  tableDepuisMessage,
  validerLivraison,
  validerPaiement,
  validerReglagesCommande,
  zonePour,
  type ReglagesCommande,
} from "@/lib/restaurant/commandes-commun";
import { annonceCommande, contenuAvecChoix, executerOutilRestaurant, piecesRestaurantVides, type ContexteRestaurant } from "@/lib/assistant/outils-restaurant";
import { accepterCommande, changerStatutCommande, refuserCommande, traiterTachesRestaurant, evaluerCreneaux, type EtablissementCommande } from "@/lib/restaurant/commandes";
import { messageCommunDepuisTwilio } from "@/lib/canaux/whatsapp";
import { definitionContenu, texteAvecChoix } from "@/lib/restaurant/interactifs";
import { MODELE_COURSE_LIVRAISON, MODELE_NOUVELLE_COMMANDE, validerDefinition } from "@/lib/whatsapp/modeles";

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C1 = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
const C2 = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2";
const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const P3 = "00000000-0000-4000-8000-0000000000a3";

// Mardi 22 décembre 2026, 12 h 30 à Dakar (UTC).
const MAINTENANT = new Date("2026-12-22T12:30:00Z");

const etab: Etablissement = { id: E, nom: "Chez Awa", adresse_id: null, devise: "XOF", horaires_mode: "ouverture", horaires_commande: {}, debut_service_soir: "16:00", fuseau_horaire: "Africa/Dakar", position: 0 };

function produit(id: string, nom: string, p: Partial<Produit> = {}): Produit {
  return { id, categorie_id: C1, nom, description: null, photo_chemin: null, prix: 3000, taux_tva: null, position: 0, mentions: [], allergenes: [], service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", groupes_options: [], suggestions: [], ...p };
}

function donnees(): DonneesMenu {
  const categories: Categorie[] = [
    { id: C1, nom: "Plats", description: null, position: 0 },
    { id: C2, nom: "Boissons", description: null, position: 1 },
  ];
  const formules: Formule[] = [
    { id: "f1", nom: "Menu midi", description: null, photo_chemin: null, prix: 3500, taux_tva: null, service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", position: 0, etapes: [{ id: "e1", nom: "Plat", quantite: 1, produits: [{ produit_id: P1, supplement: 0 }] }, { id: "e2", nom: "Boisson", quantite: 1, produits: [{ produit_id: P3, supplement: 0 }] }] },
  ];
  return {
    etablissement: etab,
    categories,
    groupes: [],
    formules,
    produits: [produit(P1, "Thiéboudienne", { allergenes: ["poissons"] }), produit(P2, "Yassa", { suggestions: [P3] }), produit(P3, "Bissap", { categorie_id: C2, prix: 1000 })],
  };
}

function reglages(p: Partial<ReglagesCommande> = {}): ReglagesCommande {
  return {
    ...REGLAGES_DEFAUT,
    commandes_actives: true,
    modes: ["sur_place", "a_emporter", "livraison"],
    paiement: { ...REGLAGES_DEFAUT.paiement, sur_place: true, a_la_livraison: true, lien_actif: false, lien_texte: null },
    livraison: { zones: [{ id: "z1", nom: "Plateau", type: "quartiers", rayon_km: null, valeurs: ["Plateau", "Médina"], frais: 1000 }], minimum: 2000, seuil_gratuit: 10000, delai_minutes: 30, expedition: "prestataire", livreurs: [], prestataire: "Uber Direct", frais_mode: "zones", uber_ajustement: { mode: "identique", pourcentage: 0, fixe: 0 }, uber_creation: "prete", uber_avance_minutes: 10, choix_prestataire: "priorite", stuart_colis: "small" },
    ...p,
  };
}

function contexte(base: BaseMemoire, p: Partial<ContexteRestaurant> = {}): ContexteRestaurant {
  const e: EtablissementCommande = { ...etab, reglages: reglages() };
  const creneaux = { fuseau: "Africa/Dakar", horaires: null, fermetures: [], comptes: new Map<string, number>() };
  void base;
  return {
    gestionnaireId: G,
    conversationId: CONV,
    canal: "whatsapp",
    contactId: CONTACT,
    contact: { nom: "Awa", telephone: "+221770000001" },
    dernierEntrantLe: MAINTENANT.toISOString(),
    etablissement: e,
    creneaux,
    evaluation: evaluerCreneaux(e, creneaux, MAINTENANT, null),
    menu: construireMenuDisponible(donnees(), etatCommande(etab, null, [], MAINTENANT, "Africa/Dakar")),
    instantMenu: MAINTENANT,
    panier: panierVide(E),
    tables: ["1", "2", "12"],
    tableDetectee: null,
    origine: null,
    adresseRestaurant: null,
    positionClient: null,
    interactifs: true,
    ...p,
  };
}

function base() {
  const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 42 }) });
  b.inserer("restaurant_etablissements", { ...etab, gestionnaire_id: G, delai_acceptation_minutes: 10 });
  return b;
}

const appeler = async (b: BaseMemoire, ctx: ContexteRestaurant, pieces: ReturnType<typeof piecesRestaurantVides>, nom: string, args: Record<string, unknown>, maintenant = MAINTENANT) =>
  JSON.parse(await executerOutilRestaurant(nom, JSON.stringify(args), { supabase: b.client(), ctx, pieces, maintenant, deps: { creer: undefined } }));

describe("restaurant R1-b : règles communes", () => {
  it("zones : quartier reconnu, rayon qui exige la position, frais et livraison offerte", () => {
    const zones = reglages().livraison.zones;
    expect(zonePour({ texte: "Rue 10", quartier: "medina", code_postal: null, latitude: null, longitude: null, zone: null }, zones, null)).toMatchObject({ zone: { nom: "Plateau" } });
    expect(zonePour({ texte: "Almadies", quartier: null, code_postal: null, latitude: null, longitude: null, zone: null }, zones, null)).toEqual({ erreur: "hors_zone" });
    const rayon = [{ id: "r", nom: "3 km", type: "rayon" as const, rayon_km: 3, valeurs: [], frais: 500 }];
    expect(zonePour({ texte: "x", quartier: null, code_postal: null, latitude: null, longitude: null, zone: null }, rayon, { latitude: 14.69, longitude: -17.44 })).toEqual({ erreur: "position_requise" });
    expect(zonePour({ texte: "x", quartier: null, code_postal: null, latitude: 14.7, longitude: -17.44, zone: null }, rayon, { latitude: 14.69, longitude: -17.44 })).toMatchObject({ zone: { nom: "3 km" } });
    expect(fraisLivraison(zones[0], 5000, reglages().livraison)).toBe(1000);
    expect(fraisLivraison(zones[0], 12000, reglages().livraison)).toBe(0);
  });

  it("créneaux : le prochain créneau libre saute les créneaux pleins et fermés", () => {
    const debut = new Date("2026-12-22T12:31:00Z");
    const plein = new Set([new Date("2026-12-22T12:45:00Z").toISOString()]);
    const r = prochainCreneau(debut, (d) => d.getUTCHours() < 23, (d) => plein.has(d.toISOString()));
    expect(r?.toISOString()).toBe("2026-12-22T13:00:00.000Z");
  });

  it("QR de table : lien wa.me pré-rempli et message reconnu (nom le plus long d'abord)", () => {
    const lien = lienWhatsAppTable("+221 77 000 00 00", "12", "Chez Awa");
    expect(lien).toBe(`https://wa.me/221770000000?text=${encodeURIComponent("Bonjour, je suis à la table 12 (Chez Awa)")}`);
    expect(tableDepuisMessage("Bonjour, je suis à la table 12 (Chez Awa)", ["1", "2", "12"])).toBe("12");
    expect(tableDepuisMessage("je voudrais réserver une table", ["1", "12"])).toBeNull();
  });

  it("validation des réglages", () => {
    expect(validerReglagesCommande({ commandes_actives: true, modes: [], preparation_minutes: 20, intervalle_retrait_minutes: 15, delai_acceptation_minutes: 10 })).toMatch(/au moins un mode/);
    expect(validerPaiement({ lien_actif: true })).toMatch(/lien ou le numéro/);
    const l = validerLivraison({ zones: [{ nom: "Z", type: "quartiers", valeurs: "Plateau, Fann", frais: "1000" }], livreurs: [{ nom: "Moussa", telephone: "+221 77 000 00 00", accord: true }] }, "XOF");
    expect(typeof l === "string" ? l : l.livreurs[0]).toMatchObject({ telephone: "+221770000000" });
    expect(typeof l === "string" ? l : l.zones[0].valeurs).toEqual(["Plateau", "Fann"]);
  });

  it("vente additionnelle : suggestion du plat d'abord, sinon formule moins chère", () => {
    const menu = construireMenuDisponible(donnees(), etatCommande(etab, null, [], MAINTENANT, "Africa/Dakar"));
    const p = panierVide(E);
    p.articles = [{ id: "a", type: "produit", ref_id: P2, nom: "Yassa", quantite: 1, prix_unitaire: 3000, options: [], choix: [], remarque: null }];
    expect(propositionVente(menu, p, reglages().livraison)).toMatchObject({ type: "suggestion", nom: "Bissap" });
    p.articles = [
      { id: "a", type: "produit", ref_id: P1, nom: "Thiéboudienne", quantite: 1, prix_unitaire: 3000, options: [], choix: [], remarque: null },
      { id: "b", type: "produit", ref_id: P3, nom: "Bissap", quantite: 1, prix_unitaire: 1000, options: [], choix: [], remarque: null },
    ];
    expect(propositionVente(menu, p, reglages().livraison)).toMatchObject({ type: "formule", nom: "Menu midi" });
  });

  it("modèles internes acceptés par les règles de Meta ; garde-fou d'annonce", () => {
    for (const m of [MODELE_NOUVELLE_COMMANDE, MODELE_COURSE_LIVRAISON]) expect(() => validerDefinition({ ...m } as unknown as Record<string, unknown>)).not.toThrow();
    expect(annonceCommande("Parfait, votre commande est bien enregistrée !")).toBe(true);
    expect(annonceCommande("Voulez-vous valider votre commande ?")).toBe(false);
  });

  it("WhatsApp entrant : choix d'une liste et position partagée gardés pour l'assistant", () => {
    const m = messageCommunDepuisTwilio({ From: "whatsapp:+221770000001", To: "whatsapp:+221330000000", Body: "Plats", ListId: "CAT:1", ListTitle: "Plats", MessageSid: "SM1" });
    expect(m?.metadonnees).toMatchObject({ interactif_choix: "Plats (CAT:1)" });
    expect(contenuAvecChoix("Plats", m?.metadonnees)).toBe("Plats [choix WhatsApp : Plats (CAT:1)]");
    const loc = messageCommunDepuisTwilio({ From: "whatsapp:+221770000001", To: "whatsapp:+221330000000", Body: "", Latitude: "14.7", Longitude: "-17.44", MessageSid: "SM2" });
    expect(loc?.contenu).toBe("(position partagée)");
    expect(loc?.metadonnees).toMatchObject({ localisation_client: { latitude: 14.7, longitude: -17.44 } });
  });

  it("messages interactifs : liste (10 lignes, titres coupés) et repli en texte", () => {
    const def = definitionContenu({ type: "liste", bouton: "Voir le menu", items: Array.from({ length: 12 }, (_, i) => ({ id: `P${i}`, titre: `Plat numéro ${i} avec un nom très long`, description: "x" })) });
    const items = (def as { "twilio/list-picker": { items: { item: string }[] } })["twilio/list-picker"].items;
    expect(items).toHaveLength(10);
    expect(items[0].item.length).toBeLessThanOrEqual(24);
    expect(texteAvecChoix("Nos catégories :", { type: "liste", bouton: "Menu", items: [{ id: "CAT:1", titre: "Plats" }] })).toBe("Nos catégories :\n\n1. Plats");
  });
});

describe("restaurant R1-b : l'assistant prend la commande", () => {
  it("menu en liste interactive, panier, vente additionnelle unique, récapitulatif, confirmation puis enregistrement", async () => {
    const b = base();
    const ctx = contexte(b);
    let pieces = piecesRestaurantVides();
    const menu = await appeler(b, ctx, pieces, "consulter_menu", {});
    expect(menu.succes).toBe(true);
    expect(pieces.interactif).toMatchObject({ type: "liste", items: [{ id: "CAT:1", titre: "Plats" }, { id: "CAT:2", titre: "Boissons" }] });

    const refYassa = ctx.menu.categories[0].produits.find((p) => p.nom === "Yassa")!.ref;
    const ajout = await appeler(b, ctx, pieces, "gerer_panier", { action: "ajouter", ref: refYassa, quantite: 2, remarque: "sans piment" });
    expect(ajout.succes).toBe(true);
    expect(b.table("restaurant_paniers")).toHaveLength(1);

    // Vente additionnelle « après le récapitulatif » (réglage par défaut) :
    // une seule proposition, message à part juste avant le récapitulatif
    // final (nom, prix, « Ajouter ✓ » / « Non merci »).
    await appeler(b, ctx, pieces, "gerer_panier", { action: "preciser", mode: "a_emporter", creneau: "asap", paiement: "sur_place", nom_client: "Awa" });
    pieces = piecesRestaurantVides();
    expect((await appeler(b, ctx, pieces, "gerer_panier", { action: "recapitulatif" })).succes).toBe(true);
    expect(pieces.avant ?? []).toHaveLength(0);
    expect(pieces.recap).toMatch(/^Une boisson avec cela \? Bissap \(/);
    expect(pieces.recap).not.toContain("2 × Yassa");
    expect(pieces.interactif).toMatchObject({ type: "boutons", boutons: [{ id: expect.stringMatching(/^AJOUTER:P\d+$/), titre: "Ajouter ✓" }, { id: "VENTE_NON", titre: "Non merci" }] });
    expect((await appeler(b, ctx, pieces, "proposer_vente_additionnelle", {})).deja_faite).toBe(true);

    // Tour suivant : le client répond, récapitulatif complet.
    pieces = piecesRestaurantVides();
    const recap = await appeler(b, ctx, pieces, "gerer_panier", { action: "recapitulatif" });
    expect(recap.succes).toBe(true);
    expect(pieces.recap).toContain("2 × Yassa");
    expect(pieces.recap).toContain("Remarque : sans piment");
    expect(pieces.recap).toContain("À emporter");
    expect(pieces.recap).toContain("💳 Paiement au retrait");
    expect(pieces.recap).toMatch(/Total : 6\s000 F CFA/);
    expect(pieces.interactif).toMatchObject({ type: "boutons", boutons: [{ id: "CONFIRMER" }, { id: "MODIFIER" }] });

    // Validation dans le même tour (le client n'a pas encore répondu) : refusée.
    expect((await appeler(b, ctx, pieces, "valider_commande", { confirmation_client: true })).succes).toBe(false);

    // Le client confirme (message reçu après le récapitulatif).
    const apres = new Date(MAINTENANT.getTime() + 60_000);
    ctx.dernierEntrantLe = apres.toISOString();
    pieces = piecesRestaurantVides();
    const creees: unknown[] = [];
    const r = JSON.parse(
      await executerOutilRestaurant("valider_commande", JSON.stringify({ confirmation_client: true }), {
        supabase: b.client(),
        ctx,
        pieces,
        maintenant: apres,
        deps: {
          creer: async (_s, e) => {
            creees.push(e);
            return { numero: 42, total: 6000 } as never;
          },
        },
      })
    );
    expect(r).toMatchObject({ succes: true, numero: "#042" });
    expect(creees).toHaveLength(1);
    expect(b.table("restaurant_paniers")[0].statut).toBe("valide");
  });

  it("un panier modifié après le récapitulatif doit être récapitulé à nouveau", async () => {
    const b = base();
    const ctx = contexte(b);
    const pieces = piecesRestaurantVides();
    const ref = ctx.menu.categories[0].produits[0].ref;
    await appeler(b, ctx, pieces, "gerer_panier", { action: "ajouter", ref });
    await appeler(b, ctx, pieces, "gerer_panier", { action: "preciser", mode: "sur_place", table: "2", paiement: "sur_place" });
    ctx.panier.vente_additionnelle = "aucune";
    await appeler(b, ctx, pieces, "gerer_panier", { action: "recapitulatif" });
    const empreinte = ctx.panier.recap_empreinte;
    expect(empreinte).toBe(empreintePanier(ctx.panier));
    await appeler(b, ctx, pieces, "gerer_panier", { action: "modifier", ligne: 1, quantite: 3 });
    ctx.dernierEntrantLe = new Date(MAINTENANT.getTime() + 60_000).toISOString();
    // Le client confirme un panier qui a changé : le serveur renvoie le
    // récapitulatif à jour (rien n'est enregistré) et attend la confirmation.
    const p2 = piecesRestaurantVides();
    const r = await appeler(b, ctx, p2, "valider_commande", { confirmation_client: true }, new Date(MAINTENANT.getTime() + 61_000));
    expect(r).toMatchObject({ succes: false, recap_envoye: true });
    expect(p2.recap).toContain("3 ×");
    expect(p2.validee).toBe(false);
  });

  it("livraison : hors zone refusée, minimum exigé ; plat inconnu ou indisponible refusé", async () => {
    const b = base();
    const ctx = contexte(b);
    const pieces = piecesRestaurantVides();
    expect((await appeler(b, ctx, pieces, "gerer_panier", { action: "ajouter", ref: "P99" })).succes).toBe(false);
    const bissap = ctx.menu.categories[1].produits[0].ref;
    await appeler(b, ctx, pieces, "gerer_panier", { action: "ajouter", ref: bissap });
    const hors = await appeler(b, ctx, pieces, "gerer_panier", { action: "preciser", mode: "livraison", adresse: "Route des Almadies", quartier: "Almadies" });
    expect(hors.erreurs.join(" ")).toMatch(/hors de nos zones/);
    const ok = await appeler(b, ctx, pieces, "gerer_panier", { action: "preciser", adresse: "Rue 10", quartier: "Médina", paiement: "livraison" });
    expect(ok.panier.zone).toBe("Plateau");
    expect(ok.panier.a_completer.join(" ")).toMatch(/minimum de commande/);
  });

  it("restaurant en pause : pas de commande immédiate, le prochain créneau est proposé", async () => {
    const b = base();
    const e: EtablissementCommande = { ...etab, reglages: reglages({ pause_jusqu_au: new Date(MAINTENANT.getTime() + 30 * 60_000).toISOString() }) };
    const creneaux = { fuseau: "Africa/Dakar", horaires: null, fermetures: [], comptes: new Map<string, number>() };
    const ctx = contexte(b, { etablissement: e, evaluation: evaluerCreneaux(e, creneaux, MAINTENANT, null) });
    expect(ctx.evaluation.ouvert).toBe(false);
    const pieces = piecesRestaurantVides();
    await appeler(b, ctx, pieces, "gerer_panier", { action: "ajouter", ref: ctx.menu.categories[0].produits[0].ref });
    const r = await appeler(b, ctx, pieces, "gerer_panier", { action: "preciser", mode: "a_emporter", creneau: "asap" });
    expect(r.erreurs.join(" ")).toMatch(/Prochain créneau : 13:30/);
  });
});

describe("restaurant R1-b : écran Commandes et tâches", () => {
  function baseCommande(statut = "nouvelle", creeLe = MAINTENANT.toISOString()) {
    const b = base();
    b.inserer("restaurant_commandes", {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
      gestionnaire_id: G,
      etablissement_id: E,
      numero: 7,
      conversation_id: null,
      contact_id: null,
      canal: "whatsapp",
      statut,
      mode: "a_emporter",
      articles: [],
      devise: "XOF",
      sous_total: 3000,
      frais_livraison: 0,
      total: 3000,
      paiement_mode: "sur_place",
      paiement_statut: "a_payer",
      refus_automatique: false,
      suivi_client: {},
      created_at: creeLe,
    });
    return b;
  }
  const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";

  it("accepter avec un temps estimé, puis transitions ; un autre compte ne voit rien", async () => {
    const b = baseCommande();
    await expect(accepterCommande(b.client(), "22222222-2222-4222-8222-222222222222", { id: ID, minutes: 20 })).rejects.toThrow(/introuvable/);
    const c = await accepterCommande(b.client(), G, { id: ID, minutes: 20 }, { maintenant: () => MAINTENANT });
    expect(c).toMatchObject({ statut: "acceptee", temps_estime_minutes: 20, pret_estime_le: "2026-12-22T12:50:00.000Z" });
    await expect(accepterCommande(b.client(), G, { id: ID, minutes: 20 })).rejects.toThrow(/déjà changé de statut/);
    await expect(changerStatutCommande(b.client(), G, { id: ID, statut: "en_livraison" })).rejects.toThrow();
    expect((await changerStatutCommande(b.client(), G, { id: ID, statut: "prete" })).statut).toBe("prete");
  });

  it("refus : type de motif (rupture → produit obligatoire), texte libre classé", async () => {
    const b = baseCommande();
    await expect(refuserCommande(b.client(), G, { id: ID, type: "rupture" })).rejects.toThrow(/produit/);
    const c = await refuserCommande(b.client(), G, { id: ID, motif: " " });
    expect(c.statut).toBe("refusee");
    expect(c.motif_refus_type).toBe("libre");
  });

  it("refus automatique après le délai réglé, avec notification ; pas avant", async () => {
    const b = baseCommande("nouvelle", new Date(MAINTENANT.getTime() - 5 * 60_000).toISOString());
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => MAINTENANT })).refusees).toBe(0);
    const plusTard = new Date(MAINTENANT.getTime() + 6 * 60_000);
    const bilan = await traiterTachesRestaurant(b.client(), { maintenant: () => plusTard });
    expect(bilan.refusees).toBe(1);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "refusee", refus_automatique: true });
    // Alerte à mi-délai (5 min sur 10) au premier passage, puis refus.
    expect(b.table("notifications").map((n) => n.type)).toEqual(["commande_a_accepter", "commande_refusee_auto"]);
  });

  // Commande #010 du 29/12 (payée à 22:26, refusée à 22:37) : le restaurant
  // est rappelé à mi-délai puis 2 minutes avant le refus automatique.
  it("rappels avant le refus automatique : à mi-délai puis 2 minutes avant, une seule fois chacun", async () => {
    const b = baseCommande();
    const a = (min: number) => new Date(MAINTENANT.getTime() + min * 60_000);
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => a(4) })).alertesAcceptation).toBe(0);
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => a(5) })).alertesAcceptation).toBe(1);
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => a(6) })).alertesAcceptation).toBe(0);
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => a(8) })).alertesAcceptation).toBe(1);
    const titres = b.table("notifications").map((n) => n.titre);
    expect(titres).toEqual(["Commande #007 toujours à accepter", "Dernier rappel : commande #007 à accepter"]);
    expect(b.table("notifications").every((n) => n.type === "commande_a_accepter" && n.lien === `/dashboard/restaurant/commandes?e=${E}`)).toBe(true);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "nouvelle" });
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => a(10) })).refusees).toBe(1);
  });

  it("acceptation automatique des commandes payées (réglage de l'établissement) : heure calculée avec le temps de préparation", async () => {
    const b = baseCommande();
    b.table("restaurant_etablissements")[0].acceptation_auto_payees = true;
    b.table("restaurant_etablissements")[0].preparation_minutes = 15;
    // Non payée : reste à accepter.
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => MAINTENANT })).accepteesAuto).toBe(0);
    b.table("restaurant_commandes")[0].paiement_statut = "payee";
    const bilan = await traiterTachesRestaurant(b.client(), { maintenant: () => new Date(MAINTENANT.getTime() + 60_000) });
    expect(bilan.accepteesAuto).toBe(1);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "acceptee", acceptee_auto: true, temps_estime_minutes: 15 });
    // Plus jamais de refus automatique ensuite.
    expect((await traiterTachesRestaurant(b.client(), { maintenant: () => new Date(MAINTENANT.getTime() + 30 * 60_000) })).refusees).toBe(0);
  });

  it("réglage « Accepter automatiquement les commandes payées » : faux par défaut, lu et validé", () => {
    expect(REGLAGES_DEFAUT.acceptation_auto_payees).toBe(false);
    expect(lireReglages({ acceptation_auto_payees: true }).acceptation_auto_payees).toBe(true);
    const r = validerReglagesCommande({ commandes_actives: false, modes: [], preparation_minutes: 20, intervalle_retrait_minutes: 15, delai_acceptation_minutes: 12, acceptation_auto_payees: true });
    expect(r).toMatchObject({ delai_acceptation_minutes: 12, acceptation_auto_payees: true });
  });

  it("paniers : expirés après 2 h d'inactivité", async () => {
    const b = base();
    b.inserer("restaurant_paniers", { gestionnaire_id: G, etablissement_id: E, conversation_id: CONV, statut: "actif", articles: [], derniere_activite_le: new Date(MAINTENANT.getTime() - 3 * 3600_000).toISOString(), rappel_envoye_le: null });
    const bilan = await traiterTachesRestaurant(b.client(), { maintenant: () => MAINTENANT });
    expect(bilan.expires).toBe(1);
    expect(b.table("restaurant_paniers")[0].statut).toBe("expire");
  });
});
