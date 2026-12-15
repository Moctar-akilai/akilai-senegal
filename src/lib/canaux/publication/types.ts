// ============================================================================
// Connecteurs de PUBLICATION (module 2 du cahier des charges), à côté des
// connecteurs de messagerie (../types.ts).
//
// Chaque réseau a un connecteur qui :
//   1. déclare ses capacités (formats, limites, planification native,
//      confirmation manuelle comme TikTok) ;
//   2. publie une version de publication au format commun ;
//   3. relève les statistiques d'une version publiée.
// Le planificateur, l'éditeur et le calendrier ne connaissent que ce format.
// Phase 2a : seuls des connecteurs de simulation existent (./simulation.ts).
// Ce fichier n'a aucune dépendance serveur : il est importé par le navigateur.
// ============================================================================

export type Reseau = "facebook" | "instagram" | "tiktok" | "linkedin" | "youtube";
export const RESEAUX: Reseau[] = ["facebook", "instagram", "tiktok", "linkedin", "youtube"];

export type FormatPublication = "post" | "carrousel" | "story" | "reel" | "video" | "short" | "photo";

// Formats d'image déclinés (module 3 du cahier des charges).
export type FormatImage = "4:5" | "1:1" | "9:16" | "1.91:1";
export type FormatMedia = FormatImage | "original";

export type StatutPublication =
  | "brouillon"
  | "a_valider"
  | "planifie"
  | "en_cours"
  | "publie"
  | "echec"
  | "attente_confirmation"
  | "annule";

export type RegleFormat = {
  libelle: string;
  // Types de médias acceptés et nombre.
  images: boolean;
  videos: boolean;
  // Mélange photos et vidéos possible (carrousel Instagram).
  melange: boolean;
  minMedias: number;
  maxMedias: number;
  // Durée vidéo en secondes.
  dureeMin?: number;
  dureeMax?: number;
  // Rapport largeur / hauteur accepté pour les vidéos (et les images d'origine).
  ratioMin?: number;
  ratioMax?: number;
  // Format d'image décliné utilisé par défaut.
  formatImage: FormatImage;
  // Texte obligatoire quand il n'y a pas de média (post Facebook, LinkedIn).
  texteSiSansMedia?: boolean;
  // Le texte n'est pas affiché (story).
  sansTexte?: boolean;
};

export type CapacitesPublication = {
  reseau: Reseau;
  libelle: string;
  // Longueur maximale du texte (légende, description).
  texteMax: number;
  hashtagsMax: number;
  formats: Partial<Record<FormatPublication, RegleFormat>>;
  // Le réseau sait programmer lui-même (on peut lui confier la date).
  planificationNative: boolean;
  // L'utilisateur doit confirmer chaque publication dans l'app du réseau
  // (TikTok, tant que l'audit n'est pas passé).
  confirmationManuelle: boolean;
  typesMimeImage: string[];
  typesMimeVideo: string[];
  tailleMaxImageOctets: number;
  tailleMaxVideoOctets: number;
  // Remarques affichées dans l'éditeur.
  remarques: string[];
};

// Média tel que le connecteur et les règles le voient.
export type MediaPublication = {
  id: string;
  type: "image" | "video";
  typeMime: string;
  tailleOctets: number | null;
  largeur: number | null;
  hauteur: number | null;
  dureeSecondes: number | null;
  // Formats déclinés disponibles (images).
  formats: FormatImage[];
};

export type ChoixMedia = { media_id: string; format: FormatMedia };

export type VersionAPublier = {
  id: string;
  publicationId: string;
  gestionnaireId: string;
  reseau: Reseau;
  format: FormatPublication;
  channelAccountId: string | null;
  texte: string;
  hashtags: string[];
  medias: ChoixMedia[];
  options: Record<string, unknown>;
  // Échec demandé à la simulation.
  simulationEchec?: boolean;
};

export type ResultatPublication =
  | { ok: true; identifiantExterne: string; lien: string | null; attenteConfirmation?: boolean }
  // definitif : inutile de réessayer (format refusé, compte déconnecté…).
  | { ok: false; code: string; message: string; definitif: boolean };

export type StatistiquesPublication = {
  portee: number | null;
  reactions: number | null;
  commentaires: number | null;
  vues: number | null;
  partages: number | null;
};

export interface ConnecteurPublication {
  reseau: Reseau;
  simulation: boolean;
  capacites: CapacitesPublication;
  publier(version: VersionAPublier, medias: MediaPublication[]): Promise<ResultatPublication>;
  // Confirmation manuelle terminée côté réseau (TikTok) : vérifie l'état.
  verifierConfirmation?(version: VersionAPublier & { identifiantExterne: string }): Promise<ResultatPublication>;
  releverStatistiques(version: { identifiantExterne: string; publieLe: string | null }): Promise<StatistiquesPublication>;
}
