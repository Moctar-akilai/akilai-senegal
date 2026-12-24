import type { SupabaseClient } from "@supabase/supabase-js";
import { noterEntrantSocial } from "./surveillance";
import { genererReponseAssistant, transcrireAudio } from "@/lib/assistant/ia";
import { COLONNES_AUTOMATISATION, repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import {
  enregistrerMessage,
  lireMessageParIdentifiant,
  obtenirConversation,
  signalerMessageHumain,
  type Conversation,
} from "@/lib/canaux/conversations";
import { messageCommunDepuisMeta } from "@/lib/canaux/meta-commun";
import { CAPACITES_COMMENTAIRES_FACEBOOK, CAPACITES_MESSENGER } from "@/lib/canaux/facebook";
import { CAPACITES_COMMENTAIRES_INSTAGRAM, CAPACITES_INSTAGRAM } from "@/lib/canaux/instagram";
import type { MessageCommun } from "@/lib/canaux/types";
import { estGoogleCalendarConnecte } from "@/lib/integrations/statut";
import { COLONNES_COMPTE_SOCIAL, type CompteSocial } from "./connexion";
import { envoyerMessageSocial, lireProfilContact, type DependancesEnvoiSocial } from "./envoi";
import { COLONNES_COMMENTAIRE, repondrePubliquement, type Commentaire } from "./commentaires";
import type { Requete } from "./graph";
import { chargeEffacee } from "./retrait";
import { cleMessageInstagram, variantesIdentifiantInstagram } from "./identifiants";

// ============================================================================
// Traitement en arrière-plan des événements de l'app AkilAI Social
// (webhook_events, fournisseur meta_social), appelé par
// src/lib/whatsapp/traitement.ts (réservation, statut, reprises).
//
// - message_entrant (Messenger, Instagram Direct, bouton) : compte connecté
//   retrouvé par page_id / ig_user_id (inconnu → ignoré), contact par PSID /
//   IGSID (nom et photo si disponibles, jamais fusionné avec un contact
//   WhatsApp), conversation, média (image/document stockés, vocal
//   transcrit), puis réponse de l'assistant (mêmes règles que WhatsApp :
//   pause, inactif, horaires, IA, transfert ; fenêtre de 24 h à l'envoi) ;
// - echo : message envoyé par la Page / le compte depuis Meta Business
//   Suite, Messenger ou l'app Instagram → sortant « humain », IA en pause.
//   Nos propres envois (déjà enregistrés, ou app_id = AkilAI Social) sont
//   ignorés ;
// - commentaire : ligne comments + message dans la conversation de la
//   publication ; réponse publique de l'assistant seulement si le compte a
//   activé « L'assistant répond aux commentaires ». Une réponse de la Page
//   publiée hors d'AkilAI est enregistrée comme humaine (IA en pause).
// Journaux : identifiants techniques seulement.
// ============================================================================

export type ResultatSocial = "message_entrant" | "echo" | "commentaire" | "retrait" | "autre";

// Texte affiché à la place d'un message retiré par le client.
export const TEXTE_MESSAGE_RETIRE = "Message retiré par le client";

export type EvenementSocial = {
  id: string;
  type_evenement: string;
  identifiant_fournisseur: string;
  compte_fournisseur: string | null;
  charge_utile: Record<string, unknown>;
};

export type DependancesSocial = {
  supabase: SupabaseClient;
  genererReponse: typeof genererReponseAssistant;
  transcrire: typeof transcrireAudio;
  googleCalendarConnecte: (supabase: SupabaseClient, gestionnaireId: string) => Promise<boolean>;
  telecharger: (url: string) => Promise<{ buffer: Buffer; contentType: string }>;
  requete?: Requete;
  extensionPourType: (contentType: string) => string | null;
};

export class ErreurTraitementSocial extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "ErreurTraitementSocial";
  }
}

export const TAILLE_MAX_MEDIA = 16 * 1024 * 1024;

