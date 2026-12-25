import { nommerContact } from "@/lib/contacts/memoire";
import { prenomPlausible } from "@/lib/contacts/memoire-commun";
import { envoyerCarteLocalisation } from "@/lib/localisation/localisation";
import { envoyerIndicateurSaisie } from "./indicateur-saisie";
import { avecChrono, Chrono, chronoActuel, mesurer } from "@/lib/mesures/chrono";
import { envoyerInteractifWhatsApp, envoyerLocalisationWhatsApp } from "@/lib/restaurant/interactifs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { estGoogleCalendarConnecte } from "@/lib/integrations/statut";
import { noterDesinscriptionCampagne, noterReponseCampagne, suivreStatutEnvoi } from "@/lib/campagnes/campagnes";
import { genererReponseAssistant, transcrireAudio } from "@/lib/assistant/ia";
import {
  COLONNES_AUTOMATISATION,
  repondreAuClient,
  type AutomatisationAssistant,
} from "@/lib/assistant/repondre";
import {
  enregistrerMessage,
  lireMessageParIdentifiant,
  obtenirConversation,
  repriseEchue,
  signalerMessageHumain,
  type Conversation,
} from "@/lib/canaux/conversations";
import { CAPACITES_WHATSAPP, messageCommunDepuisTwilio } from "@/lib/canaux/whatsapp";
import {
  envoyerMessageTwilio,
  envoyerTexteLibreWhatsApp,
  statutLivraisonDepuisTwilio,
  statutsRemplacablesPar,
} from "./envoi";
import {
  numeroSansPrefixeWhatsApp,
  telechargerMediaTwilio,
  variantesNumeroWhatsApp,
} from "./twilio";
import { traiterEvenementMeta, type ResultatMeta } from "./meta-traitement";
import { noterEntrantTwilio } from "./surveillance";
import { appliquerMotCle, CONFIRMATION_START, CONFIRMATION_STOP, motCleConsentement } from "./consentement";
import {
  dependancesSocialParDefaut,
  traiterEvenementSocial,
  type DependancesSocial,
  type EvenementSocial,
  type ResultatSocial,
} from "@/lib/meta-social/traitement";

// ============================================================================
// Traitement en arrière-plan des événements Twilio (et Meta, délégués à
// meta-traitement.ts) enregistrés dans
// webhook_events (voir reception.ts). Chaque événement est d'abord
// « réservé » (statut en_cours, tentatives + 1), puis traité selon son type :
//
// - statut          : met à jour le statut de livraison du message sortant ;
//                     ne déclenche JAMAIS de réponse de l'IA ;
// - message_entrant : message d'un client → format commun (connecteur
//                     WhatsApp), contact, conversation, vocal (Whisper), puis
//                     réponse de l'assistant (src/lib/assistant/repondre.ts :
//                     pause, horaires, GPT-4o, transfert) envoyée via Twilio ;
// - echo            : message envoyé par l'équipe du client depuis l'app WhatsApp
//                     Business (coexistence) → enregistré comme sortant
//                     « humain », IA mise en pause ;
// - autre           : enregistré, ignoré.
//
// Écho de coexistence — HYPOTHÈSE À VÉRIFIER après l'Embedded Signup : la
// documentation Twilio consultée le 8 décembre 2026 ne décrit pas la forme
// des échos. On les reconnaît à un critère structurel : un message dont
// l'expéditeur (From) est un de NOS numéros configurés
// (automatisations.numero_whatsapp). Un client ne peut pas écrire depuis
// notre numéro ; ce critère ne peut donc pas confondre un vrai message
// entrant avec un écho.
//
// Journaux : identifiants techniques uniquement (id d'événement,
// MessageSid, gestionnaire_id, automatisation_id), jamais de numéro ni de
// contenu de message.
// ============================================================================

export const MAX_TENTATIVES = 3;

export type TypeEvenementFinal = "message_entrant" | "echo" | "statut" | "autre" | ResultatMeta | ResultatSocial | "caisse" | "livraison";

type Params = Record<string, string>;

