import { ErreurApi, estErreurAutorisation } from "@/lib/publication/comptes/http";

// ============================================================================
// Traduction des erreurs des plateformes en messages clairs pour
// l'entreprise. definitif : inutile de réessayer automatiquement ;
// reconnecter : l'autorisation n'est plus valable (compte à reconnecter) ;
// quota : reporter au lendemain sans échec.
// ============================================================================

export type ErreurTraduite = {
  code: string;
  message: string;
  definitif: boolean;
  reconnecter?: boolean;
  quota?: boolean;
};

const TEMPORAIRE = (reseau: string): ErreurTraduite => ({
  code: "indisponible",
  message: `${reseau} ne répond pas pour le moment : nouvel essai automatique.`,
  definitif: false,
});

// Raisons d'échec TikTok (champ fail_reason du suivi de publication, ou code
// d'erreur de l'API).
const TIKTOK: Record<string, { message: string; definitif: boolean }> = {
  spam_risk_too_many_posts: { message: "TikTok limite le nombre de publications par jour sur ce compte : réessayez demain.", definitif: true },
  spam_risk_too_many_pending_share: {
    message: "Trop de publications en attente dans l'application TikTok (5 par 24 h) : finalisez ou supprimez les brouillons en attente, puis relancez.",
    definitif: true,
  },
  spam_risk_user_banned_from_posting: { message: "TikTok a temporairement bloqué la publication sur ce compte.", definitif: true },
  spam_risk_text: { message: "TikTok a refusé le texte de la publication (contenu jugé indésirable).", definitif: true },
  spam_risk: { message: "TikTok a refusé la publication (risque de contenu indésirable).", definitif: true },
  reached_active_user_cap: {
    message: "Limite de TikTok atteinte : tant que l'audit n'est pas validé, 5 comptes au plus peuvent publier par jour via AkilAI. Réessayez demain ou utilisez le mode brouillon.",
    definitif: true,
  },
  unaudited_client_can_only_post_to_private_accounts: {
    message: "Publication directe impossible : tant que l'audit TikTok n'est pas validé, le compte TikTok doit être privé. Passez votre compte en privé ou choisissez le mode brouillon.",
    definitif: true,
  },
  privacy_level_option_mismatch: { message: "La confidentialité choisie n'est pas disponible pour ce compte TikTok : choisissez-en une autre.", definitif: true },
  url_ownership_unverified: { message: "TikTok n'a pas pu récupérer les photos (adresse d'AkilAI non vérifiée chez TikTok). Notre équipe est prévenue.", definitif: true },
  invalid_params: { message: "TikTok a refusé les paramètres de la publication.", definitif: true },
  file_format_check_failed: { message: "TikTok n'accepte pas le format du fichier (vidéo : MP4 ou MOV, H.264 conseillé ; photo : JPEG ou WEBP).", definitif: true },
  duration_check_failed: { message: "Durée de la vidéo refusée par TikTok pour ce compte.", definitif: true },
  frame_rate_check_failed: { message: "Fréquence d'images refusée par TikTok (23 à 60 images par seconde).", definitif: true },
  picture_size_check_failed: { message: "Dimensions refusées par TikTok (vidéo : 360 à 4 096 px de côté ; photo : 1080 × 1920 px au plus).", definitif: true },
  video_pull_failed: { message: "TikTok n'a pas pu récupérer la vidéo : nouvel essai automatique.", definitif: false },
  photo_pull_failed: { message: "TikTok n'a pas pu récupérer les photos : nouvel essai automatique.", definitif: false },
  publish_cancelled: { message: "La publication a été annulée dans TikTok.", definitif: true },
  auth_removed: { message: "L'accès d'AkilAI à ce compte TikTok a été retiré : reconnectez-le dans les Paramètres.", definitif: true },
  rate_limit_exceeded: { message: "TikTok limite le nombre de requêtes : nouvel essai automatique.", definitif: false },
  internal: { message: "TikTok a rencontré une erreur interne : nouvel essai automatique.", definitif: false },
};

export function traduireRaisonTiktok(raison: string | null | undefined): ErreurTraduite {
  const r = (raison ?? "").trim();
  const connu = TIKTOK[r];
  if (connu) return { code: `tiktok_${r}`.slice(0, 60), ...connu, reconnecter: r === "auth_removed" };
  // Motif inconnu : on le montre tel quel pour pouvoir le comprendre.
  return { code: r ? `tiktok_${r}`.slice(0, 60) : "tiktok_refus", message: r ? `TikTok a refusé la publication (motif : ${r.slice(0, 80)}).` : "TikTok a refusé la publication.", definitif: true };
}

