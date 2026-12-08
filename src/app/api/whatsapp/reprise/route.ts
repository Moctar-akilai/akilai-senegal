import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterEvenementWebhook, MAX_TENTATIVES } from "@/lib/whatsapp/traitement";
import { dependancesConnexionParDefaut, suivreConnexionsEnCours } from "@/lib/whatsapp/connexion";

// Reprise des événements webhook restés en « recu » ou en « echec »
// (3 tentatives au plus). Appelée toutes les 2 minutes par pg_cron + pg_net
// (migrations 021 et 022), uniquement quand il y a quelque chose à faire.
// Suit aussi les numéros WhatsApp clients en cours d'enregistrement chez
// Twilio (statut du Sender jusqu'à « en ligne », reprise d'une étape échouée).
//
// Authentification : « Authorization: Bearer <secret> ». Le secret est
// généré dans le Vault Supabase et vérifié par la base
// (verifier_secret_reprise_webhooks) ; CRON_SECRET est aussi accepté pour un
// déclenchement manuel ou un cron Vercel.
export const runtime = "nodejs";
export const maxDuration = 60;

const BUDGET_MS = 45_000;
const LOT = 10;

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
    console.error("[reprise] Vérification du secret impossible", { code: error.code });
    return false;
  }
  return data === true;
}

async function reprendre(request: NextRequest) {
  const supabase = createServiceClient();
  if (!(await estAutorise(request, supabase))) {
    return NextResponse.json({ ok: false, error: "Non autorisé." }, { status: 401 });
  }

  const debut = Date.now();
  const bilan = { traites: 0, echecs: 0, ignores: 0 };

  while (Date.now() - debut < BUDGET_MS) {
    const { data: ids, error } = await supabase.rpc("evenements_webhook_a_reprendre", {
      p_limite: LOT,
      p_max_tentatives: MAX_TENTATIVES,
    });
    if (error) {
      console.error("[reprise] Lecture des événements impossible", { code: error.code });
      return NextResponse.json({ ok: false, error: "Lecture impossible." }, { status: 500 });
    }
    const liste = (ids as string[] | null) ?? [];
    if (liste.length === 0) break;

    let progression = false;
    for (const id of liste) {
      if (Date.now() - debut >= BUDGET_MS) break;
      const resultat = await traiterEvenementWebhook(id);
      if (resultat === "traite") bilan.traites++;
      else if (resultat === "echec") bilan.echecs++;
      else bilan.ignores++;
      if (resultat !== "non_reserve") progression = true;
    }
    // Les événements en échec ne redeviennent éligibles qu'après 2 minutes :
    // inutile de boucler si rien n'a avancé.
    if (!progression || liste.length < LOT) break;
  }

  // Numéros clients en cours d'enregistrement (Sender Twilio).
  let connexions = 0;
  try {
    connexions = (await suivreConnexionsEnCours(dependancesConnexionParDefaut(supabase))).suivies;
  } catch (erreur) {
    console.error("[reprise] Suivi des connexions WhatsApp impossible", { erreur: (erreur as Error).name });
  }

  if (bilan.traites + bilan.echecs + connexions > 0) console.info("[reprise] Bilan", { ...bilan, connexions });
  return NextResponse.json({ ok: true, data: { ...bilan, connexions } });
}

export async function POST(request: NextRequest) {
  return reprendre(request);
}

export async function GET(request: NextRequest) {
  return reprendre(request);
}
