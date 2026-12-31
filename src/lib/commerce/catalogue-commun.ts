import { lirePrix, type Devise } from "@/lib/commandes/prix-commun";
import { estFuseauIana } from "@/lib/fuseaux-iana";

// ============================================================================
// Module Commerce, étape C1 (migration 083) : catalogue, variantes, stock.
// Sans dépendance serveur : mêmes règles à l'écran et au serveur.
//
// Un produit a de 0 à 3 caractéristiques (Taille, Couleur, Pointure…) et une
// variante par combinaison proposée, avec son stock, sa référence et, si
// besoin, son prix. Un produit sans caractéristique a une seule variante.
// ============================================================================

export const LIMITES_CATALOGUE = {
  boutiques: 20,
  rayons: 60,
  produits: 3000,
  axes: 3,
  valeursParAxe: 40,
  variantes: 100,
  photos: 8,
  octetsPhoto: 10 * 1024 * 1024,
  stock: 1_000_000,
} as const;

export const TYPES_PHOTO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type StatutProduit = "en_vente" | "masque";
export type Axe = { nom: string; valeurs: string[] };
export type Promotion = { type: "pourcentage" | "montant"; valeur: number; debut: string | null; fin: string | null };
export type Photo = { chemin: string; valeur: string | null };
export type Rayon = { id: string; nom: string; description: string | null; position: number };
export type Boutique = { id: string; nom: string; adresse_id: string | null; devise: Devise; fuseau_horaire: string; pause_jusqu_au?: string | null };

export type Variante = {
  id: string;
  valeurs: string[];
  cle: string;
  sku: string | null;
  code_barres: string | null;
  prix: number | null;
  stock: number;
  reserve: number;
  actif: boolean;
  position: number;
};

export type Produit = {
  id: string;
  rayon_id: string | null;
  nom: string;
  description: string | null;
  marque: string | null;
  matiere: string | null;
  guide_tailles: string | null;
  axes: Axe[];
  prix: number;
  prix_barre: number | null;
  promotion: Promotion | null;
  photos: Photo[];
  statut: StatutProduit;
  suivi_stock: boolean;
  seuil_stock_bas: number;
  variantes: Variante[];
};

// Variante envoyée à la base : stock null = inchangé (ou 0 à la création).
export type VarianteSaisie = Omit<Variante, "id" | "stock" | "reserve"> & { id: string | null; stock: number | null };
export type ProduitSaisi = Omit<Produit, "id" | "photos" | "variantes"> & { id: string | null; recherche: string; variantes: VarianteSaisie[] };

// --- Textes ------------------------------------------------------------------

