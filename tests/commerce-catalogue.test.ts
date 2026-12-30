import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  AXES_PROPOSES,
  cleVariante,
  estAxePropose,
  exempleValeurs,
  etatPromotion,
  etatStockProduit,
  fourchettePrix,
  lirePrixCatalogue,
  lireQuantite,
  nouvelleLigne,
  prixVariante,
  regenererVariantes,
  validerProduit,
  validerPromotion,
  type AxeSaisi,
  type Produit,
} from "@/lib/commerce/catalogue-commun";
import { analyserImport, correspondanceAuto, csvCatalogue, csvModele, lireCorrespondance, lireCsv, lireTableau } from "@/lib/commerce/import-commun";
import { celluleTexte, decoder, lireFichierCatalogue, lireXlsx } from "@/lib/commerce/lecture-fichier";
import { rubriquesVisibles } from "@/lib/dashboard/navigation";
import { actionAutorisee } from "@/lib/auth/parcours-examen";
import { boutiqueParDefaut, enregistrerBoutique, enregistrerPhotos, ErreurCatalogue, supprimerBoutique, validerImport } from "@/lib/commerce/catalogue";
import { traiterActionCommerce } from "@/lib/dashboard/actions-commerce";
import { BaseMemoire } from "./base-memoire";

const G = "00000000-0000-4000-8000-000000000001";
const AUTRE = "00000000-0000-4000-8000-000000000002";
const PRODUIT = "00000000-0000-4000-8000-0000000000c1";

const robe = (p: Partial<Produit> = {}): Produit => ({
  id: PRODUIT,
  rayon_id: null,
  nom: "Robe Awa",
  description: "Longue",
  marque: null,
  matiere: null,
  guide_tailles: "S : 36",
  axes: [{ nom: "Taille", valeurs: ["S", "M"] }],
  prix: 15000,
  prix_barre: null,
  promotion: null,
  photos: [],
  statut: "en_vente",
  suivi_stock: true,
  seuil_stock_bas: 2,
  variantes: [
    { id: "00000000-0000-4000-8000-0000000000d1", valeurs: ["S"], cle: "s", sku: "AWA-S", code_barres: null, prix: null, stock: 4, reserve: 1, actif: true, position: 0 },
    { id: "00000000-0000-4000-8000-0000000000d2", valeurs: ["M"], cle: "m", sku: "AWA-M", code_barres: null, prix: 16000, stock: 0, reserve: 0, actif: true, position: 1 },
  ],
  ...p,
});

describe("prix et promotions", () => {
  it("lit les prix comme ils sont écrits au Sénégal et en France", () => {
    expect(lirePrixCatalogue("15 000 F CFA", "XOF")).toBe(15000);
    expect(lirePrixCatalogue("15.000", "XOF")).toBe(15000);
    expect(lirePrixCatalogue("1.250.000", "XOF")).toBe(1250000);
    expect(lirePrixCatalogue("1.250,50 €", "EUR")).toBe(1250.5);
    expect(lirePrixCatalogue("29,90", "EUR")).toBe(29.9);
    expect(lirePrixCatalogue("gratuit", "EUR")).toBeNull();
  });

  it("promotion datée : jours compris, prix barré, jamais gratuit", () => {
    const promotion = { type: "pourcentage" as const, valeur: 20, debut: "2026-12-30", fin: "2027-01-05" };
    expect(["2026-12-29", "2026-12-30", "2027-01-05", "2027-01-06"].map((j) => etatPromotion(promotion, j))).toEqual(["a_venir", "active", "active", "terminee"]);
    const p = robe({ promotion, prix_barre: 18000 });
    expect(prixVariante(p, p.variantes[1], "2026-12-30", "XOF")).toEqual({ prix: 12800, barre: 16000 });
    expect(prixVariante(p, null, "2027-02-01", "XOF")).toEqual({ prix: 15000, barre: 18000 });
    expect(prixVariante(robe({ promotion: { type: "montant", valeur: 99999, debut: null, fin: null } }), null, "2026-12-30", "XOF")).toEqual({ prix: 15000, barre: null });
    expect(fourchettePrix(robe(), "2026-12-30", "XOF")).toEqual({ min: 15000, max: 16000, barre: null });
    expect(validerPromotion({ type: "pourcentage", valeur: "20", debut: "2027-01-05", fin: "2027-01-01" }, "XOF")).toHaveProperty("erreur");
    expect(validerPromotion({ type: "pourcentage", valeur: "20", debut: "2027-02-31" }, "XOF")).toHaveProperty("erreur");
  });
});

