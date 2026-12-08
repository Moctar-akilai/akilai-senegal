import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterEvenementWebhook } from "./traitement";

// ============================================================================
// Réception des webhooks Meta de l'app WhatsApp d'AkilAI (coexistence).
// Règle n° 3 de CLAUDE.md :
//   1. signature X-Hub-Signature-256 = HMAC-SHA256 du corps BRUT avec
//      META_APP_SECRET, comparée en temps constant ; invalide → 403 ;
//   2. découpage en événements (un écho = un événement, identifié par son
//      wamid ; les autres changements par une empreinte de leur contenu)
//      enregistrés dans webhook_events (fournisseur = meta) ; un doublon
//      (renvoi de Meta) est ignoré grâce à la contrainte unique ;
//   3. 200 immédiat ; traitement en arrière-plan (after), reprise par
//      /api/whatsapp/reprise en cas d'échec.
//
// Champs retenus : smb_message_echoes, history, smb_app_state_sync,
// account_update. Les messages entrants et statuts (champ « messages »)
// restent fournis par Twilio : s'ils arrivent aussi par Meta, ils ne sont ni
// enregistrés ni traités (pas de doublon dans l'historique).
//
// Sources : developers.facebook.com/documentation/business-messaging/whatsapp/
//   webhooks/create-webhook-endpoint (vérification GET, signature POST) et
//   embedded-signup/onboarding-business-app-users (charges utiles).
// Journaux : identifiants techniques seulement.
// ============================================================================

export type TypeEvenementMeta = "echo" | "historique" | "contacts" | "compte";

const CHAMPS_RETENUS: Record<string, TypeEvenementMeta> = {
  smb_message_echoes: "echo",
  history: "historique",
  smb_app_state_sync: "contacts",
  account_update: "compte",
};

export type EvenementMetaAEnregistrer = {
  type: TypeEvenementMeta;
  identifiant: string;
  compte: string | null; // WABA concerné
  charge: Record<string, unknown>;
};

function egaliteConstante(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Vérifie X-Hub-Signature-256 (« sha256=<hex> ») sur le corps brut.
export function validerSignatureMeta(corpsBrut: string, entete: string | null, secret = process.env.META_APP_SECRET) {
  if (!secret || !entete || !entete.startsWith("sha256=")) return false;
  const attendu = createHmac("sha256", secret).update(corpsBrut, "utf8").digest("hex");
  return egaliteConstante(entete.slice("sha256=".length).toLowerCase(), attendu);
}

// Validation du point d'entrée (GET) : hub.mode=subscribe et hub.verify_token
// identique à META_WEBHOOK_VERIFY_TOKEN → 200 avec hub.challenge.
export function verifierAbonnementMeta(url: URL, jetonAttendu = process.env.META_WEBHOOK_VERIFY_TOKEN): Response {
  const mode = url.searchParams.get("hub.mode");
  const jeton = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (!jetonAttendu || mode !== "subscribe" || !egaliteConstante(jeton, jetonAttendu)) {
    return new Response("Interdit", { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

function empreinte(valeur: unknown) {
  return createHash("sha256").update(JSON.stringify(valeur)).digest("hex");
}

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === "object" && !Array.isArray(v) ? (v as Objet) : {});
const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// Découpe une notification Meta en événements à enregistrer.
export function decouperNotificationMeta(corps: unknown): { evenements: EvenementMetaAEnregistrer[]; ignores: number } {
  const evenements: EvenementMetaAEnregistrer[] = [];
  let ignores = 0;
  const racine = objet(corps);
  if (racine.object !== "whatsapp_business_account") return { evenements, ignores: 1 };

  for (const entree of liste(racine.entry)) {
    const e = objet(entree);
    const idEntree = typeof e.id === "string" ? e.id : null;
    for (const changement of liste(e.changes)) {
      const c = objet(changement);
      const champ = typeof c.field === "string" ? c.field : "";
      const type = CHAMPS_RETENUS[champ];
      if (!type) {
        ignores++;
        continue;
      }
      const valeur = objet(c.value);
      const metadata = objet(valeur.metadata);

      if (type === "echo") {
        // Un événement par message, identifié par son wamid.
        for (const message of liste(valeur.message_echoes)) {
          const m = objet(message);
          const wamid = typeof m.id === "string" ? m.id : `sans-id:${empreinte(m)}`;
          evenements.push({
            type,
            identifiant: `echo:${wamid}`,
            compte: idEntree,
            charge: { waba_id: idEntree, metadata, contacts: valeur.contacts ?? [], message: m },
          });
        }
        continue;
      }

      // account_update : entry.id est le business du partenaire, le WABA est
      // dans value.waba_info.
      const compte = type === "compte" ? ((objet(valeur.waba_info).waba_id as string | undefined) ?? null) : idEntree;
      evenements.push({
        type,
        identifiant: `${type}:${empreinte({ idEntree, champ, valeur })}`,
        compte,
        charge: { waba_id: compte, ...valeur },
      });
    }
  }
  return { evenements, ignores };
}

export type DependancesReceptionMeta = {
  supabase: () => SupabaseClient;
  planifier: (tache: () => Promise<unknown>) => void;
  traiter: (evenementId: string) => Promise<unknown>;
  secret?: string;
};

const dependancesParDefaut: DependancesReceptionMeta = {
  supabase: () => createServiceClient(),
  planifier: (tache) => after(tache),
  traiter: (id) => traiterEvenementWebhook(id),
};

export async function recevoirWebhookMeta(
  request: Request,
  depsPartielles: Partial<DependancesReceptionMeta> = {}
): Promise<Response> {
  const deps = { ...dependancesParDefaut, ...depsPartielles };

  const corpsBrut = await request.text().catch(() => null);
  if (corpsBrut === null) return Response.json({ ok: false, error: "Corps illisible." }, { status: 400 });

  const secret = deps.secret ?? process.env.META_APP_SECRET;
  if (!validerSignatureMeta(corpsBrut, request.headers.get("x-hub-signature-256"), secret)) {
    console.error("[meta-webhook] Signature invalide");
    return Response.json({ ok: false, error: "Signature invalide." }, { status: 403 });
  }

  let corps: unknown;
  try {
    corps = JSON.parse(corpsBrut);
  } catch {
    return Response.json({ ok: false, error: "JSON invalide." }, { status: 400 });
  }

  const { evenements, ignores } = decouperNotificationMeta(corps);
  if (ignores > 0) console.info("[meta-webhook] Changements non retenus ignorés", { nombre: ignores });
  if (evenements.length === 0) return Response.json({ ok: true });

  const supabase = deps.supabase();
  const { data, error } = await supabase
    .from("webhook_events")
    .upsert(
      evenements.map((e) => ({
        fournisseur: "meta",
        type_evenement: e.type,
        identifiant_fournisseur: e.identifiant,
        compte_fournisseur: e.compte,
        charge_utile: e.charge,
      })),
      { onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true }
    )
    .select("id");

  if (error) {
    // Meta renverra la notification (jusqu'à 7 jours).
    console.error("[meta-webhook] Enregistrement impossible", { code: error.code, nombre: evenements.length });
    return Response.json({ ok: false, error: "Enregistrement impossible." }, { status: 500 });
  }

  const nouveaux = ((data as { id: string }[] | null) ?? []).map((l) => l.id);
  if (nouveaux.length < evenements.length) {
    console.info("[meta-webhook] Doublons ignorés", { nombre: evenements.length - nouveaux.length });
  }
  if (nouveaux.length > 0) {
    deps.planifier(async () => {
      for (const id of nouveaux) await deps.traiter(id);
    });
  }
  return Response.json({ ok: true });
}
