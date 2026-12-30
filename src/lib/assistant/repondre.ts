import { chargerCommerce } from "./commerce";
import { preparerPhotoBoutique } from "@/lib/commerce/vitrine";
import { ajouterPreferencesContact, oublierInformationsContact } from "@/lib/contacts/memoire";
import { intentionOubli, lireMemoire, texteOubliConfirme } from "@/lib/contacts/memoire-commun";
import { ajouterLiens } from "./collaboration-commun";
import { chargerCollaboration, detecterOuvertureRecommandation, type ContexteCollaboration } from "./collaboration";
import { contraintesDepuisMessage, contraintesPourCommandesEnCours, texteAllergieClient } from "@/lib/restaurant/allergie-commande-commun";
import { signalerAllergieCommandes } from "@/lib/restaurant/allergie-commande";
import { reclamationTransferee, traiterReclamation } from "@/lib/restaurant/reclamations";
import { messageLieReclamation, texteReclamationEnAttente } from "@/lib/restaurant/reclamations-commun";
import { lireExperience } from "@/lib/restaurant/experience-commun";
import { urlApplication } from "@/lib/url-application";
import { commandesSuspendues } from "@/lib/abonnements/factures";
import { MESSAGE_COMMANDES_SUSPENDUES } from "@/lib/abonnements/factures-commun";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireQuestionsFrequentes } from "@/lib/metiers/metiers";
import { etatOuverture, libelleProchaineOuverture, MESSAGE_HORS_HORAIRES_DEFAUT, phraseTransfertFerme } from "@/lib/horaires/horaires-commun";
import { lireHorairesEntreprise } from "@/lib/horaires/horaires";
import { preparerPhotoPourEnvoi } from "@/lib/connaissances/connaissances";
import type { Adresse } from "@/lib/localisation/adresses-commun";
import { chargerContexteModule, type ContexteModule } from "./outils-module";
import { chargerContexteRestaurant, intentionCommande, type ContexteRestaurant } from "./outils-restaurant";
import { libelleBoutonPayer, texteAvecChoix, type Interactif } from "@/lib/restaurant/interactifs";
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
import { etablissementConversation } from "@/lib/restaurant/fuseau-etablissement";
import { signalerGoogleAgendaDeconnecte } from "@/lib/integrations/statut";
import { compterMessageDemo, numeroEnDemonstration, numerosEquipe } from "@/lib/restaurant/demo";
import { MESSAGE_LIMITE_DEMO } from "@/lib/restaurant/demo-commun";
import { echecsOutilsDepuisHistorique, genererReponseAssistant, REPONSE_IGNORER, type ParametresAssistant, type ReponseAssistant } from "./ia";

// ============================================================================
// Réponse de l'assistant à un message client, pour n'importe quel canal.
// Ordre des règles :
//   1. IA en pause (humain aux commandes) → aucune réponse, même hors
//      horaires ; si la reprise prévue est passée, l'IA reprend d'abord ;
//   2. assistant inactif → aucune réponse ;
//   3. hors horaires (horaires de l'entreprise, migration 043) → message
//      automatique seul (une fois par période de 6 h), ou l'assistant
//      continue en précisant que l'équipe reviendra (réglage) ;
//   4. réponse GPT-4o (outils : rendez-vous, transfert, base de
//      connaissances, photos, localisation, demandes) ; photos et
//      localisation envoyées juste après le texte ;
//   5. transfert → phrase fixe envoyée (avec le délai de reprise si
//      l'entreprise est fermée), IA en pause, notification dashboard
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
  outil_connaissances_actif?: boolean | null;
  outil_photos_actif?: boolean | null;
  outil_localisation_actif?: boolean | null;
  outil_demandes_actif?: boolean | null;
};

export const COLONNES_AUTOMATISATION =
  "id, gestionnaire_id, statut, nom, prompt, ton, outil_faq_actif, outil_prise_rdv_actif, outil_transfert_humain_actif, outil_infos_pratiques_actif, sujets_sensibles, questions_frequentes, delai_reprise_ia_minutes, notifier_transfert_whatsapp, outil_connaissances_actif, outil_photos_actif, outil_localisation_actif, outil_demandes_actif";

// Délai pendant lequel le message hors horaires n'est pas renvoyé dans une
// même conversation.
const DELAI_MESSAGE_HORS_HORAIRES_MS = 6 * 3600_000;

