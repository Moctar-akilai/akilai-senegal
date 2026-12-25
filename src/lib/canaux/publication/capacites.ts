import type { CapacitesPublication, FormatImage, Reseau } from "./types";

// ============================================================================
// Capacités et limites de publication par réseau (relevées en décembre 2026
// dans la documentation des API et revues pour la phase 2b ; ces règles
// évoluent souvent). Utilisées par les vérifications de l'éditeur, par le
// serveur avant toute planification et par les connecteurs de simulation.
// Aucune dépendance serveur.
// ============================================================================

const MO = 1024 * 1024;
const IMAGES_COURANTES = ["image/jpeg", "image/png", "image/webp"];
const VIDEOS_COURANTES = ["video/mp4", "video/quicktime"];

export const CAPACITES_PUBLICATION: Record<Reseau, CapacitesPublication> = {
  facebook: {
    reseau: "facebook",
    libelle: "Facebook",
    texteMax: 63206,
    hashtagsMax: 30,
    formats: {
      post: {
        libelle: "Publication",
        images: true,
        videos: true,
        melange: false,
        minMedias: 0,
        maxMedias: 10,
        dureeMin: 1,
        dureeMax: 4 * 60 * 60,
        formatImage: "4:5",
        texteSiSansMedia: true,
      },
      reel: {
        libelle: "Reel",
        images: false,
        videos: true,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        dureeMin: 3,
        dureeMax: 90,
        ratioMin: 0.5,
        ratioMax: 0.6,
        formatImage: "9:16",
      },
      story: {
        libelle: "Story",
        images: true,
        videos: true,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        dureeMin: 3,
        dureeMax: 60,
        formatImage: "9:16",
        sansTexte: true,
      },
    },
    planificationNative: true,
    confirmationManuelle: false,
    typesMimeImage: IMAGES_COURANTES,
    typesMimeVideo: VIDEOS_COURANTES,
    tailleMaxImageOctets: 10 * MO,
    tailleMaxVideoOctets: 1024 * MO,
    remarques: ["Pages Facebook uniquement, pas de profil personnel.", "Photos et vidéo ne se mélangent pas dans une même publication."],
  },
  instagram: {
    reseau: "instagram",
    libelle: "Instagram",
    texteMax: 2200,
    hashtagsMax: 30,
    formats: {
      post: {
        libelle: "Publication (photo)",
        images: true,
        videos: false,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        ratioMin: 0.8,
        ratioMax: 1.91,
        formatImage: "4:5",
      },
      carrousel: {
        libelle: "Carrousel",
        images: true,
        videos: true,
        melange: true,
        minMedias: 2,
        maxMedias: 10,
        dureeMin: 3,
        dureeMax: 60,
        formatImage: "4:5",
      },
      reel: {
        libelle: "Reel",
        images: false,
        videos: true,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        dureeMin: 3,
        dureeMax: 15 * 60,
        ratioMin: 0.01,
        ratioMax: 10,
        formatImage: "9:16",
      },
      story: {
        libelle: "Story",
        images: true,
        videos: true,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        dureeMin: 3,
        dureeMax: 60,
        formatImage: "9:16",
        sansTexte: true,
      },
    },
    planificationNative: false,
    confirmationManuelle: false,
    // L'API n'accepte que le JPEG pour les photos : on envoie toujours un
    // format décliné (JPEG).
    typesMimeImage: ["image/jpeg"],
    typesMimeVideo: VIDEOS_COURANTES,
    tailleMaxImageOctets: 8 * MO,
    tailleMaxVideoOctets: 300 * MO,
    remarques: [
      "Comptes professionnels uniquement.",
      "Pas de planification chez Instagram : AkilAI publie à l'heure prévue.",
      "Environ 100 publications par 24 h et par compte via l'API.",
    ],
  },
  tiktok: {
    reseau: "tiktok",
    libelle: "TikTok",
    texteMax: 2200,
    hashtagsMax: 30,
    formats: {
      video: {
        libelle: "Vidéo",
        images: false,
        videos: true,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        dureeMin: 3,
        dureeMax: 10 * 60,
        formatImage: "9:16",
      },
      photo: {
        libelle: "Photos",
        images: true,
        videos: false,
        melange: false,
        minMedias: 1,
        maxMedias: 35,
        formatImage: "9:16",
      },
    },
    planificationNative: false,
    confirmationManuelle: true,
    // Photos (documentation TikTok, « Image restrictions ») : JPEG ou WEBP,
    // 1080p au plus, 20 Mo par image, 35 images au plus. Les PNG sont
    // convertis en JPEG à l'envoi.
    typesMimeImage: ["image/jpeg", "image/webp"],
    imagesConvertiesEnJpeg: ["image/png"],
    dimensionsMaxImage: { petitCote: 1080, grandCote: 1920 },
    typesMimeVideo: VIDEOS_COURANTES,
    tailleMaxImageOctets: 20 * MO,
    tailleMaxVideoOctets: 4096 * MO,
    remarques: [
      "Par défaut, la publication arrive en brouillon dans l'application TikTok : AkilAI vous prévient pour la finaliser.",
      "Publication directe : la confidentialité est à choisir à chaque fois (pas de valeur par défaut) ; « Moi uniquement » seulement tant que l'audit TikTok n'est pas validé.",
      "5 publications en attente au plus par compte et par 24 h.",
      "Photos : 35 au plus, JPEG ou WEBP (PNG converti automatiquement en JPEG), 1080 × 1920 px et 20 Mo au plus chacune.",
    ],
  },
  linkedin: {
    reseau: "linkedin",
    libelle: "LinkedIn",
    texteMax: 3000,
    hashtagsMax: 30,
    formats: {
      post: {
        libelle: "Publication",
        images: true,
        videos: true,
        melange: false,
        minMedias: 0,
        maxMedias: 20,
        dureeMin: 3,
        dureeMax: 30 * 60,
        ratioMin: 1 / 2.4,
        ratioMax: 2.4,
        formatImage: "1.91:1",
        texteSiSansMedia: true,
      },
    },
    planificationNative: false,
    confirmationManuelle: false,
    typesMimeImage: ["image/jpeg", "image/png"],
    typesMimeVideo: ["video/mp4"],
    tailleMaxImageOctets: 8 * MO,
    tailleMaxVideoOctets: 500 * MO,
    remarques: [
      "Page entreprise ou profil personnel, selon le compte choisi.",
      "Les vidéos sont envoyées 30 min avant l'heure prévue, la publication part à l'heure.",
      "Statistiques disponibles pour les pages seulement.",
    ],
  },
  youtube: {
    reseau: "youtube",
    libelle: "YouTube",
    texteMax: 5000,
    hashtagsMax: 15,
    formats: {
      video: {
        libelle: "Vidéo",
        images: false,
        videos: true,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        dureeMin: 1,
        dureeMax: 12 * 60 * 60,
        formatImage: "1.91:1",
      },
      // YouTube classe lui-même en Short toute vidéo verticale ou carrée
      // de 3 min ou moins, quel que soit ce choix (l'API ne permet pas de
      // le forcer) : rien n'est bloqué, l'éditeur prévient seulement
      // (avertissementFormatYoutube dans src/lib/publication/regles.ts).
      short: {
        libelle: "Short",
        images: false,
        videos: true,
        melange: false,
        minMedias: 1,
        maxMedias: 1,
        dureeMin: 1,
        dureeMax: 12 * 60 * 60,
        formatImage: "9:16",
      },
    },
    planificationNative: true,
    confirmationManuelle: false,
    typesMimeImage: ["image/jpeg", "image/png"],
    typesMimeVideo: VIDEOS_COURANTES,
    tailleMaxImageOctets: 2 * MO,
    tailleMaxVideoOctets: 256 * 1024 * MO,
    remarques: [
      "Titre obligatoire (100 caractères au plus) ; ni « < » ni « > » dans le titre et la description.",
      "Au-delà de 15 hashtags, YouTube les ignore tous.",
      "Chaîne non validée : vidéos de 15 minutes au plus.",
      "Vidéo publique : envoyée à YouTube 1 h 30 avant, en publication programmée ; YouTube la publie à l'heure prévue.",
      "Quota partagé : 100 envois de vidéos par jour ; au-delà, l'envoi reprend le lendemain.",
    ],
  },
};

