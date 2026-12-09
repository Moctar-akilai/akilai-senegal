import type { CapacitesCanal, Connecteur } from "../types";
import { FENETRE_SERVICE_CLIENT_MS } from "@/lib/whatsapp/envoi";
import { envoyerDepuisConnecteurMeta, messageCommunDepuisMeta, type EvenementMessagingMeta } from "../meta-commun";

// ============================================================================
// Connecteur Instagram (API Instagram avec Facebook Login, jeton de la Page
// reliée) : messages Direct (fenêtre de 24 h, texte de moins de 1 000
// caractères, images PNG/JPEG de 8 Mo au plus) et commentaires (réponses
// publiques courtes, une réponse privée par commentaire dans les 7 jours).
// Les conversations Direct et les fils de commentaires partagent le canal
// « instagram » ; un fil de commentaires porte publication_id.
// ============================================================================

export const CAPACITES_INSTAGRAM: CapacitesCanal = {
  fenetreReponseMs: FENETRE_SERVICE_CLIENT_MS,
  longueurMax: 1000,
  boutons: false,
  medias: ["texte", "audio", "image"],
  mediasSortants: [{ type: "image", typesMime: ["image/jpeg", "image/png"], tailleMaxOctets: 8 * 1024 * 1024 }],
  markdown: false,
  libelle: "Instagram",
};

export const CAPACITES_COMMENTAIRES_INSTAGRAM: CapacitesCanal = {
  fenetreReponseMs: null,
  longueurMax: 600,
  boutons: false,
  medias: ["texte"],
  mediasSortants: [],
  markdown: false,
  libelle: "Instagram (commentaires publics)",
};

export const connecteurInstagram: Connecteur<EvenementMessagingMeta> = {
  canal: "instagram",
  capacites: CAPACITES_INSTAGRAM,
  versMessageCommun: (evenement) => messageCommunDepuisMeta("instagram", evenement),
  envoyer: envoyerDepuisConnecteurMeta,
};
