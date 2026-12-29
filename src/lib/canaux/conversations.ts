import type { SupabaseClient } from "@supabase/supabase-js";
import type { Canal, MessageCommun } from "./types";

// ============================================================================
// Conversations et messages communs à tous les canaux (tables conversations,
// messages, notes_conversation — migration 025). Écritures côté serveur
// uniquement (client service_role) ; chaque requête filtre par gestionnaire
// ou par identifiant de conversation déjà résolu côté serveur.
//
// Passage de main à un humain :
// - mettreIaEnPause : écho de l'app (echo_humain), outil de transfert
//   (transfert_outil) ou bouton (manuel). Reprise prévue à
//   maintenant + délai de l'assistant, sauf pour « manuel » (jamais
//   automatique) et pour un délai de 0 (jamais) ;
// - chaque nouveau message humain repousse la reprise prévue ;
// - reprendreIa : bouton, conversation résolue, ou délai écoulé
//   (reprendreConversationsEchues, appelée par la reprise pg_cron).
// ============================================================================

export class ErreurConversation extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "ErreurConversation";
  }
}

export type RaisonPause = "echo_humain" | "transfert_outil" | "manuel";
export type StatutConversation = "ouvert" | "en_attente" | "resolu";

export type Conversation = {
  id: string;
  gestionnaire_id: string;
  contact_id: string;
  canal: Canal;
  channel_account_id: string | null;
  statut: StatutConversation;
  ia_active: boolean;
  ia_pause_raison: RaisonPause | null;
  ia_pause_le: string | null;
  ia_reprise_prevue_le: string | null;
  dernier_entrant_le: string | null;
  non_lus: number;
  // Fil de commentaires d'une publication (Facebook, Instagram) ; null pour
  // une conversation de messages.
  publication_id: string | null;
};

export const COLONNES_CONVERSATION =
  "id, gestionnaire_id, contact_id, canal, channel_account_id, statut, ia_active, ia_pause_raison, ia_pause_le, ia_reprise_prevue_le, dernier_entrant_le, non_lus, publication_id";

export const DELAI_REPRISE_PAR_DEFAUT_MINUTES = 120;

// Conversation d'un contact sur un canal et un compte (créée au besoin).
export async function obtenirConversation(
  supabase: SupabaseClient,
  cle: {
    gestionnaireId: string;
    contactId: string;
    canal: Canal;
    channelAccountId: string | null;
    // Commentaires : une conversation par publication et par auteur.
    publication?: { id: string; lien?: string | null; apercu?: string | null } | null;
  }
): Promise<Conversation> {
  const publicationId = cle.publication?.id ?? null;
  const lire = () => {
    let requete = supabase
      .from("conversations")
      .select(COLONNES_CONVERSATION)
      .eq("gestionnaire_id", cle.gestionnaireId)
      .eq("contact_id", cle.contactId)
      .eq("canal", cle.canal);
    requete = cle.channelAccountId
      ? requete.eq("channel_account_id", cle.channelAccountId)
      : requete.is("channel_account_id", null);
    requete = publicationId ? requete.eq("publication_id", publicationId) : requete.is("publication_id", null);
    return requete.maybeSingle();
  };

  const { data, error } = await lire();
  if (error) throw new ErreurConversation("Lecture de la conversation impossible", error.code);
  if (data) return data as Conversation;

  const { data: creee, error: erreurCreation } = await supabase
    .from("conversations")
    .insert({
      gestionnaire_id: cle.gestionnaireId,
      contact_id: cle.contactId,
      canal: cle.canal,
      channel_account_id: cle.channelAccountId,
      ...(cle.publication
        ? {
            publication_id: cle.publication.id,
            publication_lien: cle.publication.lien ?? null,
            publication_apercu: cle.publication.apercu?.slice(0, 300) ?? null,
          }
        : {}),
    })
    .select(COLONNES_CONVERSATION)
    .single();

  if (erreurCreation?.code === "23505") {
    // Créée entre-temps par un traitement concurrent.
    const { data: concurrente, error: erreur } = await lire();
    if (erreur || !concurrente) throw new ErreurConversation("Conversation introuvable après conflit", erreur?.code);
    return concurrente as Conversation;
  }
  if (erreurCreation || !creee) {
    throw new ErreurConversation("Création de la conversation impossible", erreurCreation?.code);
  }
  return creee as Conversation;
}

export async function lireConversation(supabase: SupabaseClient, conversationId: string): Promise<Conversation> {
  const { data, error } = await supabase
    .from("conversations")
    .select(COLONNES_CONVERSATION)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new ErreurConversation("Lecture de la conversation impossible", error.code);
  if (!data) throw new ErreurConversation("Conversation introuvable");
  return data as Conversation;
}

