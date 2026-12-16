import { capacitesPublication, CONFIDENTIALITES_TIKTOK, CONFIDENTIALITES_YOUTUBE, FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import type {
  ChoixMedia,
  FormatImage,
  FormatPublication,
  MediaPublication,
  Reseau,
  StatutPublication,
} from "@/lib/canaux/publication/types";

// ============================================================================
// Vérifications avant planification, communes au navigateur (éditeur) et au
// serveur (refus de planifier) : formats acceptés, durées, nombre de médias,
// longueur du texte, options obligatoires. Les messages disent clairement
// quel réseau refusera la publication et pourquoi.
// ============================================================================

export const LIBELLE_RESEAU: Record<Reseau, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};

// Couleurs du calendrier (classes Tailwind complètes pour la détection).
export const COULEUR_RESEAU: Record<Reseau, { fond: string; texte: string; point: string }> = {
  facebook: { fond: "bg-[#e7effd]", texte: "text-[#1b4fa8]", point: "bg-[#1877f2]" },
  instagram: { fond: "bg-[#fbe6f0]", texte: "text-[#a2195b]", point: "bg-[#d62976]" },
  tiktok: { fond: "bg-[#e6f6f6]", texte: "text-[#0d6b6b]", point: "bg-[#111111]" },
  linkedin: { fond: "bg-[#e3eef7]", texte: "text-[#0a4d82]", point: "bg-[#0a66c2]" },
  youtube: { fond: "bg-[#fde8e8]", texte: "text-[#a11212]", point: "bg-[#ff0000]" },
};

export const LIBELLE_STATUT: Record<StatutPublication, string> = {
  brouillon: "Brouillon",
  a_valider: "À valider",
  planifie: "Planifié",
  en_cours: "En cours de publication",
  publie: "Publié",
  echec: "Échec",
  attente_confirmation: "En attente de confirmation",
  annule: "Annulé",
};

export const COULEUR_STATUT: Record<StatutPublication, string> = {
  brouillon: "bg-bordure text-encre",
  a_valider: "bg-attention-pastel text-attention-pastel-texte",
  planifie: "bg-neutre-pastel text-neutre-pastel-texte",
  en_cours: "bg-neutre-pastel text-neutre-pastel-texte",
  publie: "bg-succes-pastel text-succes-pastel-texte",
  echec: "bg-erreur-pastel text-erreur-pastel-texte",
  attente_confirmation: "bg-attention-pastel text-attention-pastel-texte",
  annule: "bg-bordure text-texte-secondaire",
};

