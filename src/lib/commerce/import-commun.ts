import type { Devise } from "@/lib/commandes/prix-commun";
import {
  cleVariante,
  LIMITES_CATALOGUE,
  lirePrixCatalogue,
  lireQuantite,
  memeTexte,
  normaliser,
  validerProduit,
  type Axe,
  type Produit,
  type ProduitSaisi,
  type Rayon,
} from "./catalogue-commun";

// ============================================================================
// Import du catalogue (CSV ou Excel). Le fichier est lu dans le navigateur
// (lecture-fichier.ts), qui n'envoie que des cellules de texte ; cette
// analyse est refaite au serveur au moment d'enregistrer.
//
// Une ligne = une variante. Les lignes qui portent le même nom forment un
// produit. Un produit ou une référence déjà au catalogue est mis à jour : une
// cellule vide ne change rien, et rien n'est jamais supprimé par un import.
// ============================================================================

export const LIMITES_IMPORT = { lignes: 3000, colonnes: 40, cellule: 2000, octets: 5 * 1024 * 1024 } as const;

export const CHAMPS_IMPORT = [
  { code: "nom", libelle: "Produit", mots: ["produit", "nom", "article", "designation", "titre", "title", "name", "product"] },
  { code: "rayon", libelle: "Rayon", mots: ["rayon", "categorie", "category", "collection", "famille", "type"] },
  { code: "prix", libelle: "Prix de vente", mots: ["prix", "prix de vente", "prix ttc", "tarif", "price", "montant", "pu"] },
  { code: "prix_barre", libelle: "Prix barré", mots: ["prix barre", "ancien prix", "prix avant", "prix initial", "compare at price", "prix normal"] },
  { code: "stock", libelle: "Stock", mots: ["stock", "quantite", "qte", "quantity", "qty", "inventory", "en stock"] },
  { code: "sku", libelle: "Référence", mots: ["reference", "ref", "sku", "code article", "code produit"] },
  { code: "code_barres", libelle: "Code-barres", mots: ["code barres", "code barre", "barcode", "ean", "gtin", "upc"] },
  { code: "description", libelle: "Description", mots: ["description", "details", "descriptif"] },
  { code: "marque", libelle: "Marque", mots: ["marque", "brand", "vendor"] },
  { code: "matiere", libelle: "Matière", mots: ["matiere", "matieres", "composition", "tissu", "material"] },
  { code: "statut", libelle: "Statut (en vente ou masqué)", mots: ["statut", "status", "visible"] },
] as const;
export type ChampImport = (typeof CHAMPS_IMPORT)[number]["code"];
// « axe » : caractéristique (Taille, Couleur…), nommée d'après l'en-tête.
export type RoleColonne = ChampImport | "axe" | "";
const MOTS_AXE = ["taille", "tailles", "size", "couleur", "couleurs", "color", "colour", "coloris", "pointure", "pointures", "capacite", "contenance", "modele", "parfum", "format"];
// En-têtes anglais ou au pluriel → nom affiché aux clients.
const NOM_AXE: Record<string, string> = { size: "Taille", tailles: "Taille", color: "Couleur", colour: "Couleur", couleurs: "Couleur", coloris: "Couleur", pointures: "Pointure" };

const ROLES = new Set<string>(["", "axe", ...CHAMPS_IMPORT.map((c) => c.code)]);

export function correspondanceAuto(entete: string[]): RoleColonne[] {
  const roles: RoleColonne[] = entete.map(() => "");
  const pris = new Set<string>();
  const attribuer = (test: (cle: string, mot: string) => boolean) =>
    entete.forEach((h, i) => {
      if (roles[i]) return;
      const c = normaliser(h);
      if (!c) return;
      if (MOTS_AXE.some((m) => test(c, m))) {
        if (roles.filter((r) => r === "axe").length < LIMITES_CATALOGUE.axes) roles[i] = "axe";
        return;
      }
      const champ = CHAMPS_IMPORT.find((x) => !pris.has(x.code) && x.mots.some((m) => test(c, m)));
      if (champ) {
        roles[i] = champ.code;
        pris.add(champ.code);
      }
    });
  attribuer((c, m) => c === m);
  // Mots contenus dans l'en-tête (« Nom du produit », « Prix (F CFA) »), les expressions longues d'abord.
  entete.forEach((h, i) => {
    if (roles[i]) return;
    const c = ` ${normaliser(h)} `;
    const candidats = CHAMPS_IMPORT.filter((x) => !pris.has(x.code)).flatMap((x) => x.mots.filter((m) => c.includes(` ${m} `)).map((m) => ({ code: x.code, taille: m.length })));
    const meilleur = candidats.sort((a, b) => b.taille - a.taille)[0];
    if (meilleur) {
      roles[i] = meilleur.code;
      pris.add(meilleur.code);
    }
  });
  return roles;
}