export function traduireErreurTiktok(e: unknown): ErreurTraduite {
  if (!(e instanceof ErreurApi)) return TEMPORAIRE("TikTok");
  if (e.code === "access_token_invalid" || e.code === "scope_not_authorized" || estErreurAutorisation(e)) {
    return {
      code: "a_reconnecter",
      message:
        e.code === "scope_not_authorized"
          ? "Une autorisation TikTok nécessaire a été retirée : reconnectez le compte dans les Paramètres en acceptant toutes les autorisations."
          : "L'accès à ce compte TikTok n'est plus valable : reconnectez-le dans les Paramètres.",
      definitif: true,
      reconnecter: true,
    };
  }
  if (e.code && TIKTOK[e.code]) return traduireRaisonTiktok(e.code);
  if (e.statut === 429) return { code: "tiktok_limite", message: TIKTOK.rate_limit_exceeded.message, definitif: false };
  if (e.statut === 0 || e.statut >= 500) return TEMPORAIRE("TikTok");
  return { code: "tiktok_refus", message: "TikTok a refusé la publication.", definitif: true };
}

export function traduireErreurLinkedIn(e: unknown): ErreurTraduite {
  if (!(e instanceof ErreurApi)) return TEMPORAIRE("LinkedIn");
  if (e.statut === 401 || estErreurAutorisation(e)) {
    return { code: "a_reconnecter", message: "L'accès à ce compte LinkedIn n'est plus valable : reconnectez-le dans les Paramètres.", definitif: true, reconnecter: true };
  }
  const detail = (e.detail ?? "").toLowerCase();
  if (e.statut === 403) {
    return {
      code: "linkedin_droits",
      message: "LinkedIn refuse la publication : vérifiez que vous êtes toujours administrateur de cette page (ou que l'accès d'AkilAI est validé par LinkedIn).",
      definitif: true,
    };
  }
  if (e.statut === 422 && detail.includes("duplicate")) {
    return { code: "linkedin_doublon", message: "LinkedIn refuse une publication identique à une publication récente : modifiez le texte.", definitif: true };
  }
  if (e.statut === 400 || e.statut === 422) return { code: "linkedin_contenu", message: "LinkedIn a refusé le contenu de la publication (texte ou média).", definitif: true };
  if (e.statut === 429) return { code: "linkedin_limite", message: "LinkedIn limite le nombre de publications pour le moment : nouvel essai automatique.", definitif: false };
  if (e.statut === 0 || e.statut >= 500) return TEMPORAIRE("LinkedIn");
  return { code: "linkedin_refus", message: "LinkedIn a refusé la publication.", definitif: true };
}

export function traduireErreurYoutube(e: unknown): ErreurTraduite {
  if (!(e instanceof ErreurApi)) return TEMPORAIRE("YouTube");
  if (e.statut === 401 || estErreurAutorisation(e)) {
    return { code: "a_reconnecter", message: "L'accès à cette chaîne YouTube n'est plus valable : reconnectez-la dans les Paramètres.", definitif: true, reconnecter: true };
  }
  switch (e.code) {
    case "quotaExceeded":
    case "dailyLimitExceeded":
    case "uploadLimitExceeded":
    case "rateLimitExceeded":
      return { code: "youtube_quota", message: "Quota YouTube atteint : l'envoi reprendra automatiquement demain.", definitif: false, quota: true };
    case "youtubeSignupRequired":
      return { code: "youtube_sans_chaine", message: "Ce compte Google n'a pas de chaîne YouTube : créez-la sur YouTube puis reconnectez-la.", definitif: true };
    case "invalidTitle":
      return { code: "youtube_titre", message: "YouTube a refusé le titre (100 caractères au plus, sans « < » ni « > »).", definitif: true };
    case "invalidDescription":
      return { code: "youtube_description", message: "YouTube a refusé la description (5 000 caractères au plus, sans « < » ni « > »).", definitif: true };
    case "invalidTags":
      return { code: "youtube_mots_cles", message: "YouTube a refusé les mots-clés.", definitif: true };
    case "invalidPublishAt":
      return { code: "youtube_date", message: "YouTube a refusé la date de publication programmée.", definitif: true };
    case "mediaBodyRequired":
    case "invalidVideoMetadata":
      return { code: "youtube_video", message: "YouTube a refusé la vidéo ou ses informations.", definitif: true };
  }
  if (e.statut === 403) return { code: "youtube_interdit", message: "YouTube refuse l'envoi sur cette chaîne (chaîne restreinte ou autorisation insuffisante).", definitif: true };
  if (e.statut === 400) return { code: "youtube_refus", message: "YouTube a refusé la vidéo ou ses informations.", definitif: true };
  if (e.statut === 0 || e.statut >= 500 || e.statut === 429) return TEMPORAIRE("YouTube");
  return { code: "youtube_refus", message: "YouTube a refusé la publication.", definitif: true };
}

export function traduireErreurMiniature(e: unknown): string {
  if (e instanceof ErreurApi && e.statut === 403) {
    return "Vidéo publiée, mais YouTube a refusé la miniature : la chaîne doit être validée par téléphone pour utiliser des miniatures personnalisées.";
  }
  return "Vidéo publiée, mais la miniature n'a pas pu être envoyée.";
}
