import { describe, expect, it } from "vitest";
import { BaseMemoire, rpcMouvementCredits } from "./base-memoire";
import {
  analyserCsvMenu,
  construireMenuDisponible,
  csvMenu,
  etatCommande,
  formaterPrix,
  legendeProduit,
  lignesListeCategories,
  lignesListeProduits,
  lirePrix,
  modeleCsvMenu,
  normaliserBrouillon,
  produitsSansPrix,
  texteMenuCompact,
  validerEtablissement,
  validerFormule,
  validerGroupe,
  validerHorairesCommande,
  validerProduit,
  type Categorie,
  type DonneesMenu,
  type Etablissement,
  type Formule,
  type GroupeOptions,
  type Produit,
} from "@/lib/restaurant/menu-commun";
import { analyserImport, menuDisponible, supprimerProduit, validerImport, enregistrerProduit, changerStatut } from "@/lib/restaurant/menu";
import { rubriquesVisibles } from "@/lib/dashboard/navigation";
import { actionAutorisee, pageAutorisee } from "@/lib/auth/parcours-examen";
import { estModule } from "@/lib/publication/modules";
import type { Horaires } from "@/lib/horaires/horaires-commun";

const G = "11111111-1111-4111-8111-111111111111";
const AUTRE = "22222222-2222-4222-8222-222222222222";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const C1 = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
const C2 = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2";
const IMP1 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
const IMP2 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd2";
const GR = "99999999-9999-4999-8999-999999999999";

const etab: Etablissement = { id: E, nom: "Chez Awa", adresse_id: null, devise: "XOF", horaires_mode: "ouverture", horaires_commande: {}, debut_service_soir: "16:00", fuseau_horaire: "Africa/Dakar", position: 0 };