describe("variantes et stock", () => {
  const axe = (id: string, nom: string, ...valeurs: string[]): AxeSaisi => ({ id, nom, valeurs });
  it("ajouter ou retirer une caractéristique garde références et stocks", () => {
    const taille = axe("t", "Taille", "S", "M");
    let l = regenererVariantes([], [taille], [nouvelleLigne([])]);
    expect(l.map((v) => v.valeurs)).toEqual([["S"], ["M"]]);
    l = l.map((v, i) => ({ ...v, id: `v${i}`, stock: String(i + 1) }));
    const couleur = axe("c", "Couleur", "Rouge", "Bleu");
    const deux = regenererVariantes([taille], [taille, couleur], l);
    expect(deux.map((v) => [v.valeurs.join("/"), v.id, v.stock])).toEqual([["S/Rouge", "v0", "1"], ["S/Bleu", null, ""], ["M/Rouge", "v1", "2"], ["M/Bleu", null, ""]]);
    expect(regenererVariantes([taille, couleur], [taille], deux).map((v) => v.id)).toEqual(["v0", "v1"]);
    // Renommer, réordonner ou ajouter une valeur ne touche pas aux autres.
    expect(regenererVariantes([taille], [axe("t", "Size", "M", "S", "L")], l).map((v) => [v.valeurs[0], v.id])).toEqual([["M", "v1"], ["S", "v0"], ["L", null]]);
    // Combinaison absente (jamais proposée) : elle ne revient pas toute seule.
    expect(regenererVariantes([taille, couleur], [taille, axe("c", "Couleur", "Rouge", "Bleu", "Vert")], deux.slice(1)).map((v) => v.valeurs.join("/"))).toEqual(["S/Bleu", "S/Vert", "M/Rouge", "M/Bleu", "M/Vert"]);
  });

  it("validation : doublons, stock négatif ou décimal, prix barré, valeurs inconnues", () => {
    const base = { nom: "Robe", prix: "15000", axes: [{ nom: "Taille", valeurs: ["S", "M", "s"] }] };
    const v = (x: object) => validerProduit({ ...base, ...x }, "XOF");
    const ok = v({ variantes: [{ valeurs: ["s"], stock: "4", prix: "15000", sku: " A 1 " }, { valeurs: ["M"], stock: "" }] });
    expect(ok).toMatchObject({ ok: { axes: [{ valeurs: ["S", "M"] }], variantes: [{ valeurs: ["S"], cle: "s", stock: 4, prix: null, sku: "A 1" }, { stock: null }], recherche: "robe s a 1 m" } });
    expect(v({ variantes: [{ valeurs: ["S"] }, { valeurs: ["s"] }] })).toMatchObject({ champ: "variantes" });
    expect(v({ variantes: [{ valeurs: ["S"], sku: "A" }, { valeurs: ["M"], sku: "A" }] })).toMatchObject({ champ: "variantes" });
    for (const stock of ["-1", "2,5", "beaucoup"]) expect(v({ variantes: [{ valeurs: ["S"], stock }] })).toMatchObject({ champ: "variantes" });
    expect(v({ variantes: [{ valeurs: ["XL"] }] })).toMatchObject({ champ: "variantes" });
    expect(v({ prix_barre: "10000", variantes: [{ valeurs: ["S"] }] })).toMatchObject({ champ: "prix_barre" });
    expect(v({ variantes: [] })).toMatchObject({ champ: "variantes" });
    expect(cleVariante(["42,5"])).toBe(cleVariante(["42.5"]));
    expect(lireQuantite("1 200")).toBe(1200);
  });

  it("état du stock : pièces réservées non disponibles", () => {
    expect(etatStockProduit(robe())).toEqual({ etat: "bas", total: 3 });
    expect(etatStockProduit(robe({ variantes: [{ ...robe().variantes[0], stock: 1 }] }))).toEqual({ etat: "rupture", total: 0 });
    expect(etatStockProduit(robe({ suivi_stock: false })).etat).toBe("non_suivi");
  });
});

const analyser = (texte: string, existants: Produit[] = [], rayons: Parameters<typeof analyserImport>[0]["rayons"] = []) => {
  const t = lireTableau(lireCsv(texte));
  if ("erreur" in t) throw new Error(t.erreur);
  return analyserImport({ ...t, roles: correspondanceAuto(t.entete), devise: "XOF", rayons, existants });
};

