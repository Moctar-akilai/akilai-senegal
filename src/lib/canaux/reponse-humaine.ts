import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { capacitesCanal } from "./index";
import { COLONNES_CONVERSATION, signalerMessageHumain, type Conversation } from "./conversations";
import type { MediaSortant } from "./types";
import { MESSAGE_HORS_FENETRE, messageHorsFenetre } from "./boite";
import { ErreurHorsFenetre24h, envoyerTexteLibreWhatsApp, estDansFenetre24h, type DependancesEnvoi } from "@/lib/whatsapp/envoi";
import { envoyerMessageSocial, ErreurEnvoiSocial, lireCompteSocial } from "@/lib/meta-social/envoi";
import type { Requete } from "@/lib/meta-social/graph";

// ============================================================================
// Réponse d'un humain depuis la boîte de réception du dashboard.
//
// - La conversation doit appartenir au gestionnaire de la session.
// - Fenêtre du canal (24 h pour WhatsApp, Messenger et Instagram, calculée
//   sur la conversation) : hors fenêtre, rien n'est envoyé.
// - Facebook / Instagram : messages privés via src/lib/meta-social/envoi.ts ;
//   les commentaires ont leurs propres réponses (meta-social/commentaires.ts).
// - Pièce jointe : le navigateur l'envoie d'abord dans le bucket privé
//   medias-messages grâce à une URL d'envoi signée délivrée ici
//   (preparerPieceJointe), dans un dossier propre à la conversation ; le
//   serveur revérifie ensuite son type et sa taille avant l'envoi.
// - Après l'envoi, l'IA se met en pause comme pour un écho de l'app
//   WhatsApp Business (même règle de reprise).
// ============================================================================

export const BUCKET_MEDIAS = "medias-messages";
const DUREE_URL_SIGNEE_S = 60 * 60;

export class ErreurReponse extends Error {
  constructor(message: string, public statut = 400) {
    super(message);
    this.name = "ErreurReponse";
  }
}

export { MESSAGE_HORS_FENETRE };

export async function conversationDuGestionnaire(supabase: SupabaseClient, gestionnaireId: string, conversationId: string) {
  const { data, error } = await supabase
    .from("conversations")
    .select(COLONNES_CONVERSATION)
    .eq("id", conversationId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (error) throw new ErreurReponse("Lecture de la conversation impossible.", 500);
  if (!data) throw new ErreurReponse("Conversation introuvable.", 404);
  return data as Conversation;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
};

export function regleMediaSortant(medias: MediaSortant[], typeMime: string) {
  return medias.find((m) => m.typesMime.includes(typeMime)) ?? null;
}

export function dossierPiecesJointes(gestionnaireId: string, conversationId: string) {
  return `${gestionnaireId}/sortants/${conversationId}`;
}

function nomFichierPropre(nom: unknown) {
  const texte = typeof nom === "string" ? nom.trim() : "";
  return texte.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120) || null;
}

// URL d'envoi signée pour une pièce jointe (valable 2 h côté Supabase).
export async function preparerPieceJointe(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; conversationId: string; typeMime: unknown; taille: unknown }
) {
  const conversation = await conversationDuGestionnaire(supabase, demande.gestionnaireId, demande.conversationId);
  const typeMime = typeof demande.typeMime === "string" ? demande.typeMime : "";
  const regle = regleMediaSortant(capacitesCanal(conversation.canal).mediasSortants, typeMime);
  if (!regle) throw new ErreurReponse("Type de fichier non accepté : image JPEG ou PNG, PDF, Word, Excel, PowerPoint ou texte.");
  const taille = Number(demande.taille);
  if (!Number.isFinite(taille) || taille <= 0 || taille > regle.tailleMaxOctets) {
    throw new ErreurReponse(`Fichier trop lourd : ${Math.round(regle.tailleMaxOctets / 1024 / 1024)} Mo au plus pour ce type.`);
  }
  const chemin = `${dossierPiecesJointes(demande.gestionnaireId, conversation.id)}/${randomUUID()}.${EXTENSIONS[typeMime] ?? "bin"}`;
  const { data, error } = await supabase.storage.from(BUCKET_MEDIAS).createSignedUploadUrl(chemin);
  if (error || !data) throw new ErreurReponse("Préparation de l'envoi du fichier impossible.", 500);
  return { bucket: BUCKET_MEDIAS, chemin: data.path, jeton: data.token };
}