export type EvenementWebhook = {
  id: string;
  fournisseur?: string;
  type_evenement: string;
  identifiant_fournisseur: string;
  compte_fournisseur: string | null;
  charge_utile: Params;
  tentatives: number;
};

export type DependancesTraitement = {
  supabase: SupabaseClient;
  genererReponse: typeof genererReponseAssistant;
  transcrire: typeof transcrireAudio;
  telechargerMedia: typeof telechargerMediaTwilio;
  envoyer: typeof envoyerMessageTwilio;
  googleCalendarConnecte: (supabase: SupabaseClient, gestionnaireId: string) => Promise<boolean>;
  // Facebook / Instagram (app AkilAI Social) : dépendances propres, pour les
  // tests.
  social?: Partial<DependancesSocial>;
};

function completerDependances(partielles: Partial<DependancesTraitement>): DependancesTraitement {
  return {
    supabase: partielles.supabase ?? createServiceClient(),
    genererReponse: partielles.genererReponse ?? genererReponseAssistant,
    transcrire: partielles.transcrire ?? transcrireAudio,
    telechargerMedia: partielles.telechargerMedia ?? telechargerMediaTwilio,
    envoyer: partielles.envoyer ?? envoyerMessageTwilio,
    googleCalendarConnecte: partielles.googleCalendarConnecte ?? estGoogleCalendarConnecte,
    social: partielles.social,
  };
}

class ErreurTraitement extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "ErreurTraitement";
  }
}

function resumeErreur(erreur: unknown) {
  if (erreur instanceof Error) return `${erreur.name}: ${erreur.message}`.slice(0, 500);
  return "Erreur inconnue";
}

export function extensionPourType(contentType: string) {
  const t = contentType.toLowerCase();
  if (t.includes("ogg")) return "ogg";
  if (t.includes("mpeg") || t.includes("mp3")) return "mp3";
  if (t.includes("amr")) return "amr";
  if (t.startsWith("audio/")) return "audio";
  const connus: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "application/pdf": "pdf",
    "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.ms-excel": "xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "text/plain": "txt",
    "text/csv": "csv",
  };
  return connus[t.split(";")[0].trim()] ?? null;
}

// Images et documents reçus : bucket privé medias-messages (mêmes types et
// même taille maximale que ceux autorisés sur le bucket, migration 027).
export const TAILLE_MAX_MEDIA_ENTRANT = 16 * 1024 * 1024;

// --- Point d'entrée -----------------------------------------------------------

// Réserve puis traite un événement. Ne lève jamais : le résultat est écrit
// dans webhook_events (traite / echec + derniere_erreur).
export async function traiterEvenementWebhook(
  evenementId: string,
  depsPartielles: Partial<DependancesTraitement> = {},
  // Heure de réception du webhook (ms), pour le chronométrage ; absente
  // pour une reprise par le job.
  recuA?: number | null
): Promise<"traite" | "echec" | "non_reserve"> {
  const chrono = new Chrono(recuA);
  const resultat = await avecChrono(chrono, () => traiterEvenementChronometre(evenementId, depsPartielles));
  await enregistrerMesures(chrono, evenementId, depsPartielles.supabase);
  return resultat;
}

// Mesures du traitement d'un message entrant : journal + metadonnees.mesures
// du message reçu (écrit après les envois, sans effet sur le délai).
async function enregistrerMesures(chrono: Chrono, evenementId: string, supabaseFourni?: SupabaseClient) {
  const entrant = chrono.messageEntrant;
  if (!entrant) return;
  const r = chrono.resume();
  console.info("[mesures] Message traité", {
    region: process.env.VERCEL_REGION ?? null,
    evenement: evenementId,
    message: entrant.id,
    total_ms: r.total_ms,
    attente_ms: r.attente_ms,
    premier_envoi_ms: r.premier_envoi_ms,
    supabase: r.supabase,
    openai: r.openai,
    twilio: r.twilio,
    outils: r.outils,
    chemin: chrono.chemin,
  });
  try {
    const supabase = supabaseFourni ?? createServiceClient();
    await supabase
      .from("messages")
      .update({ metadonnees: { ...(entrant.metadonnees ?? {}), mesures: { ...r, chemin: chrono.chemin } } })
      .eq("id", entrant.id);
  } catch (erreur) {
    console.warn("[mesures] Mesures non enregistrées", { message: entrant.id, erreur: (erreur as Error)?.name });
  }
}