export function lireCorrespondance(v: unknown, colonnes: number): RoleColonne[] | null {
  if (!Array.isArray(v) || v.length !== colonnes || v.some((r) => typeof r !== "string" || !ROLES.has(r))) return null;
  const roles = v as RoleColonne[];
  const uniques = roles.filter((r) => r && r !== "axe");
  return new Set(uniques).size === uniques.length && roles.filter((r) => r === "axe").length <= LIMITES_CATALOGUE.axes ? roles : null;
}

// Cellules reçues du navigateur : revérifiées avant toute analyse.
export function lireTableau(v: unknown): { entete: string[]; lignes: string[][] } | { erreur: string } {
  if (!Array.isArray(v) || v.length < 2) return { erreur: "Le fichier doit contenir une ligne de titres puis au moins un produit." };
  if (v.length - 1 > LIMITES_IMPORT.lignes) return { erreur: `${LIMITES_IMPORT.lignes.toLocaleString("fr-FR")} lignes au plus par import : découpez le fichier.` };
  if (!v.every((l) => Array.isArray(l) && l.length <= LIMITES_IMPORT.colonnes && l.every((c) => typeof c === "string"))) return { erreur: `Fichier illisible, ou plus de ${LIMITES_IMPORT.colonnes} colonnes.` };
  const lignes = (v as string[][]).map((l) => l.map((c) => c.slice(0, LIMITES_IMPORT.cellule).trim().replace(/^'(?=[=+\-@])/, "")));
  const largeur = Math.max(...lignes.map((l) => l.length));
  const pleines = lignes.map((l) => [...l, ...Array<string>(largeur - l.length).fill("")]);
  return { entete: pleines[0], lignes: pleines.slice(1) };
}

export type ProduitImporte = {
  saisie: ProduitSaisi;
  // Nom d'un rayon à créer ou à retrouver (null : inchangé).
  rayon: string | null;
  nouveau: boolean;
  // Variantes citées dans le fichier (les autres ne changent pas).
  variantes: number;
  lignes: number[];
};
export type AnalyseImport = {
  produits: ProduitImporte[];
  erreurs: { ligne: number; message: string }[];
  rayonsCrees: string[];
  sansStock: number;
};

const MASQUE = /^(masque|masquee|cache|non|no|draft|archived|brouillon|false|0)$/;
const DATE_EXCEL = /^\d{2}\/\d{2}\/\d{4}$/;

type Ligne = { numero: number; valeurs: Partial<Record<ChampImport, string>>; axes: Map<string, string> };

export function analyserImport(entree: { entete: string[]; lignes: string[][]; roles: RoleColonne[]; devise: Devise; rayons: Rayon[]; existants: Produit[] }): AnalyseImport {
  const { roles, devise } = entree;
  const erreurs: AnalyseImport["erreurs"] = [];
  const parNom = new Map(entree.existants.map((p) => [normaliser(p.nom), p]));
  const parSku = new Map(entree.existants.flatMap((p) => p.variantes.filter((v) => v.sku).map((v) => [v.sku as string, { p, v }] as const)));
  const nomsAxes = entree.entete.map((h) => NOM_AXE[normaliser(h)] ?? (h.replace(/\s+/g, " ").trim().slice(0, 30) || "Caractéristique"));

  // 1. Lignes lues et regroupées par produit.
  const groupes = new Map<string, { existant: Produit | null; lignes: Ligne[] }>();
  entree.lignes.forEach((cellules, i) => {
    const numero = i + 2;
    if (!cellules.some((c) => c)) return;
    const l: Ligne = { numero, valeurs: {}, axes: new Map() };
    roles.forEach((r, k) => {
      if (!r || !cellules[k]) return;
      if (r === "axe") l.axes.set(nomsAxes[k], cellules[k]);
      else l.valeurs[r] = cellules[k];
    });
    const sku = l.valeurs.sku?.slice(0, 60);
    const connu = sku ? parSku.get(sku) : undefined;
    // Sans nom : la référence suffit pour un produit déjà au catalogue (mise à jour du stock ou des prix).
    if (!l.valeurs.nom && !connu) return void erreurs.push({ ligne: numero, message: sku ? `Référence « ${sku} » inconnue et nom du produit manquant.` : "Nom du produit manquant." });
    if (connu && l.valeurs.nom && normaliser(l.valeurs.nom) !== normaliser(connu.p.nom)) return void erreurs.push({ ligne: numero, message: `La référence « ${sku} » appartient déjà à « ${connu.p.nom} ».` });
    const existant = connu?.p ?? parNom.get(normaliser(l.valeurs.nom!)) ?? null;
    const cle = existant ? existant.id : normaliser(l.valeurs.nom!) || l.valeurs.nom!;
    if (connu && !l.axes.size) connu.p.axes.forEach((a, k) => l.axes.set(a.nom, connu.v.valeurs[k]));
    const g = groupes.get(cle) ?? { existant, lignes: [] };
    g.lignes.push(l);
    groupes.set(cle, g);
  });

  // 2. Un produit par groupe ; une erreur écarte le produit entier (jamais à moitié importé).
  const produits: ProduitImporte[] = [];
  const skusVus = new Map<string, string>();
  let sansStock = 0;
  for (const { existant, lignes } of groupes.values()) {
    const r = construire(existant, lignes, devise, entree.rayons);
    if ("ligne" in r) {
      erreurs.push(r);
      continue;
    }
    const ident = existant?.id ?? r.saisie.nom;
    const double = r.saisie.variantes.find((v) => v.sku && ((skusVus.has(v.sku) && skusVus.get(v.sku) !== ident) || (parSku.has(v.sku) && parSku.get(v.sku)!.p.id !== existant?.id)));
    if (double) {
      erreurs.push({ ligne: lignes[0].numero, message: `« ${r.saisie.nom} » : la référence « ${double.sku} » appartient déjà à un autre produit.` });
      continue;
    }
    for (const v of r.saisie.variantes) if (v.sku) skusVus.set(v.sku, ident);
    if (!existant && !r.saisie.suivi_stock) sansStock++;
    produits.push(r);
  }
  const rayonsCrees = [...new Map(produits.filter((p) => p.rayon && !entree.rayons.some((r) => memeTexte(r.nom, p.rayon!))).map((p) => [normaliser(p.rayon!), p.rayon!])).values()];
  return { produits, erreurs: erreurs.sort((a, b) => a.ligne - b.ligne), rayonsCrees, sansStock };
}

function construire(existant: Produit | null, lignes: Ligne[], devise: Devise, rayons: Rayon[]): ProduitImporte | { ligne: number; message: string } {
  const premiere = lignes[0].numero;
  // Première cellule remplie parmi les lignes du produit.
  const premier = (c: ChampImport) => lignes.find((l) => l.valeurs[c])?.valeurs[c];
  const nom = existant?.nom ?? premier("nom") ?? "";
  const faute = (ligne: number, message: string) => ({ ligne, message: `« ${nom.slice(0, 60)} » : ${message}` });

  // Caractéristiques : celles du produit existant, sinon celles remplies dans le fichier.
  const nomsFichier = [...new Set(lignes.flatMap((l) => [...l.axes.keys()]))];
  const base: Axe[] = existant ? existant.axes.map((a) => ({ ...a, valeurs: [...a.valeurs] })) : nomsFichier.map((n) => ({ nom: n, valeurs: [] }));
  if (existant) {
    const inconnu = nomsFichier.find((n) => !base.some((a) => memeTexte(a.nom, n)));
    if (inconnu) return faute(premiere, `la caractéristique « ${inconnu} » n'existe pas sur ce produit. Ajoutez-la d'abord dans sa fiche.`);
  }

  // Lignes → variantes. « S | M | L » dans une cellule = une variante par valeur.
  type V = { valeurs: string[]; ligne: Ligne };
  const variantes: V[] = [];
  for (const l of lignes) {
    let combis: string[][] = [[]];
    for (const a of base) {
      const cellule = [...l.axes].find(([n]) => memeTexte(n, a.nom))?.[1];
      if (!cellule) return faute(l.numero, `la colonne « ${a.nom} » est vide.`);
      if (DATE_EXCEL.test(cellule)) return faute(l.numero, `« ${a.nom} » contient une date (${cellule}). Excel transforme « 10-12 » en date : mettez la colonne au format Texte.`);
      const valeurs = cellule.split("|").map((x) => x.trim().slice(0, 40)).filter(Boolean);
      for (const v of valeurs) if (!a.valeurs.some((x) => memeTexte(x, v))) a.valeurs.push(v);
      combis = combis.flatMap((c) => valeurs.map((v) => [...c, a.valeurs.find((x) => memeTexte(x, v))!]));
    }
    if (combis.length > 1 && (l.valeurs.stock || l.valeurs.sku || l.valeurs.code_barres)) return faute(l.numero, "une ligne par variante est nécessaire quand le stock, la référence ou le code-barres est indiqué.");
    for (const valeurs of combis) {
      if (variantes.some((x) => cleVariante(x.valeurs) === cleVariante(valeurs))) return faute(l.numero, `la variante « ${valeurs.join(" / ") || "unique"} » est en double dans le fichier.`);
      variantes.push({ valeurs, ligne: l });
    }
  }

  const prixLus: (number | null)[] = [];
  for (const v of variantes) {
    const brut = v.ligne.valeurs.prix;
    const prix = brut ? lirePrixCatalogue(brut, devise) : null;
    if (brut && prix === null) return faute(v.ligne.numero, `prix illisible (« ${brut.slice(0, 30)} »).`);
    if (v.ligne.valeurs.stock && lireQuantite(v.ligne.valeurs.stock) === null) return faute(v.ligne.numero, `stock illisible (« ${v.ligne.valeurs.stock.slice(0, 30)} ») : un nombre entier.`);
    prixLus.push(prix);
  }
  // Prix du produit : le plus fréquent du fichier pour un nouveau produit ; un
  // produit existant garde le sien, sauf si le fichier donne un même prix à
  // toutes ses variantes.
  const connus = prixLus.filter((p): p is number => p !== null);
  let prix = existant?.prix ?? null;
  const toutes = !existant || existant.variantes.every((x) => variantes.some((v) => cleVariante(v.valeurs) === x.cle));
  if (connus.length && (!existant || (toutes && connus.length === variantes.length && new Set(connus).size === 1))) {
    const effectifs = new Map<number, number>();
    for (const p of connus) effectifs.set(p, (effectifs.get(p) ?? 0) + 1);
    prix = [...effectifs].sort((a, b) => b[1] - a[1])[0][0];
  }
  if (prix === null) return faute(premiere, "prix manquant.");

  const barre = premier("prix_barre");
  const statut = premier("statut");
  const aDuStock = variantes.some((v) => v.ligne.valeurs.stock);
  const anciennes = existant?.variantes ?? [];
  const saisies = [
    ...anciennes.map((a) => {
      const k = variantes.findIndex((v) => cleVariante(v.valeurs) === a.cle);
      const l = k >= 0 ? variantes[k].ligne : null;
      return { ...a, sku: l?.valeurs.sku ?? a.sku, code_barres: l?.valeurs.code_barres ?? a.code_barres, prix: k >= 0 && prixLus[k] !== null ? prixLus[k] : a.prix, stock: l?.valeurs.stock ?? null };
    }),
    ...variantes
      .map((v, k) => ({ v, k }))
      .filter(({ v }) => !anciennes.some((a) => a.cle === cleVariante(v.valeurs)))
      .map(({ v, k }) => ({ id: null, valeurs: v.valeurs, sku: v.ligne.valeurs.sku, code_barres: v.ligne.valeurs.code_barres, prix: prixLus[k], stock: v.ligne.valeurs.stock ?? null, actif: true })),
  ];
  const valide = validerProduit(
    {
      id: existant?.id,
      nom,
      description: premier("description") ?? existant?.description,
      marque: premier("marque") ?? existant?.marque,
      matiere: premier("matiere") ?? existant?.matiere,
      guide_tailles: existant?.guide_tailles,
      rayon_id: existant?.rayon_id,
      axes: base,
      prix,
      prix_barre: barre ?? (existant?.prix_barre && existant.prix_barre > prix ? existant.prix_barre : null),
      promotion: existant?.promotion,
      statut: statut ? (MASQUE.test(normaliser(statut)) ? "masque" : "en_vente") : (existant?.statut ?? "en_vente"),
      // Aucun stock dans le fichier : produit importé sans suivi (sinon il serait en rupture).
      suivi_stock: existant ? existant.suivi_stock || aDuStock : aDuStock,
      seuil_stock_bas: existant?.seuil_stock_bas,
      variantes: saisies,
    },
    devise
  );
  if ("erreur" in valide) return faute(premiere, valide.erreur.charAt(0).toLowerCase() + valide.erreur.slice(1));
  const rayon = premier("rayon")?.slice(0, 60) ?? null;
  return { saisie: { ...valide.ok, rayon_id: rayon ? (rayons.find((r) => memeTexte(r.nom, rayon))?.id ?? null) : valide.ok.rayon_id }, rayon, nouveau: !existant, variantes: variantes.length, lignes: lignes.map((l) => l.numero) };
}

// --- CSV -------------------------------------------------------------------------

// Lecture d'un CSV : guillemets, retours à la ligne dans une cellule,
// séparateur « ; », « , » ou tabulation reconnu sur la première ligne.
export function lireCsv(texte: string): string[][] {
  const t = texte.replace(/^\uFEFF/, "");
  const premiere = t.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, "");
  const sep = [";", "\t", ","].map((s) => ({ s, n: premiere.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const lignes: string[][] = [];
  let ligne: string[] = [];
  let cellule = "";
  let dans = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (dans) {
      if (c !== '"') cellule += c;
      else if (t[i + 1] === '"') {
        cellule += '"';
        i++;
      } else dans = false;
    } else if (c === '"' && !cellule.trim()) {
      dans = true;
      cellule = "";
    } else if (c === sep) {
      ligne.push(cellule);
      cellule = "";
    } else if (c === "\n") {
      ligne.push(cellule.replace(/\r$/, ""));
      lignes.push(ligne);
      ligne = [];
      cellule = "";
    } else cellule += c;
  }
  if (cellule || ligne.length) lignes.push([...ligne, cellule]);
  return lignes.filter((l) => l.some((c) => c.trim()));
}

// Cellule neutralisée contre l'injection de formules à l'ouverture dans Excel.
function celluleCsv(v: string | number | null): string {
  if (v === null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (lignes: (string | number | null)[][]) => `\uFEFF${lignes.map((l) => l.map(celluleCsv).join(";")).join("\r\n")}\r\n`;

// Export au format de l'import : le fichier peut être modifié puis réimporté.
export function csvCatalogue(produits: Produit[], rayons: Rayon[], devise: Devise): string {
  const axes: string[] = [];
  for (const p of produits) for (const a of p.axes) if (!axes.some((x) => memeTexte(x, a.nom))) axes.push(a.nom);
  // L'import lit 3 caractéristiques au plus : au-delà, colonnes gardées mais non reconnues d'office.
  const montant = (v: number | null) => (v === null ? null : devise === "XOF" ? String(Math.round(v)) : v.toFixed(2).replace(".", ","));
  const entete = ["Produit", "Rayon", ...axes, "Référence", "Code-barres", "Prix", "Prix barré", "Stock", "Description", "Marque", "Matière", "Statut"];
  const lignes = produits.flatMap((p) =>
    p.variantes.map((v) => [
      p.nom,
      rayons.find((r) => r.id === p.rayon_id)?.nom ?? null,
      ...axes.map((a) => v.valeurs[p.axes.findIndex((x) => memeTexte(x.nom, a))] ?? null),
      v.sku,
      v.code_barres,
      montant(v.prix ?? p.prix),
      montant(p.prix_barre),
      p.suivi_stock ? v.stock : null,
      p.description,
      p.marque,
      p.matiere,
      p.statut === "masque" ? "masqué" : "en vente",
    ])
  );
  return csv([entete, ...lignes]);
}

export function csvModele(devise: Devise): string {
  const p = (xof: string, eur: string) => (devise === "XOF" ? xof : eur);
  return csv([
    ["Produit", "Rayon", "Taille", "Couleur", "Référence", "Prix", "Prix barré", "Stock", "Description", "Marque", "Matière"],
    ["Robe Awa", "Robes", "S", "Rouge", "AWA-S-R", p("15000", "29,90"), p("20000", "39,90"), 4, "Robe longue à manches courtes", "", "100 % coton"],
    ["Robe Awa", "Robes", "M", "Rouge", "AWA-M-R", p("15000", "29,90"), "", 6, "", "", ""],
    ["Robe Awa", "Robes", "M", "Bleu", "AWA-M-B", p("15000", "29,90"), "", 2, "", "", ""],
    ["Sac Néné", "Accessoires", "", "", "NENE", p("12000", "24,90"), "", 10, "Sac à main en cuir", "", "Cuir"],
  ]);
}
