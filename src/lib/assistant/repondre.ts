import type { SupabaseClient } from "@supabase/supabase-js";
import { lireQuestionsFrequentes } from "@/lib/metiers/metiers";
import { estDansPlageAutorisee, MESSAGE_HORS_HORAIRES } from "@/lib/automatisations/programmation";
import {
  historiqueConversation,
  mettreIaEnPause,
  reprendreIa,
  repriseEchue,
  type Conversation,
} from "@/lib/canaux/conversations";
import type { AuteurMessage, CapacitesCanal } from "@/lib/canaux/types";
import { notifierEquipeWhatsApp } from "./notification-equipe";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { signalerGoogleAgendaDeconnecte } from "@/lib/integrations/statut";
import { echecsOutilsDepuisHistorique, genererReponseAssistant, REPONSE_IGNORER, type ParametresAssistant, type ReponseAssistant } from "./ia";

// ============================================================================
// Réponse de l'assistant à un message client, pour n'importe quel canal.
// Ordre des règles :
//   1. IA en pause (humain aux commandes) → aucune réponse, même hors
//      horaires ; si la reprise prévue est passée, l'IA reprend d'abord ;
//   2. assistant inactif → aucune réponse ;
//   3. hors horaires (programmation) → message d'absence ;
//   4. réponse GPT-4o (outils : rendez-vous, transfert à un humain) ;
//   5. transfert → phrase fixe envoyée, IA en pause, notification dashboard
//      (+ WhatsApp à l'équipe si l'assistant le prévoit, migration 030).
// ============================================================================

const NB_MESSAGES_CONTEXTE = 20;

export type AutomatisationAssistant = {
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
  sujets_sensibles: string[] | null;
  questions_frequentes?: unknown;
  delai_reprise_ia_minutes: number | null;
  notifier_transfert_whatsapp?: boolean | null;
};

export const COLONNES_AUTOMATISATION =
  "id, gestionnaire_id, statut, nom, prompt, ton, outil_faq_actif, outil_prise_rdv_actif, outil_transfert_humain_actif, outil_infos_pratiques_actif, sujets_sensibles, questions_frequentes, delai_reprise_ia_minutes, notifier_transfert_whatsapp";

export type ResultatReponse = "pause" | "inactif" | "hors_horaires" | "reponse" | "transfert" | "ignore";

export type DemandeReponse = {
  supabase: SupabaseClient;
  conversation: Conversation;
  automatisation: AutomatisationAssistant;
  contactNom: string | null;
  capacites: CapacitesCanal;
  // Envoi par le connecteur du canal (fenêtre, traçage dans messages).
  // metadonnees : trace des outils de rendez-vous (messages.metadonnees.outils).
  envoyer: (corps: string, auteur: Exclude<AuteurMessage, "client">, metadonnees?: Record<string, unknown>) => Promise<unknown>;
  genererReponse?: typeof genererReponseAssistant;
  googleCalendarConnecte: (supabase: SupabaseClient, gestionnaireId: string) => Promise<boolean>;
  maintenant?: Date;
  // Réponse publique à un commentaire : pas de message d'absence public, pas
  // de phrase de transfert publique, rien sur un commentaire à ignorer.
  commentairePublic?: boolean;
  // Notification WhatsApp de l'équipe (injectable pour les tests).
  notifierEquipe?: typeof notifierEquipeWhatsApp;
  // Alerte « Google Agenda déconnecté » (injectable pour les tests).
  signalerAgenda?: typeof signalerGoogleAgendaDeconnecte;
};

export function parametresDepuisAutomatisation(a: AutomatisationAssistant): ParametresAssistant {
  return {
    assistant_nom: a.nom,
    assistant_prompt: a.prompt,
    assistant_ton: a.ton as ParametresAssistant["assistant_ton"],
    outil_faq_actif: a.outil_faq_actif,
    outil_prise_rdv_actif: a.outil_prise_rdv_actif,
    outil_transfert_humain_actif: a.outil_transfert_humain_actif,
    outil_infos_pratiques_actif: a.outil_infos_pratiques_actif,
    sujets_sensibles: a.sujets_sensibles ?? [],
    questions_frequentes: lireQuestionsFrequentes(a.questions_frequentes),
  };
}

