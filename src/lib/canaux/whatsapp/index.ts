import { CONTENU_CONTINUER } from "@/lib/commandes/menu-suite";
import { clesReponseFlow, lireReponseFlow } from "@/lib/restaurant/flows/flow-commun";
import type { CapacitesCanal, CibleMessage, Connecteur, DemandeEnvoi, MessageCommun, TypeMessage } from "../types";
import { FENETRE_SERVICE_CLIENT_MS, envoyerTexteLibreWhatsApp } from "@/lib/whatsapp/envoi";
import { numeroSansPrefixeWhatsApp } from "@/lib/whatsapp/twilio";

// ============================================================================
// Connecteur WhatsApp. Il regroupe le code existant du canal :
// - réception Twilio (src/lib/whatsapp/reception.ts → traitement.ts) : seule
//   source des messages entrants ;
// - événements Meta de la coexistence (meta-reception.ts →
//   meta-traitement.ts) : échos de l'app WhatsApp Business, historique,
//   contacts, déconnexion ;
// - envoi (envoi.ts) : seul point d'envoi, via l'API Twilio, fenêtre de 24 h
//   calculée sur la conversation.
// Ici : capacités du canal, traduction d'un message Twilio dans le format
// commun et envoi. Les échos Meta sont traduits dans meta-traitement.ts.
// ============================================================================

export const CAPACITES_WHATSAPP: CapacitesCanal = {
  fenetreReponseMs: FENETRE_SERVICE_CLIENT_MS,
  longueurMax: 4096,
  // Les boutons interactifs exigent des modèles de contenu Twilio : pas
  // encore utilisés.
  boutons: false,
  medias: ["texte", "audio", "image", "document"],
  // Limites WhatsApp (via Twilio) pour les envois : images 5 Mo (JPEG,
  // PNG), documents 16 Mo.
  mediasSortants: [
    { type: "image", typesMime: ["image/jpeg", "image/png"], tailleMaxOctets: 5 * 1024 * 1024 },
    {
      type: "document",
      typesMime: [
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "text/plain",
      ],
      tailleMaxOctets: 16 * 1024 * 1024,
    },
  ],
  markdown: false,
  libelle: "WhatsApp",
};

export type ParamsTwilio = Record<string, string>;

export function typeDepuisContentType(contentType: string | null | undefined): TypeMessage {
  const t = (contentType ?? "").toLowerCase();
  if (t.startsWith("audio/")) return "audio";
  if (t.startsWith("image/")) return "image";
  if (t.startsWith("application/") || t.startsWith("text/")) return "document";
  return "autre";
}

const LIBELLES_TYPE: Record<TypeMessage, string> = {
  texte: "message",
  audio: "message vocal",
  image: "image reçue",
  document: "document reçu",
  autre: "média reçu",
};

// Publicité « clic vers WhatsApp » d'origine (paramètres Referral* de Twilio).
function publiciteOrigine(params: ParamsTwilio) {
  const champs: Record<string, string> = {
    source_url: params.ReferralSourceUrl,
    source_id: params.ReferralSourceId,
    source_type: params.ReferralSourceType,
    titre: params.ReferralHeadline,
    texte: params.ReferralBody,
    ctwa_clid: params.ReferralCtwaClid,
  };
  const publicite = Object.fromEntries(Object.entries(champs).filter(([, v]) => typeof v === "string" && v.length > 0));
  return Object.keys(publicite).length > 0 ? publicite : null;
}

