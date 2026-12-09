// ============================================================================
// Fuseau horaire de l'entreprise (parametres_compte.fuseau_horaire, migration
// 031) : Africa/Dakar par défaut (UTC+0 toute l'année), Europe/Paris possible
// (heure d'été). Conversions faites avec Intl, sans dépendance, utilisables
// côté serveur comme dans le navigateur.
// ============================================================================

export const FUSEAUX = ["Africa/Dakar", "Europe/Paris"] as const;
export type Fuseau = (typeof FUSEAUX)[number];
export const FUSEAU_PAR_DEFAUT: Fuseau = "Africa/Dakar";

export const LIBELLE_FUSEAU: Record<Fuseau, string> = {
  "Africa/Dakar": "Dakar (GMT, sans heure d'été)",
  "Europe/Paris": "Paris (heure d'Europe centrale)",
};

export function estFuseau(v: unknown): v is Fuseau {
  return typeof v === "string" && (FUSEAUX as readonly string[]).includes(v);
}

function partiesLocales(date: Date, fuseau: string) {
  const parties = new Intl.DateTimeFormat("en-GB", {
    timeZone: fuseau,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const v = (type: string) => Number(parties.find((p) => p.type === type)?.value ?? "0");
  return { annee: v("year"), mois: v("month"), jour: v("day"), heure: v("hour"), minute: v("minute"), seconde: v("second") };
}

// Décalage (ms) du fuseau à un instant donné : heure locale − heure UTC.
function decalage(date: Date, fuseau: string) {
  const p = partiesLocales(date, fuseau);
  return Date.UTC(p.annee, p.mois - 1, p.jour, p.heure, p.minute, p.seconde) - Math.floor(date.getTime() / 1000) * 1000;
}

// « 2026-12-24 » + « 18:00 » dans le fuseau → instant UTC. Null si invalide.
export function localVersUtc(date: string, heure: string, fuseau: string = FUSEAU_PAR_DEFAUT): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const h = /^(\d{2}):(\d{2})$/.exec(heure);
  if (!d || !h) return null;
  const [annee, mois, jour, hh, mm] = [Number(d[1]), Number(d[2]), Number(d[3]), Number(h[1]), Number(h[2])];
  if (mois < 1 || mois > 12 || jour < 1 || jour > 31 || hh > 23 || mm > 59) return null;
  const naif = Date.UTC(annee, mois - 1, jour, hh, mm);
  // Deux passes : corrige le cas d'un changement d'heure entre les deux.
  let utc = naif - decalage(new Date(naif), fuseau);
  utc = naif - decalage(new Date(utc), fuseau);
  const resultat = new Date(utc);
  const verif = partiesLocales(resultat, fuseau);
  if (verif.jour !== jour || verif.mois !== mois) return null;
  return resultat;
}

// Instant → { date: "AAAA-MM-JJ", heure: "HH:MM" } dans le fuseau.
export function utcVersLocal(instant: Date | string, fuseau: string = FUSEAU_PAR_DEFAUT) {
  const p = partiesLocales(typeof instant === "string" ? new Date(instant) : instant, fuseau);
  const deux = (n: number) => String(n).padStart(2, "0");
  return { date: `${p.annee}-${deux(p.mois)}-${deux(p.jour)}`, heure: `${deux(p.heure)}:${deux(p.minute)}` };
}

// « mercredi 24 décembre à 18:00 » dans le fuseau.
export function formaterDateHeure(instant: Date | string, fuseau: string = FUSEAU_PAR_DEFAUT) {
  const d = typeof instant === "string" ? new Date(instant) : instant;
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: fuseau,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

// Jour local de la veille d'un instant (pour « la veille à 18 h »).
export function veilleLocale(instant: Date, fuseau: string = FUSEAU_PAR_DEFAUT) {
  const { date } = utcVersLocal(instant, fuseau);
  const [a, m, j] = date.split("-").map(Number);
  const veille = new Date(Date.UTC(a, m - 1, j - 1));
  return veille.toISOString().slice(0, 10);
}
