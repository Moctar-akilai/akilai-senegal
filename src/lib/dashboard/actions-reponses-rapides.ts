import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_REPONSES_RAPIDES, validerReponseRapide } from "@/lib/boite/reponses-rapides-commun";

// ============================================================================
// Réponses rapides (migration 040) : reponseRapide.creer / modifier /
// supprimer, toujours sur les lignes du compte de la session.
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

export function estActionReponseRapide(action: string) {
  return action.startsWith("reponseRapide.");
}

export async function traiterActionReponseRapide(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient) {
  if (action === "reponseRapide.supprimer") {
    if (typeof body.id !== "string") return erreur("Requête invalide.");
    const { error } = await supabase.from("reponses_rapides").delete().eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
    if (error) {
      console.error("[reponses-rapides] Suppression impossible", { code: error.code });
      return erreur("Suppression impossible pour le moment.", 500);
    }
    return NextResponse.json<Reponse>({ ok: true, data: undefined });
  }

  if (action !== "reponseRapide.creer" && action !== "reponseRapide.modifier") return erreur("Action inconnue.");
  const v = validerReponseRapide(body);
  if (!v.ok) return erreur(v.erreur);

  if (action === "reponseRapide.creer") {
    const { count } = await supabase.from("reponses_rapides").select("id", { count: "exact", head: true }).eq("gestionnaire_id", gestionnaireId);
    if ((count ?? 0) >= MAX_REPONSES_RAPIDES) return erreur(`${MAX_REPONSES_RAPIDES} réponses rapides au plus.`);
    const { data, error } = await supabase
      .from("reponses_rapides")
      .insert({ gestionnaire_id: gestionnaireId, raccourci: v.raccourci, contenu: v.contenu })
      .select("id")
      .single();
    if (error?.code === "23505") return erreur(`Le raccourci « /${v.raccourci} » existe déjà.`, 409);
    if (error || !data) {
      console.error("[reponses-rapides] Création impossible", { code: error?.code });
      return erreur("Enregistrement impossible pour le moment.", 500);
    }
    return NextResponse.json<Reponse<{ id: string }>>({ ok: true, data: { id: data.id as string } });
  }

  if (typeof body.id !== "string") return erreur("Requête invalide.");
  const { data, error } = await supabase
    .from("reponses_rapides")
    .update({ raccourci: v.raccourci, contenu: v.contenu, updated_at: new Date().toISOString() })
    .eq("id", body.id)
    .eq("gestionnaire_id", gestionnaireId)
    .select("id")
    .maybeSingle();
  if (error?.code === "23505") return erreur(`Le raccourci « /${v.raccourci} » existe déjà.`, 409);
  if (error) {
    console.error("[reponses-rapides] Modification impossible", { code: error.code });
    return erreur("Enregistrement impossible pour le moment.", 500);
  }
  if (!data) return erreur("Réponse rapide introuvable.", 404);
  return NextResponse.json<Reponse>({ ok: true, data: undefined });
}
