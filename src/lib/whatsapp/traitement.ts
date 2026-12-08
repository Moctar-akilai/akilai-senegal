import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { estGoogleCalendarConnecte } from "@/lib/integrations/statut";
import { estDansPlageAutorisee, MESSAGE_HORS_HORAIRES } from "@/lib/automatisations/programmation";
import {
  genererReponseAssistant,
  transcrireAudio,
  type MessageHistorique,
  type ParametresAssistant,
} from "./assistant";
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

// ============================================================================
// Traitement en arrière-plan des événements Twilio (et Meta, délégués à
// meta-traitement.ts) enregistrés dans
// webhook_events (voir reception.ts). Chaque événement est d'abord
// « réservé » (statut en_cours, tentatives + 1), puis traité selon son type :
//
// - statut          : met à jour le statut de livraison du message sortant ;
//                     ne déclenche JAMAIS de réponse de l'IA ;
// - message_entrant : message d'un client → contact, vocal (Whisper),
//                     horaires, réponse GPT-4o envoyée via l'API Twilio ;
// - echo            : message envoyé par le commerçant depuis l'app WhatsApp
//                     Business (coexistence) → enregistré comme sortant
//                     « humain », sans réponse de l'IA ;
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

const NB_MESSAGES_CONTEXTE = 20;
export const MAX_TENTATIVES = 3;

export type TypeEvenementFinal = "message_entrant" | "echo" | "statut" | "autre" | ResultatMeta;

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
};