export function capacitesPublication(reseau: Reseau): CapacitesPublication {
  return CAPACITES_PUBLICATION[reseau];
}

// Formats d'image déclinés (module 3 du cahier des charges).
export const FORMATS_IMAGE: Record<FormatImage, { largeur: number; hauteur: number; libelle: string }> = {
  "4:5": { largeur: 1080, hauteur: 1350, libelle: "Fil 4:5" },
  "1:1": { largeur: 1080, hauteur: 1080, libelle: "Carré 1:1" },
  "9:16": { largeur: 1080, hauteur: 1920, libelle: "Vertical 9:16" },
  "1.91:1": { largeur: 1200, hauteur: 628, libelle: "Paysage 1,91:1" },
};
export const LISTE_FORMATS_IMAGE = Object.keys(FORMATS_IMAGE) as FormatImage[];

// Options TikTok imposées par ses règles d'interface (Content Posting API).
export const CONFIDENTIALITES_TIKTOK = {
  PUBLIC_TO_EVERYONE: "Tout le monde",
  MUTUAL_FOLLOW_FRIENDS: "Amis",
  FOLLOWER_OF_CREATOR: "Abonnés",
  SELF_ONLY: "Moi uniquement",
} as const;

export const CONFIDENTIALITES_YOUTUBE = {
  public: "Publique",
  unlisted: "Non répertoriée",
  private: "Privée",
} as const;