export type MediaPourEnvoi = { chemin: string; url: string; type: "image"; typeMime: string; nomFichier?: string | null };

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
  // Photo de la base de connaissances (absent : canal sans envoi d'image).
  envoyerMedia?: (media: MediaPourEnvoi, legende: string, metadonnees?: Record<string, unknown>) => Promise<unknown>;
  // Carte de localisation native (WhatsApp, si latitude et longitude).
  envoyerLocalisation?: (adresse: Adresse) => Promise<unknown>;
  // Message interactif WhatsApp (liste ou boutons, module Restaurant).
  // Absent : le choix est ajouté au texte (Messenger, Instagram).
  envoyerInteractif?: (corps: string, interactif: Interactif, metadonnees?: Record<string, unknown>) => Promise<unknown>;
  indiquerSaisie?: () => Promise<void>;
  // R1-d : carte de localisation (adresse de livraison à confirmer).
  envoyerPosition?: (p: { latitude: number; longitude: number; label: string; adresse: string }) => Promise<unknown>;
  chargerRestaurant?: typeof chargerContexteRestaurant;
  chargerCommerce?: typeof chargerCommerce;
  preparerPhotoBoutique?: typeof preparerPhotoBoutique;
  chargerCollaboration?: typeof chargerCollaboration;
  detecterOuverture?: typeof detecterOuvertureRecommandation;
  oublierContact?: typeof oublierInformationsContact;
  signalerAllergie?: typeof signalerAllergieCommandes;
  traiterReclamation?: typeof traiterReclamation;
  // Injectables (tests).
  chargerModule?: typeof chargerContexteModule;
  preparerPhoto?: typeof preparerPhotoPourEnvoi;
  genererReponse?: typeof genererReponseAssistant;
  googleCalendarConnecte: (supabase: SupabaseClient, gestionnaireId: string) => Promise<boolean>;
  // Texte du message reçu (repérage du message pré-rempli d'une
  // recommandation venue d'un autre canal).
  dernierTexte?: string | null;
  commandesSuspendues?: (s: SupabaseClient, g: string) => Promise<boolean>;
  // Démonstration (migration 081) : numéro du restaurant de démonstration et
  // comptage des messages des visiteurs (injectables pour les tests).
  numeroDemo?: typeof numeroEnDemonstration;
  compterDemo?: typeof compterMessageDemo;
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
    outil_connaissances_actif: a.outil_connaissances_actif === true,
    outil_photos_actif: a.outil_photos_actif === true,
    outil_localisation_actif: a.outil_localisation_actif === true,
    outil_demandes_actif: a.outil_demandes_actif === true,
  };
}

// Pendant une pause posée par le transfert d'une réclamation : le dernier
// message est une nouvelle intention de commande, sans lien avec la
// réclamation, et une réclamation de cette conversation attend l'équipe.
async function repriseApresReclamation(demande: DemandeReponse, maintenant: Date): Promise<boolean> {
  const { supabase, conversation, automatisation } = demande;
  const { data } = await supabase
    .from("messages")
    .select("contenu, type, metadonnees")
    .eq("conversation_id", conversation.id)
    .eq("direction", "entrant")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const m = data as { contenu: string | null; type: string | null; metadonnees: Record<string, unknown> | null } | null;
  if (!m || !intentionCommande(m.contenu)) return false;
  const choixBrut = m.metadonnees?.interactif_choix;
  const choix = typeof choixBrut === "string" ? (choixBrut.match(/\(([^()]+)\)\s*$/)?.[1] ?? null) : null;
  if (messageLieReclamation({ texte: m.contenu, choix, image: m.type === "image" })) return false;
  return !!(await reclamationTransferee(supabase, automatisation.gestionnaire_id, conversation.id, maintenant));
}

