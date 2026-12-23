import type { SupabaseClient } from "@supabase/supabase-js";
import {
  COMPTE_PRINCIPAL,
  getClientTwilio,
  numeroAvecPrefixeWhatsApp,
  numeroSansPrefixeWhatsApp,
  type CompteTwilio,
} from "./twilio";
import { enregistrerMessage, lireConversation } from "@/lib/canaux/conversations";
import type { StatutLivraison } from "@/lib/canaux/types";
import { chronoActuel, mesurer } from "@/lib/mesures/chrono";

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
//   dernier message entrant de la conversation (conversations.dernier_entrant_le)
//   date de plus de 24 h. Hors fenêtre, seuls les modèles approuvés par
//   Meta partent (envoyerModeleWhatsApp : ContentSid + ContentVariables).
// - Chaque envoi est tracé dans messages (conversation commune) AVANT
//   l'appel à Twilio (statut « en_attente »), puis complété avec le MessageSid et le
//   statut renvoyé ; les rappels de statut le font ensuite évoluer.
// ============================================================================

export const FENETRE_SERVICE_CLIENT_MS = 24 * 60 * 60 * 1000;

export type AuteurMessageSortant = "ia" | "humain" | "systeme";

export type { StatutLivraison };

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
  // URL publique temporaire (URL signée du stockage) d'une pièce jointe.
  mediaUrl?: string;
  // Contenu Twilio de session (ex. carte de localisation « twilio/location ») :
  // envoyé à la place du texte.
  contentSid?: string;
  // Variables du contenu (listes et boutons interactifs du module Restaurant).
  contentVariables?: Record<string, string>;
  statusCallback?: string;
};

// Appel brut à l'API Messages de Twilio, pour le compte demandé.
export async function envoyerMessageTwilio(compte: CompteTwilio, params: ParametresEnvoiTwilio) {
  const message = await mesurer("twilio:envoi", () => getClientTwilio(compte).messages.create({
    from: numeroAvecPrefixeWhatsApp(params.from),
    to: numeroAvecPrefixeWhatsApp(params.to),
    ...(params.contentSid ? { contentSid: params.contentSid } : params.corps ? { body: params.corps } : {}),
    ...(params.mediaUrl && !params.contentSid ? { mediaUrl: [params.mediaUrl] } : {}),
    ...(params.contentSid && params.contentVariables && Object.keys(params.contentVariables).length
      ? { contentVariables: JSON.stringify(params.contentVariables) }
      : {}),
    ...(params.statusCallback ? { statusCallback: params.statusCallback } : {}),
  }));
  chronoActuel()?.envoiFait();
  return { sid: message.sid, statut: message.status as string };
}

export type ParametresEnvoiModeleTwilio = {
  from: string;
  to: string;
  contentSid: string;
  // { "1": "Awa", "2": "12 mars" }
  variables: Record<string, string>;
  statusCallback?: string;
};

// Envoi d'un modèle approuvé (Content API) : ContentSid à la place de Body.
export async function envoyerModeleTwilio(compte: CompteTwilio, params: ParametresEnvoiModeleTwilio) {
  const message = await getClientTwilio(compte).messages.create({
    from: numeroAvecPrefixeWhatsApp(params.from),
    to: numeroAvecPrefixeWhatsApp(params.to),
    contentSid: params.contentSid,
    ...(Object.keys(params.variables).length ? { contentVariables: JSON.stringify(params.variables) } : {}),
    ...(params.statusCallback ? { statusCallback: params.statusCallback } : {}),
  });
  return { sid: message.sid, statut: message.status as string };
}

