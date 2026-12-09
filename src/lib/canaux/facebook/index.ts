import type { CapacitesCanal, Connecteur } from "../types";
import { FENETRE_SERVICE_CLIENT_MS } from "@/lib/whatsapp/envoi";
import { envoyerDepuisConnecteurMeta, messageCommunDepuisMeta, type EvenementMessagingMeta } from "../meta-commun";

// ============================================================================
// Connecteurs Facebook (app Meta n° 2 « AkilAI Social ») :
// - messenger : messages privés de la Page (fenêtre de 24 h, texte limité à
//   2 000 caractères, pas de markdown) ;
// - facebook : commentaires des publications de la Page (pas de fenêtre ;
//   réponses publiques courtes, une seule réponse privée par commentaire
//   dans les 7 jours, voir src/lib/meta-social/commentaires.ts).
// Réception : src/lib/meta-social/reception.ts → traitement.ts.
// ============================================================================

export const CAPACITES_MESSENGER: CapacitesCanal = {
  fenetreReponseMs: FENETRE_SERVICE_CLIENT_MS,
  longueurMax: 2000,
  boutons: false,
  medias: ["texte", "audio", "image", "document"],
  // Pièces jointes Messenger : 25 Mo au plus.
  mediasSortants: [
    { type: "image", typesMime: ["image/jpeg", "image/png", "image/gif"], tailleMaxOctets: 8 * 1024 * 1024 },
    { type: "document", typesMime: ["application/pdf"], tailleMaxOctets: 16 * 1024 * 1024 },
  ],
  markdown: false,
  libelle: "Messenger",
};

export const CAPACITES_COMMENTAIRES_FACEBOOK: CapacitesCanal = {
  fenetreReponseMs: null,
  // Réponse publique courte (consigne donnée à l'assistant).
  longueurMax: 600,
  boutons: false,
  medias: ["texte", "image"],
  mediasSortants: [],
  markdown: false,
  libelle: "Facebook (commentaires publics)",
};

export const connecteurMessenger: Connecteur<EvenementMessagingMeta> = {
  canal: "messenger",
  capacites: CAPACITES_MESSENGER,
  versMessageCommun: (evenement) => messageCommunDepuisMeta("messenger", evenement),
  envoyer: envoyerDepuisConnecteurMeta,
};

// Les commentaires n'ont pas de « message » au sens Messenger : ils sont
// traduits par src/lib/meta-social/traitement.ts. Les envois passent par
// les réponses publiques / privées (commentaires.ts).
export const connecteurFacebookCommentaires: Connecteur<never> = {
  canal: "facebook",
  capacites: CAPACITES_COMMENTAIRES_FACEBOOK,
  versMessageCommun: () => null,
  async envoyer() {
    throw new Error("Commentaires Facebook : utiliser la réponse publique ou privée.");
  },
};
