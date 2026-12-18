// ============================================================================
// Vidéo déjà envoyée à YouTube : AkilAI ne demande pas l'autorisation de
// supprimer ou de modifier une vidéo YouTube (scopes youtube.upload et
// youtube.readonly seulement). Dès que l'envoi est terminé, la publication
// est verrouillée dans AkilAI ; l'entreprise agit dans YouTube Studio.
// Avant l'envoi, l'annulation reste libre. Sans dépendance serveur.
// ============================================================================

export const MESSAGE_YOUTUBE_ENVOYEE =
  "Cette vidéo est déjà envoyée à YouTube. Pour l'annuler, passez-la en privé ou supprimez-la dans YouTube Studio.";

// Envoi en train de se faire pendant ce passage du planificateur : on attend
// sa fin (la vidéo sera alors chez YouTube, ou pas encore).
export const MESSAGE_ENVOI_YOUTUBE_EN_COURS =
  "La vidéo est en cours d'envoi vers YouTube : réessayez dans une minute.";

export function lienYoutubeStudio(videoId: string): string {
  return `https://studio.youtube.com/video/${encodeURIComponent(videoId)}/edit`;
}
