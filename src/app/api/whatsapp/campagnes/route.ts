import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterCampagnes } from "@/lib/campagnes/campagnes";
import { traiterRappels } from "@/lib/automatiques/rappels";

// Envoi progressif des campagnes WhatsApp et des rappels de rendez-vous
// (migration 031). Appelée chaque minute par pg_cron + pg_net (job
// « akilai-campagnes »), uniquement quand campagnes_a_traiter() le signale.
//
// Authentification : identique à /api/whatsapp/reprise (« Authorization:
// Bearer <secret> », secret du Vault vérifié par la base, ou CRON_SECRET).
export const runtime = "nodejs";
export const maxDuration = 60;

function egaliteConstante(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

async function estAutorise(request: NextRequest, supabase: ReturnType<typeof createServiceClient>) {
  const entete = request.headers.get("authorization") ?? "";
  const secret = entete.startsWith("Bearer ") ? entete.slice("Bearer ".length).trim() : "";
  if (!secret) return false;
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && egaliteConstante(secret, cronSecret)) return true;
  const { data, error } = await supabase.rpc("verifier_secret_reprise_webhooks", { p_secret: secret });
  if (error) {
    console.error("[campagnes] Vérification du secret impossible", { code: error.code });
    return false;
  }
  return data === true;
}

async function traiter(request: NextRequest) {
  const supabase = createServiceClient();
  if (!(await estAutorise(request, supabase))) {
    return NextResponse.json({ ok: false, error: "Non autorisé." }, { status: 401 });
  }

  let rappels = null;
  try {
    rappels = await traiterRappels(supabase);
  } catch (erreur) {
    console.error("[campagnes] Traitement des rappels impossible", { erreur: (erreur as Error).name });
  }
  let campagnes = null;
  try {
    campagnes = await traiterCampagnes(supabase);
  } catch (erreur) {
    console.error("[campagnes] Traitement des campagnes impossible", { erreur: (erreur as Error).name });
  }

  const resume = { campagnes, rappels };
  const actif =
    (campagnes && Object.values(campagnes).some((v) => v > 0)) || (rappels && Object.values(rappels).some((v) => v > 0));
  if (actif) console.info("[campagnes] Bilan", resume);
  return NextResponse.json({ ok: true, data: resume });
}

export async function POST(request: NextRequest) {
  return traiter(request);
}

export async function GET(request: NextRequest) {
  return traiter(request);
}
