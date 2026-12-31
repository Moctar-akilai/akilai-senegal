// Données fictives des captures : un compte avec les modules Restaurant et
// Commerce, un restaurant et une boutique qui ont les mêmes commandes aux
// mêmes étapes. Aucune donnée réelle.
export const MAINTENANT = "2026-12-31T12:00:00.000Z";
const T = Date.parse(MAINTENANT);
const il = (minutes) => new Date(T - minutes * 60_000).toISOString();
const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const G = id(1);
const REST = id(10);
const BOUT = id(20);
const NUM_R = id(30);
const NUM_B = id(31);

export const UTILISATEUR = { id: G, aud: "authenticated", role: "authenticated", email: "demo@exemple.test", app_metadata: {}, user_metadata: {}, created_at: il(90000) };

const ligne = (l) => ({ gestionnaire_id: G, created_at: il(50000), updated_at: il(50000), ...l });
const prenoms = ["Awa Ndiaye", "Karim Benali", "Léa Martin", "Moussa Fall", "Inès Dupont", "Paul Girard", "Nadia Sow", "Hugo Petit"];
const contacts = prenoms.map((nom, i) => ligne({ id: id(100 + i), nom, telephone: `+3369900000${i}`, canal_origine: "whatsapp", etiquettes: [], memoire: {}, statut: "client" }));
const conversations = prenoms.map((_, i) => ligne({ id: id(200 + i), contact_id: id(100 + i), canal: "whatsapp", channel_account_id: i % 2 ? NUM_B : NUM_R, statut: "ouvert", ia_active: true, non_lus: 0, dernier_message_le: il(60), dernier_message_apercu: "Merci !" }));

const plat = (n, nom, prix, options = []) => ({ id: `l${n}`, type: "produit", ref_id: id(300 + n), nom, prix_unitaire: prix, options: options.map((o) => ({ groupe: "g", nom: o, prix: 0 })), choix: [], remarque: null });
const PANIERS = {
  restaurant: [
    [{ ...plat(1, "Burger maison", 12.5, ["Cheddar", "Sans oignon"]), quantite: 2 }, { ...plat(2, "Frites", 4), quantite: 1 }],
    [{ ...plat(3, "Salade César", 11), quantite: 1 }],
  ],
  commerce: [
    [{ ...plat(11, "Manteau slim", 12.5, ["M", "Beige"]), quantite: 2, variante_id: id(511), sku: "MAN-M-BEI" }, { ...plat(12, "Écharpe laine", 4), quantite: 1, variante_id: id(512), sku: "ECH-01" }],
    [{ ...plat(13, "Robe longue", 11, ["S", "Bleu"]), quantite: 1, variante_id: id(513), sku: "ROB-S-BLE" }],
  ],
};
const ADRESSE = { texte: "12 rue des Tests, 31000 Toulouse", quartier: null, code_postal: "31000", ville: "Toulouse", adresse_geocodee: "12 rue des Tests, 31000 Toulouse", confirmee: true, latitude: 43.6, longitude: 1.44, zone: "Toulouse centre" };