export async function telechargerUrlPublique(url: string) {
  const reponse = await fetch(url, { cache: "no-store" });
  if (!reponse.ok) throw new ErreurTraitementSocial(`Téléchargement refusé (${reponse.status})`);
  const taille = Number(reponse.headers.get("content-length") ?? "0");
  if (taille > TAILLE_MAX_MEDIA) throw new ErreurTraitementSocial("Média trop lourd");
  return {
    buffer: Buffer.from(await reponse.arrayBuffer()),
    contentType: (reponse.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim(),
  };
}

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === "object" && !Array.isArray(v) ? (v as Objet) : {});
const texte = (v: unknown) => (typeof v === "string" && v.trim().length > 0 ? v.trim() : null);

// --- Comptes, contacts, assistant ---------------------------------------------------

async function compteDuWebhook(supabase: SupabaseClient, objetMeta: string, idCompte: string) {
  const canal = objetMeta === "instagram" ? "instagram" : "facebook";
  const { data, error } = await supabase
    .from("channel_accounts")
    .select(COLONNES_COMPTE_SOCIAL)
    .eq("canal", canal)
    .eq(canal === "instagram" ? "ig_user_id" : "page_id", idCompte)
    .in("statut", ["en_ligne", "a_reconnecter"])
    .maybeSingle();
  if (error) throw new ErreurTraitementSocial("Lecture du compte connecté impossible", error.code);
  return data as CompteSocial | null;
}

async function assistantDuCompte(supabase: SupabaseClient, compte: CompteSocial) {
  if (!compte.automatisation_id) return null;
  const { data, error } = await supabase
    .from("automatisations")
    .select(COLONNES_AUTOMATISATION)
    .eq("id", compte.automatisation_id)
    .eq("gestionnaire_id", compte.gestionnaire_id)
    .maybeSingle();
  if (error) throw new ErreurTraitementSocial("Lecture de l'assistant impossible", error.code);
  return (data as AutomatisationAssistant | null) ?? null;
}

type CanalOrigine = "messenger" | "facebook" | "instagram";

export async function trouverOuCreerContactSocial(
  supabase: SupabaseClient,
  compte: CompteSocial,
  canalOrigine: CanalOrigine,
  identifiant: string,
  profilConnu: { nom?: string | null; nomUtilisateur?: string | null } | null,
  deps: Pick<DependancesSocial, "requete">
) {
  const lire = () =>
    supabase
      .from("contacts")
      .select("id, nom")
      .eq("gestionnaire_id", compte.gestionnaire_id)
      .eq("canal_origine", canalOrigine)
      .eq("identifiant_externe", identifiant)
      .maybeSingle();
  const { data: existant, error } = await lire();
  if (error) throw new ErreurTraitementSocial("Lecture du contact impossible", error.code);
  if (existant) {
    await supabase.from("contacts").update({ derniere_interaction: new Date().toISOString() }).eq("id", existant.id);
    return { id: existant.id as string, nom: (existant.nom as string | null) ?? null };
  }

  // Nom et photo : donnés par le commentaire, sinon lus chez Meta (au mieux).
  const profil =
    profilConnu?.nom || profilConnu?.nomUtilisateur
      ? { nom: profilConnu.nom ?? profilConnu.nomUtilisateur ?? null, nomUtilisateur: profilConnu.nomUtilisateur ?? null, photo: null }
      : canalOrigine === "facebook"
        ? { nom: null, nomUtilisateur: null, photo: null }
        : await lireProfilContact(compte, identifiant, deps);

  const { data: cree, error: erreurCreation } = await supabase
    .from("contacts")
    .insert({
      gestionnaire_id: compte.gestionnaire_id,
      canal_origine: canalOrigine,
      identifiant_externe: identifiant,
      nom: profil.nom,
      nom_utilisateur: profil.nomUtilisateur,
      photo_url: profil.photo,
    })
    .select("id, nom")
    .single();
  if (erreurCreation?.code === "23505") {
    const { data: concurrent, error: e } = await lire();
    if (e || !concurrent) throw new ErreurTraitementSocial("Contact introuvable après conflit", e?.code);
    return { id: concurrent.id as string, nom: (concurrent.nom as string | null) ?? null };
  }
  if (erreurCreation || !cree) throw new ErreurTraitementSocial("Création du contact impossible", erreurCreation?.code);
  return { id: cree.id as string, nom: (cree.nom as string | null) ?? null };
}