describe("import", () => {
  it("le modèle fourni s'importe sans erreur", () => {
    const a = analyser(csvModele("XOF"));
    expect(a.erreurs).toEqual([]);
    expect(a.produits.map((p) => [p.saisie.nom, p.saisie.variantes.length, p.saisie.prix, p.saisie.prix_barre])).toEqual([["Robe Awa", 3, 15000, 20000], ["Sac Néné", 1, 12000, null]]);
    expect(a.rayonsCrees).toEqual(["Robes", "Accessoires"]);
    expect(a.produits[0].saisie.axes).toEqual([{ nom: "Taille", valeurs: ["S", "M"] }, { nom: "Couleur", valeurs: ["Rouge", "Bleu"] }]);
  });

  it("colonnes reconnues : mots proches, une seule fois chacune", () => {
    expect(correspondanceAuto(["Nom du produit", "Prix (F CFA)", "Prix barré", "Size", "Qté", "Réf.", "Notes", "Prix achat"])).toEqual(["nom", "prix", "prix_barre", "axe", "stock", "sku", "", ""]);
    expect(lireCorrespondance(["nom", "nom"], 2)).toBeNull();
    expect(lireCorrespondance(["axe", "axe", "axe", "axe"], 4)).toBeNull();
    expect(lireCorrespondance(["nom", "prix"], 3)).toBeNull();
  });

  it("CSV : guillemets, retours à la ligne, séparateurs, accents Windows", () => {
    expect(lireCsv('\uFEFFProduit,Description\r\n"Sac ""Chic"", noir","Ligne 1\nLigne 2"\r\n\r\n')).toEqual([["Produit", "Description"], ['Sac "Chic", noir', "Ligne 1\nLigne 2"]]);
    expect(lireCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(decoder(new Uint8Array([0x43, 0x6f, 0x74, 0xe9]).buffer)).toBe("Coté");
  });

  it("produit existant : cellule vide = inchangé, rien de supprimé, stock envoyé seulement s'il est écrit", () => {
    const a = analyser("Produit;Taille;Prix;Stock\nrobe awa;S;;9\nRobe Awa;L;17000;2", [robe()]);
    expect(a.erreurs).toEqual([]);
    const p = a.produits[0];
    expect(p.nouveau).toBe(false);
    expect(p.saisie).toMatchObject({ id: PRODUIT, prix: 15000, description: "Longue", guide_tailles: "S : 36", axes: [{ valeurs: ["S", "M", "L"] }] });
    expect(p.saisie.variantes.map((v) => [v.valeurs[0], v.id !== null, v.stock, v.prix, v.sku])).toEqual([["S", true, 9, null, "AWA-S"], ["M", true, null, 16000, "AWA-M"], ["L", false, 2, 17000, null]]);
  });

  it("référence + stock suffisent pour un inventaire", () => {
    const a = analyser("Référence;Stock\nAWA-M;12\nINCONNUE;3", [robe()]);
    expect(a.produits[0].saisie.variantes.map((v) => v.stock)).toEqual([null, 12]);
    expect(a.erreurs).toEqual([{ ligne: 3, message: "Référence « INCONNUE » inconnue et nom du produit manquant." }]);
  });

  it("lignes fautives : produit entier écarté, ligne et raison données, les autres passent", () => {
    const a = analyser("Produit;Taille;Prix;Stock;Référence\nA;S;abc;1;\nB;S;1000;1,5;\nC;S|M;1000;4;\nD;S;;1;\nE;S;1000;1;X\nF;S;1000;1;X\nG;S;1000;1;AWA-S\nH;12/10/2026;1000;1;\nI;S;1000;1;\nI;S;1000;1;\nJ;S;1000;1;\nJ;;1000;1;\nK;S;1000;0;", [robe()]);
    expect(a.produits.map((p) => p.saisie.nom)).toEqual(["E", "K"]);
    expect(a.erreurs.map((e) => e.ligne)).toEqual([2, 3, 4, 5, 7, 8, 9, 11, 13]);
    expect(a.erreurs.find((e) => e.ligne === 9)!.message).toContain("Excel transforme");
  });

  it("plusieurs valeurs dans une cellule, sans stock : une variante par valeur, stock non suivi", () => {
    const a = analyser("Produit;Pointures;Prix\nBasket;40|41|42,5;25000");
    expect(a.produits[0].saisie).toMatchObject({ axes: [{ nom: "Pointure", valeurs: ["40", "41", "42,5"] }], suivi_stock: false });
    expect(a.sansStock).toBe(1);
  });

  it("export puis réimport : rien ne change", () => {
    const rayons = [{ id: "00000000-0000-4000-8000-0000000000e1", nom: "Robes", description: null, position: 0 }];
    const p = robe({ rayon_id: rayons[0].id, marque: "=Marque" });
    const csv = csvCatalogue([p], rayons, "XOF");
    expect(csv).toContain("'=Marque");
    const a = analyser(csv, [p], rayons);
    expect(a.erreurs).toEqual([]);
    expect(a.produits[0].saisie).toMatchObject({ prix: 15000, rayon_id: rayons[0].id, marque: "=Marque", statut: "en_vente" });
    expect(a.produits[0].saisie.variantes.map((v) => [v.sku, v.prix, v.stock])).toEqual([["AWA-S", null, 4], ["AWA-M", 16000, 0]]);
  });

  it("Excel : textes, nombres et dates lus comme affichés", async () => {
    const cellule = (r: string, v: string | number) => (typeof v === "number" ? `<c r="${r}"><v>${v}</v></c>` : `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`);
    const lignes: (string | number)[][] = [["Produit", "Pointure", "Prix", "Stock"], ["Basket Dior", 42.5, 25000, 3], ["Basket Dior", 43, 25000, 1]];
    const xml = lignes.map((l, i) => `<row r="${i + 1}">${l.map((v, k) => cellule(`${"ABCD"[k]}${i + 1}`, v)).join("")}</row>`).join("");
    const ns = "http://schemas.openxmlformats.org";
    const xlsx = zipSync({
      "[Content_Types].xml": strToU8(`<?xml version="1.0"?><Types xmlns="${ns}/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`),
      "xl/workbook.xml": strToU8(`<?xml version="1.0"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="Feuil1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0"?><worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetData>${xml}</sheetData></worksheet>`),
    });
    const octets = xlsx.buffer.slice(xlsx.byteOffset, xlsx.byteOffset + xlsx.byteLength) as ArrayBuffer;
    const tableau = await lireXlsx(octets);
    expect(tableau[1]).toEqual(["Basket Dior", "42.5", "25000", "3"]);
    const t = lireTableau(tableau) as { entete: string[]; lignes: string[][] };
    const a = analyserImport({ ...t, roles: correspondanceAuto(t.entete), devise: "XOF", rayons: [], existants: [] });
    expect(a.erreurs).toEqual([]);
    expect(a.produits[0].saisie.variantes.map((v) => [v.valeurs[0], v.stock])).toEqual([["42.5", 3], ["43", 1]]);
    expect(celluleTexte(new Date("2026-10-12T00:00:00Z"))).toBe("12/10/2026");
    expect(celluleTexte(0.1 + 0.2)).toBe("0.3");
    expect(await lireFichierCatalogue(new File(["x"], "a.xls"))).toHaveProperty("erreur");
    expect(await lireFichierCatalogue(new File(["pas un zip"], "a.xlsx"))).toHaveProperty("erreur");
  });

  it("tableau reçu du navigateur revérifié", () => {
    expect(lireTableau("x")).toHaveProperty("erreur");
    expect(lireTableau([["a"], [1]])).toHaveProperty("erreur");
    expect(lireTableau([["a"], ...Array(3001).fill(["b"])])).toHaveProperty("erreur");
    expect(lireTableau([["a", "b"], ["1"]])).toEqual({ entete: ["a", "b"], lignes: [["1", ""]] });
  });
});

describe("serveur", () => {
  it("première boutique créée sans toucher aux restaurants ni à un numéro WhatsApp", async () => {
    const base = new BaseMemoire();
    base.inserer("profils", { id: G, nom: "Awa Mode" });
    const resto = base.inserer("restaurant_etablissements", { gestionnaire_id: G, nom: "Resto", metier: "restaurant", position: 0 });
    const s = base.client();
    const b = await boutiqueParDefaut(s, G);
    expect(b.map((x) => x.nom)).toEqual(["Awa Mode"]);
    expect(await boutiqueParDefaut(s, G)).toHaveLength(1);
    expect(base.table("restaurant_etablissements").filter((x) => x.metier === "commerce")).toHaveLength(1);
    expect(base.table("restaurant_etablissements").find((x) => x.metier === "commerce")!.channel_account_id ?? null).toBeNull();
    // Un restaurant n'est ni modifiable ni supprimable par le module Commerce.
    await expect(enregistrerBoutique(s, G, { id: resto.id, nom: "X", devise: "XOF", fuseau_horaire: "Africa/Dakar" })).rejects.toThrow("introuvable");
    await expect(supprimerBoutique(s, G, b[0].id)).rejects.toThrow("au moins une boutique");
    await expect(enregistrerBoutique(s, AUTRE, { id: b[0].id, nom: "X", devise: "XOF", fuseau_horaire: "Africa/Dakar" })).rejects.toBeInstanceOf(ErreurCatalogue);
  });

  it("import : rayons créés puis un seul appel tout ou rien, au nom de la personne connectée", async () => {
    const appels: Record<string, unknown>[] = [];
    const base = new BaseMemoire({}, { commerce_enregistrer_produits: (a) => (appels.push(a), { data: (a.p_produits as unknown[]).map(() => ({ produit_id: "x", cree: true, stock_limite: false })), error: null }) });
    const b = base.inserer("restaurant_etablissements", { gestionnaire_id: G, nom: "B", metier: "commerce", devise: "XOF", fuseau_horaire: "Africa/Dakar" });
    const tableau = lireCsv(csvModele("XOF"));
    const r = await validerImport(base.client(), G, "personne", { boutiqueId: b.id, tableau, roles: correspondanceAuto(tableau[0]) });
    expect(r).toEqual({ nouveaux: 2, misAJour: 0, ignores: 0, stockLimite: 0 });
    expect(appels).toHaveLength(1);
    expect(appels[0]).toMatchObject({ p_gestionnaire: G, p_remplacer: false, p_type: "import", p_auteur: "personne" });
    const robes = base.table("commerce_rayons").find((x) => x.nom === "Robes")!;
    expect((appels[0].p_produits as { rayon_id: string }[])[0].rayon_id).toBe(robes.id);
  });

  it("photos : aucun chemin étranger accepté", async () => {
    const base = new BaseMemoire();
    base.inserer("commerce_produits", { id: PRODUIT, gestionnaire_id: G, axes: [{ nom: "Couleur", valeurs: ["Rouge"] }], photos: [{ chemin: `${G}/produits/a.jpg`, valeur: null }] });
    const s = base.client();
    await enregistrerPhotos(s, G, { produitId: PRODUIT, photos: [{ chemin: `${G}/produits/a.jpg`, valeur: "Rouge" }] });
    expect(base.table("commerce_produits")[0].photos).toEqual([{ chemin: `${G}/produits/a.jpg`, valeur: "Rouge" }]);
    await expect(enregistrerPhotos(s, G, { produitId: PRODUIT, photos: [{ chemin: `${AUTRE}/produits/b.jpg` }] })).rejects.toThrow("rechargez");
    await expect(enregistrerPhotos(s, AUTRE, { produitId: PRODUIT, photos: [] })).rejects.toThrow("introuvable");
  });

  it("module inactif : actions refusées ; rubrique visible seulement avec le module ; comptes d'examen bloqués", async () => {
    const base = new BaseMemoire();
    base.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["restaurant"] });
    expect((await traiterActionCommerce("commerce.exporter", {}, G, G, base.client())).status).toBe(403);
    expect(rubriquesVisibles(["commerce"], null).some((r) => r.id === "commerce")).toBe(true);
    expect(rubriquesVisibles(["restaurant"], null).some((r) => r.id === "commerce")).toBe(false);
    expect(actionAutorisee("linkedin", "commerce.produit.enregistrer")).toBe(false);
  });
});

