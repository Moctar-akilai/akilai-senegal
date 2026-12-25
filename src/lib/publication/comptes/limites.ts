import type { IdFournisseur } from "./fournisseurs";

// ============================================================================
// Limites actuelles des accès aux réseaux, affichées sur les cartes des
// Paramètres et appliquées par les connecteurs. Elles dépendent de l'état des
// validations chez chaque réseau, signalé par des variables d'environnement
// serveur (« 1 » quand la validation est obtenue) :
// - TIKTOK_DIRECT_POST_AUDITE : audit « Direct Post » de la Content Posting API passé ;
// - YOUTUBE_OAUTH_VERIFIE : écran de consentement du projet « AkilAI
//   YouTube » publié et vérifié par Google ;
// - LINKEDIN_NIVEAU_STANDARD : Community Management API au niveau Standard.
// ============================================================================

const vrai = (v: string | undefined) => v === "1" || v === "true";

export const tiktokAudite = () => vrai(process.env.TIKTOK_DIRECT_POST_AUDITE);
// Tant que l'audit « Direct Post » n'est pas validé, TikTok n'accepte la
// publication directe qu'en « Moi uniquement » et sur un compte privé
// (erreur unaudited_client_can_only_post_to_private_accounts).
export const MESSAGE_TIKTOK_NON_AUDITE =
  "Tant que l'audit TikTok n'est pas validé, la publication directe n'est possible qu'en « Moi uniquement » (compte TikTok privé). Choisissez cette option ou le mode brouillon (envoi dans l'application TikTok).";

export const youtubeVerifie = () => vrai(process.env.YOUTUBE_OAUTH_VERIFIE);
export const linkedinStandard = () => vrai(process.env.LINKEDIN_NIVEAU_STANDARD);

export function limitesActuelles(fournisseur: IdFournisseur): string[] {
  switch (fournisseur) {
    case "linkedin":
      return [
        ...(linkedinStandard() ? [] : ["Accès LinkedIn en cours de validation : seuls les comptes de test d'AkilAI peuvent publier sur une page pour l'instant."]),
        "Statistiques relevées pour les publications de page (vues, réactions, commentaires, partages).",
      ];
    case "linkedin-profil":
      return ["LinkedIn ne donne pas les statistiques des publications d'un profil personnel."];
    case "tiktok":
      return tiktokAudite()
        ? ["Par défaut, la vidéo arrive en brouillon dans l'application TikTok : vous la finalisez et la publiez depuis l'app.", "Les statistiques des vidéos TikTok ne sont pas relevées par AkilAI."]
        : [
            "Par défaut, la vidéo arrive en brouillon dans l'application TikTok : vous la finalisez et la publiez depuis l'app.", "Les statistiques des vidéos TikTok ne sont pas relevées par AkilAI.",
            "Publication directe : visible par vous seul (« Moi uniquement ») et compte TikTok privé, tant que l'audit TikTok n'est pas validé.",
          ];
    case "youtube":
      return youtubeVerifie()
        ? ["Quota YouTube partagé : 100 envois de vidéos par jour pour tous les comptes AkilAI."]
        : [
            "Application YouTube en mode test : reconnexion nécessaire tous les 7 jours, et seuls les comptes Google ajoutés comme testeurs peuvent se connecter.",
            "Quota YouTube partagé : 100 envois de vidéos par jour pour tous les comptes AkilAI.",
          ];
  }
}
