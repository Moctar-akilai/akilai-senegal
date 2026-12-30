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
  nature: "commentaire" | "reponse_publique" | "reponse_privee" | "modele" | null;
  statutLivraison: string | null;
  importe: boolean;
  // Message retiré par le client (Instagram, Messenger) : contenu effacé.
  retire: boolean;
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

// Modèle approuvé, envoyable dans cette conversation (WhatsApp).
export type ModeleEnvoyable = {
  id: string;
  nom: string;
  categorie: "utilitaire" | "marketing" | "authentification";
  corps: string;
  variables: { nom: string; exemple: string }[];
  entete: string | null;
  pied: string | null;
  boutons: ({ type: "reponse_rapide"; titre: string } | { type: "url"; titre: string; url: string })[];
  // Crédits débités pour un envoi à ce contact (tarif par catégorie et pays).
  credits?: number | null;
};

// Panneau du contact (à droite) : identité, accord WhatsApp, segments et
// prochains rendez-vous.
export type FicheContactVue = {
  id: string;
  nom: string | null;
  telephone: string | null;
  // Photo de profil (Messenger, Instagram), URL de Meta qui expire.
  photo: string | null;
  identifiant: string | null;
  email: string | null;
  canalOrigine: string | null;
  consentement: "oui" | "non" | "inconnu";
  consentementLe: string | null;
  stop: boolean;
  segments: { id: string; nom: string }[];
  rendezVous: { id: string; titre: string | null; debut: string }[];
};

export type ConversationDetail = {
  fiche: FicheContactVue;
  // WhatsApp : modèles approuvés du numéro et accord marketing du contact.
  modeles: ModeleEnvoyable[];
  consentementMarketing: "oui" | "non" | "inconnu";
  id: string;
  canal: string;
  statut: string;
  iaActive: boolean;
  iaPauseRaison: string | null;
  iaRepriseLe: string | null;
  nonLus: number;
  etiquettes: string[];
  contact: { id: string; nom: string | null; telephone: string | null; photo: string | null };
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
