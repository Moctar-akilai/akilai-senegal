// Accord marketing WhatsApp : types et libellés, sans dépendance serveur.

export type Consentement = "oui" | "non" | "inconnu";
export type SourceConsentement = "formulaire" | "conversation" | "import" | "qr_code" | "publicite" | "stop" | "start";

export const SOURCES_SAISIES: SourceConsentement[] = ["formulaire", "conversation", "import", "qr_code", "publicite"];

export const LIBELLE_SOURCE: Record<SourceConsentement, string> = {
  formulaire: "Formulaire",
  conversation: "Conversation",
  import: "Import",
  qr_code: "QR code",
  publicite: "Publicité",
  stop: "Message STOP",
  start: "Message START",
};

export const LIBELLE_CONSENTEMENT: Record<Consentement, string> = {
  oui: "Accord donné",
  non: "Refus",
  inconnu: "Inconnu",
};