async function traiterEvenementChronometre(
  evenementId: string,
  depsPartielles: Partial<DependancesTraitement>
): Promise<"traite" | "echec" | "non_reserve"> {
  const deps = completerDependances(depsPartielles);
  const { supabase } = deps;

  const { data: reserves, error: erreurReservation } = await supabase.rpc("reserver_evenement_webhook", {
    p_id: evenementId,
    p_max_tentatives: MAX_TENTATIVES,
  });

  if (erreurReservation) {
    console.error("[webhook] Réservation impossible", { evenement: evenementId, code: erreurReservation.code });
    return "non_reserve";
  }
  const evenement = (reserves as EvenementWebhook[] | null)?.[0];
  if (!evenement) return "non_reserve";

  try {
    const typeFinal = await traiterEvenementReserve(evenement, deps);
    const { error } = await supabase
      .from("webhook_events")
      .update({
        statut: "traite",
        type_evenement: typeFinal,
        derniere_erreur: null,
        traite_le: new Date().toISOString(),
        mis_a_jour_le: new Date().toISOString(),
      })
      .eq("id", evenement.id);
    if (error) console.error("[webhook] Statut « traité » non enregistré", { evenement: evenement.id, code: error.code });
    return "traite";
  } catch (erreur) {
    console.error("[webhook] Échec du traitement", {
      evenement: evenement.id,
      tentative: evenement.tentatives,
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
      code: erreur instanceof ErreurTraitement ? erreur.code : undefined,
    });
    await supabase
      .from("webhook_events")
      .update({
        statut: "echec",
        derniere_erreur: resumeErreur(erreur),
        mis_a_jour_le: new Date().toISOString(),
      })
      .eq("id", evenement.id);
    return "echec";
  }
}

export async function traiterEvenementReserve(
  evenement: EvenementWebhook,
  deps: DependancesTraitement
): Promise<TypeEvenementFinal> {
  // Événements Meta de la coexistence (échos, historique, contacts,
  // compte) : jamais d'IA ni d'envoi, voir meta-traitement.ts.
  if (evenement.fournisseur === "meta") return traiterEvenementMeta(evenement, deps.supabase);
  // Facebook et Instagram (app AkilAI Social) : src/lib/meta-social/traitement.ts.
  if (evenement.fournisseur === "meta_social") {
    return traiterEvenementSocial(evenement as unknown as EvenementSocial, {
      ...dependancesSocialParDefaut({
        supabase: deps.supabase,
        genererReponse: deps.genererReponse,
        transcrire: deps.transcrire,
        googleCalendarConnecte: deps.googleCalendarConnecte,
        extensionPourType,
      }),
      ...(deps.social ?? {}),
    });
  }

  // Callbacks HubRise (caisse du module Restaurant).
  if (evenement.fournisseur === "hubrise") {
    const { traiterEvenementHubrise } = await import("@/lib/restaurant/hubrise/traitement");
    await traiterEvenementHubrise(deps.supabase, { id: evenement.id, charge_utile: (evenement.charge_utile ?? null) as unknown as Record<string, unknown> | null });
    return "caisse";
  }

  // Statuts des courses Uber Direct et Stuart (livraison du module Restaurant).
  if (evenement.fournisseur === "uber_direct" || evenement.fournisseur === "stuart") {
    const { traiterEvenementLivraison } = await import("@/lib/restaurant/livraison/courses");
    await traiterEvenementLivraison(deps.supabase, evenement.fournisseur, { compte_fournisseur: evenement.compte_fournisseur, charge_utile: (evenement.charge_utile ?? null) as unknown as Record<string, unknown> | null });
    return "livraison";
  }

  const params = evenement.charge_utile ?? {};

  if (evenement.type_evenement === "statut") {
    await traiterRappelStatut(params, deps.supabase);
    return "statut";
  }

  if (evenement.type_evenement === "message" || evenement.type_evenement === "message_entrant" || evenement.type_evenement === "echo") {
    return traiterMessage(evenement, params, deps);
  }

  console.info("[webhook] Événement ignoré", { evenement: evenement.id, type: evenement.type_evenement });
  return "autre";
}

