import type { SupabaseClient } from "@supabase/supabase-js";
import {
  COMPTE_PRINCIPAL,
  getClientTwilio,
  numeroAvecPrefixeWhatsApp,
  numeroSansPrefixeWhatsApp,
  type CompteTwilio,
} from "./twilio";

// ============================================================================
// Envoi WhatsApp sortant — point de passage UNIQUE pour tout message envoyé
// via l'API Twilio (règle n° 7 de CLAUDE.md : plus de réponse TwiML).
//
// - Le compte Twilio est un paramètre. Sans compte explicite, il est déduit
//   du numéro qui envoie : sous-compte du client pour un numéro connecté
//   (channel_accounts), compte principal pour le numéro d'AkilAI et la
//   sandbox. Appel avec les identifiants du compte principal + SID du
//   sous-compte dans l'URL (API Messages v2010), aucun jeton stocké.
// - Fenêtre de 24 h (règle n° 5) : un message en texte libre est refusé si le
//   dernier message entrant du contact date de plus de 24 h. Les modèles
//   approuvés (seuls autorisés hors fenêtre) viendront plus tard.
// - Chaque envoi est tracé dans conversations_whatsapp AVANT l'appel à
//   Twilio (statut « en_attente »), puis complété avec le MessageSid et le
//   statut renvoyé ; les rappels de statut le font ensuite évoluer.
// ============================================================================

export const FENETRE_SERVICE_CLIENT_MS = 24 * 60 * 60 * 1000;

export type AuteurMessageSortant = "ia" | "humain" | "systeme";

export type StatutLivraison =
  | "recu"
  | "en_attente"
  | "en_file"
  | "envoye"
  | "livre"
  | "lu"
  | "non_livre"
  | "echec";

export class ErreurHorsFenetre24h extends Error {
  constructor() {
    super("Envoi refusé : le dernier message du contact date de plus de 24 h (modèle approuvé requis).");
    this.name = "ErreurHorsFenetre24h";
  }
}

// Traduction des statuts Twilio (MessageStatus) en statuts AkilAI.
// https://www.twilio.com/docs/messaging/guides/track-outbound-message-status
export function statutLivraisonDepuisTwilio(statutTwilio: string | null | undefined): StatutLivraison | null {
  switch ((statutTwilio ?? "").toLowerCase()) {
    case "accepted":
    case "scheduled":
    case "queued":
    case "sending":
      return "en_file";
    case "sent":
      return "envoye";
    case "delivered":
      return "livre";
    case "read":
      return "lu";
    case "undelivered":
      return "non_livre";
    case "failed":
    case "canceled":
      return "echec";
    default:
      return null;
  }
}

// Ordre de progression : les rappels de statut peuvent arriver dans le
// désordre (documenté par Twilio), on ne fait jamais reculer un statut.
const RANG_STATUT: Record<StatutLivraison, number> = {
  recu: 0,
  en_attente: 0,
  en_file: 1,
  envoye: 2,
  livre: 3,
  lu: 4,
  non_livre: 5,
  echec: 5,
};

export function rangStatutLivraison(statut: string | null | undefined) {
  return statut && statut in RANG_STATUT ? RANG_STATUT[statut as StatutLivraison] : -1;
}

// Statuts qu'un nouveau statut a le droit de remplacer.
export function statutsRemplacablesPar(nouveau: StatutLivraison): StatutLivraison[] {
  const rang = RANG_STATUT[nouveau];
  return (Object.keys(RANG_STATUT) as StatutLivraison[]).filter((s) => RANG_STATUT[s] < rang);
}

export function estDansFenetre24h(dernierEntrant: string | Date | null | undefined, maintenant: Date = new Date()) {
  if (!dernierEntrant) return false;
  const date = dernierEntrant instanceof Date ? dernierEntrant : new Date(dernierEntrant);
  if (Number.isNaN(date.getTime())) return false;
  return maintenant.getTime() - date.getTime() <= FENETRE_SERVICE_CLIENT_MS;
}

// URL des rappels de statut. APP_URL permet de forcer une URL (tests,
// préproduction) ; sinon on prend le domaine de production Vercel
// (VERCEL_PROJECT_PRODUCTION_URL, variable système fournie par Vercel).
export function urlRappelStatut(): string | undefined {
  const base =
    process.env.APP_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined);
  return base ? `${base.replace(/\/$/, "")}/api/whatsapp/statut` : undefined;
}

export type ParametresEnvoiTwilio = {
  from: string;
  to: string;
  corps: string;
  statusCallback?: string;
};

