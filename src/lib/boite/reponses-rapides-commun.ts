// ============================================================================
// Réponses rapides de la boîte de réception (migration 040) : validation et
// recherche, sans dépendance serveur (interface ET route d'écriture).
// ============================================================================

export const MAX_REPONSES_RAPIDES = 100;
export const MAX_CONTENU_REPONSE = 2000;
export const MOTIF_RACCOURCI = /^[a-z0-9][a-z0-9-]{0,29}$/;

export type ReponseRapide = { id: string; raccourci: string; contenu: string };

// « Horaires d'été » → « horaires-d-ete ».
export function normaliserRaccourci(v: string) {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

export function validerReponseRapide(entree: unknown): { ok: true; raccourci: string; contenu: string } | { ok: false; erreur: string } {
  const e = (entree ?? {}) as Record<string, unknown>;
  const raccourci = normaliserRaccourci(typeof e.raccourci === "string" ? e.raccourci : "");
  const contenu = typeof e.contenu === "string" ? e.contenu.trim() : "";
  if (!MOTIF_RACCOURCI.test(raccourci)) return { ok: false, erreur: "Raccourci : lettres, chiffres et tirets (30 caractères au plus)." };
  if (!contenu) return { ok: false, erreur: "Le texte de la réponse est vide." };
  if (contenu.length > MAX_CONTENU_REPONSE) return { ok: false, erreur: `Texte trop long (${MAX_CONTENU_REPONSE} caractères au plus).` };
  return { ok: true, raccourci, contenu };
}

// Commande « / » en cours de frappe juste avant le curseur : renvoie le terme
// tapé après « / » (début de champ ou après un espace), sinon null.
export function commandeEnCours(texte: string, curseur: number): { debut: number; terme: string } | null {
  const avant = texte.slice(0, curseur);
  const m = /(^|\s)\/([a-z0-9-]{0,30})$/i.exec(avant);
  if (!m) return null;
  return { debut: curseur - m[2].length - 1, terme: m[2].toLowerCase() };
}

// Réponses qui correspondent au terme : raccourci d'abord, puis texte.
export function filtrerReponses(reponses: ReponseRapide[], terme: string): ReponseRapide[] {
  const t = normaliserRaccourci(terme);
  if (!t) return reponses;
  const debut = reponses.filter((r) => r.raccourci.startsWith(t));
  const ailleurs = reponses.filter((r) => !r.raccourci.startsWith(t) && (r.raccourci.includes(t) || normaliserRaccourci(r.contenu).includes(t)));
  return [...debut, ...ailleurs];
}

// Remplace « /terme » par le texte de la réponse ; renvoie le nouveau texte et
// la position du curseur.
export function insererReponse(texte: string, commande: { debut: number; terme: string } | null, curseur: number, contenu: string) {
  if (commande) {
    const fin = commande.debut + 1 + commande.terme.length;
    const nouveau = texte.slice(0, commande.debut) + contenu + texte.slice(fin);
    return { texte: nouveau, curseur: commande.debut + contenu.length };
  }
  const separateur = texte && !/\s$/.test(texte.slice(0, curseur)) ? " " : "";
  const nouveau = texte.slice(0, curseur) + separateur + contenu + texte.slice(curseur);
  return { texte: nouveau, curseur: curseur + separateur.length + contenu.length };
}
