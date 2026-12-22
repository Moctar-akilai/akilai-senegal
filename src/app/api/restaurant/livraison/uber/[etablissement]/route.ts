import type { NextRequest } from "next/server";
import { recevoirWebhookUber } from "@/lib/restaurant/uber/reception";

// Webhooks Uber Direct (statuts des courses) d'un établissement. Signature
// vérifiée avec la clé de signature de CE compte, événement enregistré dans
// webhook_events, 200 immédiat, traitement en arrière-plan.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ etablissement: string }> }) {
  const { etablissement } = await params;
  return recevoirWebhookUber(request, etablissement);
}
