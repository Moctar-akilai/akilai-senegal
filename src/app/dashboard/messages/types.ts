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
  statutLivraison: string | null;
  importe: boolean;
  date: string;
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
};
