import type { MediaSortant } from "@/lib/canaux/types";

export type MessageVue = {
  id: string;
  direction: string;
  auteur: string;
  type: string;
  contenu: string | null;
  transcription: string | null;
  mediaSigne: string | null;
  mediaType: string | null;
  nomFichier: string | null;
  // « dashboard », « app_whatsapp_business », « historique »…
  source: string | null;
  // Commentaires : « commentaire », « reponse_publique » ou « reponse_privee ».
  nature: "commentaire" | "reponse_publique" | "reponse_privee" | null;
  statutLivraison: string | null;
  importe: boolean;
  date: string;
};

export type CommentaireVue = {
  id: string;
  texte: string | null;
  date: string;
  reponduPubliquement: boolean;
  reponsePriveeEnvoyee: boolean;
  // Date limite de la réponse privée (7 jours après le commentaire).
  limitePrivee: string;
};

export type NoteVue = { id: string; contenu: string; created_at: string };

export type ConversationDetail = {
  id: string;
  canal: string;
  statut: string;
  iaActive: boolean;
  iaPauseRaison: string | null;
  iaRepriseLe: string | null;
  nonLus: number;
  etiquettes: string[];
  contact: { id: string; nom: string | null; telephone: string | null };
  numeroEntreprise: string | null;
  peutRepondre: boolean;
  dansFenetre: boolean;
  finFenetre: string | null;
  longueurMax: number;
  mediasSortants: MediaSortant[];
  messages: MessageVue[];
  notes: NoteVue[];
  // Fil de commentaires (Facebook, Instagram) : publication et commentaires
  // auxquels on peut répondre.
  publication: { id: string; lien: string | null } | null;
  commentaires: CommentaireVue[];
  // Nom de la Page / du compte Instagram de la conversation.
  compteNom: string | null;
};
