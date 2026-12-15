import type { Reseau } from "@/lib/canaux/publication/types";

// ============================================================================
// Début du traitement d'une version avant l'heure prévue (phase 2b) :
// - YouTube, vidéo publique : envoi 90 min avant, avec publication programmée
//   native (publishAt) ; YouTube publie lui-même à l'heure.
// - LinkedIn avec vidéo : envoi et traitement par LinkedIn 30 min avant ; la
//   publication n'est créée qu'à l'heure prévue.
// - Le reste (photos, texte, TikTok : un brouillon envoyé en avance
//   arriverait trop tôt dans l'app) : à l'heure prévue.
// Sans dépendance serveur.
// ============================================================================

export const AVANCE_YOUTUBE_MS = 90 * 60 * 1000;
export const AVANCE_LINKEDIN_VIDEO_MS = 30 * 60 * 1000;

export type VersionPourAvance = {
  reseau: Reseau;
  options: Record<string, unknown>;
  // Au moins une vidéo parmi les médias.
  contientVideo: boolean;
};

export function avanceMs(v: VersionPourAvance): number {
  if (v.reseau === "youtube") {
    const confidentialite = typeof v.options.confidentialite === "string" ? v.options.confidentialite : "public";
    return confidentialite === "public" ? AVANCE_YOUTUBE_MS : 0;
  }
  if (v.reseau === "linkedin" && v.contientVideo) return AVANCE_LINKEDIN_VIDEO_MS;
  return 0;
}

// Heure du premier passage du planificateur pour cette version (jamais dans
// le passé, jamais après l'heure prévue). Simulation : à l'heure prévue.
export function debutTraitement(v: VersionPourAvance, prevueLe: string, maintenant: number, simulation = false): string {
  const prevue = new Date(prevueLe).getTime();
  if (simulation) return new Date(prevue).toISOString();
  return new Date(Math.min(prevue, Math.max(maintenant, prevue - avanceMs(v)))).toISOString();
}