export function normaliser(t: string): string {
  return t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Clé d'une combinaison : « Rouge / 42,5 » et « rouge / 42.5 » sont la même.
// Une valeur sans lettre ni chiffre (« ★ ») garde son écriture.
const cleValeur = (v: string) => normaliser(v) || v.trim().toLowerCase();
export const cleVariante = (valeurs: string[]) => valeurs.map(cleValeur).join("|");
export const memeTexte = (a: string, b: string) => cleValeur(a) === cleValeur(b);

export const libelleVariante = (valeurs: string[]) => valeurs.join(" / ");

export function texteRecherche(p: { nom: string; marque: string | null; variantes: { valeurs: string[]; sku: string | null; code_barres: string | null }[] }): string {
  const mots = [p.nom, p.marque ?? "", ...p.variantes.flatMap((v) => [...v.valeurs, v.sku ?? "", v.code_barres ?? ""])].map(normaliser).filter(Boolean);
  return [...new Set(mots)].join(" ").slice(0, 4000);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const estUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

function texte(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\r\n?/g, "\n").replace(/[ \t\u00a0]+/g, " ").trim().slice(0, max);
  return t || null;
}

// --- Prix et promotion ----------------------------------------------------------

// En F CFA, « 5.000 » et « 5,000 » veulent dire 5 000 (pas de centimes).
export function lirePrixCatalogue(v: unknown, devise: Devise): number | null {
  if (typeof v !== "string") return lirePrix(v, devise);
  const t = v.trim();
  return lirePrix(devise === "XOF" ? t.replace(/[.,](?=\d{3}(?!\d))/g, "") : t.replace(/\.(?=\d{3},)/g, ""), devise);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const estDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;

export function validerPromotion(v: unknown, devise: Devise): { ok: Promotion | null } | { erreur: string } {
  if (v === null || v === undefined) return { ok: null };
  if (typeof v !== "object") return { erreur: "Promotion invalide." };
  const p = v as Record<string, unknown>;
  const type = p.type === "montant" ? "montant" : p.type === "pourcentage" ? "pourcentage" : null;
  if (!type) return { erreur: "Choisissez une promotion en pourcentage ou en montant." };
  const valeur = lirePrixCatalogue(p.valeur, type === "pourcentage" ? "EUR" : devise);
  if (!valeur || (type === "pourcentage" && valeur > 90)) return { erreur: type === "pourcentage" ? "Promotion : de 1 à 90 %." : "Indiquez le montant de la remise." };
  const vide = (x: unknown) => x === null || x === undefined || x === "";
  if ((!vide(p.debut) && !estDate(p.debut)) || (!vide(p.fin) && !estDate(p.fin))) return { erreur: "Dates de promotion invalides." };
  const debut = vide(p.debut) ? null : (p.debut as string);
  const fin = vide(p.fin) ? null : (p.fin as string);
  if (debut && fin && fin < debut) return { erreur: "La fin de la promotion est avant son début." };
  return { ok: { type, valeur, debut, fin } };
}

// `jour` : date du jour dans le fuseau de la boutique (AAAA-MM-JJ).
export type EtatPromotion = "aucune" | "active" | "a_venir" | "terminee";
export function etatPromotion(p: Promotion | null, jour: string): EtatPromotion {
  if (!p) return "aucune";
  if (p.debut && jour < p.debut) return "a_venir";
  if (p.fin && jour > p.fin) return "terminee";
  return "active";
}

// Prix à payer maintenant et prix barré à afficher (null : aucun).
export function prixVariante(p: Pick<Produit, "prix" | "prix_barre" | "promotion">, v: { prix: number | null } | null, jour: string, devise: Devise): { prix: number; barre: number | null } {
  const base = v?.prix ?? p.prix;
  if (etatPromotion(p.promotion, jour) !== "active" || !p.promotion) return { prix: base, barre: p.prix_barre !== null && p.prix_barre > base ? p.prix_barre : null };
  const brut = p.promotion.type === "pourcentage" ? base * (1 - p.promotion.valeur / 100) : base - p.promotion.valeur;
  const f = devise === "XOF" ? 1 : 100;
  // Une remise plus grande que le prix ne rend jamais un article gratuit : elle est ignorée.
  const prix = brut > 0 ? Math.max(Math.round((brut + Number.EPSILON) * f) / f, 1 / f) : base;
  return { prix, barre: prix < base ? base : null };
}

export function fourchettePrix(p: Pick<Produit, "prix" | "prix_barre" | "promotion" | "variantes">, jour: string, devise: Devise): { min: number; max: number; barre: number | null } {
  const actives = p.variantes.filter((v) => v.actif);
  const prix = (actives.length ? actives : [null]).map((v) => prixVariante(p, v, jour, devise));
  const min = Math.min(...prix.map((x) => x.prix));
  const max = Math.max(...prix.map((x) => x.prix));
  return { min, max, barre: min === max ? (prix[0].barre ?? null) : null };
}

// --- Stock ---------------------------------------------------------------------

export const disponible = (v: { stock: number; reserve: number }) => Math.max(0, v.stock - v.reserve);

export type EtatStock = "non_suivi" | "disponible" | "bas" | "rupture";
export function etatStockVariante(v: { stock: number; reserve: number }, p: { suivi_stock: boolean; seuil_stock_bas: number }): EtatStock {
  if (!p.suivi_stock) return "non_suivi";
  const d = disponible(v);
  return d === 0 ? "rupture" : d <= p.seuil_stock_bas ? "bas" : "disponible";
}

export function etatStockProduit(p: Pick<Produit, "suivi_stock" | "seuil_stock_bas" | "variantes">): { etat: EtatStock; total: number } {
  const actives = p.variantes.filter((v) => v.actif);
  const total = actives.reduce((t, v) => t + disponible(v), 0);
  if (!p.suivi_stock) return { etat: "non_suivi", total };
  if (total === 0) return { etat: "rupture", total };
  return { etat: actives.some((v) => etatStockVariante(v, p) !== "disponible") ? "bas" : "disponible", total };
}

export const TYPES_AJUSTEMENT = [
  { code: "entree", libelle: "Entrée", aide: "Pièces reçues ou rendues" },
  { code: "sortie", libelle: "Sortie", aide: "Pièces vendues ailleurs, perdues ou abîmées" },
  { code: "inventaire", libelle: "Inventaire", aide: "Nombre de pièces comptées" },
] as const;
export type TypeAjustement = (typeof TYPES_AJUSTEMENT)[number]["code"];

export const LIBELLE_MOUVEMENT: Record<string, string> = {
  initial: "Stock de départ",
  entree: "Entrée",
  sortie: "Sortie",
  inventaire: "Inventaire",
  import: "Import",
  vente: "Vente",
  retour: "Retour",
  suppression: "Suppression",
};

export function lireQuantite(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,9}(?:[.,]0+)?$/.test(v.replace(/[\s\u00a0\u202f]/g, "")) ? Number(v.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= LIMITES_CATALOGUE.stock ? n : null;
}

// --- Variantes -------------------------------------------------------------------

export const AXES_PROPOSES = ["Taille", "Couleur", "Pointure", "Capacité", "Modèle"] as const;

// Nom prédéfini : jamais renommé dans la fiche (« Autre… » pour un nom libre).
export const estAxePropose = (nom: string) => AXES_PROPOSES.some((n) => memeTexte(n, nom));

const EXEMPLES_AXES: Record<(typeof AXES_PROPOSES)[number], string> = {
  Taille: "S, M, L",
  Couleur: "Rouge, Noir, Blanc",
  Pointure: "38, 39, 40",
  "Capacité": "128 Go, 256 Go",
  "Modèle": "Classique, Sport",
};
export function exempleValeurs(axe: { nom: string; libre?: boolean }): string {
  const nom = axe.libre ? undefined : AXES_PROPOSES.find((n) => memeTexte(n, axe.nom));
  return nom ? EXEMPLES_AXES[nom] : "Valeur 1, Valeur 2";
}

// Tailles en lettres, de la plus petite à la plus grande.
const RANG_TAILLE = new Map([["xxxs", "3xs"], ["xxs", "2xs"], ["xs"], ["s"], ["m"], ["l"], ["xl"], ["xxl", "2xl"], ["xxxl", "3xl"], ["xxxxl", "4xl"], ["5xl"], ["6xl"]].flatMap((noms, i) => noms.map((n) => [n, i] as const)));

// Ordre d'affichage des valeurs : S, M, L, XL quand toutes sont des tailles en
// lettres, sinon l'ordre saisi. Jamais l'ordre alphabétique.
export function ordonnerValeurs(valeurs: string[]): string[] {
  const rang = (v: string) => RANG_TAILLE.get(normaliser(v).replace(/ /g, ""));
  return valeurs.every((v) => rang(v) !== undefined) ? [...valeurs].sort((a, b) => rang(a)! - rang(b)!) : valeurs;
}

// Toutes les combinaisons des caractéristiques, dans l'ordre (la dernière
// varie le plus vite). Une variante existante garde ses réglages.
export function combinaisons(axes: Axe[]): string[][] {
  return axes.reduce<string[][]>((acc, a) => acc.flatMap((c) => a.valeurs.map((v) => [...c, v])), [[]]);
}

export function validerAxes(v: unknown): { ok: Axe[] } | { erreur: string } {
  if (!Array.isArray(v)) return { ok: [] };
  if (v.length > LIMITES_CATALOGUE.axes) return { erreur: `${LIMITES_CATALOGUE.axes} caractéristiques au plus.` };
  const axes: Axe[] = [];
  for (const brut of v) {
    const a = (brut ?? {}) as Record<string, unknown>;
    const nom = texte(a.nom, 30);
    if (!nom) return { erreur: "Donnez un nom à chaque caractéristique (Taille, Couleur…)." };
    if (axes.some((x) => memeTexte(x.nom, nom))) return { erreur: `La caractéristique « ${nom} » est en double.` };
    const valeurs: string[] = [];
    for (const x of Array.isArray(a.valeurs) ? a.valeurs : []) {
      const val = texte(x, 40);
      if (val && !valeurs.some((y) => memeTexte(y, val))) valeurs.push(val);
    }
    if (!valeurs.length) return { erreur: `Ajoutez au moins une valeur à « ${nom} ».` };
    if (valeurs.length > LIMITES_CATALOGUE.valeursParAxe) return { erreur: `${LIMITES_CATALOGUE.valeursParAxe} valeurs au plus pour « ${nom} ».` };
    axes.push({ nom, valeurs });
  }
  return { ok: axes };
}

// --- Produit ----------------------------------------------------------------------

// `champ` : champ à montrer en rouge dans la fiche.
export type ErreurProduit = { erreur: string; champ?: "nom" | "prix" | "prix_barre" | "axes" | "variantes" | "promotion" };

export function validerProduit(v: unknown, devise: Devise): { ok: ProduitSaisi } | ErreurProduit {
  if (!v || typeof v !== "object") return { erreur: "Produit invalide." };
  const p = v as Record<string, unknown>;
  const nom = texte(p.nom, 120);
  if (!nom) return { erreur: "Donnez un nom au produit.", champ: "nom" };
  const prix = lirePrixCatalogue(p.prix, devise);
  if (prix === null) return { erreur: "Indiquez un prix lisible, par exemple 15 000.", champ: "prix" };
  const sansBarre = p.prix_barre === null || p.prix_barre === undefined || p.prix_barre === "";
  const prix_barre = sansBarre ? null : lirePrixCatalogue(p.prix_barre, devise);
  if (!sansBarre && !prix_barre) return { erreur: "Prix barré illisible.", champ: "prix_barre" };
  if (prix_barre !== null && prix_barre <= prix) return { erreur: "Le prix barré doit être plus grand que le prix de vente.", champ: "prix_barre" };
  const promotion = validerPromotion(p.promotion, devise);
  if ("erreur" in promotion) return { erreur: promotion.erreur, champ: "promotion" };
  const axes = validerAxes(p.axes);
  if ("erreur" in axes) return { erreur: axes.erreur, champ: "axes" };
  const seuil = p.seuil_stock_bas === undefined || p.seuil_stock_bas === "" ? 3 : lireQuantite(p.seuil_stock_bas);
  if (seuil === null || seuil > 10_000) return { erreur: "Seuil de stock bas : un nombre entier.", champ: "variantes" };

  const brutes = Array.isArray(p.variantes) ? p.variantes : [];
  if (!brutes.length) return { erreur: "Le produit doit avoir au moins une variante.", champ: "variantes" };
  if (brutes.length > LIMITES_CATALOGUE.variantes) return { erreur: `${LIMITES_CATALOGUE.variantes} variantes au plus par produit.`, champ: "variantes" };
  const variantes: VarianteSaisie[] = [];
  const cles = new Set<string>();
  const skus = new Set<string>();
  for (const [position, brut] of brutes.entries()) {
    const x = (brut ?? {}) as Record<string, unknown>;
    const lues = Array.isArray(x.valeurs) ? x.valeurs : [];
    if (lues.length !== axes.ok.length) return { erreur: "Une variante ne correspond pas aux caractéristiques du produit.", champ: "variantes" };
    // Écriture de la caractéristique retenue (« rouge » → « Rouge »).
    const valeurs = axes.ok.map((a, i) => a.valeurs.find((y) => typeof lues[i] === "string" && memeTexte(y, lues[i])));
    if (valeurs.some((y) => y === undefined)) return { erreur: "Une variante a une valeur absente des caractéristiques.", champ: "variantes" };
    const vals = valeurs as string[];
    const libelle = libelleVariante(vals) || nom;
    const cle = cleVariante(vals);
    if (cles.has(cle)) return { erreur: `La variante « ${libelle} » est en double.`, champ: "variantes" };
    cles.add(cle);
    const sku = texte(x.sku, 60);
    if (sku && skus.has(sku)) return { erreur: `La référence « ${sku} » est utilisée deux fois.`, champ: "variantes" };
    if (sku) skus.add(sku);
    const sansPrix = x.prix === null || x.prix === undefined || x.prix === "";
    const prixV = sansPrix ? null : lirePrixCatalogue(x.prix, devise);
    if (!sansPrix && prixV === null) return { erreur: `Prix illisible pour « ${libelle} ».`, champ: "variantes" };
    const sansStock = x.stock === null || x.stock === undefined || x.stock === "";
    const stock = sansStock ? null : lireQuantite(x.stock);
    if (!sansStock && stock === null) return { erreur: `Stock de « ${libelle} » : un nombre entier, à partir de 0.`, champ: "variantes" };
    variantes.push({ id: estUuid(x.id) ? x.id : null, valeurs: vals, cle, sku, code_barres: texte(x.code_barres, 60), prix: prixV === prix ? null : prixV, stock, actif: x.actif !== false, position });
  }
  const marque = texte(p.marque, 60);
  return {
    ok: {
      id: estUuid(p.id) ? p.id : null,
      rayon_id: estUuid(p.rayon_id) ? p.rayon_id : null,
      nom,
      description: texte(p.description, 1500),
      marque,
      matiere: texte(p.matiere, 200),
      guide_tailles: texte(p.guide_tailles, 1500),
      axes: axes.ok,
      prix,
      prix_barre,
      promotion: promotion.ok,
      statut: p.statut === "masque" ? "masque" : "en_vente",
      suivi_stock: p.suivi_stock !== false,
      seuil_stock_bas: seuil,
      recherche: texteRecherche({ nom, marque, variantes }),
      variantes,
    },
  };
}

export function validerBoutique(v: Record<string, unknown>): { ok: { nom: string; adresse_id: string | null; devise: Devise; fuseau_horaire: string } } | { erreur: string } {
  const nom = texte(v.nom, 80);
  if (!nom) return { erreur: "Donnez un nom à la boutique." };
  if (v.devise !== "XOF" && v.devise !== "EUR") return { erreur: "Devise : F CFA ou euro." };
  if (!estFuseauIana(v.fuseau_horaire)) return { erreur: "Fuseau horaire inconnu : choisissez-le dans la liste." };
  return { ok: { nom, adresse_id: estUuid(v.adresse_id) ? v.adresse_id : null, devise: v.devise, fuseau_horaire: v.fuseau_horaire as string } };
}

// --- Filtres de la liste ------------------------------------------------------------

export const FILTRES_CATALOGUE = [
  { code: "tous", libelle: "Tous les produits" },
  { code: "en_vente", libelle: "En vente" },
  { code: "masque", libelle: "Masqués" },
  { code: "stock_bas", libelle: "Stock bas" },
  { code: "rupture", libelle: "En rupture" },
] as const;
export type FiltreCatalogue = (typeof FILTRES_CATALOGUE)[number]["code"];
export const lireFiltre = (v: unknown): FiltreCatalogue => FILTRES_CATALOGUE.find((f) => f.code === v)?.code ?? "tous";
export const PAR_PAGE = 50;

// --- Fiche produit : variantes recalculées quand les caractéristiques changent ---------

// `id` : identité de la caractéristique dans la fiche ; `libre` : créée avec
// « Autre… », la seule dont le nom se modifie.
export type AxeSaisi = { id: string; nom: string; valeurs: string[]; libre?: boolean };
export type LigneVariante = { id: string | null; valeurs: string[]; sku: string; code_barres: string; prix: string; stock: string; stockInitial: string | null; reserve: number; actif: boolean };

export const nouvelleLigne = (valeurs: string[]): LigneVariante => ({ id: null, valeurs, sku: "", code_barres: "", prix: "", stock: "", stockInitial: null, reserve: 0, actif: true });

// Combinaisons sans variante (produit importé avec une partie des combinaisons).
export function combinaisonsManquantes(axes: Pick<AxeSaisi, "nom" | "valeurs">[], lignes: { valeurs: string[] }[]): string[][] {
  const vues = new Set(lignes.map((l) => cleVariante(l.valeurs)));
  return combinaisons(axes).filter((c) => !vues.has(cleVariante(c)));
}

// Chaque variante garde sa référence, son prix et son stock tant que ses
// valeurs existent encore ; une valeur ou une caractéristique ajoutée crée les
// nouvelles combinaisons ; celles qui n'étaient pas proposées ne reviennent pas.
export function regenererVariantes(avant: AxeSaisi[], apres: AxeSaisi[], lignes: LigneVariante[]): LigneVariante[] {
  const actifs = apres.filter((a) => a.valeurs.length);
  const anciens = avant.filter((a) => a.valeurs.length);
  const rang = (a: AxeSaisi) => anciens.findIndex((x) => x.id === a.id);
  const manquantes = new Set(combinaisonsManquantes(anciens, lignes).map(cleVariante));
  const libres = [...lignes];
  const resultat: LigneVariante[] = [];
  for (const c of combinaisons(actifs)) {
    const i = libres.findIndex((l) => actifs.every((a, k) => rang(a) < 0 || memeTexte(l.valeurs[rang(a)] ?? "", c[k])));
    if (i >= 0) {
      resultat.push({ ...libres.splice(i, 1)[0], valeurs: c });
      continue;
    }
    const nouvelle = actifs.length !== anciens.length || actifs.some((a, k) => rang(a) < 0 || !anciens[rang(a)].valeurs.some((v) => memeTexte(v, c[k])));
    if (nouvelle || !manquantes.has(cleVariante(c))) resultat.push(nouvelleLigne(c));
  }
  return resultat;
}