// Vérifie la pièce jointe réellement stockée (taille et type déclarés au
// stockage) et renvoie une URL signée lisible par Twilio.
async function verifierPieceJointe(
  supabase: SupabaseClient,
  gestionnaireId: string,
  conversation: Conversation,
  pieceJointe: { chemin: unknown; nomFichier?: unknown }
) {
  const chemin = typeof pieceJointe.chemin === "string" ? pieceJointe.chemin : "";
  const dossier = dossierPiecesJointes(gestionnaireId, conversation.id);
  const nom = chemin.slice(dossier.length + 1);
  if (!chemin.startsWith(`${dossier}/`) || !/^[0-9a-f-]{36}\.[a-z]+$/.test(nom)) {
    throw new ErreurReponse("Pièce jointe invalide.");
  }
  const { data: fichiers, error } = await supabase.storage.from(BUCKET_MEDIAS).list(dossier, { search: nom, limit: 1 });
  const fichier = (fichiers ?? []).find((f) => f.name === nom);
  if (error || !fichier) throw new ErreurReponse("Pièce jointe introuvable : renvoyez le fichier.");
  const meta = (fichier.metadata ?? {}) as { size?: number; mimetype?: string };
  const typeMime = meta.mimetype ?? "";
  const regle = regleMediaSortant(capacitesCanal(conversation.canal).mediasSortants, typeMime);
  if (!regle || !meta.size || meta.size > regle.tailleMaxOctets) {
    throw new ErreurReponse("Type ou taille de fichier non accepté par ce canal.");
  }
  const { data: signe, error: erreurSigne } = await supabase.storage
    .from(BUCKET_MEDIAS)
    .createSignedUrl(chemin, DUREE_URL_SIGNEE_S);
  if (erreurSigne || !signe) throw new ErreurReponse("Lecture de la pièce jointe impossible.", 500);
  return { chemin, url: signe.signedUrl, type: regle.type, typeMime, nomFichier: nomFichierPropre(pieceJointe.nomFichier) };
}

// Étiquettes d'une conversation : 10 au plus, 30 caractères chacune,
// sans doublon (casse ignorée).
export function lireEtiquettes(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > 10) return null;
  const vues = new Set<string>();
  const resultat: string[] = [];
  for (const e of v) {
    if (typeof e !== "string") return null;
    const t = e.trim().replace(/\s+/g, " ");
    if (!t || t.length > 30) return null;
    if (vues.has(t.toLowerCase())) continue;
    vues.add(t.toLowerCase());
    resultat.push(t);
  }
  return resultat;
}

export type DemandeReponseHumaine = {
  gestionnaireId: string;
  conversationId: string;
  texte: unknown;
  pieceJointe?: { chemin: unknown; nomFichier?: unknown } | null;
};

