import { createHash } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { validerSignatureMeta, verifierAbonnementMeta } from "@/lib/whatsapp/meta-reception";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import { chargeRetrait } from "./retrait";

// ============================================================================
// Webhooks de l'app Meta n° 2 « AkilAI Social » : /api/meta-social/webhook.
// Règle n° 3 de CLAUDE.md :
//   1. X-Hub-Signature-256 vérifiée avec META_SOCIAL_APP_SECRET (jamais
//      META_APP_SECRET, qui est celui de l'app WhatsApp) ; invalide → 403 ;
//   2. un événement par message (mid) ou par commentaire (id), enregistré
//      dans webhook_events (fournisseur meta_social) : un renvoi de Meta est
//      ignoré grâce à la contrainte unique ;
//   3. 200 immédiat ; traitement en arrière-plan (after), reprise par le job
//      existant (/api/whatsapp/reprise, toutes les 2 min) en cas d'échec.
//
// Objets reçus :
// - page : entry.id = Page ; entry.messaging[] (Messenger : message,
//   message.is_echo, postback) ; entry.changes[] champ feed (item comment,
//   verb add) ;
// - instagram : entry.id = compte Instagram pro ; entry.messaging[] (DM,
//   échos is_echo, messages retirés is_deleted) ; entry.changes[] champ
//   comments.
// Accusés de lecture, livraisons, réactions… : ignorés.
// Journaux : identifiants techniques seulement.
// ============================================================================

export type TypeEvenementSocial = "message_entrant" | "echo" | "commentaire" | "retrait";
export type ObjetSocial = "page" | "instagram";

export type EvenementSocialAEnregistrer = {
  type: TypeEvenementSocial;
  identifiant: string;
  compte: string;
  charge: Record<string, unknown>;
};

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === "object" && !Array.isArray(v) ? (v as Objet) : {});
const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const texte = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);

function empreinte(valeur: unknown) {
  return createHash("sha256").update(JSON.stringify(valeur)).digest("hex").slice(0, 40);
}

export function decouperNotificationSociale(corps: unknown): { evenements: EvenementSocialAEnregistrer[]; ignores: number } {
  const evenements: EvenementSocialAEnregistrer[] = [];
  let ignores = 0;
  const racine = objet(corps);
  const objetMeta = racine.object;
  if (objetMeta !== "page" && objetMeta !== "instagram") return { evenements, ignores: 1 };

  for (const entree of liste(racine.entry)) {
    const e = objet(entree);
    const compte = texte(e.id);
    if (!compte) {
      ignores++;
      continue;
    }

    for (const item of liste(e.messaging)) {
      const m = objet(item);
      const message = objet(m.message);
      const postback = objet(m.postback);
      const mid = texte(message.mid);
      if (mid) {
        // Message retiré par son expéditeur (« unsent », message.is_deleted,
        // documenté pour Instagram) : événement distinct (le mid est déjà pris
        // par le message d'origine), sans autre contenu que les identifiants.
        if (message.is_deleted === true) {
          evenements.push({
            type: "retrait",
            identifiant: `retire:${mid}`,
            compte,
            charge: { objet: objetMeta, compte, retrait: true, messaging: chargeRetrait(m, mid) },
          });
          continue;
        }
        evenements.push({
          type: message.is_echo === true ? "echo" : "message_entrant",
          identifiant: `msg:${mid}`,
          compte,
          charge: { objet: objetMeta, compte, messaging: m },
        });
      } else if (Object.keys(postback).length > 0) {
        evenements.push({
          type: "message_entrant",
          identifiant: `postback:${texte(postback.mid) ?? empreinte(m)}`,
          compte,
          charge: { objet: objetMeta, compte, messaging: m },
        });
      } else {
        ignores++;
      }
    }

    for (const changement of liste(e.changes)) {
      const c = objet(changement);
      const valeur = objet(c.value);
      if (objetMeta === "page" && c.field === "feed" && valeur.item === "comment" && valeur.verb === "add") {
        const id = texte(valeur.comment_id);
        if (!id) {
          ignores++;
          continue;
        }
        evenements.push({ type: "commentaire", identifiant: `commentaire:${id}`, compte, charge: { objet: objetMeta, compte, commentaire: valeur } });
      } else if (objetMeta === "instagram" && c.field === "comments") {
        const id = texte(valeur.id) ?? texte(valeur.comment_id);
        if (!id) {
          ignores++;
          continue;
        }
        evenements.push({ type: "commentaire", identifiant: `commentaire:${id}`, compte, charge: { objet: objetMeta, compte, commentaire: valeur } });
      } else {
        ignores++;
      }
    }
  }
  return { evenements, ignores };
}

export type DependancesReceptionSociale = {
  supabase: () => SupabaseClient;
  planifier: (tache: () => Promise<unknown>) => void;
  traiter: (evenementId: string) => Promise<unknown>;
  secret?: string;
};

const dependancesParDefaut: DependancesReceptionSociale = {
  supabase: () => createServiceClient(),
  planifier: (tache) => after(tache),
  traiter: (id) => traiterEvenementWebhook(id),
};

export function verifierAbonnementSocial(url: URL) {
  return verifierAbonnementMeta(url, process.env.META_WEBHOOK_VERIFY_TOKEN);
}

export async function recevoirWebhookSocial(
  request: Request,
  depsPartielles: Partial<DependancesReceptionSociale> = {}
): Promise<Response> {
  const deps = { ...dependancesParDefaut, ...depsPartielles };
  const corpsBrut = await request.text().catch(() => null);
  if (corpsBrut === null) return Response.json({ ok: false, error: "Corps illisible." }, { status: 400 });

  const secret = deps.secret ?? process.env.META_SOCIAL_APP_SECRET;
  if (!validerSignatureMeta(corpsBrut, request.headers.get("x-hub-signature-256"), secret)) {
    console.error("[meta-social-webhook] Signature invalide");
    return Response.json({ ok: false, error: "Signature invalide." }, { status: 403 });
  }

  let corps: unknown;
  try {
    corps = JSON.parse(corpsBrut);
  } catch {
    return Response.json({ ok: false, error: "JSON invalide." }, { status: 400 });
  }

  const { evenements, ignores } = decouperNotificationSociale(corps);
  if (ignores > 0) console.info("[meta-social-webhook] Éléments non retenus ignorés", { nombre: ignores });
  if (evenements.length === 0) return Response.json({ ok: true });

  const supabase = deps.supabase();
  const { data, error } = await supabase
    .from("webhook_events")
    .upsert(
      evenements.map((e) => ({
        fournisseur: "meta_social",
        type_evenement: e.type,
        identifiant_fournisseur: e.identifiant,
        compte_fournisseur: e.compte,
        charge_utile: e.charge,
      })),
      { onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true }
    )
    .select("id");

  if (error) {
    // Meta renverra la notification.
    console.error("[meta-social-webhook] Enregistrement impossible", { code: error.code, nombre: evenements.length });
    return Response.json({ ok: false, error: "Enregistrement impossible." }, { status: 500 });
  }

  const nouveaux = ((data as { id: string }[] | null) ?? []).map((l) => l.id);
  if (nouveaux.length < evenements.length) {
    console.info("[meta-social-webhook] Doublons ignorés", { nombre: evenements.length - nouveaux.length });
  }
  if (nouveaux.length > 0) {
    deps.planifier(async () => {
      for (const id of nouveaux) await deps.traiter(id);
    });
  }
  return Response.json({ ok: true });
}
