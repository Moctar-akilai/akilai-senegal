import type { NextRequest } from "next/server";
import { recevoirCallbackHubrise } from "@/lib/restaurant/hubrise/reception";

// Callbacks HubRise (commandes AkilAI modifiées dans la caisse, catalogue,
// inventaire). Signature X-HubRise-Hmac-SHA256 vérifiée, événement enregistré
// dans webhook_events, 200 immédiat, traitement en arrière-plan.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return recevoirCallbackHubrise(request);
}
