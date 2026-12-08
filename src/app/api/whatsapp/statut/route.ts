import type { NextRequest } from "next/server";
import { recevoirWebhookTwilio } from "@/lib/whatsapp/reception";

// Rappels de statut Twilio (StatusCallback des messages envoyés par
// src/lib/whatsapp/envoi.ts) : queued, sent, delivered, read, failed…
// Même chaîne que le webhook entrant (signature, file d'attente, 200
// immédiat) ; un rappel de statut ne déclenche jamais de réponse de l'IA.
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  return recevoirWebhookTwilio(request);
}
