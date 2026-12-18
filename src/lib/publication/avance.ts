import type { Reseau } from "@/lib/canaux/publication/types";

// ============================================================================
// Début du traitement d'une version avant l'heure prévue (phase 2b) :
// - YouTube, vidéo publique : envoi le plus tard possible selon la taille du
//   fichier (avanceYoutubeMs), avec publication programmée native
//   (publishAt) ; YouTube publie lui-même à l'heure. AkilAI ne demande pas
//   l'autorisation de supprimer une vidéo YouTube : une fois envoyée, elle ne
//   peut plus être annulée depuis AkilAI (voir publications.ts), d'où une
//   avance réduite au minimum.
// - LinkedIn avec vidéo : envoi et traitement par LinkedIn 30 min avant ; la
//   publication n'est créée qu'à l'heure prévue.
// - Le reste (photos, texte, TikTok : un brouillon envoyé en avance
//   arriverait trop tôt dans l'app) : à l'heure prévue.
// Sans dépendance serveur.
// ============================================================================

export const AVANCE_LINKEDIN_VIDEO_MS = 30 * 60 * 1000;

// YouTube : marge fixe (publishAt n'est utilisé que si l'heure prévue est à
// plus de 5 min au début de l'envoi ; un passage du planificateur par
// minute), plus le temps d'envoi estimé (morceaux de 8 Mio, environ 20 Mio
// par minute en comptant les passages), plafonné.
const MIO = 1024 * 1024;
export const AVANCE_YOUTUBE_MARGE_MS = 10 * 60 * 1000;
export const DEBIT_YOUTUBE_OCTETS_PAR_MINUTE = 20 * MIO;
export const AVANCE_YOUTUBE_MAX_MS = 60 * 60 * 1000;
// Taille inconnue : celle de la plus grande vidéo acceptée par la médiathèque.
const TAILLE_VIDEO_PAR_DEFAUT = 50 * MIO;

export function avanceYoutubeMs(tailleOctets: number | null | undefined): number {
  const taille = tailleOctets && tailleOctets > 0 ? tailleOctets : TAILLE_VIDEO_PAR_DEFAUT;
  const envoi = Math.ceil(taille / DEBIT_YOUTUBE_OCTETS_PAR_MINUTE) * 60 * 1000;
  return Math.min(AVANCE_YOUTUBE_MAX_MS, AVANCE_YOUTUBE_MARGE_MS + envoi);
}

export type VersionPourAvance = {
  reseau: Reseau;
  options: Record<string, unknown>;
  // Au moins une vidéo parmi les médias.
  contientVideo: boolean;
  // Taille de la vidéo (octets), pour l'avance YouTube.
  tailleVideo?: number | null;
};

export function avanceMs(v: VersionPourAvance): number {
  if (v.reseau === "youtube") {
    const confidentialite = typeof v.options.confidentialite === "string" ? v.options.confidentialite : "public";
    return confidentialite === "public" ? avanceYoutubeMs(v.tailleVideo) : 0;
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
