import type { NextRequest } from "next/server";
import { recevoirWebhookTwilio } from "@/lib/whatsapp/reception";

// Webhook Twilio des messages WhatsApp entrants (et des échos de
// coexistence). Signature vérifiée, événement enregistré, 200 immédiat,
// traitement en arrière-plan : voir src/lib/whatsapp/reception.ts.
export const runtime = "nodejs";
// Laisse au traitement en arrière-plan (after) le temps d'une transcription
// Whisper + d'une réponse GPT-4o avec outils + de l'envoi Twilio.
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return recevoirWebhookTwilio(request);
}
