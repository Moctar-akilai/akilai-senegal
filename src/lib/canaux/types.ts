import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Format commun des canaux (phase 1a du cahier des charges).
//
// Chaque canal (WhatsApp aujourd'hui ; Messenger, Instagram, e-mail… plus
// tard) a un connecteur qui :
//   1. transforme un événement du fournisseur en MessageCommun ;
//   2. envoie un message commun ;
//   3. déclare ses capacités (fenêtre de réponse, longueur, boutons, médias).
// Tout le reste (conversations, passage de main, assistant IA) ne connaît
// que ce format et ne dépend d'aucun fournisseur.
// ============================================================================

export type Canal = "whatsapp" | "messenger" | "instagram" | "facebook" | "tiktok" | "linkedin" | "email";

export type DirectionMessage = "entrant" | "sortant";
export type AuteurMessage = "client" | "ia" | "humain" | "systeme";
export type TypeMessage = "texte" | "audio" | "image" | "document" | "autre";

export type StatutLivraison =
  | "recu"
  | "en_attente"
  | "en_file"
  | "envoye"
  | "livre"
  | "lu"
  | "non_livre"
  | "echec";

// Message dans le format commun, avant enregistrement.
export type MessageCommun = {
  canal: Canal;
  direction: DirectionMessage;
  auteur: AuteurMessage;
  type: TypeMessage;
  contenu: string | null;
  // Média stocké chez AkilAI (chemin dans le stockage Supabase) ou URL.
  mediaUrl?: string | null;
  mediaType?: string | null;
  transcription?: string | null;
  // Identifiant du message chez le fournisseur (MessageSid, wamid…) : unique,
  // sert au dédoublonnage.
  identifiantFournisseur?: string | null;
  statutLivraison?: StatutLivraison | null;
  importe?: boolean;
  // Données propres au canal (publicité d'origine, référence…).
  metadonnees?: Record<string, unknown>;
  // Date du message chez le fournisseur (à défaut : maintenant).
  date?: string | null;
};

// Interlocuteur et numéro/compte concernés par un événement entrant.
export type CibleMessage = {
  // Identifiant du client chez le fournisseur (numéro E.164 pour WhatsApp).
  identifiantContact: string;
  // Identifiant du compte de l'entreprise (numéro E.164 pour WhatsApp).
  identifiantCompte: string;
};

// Pièce jointe qu'un humain peut envoyer sur ce canal.
export type MediaSortant = {
  type: Extract<TypeMessage, "image" | "document">;
  typesMime: string[];
  tailleMaxOctets: number;
};

export type CapacitesCanal = {
  // Délai pendant lequel une réponse libre est permise après le dernier
  // message du client (null : pas de fenêtre).
  fenetreReponseMs: number | null;
  longueurMax: number;
  boutons: boolean;
  medias: TypeMessage[];
  mediasSortants: MediaSortant[];
  // Le texte est affiché tel quel (pas de markdown).
  markdown: boolean;
  libelle: string;
};

export type DemandeEnvoi = {
  supabase: SupabaseClient;
  conversationId: string;
  // Compte de l'entreprise qui envoie et destinataire (format du canal).
  depuis: string;
  vers: string;
  message: Pick<MessageCommun, "contenu" | "auteur">;
};

export type ResultatEnvoi = { messageId: string; identifiantFournisseur: string };

export interface Connecteur<EvenementFournisseur = unknown> {
  canal: Canal;
  capacites: CapacitesCanal;
  // Transforme un événement du fournisseur en message commun (null : ce
  // n'est pas un message).
  versMessageCommun(evenement: EvenementFournisseur): (MessageCommun & { cible: CibleMessage }) | null;
  envoyer(demande: DemandeEnvoi): Promise<ResultatEnvoi>;
}
