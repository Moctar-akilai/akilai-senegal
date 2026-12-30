import { EN } from "./en";

// ============================================================================
// Langue de l'interface (Français par défaut, English en option).
// Préférence par utilisateur dans auth.users.raw_user_meta_data.langue
// (absente = français : rien ne change pour les comptes existants), copiée
// dans le cookie COOKIE_LANGUE pour les pages sans session (connexion).
// Les textes restent écrits en français dans le code : traduire() cherche
// la phrase française dans le dictionnaire anglais (en.ts) et la renvoie
// telle quelle si elle n'y est pas. Module sans dépendance serveur.
// ============================================================================

export type Langue = "fr" | "en";
export const LANGUES: { code: Langue; libelle: string }[] = [
  { code: "fr", libelle: "Français" },
  { code: "en", libelle: "English" },
];
export const COOKIE_LANGUE = "akilai_langue";

export function lireLangue(v: unknown): Langue {
  return v === "en" ? "en" : "fr";
}

// Préférence enregistrée de l'utilisateur, sinon cookie, sinon français.
export function langueDe(user: { user_metadata?: Record<string, unknown> | null } | null | undefined, cookie?: string | null): Langue {
  const pref = user?.user_metadata?.langue;
  if (pref === "fr" || pref === "en") return pref;
  return lireLangue(cookie);
}

export type Variables = Record<string, string | number>;

export function traduire(langue: Langue, texte: string, vars?: Variables): string {
  const base = langue === "en" ? (EN[texte] ?? texte) : texte;
  if (!vars) return base;
  return base.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

// Locale des dates et nombres.
export function localeDe(langue: Langue) {
  return langue === "en" ? "en-GB" : "fr-FR";
}
