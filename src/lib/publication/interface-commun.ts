import type { TonPastille } from "@/components/ui/Pastille";
import type {
  FormatPublication,
  MediaPublication,
  Reseau,
  StatutPublication,
} from "@/lib/canaux/publication/types";
import { CAPACITES_PUBLICATION } from "@/lib/canaux/publication/capacites";
import { MESSAGE_YOUTUBE_ENVOYEE } from "./verrou-youtube";

// ============================================================================
// Règles d'affichage du module Publications (refonte, étape 5), sans
// dépendance serveur : libellés des statuts dans le calendrier, refus de
// glisser-déposer expliqués avant même d'appeler le serveur, action à faire
// après une erreur de publication, contrôles résumés par réseau dans
// l'éditeur et droits de la barre d'action.
// ============================================================================

const LIBELLE_RESEAU_COURT: Record<Reseau, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};

// « Une publication » : libellés au féminin dans le calendrier et les listes.
export const LIBELLE_STATUT_PUBLICATION: Record<StatutPublication, string> = {
  brouillon: "Brouillon",
  a_valider: "À valider",
  planifie: "Programmée",
  en_cours: "En cours",
  publie: "Publiée",
  echec: "Échec",
  attente_confirmation: "À confirmer",
  annule: "Annulée",
};

export const TON_STATUT_PUBLICATION: Record<StatutPublication, TonPastille> = {
  brouillon: "neutre",
  a_valider: "attention",
  planifie: "info",
  en_cours: "info",
  publie: "succes",
  echec: "erreur",
  attente_confirmation: "attention",
  annule: "neutre",
};

export const MESSAGE_TIKTOK_EN_ATTENTE =
  "Cette publication attend d'être finalisée dans la boîte de réception de l'application TikTok : sa date ne peut plus être changée.";
export const MESSAGE_EN_COURS =
  "Cette publication est en cours d'envoi aux réseaux : sa date ne peut plus être changée.";
export const MESSAGE_DEJA_PUBLIEE =
  "Cette publication est déjà publiée : sa date ne peut plus être changée.";
export const MESSAGE_ANNULEE =
  "Cette publication est annulée : sa date ne peut plus être changée.";

// Raison pour laquelle une publication ne peut pas changer de date (null si
// elle le peut). Mêmes verrous que changerDate côté serveur.
export function refusDeplacement(p: {
  statut: StatutPublication;
  youtubeEnvoyee?: boolean;
  reprenable?: boolean;
}): string | null {
  if (p.youtubeEnvoyee && p.statut !== "publie" && p.statut !== "annule")
    return MESSAGE_YOUTUBE_ENVOYEE;
  switch (p.statut) {
    case "brouillon":
    case "a_valider":
    case "planifie":
    case "echec":
      return null;
    case "en_cours":
      return p.reprenable ? null : MESSAGE_EN_COURS;
    case "attente_confirmation":
      return MESSAGE_TIKTOK_EN_ATTENTE;
    case "publie":
      return MESSAGE_DEJA_PUBLIEE;
    case "annule":
      return MESSAGE_ANNULEE;
  }
}

// Publications qui utilisent un média (fiche de la médiathèque).
export type UtilisationMedia = {
  id: string;
  titre: string;
  statut: StatutPublication;
  prevueLe: string | null;
};

// Statuts pour lesquels la suppression d'un média est refusée par le serveur
// (supprimerMedia) : publication pas encore partie.
export const STATUTS_PROTEGEANT_MEDIA: StatutPublication[] = [
  "brouillon",
  "a_valider",
  "planifie",
  "en_cours",
  "attente_confirmation",
];

// ---------------------------------------------------------------------------
// Erreur de publication → action à faire
// ---------------------------------------------------------------------------

export type ActionErreur = { libelle: string; href: string | null };

// Refus de la publication directe TikTok faute d'audit « Direct Post » :
// l'éditeur propose de renvoyer la version en brouillon dans l'application
// TikTok (action publication.renvoyerTiktokBrouillon).
export const CODES_TIKTOK_NON_AUDITE = ["tiktok_unaudited_client_can_only_post_to_private_accounts", "tiktok_non_audite"];

export function renvoiTiktokBrouillonPossible(v: { reseau: Reseau; statut?: string | null; code_erreur?: string | null; options: Record<string, unknown> }) {
  return v.reseau === "tiktok" && v.statut === "echec" && v.options.mode_tiktok === "direct" && !!v.code_erreur && CODES_TIKTOK_NON_AUDITE.includes(v.code_erreur);
}

