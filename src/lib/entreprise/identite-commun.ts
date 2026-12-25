// ============================================================================
// Identité de l'entreprise (migration 070) : nom et logo affichés en haut de
// la barre latérale et dans l'en-tête sur téléphone. Sans dépendance serveur.
// ============================================================================

export const LOGO = {
  // Fichier choisi dans le navigateur.
  typesAcceptes: ["image/png", "image/jpeg", "image/svg+xml"],
  octetsMax: 2 * 1024 * 1024,
  // Carré envoyé au serveur (PNG), puis normalisé en 256 × 256.
  coteEnvoye: 512,
  coteStocke: 256,
  octetsEnvoyesMax: 3 * 1024 * 1024,
} as const;

export const NOM_ENTREPRISE_MAX = 120;

export function controleLogo(f: { type: string; taille: number }): string | null {
  if (!(LOGO.typesAcceptes as readonly string[]).includes(f.type)) return "Le logo doit être au format PNG, JPEG ou SVG.";
  if (f.taille > LOGO.octetsMax) return "Le logo ne doit pas dépasser 2 Mo.";
  if (f.taille === 0) return "Ce fichier est vide.";
  return null;
}

export function validerNomEntreprise(v: unknown): { ok: true; nom: string | null } | { ok: false; erreur: string } {
  if (v === null || v === undefined) return { ok: true, nom: null };
  if (typeof v !== "string") return { ok: false, erreur: "Nom invalide." };
  const nom = v.replace(/\s+/g, " ").trim();
  if (!nom) return { ok: true, nom: null };
  if ([...nom].length > NOM_ENTREPRISE_MAX) return { ok: false, erreur: `Le nom ne doit pas dépasser ${NOM_ENTREPRISE_MAX} caractères.` };
  return { ok: true, nom };
}

// Deux initiales (premier et dernier mot), une seule pour un mot.
export function initialesEntreprise(nom: string | null | undefined) {
  const mots = (nom ?? "")
    .trim()
    .split(/[\s\-_.]+/)
    .filter((m) => /\p{L}|\p{N}/u.test(m));
  if (mots.length === 0) return "?";
  const lettre = (m: string) => (m.match(/[\p{L}\p{N}]/u)?.[0] ?? "").toUpperCase();
  return mots.length === 1 ? lettre(mots[0]) : lettre(mots[0]) + lettre(mots[mots.length - 1]);
}

export type IdentiteEntreprise = { nom: string; logoUrl: string | null; initiales: string };