function commandes(metier, etab, base) {
  // Mêmes étapes pour les deux métiers ; délai d'acceptation de 10 min au
  // restaurant, de 24 h à la boutique : âges proportionnels.
  const f = metier === "commerce" ? 120 : 1;
  const c = (n, statut, o = {}) => {
    const articles = PANIERS[metier][n % 2];
    const sousTotal = articles.reduce((s, a) => s + a.quantite * a.prix_unitaire, 0);
    const livraison = o.mode === "livraison";
    const frais = livraison ? 3.9 : 0;
    return ligne({
      id: id(base + n), etablissement_id: etab, metier, numero: n, conversation_id: id(200 + (n % 8)), contact_id: id(100 + (n % 8)), canal: "whatsapp", statut, mode: "a_emporter", table_nom: null, creneau: null,
      adresse: livraison ? ADRESSE : null, articles, remarque: null, nom_client: prenoms[n % 8], telephone_client: `+3369900000${n % 8}`, devise: "EUR", sous_total: sousTotal, frais_livraison: frais, frais_service: 0, remise: 0, remises: [], total: sousTotal + frais,
      paiement_mode: "en_ligne", paiement_statut: "payee", paiement_fournisseur: "stripe", paiement_mode_test: false, refus_automatique: false, suivi_client: {}, demonstration: false, hubrise_tentatives: 0, livraison_essais: 0, livraison_creations: 0, alertes_allergie: [], ...o,
    });
  };
  const acceptee = (age) => ({ acceptee_le: il(age * f), temps_estime_minutes: 20, pret_estime_le: metier === "commerce" ? null : il(age * f - 20), delai_annonce: metier === "commerce" ? "24 à 48 h" : null });
  return [
    c(1, "nouvelle", { created_at: il(8 * f), mode: "livraison" }),
    c(2, "nouvelle", { created_at: il(2 * f), paiement_mode: "sur_place", paiement_statut: "a_payer", paiement_fournisseur: null, remarque: "Je passe avec une poussette" }),
    c(3, "acceptee", { created_at: il(15 * f), ...acceptee(12) }),
    c(4, "en_preparation", { created_at: il(25 * f), mode: "livraison", ...acceptee(20) }),
    c(5, "prete", { created_at: il(40 * f), mode: "livraison", ...acceptee(35), prete_le: il(5) }),
    c(6, "en_livraison", { created_at: il(55 * f), mode: "livraison", ...acceptee(50), prete_le: il(20), en_livraison_le: il(10), livreur_nom: "Karim" }),
    c(7, "terminee", { created_at: il(90 * f), ...acceptee(85), prete_le: il(70), terminee_le: il(45) }),
    c(8, "refusee", { created_at: il(100 * f), paiement_statut: "a_rembourser", refusee_le: il(95), motif_refus: "Trop de commandes", motif_refus_type: "affluence" }),
  ];
}

const livraison = { zones: [{ id: "z1", nom: "Toulouse centre", type: "codes_postaux", rayon_km: null, valeurs: ["31000"], frais: 3.9, minimum: null, gratuit_des: null }], minimum: 15, gratuit_des: 60, expedition: "livreurs", delai_minutes: 30, livreurs: [{ id: "v1", nom: "Karim", telephone: "+33699000099", accord_le: il(9000) }], prestataire: null };
const etablissement = (o) => ligne({ adresse_id: id(40), devise: "EUR", fuseau_horaire: "Europe/Paris", horaires_mode: "ouverture", horaires_commande: {}, debut_service_soir: "16:00", position: 0, demonstration: false, commandes_actives: true, preparation_minutes: 20, intervalle_retrait_minutes: 15, delai_acceptation_minutes: 10, acceptation_auto_payees: false, livraison, paiement: { sur_place: true, a_la_livraison: false }, paiement_connecte: "stripe", experience: {}, fidelisation: {}, menu_source: "akilai", reglages_commerce: {}, pause_jusqu_au: null, ...o });

const produitBoutique = (n, rayon, nom, prix, axes, variantes) => ({
  produit: ligne({ id: id(400 + n), etablissement_id: BOUT, rayon_id: rayon, nom, description: "Coupe droite, matière douce", prix, prix_barre: null, promotion: null, axes, photos: [], suivi_stock: true, seuil_bas: 2, statut: "en_vente", position: n }),
  variantes: variantes.map(([valeurs, stock, sku], i) => ligne({ id: id(500 + n * 10 + i), etablissement_id: BOUT, produit_id: id(400 + n), valeurs, cle: valeurs.join("|").toLowerCase(), sku, code_barres: null, prix: null, stock, reserve: 0, actif: true, position: i })),
});
const catalogue = [
  produitBoutique(1, id(450), "Manteau slim", 12.5, [{ nom: "Taille", valeurs: ["S", "M"] }, { nom: "Couleur", valeurs: ["Beige"] }], [[["S", "Beige"], 4, "MAN-S-BEI"], [["M", "Beige"], 1, "MAN-M-BEI"]]),
  produitBoutique(2, id(451), "Écharpe laine", 4, [], [[[], 8, "ECH-01"]]),
  produitBoutique(3, id(450), "Robe longue", 11, [{ nom: "Taille", valeurs: ["S"] }], [[["S"], 0, "ROB-S-BLE"]]),
];