// --- Point d'entrée --------------------------------------------------------------------

export async function traiterEvenementSocial(evenement: EvenementSocial, deps: DependancesSocial): Promise<ResultatSocial> {
  const charge = objet(evenement.charge_utile);
  const objetMeta = texte(charge.objet) ?? "";
  const idCompte = texte(charge.compte) ?? evenement.compte_fournisseur ?? "";
  // Retrait traité même si le compte a été déconnecté depuis : le contenu
  // doit disparaître dans tous les cas.
  // Message d'origine dont la charge a été effacée par un retrait : rien à
  // enregistrer (le retrait lui-même est traité par son propre événement).
  if (charge.efface_par_retrait === true) return "autre";
  if (evenement.type_evenement === "retrait" || charge.retrait === true || objet(objet(charge.messaging).message).is_deleted === true) {
    await traiterRetrait(objetMeta, idCompte, objet(charge.messaging), deps.supabase);
    return "retrait";
  }
  const compte = idCompte ? await compteDuWebhook(deps.supabase, objetMeta, idCompte) : null;
  if (!compte) {
    console.info("[meta-social] Compte inconnu ou déconnecté : événement ignoré", { evenement: evenement.id });
    return "autre";
  }

  if (evenement.type_evenement === "commentaire") {
    return traiterCommentaire(evenement, compte, objet(charge.commentaire), deps);
  }
  if (evenement.type_evenement === "message_entrant" || evenement.type_evenement === "echo") {
    return traiterMessaging(evenement, compte, objetMeta, objet(charge.messaging), deps);
  }
  return "autre";
}

// --- Messages privés -------------------------------------------------------------------