export function actionPourErreur(
  reseau: Reseau,
  erreur: string | null | undefined,
  codeErreur?: string | null,
): ActionErreur | null {
  const nom = LIBELLE_RESEAU_COURT[reseau];
  const texte = (erreur ?? "").toLowerCase();
  if (!texte && !codeErreur) return null;
  if (
    codeErreur === "a_reconnecter" ||
    /reconnect|n'est plus connecté|n.est plus valable|autorisation .* retirée|accès .* retiré/.test(
      texte,
    )
  ) {
    return {
      libelle: `Reconnecter ${nom}`,
      href: "/dashboard/parametres#publication",
    };
  }
  if (/choisissez le compte/.test(texte))
    return {
      libelle: `Connecter ${nom}`,
      href: "/dashboard/parametres#publication",
    };
  if (/trop longue|trop courte|durée/.test(texte))
    return { libelle: `Choisir une autre vidéo pour ${nom}`, href: null };
  if (/proportions|dimensions|format|trop lourd|poids|taille/.test(texte))
    return { libelle: `Changer le média pour ${nom}`, href: null };
  if (/texte|caractères|hashtag/.test(texte))
    return { libelle: `Raccourcir le texte ${nom}`, href: null };
  if (/brouillons en attente|finalisez/.test(texte))
    return { libelle: "Ouvrir l'application TikTok", href: null };
  if (/nouvel essai automatique|réessayez/.test(texte))
    return { libelle: "Rien à faire : nouvel essai automatique", href: null };
  return null;
}

// ---------------------------------------------------------------------------
// Contrôles résumés d'une version (pastilles à côté des onglets)
// ---------------------------------------------------------------------------

export type Controle = { libelle: string; ok: boolean };

function duree(s: number) {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0
    ? `${m} min${r ? ` ${String(r).padStart(2, "0")}` : ""}`
    : `${r} s`;
}

function octets(n: number) {
  return n >= 1024 * 1024 * 1024
    ? `${(n / 1024 / 1024 / 1024).toFixed(1)} Go`
    : `${Math.round(n / 1024 / 1024)} Mo`;
}

// Nombre de médias, durée et poids de la vidéo, par rapport aux règles du
// format choisi. Purement informatif : les vraies vérifications restent
// celles de verifierVersion.
export function controlesVersion(
  reseau: Reseau,
  format: FormatPublication,
  medias: (MediaPublication | undefined)[],
): Controle[] {
  const regle = CAPACITES_PUBLICATION[reseau].formats[format];
  if (!regle) return [];
  const presents = medias.filter((m): m is MediaPublication => !!m);
  const controles: Controle[] = [];
  const images = presents.filter((m) => m.type === "image").length;
  const videos = presents.filter((m) => m.type === "video");
  if (regle.maxMedias > 1 && regle.images) {
    controles.push({
      libelle: `${presents.length}/${regle.maxMedias} ${images === presents.length ? "images" : "médias"}`,
      ok:
        presents.length >= regle.minMedias &&
        presents.length <= regle.maxMedias,
    });
  } else {
    const libelle =
      presents.length === 0
        ? regle.minMedias === 0
          ? "Texte seul"
          : regle.videos && !regle.images
            ? "Vidéo à ajouter"
            : "Média à ajouter"
        : presents.length > regle.maxMedias
          ? `${presents.length}/${regle.maxMedias} média`
          : regle.videos && !regle.images
            ? "1 vidéo"
            : "1 média";
    controles.push({
      libelle,
      ok:
        presents.length >= regle.minMedias &&
        presents.length <= regle.maxMedias,
    });
  }
  const video = videos[0];
  if (video?.dureeSecondes && regle.dureeMax !== undefined) {
    controles.push({
      libelle: `${duree(video.dureeSecondes)} / ${duree(regle.dureeMax)}`,
      ok:
        video.dureeSecondes <= regle.dureeMax &&
        (regle.dureeMin === undefined || video.dureeSecondes >= regle.dureeMin),
    });
  }
  const taille = video?.tailleOctets ?? 0;
  const tailleMax = CAPACITES_PUBLICATION[reseau].tailleMaxVideoOctets;
  if (video && taille && tailleMax)
    controles.push({ libelle: octets(taille), ok: taille <= tailleMax });
  return controles;
}

// ---------------------------------------------------------------------------
// Barre d'action de l'éditeur
// ---------------------------------------------------------------------------

export type DroitsBarre = {
  brouillon: boolean; // Enregistrer le brouillon
  envoyerAValider: boolean;
  programmer: boolean;
  publierMaintenant: boolean;
  valider: boolean;
};

// Boutons proposés selon le statut, le circuit de validation et les
// modifications en cours. « Publier maintenant » : sans validation
// obligatoire (brouillon ou échec), ou publication déjà validée et
// programmée (l'heure est avancée à maintenant).
export function droitsBarre(p: {
  statut: StatutPublication;
  modifiable: boolean;
  validationRequise: boolean;
  modifie: boolean;
  dejaValidee: boolean;
}): DroitsBarre {
  const depart =
    p.statut === "brouillon" ||
    (p.statut === "echec" && !(p.dejaValidee && !p.modifie));
  return {
    brouillon: p.modifiable,
    envoyerAValider: depart && p.validationRequise,
    programmer: depart && !p.validationRequise,
    publierMaintenant:
      (depart && !p.validationRequise) ||
      (p.statut === "planifie" && !p.modifie && p.modifiable),
    valider: p.statut === "a_valider" && !p.modifie,
  };
}