// --- Rappels de statut --------------------------------------------------------

// Rappel de statut d'une notification d'équipe : rien à mettre à jour dans
// `messages` ; un échec de livraison est signalé sur le numéro de l'équipe
// (Réglages de l'assistant). Renvoie faux si ce n'est pas une notification
// d'équipe connue.
async function traiterStatutNotificationEquipe(
  supabase: SupabaseClient,
  messageSid: string,
  nouveau: NonNullable<ReturnType<typeof statutLivraisonDepuisTwilio>>,
  params: Params
): Promise<boolean> {
  const { data: cout, error } = await supabase
    .from("couts_messages")
    .select("id, gestionnaire_id, nature")
    .eq("identifiant_fournisseur", messageSid)
    .maybeSingle();
  if (error) throw new ErreurTraitement("Lecture du coût du message impossible", error.code);
  if (!cout || cout.nature !== "notification_equipe") return false;
  if ((nouveau === "echec" || nouveau === "non_livre") && cout.gestionnaire_id) {
    const telephone = (params.To ?? "").replace(/^whatsapp:/, "");
    if (telephone) {
      await supabase
        .from("numeros_equipe_notification")
        .update({ derniere_erreur: `Notification non livrée par WhatsApp${params.ErrorCode ? ` (code ${params.ErrorCode})` : ""}.` })
        .eq("gestionnaire_id", cout.gestionnaire_id)
        .eq("telephone", telephone);
    }
  }
  console.info("[webhook] Statut d'une notification d'équipe", { cout: cout.id, statut: nouveau });
  return true;
}

export async function traiterRappelStatut(params: Params, supabase: SupabaseClient) {
  const messageSid = params.MessageSid ?? params.SmsSid;
  // EventType=READ : accusé de lecture WhatsApp.
  const statutTwilio = params.EventType?.toUpperCase() === "READ" ? "read" : params.MessageStatus;
  const nouveau = statutLivraisonDepuisTwilio(statutTwilio);
  if (!messageSid || !nouveau) return;

  const { data: ligne, error: erreurLecture } = await supabase
    .from("messages")
    .select("id, statut_livraison")
    .eq("identifiant_fournisseur", messageSid)
    .maybeSingle();

  if (erreurLecture) throw new ErreurTraitement("Lecture du message sortant impossible", erreurLecture.code);
  if (!ligne) {
    // Notifications d'équipe (transfert, publication à confirmer) : envoyées
    // depuis le numéro d'AkilAI, sans ligne dans `messages` (ce ne sont pas
    // des conversations), mais tracées dans couts_messages.
    if (await traiterStatutNotificationEquipe(supabase, messageSid, nouveau, params)) return;
    // Sinon, le rappel peut arriver avant l'enregistrement du MessageSid :
    // l'échec déclenche une reprise un peu plus tard (3 tentatives au plus).
    throw new ErreurTraitement("Message sortant introuvable pour ce rappel de statut");
  }

  const remplacables = statutsRemplacablesPar(nouveau);
  if (ligne.statut_livraison && !remplacables.includes(ligne.statut_livraison)) return;

  const maj: Record<string, string | null> = { statut_livraison: nouveau };
  if (nouveau === "echec" || nouveau === "non_livre") maj.erreur_livraison = params.ErrorCode ?? null;

  // Condition sur l'ancien statut : deux rappels simultanés ne peuvent pas
  // faire reculer le statut.
  let requete = supabase.from("messages").update(maj).eq("id", ligne.id);
  requete = ligne.statut_livraison
    ? requete.in("statut_livraison", remplacables)
    : requete.is("statut_livraison", null);
  const { error } = await requete;
  if (error) throw new ErreurTraitement("Mise à jour du statut de livraison impossible", error.code);

  // Campagnes et rappels : livré / lu / échec (crédits rendus si non livré).
  await suivreStatutEnvoi(supabase, messageSid, nouveau, params.ErrorCode ?? null);
}

