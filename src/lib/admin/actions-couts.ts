import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { validerTarifs } from "@/lib/couts/couts-commandes-commun";

// ============================================================================
// Actions du backoffice pour les tarifs des coûts réels (migration 077).
// Appelé par /api/admin/write après getAdminActuel().
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

const erreur = (message: string, status = 400) => NextResponse.json<Reponse>({ ok: false, error: message }, { status });
const ok = <T,>(data: T) => NextResponse.json<Reponse<T>>({ ok: true, data });

export const estActionCouts = (action: string) => action.startsWith("coutsReels.");

export async function traiterActionCouts(action: string, body: Record<string, unknown>, adminId: string, supabase: SupabaseClient): Promise<NextResponse> {
  if (action !== "coutsReels.tarifs") return erreur("Action inconnue.");
  const v = validerTarifs((body.tarifs ?? {}) as Record<string, unknown>);
  if ("erreur" in v) return erreur(v.erreur);
  const { error } = await supabase
    .from("tarifs_couts_reels")
    .update({ ...v.ok, updated_at: new Date().toISOString(), updated_by: adminId })
    .eq("id", true);
  if (error) {
    console.error("[couts] Enregistrement des tarifs impossible", error.message);
    return erreur("Enregistrement impossible.", 500);
  }
  return ok(undefined);
}