// Fonctions SQL lues par les pages.
export const RPC = {
  commerce_lister_produits: catalogue.map((c) => ({ produit_id: c.produit.id, total: catalogue.length })),
};

export function tables(o = {}) {
  const pause = o.pause ? { pause_jusqu_au: new Date(T + 60 * 60_000).toISOString() } : {};
  return {
    profils: [{ id: G, nom: "Camille Démo", est_admin: false, compte_test: false, telephone: null, created_at: il(90000) }],
    parametres_compte: [ligne({ plan: "restaurant", limite_assistants: 3, modules_actifs: o.modules ?? ["restaurant", "commerce"], fuseau_horaire: "Europe/Paris", fuseau_confirme_le: il(80000), restriction_abonnement: "aucune", validation_publication: true })],
    comptes_credits: [ligne({ solde: 120, seuil_alerte: 20 })],
    profils_entreprise: [ligne({ nom_entreprise: "Maison Démo", secteur_code: "restauration", metiers_supplementaires: [], questionnaire_rempli_le: il(80000), demarrage_masque_le: il(80000), demarrage_termine_vu_le: il(80000), objectifs: [], langues: ["fr"] })],
    automatisations: [ligne({ id: id(50), nom: "Assistant", statut: "actif", metier_code: "restauration", prompt: "Bonjour" })],
    adresses_entreprise: [ligne({ id: id(40), nom: "Toulouse", adresse: "1 place des Tests, 31000 Toulouse", latitude: 43.6, longitude: 1.44, position: 0, lien_maps: null })],
    channel_accounts: [
      ligne({ id: NUM_R, canal: "whatsapp", numero_e164: "+33699000001", nom_affichage: "Restaurant démo", statut: "en_ligne", numero_interne: false }),
      ligne({ id: NUM_B, canal: "whatsapp", numero_e164: "+33699000002", nom_affichage: "Boutique démo", statut: "en_ligne", numero_interne: false }),
    ],
    contacts,
    conversations,
    restaurant_etablissements: [
      etablissement({ id: REST, metier: "restaurant", nom: "Restaurant démo", modes: ["sur_place", "a_emporter", "livraison"], channel_account_id: NUM_R, ...pause }),
      etablissement({ id: BOUT, metier: "commerce", nom: "Boutique démo", modes: ["a_emporter", "livraison"], channel_account_id: NUM_B, delai_acceptation_minutes: 1440, reglages_commerce: { delai_livraison: "24 à 48 h", delai_retrait: "dès demain" }, ...pause }),
    ],
    restaurant_commandes: [...commandes("restaurant", REST, 1000), ...commandes("commerce", BOUT, 2000)],
    restaurant_comptes_paiement: [REST, BOUT].map((e, i) => ligne({ id: id(60 + i), etablissement_id: e, fournisseur: "stripe", mode_test: false, cle_apercu: "rk_live…demo", notification: "webhook", connecte_le: il(9000) })),
    restaurant_categories: [ligne({ id: id(70), etablissement_id: REST, nom: "Plats", position: 0 }), ligne({ id: id(71), etablissement_id: REST, nom: "Accompagnements", position: 1 })],
    restaurant_produits: [
      ["Burger maison", 12.5, 70],
      ["Salade César", 11, 70],
      ["Frites", 4, 71],
    ].map(([nom, prix, cat], i) => ligne({ id: id(301 + i), etablissement_id: REST, categorie_id: id(cat), nom, description: "Fait maison", prix, tva: null, mentions: [], allergenes: [], service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", groupes_options: [], suggestions: [], position: i })),
    commerce_rayons: [ligne({ id: id(450), etablissement_id: BOUT, nom: "Mode femme", position: 0 }), ligne({ id: id(451), etablissement_id: BOUT, nom: "Accessoires", position: 1 })],
    commerce_produits: catalogue.map((c) => c.produit),
    commerce_variantes: catalogue.flatMap((c) => c.variantes),
  };
}
