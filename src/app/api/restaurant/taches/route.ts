import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterTachesRestaurant } from "@/lib/restaurant/commandes";
import { traiterPaiementsEnAttente } from "@/lib/restaurant/paiements/suivi-paiements";
import { diagnostiquerFlow } from "@/lib/restaurant/flows/flows";
import { publierFlowBoutique } from "@/lib/commerce/flow";
import { traiterAvis } from "@/lib/restaurant/fidelisation";
import { rappelerValidations } from "@/lib/restaurant/reclamations";

// Tâches automatiques du module Restaurant (pg_cron « akilai-restaurant »,
// chaque minute, seulement si restaurant_a_traiter()) : refus automatique des
// commandes non acceptées dans le délai (client prévenu), rappel unique des
// paniers inactifs depuis 1 h, expiration après 2 h ; paiements en ligne en
// attente (vérification, rappel unique, expiration). Même secret que la
// reprise (verifier_secret_reprise_webhooks) ou CRON_SECRET.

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
    console.error("[restaurant] Vérification du secret impossible", { code: error.code });
    return false;
  }
  return data === true;
}

async function traiter(request: NextRequest) {
  const supabase = createServiceClient();
  if (!(await estAutorise(request, supabase))) return NextResponse.json({ ok: false, error: "Non autorisé" }, { status: 401 });
  // Diagnostic des menus WhatsApp non publiés (?diagnostic=flows) : lecture
  // seule chez Meta, résultat gardé dans restaurant_flows.meta_diagnostic.
  if (request.nextUrl.searchParams.get("diagnostic") === "flows") {
    const { data } = await supabase.from("restaurant_flows").select("channel_account_id").eq("statut", "erreur").limit(10);
    let lus = 0;
    for (const f of (data ?? []) as { channel_account_id: string }[]) if (await diagnostiquerFlow(supabase, f.channel_account_id).catch(() => null)) lus++;
    return NextResponse.json({ ok: true, data: { diagnostics: lus } });
  }
  // Publication du menu WhatsApp d'une boutique (?menu-boutique=<numéro>) :
  // même traitement que le bouton « Publier » de ses réglages.
  const menu = request.nextUrl.searchParams.get("menu-boutique");
  if (menu !== null) {
    const { data } = /^[0-9a-f-]{36}$/i.test(menu) ? await supabase.from("restaurant_etablissements").select("gestionnaire_id").eq("channel_account_id", menu).eq("metier", "commerce").limit(1).maybeSingle() : { data: null };
    if (!data) return NextResponse.json({ ok: false, error: "Boutique introuvable" }, { status: 404 });
    try {
      return NextResponse.json({ ok: true, data: await publierFlowBoutique(supabase, (data as { gestionnaire_id: string }).gestionnaire_id, menu) });
    } catch (e) {
      return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 500) }, { status: 409 });
    }
  }
  try {
    const bilan = await traiterTachesRestaurant(supabase);
    if (bilan.refusees || bilan.rappels || bilan.expires) console.info("[restaurant] Tâches traitées", bilan);
    const paiements = await traiterPaiementsEnAttente(supabase);
    if (paiements.payes || paiements.rappels || paiements.expires) console.info("[restaurant] Paiements en attente traités", paiements);
    // R4 : demandes d'avis Google dont le délai est écoulé.
    const avis = await traiterAvis(supabase).catch((erreur) => {
      console.error("[restaurant] Demandes d'avis impossibles", { erreur: (erreur as Error)?.name });
      return { envoyes: 0, ignores: 0, echecs: 0 };
    });
    if (avis.envoyes || avis.ignores || avis.echecs) console.info("[restaurant] Demandes d'avis traitées", avis);
    // Migration 061 : rappel unique pour les gestes de réclamation non validés.
    const validations = await rappelerValidations(supabase).catch((erreur) => {
      console.error("[restaurant] Rappels de validation impossibles", { erreur: (erreur as Error)?.name });
      return { rappels: 0 };
    });
    if (validations.rappels) console.info("[restaurant] Gestes à valider rappelés", validations);
    return NextResponse.json({ ok: true, data: { ...bilan, paiements, avis, validations } });
  } catch (erreur) {
    console.error("[restaurant] Tâches impossibles", { erreur: (erreur as Error)?.name });
    return NextResponse.json({ ok: false, error: "Erreur" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return traiter(request);
}

export async function GET(request: NextRequest) {
  return traiter(request);
}
