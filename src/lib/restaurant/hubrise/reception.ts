import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";

// ============================================================================
// Callbacks HubRise : /api/hubrise/callback (un seul callback par connexion,
// la même adresse pour tous les établissements). Doc HubRise « Callbacks » :
//   1. en-tête X-HubRise-Hmac-SHA256 = HMAC-SHA256 (hexadécimal) du corps
//      brut avec le secret du client OAuth (HUBRISE_CLIENT_SECRET) ; invalide
//      → 401 ;
//   2. événement enregistré dans webhook_events (fournisseur hubrise, type
//      caisse, identifiant = id de l'événement HubRise) : un renvoi est ignoré
//      grâce à la contrainte unique ;
//   3. réponse 200 immédiate (HubRise attend 200-499 sous 20 s, sinon il
//      renvoie jusqu'à 6 fois) ; traitement en arrière-plan, reprise par le
//      job existant (/api/whatsapp/reprise).
// Journaux : identifiants techniques seulement.
// ============================================================================

export function validerSignatureHubrise(corpsBrut: string, signature: string | null, secret: string | undefined) {
  if (!signature || !secret) return false;
  const attendu = createHmac("sha256", secret).update(corpsBrut, "utf8").digest("hex");
  const a = Buffer.from(attendu);
  const b = Buffer.from(signature.trim().toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

export type DependancesReceptionHubrise = {
  supabase: () => SupabaseClient;
  planifier: (tache: () => Promise<unknown>) => void;
  traiter: (evenementId: string) => Promise<unknown>;
  secret?: string;
};

const dependancesParDefaut: DependancesReceptionHubrise = {
  supabase: () => createServiceClient(),
  planifier: (tache) => after(tache),
  traiter: (id) => traiterEvenementWebhook(id),
};

const RESSOURCES = new Set(["order", "catalog", "inventory", "location"]);

export async function recevoirCallbackHubrise(request: Request, depsPartielles: Partial<DependancesReceptionHubrise> = {}): Promise<Response> {
  const deps = { ...dependancesParDefaut, ...depsPartielles };
  const corpsBrut = await request.text().catch(() => null);
  if (corpsBrut === null) return Response.json({ ok: false, error: "Corps illisible." }, { status: 400 });
  if (!validerSignatureHubrise(corpsBrut, request.headers.get("x-hubrise-hmac-sha256"), deps.secret ?? process.env.HUBRISE_CLIENT_SECRET)) {
    console.error("[hubrise-callback] Signature invalide");
    return Response.json({ ok: false, error: "Signature invalide." }, { status: 401 });
  }
  let corps: Record<string, unknown>;
  try {
    corps = JSON.parse(corpsBrut) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "JSON invalide." }, { status: 400 });
  }
  const id = typeof corps.id === "string" ? corps.id : null;
  const location = typeof corps.location_id === "string" ? corps.location_id : null;
  if (!id || !RESSOURCES.has(String(corps.resource_type))) {
    console.info("[hubrise-callback] Événement ignoré", { ressource: String(corps.resource_type ?? "") });
    return Response.json({ ok: true });
  }
  const supabase = deps.supabase();
  const { data, error } = await supabase
    .from("webhook_events")
    .upsert(
      [{ fournisseur: "hubrise", type_evenement: "caisse", identifiant_fournisseur: `hubrise:${id}`, compte_fournisseur: location, charge_utile: corps }],
      { onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true }
    )
    .select("id");
  if (error) {
    // 500 : HubRise renverra l'événement.
    console.error("[hubrise-callback] Enregistrement impossible", { code: error.code });
    return Response.json({ ok: false, error: "Enregistrement impossible." }, { status: 500 });
  }
  const nouveaux = ((data as { id: string }[] | null) ?? []).map((l) => l.id);
  if (nouveaux.length) deps.planifier(async () => {
    for (const n of nouveaux) await deps.traiter(n);
  });
  return Response.json({ ok: true });
}
