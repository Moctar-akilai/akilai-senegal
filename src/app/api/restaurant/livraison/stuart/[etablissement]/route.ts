import type { NextRequest } from "next/server";
import { recevoirWebhookStuart } from "@/lib/restaurant/stuart/reception";

// Webhooks Stuart (statuts des courses, v3) d'un établissement. Clé
// partagée vérifiée (en-tête X-Akilai-Webhook-Key de CE compte), événement
// enregistré dans webhook_events, 200 immédiat, traitement en arrière-plan.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ etablissement: string }> }) {
  const { etablissement } = await params;
  return recevoirWebhookStuart(request, etablissement);
}
