import type { NextRequest } from "next/server";
import { recevoirWebhookMeta, verifierAbonnementMeta } from "@/lib/whatsapp/meta-reception";

// Webhooks Meta de l'app WhatsApp d'AkilAI (coexistence : échos, historique,
// contacts, changements de compte). GET : validation du point d'entrée
// (hub.verify_token = META_WEBHOOK_VERIFY_TOKEN). POST : signature
// X-Hub-Signature-256 vérifiée, événements enregistrés, 200 immédiat,
// traitement en arrière-plan. Voir src/lib/whatsapp/meta-reception.ts.
export const runtime = "nodejs";
// Un webhook « history » peut décrire des milliers de messages.
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return verifierAbonnementMeta(new URL(request.url));
}

export async function POST(request: NextRequest) {
  return recevoirWebhookMeta(request);
}
