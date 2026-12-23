import { createHash } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { cleDeSignature, validerSignatureTwilio, type CompteTwilio } from "./twilio";
import { lireAuthTokenSousCompte, resoudreCompteWebhook, type LecteurJetonSousCompte } from "./sous-comptes";
import { traiterEvenementWebhook } from "./traitement";

// ============================================================================
// Réception des webhooks Twilio (messages entrants et rappels de statut).
// Règles n° 3 et 7 de CLAUDE.md :
//   1. identifier le compte (AccountSid : compte principal ou sous-compte
//      d'un client enregistré ; inconnu → refusé) et vérifier la signature
//      Twilio avec la clé de ce compte ;
//   2. enregistrer l'événement brut dans webhook_events (un doublon est
//      ignoré sans erreur grâce à la contrainte unique) ;
//   3. répondre 200 immédiatement avec un TwiML vide ;
//   4. traiter en arrière-plan (after() de Next.js, qui s'appuie sur
//      waitUntil sur Vercel). Les échecs sont repris par
//      /api/whatsapp/reprise (pg_cron, migration 021).
// ============================================================================

const TWIML_VIDE = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

export type ClassementTwilio = {
  type: "message" | "statut" | "autre";
  identifiant: string;
};

// Distingue un message (entrant ou écho) d'un rappel de statut.
// - Rappel de statut : contient MessageStatus (queued, sent, delivered,
//   read, failed…), https://www.twilio.com/docs/messaging/guides/track-outbound-message-status
//   Un même message reçoit plusieurs rappels : l'identifiant de
//   dédoublonnage est donc MessageSid + statut (+ EventType).
// - Message : MessageSid, et pas de MessageStatus autre que received.
export function classerRequeteTwilio(params: Record<string, string>): ClassementTwilio {
  const sid = params.MessageSid || params.SmsMessageSid || params.SmsSid || "";
  const statut = (params.MessageStatus ?? "").toLowerCase();

  if (sid && statut && statut !== "received" && statut !== "receiving") {
    const suffixeEvenement = params.EventType ? `:${params.EventType.toLowerCase()}` : "";
    return { type: "statut", identifiant: `${sid}:${statut}${suffixeEvenement}` };
  }
  if (sid && ("Body" in params || "NumMedia" in params)) {
    return { type: "message", identifiant: sid };
  }
  if (sid) return { type: "autre", identifiant: `${sid}:autre` };

  // Sans identifiant : empreinte de la charge utile (dédoublonne les renvois).
  const empreinte = createHash("sha256")
    .update(JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))))
    .digest("hex");
  return { type: "autre", identifiant: `sans-sid:${empreinte}` };
}

// URL publique exacte appelée par Twilio (nécessaire à la signature).
export function urlPubliqueRequete(request: Request) {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = request.headers.get("host") ?? url.host;
  return `${proto}://${host}${url.pathname}${url.search}`;
}

export type DependancesReception = {
  supabase: () => SupabaseClient;
  planifier: (tache: () => Promise<unknown>) => void;
  traiter: (evenementId: string, recuA?: number) => Promise<unknown>;
  // Identification du compte et lecture du jeton d'un sous-compte
  // (remplaçables dans les tests).
  resoudreCompte: (
    accountSid: string | undefined,
    supabase: SupabaseClient
  ) => Promise<{ connu: true; compte: CompteTwilio } | { connu: false }>;
  lireJetonSousCompte: LecteurJetonSousCompte;
};

const dependancesParDefaut: DependancesReception = {
  supabase: () => createServiceClient(),
  planifier: (tache) => after(tache),
  traiter: (id, recuA) => traiterEvenementWebhook(id, {}, recuA),
  resoudreCompte: resoudreCompteWebhook,
  lireJetonSousCompte: lireAuthTokenSousCompte,
};

function twimlVide() {
  return new Response(TWIML_VIDE, { status: 200, headers: { "Content-Type": "text/xml" } });
}

export async function recevoirWebhookTwilio(
  request: Request,
  depsPartielles: Partial<DependancesReception> = {}
): Promise<Response> {
  const deps = { ...dependancesParDefaut, ...depsPartielles };
  // Heure d'arrivée du webhook : point zéro du chronométrage du traitement.
  const recuA = Date.now();

  let params: Record<string, string>;
  try {
    const formData = await request.formData();
    params = {};
    formData.forEach((valeur, cle) => {
      params[cle] = String(valeur);
    });
  } catch {
    return Response.json({ ok: false, error: "Corps de requête invalide." }, { status: 400 });
  }

  const supabase = deps.supabase();

  let compte: CompteTwilio;
  try {
    const resolution = await deps.resoudreCompte(params.AccountSid, supabase);
    if (!resolution.connu) {
      console.error("[webhook] AccountSid inconnu, requête refusée");
      return Response.json({ ok: false, error: "Compte Twilio inconnu." }, { status: 403 });
    }
    compte = resolution.compte;
  } catch (erreur) {
    console.error("[webhook] Identification du compte impossible", (erreur as Error).name);
    return Response.json({ ok: false, error: "Erreur temporaire." }, { status: 500 });
  }

  let cle: string | null;
  try {
    cle = await cleDeSignature(compte, deps.lireJetonSousCompte);
  } catch (erreur) {
    // Twilio renverra la requête (500) : le jeton n'a pas pu être relu.
    console.error("[webhook] Clé de signature indisponible", { compte: compte.type, erreur: (erreur as Error).name });
    return Response.json({ ok: false, error: "Erreur temporaire." }, { status: 500 });
  }

  const signature = request.headers.get("x-twilio-signature");
  if (!validerSignatureTwilio(signature, urlPubliqueRequete(request), params, cle)) {
    console.error("[webhook] Signature Twilio invalide", { compte: compte.type });
    return Response.json({ ok: false, error: "Signature Twilio invalide." }, { status: 403 });
  }

  const { type, identifiant } = classerRequeteTwilio(params);

  const { data, error } = await supabase
    .from("webhook_events")
    .upsert(
      {
        fournisseur: "twilio",
        type_evenement: type,
        identifiant_fournisseur: identifiant,
        compte_fournisseur: params.AccountSid ?? null,
        charge_utile: params,
      },
      { onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true }
    )
    .select("id");

  if (error) {
    console.error("[webhook] Enregistrement de l'événement impossible", { identifiant, code: error.code });
    return Response.json({ ok: false, error: "Enregistrement impossible." }, { status: 500 });
  }

  const evenementId = (data as { id: string }[] | null)?.[0]?.id;
  if (!evenementId) {
    console.info("[webhook] Doublon ignoré", { identifiant });
    return twimlVide();
  }

  // Traitement lancé tout de suite après la réponse 200 (after()), jamais
  // en attente du job de reprise (qui ne reprend que les échecs).
  deps.planifier(() => deps.traiter(evenementId, recuA));
  return twimlVide();
}
