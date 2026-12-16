import type { SupabaseClient } from "@supabase/supabase-js";
import { lireInfosCreateurTiktok, type InfosCreateurTiktok } from "@/lib/publication/comptes/fournisseurs";
import { ErreurCompte, jetonValide, lireComptePublication } from "@/lib/publication/comptes/comptes";
import { ErreurApi } from "@/lib/publication/comptes/http";
import { traduireRaisonTiktok } from "@/lib/canaux/publication/reel/erreurs";

// ============================================================================
// Publication directe TikTok : réglages du compte de destination
// (creator_info) relus au moment où la personne envoie ou valide la
// publication, comme l'exigent les règles d'interface de TikTok (Content
// Sharing Guidelines) : si TikTok indique que le compte ne peut pas publier
// pour l'instant, l'envoi est arrêté avec un message clair.
// ============================================================================

// Codes de creator_info/query signifiant « ce compte ne peut pas publier
// pour le moment » (réponse 200 volontaire, doc Query Creator Info).
export const CODES_BLOCAGE_TIKTOK = ["spam_risk_too_many_posts", "spam_risk_user_banned_from_posting", "reached_active_user_cap"];

export function messageBlocageTiktok(code: string) {
  return `TikTok indique que ce compte ne peut pas publier pour le moment. ${traduireRaisonTiktok(code).message}`;
}

export type LecteurCreateurTiktok = (supabase: SupabaseClient, gestionnaireId: string, compteId: string) => Promise<InfosCreateurTiktok>;

export const lireCreateurTiktok: LecteurCreateurTiktok = async (supabase, gestionnaireId, compteId) => {
  const compte = await lireComptePublication(supabase, gestionnaireId, compteId);
  if (!compte || compte.canal !== "tiktok") throw new ErreurCompte("Compte TikTok introuvable.", 404);
  return lireInfosCreateurTiktok(await jetonValide(supabase, compte));
};

// Message à montrer quand creator_info n'a pas pu être lu.
export function messageErreurCreateurTiktok(e: unknown): { message: string; statut: number } {
  if (e instanceof ErreurCompte) return { message: e.message, statut: e.statut };
  if (e instanceof ErreurApi && e.code && CODES_BLOCAGE_TIKTOK.includes(e.code)) return { message: messageBlocageTiktok(e.code), statut: 409 };
  if (e instanceof ErreurApi && e.code === "spam_risk_too_many_pending_share") {
    return { message: "TikTok refuse pour le moment : trop de publications en attente sur ce compte (5 par 24 h). Finalisez-les dans l'application TikTok.", statut: 429 };
  }
  return { message: "TikTok ne répond pas pour le moment : impossible de vérifier le compte. Réessayez dans quelques minutes.", statut: 503 };
}