async function traiterMessaging(
  evenement: EvenementSocial,
  compte: CompteSocial,
  objetMeta: string,
  messaging: Objet,
  deps: DependancesSocial
): Promise<ResultatSocial> {
  const { supabase } = deps;
  const canal = objetMeta === "instagram" ? "instagram" : "messenger";
  const commun = messageCommunDepuisMeta(canal, { compte: compte.canal === "instagram" ? compte.ig_user_id! : compte.page_id, messaging });
  if (!commun) throw new ErreurTraitementSocial("Message sans interlocuteur");
  const { cible, ...message } = commun;

  if (message.direction === "sortant") return traiterEcho(compte, canal, cible.identifiantContact, message, deps);

  const contact = await trouverOuCreerContactSocial(supabase, compte, canal, cible.identifiantContact, null, deps);
  const cle = { gestionnaireId: compte.gestionnaire_id, contactId: contact.id, canal, channelAccountId: compte.id } as const;

  const identifiant = message.identifiantFournisseur ?? `${evenement.identifiant_fournisseur}`;
  const dejaEnregistre = await lireMessageParIdentifiant(supabase, identifiant);
  if (dejaEnregistre) {
    const { count, error } = await supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", dejaEnregistre.conversation_id)
      .eq("direction", "sortant")
      .gte("created_at", dejaEnregistre.created_at)
      .or("statut_livraison.is.null,statut_livraison.neq.echec");
    if (error) throw new ErreurTraitementSocial("Lecture des réponses impossible", error.code);
    if ((count ?? 0) > 0) return "message_entrant";
  }

  // Retrait déjà reçu pour ce message (webhooks dans le désordre) : rien
  // n'est enregistré ni répondu.
  if (await messageRetire(supabase, identifiant)) {
    console.info("[meta-social] Message déjà retiré par le client : ignoré", { evenement: evenement.id });
    return "message_entrant";
  }

  let conversation = await obtenirConversation(supabase, cle);
  if (!dejaEnregistre) {
    const complet = await completerMedia(evenement, compte.gestionnaire_id, contact.id, { ...message, identifiantFournisseur: identifiant }, deps);
    await enregistrerMessage(supabase, conversation, complet);
    await noterEntrantSocial(supabase, compte.id);
    conversation = await obtenirConversation(supabase, cle);
  }

  if (compte.statut !== "en_ligne") {
    console.info("[meta-social] Compte à reconnecter : pas de réponse", { compte: compte.id });
    return "message_entrant";
  }
  const automatisation = await assistantDuCompte(supabase, compte);
  if (!automatisation) {
    console.info("[meta-social] Aucun assistant relié au compte", { compte: compte.id });
    return "message_entrant";
  }

  const conversationId = conversation.id;
  await repondreAuClient({
    supabase,
    conversation,
    automatisation,
    contactNom: contact.nom,
    capacites: canal === "instagram" ? CAPACITES_INSTAGRAM : CAPACITES_MESSENGER,
    dernierTexte: message.contenu,
    genererReponse: deps.genererReponse,
    googleCalendarConnecte: deps.googleCalendarConnecte,
    envoyer: async (corps, auteur, metadonnees) => {
      // Le client a pu retirer son message pendant que l'IA préparait sa
      // réponse : on revérifie juste avant l'envoi, et on n'envoie rien.
      if (await messageRetire(supabase, identifiant)) {
        console.info("[meta-social] Message retiré pendant la préparation : réponse non envoyée", { conversation: conversationId });
        return null;
      }
      return envoyerMessageSocial(
        { supabase, conversationId, destinataire: cible.identifiantContact, corps, auteur, metadonnees },
        { requete: deps.requete } satisfies DependancesEnvoiSocial
      );
    },
    envoyerMedia: async (media, legende, metadonnees) => {
      if (await messageRetire(supabase, identifiant)) return null;
      return envoyerMessageSocial(
        { supabase, conversationId, destinataire: cible.identifiantContact, corps: legende, auteur: "ia", media, metadonnees },
        { requete: deps.requete } satisfies DependancesEnvoiSocial
      );
    },
  });
  return "message_entrant";
}

