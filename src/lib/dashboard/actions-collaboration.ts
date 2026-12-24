import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireDescriptionCollaboration, MAX_DESCRIPTION_COLLABORATION } from "@/lib/assistant/collaboration-commun";

// ============================================================================
// Collaboration entre assistants (migration 069) :
// - collaboration.enregistrer : { actif, assistants: [{ id, participe,
//   description }] } ; option du compte (parametres_compte) et participation
//   de chaque assistant (automatisations), toujours sur les lignes du compte.
// ============================================================================

type Reponse = { ok: true; data: undefined } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

export function estActionCollaboration(action: string) {
  return action.startsWith("collaboration.");
}

export async function traiterActionCollaboration(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient) {
  if (action !== "collaboration.enregistrer") return erreur("Action inconnue.");
  if (typeof body.actif !== "boolean" || !Array.isArray(body.assistants) || body.assistants.length > 100) return erreur("Requête invalide.");
  const lignes: { id: string; participe: boolean; description: string | null }[] = [];
  for (const brut of body.assistants as unknown[]) {
    const a = (brut ?? {}) as Record<string, unknown>;
    const description = lireDescriptionCollaboration(a.description);
    if (typeof a.id !== "string" || typeof a.participe !== "boolean" || description === undefined)
      return erreur(`Chaque assistant : une phrase de ${MAX_DESCRIPTION_COLLABORATION} caractères au plus.`);
    lignes.push({ id: a.id, participe: a.participe, description });
  }
  // Appartenance : seuls les assistants du compte.
  const ids = lignes.map((l) => l.id);
  if (ids.length) {
    const { data } = await supabase.from("automatisations").select("id").eq("gestionnaire_id", gestionnaireId).in("id", ids);
    if ((data ?? []).length !== new Set(ids).size) return erreur("Assistant introuvable.", 404);
  }
  const { error } = await supabase.from("parametres_compte").update({ collaboration_assistants: body.actif }).eq("gestionnaire_id", gestionnaireId);
  if (error) {
    console.error("[collaboration] Option non enregistrée", { code: error.code });
    return erreur("Enregistrement impossible pour le moment.", 500);
  }
  for (const l of lignes) {
    const { error: err } = await supabase
      .from("automatisations")
      .update({ collaboration_active: l.participe, collaboration_description: l.description })
      .eq("id", l.id)
      .eq("gestionnaire_id", gestionnaireId);
    if (err) {
      console.error("[collaboration] Participation non enregistrée", { code: err.code });
      return erreur("Enregistrement impossible pour le moment.", 500);
    }
  }
  return NextResponse.json<Reponse>({ ok: true, data: undefined });
}