// Message Twilio (webhook entrant) → format commun. Le média audio est
// téléchargé et transcrit ensuite par le traitement (mediaUrl = URL Twilio
// à ce stade, remplacée par le chemin de stockage).
export function messageCommunDepuisTwilio(params: ParamsTwilio): (MessageCommun & { cible: CibleMessage }) | null {
  const identifiantContact = numeroSansPrefixeWhatsApp(params.From ?? "");
  const identifiantCompte = numeroSansPrefixeWhatsApp(params.To ?? "");
  if (!identifiantContact || !identifiantCompte) return null;

  const corps = (params.Body ?? "").trim();
  const nbMedias = Number(params.NumMedia ?? "0");
  const type: TypeMessage = nbMedias > 0 ? typeDepuisContentType(params.MediaContentType0) : "texte";
  const publicite = publiciteOrigine(params);
  // Réponse à une liste ou à des boutons (messages interactifs du module
  // Restaurant) : identifiant du choix gardé pour l'assistant.
  const idChoix = (params.ListId || params.ButtonPayload || "").slice(0, 200);
  const titreChoix = (params.ListTitle || params.ButtonText || corps).slice(0, 100);
  // Réponse du menu WhatsApp (« Valider ma commande ») : jeton du Flow et
  // lignes retirées seulement (rien d'autre n'est gardé). Twilio la transmet
  // dans InteractiveData ({"flowResponse":{…}}) et FlowData (JSON encodé deux
  // fois). Fin de Flow reconnue même sans jeton lisible : message
  // « interactive » sans choix de liste ni de bouton, avec une de ces données.
  const flow = lireReponseFlow(params.InteractiveData) ?? lireReponseFlow(params.FlowData);
  const finFlow = Boolean(flow) || (params.MessageType === "interactive" && !idChoix && Boolean(params.InteractiveData || params.FlowData));
  if (finFlow) {
    console.info("[restaurant] Flow : fin reçue", {
      message_sid: params.MessageSid ?? params.SmsSid ?? null,
      message_type: params.MessageType ?? null,
      champs: ["InteractiveData", "FlowData", "Body", "ButtonPayload", "ListId", "NumMedia"].filter((k) => Boolean(params[k]) && params[k] !== "0"),
      cles_reponse: clesReponseFlow(params.InteractiveData ?? params.FlowData),
      jeton_lu: Boolean(flow),
      lignes_retirees: flow?.retirer.length ?? 0,
    });
  }
  // Position partagée par le client (zones de livraison par rayon).
  const lat = Number(params.Latitude);
  const lng = Number(params.Longitude);
  const localisation =
    params.Latitude && params.Longitude && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { latitude: lat, longitude: lng, ...(params.Address ? { adresse: params.Address.slice(0, 200) } : {}), ...(params.Label ? { libelle: params.Label.slice(0, 100) } : {}) }
      : null;

  return {
    canal: "whatsapp",
    direction: "entrant",
    auteur: "client",
    type,
    contenu:
      corps ||
      (localisation ? `(position partagée${localisation.adresse ? ` : ${localisation.adresse}` : ""})` : null) ||
      (idChoix ? titreChoix : null) ||
      (flow?.continuer ? CONTENU_CONTINUER : null) ||
      (finFlow ? "(commande enregistrée depuis le menu WhatsApp)" : null) ||
      (type === "texte" || type === "audio" ? null : `(${LIBELLES_TYPE[type]})`),
    mediaUrl: nbMedias > 0 ? params.MediaUrl0 ?? null : null,
    mediaType: nbMedias > 0 ? params.MediaContentType0 ?? null : null,
    identifiantFournisseur: params.MessageSid ?? params.SmsSid ?? null,
    statutLivraison: "recu",
    metadonnees: {
      fournisseur: "twilio",
      ...(params.ProfileName ? { nom_profil: params.ProfileName } : {}),
      ...(publicite ? { publicite } : {}),
      ...(idChoix ? { interactif_choix: `${titreChoix} (${idChoix})` } : {}),
      ...(localisation ? { localisation_client: localisation } : {}),
      ...(flow ? { flow_reponse: flow } : {}),
      ...(finFlow ? { flow_fin: true } : {}),
    },
    cible: { identifiantContact, identifiantCompte },
  };
}

export const connecteurWhatsApp: Connecteur<ParamsTwilio> = {
  canal: "whatsapp",
  capacites: CAPACITES_WHATSAPP,
  versMessageCommun: messageCommunDepuisTwilio,
  async envoyer(demande: DemandeEnvoi) {
    const resultat = await envoyerTexteLibreWhatsApp({
      supabase: demande.supabase,
      conversationId: demande.conversationId,
      from: demande.depuis,
      to: demande.vers,
      corps: demande.message.contenu ?? "",
      auteur: demande.message.auteur === "client" ? "systeme" : demande.message.auteur,
    });
    return { messageId: resultat.messageId, identifiantFournisseur: resultat.messageSid };
  },
};
