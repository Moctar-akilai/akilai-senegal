import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { purgerDemo } from "@/lib/restaurant/demo";

// Purge quotidienne des données des visiteurs du restaurant de démonstration
// (pg_cron « akilai-demo-purge », migration 081). À blanc tant que
// demo_reglages.purge_active est faux : rien n'est supprimé, le bilan est
// gardé dans demo_purges et affiché dans /admin/demonstration. Même secret
// que la reprise (verifier_secret_reprise_webhooks) ou CRON_SECRET.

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
  if (error) return false;
  return data === true;
}

async function traiter(request: NextRequest) {
  const supabase = createServiceClient();
  if (!(await estAutorise(request, supabase))) return NextResponse.json({ ok: false, error: "Non autorisé" }, { status: 401 });
  try {
    const bilan = await purgerDemo(supabase);
    return NextResponse.json({ ok: true, data: bilan });
  } catch (erreur) {
    console.error("[demo] Purge impossible", { erreur: (erreur as Error)?.name });
    await supabase.from("demo_purges").insert({ a_blanc: true, avant: new Date().toISOString(), erreur: (erreur as Error)?.name ?? "Erreur" }).then(() => undefined, () => undefined);
    return NextResponse.json({ ok: false, error: "Erreur" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return traiter(request);
}

export async function GET(request: NextRequest) {
  return traiter(request);
}