export async function repondreAuClient(demande: DemandeReponse): Promise<ResultatReponse> {
  const { supabase, conversation, automatisation } = demande;
  const maintenant = demande.maintenant ?? new Date();

  // 1. Passage de main : pendant la pause, le message est enregistré (et
  // compté comme non lu) mais l'IA ne répond pas.
  if (!conversation.ia_active) {
    if (!repriseEchue(conversation, maintenant)) {
      console.info("[assistant] IA en pause : aucune réponse", {
        conversation: conversation.id,
        raison: conversation.ia_pause_raison,
      });
      return "pause";
    }
    await reprendreIa(supabase, conversation.id);
  }

  // 2. Assistant inactif.
  if (automatisation.statut !== "actif") {
    console.info("[assistant] Assistant inactif : aucune réponse", { automatisation: automatisation.id });
    return "inactif";
  }

  // 3. Programmation horaire de CET assistant.
  const { data: programmation, error: erreurProgrammation } = await supabase
    .from("programmations")
    .select("jours_actifs, heure_debut, heure_fin, actif")
    .eq("automatisation_id", automatisation.id)
    .maybeSingle();
  if (erreurProgrammation) {
    console.error("[assistant] Programmation illisible, réponse envoyée sans contrôle horaire", {
      automatisation: automatisation.id,
      code: erreurProgrammation.code,
    });
  }
  if (programmation && !estDansPlageAutorisee(programmation, maintenant)) {
    if (demande.commentairePublic) return "hors_horaires";
    await demande.envoyer(MESSAGE_HORS_HORAIRES, "systeme");
    return "hors_horaires";
  }

  // 4. Réponse de l'IA.
  const historique = await historiqueConversation(supabase, conversation.id, NB_MESSAGES_CONTEXTE);
  const googleCalendarConnecte = await demande.googleCalendarConnecte(supabase, automatisation.gestionnaire_id);
  // Prise de rendez-vous activée mais agenda absent ou en erreur : l'outil
  // n'est pas proposé au modèle et l'entreprise est prévenue (24 h au plus).
  if (automatisation.outil_prise_rdv_actif && !googleCalendarConnecte && !demande.commentairePublic) {
    await (demande.signalerAgenda ?? signalerGoogleAgendaDeconnecte)(supabase, automatisation.gestionnaire_id, maintenant);
  }
  const fuseau = await lireFuseau(supabase, automatisation.gestionnaire_id);
  const generer = demande.genererReponse ?? genererReponseAssistant;
  const reponse: ReponseAssistant = await generer(
    parametresDepuisAutomatisation(automatisation),
    demande.contactNom,
    historique.map((m) => ({ direction: m.direction, contenu: m.contenu })),
    {
      gestionnaireId: automatisation.gestionnaire_id,
      contactId: conversation.contact_id,
      googleCalendarConnecte,
      capacites: demande.capacites,
      commentairePublic: demande.commentairePublic,
      fuseau,
      maintenant,
      echecsOutils: echecsOutilsDepuisHistorique(historique),
    }
  );
  const metadonnees = reponse.outils && reponse.outils.length > 0 ? { outils: reponse.outils } : undefined;

  if (demande.commentairePublic && !reponse.transfert && reponse.texte.trim() === REPONSE_IGNORER) {
    console.info("[assistant] Commentaire laissé à l'équipe", { conversation: conversation.id });
    return "ignore";
  }

  if (!reponse.transfert) {
    await demande.envoyer(reponse.texte, "ia", metadonnees);
    return "reponse";
  }

  // 5. Transfert à un humain : pause d'abord (l'équipe est prévenue même si
  // l'envoi de la phrase échoue), puis notification, puis phrase au client.
  await mettreIaEnPause(
    supabase,
    conversation,
    "transfert_outil",
    automatisation.delai_reprise_ia_minutes ?? 120,
    maintenant
  );
  await notifierTransfert(supabase, conversation, demande.contactNom, reponse.transfert);
  const dernierClient = [...historique].reverse().find((m) => m.direction === "entrant")?.contenu ?? null;
  await (demande.notifierEquipe ?? notifierEquipeWhatsApp)(supabase, {
    automatisation,
    conversation,
    extrait: reponse.transfert.resume || dernierClient,
  });
  console.info("[assistant] Conversation transférée à un humain", {
    conversation: conversation.id,
    raison: reponse.transfert.raison,
  });
  if (!demande.commentairePublic) await demande.envoyer(reponse.texte, "ia", metadonnees);
  return "transfert";
}

const LIBELLES_RAISON: Record<NonNullable<ReponseAssistant["transfert"]>["raison"], string> = {
  demande_client: "le client souhaite parler à une personne",
  hors_competence: "l'assistant n'a pas la réponse",
  sujet_sensible: "sujet sensible",
};

// Notification du dashboard à chaque transfert. La notification WhatsApp de
// l'équipe est dans notification-equipe.ts.
export async function notifierTransfert(
  supabase: SupabaseClient,
  conversation: Pick<Conversation, "id" | "gestionnaire_id" | "contact_id">,
  contactNom: string | null,
  transfert: NonNullable<ReponseAssistant["transfert"]>
) {
  const qui = contactNom?.trim() || "Un client";
  const message = `${qui} attend une réponse de l'équipe (${LIBELLES_RAISON[transfert.raison]})${
    transfert.resume ? ` : ${transfert.resume}` : "."
  } L'assistant est en pause sur cette conversation.`;
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: conversation.gestionnaire_id,
    type: "transfert_humain",
    titre: "Conversation transférée à l'équipe",
    message: message.slice(0, 1000),
    lien: `/dashboard/messages?c=${conversation.id}`,
  });
  if (error) console.error("[assistant] Notification de transfert non créée", { conversation: conversation.id, code: error.code });
}