export async function repondreAuClient(demande: DemandeReponse): Promise<ResultatReponse> {
  const { supabase, conversation, automatisation } = demande;
  const maintenant = demande.maintenant ?? new Date();

  // 0. Conversation ouverte grâce à la recommandation d'un autre assistant du
  // compte (migration 069) : comptée et ajoutée à la mémoire, même pendant
  // une pause. Sans incidence sur la réponse.
  if (!demande.commentairePublic && conversation.channel_account_id) {
    await (demande.detecterOuverture ?? detecterOuvertureRecommandation)(supabase, {
      gestionnaireId: automatisation.gestionnaire_id,
      compteId: conversation.channel_account_id,
      conversationId: conversation.id,
      contactId: conversation.contact_id,
      texte: demande.dernierTexte ?? null,
      maintenant,
    }).catch((erreur) => console.error("[assistant] Repérage d'une recommandation impossible", { erreur: (erreur as Error)?.name }));
  }

  // 1. Passage de main : pendant la pause, le message est enregistré (et
  // compté comme non lu) mais l'IA ne répond pas.
  if (!conversation.ia_active) {
    // Réclamation transférée à l'équipe (test réel du 23/12 à 22:51) : une
    // nouvelle intention de commande est toujours prise en charge par
    // l'assistant ; seuls les messages liés à la réclamation restent pour
    // l'équipe (voir plus bas).
    const repriseCommande = !repriseEchue(conversation, maintenant) && conversation.ia_pause_raison === "transfert_outil" && !demande.commentairePublic
      ? await repriseApresReclamation(demande, maintenant).catch(() => false)
      : false;
    if (repriseCommande) {
      console.info("[assistant] Reprise pour une nouvelle commande malgré la réclamation transférée", { conversation: conversation.id });
      await reprendreIa(supabase, conversation.id);
    } else if (!repriseEchue(conversation, maintenant)) {
      console.info("[assistant] IA en pause : aucune réponse", {
        conversation: conversation.id,
        raison: conversation.ia_pause_raison,
      });
      // Sécurité (migration 059) : une allergie signalée pendant la pause
      // alerte quand même la cuisine pour la commande en cours (sans réponse
      // au client : l'équipe a la main).
      if (!demande.commentairePublic) {
        const { data: dernier } = await supabase
          .from("messages")
          .select("contenu")
          .eq("conversation_id", conversation.id)
          .eq("direction", "entrant")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const texteDernier = (dernier as { contenu: string | null } | null)?.contenu;
        const contraintes = contraintesPourCommandesEnCours(contraintesDepuisMessage(texteDernier), texteDernier);
        if (contraintes.length) {
          await (demande.signalerAllergie ?? signalerAllergieCommandes)(supabase, { gestionnaireId: automatisation.gestionnaire_id, contactId: conversation.contact_id, contraintes, maintenant }).catch((erreur) =>
            console.error("[assistant] Alerte allergie impossible", { conversation: conversation.id, erreur: (erreur as Error)?.name })
          );
        }
      }
      return "pause";
    } else {
      await reprendreIa(supabase, conversation.id);
    }
  }

  // 2. Assistant inactif.
  if (automatisation.statut !== "actif") {
    console.info("[assistant] Assistant inactif : aucune réponse", { automatisation: automatisation.id });
    return "inactif";
  }

  // 3. Horaires d'ouverture de l'entreprise (dans son fuseau). Lectures
  // indépendantes lancées ensemble (un seul aller-retour au lieu de cinq).
  // Fuseau : celui de l'établissement Restaurant qui prend les commandes sur
  // ce numéro (migration 066), sinon celui du compte.
  const [[fuseau, etablissementId], { horaires, fermetures }, historique, googleCalendarConnecte, contactLu] = await Promise.all([
    Promise.all([lireFuseau(supabase, automatisation.gestionnaire_id), etablissementConversation(supabase, automatisation.gestionnaire_id, conversation)]).then(
      ([f, e]) => [e?.fuseau ?? f, e?.id ?? null] as const
    ),
    lireHorairesEntreprise(supabase, automatisation.gestionnaire_id),
    historiqueConversation(supabase, conversation.id, NB_MESSAGES_CONTEXTE),
    demande.googleCalendarConnecte(supabase, automatisation.gestionnaire_id),
    demande.commentairePublic
      ? Promise.resolve(null)
      : Promise.resolve(supabase.from("contacts").select("nom, telephone, memoire").eq("id", conversation.contact_id).maybeSingle()).then((r) => (r.data as { nom: string | null; telephone: string | null; memoire?: unknown } | null) ?? null, () => null),
  ]);
  // Restaurant de démonstration (migration 081) : seuls les messages reçus des
  // visiteurs comptent ; au-delà de la limite du jour (par numéro ou plafond
  // global), le message de limite part une fois, puis plus de réponse. Les
  // messages de suivi d'une commande en cours ne passent pas par ici et
  // continuent. Les numéros de l'équipe ne sont jamais limités.
  let demo = false;
  let demoCommandesBloquees = false;
  if (!demande.commentairePublic && conversation.canal === "whatsapp") {
    demo = await (demande.numeroDemo ?? numeroEnDemonstration)(supabase, automatisation.gestionnaire_id, conversation).catch(() => false);
    if (demo) {
      const tel = contactLu?.telephone ?? null;
      const equipe = tel ? (await numerosEquipe(supabase, automatisation.gestionnaire_id).catch(() => new Set<string>())).has(tel) : false;
      if (!equipe) {
        const limite = await (demande.compterDemo ?? compterMessageDemo)(supabase, tel ?? `contact:${conversation.contact_id}`, { maintenant: () => maintenant });
        if (limite.limite) {
          if (!limite.annoncer) return "ignore";
          await demande.envoyer(MESSAGE_LIMITE_DEMO, "ia", { demo_limite: true });
          return "reponse";
        }
        demoCommandesBloquees = limite.commandesBloquees;
      }
    }
  }
  // « Oublie mes informations » (mémoire client, migration 057) : adresse,
  // préférences et commande habituelle effacées, confirmé sans OpenAI, même
  // hors horaires. Les commandes restent pour l'entreprise.
  const dernierEntrant = [...historique].reverse().find((m) => m.direction === "entrant");
  if (!demande.commentairePublic && intentionOubli(dernierEntrant?.contenu)) {
    await (demande.oublierContact ?? oublierInformationsContact)(supabase, automatisation.gestionnaire_id, conversation.contact_id, maintenant);
    console.info("[assistant] Mémoire du contact effacée à sa demande", { conversation: conversation.id });
    await demande.envoyer(texteOubliConfirme(null, /^\s*(please|forget|delete|erase)\b/i.test(dernierEntrant?.contenu ?? "") ? "en" : "fr"), "ia", { memoire_oubliee: true });
    return "reponse";
  }
  let memoireContact = lireMemoire(contactLu?.memoire);
  // Allergie ou contrainte alimentaire écrite par le client (« je suis
  // allergique aux arachides », « sans gluten ») : gardée dans sa mémoire et
  // rappelée aux réponses suivantes (tous modules).
  const contraintes = demande.commentairePublic ? [] : contraintesDepuisMessage(dernierEntrant?.contenu);
  if (contraintes.length) {
    memoireContact = await ajouterPreferencesContact(
      supabase,
      automatisation.gestionnaire_id,
      conversation.contact_id,
      contraintes.map((c) => ({ texte: c.texte, type: c.type === "allergie" ? ("allergie" as const) : ("preference" as const) })),
      maintenant
    ).catch(() => memoireContact);
    // Sécurité (migration 059) : une commande du client est en cours →
    // remarque ajoutée, cuisine et équipe alertées, réponse du serveur
    // (même hors horaires, sans OpenAI).
    // « Une pizza sans gluten » dans une NOUVELLE commande ne concerne pas
    // la commande précédente : seules les allergies alertent toujours.
    const pourCommandes = contraintesPourCommandesEnCours(contraintes, dernierEntrant?.contenu);
    const alertees = !pourCommandes.length ? [] : await (demande.signalerAllergie ?? signalerAllergieCommandes)(supabase, { gestionnaireId: automatisation.gestionnaire_id, contactId: conversation.contact_id, contraintes: pourCommandes, maintenant }).catch((erreur) => {
      console.error("[assistant] Alerte allergie impossible", { conversation: conversation.id, erreur: (erreur as Error)?.name });
      return [];
    });
    if (alertees.length) {
      const { data: etab } = await supabase.from("restaurant_etablissements").select("experience").eq("id", alertees[0].etablissementId).maybeSingle();
      const tutoiement = lireExperience((etab as { experience?: unknown } | null)?.experience).ton !== "vouvoiement";
      const en = /\b(allergic|i'm|i am|no )\b/i.test(dernierEntrant?.contenu ?? "") && !/\b(je|suis|sans)\b/i.test(dernierEntrant?.contenu ?? "");
      const plats = [...new Set(alertees.flatMap((a) => a.plats))];
      await demande.envoyer(
        texteAllergieClient(alertees.map((a) => a.numero), pourCommandes, plats, tutoiement, en ? "en" : "fr"),
        "ia",
        { restaurant: { allergie_signalee: alertees.map((a) => a.id) } }
      );
      if (!plats.length) return "reponse";
      // Plat concerné : « je reviens vers toi pour adapter ta commande » est
      // tenu par l'équipe (transfert : pause, notification, relance).
      await mettreIaEnPause(supabase, conversation, "transfert_outil", automatisation.delai_reprise_ia_minutes ?? 120, maintenant);
      const transfert = { raison: "sujet_sensible" as const, resume: `Allergie sur la commande ${alertees.map((a) => a.numero).join(", ")} : ${plats.join(", ")} à adapter.`.slice(0, 300) };
      await (async () => {
        await notifierTransfert(supabase, conversation, demande.contactNom, transfert);
        await (demande.notifierEquipe ?? notifierEquipeWhatsApp)(supabase, { automatisation, conversation, extrait: transfert.resume });
      })().catch((erreur) => console.error("[assistant] Notification d'allergie impossible", { conversation: conversation.id, erreur: (erreur as Error)?.name }));
      return "transfert";
    }
  }

  // Réclamation après une commande (migrations 059-060) : réponse au message
  // de bonne réception ou plainte juste après une commande. Déroulé écrit par
  // le serveur selon le mode de l'établissement (équipe, mixte, assistant) ;
  // l'IA ne peut ni inventer un geste ni promettre un remboursement.
  if (!demande.commentairePublic && dernierEntrant && (dernierEntrant.contenu || dernierEntrant.type === "image")) {
    const choixBrut = (dernierEntrant.metadonnees as Record<string, unknown> | null)?.interactif_choix;
    const choix = typeof choixBrut === "string" ? (choixBrut.match(/\(([^()]+)\)\s*$/)?.[1] ?? null) : null;
    const reclamation = await (demande.traiterReclamation ?? traiterReclamation)(supabase, {
      gestionnaireId: automatisation.gestionnaire_id,
      conversationId: conversation.id,
      contactId: conversation.contact_id,
      message: { texte: dernierEntrant.contenu, choix, image: dernierEntrant.type === "image", le: dernierEntrant.created_at ?? maintenant.toISOString(), media: dernierEntrant.media_url ?? null },
      maintenant,
    }).catch((erreur) => {
      console.error("[assistant] Réclamation non traitée", { conversation: conversation.id, erreur: (erreur as Error)?.name });
      return null;
    });
    if (reclamation) {
      const metadonnees = { restaurant: { reclamation: reclamation.commandeId, issue: reclamation.issue } };
      const envoi = reclamation.interactif && demande.envoyerInteractif
        ? demande.envoyerInteractif(reclamation.texte, reclamation.interactif as Interactif, { ...metadonnees, interactif: { type: reclamation.interactif.type } })
        : demande.envoyer(reclamation.interactif ? texteAvecChoix(reclamation.texte, reclamation.interactif as Interactif) : reclamation.texte, "ia", metadonnees);
      if (reclamation.issue !== "transfert") {
        await envoi;
        return "reponse";
      }
      await mettreIaEnPause(supabase, conversation, "transfert_outil", automatisation.delai_reprise_ia_minutes ?? 120, maintenant);
      const transfert = { raison: "sujet_sensible" as const, resume: `Réclamation sur la commande ${reclamation.numero} : ${reclamation.resume}`.slice(0, 300) };
      await Promise.all([
        (async () => {
          await notifierTransfert(supabase, conversation, demande.contactNom, transfert);
          await (demande.notifierEquipe ?? notifierEquipeWhatsApp)(supabase, { automatisation, conversation, extrait: transfert.resume });
        })().catch((erreur) => console.error("[assistant] Notification de réclamation impossible", { conversation: conversation.id, erreur: (erreur as Error)?.name })),
        envoi,
      ]);
      return "transfert";
    }
    // Message lié à une réclamation déjà transférée (« toujours rien ? »,
    // photo, « il manque toujours le coca ») pendant que l'assistant a repris
    // pour une commande : rendu à l'équipe, pas à l'IA.
    if (messageLieReclamation({ texte: dernierEntrant.contenu, choix, image: dernierEntrant.type === "image" })) {
      const enAttente = await reclamationTransferee(supabase, automatisation.gestionnaire_id, conversation.id, maintenant).catch(() => null);
      if (enAttente) {
        await mettreIaEnPause(supabase, conversation, "transfert_outil", automatisation.delai_reprise_ia_minutes ?? 120, maintenant);
        await Promise.all([
          demande.envoyer(texteReclamationEnAttente(enAttente.numero, enAttente.tutoiement), "ia", { restaurant: { reclamation_en_attente: enAttente.id } }),
          supabase.from("notifications").insert({
            gestionnaire_id: automatisation.gestionnaire_id,
            type: "reclamation_commande",
            titre: `Nouveau message sur la réclamation ${enAttente.numero}`,
            message: `Le client a écrit à nouveau au sujet de sa réclamation sur la commande ${enAttente.numero}. L'assistant est en pause sur cette conversation.`,
            lien: `/dashboard/messages?c=${conversation.id}`,
          }).then(() => undefined, () => undefined),
        ]);
        return "transfert";
      }
    }
  }
  // Démonstration : ouvert à toute heure.
  const ouverture = demo ? { ouvert: true, fermeture: null, prochaine: null } : etatOuverture(horaires, fermetures, maintenant, fuseau);
  const prochaine = ouverture.ouvert ? null : libelleProchaineOuverture(ouverture.prochaine, maintenant, fuseau);
  if (!ouverture.ouvert && horaires?.mode_hors_horaires !== "assistant") {
    if (demande.commentairePublic) return "hors_horaires";
    const dejaPrevenu = historique.some(
      (m) =>
        m.auteur === "systeme" &&
        (m.metadonnees as Record<string, unknown> | null)?.hors_horaires === true &&
        maintenant.getTime() - Date.parse(m.created_at ?? "") < DELAI_MESSAGE_HORS_HORAIRES_MS
    );
    if (dejaPrevenu) return "hors_horaires";
    const message = horaires?.message_hors_horaires?.trim() || MESSAGE_HORS_HORAIRES_DEFAUT;
    await demande.envoyer(message.replaceAll("{reouverture}", prochaine ?? "dès que possible"), "systeme", { hors_horaires: true });
    return "hors_horaires";
  }

  // 4. Réponse de l'IA.
  // Prise de rendez-vous activée mais agenda absent ou en erreur : l'outil
  // n'est pas proposé au modèle et l'entreprise est prévenue (24 h au plus).
  if (automatisation.outil_prise_rdv_actif && !googleCalendarConnecte && !demande.commentairePublic) {
    await (demande.signalerAgenda ?? signalerGoogleAgendaDeconnecte)(supabase, automatisation.gestionnaire_id, maintenant);
  }
  const outilsModule = {
    connaissances: automatisation.outil_connaissances_actif === true,
    photos: automatisation.outil_photos_actif === true && !!demande.envoyerMedia,
    localisation: automatisation.outil_localisation_actif === true,
    demandes: automatisation.outil_demandes_actif === true,
  };
  // Contextes du module général et du module Restaurant : chargés ensemble.
  const chargementModule = async (): Promise<ContexteModule | undefined> => {
    if (demande.commentairePublic || !(Object.values(outilsModule).some(Boolean) || !ouverture.ouvert)) return undefined;
    try {
      return await (demande.chargerModule ?? chargerContexteModule)(supabase, {
        gestionnaireId: automatisation.gestionnaire_id,
        automatisationId: automatisation.id,
        conversationId: conversation.id,
        canal: conversation.canal,
        contactNom: demande.contactNom,
        outils: outilsModule,
        imagesPossibles: demande.capacites.mediasSortants.some((m) => m.type === "image"),
        fuseau,
        maintenant,
      });
    } catch (erreur) {
      console.error("[assistant] Contexte du module illisible : réponse sans ces outils", { erreur: (erreur as Error)?.name });
      return undefined;
    }
  };
  // Module Restaurant : prise de commande si le module est actif et qu'un
  // établissement prend les commandes par l'assistant.
  const chargementRestaurant = async (): Promise<ContexteRestaurant | undefined> => {
    if (demande.commentairePublic) return undefined;
    try {
      return (
        (await (demande.chargerRestaurant ?? chargerContexteRestaurant)(supabase, {
          gestionnaireId: automatisation.gestionnaire_id,
          conversation,
          contact: { nom: contactLu?.nom ?? demande.contactNom, telephone: contactLu?.telephone ?? null, memoire: memoireContact },
          historique: historique.map((m) => ({ direction: m.direction, contenu: m.contenu, metadonnees: m.metadonnees as Record<string, unknown> | null, created_at: m.created_at })),
          maintenant,
        }, demoCommandesBloquees ? { commandesSuspendues: async () => true } : {})) ?? undefined
      );
    } catch (erreur) {
      console.error("[assistant] Contexte Restaurant illisible : réponse sans prise de commande", { erreur: (erreur as Error)?.name });
      return undefined;
    }
  };
  // Module Commerce (C2) : boutique qui vend sur ce numéro.
  const chargementCommerce = async () => {
    if (demande.commentairePublic) return undefined;
    try {
      return (
        (await (demande.chargerCommerce ?? chargerCommerce)(supabase, {
          gestionnaireId: automatisation.gestionnaire_id,
          conversation,
          contact: { nom: contactLu?.nom ?? demande.contactNom, telephone: contactLu?.telephone ?? null, memoire: memoireContact },
          historique: historique.map((m) => ({ direction: m.direction, contenu: m.contenu, metadonnees: m.metadonnees as Record<string, unknown> | null, created_at: m.created_at })),
          maintenant,
        }, demande.commandesSuspendues ? { commandesSuspendues: demande.commandesSuspendues } : {})) ?? undefined
      );
    } catch (erreur) {
      console.error("[assistant] Boutique illisible : réponse sans prise de commande", { erreur: (erreur as Error)?.message?.slice(0, 80) });
      return undefined;
    }
  };
  // Collaboration entre assistants (migration 069) : jamais sur un commentaire.
  const chargementCollaboration = async (): Promise<ContexteCollaboration | null> => {
    if (demande.commentairePublic) return null;
    return (demande.chargerCollaboration ?? chargerCollaboration)(supabase, automatisation.gestionnaire_id, automatisation.id).catch((erreur) => {
      console.error("[assistant] Collaboration illisible : réponse sans recommandation", { erreur: (erreur as Error)?.name });
      return null;
    });
  };
  const [contexteModule, contexteRestaurant, contexteCollaboration, commerce] = await Promise.all([chargementModule(), chargementRestaurant(), chargementCollaboration(), chargementCommerce()]);
  // Prise de commande suspendue (facture impayée depuis 30 jours, migration
  // 079) : le client qui veut commander reçoit un message clair, sans IA.
  if (!contexteRestaurant && !commerce && !demande.commentairePublic && conversation.canal === "whatsapp" && intentionCommande(dernierEntrant?.contenu) && (demoCommandesBloquees || (await (demande.commandesSuspendues ?? commandesSuspendues)(supabase, automatisation.gestionnaire_id).catch(() => false)))) {
    await demande.envoyer(demoCommandesBloquees ? MESSAGE_LIMITE_DEMO : MESSAGE_COMMANDES_SUSPENDUES, "ia", demoCommandesBloquees ? { demo_limite: true } : { commandes_suspendues: true });
    return "reponse";
  }
  // « En train d'écrire » : envoyé dès la réception par le connecteur
  // WhatsApp ; ici seulement pour un canal qui le fournit autrement.
  if (contexteRestaurant && demande.indiquerSaisie) void demande.indiquerSaisie().catch(() => undefined);
  const generer = demande.genererReponse ?? genererReponseAssistant;
  const reponse: ReponseAssistant = await generer(
    parametresDepuisAutomatisation(automatisation),
    demande.contactNom,
    historique.map((m) => ({ direction: m.direction, contenu: m.contenu, metadonnees: m.metadonnees as Record<string, unknown> | null })),
    {
      gestionnaireId: automatisation.gestionnaire_id,
      contactId: conversation.contact_id,
      googleCalendarConnecte,
      capacites: demande.capacites,
      commentairePublic: demande.commentairePublic,
      fuseau,
      etablissementId,
      maintenant,
      echecsOutils: echecsOutilsDepuisHistorique(historique),
      module: contexteModule,
      supabase,
      restaurant: contexteRestaurant,
      ...(commerce ? { metier: commerce } : {}),
      memoireContact,
      collaboration: contexteCollaboration,
      conversationId: conversation.id,
    }
  );
  // Lien vers l'autre assistant : toujours écrit par le serveur.
  if (contexteCollaboration?.envoyees.length && !reponse.transfert) reponse.texte = ajouterLiens(reponse.texte, contexteCollaboration.envoyees);
  const resto = reponse.restaurant;
  // Lien de paiement en ligne (R1-c) : paragraphe fixe écrit par le serveur,
  // ajouté à la réponse de l'assistant (jamais un lien écrit par l'IA).
  // R1-d : sur WhatsApp, bouton « Payer 21,70 € » vers la page de paiement
  // AkilAI à la place de l'adresse dans le texte.
  let ctaPaiement: Interactif | null = null;
  if (resto?.lienPaiement && (resto.paiementLien || resto.paiementId) && demande.envoyerInteractif && !resto.interactif) {
    const tu = contexteRestaurant?.tutoiement;
    // Page de paiement AkilAI (checkout.akilai.fr/<code>, migration 075) ;
    // ancienne adresse de redirection pour un paiement sans code.
    const lien = resto.paiementLien ?? { chemin: resto.paiementId as string, url: `${urlApplication()}/api/restaurant/payer/${resto.paiementId}` };
    ctaPaiement = { type: "cta", bouton: libelleBoutonPayer(resto.commande?.total), chemin: lien.chemin, url: lien.url };
    if (!commerce) reponse.texte = `${reponse.texte.trim()}\n\n${tu ? "Écris-moi pour modifier ta commande." : "Écrivez-moi pour modifier votre commande."}`;
  } else if (resto?.lienPaiement) reponse.texte = `${reponse.texte.trim()}\n\n${resto.lienPaiement}`;
  const metadonnees =
    reponse.outils?.length || resto?.commande
      ? { ...(reponse.outils?.length ? { outils: reponse.outils } : {}), ...(resto?.commande ? { restaurant: { commande: resto.commande.numero, ...(resto.lienPaiement ? { lien_paiement: true } : {}) } } : {}) }
      : undefined;

  if (demande.commentairePublic && !reponse.transfert && reponse.texte.trim() === REPONSE_IGNORER) {
    console.info("[assistant] Commentaire laissé à l'équipe", { conversation: conversation.id });
    return "ignore";
  }

  if (!reponse.transfert) {
    const interactif = resto?.interactif ?? ctaPaiement;
    if (resto?.photo && demande.envoyerMedia) {
      try {
        const media = await (demande.preparerPhotoBoutique ?? preparerPhotoBoutique)(supabase, conversation.gestionnaire_id, conversation.id, resto.photo.chemin);
        await demande.envoyerMedia(media, resto.photo.legende);
      } catch (erreur) {
        console.error("[assistant] Photo du produit non envoyée", { conversation: conversation.id, erreur: (erreur as Error)?.message?.slice(0, 80) });
      }
    }
    if (resto?.localisation && demande.envoyerPosition) {
      try {
        await demande.envoyerPosition(resto.localisation);
      } catch (erreur) {
        console.error("[assistant] Carte de localisation non envoyée", { conversation: conversation.id, erreur: (erreur as Error)?.name });
        reponse.texte = `${resto.localisation.adresse}\n\n${reponse.texte}`;
      }
    }
    // Messages qui précèdent le message principal (adresse habituelle,
    // dernières commandes, récapitulatif avant la vente additionnelle…).
    for (const m of resto?.avant ?? []) {
      if (!m.texte.trim()) continue;
      if (m.interactif && demande.envoyerInteractif) {
        try {
          await demande.envoyerInteractif(m.texte, m.interactif, { interactif: { type: m.interactif.type } });
          continue;
        } catch (erreur) {
          console.error("[assistant] Message interactif non envoyé : repli en texte", { conversation: conversation.id, erreur: (erreur as Error)?.name });
        }
      }
      await demande.envoyer(m.interactif ? texteAvecChoix(m.texte, m.interactif) : m.texte, "ia");
    }
    if (interactif && demande.envoyerInteractif) {
      try {
        await demande.envoyerInteractif(reponse.texte, interactif, { ...(metadonnees ?? {}), interactif: { type: interactif.type } });
      } catch (erreur) {
        // Liste ou boutons refusés (Content API) : le texte part seul, avec
        // les choix écrits.
        console.error("[assistant] Message interactif non envoyé : repli en texte", { conversation: conversation.id, erreur: (erreur as Error)?.name });
        await demande.envoyer(texteAvecChoix(reponse.texte, interactif), "ia", metadonnees);
      }
    } else {
      await demande.envoyer(interactif ? texteAvecChoix(reponse.texte, interactif) : reponse.texte, "ia", metadonnees);
    }
    await envoyerPieces(demande, reponse);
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
  const dernierClient = [...historique].reverse().find((m) => m.direction === "entrant")?.contenu ?? null;
  console.info("[assistant] Conversation transférée à un humain", {
    conversation: conversation.id,
    raison: reponse.transfert.raison,
  });
  // Notifications de l'équipe et phrase au client : en parallèle (l'ordre ne
  // compte pas) ; l'équipe est prévenue même si l'envoi au client échoue.
  const transfert = reponse.transfert;
  const notifications = (async () => {
    await notifierTransfert(supabase, conversation, demande.contactNom, transfert);
    await (demande.notifierEquipe ?? notifierEquipeWhatsApp)(supabase, {
      automatisation,
      conversation,
      extrait: transfert.resume || dernierClient,
    });
  })();
  // Entreprise fermée : le contact sait quand l'équipe reprendra.
  const envoiClient = demande.commentairePublic
    ? Promise.resolve()
    : demande.envoyer(ouverture.ouvert ? reponse.texte : commerce ? `Je suis fermé en ce moment, je te réponds ${prochaine ? `à la réouverture, ${prochaine}` : "dès la réouverture"}.` : `${reponse.texte} ${phraseTransfertFerme(prochaine)}`, "ia", metadonnees);
  const [n, e] = await Promise.allSettled([notifications, envoiClient]);
  if (n.status === "rejected") throw n.reason;
  if (e.status === "rejected") throw e.reason;
  return "transfert";
}

// Photos (3 au plus) puis localisation, après le texte. Un échec n'empêche
// pas les suivantes et n'annule pas la réponse déjà partie.
async function envoyerPieces(demande: DemandeReponse, reponse: ReponseAssistant) {
  const pieces = reponse.pieces;
  if (!pieces) return;
  const { supabase, conversation } = demande;
  if (demande.envoyerMedia) {
    // Photos préparées en parallèle (copie + URL signée), envoyées dans l'ordre.
    const photos = pieces.photos.slice(0, 3);
    const preparees = photos.map((photo) =>
      (demande.preparerPhoto ?? preparerPhotoPourEnvoi)(supabase, conversation.gestionnaire_id, conversation.id, photo).then(
        (media) => ({ media, erreur: null as unknown }),
        (erreur: unknown) => ({ media: null, erreur })
      )
    );
    for (const [i, photo] of photos.entries()) {
      try {
        const { media, erreur: erreurPreparation } = await preparees[i];
        if (!media) throw erreurPreparation;
        await demande.envoyerMedia(media, photo.titre, { connaissance: { photo_id: photo.id, titre: photo.titre } });
      } catch (erreur) {
        console.error("[assistant] Photo non envoyée", { conversation: conversation.id, photo: photo.id, erreur: (erreur as Error)?.message?.slice(0, 80) });
      }
    }
  }
  const adresse = pieces.localisation;
  if (adresse) {
    try {
      await demande.envoyer(`${adresse.nom} : ${adresse.adresse}\n${adresse.lien_maps}`, "ia", { localisation: { adresse_id: adresse.id } });
      if (demande.envoyerLocalisation && adresse.latitude != null && adresse.longitude != null) await demande.envoyerLocalisation(adresse);
    } catch (erreur) {
      console.error("[assistant] Localisation non envoyée", { conversation: conversation.id, erreur: (erreur as Error)?.message?.slice(0, 80) });
    }
  }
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