// Appel brut à l'API Messages de Twilio, pour le compte demandé.
export async function envoyerMessageTwilio(compte: CompteTwilio, params: ParametresEnvoiTwilio) {
  const message = await getClientTwilio(compte).messages.create({
    from: numeroAvecPrefixeWhatsApp(params.from),
    to: numeroAvecPrefixeWhatsApp(params.to),
    body: params.corps,
    ...(params.statusCallback ? { statusCallback: params.statusCallback } : {}),
  });
  return { sid: message.sid, statut: message.status as string };
}

export type DemandeEnvoiTexteLibre = {
  supabase: SupabaseClient;
  compte?: CompteTwilio;
  gestionnaireId: string;
  contactId: string;
  // Numéro WhatsApp Business qui envoie (celui qui a reçu le message entrant).
  from: string;
  // Numéro WhatsApp du contact.
  to: string;
  corps: string;
  auteur: AuteurMessageSortant;
};

export type DependancesEnvoi = {
  envoyer?: typeof envoyerMessageTwilio;
  maintenant?: () => Date;
};

function codeErreur(erreur: unknown) {
  if (erreur && typeof erreur === "object" && "code" in erreur) {
    return String((erreur as { code: unknown }).code);
  }
  return erreur instanceof Error ? erreur.name : "inconnue";
}

// Compte Twilio propriétaire d'un numéro WhatsApp : le sous-compte du client
// si le numéro est connecté via channel_accounts, sinon le compte principal.
export async function compteEmetteur(supabase: SupabaseClient, numero: string): Promise<CompteTwilio> {
  const e164 = numeroSansPrefixeWhatsApp(numero.trim());
  if (!e164) return COMPTE_PRINCIPAL;
  const { data, error } = await supabase
    .from("channel_accounts")
    .select("twilio_sous_compte_sid")
    .eq("canal", "whatsapp")
    .eq("numero_e164", e164)
    .neq("statut", "deconnecte")
    .maybeSingle();
  if (error) throw new Error(`Lecture du compte émetteur impossible (${error.code ?? "?"})`);
  const sid = (data as { twilio_sous_compte_sid: string | null } | null)?.twilio_sous_compte_sid;
  return sid ? { type: "sous_compte", accountSid: sid } : COMPTE_PRINCIPAL;
}

// Envoie un message en texte libre (hors modèle) à un contact.
// Lève ErreurHorsFenetre24h si la fenêtre de 24 h est fermée : rien n'est
// alors envoyé ni enregistré.
export async function envoyerTexteLibreWhatsApp(demande: DemandeEnvoiTexteLibre, deps: DependancesEnvoi = {}) {
  const { supabase, gestionnaireId, contactId } = demande;
  const envoyer = deps.envoyer ?? envoyerMessageTwilio;
  const maintenant = deps.maintenant ?? (() => new Date());

  const { data: dernierEntrant, error: erreurLecture } = await supabase
    .from("conversations_whatsapp")
    .select("created_at")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .eq("direction", "entrant")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (erreurLecture) {
    throw new Error(`Lecture du dernier message entrant impossible (${erreurLecture.code ?? "?"})`);
  }
  if (!estDansFenetre24h(dernierEntrant?.created_at ?? null, maintenant())) {
    throw new ErreurHorsFenetre24h();
  }

  const { data: ligne, error: erreurInsertion } = await supabase
    .from("conversations_whatsapp")
    .insert({
      gestionnaire_id: gestionnaireId,
      contact_id: contactId,
      direction: "sortant",
      type_message: "texte",
      contenu: demande.corps,
      auteur: demande.auteur,
      statut_livraison: "en_attente",
    })
    .select("id")
    .single();

  if (erreurInsertion || !ligne) {
    throw new Error(`Enregistrement du message sortant impossible (${erreurInsertion?.code ?? "?"})`);
  }

  let resultat: { sid: string; statut: string };
  try {
    const compte = demande.compte ?? (await compteEmetteur(supabase, demande.from));
    resultat = await envoyer(compte, {
      from: demande.from,
      to: demande.to,
      corps: demande.corps,
      statusCallback: urlRappelStatut(),
    });
  } catch (erreur) {
    const code = codeErreur(erreur);
    await supabase
      .from("conversations_whatsapp")
      .update({ statut_livraison: "echec", erreur_livraison: code })
      .eq("id", ligne.id);
    throw new Error(`Envoi Twilio refusé (code ${code})`);
  }

  const { error: erreurMaj } = await supabase
    .from("conversations_whatsapp")
    .update({
      identifiant_fournisseur: resultat.sid,
      statut_livraison: statutLivraisonDepuisTwilio(resultat.statut) ?? "en_file",
    })
    .eq("id", ligne.id);

  if (erreurMaj) {
    // Le message est parti : on ne relance pas l'envoi, on journalise.
    console.error("[envoi] MessageSid non enregistré", {
      conversation_id: ligne.id,
      message_sid: resultat.sid,
      code: erreurMaj.code,
    });
  }

  return { conversationId: ligne.id as string, messageSid: resultat.sid };
}
