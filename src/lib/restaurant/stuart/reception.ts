import { createHash, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import { compteStuart } from "./compte";
import { ENTETE_WEBHOOK_STUART, SUJETS_WEBHOOK_STUART } from "./stuart-commun";

// ============================================================================
// Webhooks Stuart : /api/restaurant/livraison/stuart/{établissement} (une
// adresse par établissement, déclarée par AkilAI à la connexion). Doc
// Stuart « Webhook subscriptions » :
//   1. l'authenticité repose sur la clé partagée envoyée par Stuart dans
//      l'en-tête choisi à l'abonnement (X-Akilai-Webhook-Key), comparée en
//      temps constant ; absente ou différente → 401 ;
//   2. événement v3 enregistré dans webhook_events (fournisseur stuart, type
//      livraison, identifiant = event_id, gardé à chaque renvoi) : un renvoi
//      est ignoré ;
//   3. réponse 200 immédiate, traitement en arrière-plan, reprise par le job
//      existant (/api/whatsapp/reprise). Stuart renvoie jusqu'à 5 fois un
//      événement non accepté.
// Les adresses IP sources ne sont pas filtrées (la doc les présente comme un
// complément de la clé). Journaux : identifiants techniques seulement.
// ============================================================================

// Comparaison en temps constant (empreintes de même longueur).
export function cleWebhookStuartValide(recue: string | null, attendue: string | null | undefined) {
  if (!recue || !attendue) return false;
  const a = createHash("sha256").update(attendue, "utf8").digest();
  const b = createHash("sha256").update(recue.trim(), "utf8").digest();
  return timingSafeEqual(a, b);
}

export type DependancesReceptionStuart = {
  supabase: () => SupabaseClient;
  planifier: (tache: () => Promise<unknown>) => void;
  traiter: (evenementId: string) => Promise<unknown>;
  cle?: (supabase: SupabaseClient, etablissementId: string) => Promise<{ cle: string | null; compteId: string } | null>;
};

const dependancesParDefaut: DependancesReceptionStuart = {
  supabase: () => createServiceClient(),
  planifier: (tache) => after(tache),
  traiter: (id) => traiterEvenementWebhook(id),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUJETS = new Set<string>(SUJETS_WEBHOOK_STUART);

async function cleParDefaut(supabase: SupabaseClient, etablissementId: string) {
  const compte = await compteStuart(supabase, etablissementId);
  return compte ? { cle: compte.webhook_cle, compteId: compte.id } : null;
}

export async function recevoirWebhookStuart(request: Request, etablissementId: string, depsPartielles: Partial<DependancesReceptionStuart> = {}): Promise<Response> {
  const deps = { ...dependancesParDefaut, ...depsPartielles };
  if (!UUID.test(etablissementId)) return Response.json({ ok: false, error: "Introuvable." }, { status: 404 });
  const corpsBrut = await request.text().catch(() => null);
  if (corpsBrut === null || corpsBrut.length > 500_000) return Response.json({ ok: false, error: "Corps illisible." }, { status: 400 });
  const supabase = deps.supabase();
  const compte = await (deps.cle ?? cleParDefaut)(supabase, etablissementId);
  // Compte déconnecté : 200, rien à traiter.
  if (!compte) return Response.json({ ok: true });
  if (!cleWebhookStuartValide(request.headers.get(ENTETE_WEBHOOK_STUART), compte.cle)) {
    console.error("[stuart-webhook] Clé absente ou invalide", { compte: compte.compteId });
    return Response.json({ ok: false, error: "Authentification invalide." }, { status: 401 });
  }
  let corps: Record<string, unknown>;
  try {
    corps = JSON.parse(corpsBrut) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "JSON invalide." }, { status: 400 });
  }
  const id = typeof corps.event_id === "string" ? corps.event_id.slice(0, 120) : null;
  if (corps.version !== "v3" || !id || !SUJETS.has(String(corps.topic))) {
    console.info("[stuart-webhook] Événement ignoré", { sujet: String(corps.topic ?? "").slice(0, 40) });
    return Response.json({ ok: true });
  }
  const { data, error } = await supabase
    .from("webhook_events")
    .upsert(
      [{ fournisseur: "stuart", type_evenement: "livraison", identifiant_fournisseur: `stuart:${id}`, compte_fournisseur: etablissementId, charge_utile: corps }],
      { onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true }
    )
    .select("id");
  if (error) {
    // 500 : Stuart renverra l'événement.
    console.error("[stuart-webhook] Enregistrement impossible", { code: error.code });
    return Response.json({ ok: false, error: "Enregistrement impossible." }, { status: 500 });
  }
  await supabase.from("restaurant_stuart").update({ dernier_webhook_le: new Date().toISOString() }).eq("id", compte.compteId);
  const nouveaux = ((data as { id: string }[] | null) ?? []).map((l) => l.id);
  if (nouveaux.length)
    deps.planifier(async () => {
      for (const n of nouveaux) await deps.traiter(n);
    });
  return Response.json({ ok: true });
}
