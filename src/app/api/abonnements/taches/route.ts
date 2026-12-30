import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterTachesAbonnements } from "@/lib/abonnements/factures";

// Tâche horaire « akilai-abonnements » (pg_cron, migration 079) : facture du
// mois (brouillon ou émise), relances et restriction progressive.
// Authentification : même secret que la reprise (Vault), ou CRON_SECRET.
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
    console.error("[abonnements] Vérification du secret impossible", { code: error.code });
    return false;
  }
  return data === true;
}

async function traiter(request: NextRequest) {
  const supabase = createServiceClient();
  if (!(await estAutorise(request, supabase))) return NextResponse.json({ ok: false, error: "Non autorisé" }, { status: 401 });
  try {
    const bilan = await traiterTachesAbonnements(supabase);
    console.info("[abonnements] Tâche horaire", bilan);
    return NextResponse.json({ ok: true, data: bilan });
  } catch (erreur) {
    console.error("[abonnements] Tâche horaire en échec", { erreur: (erreur as Error)?.message });
    return NextResponse.json({ ok: false, error: "Erreur interne" }, { status: 500 });
  }
}

export const POST = traiter;
export const GET = traiter;
