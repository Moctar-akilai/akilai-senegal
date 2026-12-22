import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import { compteUber } from "./compte";

// ============================================================================
// Webhooks Uber Direct : /api/restaurant/livraison/uber/{établissement}
// (une adresse par établissement, déclarée par le restaurant dans
// direct.uber.com → Developer → Webhooks, événement « Delivery Status »).
// Doc Uber « Webhooks » :
//   1. en-tête x-uber-signature (ou x-postmates-signature pour
//      event.delivery_status) = HMAC-SHA256 hexadécimal du corps BRUT avec
//      la clé de signature du webhook (Webhook Signing Key) ; invalide ou
//      clé non configurée → 401 (Uber ne renvoie qu'après une erreur 5xx) ;
//   2. événement enregistré dans webhook_events (fournisseur uber_direct,
//      type livraison, identifiant = id « evt_… ») : un renvoi est ignoré ;
//   3. réponse 200 immédiate, traitement en arrière-plan, reprise par le job
//      existant (/api/whatsapp/reprise).
// Journaux : identifiants techniques seulement.
// ============================================================================

export function validerSignatureUber(corpsBrut: string, signature: string | null, cle: string | null | undefined) {
  if (!signature || !cle) return false;
  const attendu = createHmac("sha256", cle).update(corpsBrut, "utf8").digest("hex");
  const a = Buffer.from(attendu);
  const b = Buffer.from(signature.trim().toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

export type DependancesReceptionUber = {
  supabase: () => SupabaseClient;
  planifier: (tache: () => Promise<unknown>) => void;
  traiter: (evenementId: string) => Promise<unknown>;
  cle?: (supabase: SupabaseClient, etablissementId: string) => Promise<{ cle: string | null; compteId: string } | null>;
};

const dependancesParDefaut: DependancesReceptionUber = {
  supabase: () => createServiceClient(),
  planifier: (tache) => after(tache),
  traiter: (id) => traiterEvenementWebhook(id),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCEPTES = new Set(["event.delivery_status"]);

async function cleParDefaut(supabase: SupabaseClient, etablissementId: string) {
  const compte = await compteUber(supabase, etablissementId);
  return compte ? { cle: compte.identifiants.signing_key, compteId: compte.id } : null;
}

export async function recevoirWebhookUber(request: Request, etablissementId: string, depsPartielles: Partial<DependancesReceptionUber> = {}): Promise<Response> {
  const deps = { ...dependancesParDefaut, ...depsPartielles };
  if (!UUID.test(etablissementId)) return Response.json({ ok: false, error: "Introuvable." }, { status: 404 });
  const corpsBrut = await request.text().catch(() => null);
  if (corpsBrut === null || corpsBrut.length > 500_000) return Response.json({ ok: false, error: "Corps illisible." }, { status: 400 });
  const supabase = deps.supabase();
  const compte = await (deps.cle ?? cleParDefaut)(supabase, etablissementId);
  // Compte déconnecté : 200, rien à traiter (Uber ne réessaie pas).
  if (!compte) return Response.json({ ok: true });
  const signature = request.headers.get("x-uber-signature") ?? request.headers.get("x-postmates-signature");
  if (!validerSignatureUber(corpsBrut, signature, compte.cle)) {
    console.error("[uber-webhook] Signature invalide ou clé absente", { compte: compte.compteId });
    return Response.json({ ok: false, error: "Signature invalide." }, { status: 401 });
  }
  let corps: Record<string, unknown>;
  try {
    corps = JSON.parse(corpsBrut) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "JSON invalide." }, { status: 400 });
  }
  const id = typeof corps.id === "string" ? corps.id.slice(0, 120) : null;
  if (!id || !ACCEPTES.has(String(corps.kind))) {
    console.info("[uber-webhook] Événement ignoré", { type: String(corps.kind ?? "").slice(0, 40) });
    return Response.json({ ok: true });
  }
  const { data, error } = await supabase
    .from("webhook_events")
    .upsert(
      [{ fournisseur: "uber_direct", type_evenement: "livraison", identifiant_fournisseur: `uber:${id}`, compte_fournisseur: etablissementId, charge_utile: corps }],
      { onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true }
    )
    .select("id");
  if (error) {
    // 500 : Uber renverra l'événement.
    console.error("[uber-webhook] Enregistrement impossible", { code: error.code });
    return Response.json({ ok: false, error: "Enregistrement impossible." }, { status: 500 });
  }
  await supabase.from("restaurant_uber_direct").update({ dernier_webhook_le: new Date().toISOString() }).eq("id", compte.compteId);
  const nouveaux = ((data as { id: string }[] | null) ?? []).map((l) => l.id);
  if (nouveaux.length)
    deps.planifier(async () => {
      for (const n of nouveaux) await deps.traiter(n);
    });
  return Response.json({ ok: true });
}
