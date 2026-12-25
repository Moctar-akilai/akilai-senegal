// ============================================================================
// Accueil adapté aux métiers : blocs affichés selon les métiers ouverts du
// compte (secteur + métiers supplémentaires) et les modules actifs. Un compte
// à plusieurs métiers voit les blocs de chacun, sans doublon. Sans dépendance
// serveur.
// ============================================================================

export type FamilleAccueil = "restaurant" | "commerce" | "immobilier" | "hotellerie" | "general";

export type BlocAccueil =
  // Communs
  | "demarrage"
  | "non_lus"
  | "credits"
  | "publications"
  // Restaurant (module « restaurant » actif)
  | "commandes_a_accepter"
  | "commandes_du_jour"
  | "chiffre_du_jour"
  | "reclamations"
  | "raccourcis_restaurant"
  // Général (et métiers dont les blocs ne sont pas encore construits)
  | "demandes"
  | "rdv_du_jour"
  | "attente_humain";

// Famille d'accueil d'un métier (codes de SECTEURS).
export function familleDuMetier(code: string): FamilleAccueil {
  if (code === "restauration") return "restaurant";
  if (code === "commerce" || code === "ecommerce") return "commerce";
  if (code === "immobilier") return "immobilier";
  if (code === "hotellerie_tourisme") return "hotellerie";
  return "general";
}

// Familles dont les blocs propres existent ; les autres reçoivent ceux du
// général en attendant (commerce, immobilier, hôtellerie : proposés, pas
// encore construits).
export const FAMILLES_CONSTRUITES: FamilleAccueil[] = ["restaurant", "general"];

const BLOCS: Record<"restaurant" | "general", BlocAccueil[]> = {
  restaurant: ["commandes_a_accepter", "commandes_du_jour", "chiffre_du_jour", "reclamations", "raccourcis_restaurant"],
  general: ["demandes", "rdv_du_jour", "attente_humain"],
};

export function famillesAccueil(metiers: readonly string[], modules: readonly string[]): ("restaurant" | "general")[] {
  const familles: ("restaurant" | "general")[] = [];
  for (const m of metiers.length ? metiers : ["autre"]) {
    let f = familleDuMetier(m);
    // Restaurant sans le module : rien à afficher côté commandes.
    if (f === "restaurant" && !modules.includes("restaurant")) f = "general";
    const construite = f === "restaurant" ? "restaurant" : "general";
    if (!familles.includes(construite)) familles.push(construite);
  }
  return familles;
}

export function blocsAccueil(metiers: readonly string[], modules: readonly string[]): BlocAccueil[] {
  const blocs: BlocAccueil[] = ["demarrage"];
  for (const f of famillesAccueil(metiers, modules)) for (const b of BLOCS[f]) if (!blocs.includes(b)) blocs.push(b);
  blocs.push("non_lus");
  if (modules.includes("publication")) blocs.push("publications");
  blocs.push("credits");
  return blocs;
}
