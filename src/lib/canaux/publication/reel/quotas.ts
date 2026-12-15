import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Quotas YouTube Data API v3 (par projet Google Cloud « AkilAI YouTube »,
// partagés par tous les comptes AkilAI) : un compteur à part pour les envois
// de vidéos (100 par jour par défaut) et 10 000 unités par jour pour le reste
// (miniature 50, lecture 1). La journée de quota commence à minuit, heure du
// Pacifique. Consommation atomique en base (consommer_quota_api) AVANT
// l'appel ; un refus reporte le travail au lendemain sans échec.
// Limites ajustables (quota augmenté après l'audit) : YOUTUBE_QUOTA_ENVOIS_JOUR,
// YOUTUBE_QUOTA_UNITES_JOUR.
// ============================================================================

export const COUT_YOUTUBE = { miniature: 50, lecture: 1, suppression: 50 } as const;

function entier(v: string | undefined, defaut: number) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : defaut;
}

export function limitesYoutube() {
  return {
    envois: entier(process.env.YOUTUBE_QUOTA_ENVOIS_JOUR, 100),
    // 500 unités gardées pour les connexions de chaînes (non comptées ici).
    unites: entier(process.env.YOUTUBE_QUOTA_UNITES_JOUR, 10_000) - 500,
  };
}

function partiesPacifique(date: Date) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { jour: `${p.year}-${p.month}-${p.day}`, h: Number(p.hour), m: Number(p.minute), s: Number(p.second) };
}

// Journée de quota (AAAA-MM-JJ, heure du Pacifique).
export function jourQuota(date: Date) {
  return partiesPacifique(date).jour;
}

// Délai jusqu'à la prochaine journée de quota (+ 5 min de marge).
export function delaiAvantNouveauQuotaMs(date: Date) {
  const { h, m, s } = partiesPacifique(date);
  return (24 * 3600 - (h * 3600 + m * 60 + s)) * 1000 + 5 * 60 * 1000;
}

export async function consommerQuota(
  supabase: SupabaseClient,
  compteur: "unites" | "envois_video",
  quantite: number,
  maintenant: Date
): Promise<boolean> {
  const limites = limitesYoutube();
  const { data, error } = await supabase.rpc("consommer_quota_api", {
    p_fournisseur: "youtube",
    p_jour: jourQuota(maintenant),
    p_compteur: compteur,
    p_quantite: quantite,
    p_limite: compteur === "envois_video" ? limites.envois : limites.unites,
  });
  if (error) {
    console.error("[publication] Lecture du quota impossible", { code: error.code });
    // Base injoignable : on ne bloque pas (Google refusera s'il le faut).
    return true;
  }
  return data === true;
}

export const MESSAGE_QUOTA_YOUTUBE =
  "Quota YouTube du jour atteint (partagé par tous les comptes AkilAI) : l'envoi reprendra automatiquement demain.";