// --- Messages (entrants et échos) ---------------------------------------------

type Automatisation = AutomatisationAssistant;

async function automatisationPourNumero(supabase: SupabaseClient, numero: string): Promise<Automatisation | null> {
  if (!numero) return null;
  const { data, error } = await supabase
    .from("automatisations")
    .select(COLONNES_AUTOMATISATION)
    .in("numero_whatsapp", variantesNumeroWhatsApp(numero))
    .limit(1)
    .maybeSingle();
  if (error) throw new ErreurTraitement("Lecture de l'automatisation impossible", error.code);
  return (data as Automatisation | null) ?? null;
}

// Numéro connecté (channel_accounts) du gestionnaire : null pour la sandbox.
async function compteCanalPourNumero(supabase: SupabaseClient, gestionnaireId: string, numero: string) {
  const e164 = numeroSansPrefixeWhatsApp(numero);
  if (!e164) return null;
  const { data, error } = await supabase
    .from("channel_accounts")
    .select("id")
    .eq("canal", "whatsapp")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("numero_e164", e164)
    .limit(1)
    .maybeSingle();
  if (error) throw new ErreurTraitement("Lecture du numéro connecté impossible", error.code);
  return (data as { id: string } | null)?.id ?? null;
}

export async function trouverOuCreerContact(supabase: SupabaseClient, gestionnaireId: string, telephone: string) {
  const lire = () =>
    supabase
      .from("contacts")
      .select("id, nom")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("telephone", telephone)
      .maybeSingle();

  const { data: existant, error: erreurLecture } = await lire();
  if (erreurLecture) throw new ErreurTraitement("Lecture du contact impossible", erreurLecture.code);

  if (existant) {
    const { error } = await supabase
      .from("contacts")
      .update({ derniere_interaction: new Date().toISOString() })
      .eq("id", existant.id);
    if (error) console.error("[webhook] derniere_interaction non mise à jour", { contact: existant.id, code: error.code });
    return { id: existant.id as string, nom: (existant.nom as string | null) ?? null };
  }

  const { data: nouveau, error: erreurCreation } = await supabase
    .from("contacts")
    .insert({ gestionnaire_id: gestionnaireId, telephone })
    .select("id, nom")
    .single();

  if (erreurCreation?.code === "23505") {
    // Créé entre-temps par un traitement concurrent.
    const { data: concurrent, error } = await lire();
    if (error || !concurrent) throw new ErreurTraitement("Contact introuvable après conflit", error?.code);
    return { id: concurrent.id as string, nom: (concurrent.nom as string | null) ?? null };
  }
  if (erreurCreation || !nouveau) throw new ErreurTraitement("Création du contact impossible", erreurCreation?.code);
  return { id: nouveau.id as string, nom: (nouveau.nom as string | null) ?? null };
}

async function traiterMessage(
  evenement: EvenementWebhook,
  params: Params,
  deps: DependancesTraitement
): Promise<TypeEvenementFinal> {
  const from = params.From ?? "";
  const to = params.To ?? "";
  const messageSid = params.MessageSid ?? evenement.identifiant_fournisseur;

  // 1. Écho de coexistence : l'expéditeur est un de nos numéros.
  // (Les deux lectures partent ensemble : un aller-retour de moins.)
  const [automatisationEmettrice, automatisation] = await Promise.all([
    automatisationPourNumero(deps.supabase, from),
    automatisationPourNumero(deps.supabase, to),
  ]);
  if (automatisationEmettrice) {
    await enregistrerEcho(automatisationEmettrice, params, messageSid, deps.supabase);
    return "echo";
  }

  // 2. Message entrant d'un client vers un de nos numéros.
  if (!automatisation) {
    console.info("[webhook] Numéro destinataire non configuré : message ignoré", { evenement: evenement.id });
    return "autre";
  }

  await traiterMessageEntrant(evenement, automatisation, params, messageSid, deps);
  return "message_entrant";
}