describe("migrations 083 et 084", () => {
  const sql = readFileSync("supabase/migration_083_commerce_catalogue.sql", "utf8");
  it("fonctions et tables fermées à l'écriture du client, aucune donnée existante modifiée", () => {
    for (const f of [...sql.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1])) expect(sql).toContain(`'${f}(`);
    expect(sql).toMatch(/revoke all on public\.%I from anon, authenticated/);
    expect(sql).not.toMatch(/^\s*(update|delete from) public\.restaurant/m);
    const formules = readFileSync("supabase/migration_084_formules_par_metier.sql", "utf8");
    expect(formules).toContain("revoke all on public.formules_supplementaires from anon, authenticated");
    for (const f of ["commandes_facturables", "figer_commandes_facturees"]) expect(formules).toMatch(new RegExp(`revoke execute on function public\\.${f}\\([^)]*\\) from public, anon, authenticated`));
  });
});

describe("caractéristiques prédéfinies", () => {
  it("nom prédéfini reconnu (accents et casse compris), nom libre non", () => {
    for (const n of AXES_PROPOSES) expect(estAxePropose(n)).toBe(true);
    expect(estAxePropose("taille")).toBe(true);
    expect(estAxePropose("Longueur")).toBe(false);
  });
  it("l'exemple suit la caractéristique", () => {
    expect(AXES_PROPOSES.map((nom) => exempleValeurs({ nom }))).toEqual(["S, M, L", "Rouge, Noir, Blanc", "38, 39, 40", "128 Go, 256 Go", "Classique, Sport"]);
    expect(exempleValeurs({ nom: "Longueur" })).toBe("Valeur 1, Valeur 2");
    expect(exempleValeurs({ nom: "", libre: true })).toBe("Valeur 1, Valeur 2");
  });
});
