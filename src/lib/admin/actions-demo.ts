import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { validerReglagesDemo } from "@/lib/restaurant/demo-commun";
import { purgerDemo } from "@/lib/restaurant/demo";

// ============================================================================
// Actions du backoffice pour le restaurant de démonstration (migration 081).
// Appelé par /api/admin/write après getAdminActuel() : le réglage
// « établissement de démonstration » n'est modifiable que d'ici (la base
// refuse toute modification venant d'un client).
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

const erreur = (message: string, status = 400) => NextResponse.json<Reponse>({ ok: false, error: message }, { status });
const ok = <T,>(data: T) => NextResponse.json<Reponse<T>>({ ok: true, data });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const estActionDemo = (action: string) => action.startsWith("demo.");

export async function traiterActionDemo(action: string, body: Record<string, unknown>, adminId: string, supabase: SupabaseClient): Promise<NextResponse> {
  switch (action) {
    case "demo.etablissement": {
      if (typeof body.etablissementId !== "string" || !UUID.test(body.etablissementId) || typeof body.actif !== "boolean") return erreur("Requête invalide.");
      const { data, error } = await supabase
        .from("restaurant_etablissements")
        .update({ demonstration: body.actif })
        .eq("id", body.etablissementId)
        .select("id, gestionnaire_id, demonstration")
        .maybeSingle();
      if (error || !data) {
        console.error("[demo] Réglage de démonstration non enregistré", { code: error?.code });
        return erreur("Enregistrement impossible.", 500);
      }
      const e = data as { id: string; gestionnaire_id: string; demonstration: boolean };
      // Journal du backoffice (compte de l'administrateur) : jamais affiché
      // dans le dashboard du client.
      await supabase.from("journal_activite").insert({
        gestionnaire_id: adminId,
        utilisateur_id: adminId,
        role: "administrateur",
        action: e.demonstration ? "restaurant.demonstration_activee" : "restaurant.demonstration_desactivee",
        cible_type: "restaurant_etablissement",
        cible_id: e.id,
      });
      return ok({ demonstration: e.demonstration });
    }
    case "demo.reglages": {
      const v = validerReglagesDemo((body.reglages ?? {}) as Record<string, unknown>);
      if ("erreur" in v) return erreur(v.erreur);
      const { error } = await supabase.from("demo_reglages").update({ ...v.ok, updated_at: new Date().toISOString(), updated_by: adminId }).eq("id", true);
      if (error) return erreur("Enregistrement impossible.", 500);
      return ok(undefined);
    }
    case "demo.purgeABlanc": {
      // Exécution à blanc : rien n'est supprimé. Sans établissement de
      // démonstration actif, « comme si » ceux choisis l'étaient.
      const simules = Array.isArray(body.etablissements) ? (body.etablissements as unknown[]).filter((x): x is string => typeof x === "string" && UUID.test(x)).slice(0, 20) : [];
      try {
        const bilan = await purgerDemo(supabase, simules.length ? { etablissementsSimules: simules } : { aBlanc: true });
        return ok(bilan);
      } catch (e) {
        console.error("[demo] Exécution à blanc impossible", { erreur: (e as Error)?.name });
        return erreur("Exécution à blanc impossible.", 500);
      }
    }
    default:
      return erreur("Action inconnue.");
  }
}
