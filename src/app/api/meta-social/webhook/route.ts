import type { NextRequest } from "next/server";
import { recevoirWebhookSocial, verifierAbonnementSocial } from "@/lib/meta-social/reception";

// Webhooks de l'app Meta n° 2 « AkilAI Social » (Pages : Messenger et
// commentaires ; Instagram : Direct et commentaires). GET : validation
// (hub.verify_token = META_WEBHOOK_VERIFY_TOKEN). POST : signature
// X-Hub-Signature-256 vérifiée avec META_SOCIAL_APP_SECRET, événements
// enregistrés, 200 immédiat, traitement en arrière-plan. L'app WhatsApp garde
// sa propre route : /api/meta/webhook.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return verifierAbonnementSocial(new URL(request.url));
}

export async function POST(request: NextRequest) {
  return recevoirWebhookSocial(request);
}