function apercu(message: Pick<MessageCommun, "contenu" | "type">) {
  const texte = (message.contenu ?? "").trim();
  if (texte) return texte;
  return message.type === "audio" ? "(message vocal)" : `(${message.type})`;
}

// Enregistre un message dans une conversation et met à jour son récapitulatif
// (dernier message, dernier entrant, non lus). Un identifiant fournisseur
// déjà connu n'est pas réenregistré : { doublon: true }.
export async function enregistrerMessage(
  supabase: SupabaseClient,
  conversation: Pick<Conversation, "id" | "gestionnaire_id" | "contact_id" | "canal">,
  message: MessageCommun
): Promise<{ id: string | null; doublon: boolean; date: string }> {
  const date = message.date ?? new Date().toISOString();
  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversation.id,
      gestionnaire_id: conversation.gestionnaire_id,
      contact_id: conversation.contact_id,
      canal: conversation.canal,
      direction: message.direction,
      auteur: message.auteur,
      type: message.type,
      contenu: message.contenu,
      media_url: message.mediaUrl ?? null,
      media_type: message.mediaType ?? null,
      transcription: message.transcription ?? null,
      identifiant_fournisseur: message.identifiantFournisseur ?? null,
      statut_livraison: message.statutLivraison ?? null,
      importe: message.importe ?? false,
      metadonnees: message.metadonnees ?? {},
      created_at: date,
    })
    .select("id")
    .single();

  if (error?.code === "23505") return { id: null, doublon: true, date };
  if (error || !data) throw new ErreurConversation("Enregistrement du message impossible", error?.code);

  const { error: erreurActivite } = await supabase.rpc("enregistrer_activite_conversation", {
    p_conversation: conversation.id,
    p_entrant: message.direction === "entrant" && !message.importe,
    p_date: date,
    p_apercu: apercu(message),
  });
  if (erreurActivite) {
    console.error("[conversations] Récapitulatif non mis à jour", {
      conversation: conversation.id,
      code: erreurActivite.code,
    });
  }
  return { id: (data as { id: string }).id, doublon: false, date };
}

export async function lireMessageParIdentifiant(supabase: SupabaseClient, identifiantFournisseur: string) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, created_at, statut_livraison")
    .eq("identifiant_fournisseur", identifiantFournisseur)
    .maybeSingle();
  if (error) throw new ErreurConversation("Lecture du message impossible", error.code);
  return data as { id: string; conversation_id: string; created_at: string; statut_livraison: string | null } | null;
}

export type MessageHistoriqueCommun = {
  direction: "entrant" | "sortant";
  auteur: string;
  type: string;
  contenu: string | null;
  metadonnees?: Record<string, unknown> | null;
  created_at?: string;
  // Chemin du média stocké (images reçues : medias-messages).
  media_url?: string | null;
};

// Derniers messages d'une conversation (sans les envois échoués), du plus
// ancien au plus récent.
export async function historiqueConversation(supabase: SupabaseClient, conversationId: string, limite = 20) {
  const { data, error } = await supabase
    .from("messages")
    .select("direction, auteur, type, contenu, metadonnees, created_at, media_url")
    .eq("conversation_id", conversationId)
    .or("statut_livraison.is.null,statut_livraison.neq.echec")
    .order("created_at", { ascending: false })
    .limit(limite);
  if (error) throw new ErreurConversation("Lecture de l'historique impossible", error.code);
  return ((data ?? []) as MessageHistoriqueCommun[]).slice().reverse();
}

// --- Passage de main ----------------------------------------------------------

export function dateReprise(delaiMinutes: number, maintenant: Date = new Date()): string | null {
  if (!Number.isFinite(delaiMinutes) || delaiMinutes <= 0) return null;
  return new Date(maintenant.getTime() + delaiMinutes * 60_000).toISOString();
}

// Met l'IA en pause (ou prolonge une pause en cours). Une pause « manuel »
// n'est jamais remplacée par une pause automatique ni reprise par le délai.
export async function mettreIaEnPause(
  supabase: SupabaseClient,
  conversation: Pick<Conversation, "id" | "ia_active" | "ia_pause_raison" | "ia_pause_le">,
  raison: RaisonPause,
  delaiMinutes: number,
  maintenant: Date = new Date()
) {
  const dejaManuel = !conversation.ia_active && conversation.ia_pause_raison === "manuel";
  const raisonFinale: RaisonPause = dejaManuel ? "manuel" : raison;
  const maj = {
    ia_active: false,
    ia_pause_raison: raisonFinale,
    ia_pause_le: !conversation.ia_active && conversation.ia_pause_le ? conversation.ia_pause_le : maintenant.toISOString(),
    ia_reprise_prevue_le: raisonFinale === "manuel" ? null : dateReprise(delaiMinutes, maintenant),
    // Nouvelle pause : la relance de l'équipe (transfert sans réponse) repart.
    ...(conversation.ia_active ? { transfert_relance_le: null } : {}),
  };
  const { error } = await supabase.from("conversations").update(maj).eq("id", conversation.id);
  if (error) throw new ErreurConversation("Mise en pause de l'IA impossible", error.code);
  return maj;
}

