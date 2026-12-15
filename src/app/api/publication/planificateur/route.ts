import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterPublications } from "@/lib/publication/planificateur";

// Planificateur des publications (migration 033). Appelé chaque minute par
// pg_cron + pg_net (job « akilai-publications »), seulement quand
// publications_a_traiter() le signale.
//
// Authentification : identique à /api/whatsapp/campagnes (« Authorization:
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
    console.error("[publication] Vérification du secret impossible", { code: error.code });
    return false;
  }
  return data === true;
}

async function traiter(request: NextRequest) {
  const supabase = createServiceClient();
  if (!(await estAutorise(request, supabase))) {
    return NextResponse.json({ ok: false, error: "Non autorisé." }, { status: 401 });
  }
  try {
    const bilan = await traiterPublications(supabase);
    if (Object.values(bilan).some((n) => n > 0)) console.info("[publication] Bilan du planificateur", bilan);
    return NextResponse.json({ ok: true, data: bilan });
  } catch (erreur) {
    console.error("[publication] Planificateur impossible", { erreur: (erreur as Error).name });
    return NextResponse.json({ ok: false, error: "Erreur du planificateur." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return traiter(request);
}

export async function GET(request: NextRequest) {
  return traiter(request);
}
