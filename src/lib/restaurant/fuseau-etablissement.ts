// ============================================================================
// Fuseau horaire d'un établissement (migration 066). Toutes les heures d'un
// établissement (messages au client, créneaux, horaires, pause, tâches
// automatiques, statistiques par jour, HubRise, Uber Direct, Stuart) passent
// par ce fuseau ; le fuseau du compte n'est qu'un repli (établissement
// introuvable ou valeur illisible).
// ============================================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { estFuseauIana } from "@/lib/fuseaux-iana";

export async function lireFuseauEtablissement(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string | null | undefined): Promise<string> {
  if (etablissementId) {
    const { data } = await supabase
      .from("restaurant_etablissements")
      .select("fuseau_horaire")
      .eq("id", etablissementId)
      .eq("gestionnaire_id", gestionnaireId)
      .maybeSingle();
    const f = (data as { fuseau_horaire?: unknown } | null)?.fuseau_horaire;
    if (estFuseauIana(f)) return f;
  }
  return lireFuseau(supabase, gestionnaireId);
}

// Fuseau d'une ligne d'établissement déjà lue (repli : compte).
export function fuseauDe(etab: { fuseau_horaire?: unknown } | null | undefined, repli: string): string {
  const f = etab?.fuseau_horaire;
  return estFuseauIana(f) ? f : repli;
}

// Fuseau commun à plusieurs établissements (statistiques, pages qui en
// montrent plusieurs) : le fuseau de l'établissement s'ils sont tous dans le
// même, sinon celui du premier.
export function fuseauCommun(etabs: { fuseau_horaire?: unknown }[], repli: string): string {
  const f = etabs.map((e) => fuseauDe(e, "")).filter(Boolean);
  return f[0] ?? repli;
}

// Fuseau d'une conversation : celui de l'établissement qui prend les
// commandes sur ce numéro WhatsApp (horaires, date du jour donnée à
// l'assistant), sinon celui du compte.
export async function fuseauConversation(
  supabase: SupabaseClient,
  gestionnaireId: string,
  conversation: { canal?: string | null; channel_account_id?: string | null },
  fuseauCompte: string
): Promise<string> {
  return (await etablissementConversation(supabase, gestionnaireId, conversation))?.fuseau ?? fuseauCompte;
}

// Établissement relié à une conversation (son numéro WhatsApp), ou null.
// Sert aussi aux rendez-vous pris par l'assistant (migration 067).
export async function etablissementConversation(
  supabase: SupabaseClient,
  gestionnaireId: string,
  conversation: { canal?: string | null; channel_account_id?: string | null }
): Promise<{ id: string; fuseau: string } | null> {
  if (conversation.canal !== "whatsapp" || !conversation.channel_account_id) return null;
  try {
    const { data } = await supabase
      .from("restaurant_etablissements")
      .select("id, fuseau_horaire")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("channel_account_id", conversation.channel_account_id)
      .order("position")
      .limit(1);
    const e = ((data ?? []) as { id: string; fuseau_horaire?: unknown }[])[0];
    return e && estFuseauIana(e.fuseau_horaire) ? { id: e.id, fuseau: e.fuseau_horaire } : null;
  } catch {
    return null;
  }
}
