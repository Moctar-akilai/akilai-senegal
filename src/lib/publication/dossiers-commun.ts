// ============================================================================
// Dossiers de la médiathèque (migration 070) : logique sans dépendance
// serveur (arbre, chemin, validation), partagée par la médiathèque, le
// sélecteur de médias de l'éditeur et le serveur.
// ============================================================================

export type DossierMedia = { id: string; nom: string; parentId: string | null };

export const LIMITES_DOSSIERS = { nombre: 200, profondeur: 5, nom: 80, deplacement: 200 } as const;

export function validerNomDossier(v: unknown): { ok: true; nom: string } | { ok: false; erreur: string } {
  if (typeof v !== "string") return { ok: false, erreur: "Donnez un nom au dossier." };
  const nom = v.replace(/\s+/g, " ").trim();
  if (!nom) return { ok: false, erreur: "Donnez un nom au dossier." };
  if ([...nom].length > LIMITES_DOSSIERS.nom) return { ok: false, erreur: `Le nom ne doit pas dépasser ${LIMITES_DOSSIERS.nom} caractères.` };
  if (/[/\\]/.test(nom)) return { ok: false, erreur: "Le nom ne peut pas contenir « / »." };
  return { ok: true, nom };
}

// Chemin d'un dossier depuis la racine (fil d'Ariane), sans boucle.
export function cheminDossier(dossiers: readonly DossierMedia[], id: string | null): DossierMedia[] {
  const parId = new Map(dossiers.map((d) => [d.id, d]));
  const chemin: DossierMedia[] = [];
  const vus = new Set<string>();
  let courant = id ? parId.get(id) : undefined;
  while (courant && !vus.has(courant.id)) {
    vus.add(courant.id);
    chemin.unshift(courant);
    courant = courant.parentId ? parId.get(courant.parentId) : undefined;
  }
  return chemin;
}

export function sousDossiers(dossiers: readonly DossierMedia[], parentId: string | null) {
  return dossiers.filter((d) => d.parentId === parentId).sort((a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
}

// Arbre aplati (ordre alphabétique, profondeur) pour une liste de choix.
export function arbreAplati(dossiers: readonly DossierMedia[]): { dossier: DossierMedia; profondeur: number }[] {
  const sortie: { dossier: DossierMedia; profondeur: number }[] = [];
  const parcourir = (parent: string | null, p: number) => {
    for (const d of sousDossiers(dossiers, parent)) {
      sortie.push({ dossier: d, profondeur: p });
      if (p < LIMITES_DOSSIERS.profondeur) parcourir(d.id, p + 1);
    }
  };
  parcourir(null, 0);
  return sortie;
}

export function libelleChemin(dossiers: readonly DossierMedia[], id: string | null) {
  const c = cheminDossier(dossiers, id);
  return c.length ? c.map((d) => d.nom).join(" / ") : "Médiathèque";
}