export async function reprendreIa(supabase: SupabaseClient, conversationId: string) {
  const { error } = await supabase
    .from("conversations")
    .update({ ia_active: true, ia_pause_raison: null, ia_pause_le: null, ia_reprise_prevue_le: null })
    .eq("id", conversationId);
  if (error) throw new ErreurConversation("Reprise de l'IA impossible", error.code);
}

export function repriseEchue(conversation: Pick<Conversation, "ia_active" | "ia_reprise_prevue_le">, maintenant = new Date()) {
  return (
    !conversation.ia_active &&
    !!conversation.ia_reprise_prevue_le &&
    new Date(conversation.ia_reprise_prevue_le).getTime() <= maintenant.getTime()
  );
}

// Reprise automatique : conversations dont la reprise prévue est passée.
export async function reprendreConversationsEchues(supabase: SupabaseClient, maintenant: Date = new Date()) {
  const { data, error } = await supabase
    .from("conversations")
    .update({ ia_active: true, ia_pause_raison: null, ia_pause_le: null, ia_reprise_prevue_le: null })
    .eq("ia_active", false)
    .lte("ia_reprise_prevue_le", maintenant.toISOString())
    .select("id");
  if (error) throw new ErreurConversation("Reprise automatique impossible", error.code);
  return ((data ?? []) as { id: string }[]).length;
}

// Délai de reprise de l'assistant (minutes), 120 par défaut.
export async function delaiRepriseAssistant(supabase: SupabaseClient, automatisationId: string | null | undefined) {
  if (!automatisationId) return DELAI_REPRISE_PAR_DEFAUT_MINUTES;
  const { data, error } = await supabase
    .from("automatisations")
    .select("delai_reprise_ia_minutes")
    .eq("id", automatisationId)
    .maybeSingle();
  const delai = (data as { delai_reprise_ia_minutes?: number } | null)?.delai_reprise_ia_minutes;
  return error || typeof delai !== "number" ? DELAI_REPRISE_PAR_DEFAUT_MINUTES : delai;
}

// Message humain (écho de l'app ou réponse depuis la boîte de réception) :
// l'IA se met en pause, ou sa reprise est repoussée.
export async function signalerMessageHumain(
  supabase: SupabaseClient,
  conversation: Conversation,
  automatisationId: string | null | undefined,
  maintenant: Date = new Date()
) {
  const delai = await delaiRepriseAssistant(supabase, automatisationId);
  return mettreIaEnPause(supabase, conversation, "echo_humain", delai, maintenant);
}

// Transfert à l'équipe sans réponse depuis 15 minutes (migration 076) : le
// client a reçu « je te réponds ici très vite » / « un membre de l'équipe
// reviendra vers vous » ; l'équipe est relancée une fois (notification).
export const DELAI_RELANCE_TRANSFERT_MS = 15 * 60_000;
export async function relancerTransfertsSansReponse(supabase: SupabaseClient, maintenant: Date = new Date()): Promise<number> {
  const { data } = await supabase
    .from("conversations")
    .select("id, gestionnaire_id, ia_pause_le")
    .eq("ia_active", false)
    .eq("ia_pause_raison", "transfert_outil")
    .neq("statut", "resolu")
    .is("transfert_relance_le", null)
    .lt("ia_pause_le", new Date(maintenant.getTime() - DELAI_RELANCE_TRANSFERT_MS).toISOString())
    .gt("ia_pause_le", new Date(maintenant.getTime() - 24 * 3600_000).toISOString())
    .limit(50);
  let relancees = 0;
  for (const v of (data ?? []) as { id: string; gestionnaire_id: string; ia_pause_le: string }[]) {
    const { data: marque } = await supabase.from("conversations").update({ transfert_relance_le: maintenant.toISOString() }).eq("id", v.id).is("transfert_relance_le", null).select("id");
    if (!marque?.length) continue;
    // L'équipe a déjà répondu depuis le transfert : rien à relancer.
    const { count } = await supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", v.id)
      .eq("auteur", "humain")
      .gt("created_at", v.ia_pause_le);
    if ((count ?? 0) > 0) continue;
    await supabase.from("notifications").insert({
      gestionnaire_id: v.gestionnaire_id,
      type: "transfert_relance",
      titre: "Un client attend votre réponse",
      message: "Une conversation vous a été transférée il y a plus de 15 minutes et votre client attend toujours une réponse : l'assistant lui a dit que vous reveniez vers lui.",
      lien: `/dashboard/messages?c=${v.id}`,
    });
    relancees++;
  }
  return relancees;
}