export type DemandeEnvoiTexteLibre = {
  supabase: SupabaseClient;
  compte?: CompteTwilio;
  // Conversation (table conversations) : la fenêtre de 24 h est calculée sur
  // son dernier_entrant_le, et le message y est enregistré.
  conversationId: string;
  // Numéro WhatsApp Business qui envoie (celui qui a reçu le message entrant).
  from: string;
  // Numéro WhatsApp du contact.
  to: string;
  corps: string;
  auteur: AuteurMessageSortant;
  // Pièce jointe déjà stockée (bucket medias-messages) : chemin enregistré
  // dans le message, URL signée transmise à Twilio.
  media?: { chemin: string; url: string; type: "image" | "document"; typeMime: string; nomFichier?: string | null };
  // Contenu Twilio de session (carte de localisation) : corps = texte gardé
  // dans la conversation, non transmis à Twilio.
  contentSid?: string;
  contentVariables?: Record<string, string>;
  metadonnees?: Record<string, unknown>;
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
// Gardé 5 min en mémoire : lu à chaque envoi d'une même réponse (texte,
// boutons, carte), il ne change qu'à la connexion d'un numéro.
const cacheCompteEmetteur = new Map<string, { compte: CompteTwilio; expire: number }>();
const DUREE_CACHE_COMPTE_MS = 5 * 60_000;

export async function compteEmetteur(supabase: SupabaseClient, numero: string): Promise<CompteTwilio> {
  const e164 = numeroSansPrefixeWhatsApp(numero.trim());
  if (!e164) return COMPTE_PRINCIPAL;
  if (process.env.VITEST) return lireCompteEmetteur(supabase, e164);
  const enCache = cacheCompteEmetteur.get(e164);
  if (enCache && enCache.expire > Date.now()) return enCache.compte;
  const compte = await lireCompteEmetteur(supabase, e164);
  cacheCompteEmetteur.set(e164, { compte, expire: Date.now() + DUREE_CACHE_COMPTE_MS });
  return compte;
}

async function lireCompteEmetteur(supabase: SupabaseClient, e164: string): Promise<CompteTwilio> {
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
  const { supabase } = demande;
  const envoyer = deps.envoyer ?? envoyerMessageTwilio;
  const maintenant = deps.maintenant ?? (() => new Date());

  // Fenêtre de 24 h : dernier message du client dans CETTE conversation.
  const conversation = await lireConversation(supabase, demande.conversationId);
  if (!estDansFenetre24h(conversation.dernier_entrant_le, maintenant())) {
    throw new ErreurHorsFenetre24h();
  }

  const { id: messageId } = await enregistrerMessage(supabase, conversation, {
    canal: conversation.canal,
    direction: "sortant",
    auteur: demande.auteur,
    type: demande.media?.type ?? "texte",
    contenu: demande.corps || null,
    mediaUrl: demande.media?.chemin ?? null,
    mediaType: demande.media?.typeMime ?? null,
    statutLivraison: "en_attente",
    metadonnees: {
      ...(demande.metadonnees ?? {}),
      ...(demande.media?.nomFichier ? { nom_fichier: demande.media.nomFichier } : {}),
    },
    date: maintenant().toISOString(),
  });
  if (!messageId) throw new Error("Enregistrement du message sortant impossible");

  let resultat: { sid: string; statut: string };
  try {
    const compte = demande.compte ?? (await compteEmetteur(supabase, demande.from));
    resultat = await envoyer(compte, {
      from: demande.from,
      to: demande.to,
      corps: demande.corps,
      mediaUrl: demande.media?.url,
      ...(demande.contentSid ? { contentSid: demande.contentSid, contentVariables: demande.contentVariables } : {}),
      statusCallback: urlRappelStatut(),
    });
  } catch (erreur) {
    const code = codeErreur(erreur);
    await supabase.from("messages").update({ statut_livraison: "echec", erreur_livraison: code }).eq("id", messageId);
    throw new Error(`Envoi Twilio refusé (code ${code})`);
  }

  const { error: erreurMaj } = await supabase
    .from("messages")
    .update({
      identifiant_fournisseur: resultat.sid,
      statut_livraison: statutLivraisonDepuisTwilio(resultat.statut) ?? "en_file",
    })
    .eq("id", messageId);

  if (erreurMaj) {
    // Le message est parti : on ne relance pas l'envoi, on journalise.
    console.error("[envoi] MessageSid non enregistré", {
      message_id: messageId,
      message_sid: resultat.sid,
      code: erreurMaj.code,
    });
  }

  return { messageId, messageSid: resultat.sid };
}

export type DemandeEnvoiModele = {
  supabase: SupabaseClient;
  compte: CompteTwilio;
  conversationId: string;
  from: string;
  to: string;
  contentSid: string;
  variables: Record<string, string>;
  // Texte du modèle rempli : contenu enregistré dans la conversation.
  contenu: string;
  auteur: AuteurMessageSortant;
  metadonnees?: Record<string, unknown>;
};

export type DependancesEnvoiModele = {
  envoyerModele?: typeof envoyerModeleTwilio;
  maintenant?: () => Date;
};

// Envoie un modèle approuvé dans une conversation, même hors fenêtre de
// 24 h (seul cas autorisé, règle 5). Les vérifications métier (modèle
// approuvé, numéro, accord marketing) sont faites par l'appelant.
export async function envoyerModeleWhatsApp(demande: DemandeEnvoiModele, deps: DependancesEnvoiModele = {}) {
  const { supabase } = demande;
  const envoyer = deps.envoyerModele ?? envoyerModeleTwilio;
  const maintenant = deps.maintenant ?? (() => new Date());
  const conversation = await lireConversation(supabase, demande.conversationId);

  const { id: messageId } = await enregistrerMessage(supabase, conversation, {
    canal: conversation.canal,
    direction: "sortant",
    auteur: demande.auteur,
    type: "texte",
    contenu: demande.contenu,
    statutLivraison: "en_attente",
    metadonnees: demande.metadonnees ?? {},
    date: maintenant().toISOString(),
  });
  if (!messageId) throw new Error("Enregistrement du message sortant impossible");

  let resultat: { sid: string; statut: string };
  try {
    resultat = await envoyer(demande.compte, {
      from: demande.from,
      to: demande.to,
      contentSid: demande.contentSid,
      variables: demande.variables,
      statusCallback: urlRappelStatut(),
    });
  } catch (erreur) {
    const code = codeErreur(erreur);
    await supabase.from("messages").update({ statut_livraison: "echec", erreur_livraison: code }).eq("id", messageId);
    throw new Error(`Envoi Twilio refusé (code ${code})`);
  }

  const { error: erreurMaj } = await supabase
    .from("messages")
    .update({
      identifiant_fournisseur: resultat.sid,
      statut_livraison: statutLivraisonDepuisTwilio(resultat.statut) ?? "en_file",
    })
    .eq("id", messageId);
  if (erreurMaj) {
    console.error("[envoi] MessageSid du modèle non enregistré", { message_id: messageId, message_sid: resultat.sid, code: erreurMaj.code });
  }
  return { messageId, messageSid: resultat.sid };
}