function completerDependances(partielles: Partial<DependancesTraitement>): DependancesTraitement {
  return {
    supabase: partielles.supabase ?? createServiceClient(),
    genererReponse: partielles.genererReponse ?? genererReponseAssistant,
    transcrire: partielles.transcrire ?? transcrireAudio,
    telechargerMedia: partielles.telechargerMedia ?? telechargerMediaTwilio,
    envoyer: partielles.envoyer ?? envoyerMessageTwilio,
    googleCalendarConnecte: partielles.googleCalendarConnecte ?? estGoogleCalendarConnecte,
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

function extensionPourType(contentType: string) {
  if (contentType.includes("ogg")) return "ogg";
  if (contentType.includes("mpeg") || contentType.includes("mp3")) return "mp3";
  if (contentType.includes("amr")) return "amr";
  return "audio";
}

// --- Point d'entrée -----------------------------------------------------------

// Réserve puis traite un événement. Ne lève jamais : le résultat est écrit
// dans webhook_events (traite / echec + derniere_erreur).
export async function traiterEvenementWebhook(
  evenementId: string,
  depsPartielles: Partial<DependancesTraitement> = {}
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

export async function traiterRappelStatut(params: Params, supabase: SupabaseClient) {
  const messageSid = params.MessageSid ?? params.SmsSid;
  // EventType=READ : accusé de lecture WhatsApp.
  const statutTwilio = params.EventType?.toUpperCase() === "READ" ? "read" : params.MessageStatus;
  const nouveau = statutLivraisonDepuisTwilio(statutTwilio);
  if (!messageSid || !nouveau) return;

  const { data: ligne, error: erreurLecture } = await supabase
    .from("conversations_whatsapp")
    .select("id, statut_livraison")
    .eq("identifiant_fournisseur", messageSid)
    .maybeSingle();

  if (erreurLecture) throw new ErreurTraitement("Lecture du message sortant impossible", erreurLecture.code);
  // Le rappel peut arriver avant l'enregistrement du MessageSid : l'échec
  // déclenche une reprise un peu plus tard (3 tentatives au plus).
  if (!ligne) throw new ErreurTraitement("Message sortant introuvable pour ce rappel de statut");

  const remplacables = statutsRemplacablesPar(nouveau);
  if (ligne.statut_livraison && !remplacables.includes(ligne.statut_livraison)) return;

  const maj: Record<string, string | null> = { statut_livraison: nouveau };
  if (nouveau === "echec" || nouveau === "non_livre") maj.erreur_livraison = params.ErrorCode ?? null;

  // Condition sur l'ancien statut : deux rappels simultanés ne peuvent pas
  // faire reculer le statut.
  let requete = supabase.from("conversations_whatsapp").update(maj).eq("id", ligne.id);
  requete = ligne.statut_livraison
    ? requete.in("statut_livraison", remplacables)
    : requete.is("statut_livraison", null);
  const { error } = await requete;
  if (error) throw new ErreurTraitement("Mise à jour du statut de livraison impossible", error.code);
}

// --- Messages (entrants et échos) ---------------------------------------------

type Automatisation = {
  id: string;
  gestionnaire_id: string;
  statut: string;
  nom: string;
  prompt: string;
  ton: string;
  outil_faq_actif: boolean;
  outil_prise_rdv_actif: boolean;
  outil_transfert_humain_actif: boolean;
  outil_infos_pratiques_actif: boolean;
};

const COLONNES_AUTOMATISATION =
  "id, gestionnaire_id, statut, nom, prompt, ton, outil_faq_actif, outil_prise_rdv_actif, outil_transfert_humain_actif, outil_infos_pratiques_actif";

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

async function trouverOuCreerContact(supabase: SupabaseClient, gestionnaireId: string, telephone: string) {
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
  const automatisationEmettrice = await automatisationPourNumero(deps.supabase, from);
  if (automatisationEmettrice) {
    await enregistrerEcho(automatisationEmettrice, params, messageSid, deps.supabase);
    return "echo";
  }

  // 2. Message entrant d'un client vers un de nos numéros.
  const automatisation = await automatisationPourNumero(deps.supabase, to);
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
  const corps = (params.Body ?? "").trim();
  const nbMedias = Number(params.NumMedia ?? "0");

  const { error } = await supabase.from("conversations_whatsapp").insert({
    gestionnaire_id: automatisation.gestionnaire_id,
    contact_id: contact.id,
    direction: "sortant",
    type_message: "texte",
    contenu: corps || (nbMedias > 0 ? "(média envoyé depuis WhatsApp Business)" : null),
    auteur: "humain",
    identifiant_fournisseur: messageSid,
    statut_livraison: "envoye",
  });

  // 23505 : déjà enregistré lors d'une tentative précédente.
  if (error && error.code !== "23505") throw new ErreurTraitement("Enregistrement de l'écho impossible", error.code);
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
  const telephone = numeroSansPrefixeWhatsApp(params.From ?? "");
  if (!telephone) throw new ErreurTraitement("Message sans expéditeur");

  const contact = await trouverOuCreerContact(supabase, gestionnaireId, telephone);

  // Reprise : le message a-t-il déjà été enregistré lors d'une tentative
  // précédente ? Si une réponse est déjà partie, il n'y a plus rien à faire.
  const { data: dejaEnregistre, error: erreurDoublon } = await supabase
    .from("conversations_whatsapp")
    .select("id, created_at")
    .eq("identifiant_fournisseur", messageSid)
    .maybeSingle();
  if (erreurDoublon) throw new ErreurTraitement("Lecture du message entrant impossible", erreurDoublon.code);

  if (dejaEnregistre) {
    const { count, error } = await supabase
      .from("conversations_whatsapp")
      .select("id", { count: "exact", head: true })
      .eq("contact_id", contact.id)
      .eq("direction", "sortant")
      .gte("created_at", dejaEnregistre.created_at)
      .or("statut_livraison.is.null,statut_livraison.neq.echec");
    if (error) throw new ErreurTraitement("Lecture des réponses impossible", error.code);
    if ((count ?? 0) > 0) return;
  } else {
    await enregistrerMessageEntrant(evenement, gestionnaireId, contact.id, params, messageSid, deps);
  }

  if (automatisation.statut !== "actif") {
    console.info("[webhook] Assistant inactif : aucune réponse", {
      evenement: evenement.id,
      automatisation: automatisation.id,
    });
    return;
  }

  // Le compte Twilio émetteur est déduit du numéro (envoi.ts) : sous-compte
  // du client pour ses numéros, compte principal pour AkilAI et la sandbox.
  const envoi = {
    supabase,
    gestionnaireId,
    contactId: contact.id,
    from: params.To ?? "",
    to: params.From ?? "",
  };

  // Programmation horaire de CET assistant.
  const { data: programmation, error: erreurProgrammation } = await supabase
    .from("programmations")
    .select("jours_actifs, heure_debut, heure_fin, actif")
    .eq("automatisation_id", automatisation.id)
    .maybeSingle();
  if (erreurProgrammation) {
    console.error("[webhook] Programmation illisible, réponse envoyée sans contrôle horaire", {
      automatisation: automatisation.id,
      code: erreurProgrammation.code,
    });
  }

  if (programmation && !estDansPlageAutorisee(programmation)) {
    await envoyerTexteLibreWhatsApp({ ...envoi, corps: MESSAGE_HORS_HORAIRES, auteur: "systeme" }, { envoyer: deps.envoyer });
    return;
  }

  const { data: historique, error: erreurHistorique } = await supabase
    .from("conversations_whatsapp")
    .select("direction, type_message, contenu, created_at")
    .eq("contact_id", contact.id)
    .or("statut_livraison.is.null,statut_livraison.neq.echec")
    .order("created_at", { ascending: false })
    .limit(NB_MESSAGES_CONTEXTE);
  if (erreurHistorique) throw new ErreurTraitement("Lecture de l'historique impossible", erreurHistorique.code);

  const historiqueChronologique = ((historique ?? []) as MessageHistorique[]).slice().reverse();
  const parametres: ParametresAssistant = {
    assistant_nom: automatisation.nom,
    assistant_prompt: automatisation.prompt,
    assistant_ton: automatisation.ton as ParametresAssistant["assistant_ton"],
    outil_faq_actif: automatisation.outil_faq_actif,
    outil_prise_rdv_actif: automatisation.outil_prise_rdv_actif,
    outil_transfert_humain_actif: automatisation.outil_transfert_humain_actif,
    outil_infos_pratiques_actif: automatisation.outil_infos_pratiques_actif,
  };

  const googleCalendarConnecte = await deps.googleCalendarConnecte(supabase, gestionnaireId);
  const reponse = await deps.genererReponse(parametres, contact.nom, historiqueChronologique, {
    gestionnaireId,
    contactId: contact.id,
    googleCalendarConnecte,
  });

  await envoyerTexteLibreWhatsApp({ ...envoi, corps: reponse, auteur: "ia" }, { envoyer: deps.envoyer });
}

async function enregistrerMessageEntrant(
  evenement: EvenementWebhook,
  gestionnaireId: string,
  contactId: string,
  params: Params,
  messageSid: string,
  deps: DependancesTraitement
) {
  const { supabase } = deps;
  const corps = (params.Body ?? "").trim();
  const nbMedias = Number(params.NumMedia ?? "0");

  let typeMessage: "texte" | "audio" = "texte";
  let contenu: string | null = corps || null;
  let audioUrl: string | null = null;

  const mediaUrl = params.MediaUrl0;
  const contentType = params.MediaContentType0 ?? "";
  if (nbMedias > 0 && mediaUrl && contentType.startsWith("audio/")) {
    typeMessage = "audio";
    let transcription: string | null = null;
    try {
      const { buffer, contentType: typeReel } = await deps.telechargerMedia(mediaUrl);
      const extension = extensionPourType(typeReel);
      const chemin = `${gestionnaireId}/${contactId}/${messageSid}.${extension}`;
      const { error: erreurUpload } = await supabase.storage
        .from("audios-whatsapp")
        .upload(chemin, buffer, { contentType: typeReel, upsert: true });
      if (erreurUpload) {
        console.error("[webhook] Audio non stocké", { evenement: evenement.id, erreur: erreurUpload.name });
      } else {
        audioUrl = chemin;
      }
      transcription = await deps.transcrire(buffer, typeReel, `audio.${extension}`);
    } catch (erreurAudio) {
      // Le message est tout de même enregistré, sans audio ni transcription.
      console.error("[webhook] Traitement du vocal impossible", {
        evenement: evenement.id,
        erreur: erreurAudio instanceof Error ? erreurAudio.name : "inconnue",
      });
    }
    contenu = corps || transcription || "(message vocal — transcription non disponible)";
  }

  const { error } = await supabase.from("conversations_whatsapp").insert({
    gestionnaire_id: gestionnaireId,
    contact_id: contactId,
    direction: "entrant",
    type_message: typeMessage,
    contenu,
    audio_url: audioUrl,
    identifiant_fournisseur: messageSid,
    statut_livraison: "recu",
  });

  // 23505 : enregistré par un traitement concurrent, on continue.
  if (error && error.code !== "23505") {
    throw new ErreurTraitement("Enregistrement du message entrant impossible", error.code);
  }
}