async function traiterEcho(
  compte: CompteSocial,
  canal: "messenger" | "instagram",
  identifiantContact: string,
  message: MessageCommun,
  deps: DependancesSocial
): Promise<ResultatSocial> {
  const { supabase } = deps;
  // Envoi fait par AkilAI (assistant, boîte de réception, réponse privée).
  const appId = message.metadonnees?.app_id;
  if (appId && appId === process.env.META_SOCIAL_APP_ID) return "echo";
  if (message.identifiantFournisseur && (await lireMessageParIdentifiant(supabase, message.identifiantFournisseur))) return "echo";
  // Instagram : l'API d'envoi répond « new_ig_dm_item:… » et l'écho porte
  // « ig_dm_item:… » pour le même message (voir identifiants.ts).
  if (canal === "instagram" && message.identifiantFournisseur) {
    for (const variante of variantesIdentifiantInstagram(message.identifiantFournisseur)) {
      if (await lireMessageParIdentifiant(supabase, variante)) return "echo";
    }
  }

  const contact = await trouverOuCreerContactSocial(supabase, compte, canal, identifiantContact, null, deps);
  const conversation = await obtenirConversation(supabase, {
    gestionnaireId: compte.gestionnaire_id,
    contactId: contact.id,
    canal,
    channelAccountId: compte.id,
  });

  // Instagram ne donne pas toujours app_id : un de nos envois encore « en
  // attente » (sans identifiant) dans les 2 dernières minutes est le nôtre.
  const { count, error } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversation.id)
    .eq("direction", "sortant")
    .is("identifiant_fournisseur", null)
    .gte("created_at", new Date(Date.now() - 2 * 60_000).toISOString());
  if (error) throw new ErreurTraitementSocial("Lecture des envois en cours impossible", error.code);
  if ((count ?? 0) > 0) return "echo";

  // Dernier filet Instagram : un de nos envois récents de cette conversation
  // désigne le même message (partie commune de l'identifiant).
  const cle = canal === "instagram" ? cleMessageInstagram(message.identifiantFournisseur) : null;
  if (cle) {
    const { data: recents, error: erreurRecents } = await supabase
      .from("messages")
      .select("identifiant_fournisseur")
      .eq("conversation_id", conversation.id)
      .eq("direction", "sortant")
      .not("identifiant_fournisseur", "is", null)
      .gte("created_at", new Date(Date.now() - 30 * 60_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(30);
    if (erreurRecents) throw new ErreurTraitementSocial("Lecture des envois récents impossible", erreurRecents.code);
    if (((recents ?? []) as { identifiant_fournisseur: string }[]).some((r) => cleMessageInstagram(r.identifiant_fournisseur) === cle)) {
      return "echo";
    }
  }

  const { doublon } = await enregistrerMessage(supabase, conversation, {
    ...message,
    contenu: message.contenu ?? "(message envoyé depuis Meta)",
    mediaUrl: null,
    metadonnees: { ...(message.metadonnees ?? {}), source: canal === "instagram" ? "app_instagram" : "meta_business_suite" },
  });
  if (!doublon) await signalerMessageHumain(supabase, conversation, compte.automatisation_id);
  return "echo";
}

// --- Messages retirés par le client ----------------------------------------------------

// Vrai si le client a retiré ce message : retrait reçu (webhook_events
// retire:<mid>) ou message déjà effacé (metadonnees.retire).
export async function messageRetire(supabase: SupabaseClient, mid: string): Promise<boolean> {
  const { count, error } = await supabase
    .from("webhook_events")
    .select("id", { count: "exact", head: true })
    .eq("fournisseur", "meta_social")
    .eq("identifiant_fournisseur", `retire:${mid}`);
  if (error) throw new ErreurTraitementSocial("Lecture des retraits impossible", error.code);
  if ((count ?? 0) > 0) return true;
  const { data, error: erreurMessage } = await supabase
    .from("messages")
    .select("metadonnees")
    .eq("identifiant_fournisseur", mid)
    .maybeSingle();
  if (erreurMessage) throw new ErreurTraitementSocial("Lecture du message impossible", erreurMessage.code);
  return objet(objet(data).metadonnees).retire === true;
}
// Meta signale qu'un message a été supprimé par son expéditeur (« unsent »).
// Conformément aux conditions de Meta, son contenu est effacé partout :
// message (texte, transcription, média, métadonnées), fichier stocké,
// aperçu de la conversation et charge brute du webhook d'origine. La ligne
// reste, marquée metadonnees.retire, pour garder le fil de la conversation.
async function traiterRetrait(objetMeta: string, idCompte: string, messaging: Objet, supabase: SupabaseClient) {
  const mid = texte(objet(messaging.message).mid);
  if (!mid || !idCompte) return;
  // 1. Charge brute du message d'origine : effacée (identifiants seulement).
  //    S'il n'a pas encore été traité, il ne sera jamais enregistré.
  const { error: erreurEvenement } = await supabase
    .from("webhook_events")
    .update({ charge_utile: chargeEffacee(objetMeta, idCompte, messaging, mid) })
    .eq("fournisseur", "meta_social")
    .eq("identifiant_fournisseur", `msg:${mid}`)
    .eq("compte_fournisseur", idCompte);
  if (erreurEvenement) throw new ErreurTraitementSocial("Effacement de l'événement d'origine impossible", erreurEvenement.code);

  // 2. Message enregistré : seulement s'il appartient à un compte relié à
  //    cette Page / ce compte Instagram (quel que soit son statut).
  const canalCompte = objetMeta === "instagram" ? "instagram" : "facebook";
  const { data: comptes, error: erreurComptes } = await supabase
    .from("channel_accounts")
    .select("gestionnaire_id")
    .eq("canal", canalCompte)
    .eq(canalCompte === "instagram" ? "ig_user_id" : "page_id", idCompte);
  if (erreurComptes) throw new ErreurTraitementSocial("Lecture du compte impossible", erreurComptes.code);
  const gestionnaires = [...new Set(((comptes ?? []) as { gestionnaire_id: string }[]).map((c) => c.gestionnaire_id))];
  if (gestionnaires.length === 0) return;

  const { data: message, error } = await supabase
    .from("messages")
    .select("id, conversation_id, gestionnaire_id, type, media_url, created_at")
    .eq("identifiant_fournisseur", mid)
    .eq("direction", "entrant")
    .in("canal", ["instagram", "messenger"])
    .in("gestionnaire_id", gestionnaires)
    .maybeSingle();
  if (error) throw new ErreurTraitementSocial("Lecture du message retiré impossible", error.code);
  if (!message) {
    console.info("[meta-social] Message retiré inconnu (jamais enregistré)", { compte: idCompte });
    return;
  }
  const ligne = message as { id: string; conversation_id: string; gestionnaire_id: string; type: string; media_url: string | null; created_at: string };

  if (ligne.media_url && !/^https?:\/\//.test(ligne.media_url)) {
    const bucket = ligne.type === "audio" ? "audios-whatsapp" : "medias-messages";
    const { error: erreurStockage } = await supabase.storage.from(bucket).remove([ligne.media_url]);
    if (erreurStockage) console.error("[meta-social] Média retiré non supprimé", { message: ligne.id, erreur: erreurStockage.name });
  }

  const maintenant = new Date().toISOString();
  const { error: erreurMaj } = await supabase
    .from("messages")
    .update({ contenu: null, transcription: null, media_url: null, media_type: null, metadonnees: { retire: true, retire_le: maintenant } })
    .eq("id", ligne.id)
    .eq("gestionnaire_id", ligne.gestionnaire_id);
  if (erreurMaj) throw new ErreurTraitementSocial("Effacement du message retiré impossible", erreurMaj.code);

  // Aperçu de la conversation, s'il montrait ce message.
  const { error: erreurApercu } = await supabase
    .from("conversations")
    .update({ dernier_message_apercu: TEXTE_MESSAGE_RETIRE })
    .eq("id", ligne.conversation_id)
    .eq("gestionnaire_id", ligne.gestionnaire_id)
    .eq("dernier_message_le", ligne.created_at);
  if (erreurApercu) console.error("[meta-social] Aperçu non mis à jour", { conversation: ligne.conversation_id, code: erreurApercu.code });
}

// Image ou document : stocké (bucket medias-messages). Vocal : stocké
// (audios-whatsapp) et transcrit. L'URL Meta (temporaire) n'est jamais
// gardée.
async function completerMedia(
  evenement: EvenementSocial,
  gestionnaireId: string,
  contactId: string,
  message: MessageCommun,
  deps: DependancesSocial
): Promise<MessageCommun> {
  if (!message.mediaUrl) return message;
  const url = message.mediaUrl;
  const sansMedia = { ...message, mediaUrl: null };
  if (message.type !== "image" && message.type !== "document" && message.type !== "audio") return sansMedia;
  const nomFichier = (message.identifiantFournisseur ?? evenement.id).replace(/[^A-Za-z0-9_-]/g, "").slice(-80);
  try {
    const media = await deps.telecharger(url);
    if (media.buffer.length > TAILLE_MAX_MEDIA) return sansMedia;
    const extension = deps.extensionPourType(media.contentType) ?? (message.type === "audio" ? "audio" : null);
    if (!extension) return sansMedia;
    const bucket = message.type === "audio" ? "audios-whatsapp" : "medias-messages";
    const chemin = `${gestionnaireId}/${contactId}/${nomFichier}.${extension}`;
    const { error } = await deps.supabase.storage.from(bucket).upload(chemin, media.buffer, { contentType: media.contentType, upsert: true });
    if (error) console.error("[meta-social] Média non stocké", { evenement: evenement.id, erreur: error.name });
    if (message.type !== "audio") return { ...message, mediaUrl: error ? null : chemin, mediaType: media.contentType };
    const transcription = await deps.transcrire(media.buffer, media.contentType, `audio.${extension}`);
    return {
      ...message,
      contenu: message.contenu || transcription || "(message vocal — transcription non disponible)",
      transcription,
      mediaUrl: error ? null : chemin,
      mediaType: media.contentType,
    };
  } catch (erreur) {
    console.error("[meta-social] Média non récupéré", { evenement: evenement.id, erreur: erreur instanceof Error ? erreur.name : "inconnue" });
    return { ...sansMedia, contenu: message.contenu ?? (message.type === "audio" ? "(message vocal)" : message.contenu) };
  }
}

// --- Commentaires ------------------------------------------------------------------------

async function lireCommentaireParId(supabase: SupabaseClient, canal: string, commentaireId: string) {
  const { data, error } = await supabase
    .from("comments")
    .select(COLONNES_COMMENTAIRE)
    .eq("canal", canal)
    .eq("commentaire_id", commentaireId)
    .maybeSingle();
  if (error) throw new ErreurTraitementSocial("Lecture du commentaire impossible", error.code);
  return data as Commentaire | null;
}

async function traiterCommentaire(
  evenement: EvenementSocial,
  compte: CompteSocial,
  valeur: Objet,
  deps: DependancesSocial
): Promise<ResultatSocial> {
  const { supabase } = deps;
  const canal = compte.canal;
  const instagram = canal === "instagram";
  const commentaireId = instagram ? texte(valeur.id) ?? texte(valeur.comment_id) : texte(valeur.comment_id);
  const auteur = objet(valeur.from);
  const auteurId = texte(auteur.id);
  const contenu = instagram ? texte(valeur.text) : texte(valeur.message);
  const publicationId = instagram ? texte(objet(valeur.media).id) : texte(valeur.post_id);
  const parentId = texte(valeur.parent_id);
  if (!commentaireId || !auteurId || !publicationId) throw new ErreurTraitementSocial("Commentaire incomplet");
  const date =
    typeof valeur.created_time === "number" ? new Date(valeur.created_time * 1000).toISOString() : new Date().toISOString();

  // Commentaire publié par la Page / le compte lui-même.
  const idCompte = instagram ? compte.ig_user_id : compte.page_id;
  if (auteurId === idCompte) {
    if (await lireMessageParIdentifiant(supabase, `commentaire:${commentaireId}`)) return "commentaire"; // notre réponse
    const parent = parentId ? await lireCommentaireParId(supabase, canal, parentId) : null;
    if (!parent) return "autre";
    const conversation = await obtenirConversation(supabase, {
      gestionnaireId: compte.gestionnaire_id,
      contactId: parent.contact_id,
      canal,
      channelAccountId: compte.id,
      publication: { id: parent.publication_id },
    });
    const { doublon } = await enregistrerMessage(supabase, conversation, {
      canal,
      direction: "sortant",
      auteur: "humain",
      type: "texte",
      contenu: contenu ?? "(réponse publiée)",
      identifiantFournisseur: `commentaire:${commentaireId}`,
      statutLivraison: "envoye",
      metadonnees: { fournisseur: "meta", reponse_publique: true, commentaire_id: parentId, source: instagram ? "app_instagram" : "facebook" },
      date,
    });
    if (!doublon) await signalerMessageHumain(supabase, conversation, compte.automatisation_id);
    return "commentaire";
  }

  const contact = await trouverOuCreerContactSocial(
    supabase,
    compte,
    canal,
    auteurId,
    { nom: texte(auteur.name), nomUtilisateur: texte(auteur.username) },
    deps
  );
  const lienPublication = texte(objet(valeur.post).permalink_url);
  let conversation: Conversation = await obtenirConversation(supabase, {
    gestionnaireId: compte.gestionnaire_id,
    contactId: contact.id,
    canal,
    channelAccountId: compte.id,
    publication: { id: publicationId, lien: lienPublication, apercu: null },
  });

  let commentaire = await lireCommentaireParId(supabase, canal, commentaireId);
  if (!commentaire) {
    const { error } = await supabase.from("comments").insert({
      gestionnaire_id: compte.gestionnaire_id,
      channel_account_id: compte.id,
      conversation_id: conversation.id,
      contact_id: contact.id,
      canal,
      commentaire_id: commentaireId,
      publication_id: publicationId,
      parent_id: parentId,
      texte: contenu,
      commentaire_le: date,
    });
    if (error && error.code !== "23505") throw new ErreurTraitementSocial("Enregistrement du commentaire impossible", error.code);
    commentaire = await lireCommentaireParId(supabase, canal, commentaireId);
    if (!commentaire) throw new ErreurTraitementSocial("Commentaire introuvable après enregistrement");
    await enregistrerMessage(supabase, conversation, {
      canal,
      direction: "entrant",
      auteur: "client",
      type: "texte",
      contenu: contenu ?? "(commentaire sans texte)",
      identifiantFournisseur: `commentaire:${commentaireId}`,
      statutLivraison: "recu",
      metadonnees: {
        fournisseur: "meta",
        commentaire: true,
        commentaire_id: commentaireId,
        publication_id: publicationId,
        ...(parentId ? { parent_id: parentId } : {}),
        ...(instagram ? { type_media: texte(objet(valeur.media).media_product_type) } : {}),
      },
      date,
    });
    conversation = await obtenirConversation(supabase, {
      gestionnaireId: compte.gestionnaire_id,
      contactId: contact.id,
      canal,
      channelAccountId: compte.id,
      publication: { id: publicationId },
    });
  }

  // Réponse automatique : seulement si activée pour ce compte, jamais deux
  // fois au même commentaire.
  if (!compte.repondre_commentaires || compte.statut !== "en_ligne" || commentaire.reponse_publique_id) return "commentaire";
  const automatisation = await assistantDuCompte(supabase, compte);
  if (!automatisation) return "commentaire";

  const cible = commentaire;
  await repondreAuClient({
    supabase,
    conversation,
    automatisation,
    contactNom: contact.nom,
    capacites: instagram ? CAPACITES_COMMENTAIRES_INSTAGRAM : CAPACITES_COMMENTAIRES_FACEBOOK,
    genererReponse: deps.genererReponse,
    googleCalendarConnecte: deps.googleCalendarConnecte,
    commentairePublic: true,
    envoyer: (corps, auteurMessage) => repondrePubliquement(supabase, cible, corps, auteurMessage, { requete: deps.requete }),
  });
  return "commentaire";
}

export function dependancesSocialParDefaut(base: {
  supabase: SupabaseClient;
  genererReponse?: typeof genererReponseAssistant;
  transcrire?: typeof transcrireAudio;
  googleCalendarConnecte?: DependancesSocial["googleCalendarConnecte"];
  extensionPourType: DependancesSocial["extensionPourType"];
}): DependancesSocial {
  return {
    supabase: base.supabase,
    genererReponse: base.genererReponse ?? genererReponseAssistant,
    transcrire: base.transcrire ?? transcrireAudio,
    googleCalendarConnecte: base.googleCalendarConnecte ?? estGoogleCalendarConnecte,
    telecharger: telechargerUrlPublique,
    extensionPourType: base.extensionPourType,
  };
}