// Couleur d'un thème : stable, calculée depuis son nom.
const COULEURS_THEME = ["#c2410c", "#0f766e", "#7c3aed", "#b45309", "#be185d", "#15803d", "#1d4ed8", "#4d7c0f"];
export function couleurTheme(theme: string | null | undefined): string | null {
  if (!theme) return null;
  let h = 0;
  for (const c of theme.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COULEURS_THEME[h % COULEURS_THEME.length];
}

export const FORMAT_PAR_DEFAUT: Record<Reseau, FormatPublication> = {
  facebook: "post",
  instagram: "post",
  tiktok: "video",
  linkedin: "post",
  youtube: "video",
};

const RE_HASHTAG = /^[\p{L}\p{N}_]{1,100}$/u;

// « #promo » ou « promo » → « promo ». Null si invalide.
export function normaliserHashtag(h: string): string | null {
  const t = h.trim().replace(/^#+/, "");
  return RE_HASHTAG.test(t) ? t : null;
}

export function lireHashtags(texte: string): string[] {
  const liste = texte
    .split(/[\s,;]+/)
    .map((h) => normaliserHashtag(h))
    .filter((h): h is string => !!h);
  return [...new Set(liste)];
}

// Texte réellement envoyé au réseau : texte + hashtags.
// TikTok, photos : le titre est limité à 90 unités UTF-16 (doc Photo Post).
export const TITRE_MAX_PHOTO_TIKTOK = 90;

// Réglages du compte TikTok de destination (creator_info), relus avant
// chaque publication directe.
export type CreateurTiktok = { confidentialites: string[]; dureeMaxSecondes: number | null };

// Écarts entre les choix de l'éditeur et ce que TikTok autorise pour ce
// compte : visibilité hors de privacy_level_options, vidéo plus longue que
// max_video_post_duration_sec. Utilisé par l'éditeur ET le serveur.
export function ecartsCreateurTiktok(options: Record<string, unknown>, createur: CreateurTiktok, dureeVideoSecondes: number | null | undefined): string[] {
  const ecarts: string[] = [];
  const confidentialite = typeof options.confidentialite === "string" ? options.confidentialite : "";
  if (confidentialite && createur.confidentialites.length > 0 && !createur.confidentialites.includes(confidentialite)) {
    ecarts.push("La visibilité choisie n'est pas proposée par TikTok pour ce compte : choisissez-en une autre.");
  }
  if (dureeVideoSecondes && createur.dureeMaxSecondes && dureeVideoSecondes > createur.dureeMaxSecondes) {
    ecarts.push(`Vidéo trop longue pour ce compte TikTok (${duree(dureeVideoSecondes)} pour ${duree(createur.dureeMaxSecondes)} au plus).`);
  }
  return ecarts;
}

export function texteFinal(texte: string, hashtags: string[]): string {
  const tags = hashtags.map((h) => `#${h}`).join(" ");
  return [texte.trim(), tags].filter(Boolean).join("\n\n");
}

// Longueur comptée comme les réseaux (points de code, pas unités UTF-16).
export function longueur(texte: string): number {
  return [...texte].length;
}

export type VersionAVerifier = {
  reseau: Reseau;
  format: FormatPublication;
  texte: string;
  hashtags: string[];
  medias: ChoixMedia[];
  options: Record<string, unknown>;
};

export type ResultatVerification = { erreurs: string[]; avertissements: string[] };

function duree(s: number) {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${s % 60 ? ` ${s % 60} s` : ""}`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

function mo(octets: number) {
  return `${Math.round(octets / 1024 / 1024)} Mo`;
}

// Rapport largeur / hauteur réel d'un média tel qu'il sera envoyé.
function ratioEnvoye(media: MediaPublication, choix: ChoixMedia): number | null {
  if (choix.format !== "original") {
    const f = FORMATS_IMAGE[choix.format as FormatImage];
    return f ? f.largeur / f.hauteur : null;
  }
  return media.largeur && media.hauteur ? media.largeur / media.hauteur : null;
}

// Classement que YouTube fera de la vidéo : Short si elle est verticale ou
// carrée ET dure 3 minutes ou moins, vidéo classique sinon. Null si la
// largeur, la hauteur ou la durée ne sont pas connues.
export const DUREE_MAX_SHORT_YOUTUBE = 3 * 60;

export function formatYoutubeEffectif(media: { largeur: number | null; hauteur: number | null; dureeSecondes: number | null } | null | undefined): "short" | "video" | null {
  if (!media || !media.largeur || !media.hauteur || media.dureeSecondes === null || media.dureeSecondes === undefined) return null;
  const verticaleOuCarree = media.largeur <= media.hauteur;
  return verticaleOuCarree && media.dureeSecondes <= DUREE_MAX_SHORT_YOUTUBE ? "short" : "video";
}

export const AVERTISSEMENT_YOUTUBE_SHORT_IMPOSE =
  "YouTube publiera cette vidéo en Short, car elle est verticale et dure moins de 3 minutes. Pour une vidéo classique, utilisez un format horizontal (16:9).";
export const AVERTISSEMENT_YOUTUBE_VIDEO_CLASSIQUE = "YouTube publiera cette vidéo comme une vidéo classique, pas comme un Short.";

// Avertissement (informatif, rien n'est bloqué) quand le format choisi dans
// AkilAI ne sera pas celui que YouTube appliquera.
export function avertissementFormatYoutube(
  format: string,
  media: { type?: string; largeur: number | null; hauteur: number | null; dureeSecondes: number | null } | null | undefined
): string | null {
  if (!media || (media.type && media.type !== "video")) return null;
  const effectif = formatYoutubeEffectif(media);
  if (format === "video" && effectif === "short") return AVERTISSEMENT_YOUTUBE_SHORT_IMPOSE;
  if (format === "short" && effectif === "video") return AVERTISSEMENT_YOUTUBE_VIDEO_CLASSIQUE;
  return null;
}

export function verifierVersion(version: VersionAVerifier, medias: Map<string, MediaPublication>): ResultatVerification {
  const capacites = capacitesPublication(version.reseau);
  const nom = capacites.libelle;
  const erreurs: string[] = [];
  const avertissements: string[] = [];
  const refus = (raison: string) => erreurs.push(`${nom} refusera cette publication : ${raison}`);

  const regle = capacites.formats[version.format];
  if (!regle) {
    refus(`le format « ${version.format} » n'existe pas sur ${nom}.`);
    return { erreurs, avertissements };
  }

  // Texte et hashtags.
  const final = texteFinal(version.texte, version.hashtags);
  const n = longueur(final);
  if (n > capacites.texteMax) refus(`texte trop long (${n} caractères pour ${capacites.texteMax} au plus, hashtags compris).`);
  if (version.hashtags.length > capacites.hashtagsMax) {
    refus(`${version.hashtags.length} hashtags pour ${capacites.hashtagsMax} au plus.`);
  }
  const invalides = version.hashtags.filter((h) => !normaliserHashtag(h));
  if (invalides.length > 0) refus(`hashtag invalide (${invalides.slice(0, 3).join(", ")}) : lettres, chiffres et _ seulement.`);
  if (regle.sansTexte && version.texte.trim()) avertissements.push(`${nom} : le texte n'est pas affiché dans une story.`);

  // Médias.
  const choisis = version.medias.map((c) => ({ choix: c, media: medias.get(c.media_id) ?? null }));
  if (choisis.some((x) => !x.media)) refus("un média choisi n'est plus dans la bibliothèque.");
  const presents = choisis.filter((x): x is { choix: ChoixMedia; media: MediaPublication } => !!x.media);
  if (presents.length < regle.minMedias) {
    refus(
      regle.minMedias === 1
        ? `il faut ${regle.videos && !regle.images ? "une vidéo" : regle.images && !regle.videos ? "une photo" : "un média"} pour un(e) ${regle.libelle.toLowerCase()}.`
        : `il faut au moins ${regle.minMedias} médias pour un ${regle.libelle.toLowerCase()}.`
    );
  }
  if (presents.length > regle.maxMedias) refus(`${presents.length} médias pour ${regle.maxMedias} au plus (${regle.libelle.toLowerCase()}).`);
  if (presents.length === 0 && regle.texteSiSansMedia && !version.texte.trim()) refus("une publication sans média doit avoir un texte.");

  const nbImages = presents.filter((x) => x.media.type === "image").length;
  const nbVideos = presents.length - nbImages;
  if (nbImages > 0 && !regle.images) refus(`le format ${regle.libelle.toLowerCase()} n'accepte pas de photo.`);
  if (nbVideos > 0 && !regle.videos) refus(`le format ${regle.libelle.toLowerCase()} n'accepte pas de vidéo.`);
  if (nbImages > 0 && nbVideos > 0 && !regle.melange) refus("photos et vidéos ne peuvent pas être mélangées dans ce format.");
  if (nbVideos > 1 && !regle.melange) refus("une seule vidéo par publication.");

  presents.forEach(({ choix, media }, i) => {
    const rang = presents.length > 1 ? ` (média ${i + 1})` : "";
    if (media.type === "image") {
      if (choix.format === "original") {
        const convertie = !capacites.typesMimeImage.includes(media.typeMime) && !!capacites.imagesConvertiesEnJpeg?.includes(media.typeMime);
        if (!capacites.typesMimeImage.includes(media.typeMime) && !convertie) {
          refus(`format de photo non accepté${rang} : choisissez un format décliné (${FORMATS_IMAGE[regle.formatImage].libelle}).`);
        }
        if (convertie) avertissements.push(`${nom} : photo PNG convertie automatiquement en JPEG à l'envoi${rang} (l'original n'est pas modifié).`);
        if (!convertie && media.tailleOctets && media.tailleOctets > capacites.tailleMaxImageOctets) {
          refus(`photo trop lourde${rang} : ${mo(capacites.tailleMaxImageOctets)} au plus ; choisissez un format décliné.`);
        }
        const dims = capacites.dimensionsMaxImage;
        if (dims && media.largeur && media.hauteur) {
          const petit = Math.min(media.largeur, media.hauteur);
          const grand = Math.max(media.largeur, media.hauteur);
          if (petit > dims.petitCote || grand > dims.grandCote) {
            refus(
              `photo trop grande${rang} (${media.largeur} × ${media.hauteur} px pour ${dims.petitCote} × ${dims.grandCote} px au plus) : choisissez le format décliné ${FORMATS_IMAGE[regle.formatImage].libelle}.`
            );
          }
        }
      } else if (!media.formats.includes(choix.format as FormatImage)) {
        refus(`le format ${choix.format} de cette photo n'a pas encore été préparé${rang}.`);
      }
      const ratio = ratioEnvoye(media, choix);
      if (ratio && regle.ratioMin && regle.ratioMax && (ratio < regle.ratioMin - 0.01 || ratio > regle.ratioMax + 0.01)) {
        refus(`proportions de la photo non acceptées${rang} : choisissez le format ${FORMATS_IMAGE[regle.formatImage].libelle}.`);
      }
      if (choix.format !== regle.formatImage && choix.format !== "original" && !regle.ratioMin) {
        avertissements.push(`${nom} : le format conseillé est ${FORMATS_IMAGE[regle.formatImage].libelle}${rang}.`);
      }
    } else {
      if (!capacites.typesMimeVideo.includes(media.typeMime)) refus(`type de vidéo non accepté${rang} (MP4${capacites.typesMimeVideo.includes("video/quicktime") ? " ou MOV" : ""}).`);
      if (media.tailleOctets && media.tailleOctets > capacites.tailleMaxVideoOctets) refus(`vidéo trop lourde${rang} : ${mo(capacites.tailleMaxVideoOctets)} au plus.`);
      if (media.dureeSecondes === null) {
        avertissements.push(`${nom} : durée de la vidéo inconnue${rang}, elle sera vérifiée par le réseau.`);
      } else {
        const d = Math.round(media.dureeSecondes);
        if (regle.dureeMin !== undefined && media.dureeSecondes < regle.dureeMin) refus(`vidéo trop courte${rang} (${duree(d)} pour ${duree(regle.dureeMin)} au moins).`);
        if (regle.dureeMax !== undefined && media.dureeSecondes > regle.dureeMax) refus(`vidéo trop longue${rang} (${duree(d)} pour ${duree(regle.dureeMax)} au plus).`);
      }
      const ratio = ratioEnvoye(media, choix);
      if (ratio && regle.ratioMin !== undefined && regle.ratioMax !== undefined && (ratio < regle.ratioMin - 0.01 || ratio > regle.ratioMax + 0.01)) {
        refus(`proportions de la vidéo non acceptées${rang} (${version.format === "short" ? "verticale ou carrée" : regle.formatImage} attendu).`);
      }
    }
  });

  // Options propres au réseau.
  const o = version.options;
  // TikTok : en mode brouillon (par défaut), la personne règle tout dans
  // l'application ; en publication directe, les règles d'interface de TikTok
  // imposent ces choix dans AkilAI.
  if (version.reseau === "tiktok" && o.mode_tiktok === "direct") {
    if (typeof o.confidentialite !== "string" || !(o.confidentialite in CONFIDENTIALITES_TIKTOK)) {
      refus("choisissez qui peut voir la publication (TikTok l'exige à chaque fois).");
    }
    if (o.consentement_tiktok !== true) refus("acceptez les conditions de TikTok avant de publier directement.");
    if (o.contenu_commercial === true && o.marque_propre !== true && o.contenu_de_marque !== true) {
      refus("contenu commercial activé sans choix : cochez « Votre marque », « Contenu de marque » ou les deux.");
    }
    if (o.contenu_de_marque === true && o.confidentialite === "SELF_ONLY") {
      refus("un contenu de marque ne peut pas être visible par « Moi uniquement » : choisissez une autre visibilité.");
    }
  }
  if (version.reseau === "tiktok" && version.format === "photo" && typeof o.titre === "string" && o.titre.trim().length > TITRE_MAX_PHOTO_TIKTOK) {
    refus(`titre trop long (${o.titre.trim().length} caractères pour ${TITRE_MAX_PHOTO_TIKTOK} au plus).`);
  }
  if (version.reseau === "youtube") {
    const titre = typeof o.titre === "string" ? o.titre.trim() : "";
    if (!titre) refus("le titre est obligatoire.");
    else if (longueur(titre) > 100) refus(`titre trop long (${longueur(titre)} caractères pour 100 au plus).`);
    if (/[<>]/.test(titre) || /[<>]/.test(final)) refus("les caractères « < » et « > » sont interdits dans le titre et la description.");
    if (typeof o.pour_enfants !== "boolean") refus("indiquez si la vidéo est conçue pour les enfants (obligation légale).");
    if (o.confidentialite !== undefined && !(String(o.confidentialite) in CONFIDENTIALITES_YOUTUBE)) refus("confidentialité invalide.");
    if (typeof o.miniature_id === "string" && o.miniature_id) {
      const miniature = medias.get(o.miniature_id);
      if (version.format === "short") refus("YouTube ne permet pas de choisir la miniature d'un Short par l'API.");
      else if (!miniature || miniature.type !== "image") refus("la miniature doit être une photo de la bibliothèque.");
      else if (!miniature.formats.includes("1.91:1") && !capacites.typesMimeImage.includes(miniature.typeMime)) {
        refus("miniature : photo JPEG ou PNG attendue.");
      }
    }
    if (Array.isArray(o.tags) && o.tags.join(",").length > 500) refus("mots-clés trop longs (500 caractères au plus au total).");
  }
  if (version.reseau === "instagram" && longueur(final) > 0) {
    const mentions = (final.match(/@[\w.]+/g) ?? []).length;
    if (mentions > 20) refus(`${mentions} mentions pour 20 au plus.`);
  }

  return { erreurs, avertissements };
}