async function enregistrerEcho(
  automatisation: Automatisation,
  params: Params,
  messageSid: string,
  supabase: SupabaseClient
) {
  const telephoneClient = numeroSansPrefixeWhatsApp(params.To ?? "");
  if (!telephoneClient) throw new ErreurTraitement("Écho sans destinataire");

  const contact = await trouverOuCreerContact(supabase, automatisation.gestionnaire_id, telephoneClient);
  const channelAccountId = await compteCanalPourNumero(supabase, automatisation.gestionnaire_id, params.From ?? "");
  const conversation = await obtenirConversation(supabase, {
    gestionnaireId: automatisation.gestionnaire_id,
    contactId: contact.id,
    canal: "whatsapp",
    channelAccountId,
  });
  const corps = (params.Body ?? "").trim();
  const nbMedias = Number(params.NumMedia ?? "0");

  const { doublon } = await enregistrerMessage(supabase, conversation, {
    canal: "whatsapp",
    direction: "sortant",
    auteur: "humain",
    type: "texte",
    contenu: corps || (nbMedias > 0 ? "(média envoyé depuis WhatsApp Business)" : null),
    identifiantFournisseur: messageSid,
    statutLivraison: "envoye",
    metadonnees: { fournisseur: "twilio", source: "app_whatsapp_business" },
  });
  // Un humain répond : l'IA se met en pause (ou sa reprise est repoussée).
  if (!doublon) await signalerMessageHumain(supabase, conversation, automatisation.id);
}