function produit(id: string, nom: string, p: Partial<Produit> = {}): Produit {
  return { id, categorie_id: C1, nom, description: null, photo_chemin: null, prix: 3000, taux_tva: null, position: 0, mentions: [], allergenes: [], service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", groupes_options: [], suggestions: [], ...p };
}

const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const P3 = "00000000-0000-4000-8000-0000000000a3";
const P4 = "00000000-0000-4000-8000-0000000000a4";
const P5 = "00000000-0000-4000-8000-0000000000a5";

function donnees(): DonneesMenu {
  const categories: Categorie[] = [
    { id: C1, nom: "Plats", description: null, position: 0 },
    { id: C2, nom: "Boissons", description: null, position: 1 },
  ];
  const groupes: GroupeOptions[] = [
    { id: GR, nom: "Cuisson", choix: "unique", obligatoire: true, minimum: 1, maximum: 1, options: [{ id: "o1", nom: "À point", prix: 0, rupture: false }, { id: "o2", nom: "Bien cuit", prix: 0, rupture: true }], position: 0 },
  ];
  const produits = [
    produit(P1, "Thiéboudienne", { service: "midi", allergenes: ["poissons"], suggestions: [P4] }),
    produit(P2, "Dibi", { service: "soir" }),
    produit(P3, "Entrecôte", { groupes_options: [GR], prix: 7500 }),
    produit(P4, "Bissap", { categorie_id: C2, prix: 1000 }),
    produit(P5, "Jus de bouye", { categorie_id: C2, statut: "rupture" }),
  ];
  const formules: Formule[] = [
    { id: "f1", nom: "Menu midi", description: null, photo_chemin: null, prix: 4500, taux_tva: null, service: "midi", jours: [1, 2, 3, 4, 5], statut: "en_vente", position: 0, etapes: [{ id: "e1", nom: "Plat", quantite: 1, produits: [{ produit_id: P1, supplement: 0 }, { produit_id: P3, supplement: 2000 }] }, { id: "e2", nom: "Boisson", quantite: 1, produits: [{ produit_id: P4, supplement: 0 }, { produit_id: P5, supplement: 0 }] }] },
    { id: "f2", nom: "Menu bouye", description: null, photo_chemin: null, prix: 4000, taux_tva: null, service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", position: 1, etapes: [{ id: "e3", nom: "Boisson", quantite: 1, produits: [{ produit_id: P5, supplement: 0 }] }] },
  ];
  return { etablissement: etab, categories, produits, groupes, formules };
}

// Mardi 22 décembre 2026 (Dakar = UTC).
const MARDI_MIDI = new Date("2026-12-22T12:30:00Z");
const MARDI_SOIR = new Date("2026-12-22T20:00:00Z");

describe("restaurant : prix et validations", () => {
  it("lit les prix saisis librement et arrondit selon la devise", () => {
    expect(lirePrix("2 500", "XOF")).toBe(2500);
    expect(lirePrix("2500 F", "XOF")).toBe(2500);
    expect(lirePrix("12,5", "EUR")).toBe(12.5);
    expect(lirePrix("12.50 €", "EUR")).toBe(12.5);
    expect(lirePrix("12,345", "EUR")).toBeNull();
    expect(lirePrix("abc", "XOF")).toBeNull();
    expect(lirePrix(-3, "XOF")).toBeNull();
    expect(formaterPrix(2500, "XOF")).toMatch(/^2\s500 F CFA$/);
    expect(formaterPrix(12.5, "EUR")).toMatch(/^12,50\s€$/);
  });

  it("valide un plat : nom, catégorie, prix, TVA française, jours, mentions et allergènes connus seulement", () => {
    expect(validerProduit({ nom: "", categorie_id: C1, prix: 1 }, "XOF")).toBe("Donnez un nom au plat.");
    expect(validerProduit({ nom: "Yassa", prix: 1 }, "XOF")).toBe("Choisissez une catégorie.");
    expect(validerProduit({ nom: "Yassa", categorie_id: C1, prix: "x" }, "XOF")).toMatch(/Prix/);
    expect(validerProduit({ nom: "Yassa", categorie_id: C1, prix: 1, taux_tva: 7 }, "EUR")).toMatch(/TVA/);
    expect(validerProduit({ nom: "Yassa", categorie_id: C1, prix: 1, jours: [] }, "XOF")).toMatch(/jour/);
    const v = validerProduit({ nom: "  Poulet   yassa ", categorie_id: C1, prix: "3 500", taux_tva: "5,5", mentions: ["halal", "bio"], allergenes: ["moutarde", "x"], jours: [3, 1, 1, 9] }, "EUR");
    expect(v).toMatchObject({ nom: "Poulet yassa", prix: 3500, taux_tva: 5.5, mentions: ["halal"], allergenes: ["moutarde"], jours: [1, 3], service: "journee", statut: "en_vente" });
  });

  it("groupe d'options : un choix unique a toujours 1 au plus, un groupe obligatoire au moins 1", () => {
    const u = validerGroupe({ nom: "Cuisson", choix: "unique", obligatoire: true, minimum: 0, maximum: 5, options: [{ nom: "Saignant" }, { nom: "À point", prix: "" }] }, "XOF");
    expect(u).toMatchObject({ choix: "unique", minimum: 1, maximum: 1 });
    const m = validerGroupe({ nom: "Suppléments", choix: "multiple", obligatoire: false, minimum: 2, maximum: 10, options: [{ nom: "Œuf", prix: "300" }, { nom: "Fromage", prix: 500 }] }, "XOF");
    expect(m).toMatchObject({ minimum: 0, maximum: 2 });
    expect(typeof m !== "string" && m.options.map((o) => o.prix)).toEqual([300, 500]);
    expect(validerGroupe({ nom: "Sauce", options: [] }, "XOF")).toMatch(/au moins une option/);
    expect(validerGroupe({ nom: "Garnitures", choix: "multiple", obligatoire: true, minimum: 3, maximum: 2, options: [{ nom: "a" }, { nom: "b" }] }, "XOF")).toMatch(/minimum/);
  });

  it("formule : chaque étape propose au moins autant de plats que la quantité demandée", () => {
    expect(validerFormule({ nom: "Menu", prix: 4000, etapes: [] }, "XOF")).toMatch(/étape/);
    expect(validerFormule({ nom: "Menu", prix: 4000, etapes: [{ nom: "Plat", quantite: 2, produits: [{ produit_id: P1 }] }] }, "XOF")).toMatch(/au moins 2/);
    const f = validerFormule({ nom: "Menu", prix: "4 000", etapes: [{ nom: "Plat", quantite: 1, produits: [{ produit_id: P1 }, { produit_id: P1 }, { produit_id: P3, supplement: "1 500" }] }] }, "XOF");
    expect(typeof f !== "string" && f.etapes[0].produits).toEqual([{ produit_id: P1, supplement: 0 }, { produit_id: P3, supplement: 1500 }]);
  });

  it("horaires de commande : HH:MM, fin après début, le soir après le midi", () => {
    expect(validerHorairesCommande({ 1: { midi: { debut: "12:00", fin: "11:00" } } })).toMatch(/fin/);
    expect(validerHorairesCommande({ 1: { midi: { debut: "11:00", fin: "15:00" }, soir: { debut: "14:00", fin: "22:00" } } })).toMatch(/soir/);
    const h = validerHorairesCommande({ 2: { midi: { debut: "11:30", fin: "14:30" }, soir: null } });
    expect(typeof h !== "string" && h["2"]).toEqual({ midi: { debut: "11:30", fin: "14:30" }, soir: null });
    expect(validerEtablissement({ nom: "Plateau", devise: "USD" })).toMatch(/Devise/);
    expect(validerEtablissement({ nom: "Plateau", devise: "EUR" })).toMatchObject({ devise: "EUR", horaires_mode: "ouverture", debut_service_soir: "16:00" });
  });
});

describe("restaurant : menu disponible à un instant (préparé pour R1-b)", () => {
  const horairesActifs: Horaires = { actif: true, plages: { "2": [{ debut: "11:00", fin: "23:00" }] }, mode_hors_horaires: "message", message_hors_horaires: null };

  it("service midi ou soir d'après les horaires d'ouverture ; fermé hors horaires et les jours de fermeture", () => {
    expect(etatCommande(etab, null, [], MARDI_MIDI, "Africa/Dakar")).toMatchObject({ ouvert: true, service: "midi", jour: 2 });
    expect(etatCommande(etab, null, [], MARDI_SOIR, "Africa/Dakar")).toMatchObject({ ouvert: true, service: "soir" });
    expect(etatCommande(etab, horairesActifs, [], new Date("2026-12-22T08:00:00Z"), "Africa/Dakar")).toMatchObject({ ouvert: false, service: null });
    // Paris : 12:30 UTC = 13:30 locale.
    expect(etatCommande(etab, null, [], MARDI_MIDI, "Europe/Paris").heure).toBe("13:30");
    expect(etatCommande(etab, null, [{ type: "ferie", date_debut: "2026-12-22", date_fin: "2026-12-22", motif: null }], MARDI_MIDI)).toMatchObject({ ouvert: false, raison: "Jour férié" });
  });

  it("horaires spécifiques par service", () => {
    const specifique = { ...etab, horaires_mode: "specifiques" as const, horaires_commande: { "2": { midi: { debut: "11:30", fin: "14:00" }, soir: null } } };
    expect(etatCommande(specifique, null, [], MARDI_MIDI)).toMatchObject({ ouvert: true, service: "midi" });
    expect(etatCommande(specifique, null, [], MARDI_SOIR)).toMatchObject({ ouvert: false, raison: "En dehors des horaires de commande" });
  });

  it("filtre service, jours, ruptures et options ; retire les formules impossibles ; références courtes", () => {
    const midi = construireMenuDisponible(donnees(), etatCommande(etab, null, [], MARDI_MIDI));
    const noms = midi.categories.flatMap((c) => c.produits.map((p) => p.nom));
    expect(noms).toEqual(["Thiéboudienne", "Entrecôte", "Bissap"]);
    const entrecote = midi.categories[0].produits[1];
    expect(entrecote.options?.[0].options).toEqual([{ nom: "À point", prix: 0 }]);
    expect(midi.categories[0].produits[0]).toMatchObject({ ref: "P1", allergenes: ["Poissons"], suggestions: ["P3"] });
    expect(midi.ruptures).toEqual(["Jus de bouye"]);
    // Menu midi gardé (Bissap reste), Menu bouye retiré (seul choix en rupture).
    expect(midi.formules.map((f) => f.nom)).toEqual(["Menu midi"]);
    expect(midi.formules[0].etapes[1].choix).toEqual([{ ref: "P3", supplement: 0 }]);

    const soir = construireMenuDisponible(donnees(), etatCommande(etab, null, [], MARDI_SOIR));
    expect(soir.categories.flatMap((c) => c.produits.map((p) => p.nom))).toEqual(["Dibi", "Entrecôte", "Bissap"]);
    expect(soir.formules).toEqual([]);
  });

  it("un groupe obligatoire sans option disponible retire le plat ; texte compact lisible", () => {
    const d = donnees();
    d.groupes[0].options = d.groupes[0].options.map((o) => ({ ...o, rupture: true }));
    const menu = construireMenuDisponible(d, etatCommande(etab, null, [], MARDI_MIDI));
    expect(menu.categories.flatMap((c) => c.produits.map((p) => p.nom))).not.toContain("Entrecôte");
    const texte = texteMenuCompact(construireMenuDisponible(donnees(), etatCommande(etab, null, [], MARDI_MIDI)));
    expect(texte).toContain("commandes ouvertes (service du midi)");
    expect(texte).toMatch(/P1 Thiéboudienne — 3\s000 F CFA/);
    expect(texte).toContain("Cuisson [obligatoire, 1 choix] : À point");
    expect(texte).toContain("Plus disponible aujourd'hui : Jus de bouye");
  });
});

describe("restaurant : aperçu WhatsApp et CSV", () => {
  it("liste : catégories avec des plats en vente, titres coupés à 24 caractères, fiche avec allergènes", () => {
    const d = donnees();
    d.produits.push(produit("00000000-0000-4000-8000-0000000000a6", "Un nom de plat vraiment très long", { categorie_id: C2, description: "x".repeat(100) }));
    expect(lignesListeCategories(d.categories, d.produits).map((c) => [c.titre, c.nb])).toEqual([["Plats", 3], ["Boissons", 2]]);
    const lignes = lignesListeProduits(C2, d.produits, "XOF");
    expect(lignes[1].titre).toHaveLength(24);
    expect(lignes[1].description.length).toBeLessThanOrEqual(72);
    const legende = legendeProduit(d.produits[2], "XOF", d.groupes);
    expect(legende).toContain("*Entrecôte*");
    expect(legende).toContain("Cuisson : À point");
  });

  it("export puis import CSV : mêmes plats ; formules neutralisées ; colonnes obligatoires", () => {
    const d = donnees();
    d.produits[0].nom = "=1+1";
    const csv = csvMenu(d.categories, d.produits, "XOF");
    expect(csv.startsWith("\uFEFFcategorie;nom;")).toBe(true);
    expect(csv).toContain("'=1+1");
    const relu = analyserCsvMenu(csv, "XOF");
    expect(relu.erreurs).toEqual([]);
    expect(relu.lignes).toHaveLength(5);
    expect(relu.lignes.find((l) => l.nom === "Thiéboudienne" || l.nom === "'=1+1")).toMatchObject({ service: "midi", allergenes: ["poissons"] });
    expect(relu.lignes.find((l) => l.nom === "Jus de bouye")?.statut).toBe("rupture");
    expect(analyserCsvMenu("nom;prix\nA;1", "XOF").erreurs[0]).toMatch(/categorie/);
    const modele = analyserCsvMenu(modeleCsvMenu("EUR"), "EUR");
    expect(modele.lignes.map((l) => [l.nom, l.prix, l.taux_tva])).toEqual([["Pastels au thon", 6.5, null], ["Thiéboudienne", 14, 10], ["Bissap", 3.5, 5.5]]);
    expect(modele.lignes[1].jours).toEqual([1, 2, 3, 4, 5]);
  });

  it("libellés d'allergènes acceptés à l'import ; prix illisible signalé", () => {
    const r = analyserCsvMenu("categorie;nom;prix;allergenes;jours\nPlats;Pad thaï;12;Arachides|Graines de sésame|Œufs;sam,dim\nPlats;Mystère;??;;", "EUR");
    expect(r.lignes[0]).toMatchObject({ allergenes: ["arachides", "sesame", "oeufs"], jours: [6, 7] });
    expect(r.erreurs[0]).toMatch(/Ligne 3 : prix illisible/);
  });
});

describe("restaurant : brouillon d'import et module", () => {
  it("normalise la réponse de l'IA sans jamais inventer de prix", () => {
    const b = normaliserBrouillon(
      { categories: [{ nom: "Plats", produits: [{ nom: "Yassa", prix: "3500", options: ["Sauce"] }, { nom: "Mafé", prix: null }, { nom: "" }] }, { nom: "Vide", produits: [] }], groupes: [{ nom: "Sauce", choix: "multiple", options: [{ nom: "Oignons", prix: 0 }] }], remarques: ["Prix du mafé illisible"] },
      "XOF"
    );
    expect(b.categories).toHaveLength(1);
    expect(b.categories[0].produits.map((p) => [p.nom, p.prix, p.inclure])).toEqual([["Yassa", 3500, true], ["Mafé", null, true]]);
    expect(produitsSansPrix(b)).toEqual(["Mafé"]);
    b.categories[0].produits[1].inclure = false;
    expect(produitsSansPrix(b)).toEqual([]);
  });

  it("module « restaurant » : rubrique visible seulement s'il est actif, fermé aux comptes d'examen", () => {
    expect(estModule("restaurant")).toBe(true);
    expect(rubriquesVisibles([]).some((r) => r.id === "restaurant")).toBe(false);
    const r = rubriquesVisibles(["restaurant"]).find((x) => x.id === "restaurant");
    expect(r?.liens.map((l) => l.label)).toEqual(["Aperçu", "Menu", "Commandes", "Fidélisation", "Réglages"]);
    expect(actionAutorisee("linkedin", "restaurant.produit.enregistrer")).toBe(false);
    expect(pageAutorisee("linkedin", "/dashboard/restaurant/menu")).toBe(false);
    // Libellés des examinateurs inchangés.
    const labels = rubriquesVisibles(["publication", "restaurant"]).map((x) => x.label);
    for (const l of ["Boîte de réception", "Publications", "Paramètres", "Intégrations"]) expect(labels).toContain(l);
  });
});

function baseMenu() {
  const base = new BaseMemoire({}, { appliquer_mouvement_credits: rpcMouvementCredits });
  base.inserer("credits_parametres", { id: true, mode: "mesure", seuil_alerte_defaut: 0 });
  base.inserer("tarifs_credits", { action: "ia_import_menu", categorie: null, pays: "*", credits: 2, cout_fournisseur_estime: 0.015, devise: "USD", actif: true });
  base.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar", modules_actifs: ["restaurant"] });
  base.inserer("restaurant_etablissements", { ...etab, gestionnaire_id: G });
  base.inserer("restaurant_categories", { id: C1, gestionnaire_id: G, etablissement_id: E, nom: "Plats", position: 0 });
  return base;
}

describe("restaurant : serveur (base en mémoire)", () => {
  it("import par l'IA : 2 crédits par photo, brouillon prêt, rien ajouté avant validation, puis validation", async () => {
    const base = baseMenu();
    const supabase = base.client();
    base.inserer("restaurant_imports", { id: IMP1, gestionnaire_id: G, etablissement_id: E, statut: "en_cours", fichiers: [{ chemin: `${G}/imports/${IMP1}/0.jpg`, type_mime: "image/jpeg", nom: "p1.jpg" }, { chemin: `${G}/imports/${IMP1}/1.jpg`, type_mime: "image/jpeg", nom: "p2.jpg" }] });
    base.fichiers.set(`restaurant/${G}/imports/${IMP1}/0.jpg`, Buffer.from("a"));
    base.fichiers.set(`restaurant/${G}/imports/${IMP1}/1.jpg`, Buffer.from("b"));
    let recu = 0;
    await analyserImport(supabase, G, IMP1, async (contenus) => {
      recu = contenus.length;
      return { categories: [{ nom: "plats", produits: [{ nom: "Yassa", prix: 3500, options: ["Sauce"] }, { nom: "Mafé", prix: null }] }], groupes: [{ nom: "Sauce", choix: "unique", options: [{ nom: "Oignons", prix: 0 }] }] };
    });
    expect(recu).toBe(2);
    const imp = base.table("restaurant_imports")[0];
    expect(imp).toMatchObject({ statut: "pret", nb_pages: 2 });
    expect(base.table("mouvements_credits")).toMatchObject([{ type: "debit", montant: 4, module: "ia", reference_type: "restaurant_import" }]);
    expect(base.table("restaurant_produits")).toHaveLength(0);

    // Prix manquant : validation refusée.
    await expect(validerImport(supabase, G, { id: IMP1 })).rejects.toThrow(/prix de : Mafé/);
    const brouillon = normaliserBrouillon(imp.brouillon, "XOF");
    brouillon.categories[0].produits[1].prix = 4000;
    const r = await validerImport(supabase, G, { id: IMP1, brouillon });
    expect(r.ajoutes).toBe(2);
    // Catégorie reprise par nom (sans doublon), groupe créé et relié.
    expect(base.table("restaurant_categories")).toHaveLength(1);
    const groupe = base.table("restaurant_groupes_options")[0];
    expect(base.table("restaurant_produits").find((p) => p.nom === "Yassa")?.groupes_options).toEqual([groupe.id]);
    expect(base.table("restaurant_imports")[0].statut).toBe("valide");
    expect(base.fichiers.size).toBe(0);
  });

  it("lecture en échec : statut erreur et crédits rendus", async () => {
    const base = baseMenu();
    base.inserer("restaurant_imports", { id: IMP2, gestionnaire_id: G, etablissement_id: E, statut: "en_cours", fichiers: [{ chemin: `${G}/imports/${IMP2}/0.jpg`, type_mime: "image/jpeg", nom: null }] });
    base.fichiers.set(`restaurant/${G}/imports/${IMP2}/0.jpg`, Buffer.from("a"));
    await analyserImport(base.client(), G, IMP2, async () => {
      throw new Error("panne");
    });
    expect(base.table("restaurant_imports")[0]).toMatchObject({ statut: "erreur" });
    expect(base.table("mouvements_credits").map((m) => m.type)).toEqual(["debit", "remboursement"]);
  });

  it("un compte ne touche jamais au menu d'un autre ; suppression nettoie suggestions et formules", async () => {
    const base = baseMenu();
    const supabase = base.client();
    await expect(enregistrerProduit(supabase, AUTRE, { etablissementId: E, produit: { nom: "Intrus", categorie_id: C1, prix: 1 } })).rejects.toThrow(/introuvable/);
    const a = await enregistrerProduit(supabase, G, { etablissementId: E, produit: { nom: "Yassa", categorie_id: C1, prix: 3500 } });
    const b = await enregistrerProduit(supabase, G, { etablissementId: E, produit: { nom: "Bissap", categorie_id: C1, prix: 1000, suggestions: [] } });
    await enregistrerProduit(supabase, G, { etablissementId: E, id: a.id, produit: { nom: "Yassa", categorie_id: C1, prix: 3500, suggestions: [b.id, a.id] } });
    expect(base.table("restaurant_produits").find((p) => p.id === a.id)?.suggestions).toEqual([b.id]);
    await expect(changerStatut(supabase, AUTRE, { type: "produit", id: a.id, statut: "rupture" })).rejects.toThrow(/introuvable/);
    base.inserer("restaurant_formules", { id: "f1", gestionnaire_id: G, etablissement_id: E, nom: "Menu", prix: 4000, etapes: [{ id: "e", nom: "Boisson", quantite: 1, produits: [{ produit_id: b.id, supplement: 0 }] }] });
    await supprimerProduit(supabase, G, b.id);
    expect(base.table("restaurant_produits").find((p) => p.id === a.id)?.suggestions).toEqual([]);
    expect((base.table("restaurant_formules")[0].etapes as { produits: unknown[] }[])[0].produits).toEqual([]);
  });

  it("menuDisponible lit le menu, les horaires et le fuseau du compte", async () => {
    const base = baseMenu();
    const supabase = base.client();
    await enregistrerProduit(supabase, G, { etablissementId: E, produit: { nom: "Yassa", categorie_id: C1, prix: 3500, service: "soir" } });
    await enregistrerProduit(supabase, G, { etablissementId: E, produit: { nom: "Thiep", categorie_id: C1, prix: 3000, service: "midi" } });
    const menu = await menuDisponible(supabase, G, E, MARDI_MIDI);
    expect(menu).toMatchObject({ etablissement: "Chez Awa", ouvert: true, service: "midi" });
    expect(menu.categories[0].produits.map((p) => p.nom)).toEqual(["Thiep"]);
    await expect(menuDisponible(supabase, AUTRE, E)).rejects.toThrow(/introuvable/);
  });
});