export async function repondreDepuisDashboard(
  supabase: SupabaseClient,
  demande: DemandeReponseHumaine,
  deps: DependancesEnvoi & { requete?: Requete } = {}
) {
  const conversation = await conversationDuGestionnaire(supabase, demande.gestionnaireId, demande.conversationId);
  const capacites = capacitesCanal(conversation.canal);
  const texte = typeof demande.texte === "string" ? demande.texte.trim() : "";
  if (!texte && !demande.pieceJointe) throw new ErreurReponse("Message vide.");
  if (texte.length > capacites.longueurMax) {
    throw new ErreurReponse(`Message trop long (${capacites.longueurMax} caractères au plus).`);
  }
  const maintenant = deps.maintenant?.() ?? new Date();
  if (capacites.fenetreReponseMs !== null && !conversation.publication_id && !estDansFenetre24h(conversation.dernier_entrant_le, maintenant)) {
    throw new ErreurReponse(messageHorsFenetre(conversation.canal), 409);
  }

  // Facebook / Instagram : messages privés seulement ; les commentaires ont
  // leurs propres réponses (publique, privée).
  if (conversation.canal !== "whatsapp") {
    return repondreSocialDepuisDashboard(supabase, demande, conversation, texte, maintenant, deps);
  }

  // Numéro de l'entreprise (celui de la conversation) et numéro du client.
  const [{ data: compte }, { data: contact }] = await Promise.all([
    conversation.channel_account_id
      ? supabase
          .from("channel_accounts")
          .select("numero_e164, automatisation_id")
          .eq("id", conversation.channel_account_id)
          .eq("gestionnaire_id", demande.gestionnaireId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("contacts")
      .select("telephone")
      .eq("id", conversation.contact_id)
      .eq("gestionnaire_id", demande.gestionnaireId)
      .maybeSingle(),
  ]);
  const numero = (compte as { numero_e164: string | null } | null)?.numero_e164;
  const telephone = (contact as { telephone: string | null } | null)?.telephone;
  if (!numero) {
    throw new ErreurReponse("Le numéro WhatsApp de cette conversation n'est plus connecté : impossible de répondre d'ici.", 409);
  }
  if (!telephone) throw new ErreurReponse("Numéro du client introuvable.", 409);

  const media = demande.pieceJointe
    ? await verifierPieceJointe(supabase, demande.gestionnaireId, conversation, demande.pieceJointe)
    : undefined;

  let resultat;
  try {
    resultat = await envoyerTexteLibreWhatsApp(
      {
        supabase,
        conversationId: conversation.id,
        from: `whatsapp:${numero}`,
        to: `whatsapp:${telephone}`,
        corps: texte,
        auteur: "humain",
        media,
        metadonnees: { source: "dashboard" },
      },
      deps
    );
  } catch (erreur) {
    if (erreur instanceof ErreurHorsFenetre24h) throw new ErreurReponse(MESSAGE_HORS_FENETRE, 409);
    console.error("[reponse-humaine] Envoi impossible", {
      conversation: conversation.id,
      erreur: erreur instanceof Error ? erreur.message.slice(0, 120) : "inconnue",
    });
    throw new ErreurReponse("Le message n'a pas pu être envoyé. Réessayez dans un instant.", 502);
  }

  const automatisationId = (compte as { automatisation_id: string | null } | null)?.automatisation_id ?? null;
  await apresReponseHumaine(supabase, demande.gestionnaireId, conversation, automatisationId, maintenant);
  return { messageId: resultat.messageId };
}

async function repondreSocialDepuisDashboard(
  supabase: SupabaseClient,
  demande: DemandeReponseHumaine,
  conversation: Conversation,
  texte: string,
  maintenant: Date,
  deps: DependancesEnvoi & { requete?: Requete }
) {
  if (conversation.publication_id || conversation.canal === "facebook") {
    throw new ErreurReponse("Répondez au commentaire publiquement ou en privé.", 409);
  }
  const [compte, { data: contact }] = await Promise.all([
    conversation.channel_account_id ? lireCompteSocial(supabase, conversation.channel_account_id) : Promise.resolve(null),
    supabase
      .from("contacts")
      .select("identifiant_externe")
      .eq("id", conversation.contact_id)
      .eq("gestionnaire_id", demande.gestionnaireId)
      .maybeSingle(),
  ]);
  const destinataire = (contact as { identifiant_externe: string | null } | null)?.identifiant_externe;
  if (!compte || compte.gestionnaire_id !== demande.gestionnaireId) {
    throw new ErreurReponse("Ce compte n'est plus connecté : impossible de répondre d'ici.", 409);
  }
  if (!destinataire) throw new ErreurReponse("Destinataire introuvable.", 409);

  const media = demande.pieceJointe
    ? await verifierPieceJointe(supabase, demande.gestionnaireId, conversation, demande.pieceJointe)
    : undefined;

  let resultat;
  try {
    resultat = await envoyerMessageSocial(
      {
        supabase,
        conversationId: conversation.id,
        destinataire,
        corps: texte,
        auteur: "humain",
        media,
        metadonnees: { source: "dashboard" },
      },
      { requete: deps.requete, maintenant: deps.maintenant }
    );
  } catch (erreur) {
    if (erreur instanceof ErreurEnvoiSocial) {
      if (erreur.code === "hors_fenetre") throw new ErreurReponse(messageHorsFenetre(conversation.canal), 409);
      if (erreur.code === "compte_indisponible") throw new ErreurReponse(erreur.message, 409);
    }
    console.error("[reponse-humaine] Envoi Meta impossible", {
      conversation: conversation.id,
      erreur: erreur instanceof Error ? erreur.message.slice(0, 120) : "inconnue",
    });
    throw new ErreurReponse("Le message n'a pas pu être envoyé. Réessayez dans un instant.", 502);
  }
  await apresReponseHumaine(supabase, demande.gestionnaireId, conversation, compte.automatisation_id, maintenant);
  return { messageId: resultat.messageId };
}

export async function apresReponseHumaine(
  supabase: SupabaseClient,
  gestionnaireId: string,
  conversation: Conversation,
  automatisationId: string | null,
  maintenant: Date
) {
  // Un humain répond : l'IA se met en pause (ou sa reprise est repoussée),
  // et la conversation est considérée comme lue.
  await signalerMessageHumain(supabase, conversation, automatisationId, maintenant);
  const { error } = await supabase
    .from("conversations")
    .update({ non_lus: 0 })
    .eq("id", conversation.id)
    .eq("gestionnaire_id", gestionnaireId);
  if (error) console.error("[reponse-humaine] Non-lus non remis à zéro", { conversation: conversation.id, code: error.code });
}
