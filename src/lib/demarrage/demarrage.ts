import type { SupabaseClient } from "@supabase/supabase-js";
import { etatDemarrage, type EtatDemarrage, type FaitsDemarrage, type OptionsDemarrage } from "./demarrage-commun";

// Canaux de messages et réseaux de publication (channel_accounts.canal).
const CANAUX_MESSAGES = ["whatsapp", "facebook", "instagram"];
const RESEAUX_SOCIAUX = ["facebook", "instagram", "linkedin", "tiktok", "youtube"];
// Publication programmée au moins une fois (le brouillon ne compte pas).
const STATUTS_PROGRAMMEE = ["a_valider", "planifie", "en_cours", "publie", "attente_confirmation"];

// Lit les faits du démarrage guidé pour un compte (toujours filtré par
// gestionnaire_id). Une ligne suffit : on ne vérifie que l'existence.
export async function lireFaitsDemarrage(supabase: SupabaseClient, gestionnaireId: string): Promise<FaitsDemarrage> {
  const [comptes, assistants, reponseIa, publications, parametres] = await Promise.all([
    supabase
      .from("channel_accounts")
      .select("canal")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("statut", "en_ligne")
      .eq("numero_interne", false),
    supabase.from("automatisations").select("id, prompt").eq("gestionnaire_id", gestionnaireId).order("created_at", { ascending: true }),
    supabase.from("messages").select("id").eq("gestionnaire_id", gestionnaireId).eq("auteur", "ia").limit(1),
    supabase.from("publications").select("id").eq("gestionnaire_id", gestionnaireId).in("statut", STATUTS_PROGRAMMEE).limit(1),
    supabase.from("parametres_compte").select("fuseau_confirme_le").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
  ]);
  const canaux = new Set((comptes.data ?? []).map((c: { canal: string }) => c.canal));
  const listeAssistants = (assistants.data ?? []) as { id: string; prompt: string | null }[];
  return {
    fuseauConfirme: !!(parametres.data as { fuseau_confirme_le?: string | null } | null)?.fuseau_confirme_le,
    canalMessagesConnecte: CANAUX_MESSAGES.some((c) => canaux.has(c)),
    consignesRenseignees: listeAssistants.some((a) => (a.prompt ?? "").trim().length > 0),
    reponseIaRecue: (reponseIa.data ?? []).length > 0,
    reseauSocialConnecte: RESEAUX_SOCIAUX.some((c) => canaux.has(c)),
    publicationProgrammee: (publications.data ?? []).length > 0,
    assistantId: listeAssistants[0]?.id ?? null,
  };
}

export async function lireEtatDemarrage(supabase: SupabaseClient, gestionnaireId: string, modules: readonly string[], options: OptionsDemarrage = {}): Promise<EtatDemarrage> {
  const [faits, { data: profil }] = await Promise.all([
    lireFaitsDemarrage(supabase, gestionnaireId),
    supabase.from("profils_entreprise").select("demarrage_masque_le, demarrage_termine_vu_le").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
  ]);
  const p = profil as { demarrage_masque_le: string | null; demarrage_termine_vu_le: string | null } | null;
  return etatDemarrage(faits, modules, { masqueLe: p?.demarrage_masque_le ?? null, termineVuLe: p?.demarrage_termine_vu_le ?? null }, options);
}