async function traiterMessageEntrant(
  evenement: EvenementWebhook,
  automatisation: Automatisation,
  params: Params,
  messageSid: string,
  deps: DependancesTraitement
) {
  const { supabase } = deps;
  const gestionnaireId = automatisation.gestionnaire_id;
  const commun = messageCommunDepuisTwilio({ ...params, MessageSid: messageSid });
  if (!commun) throw new ErreurTraitement("Message sans expéditeur");
  const contactTelephone = commun.cible.identifiantContact;

  // Contact, numéro connecté et message déjà enregistré (reprise) : lus en
  // parallèle.
  const [contact, channelAccountId, dejaEnregistre] = await Promise.all([
    trouverOuCreerContact(supabase, gestionnaireId, commun.cible.identifiantContact),
    compteCanalPourNumero(supabase, gestionnaireId, commun.cible.identifiantCompte),
    lireMessageParIdentifiant(supabase, messageSid),
  ]);
  // Nom du contact pré-rempli depuis son nom de profil WhatsApp, s'il n'en a
  // pas encore et que le profil ressemble à un vrai prénom (migration 057).
  const nomProfil = typeof commun.metadonnees?.nom_profil === "string" ? commun.metadonnees.nom_profil : null;
  if (!contact.nom && nomProfil && prenomPlausible(nomProfil)) {
    contact.nom = (await nommerContact(supabase, gestionnaireId, contact.id, nomProfil, "profil_whatsapp").catch(() => null)) ?? null;
  }
  // Surveillance du numéro : sans effet sur la réponse, attendue à la fin.
  const surveillance = channelAccountId ? noterEntrantTwilio(supabase, channelAccountId) : Promise.resolve();

  // Reprise : le message a-t-il déjà été enregistré lors d'une tentative
  // précédente ? Si une réponse est déjà partie, il n'y a plus rien à faire.
  let conversation: Conversation;
  if (dejaEnregistre) {
    const { count, error } = await supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", dejaEnregistre.conversation_id)
      .eq("direction", "sortant")
      .gte("created_at", dejaEnregistre.created_at)
      .or("statut_livraison.is.null,statut_livraison.neq.echec");
    if (error) throw new ErreurTraitement("Lecture des réponses impossible", error.code);
    if ((count ?? 0) > 0) {
      await surveillance;
      return;
    }
  }

  conversation = await obtenirConversation(supabase, {
    gestionnaireId,
    contactId: contact.id,
    canal: "whatsapp",
    channelAccountId,
  });

  // « En train d'écrire » dès la réception, quand l'assistant va répondre
  // (actif, IA non en pause) : jamais pendant qu'un humain a la main.
  const motCleRecu = commun.type === "texte" ? motCleConsentement(commun.contenu) : null;
  const iaRepondra = automatisation.statut === "actif" && !motCleRecu && (conversation.ia_active || repriseEchue(conversation));
  const saisie = iaRepondra && deps.envoyer === envoyerMessageTwilio
    ? mesurer("twilio:saisie", () => envoyerIndicateurSaisie(supabase, { numeroEntreprise: params.To ?? "", messageSid })).catch(() => undefined)
    : Promise.resolve();

  let campagne: Promise<unknown> = Promise.resolve();
  if (!dejaEnregistre) {
    const message = await completerMedia(evenement, gestionnaireId, contact.id, commun, messageSid, deps);
    const enregistre = await enregistrerMessage(supabase, conversation, message);
    const chrono = chronoActuel();
    if (chrono && enregistre.id) chrono.messageEntrant = { id: enregistre.id, metadonnees: message.metadonnees ?? null };
    // Réponse à une campagne récente : envoi « répondu » + étiquette (un
    // STOP compte comme désinscription, pas comme réponse). En parallèle de
    // la réponse : sans effet sur elle.
    if (!motCleRecu) {
      campagne = noterReponseCampagne(supabase, { gestionnaireId, contactId: contact.id, conversationId: conversation.id });
    }
    // Récapitulatif à jour (dernier entrant) pour la fenêtre de 24 h : le
    // message vient d'être enregistré, inutile de relire la conversation.
    conversation = {
      ...conversation,
      dernier_entrant_le: enregistre.date,
      ...(conversation.statut === "resolu" ? { statut: "ouvert" } : {}),
    };
  }
  try {
    await traiterApresEnregistrement();
  } finally {
    await Promise.all([surveillance, campagne, saisie]);
  }

  async function traiterApresEnregistrement() {

  // Le compte Twilio émetteur est déduit du numéro (envoi.ts) : sous-compte
  // du client pour ses numéros, compte principal pour AkilAI et la sandbox.
  const conversationId = conversation.id;

  // STOP / ARRÊT / UNSUBSCRIBE et START : accord marketing mis à jour,
  // courte confirmation, et pas de réponse de l'IA.
  const motCle = motCleRecu;
  if (motCle) {
    await appliquerMotCle(supabase, {
      gestionnaireId,
      contactId: contact.id,
      telephone: contactTelephone,
      motCle,
    });
    if (motCle === "stop") await noterDesinscriptionCampagne(supabase, { gestionnaireId, contactId: contact.id });
    console.info("[webhook] Mot-clé d'accord marketing reçu", { conversation: conversationId, mot_cle: motCle });
    await envoyerTexteLibreWhatsApp(
      {
        supabase,
        conversationId,
        from: params.To ?? "",
        to: params.From ?? "",
        corps: motCle === "stop" ? CONFIRMATION_STOP : CONFIRMATION_START,
        auteur: "systeme",
      },
      { envoyer: deps.envoyer }
    );
    return;
  }

  await repondreAuClient({
    supabase,
    conversation,
    automatisation,
    contactNom: contact.nom,
    capacites: CAPACITES_WHATSAPP,
    dernierTexte: params.Body ?? null,
    genererReponse: deps.genererReponse,
    googleCalendarConnecte: deps.googleCalendarConnecte,
    envoyer: (corps, auteur, metadonnees) =>
      envoyerTexteLibreWhatsApp(
        { supabase, conversationId, from: params.To ?? "", to: params.From ?? "", corps, auteur, metadonnees },
        { envoyer: deps.envoyer }
      ),
    envoyerMedia: (media, legende, metadonnees) =>
      envoyerTexteLibreWhatsApp(
        { supabase, conversationId, from: params.To ?? "", to: params.From ?? "", corps: legende, auteur: "ia", media, metadonnees },
        { envoyer: deps.envoyer }
      ),
    envoyerLocalisation: (adresse) =>
      envoyerCarteLocalisation(supabase, { conversationId, from: params.To ?? "", to: params.From ?? "", adresse }, { envoyer: deps.envoyer }),
    envoyerPosition: (p) =>
      envoyerLocalisationWhatsApp(supabase, { gestionnaireId, conversationId, from: params.To ?? "", to: params.From ?? "", ...p }, { envoyer: deps.envoyer }),
    envoyerInteractif: (corps, interactif, metadonnees) =>
      envoyerInteractifWhatsApp(
        supabase,
        { gestionnaireId, conversationId, from: params.To ?? "", to: params.From ?? "", corps, interactif, metadonnees },
        { envoyer: deps.envoyer }
      ),
  });
  }
}

