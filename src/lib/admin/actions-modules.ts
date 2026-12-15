import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { estModule, MODULES } from "@/lib/publication/modules";

// ============================================================================
// Actions du backoffice : modules à la carte par compte, compte de test et
// simulation des connecteurs de publication (migration 033). Appelé par
// /api/admin/write après getAdminActuel(). La simulation ne peut être activée
// que sur un compte admin ou de test (revérifié aussi au moment de publier).
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

export function estActionModules(action: string) {
  return action.startsWith("modules.");
}

const estId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

export async function traiterActionModules(action: string, body: Record<string, unknown>, adminId: string, supabase: SupabaseClient): Promise<NextResponse> {
  if (!estId(body.gestionnaireId)) return erreur("Compte invalide.");
  const g = body.gestionnaireId;
  const { data: profil } = await supabase.from("profils").select("id, est_admin, compte_test").eq("id", g).maybeSingle();
  if (!profil) return erreur("Compte introuvable.", 404);

  switch (action) {
    case "modules.set": {
      if (!Array.isArray(body.modules) || !body.modules.every(estModule)) return erreur(`Modules possibles : ${MODULES.join(", ")}.`);
      const { error } = await supabase
        .from("parametres_compte")
        .update({ modules_actifs: [...new Set(body.modules as string[])] })
        .eq("gestionnaire_id", g);
      if (error) return erreur("Enregistrement impossible.", 500);
      console.info("[admin] Modules modifiés", { compte: g, admin: adminId });
      return ok(undefined);
    }
    case "modules.setCompteTest": {
      if (typeof body.actif !== "boolean") return erreur("Valeur invalide.");
      const { error } = await supabase.from("profils").update({ compte_test: body.actif }).eq("id", g);
      if (error) return erreur("Enregistrement impossible.", 500);
      // Un compte qui n'est plus de test perd la simulation.
      if (!body.actif && !profil.est_admin) {
        await supabase.from("parametres_compte").update({ publication_simulation: false }).eq("gestionnaire_id", g);
      }
      return ok(undefined);
    }
    case "modules.setSimulation": {
      if (typeof body.actif !== "boolean") return erreur("Valeur invalide.");
      if (body.actif && !profil.est_admin && !profil.compte_test) {
        return erreur("La simulation est réservée aux comptes admin et de test : marquez d'abord ce compte comme compte de test.", 409);
      }
      const { error } = await supabase.from("parametres_compte").update({ publication_simulation: body.actif }).eq("gestionnaire_id", g);
      if (error) return erreur("Enregistrement impossible.", 500);
      return ok(undefined);
    }
    default:
      return erreur("Action inconnue.");
  }
}
