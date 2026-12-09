import type { Canal, CibleMessage, DemandeEnvoi, MessageCommun, TypeMessage } from "./types";
import { envoyerMessageSocial } from "@/lib/meta-social/envoi";

// ============================================================================
// Format commun des messages Messenger et Instagram Direct (même structure
// « messaging » côté Meta). Utilisé par les connecteurs facebook/ et
// instagram/.
// ============================================================================

export type EvenementMessagingMeta = {
  // Page (Messenger) ou compte Instagram pro qui reçoit le webhook.
  compte: string;
  messaging: Record<string, unknown>;
};

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === "object" && !Array.isArray(v) ? (v as Objet) : {});
const texte = (v: unknown) => (typeof v === "string" && v.trim().length > 0 ? v.trim() : null);

const TYPES_PIECES: Record<string, TypeMessage> = {
  image: "image",
  audio: "audio",
  file: "document",
};

const LIBELLES: Record<string, string> = {
  image: "image reçue",
  audio: "message vocal",
  file: "document reçu",
  video: "vidéo reçue",
  share: "publication partagée",
  story_mention: "mention dans une story",
  ig_reel: "reel partagé",
  reel: "reel partagé",
  template: "message structuré",
  fallback: "lien partagé",
};

export function messageCommunDepuisMeta(
  canal: Extract<Canal, "messenger" | "instagram">,
  evenement: EvenementMessagingMeta
): (MessageCommun & { cible: CibleMessage }) | null {
  const m = evenement.messaging;
  const message = objet(m.message);
  const postback = objet(m.postback);
  const echo = message.is_echo === true;
  const expediteur = texte(objet(m.sender).id);
  const destinataire = texte(objet(m.recipient).id);
  // Contact : l'expéditeur, ou le destinataire pour un écho.
  const contact = echo ? destinataire : expediteur;
  if (!contact) return null;

  const date = typeof m.timestamp === "number" ? new Date(m.timestamp).toISOString() : null;
  const metadonnees: Record<string, unknown> = { fournisseur: "meta" };
  const referral = objet(message.referral ?? m.referral ?? postback.referral);
  if (Object.keys(referral).length > 0) metadonnees.publicite = referral;
  if (echo && typeof message.app_id !== "undefined") metadonnees.app_id = String(message.app_id);

  if (Object.keys(postback).length > 0 && !texte(message.mid)) {
    metadonnees.postback = texte(postback.payload);
    return {
      canal,
      direction: "entrant",
      auteur: "client",
      type: "texte",
      contenu: texte(postback.title) ?? "(bouton)",
      identifiantFournisseur: texte(postback.mid),
      statutLivraison: "recu",
      metadonnees,
      date,
      cible: { identifiantContact: contact, identifiantCompte: evenement.compte },
    };
  }

  const pieces = Array.isArray(message.attachments) ? message.attachments.map(objet) : [];
  const piece = pieces[0];
  const typePiece = piece ? String(piece.type ?? "") : "";
  const type: TypeMessage = piece ? TYPES_PIECES[typePiece] ?? "autre" : "texte";
  const corps = texte(message.text);
  const url = piece ? texte(objet(piece.payload).url) : null;
  if (piece && type === "autre") metadonnees.piece = typePiece;
  if (pieces.length > 1) metadonnees.pieces_supplementaires = pieces.length - 1;
  const replyTo = objet(message.reply_to);
  if (texte(replyTo.mid)) metadonnees.reponse_a = texte(replyTo.mid);

  return {
    canal,
    direction: echo ? "sortant" : "entrant",
    auteur: echo ? "humain" : "client",
    type,
    contenu: corps ?? (type === "texte" || type === "audio" ? null : `(${LIBELLES[typePiece] ?? "pièce jointe"})`),
    mediaUrl: url,
    mediaType: null,
    identifiantFournisseur: texte(message.mid),
    statutLivraison: echo ? "envoye" : "recu",
    metadonnees,
    date,
    cible: { identifiantContact: contact, identifiantCompte: evenement.compte },
  };
}

// Envoi commun : demande.vers = PSID / IGSID du contact.
export async function envoyerDepuisConnecteurMeta(demande: DemandeEnvoi) {
  const r = await envoyerMessageSocial({
    supabase: demande.supabase,
    conversationId: demande.conversationId,
    destinataire: demande.vers,
    corps: demande.message.contenu ?? "",
    auteur: demande.message.auteur === "client" ? "systeme" : demande.message.auteur,
  });
  return { messageId: r.messageId, identifiantFournisseur: r.identifiantFournisseur };
}