// Vocal : téléchargé chez Twilio, stocké (bucket audios-whatsapp) et transcrit
// par Whisper. Image ou document : téléchargé et stocké (bucket
// medias-messages) s'il est d'un type accepté et pas trop lourd.
async function completerMedia(
  evenement: EvenementWebhook,
  gestionnaireId: string,
  contactId: string,
  commun: NonNullable<ReturnType<typeof messageCommunDepuisTwilio>>,
  messageSid: string,
  deps: DependancesTraitement
) {
  const { cible: _cible, ...message } = commun;
  void _cible;
  if (!message.mediaUrl) return { ...message, mediaUrl: null };
  if (message.type === "image" || message.type === "document") {
    return { ...message, mediaUrl: await stockerMediaEntrant(evenement, gestionnaireId, contactId, message.mediaUrl, messageSid, deps) };
  }
  if (message.type !== "audio") return { ...message, mediaUrl: null };

  const corps = message.contenu;
  let transcription: string | null = null;
  let chemin: string | null = null;
  let typeReel: string | null = message.mediaType ?? null;
  try {
    const media = await deps.telechargerMedia(message.mediaUrl);
    typeReel = media.contentType;
    const extension = extensionPourType(media.contentType) ?? "audio";
    const cheminCible = `${gestionnaireId}/${contactId}/${messageSid}.${extension}`;
    const { error: erreurUpload } = await deps.supabase.storage
      .from("audios-whatsapp")
      .upload(cheminCible, media.buffer, { contentType: media.contentType, upsert: true });
    if (erreurUpload) {
      console.error("[webhook] Audio non stocké", { evenement: evenement.id, erreur: erreurUpload.name });
    } else {
      chemin = cheminCible;
    }
    transcription = await deps.transcrire(media.buffer, media.contentType, `audio.${extension}`);
  } catch (erreurAudio) {
    // Le message est tout de même enregistré, sans audio ni transcription.
    console.error("[webhook] Traitement du vocal impossible", {
      evenement: evenement.id,
      erreur: erreurAudio instanceof Error ? erreurAudio.name : "inconnue",
    });
  }
  return {
    ...message,
    contenu: corps || transcription || "(message vocal — transcription non disponible)",
    transcription,
    mediaUrl: chemin,
    mediaType: typeReel,
  };
}

async function stockerMediaEntrant(
  evenement: EvenementWebhook,
  gestionnaireId: string,
  contactId: string,
  mediaUrl: string,
  messageSid: string,
  deps: DependancesTraitement
): Promise<string | null> {
  try {
    const media = await deps.telechargerMedia(mediaUrl);
    const extension = extensionPourType(media.contentType);
    if (!extension || media.contentType.startsWith("audio/")) {
      console.warn("[webhook] Média non stocké : type non accepté", { evenement: evenement.id });
      return null;
    }
    if (media.buffer.length > TAILLE_MAX_MEDIA_ENTRANT) {
      console.warn("[webhook] Média non stocké : trop lourd", { evenement: evenement.id, octets: media.buffer.length });
      return null;
    }
    const chemin = `${gestionnaireId}/${contactId}/${messageSid}.${extension}`;
    const { error } = await deps.supabase.storage
      .from("medias-messages")
      .upload(chemin, media.buffer, { contentType: media.contentType.split(";")[0].trim(), upsert: true });
    if (error) {
      console.error("[webhook] Média non stocké", { evenement: evenement.id, erreur: error.name });
      return null;
    }
    return chemin;
  } catch (erreurMedia) {
    // Le message est tout de même enregistré, sans le fichier.
    console.error("[webhook] Téléchargement du média impossible", {
      evenement: evenement.id,
      erreur: erreurMedia instanceof Error ? erreurMedia.name : "inconnue",
    });
    return null;
  }
}
