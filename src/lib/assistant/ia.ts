import { RELANCE_AJOUT, refuseAjout } from "@/lib/commandes/reprise-commande";
import { prenomPlausible, textePromptMemoire, type MemoireContact } from "@/lib/contacts/memoire-commun";
import { consignesCollaboration, NOM_OUTIL_RECOMMANDER, OUTIL_RECOMMANDER } from "./collaboration-commun";
import { executerRecommandation, type ContexteCollaboration } from "./collaboration";
import { annulerCommandeNonPayee } from "@/lib/restaurant/paiements/suivi-paiements";
import { chronoActuel, mesurer, noterJetonsOpenAI } from "@/lib/mesures/chrono";
import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { OUTILS_RENDEZ_VOUS, executerOutilRendezVous } from "./outils-rendezvous";
import type { CapacitesCanal } from "@/lib/canaux/types";
import { FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { contexteDateActuelle } from "./date-du-jour";
import { contientCrochets, questionsPourAssistant, type QuestionFrequente } from "@/lib/metiers/metiers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { messageConfirmation } from "@/lib/demandes/demandes-commun";
import {
  consignesModule,
  definitionsOutilsModule,
  executerOutilModule,
  NOMS_OUTILS_MODULE,
  piecesVides,
  type ContexteModule,
  type PiecesReponse,
} from "./outils-module";
import {
  annonceCommande,
  annoncesSansAction,
  boutonsApresAjout,
  consignesRestaurant,
  faireRecapitulatif,
  etapeAttendueValide,
  memoriserEtape,
  poserEtape,
  prochaineEtape,
  repriseEtape,
  reponseLibreServeur,
  type ReponseMode,
  ressembleRecapitulatif,
  texteIntroListe,
  texteMenu,
  messagePauseRestaurant,
  commandePendantPause,
  demandeMenuSeule,
  intentionCommande,
  intentionAnnulation,
  proposerAjout,
  reponseReprise,
  reponseArticlesEcrits,
  messageAbandon,
  remerciement,
  texteEtatCommande,
  messageCommandeEnvoyee,
  recopieMenu,
  retirerFormuleHoraire,
  contenuAvecChoix,
  definitionsOutilsRestaurant,
  executerOutilRestaurant,
  type ContexteExecutionRestaurant,
  reponseChoixServeur,
  reponseDirecteApresOutils,
  NOMS_OUTILS_RESTAURANT,
  piecesRestaurantVides,
  debutCommande,
  demandePareil,
  pareilQueLaDerniereFois,
  demandeMenuExplicite,
  suiteApresMenu,
  phraseEtablissementAuto,
  suiteBascule,
  questionPositionEtablissement,
  questionPositionPosee,
  type ContexteRestaurant,
  type PiecesRestaurant,
} from "./outils-restaurant";
import type { ExtensionMetier } from "./metier";

// ============================================================================
// Assistant IA, indépendant du canal : il reçoit l'historique d'une
// conversation (format commun) et les capacités du canal, et renvoie le
// texte à envoyer — ou une demande de transfert à un humain. Seule la mise
// en forme de la réponse dépend du canal (longueur, markdown).
// ============================================================================

const MODEL = "gpt-4o";
// Modèle rapide pour les étapes simples (prise de commande courte, salutation).
export const MODELE_RAPIDE = "gpt-4o-mini";

// Message complexe : GPT-4o (réclamation, allergie, question longue…).
const MOTS_COMPLEXES =
  /allerg|intol[ée]ran|gluten|halal|casher|vegan|v[ée]g[ée]tarien|r[ée]clamation|plainte|rembours|probl[èe]me|erreur|retard|pas re[çc]u|jamais re[çc]u|annul|humain|une personne|responsable|g[ée]rant|devis|rendez-vous|rdv|r[ée]server|r[ée]servation|facture|livr[ée]e? froid|mauvais|d[ée][çc]u/i;
const SALUTATION_SIMPLE = /^(bonjour|bonsoir|salut|hello|hi|coucou|merci( beaucoup)?|ok(ay)?|d'accord|super|parfait|top|oui|non)[\s!.,]*$/i;

// Choix du modèle pour un tour : GPT-4o-mini pour les messages courts du
// module Restaurant et les salutations, GPT-4o pour le reste et pour la
// relance d'un garde-fou.
export function choisirModele(dernierMessage: string | null | undefined, opts: { restaurant: boolean; relance: boolean }): string {
  if (opts.relance) return MODEL;
  const t = (dernierMessage ?? "").trim();
  if (!t) return MODEL;
  if (SALUTATION_SIMPLE.test(t)) return MODELE_RAPIDE;
  if (!opts.restaurant) return MODEL;
  if (t.length > 160 || MOTS_COMPLEXES.test(t) || (t.match(/\?/g) ?? []).length > 1) return MODEL;
  return MODELE_RAPIDE;
}
const MAX_TOURS_OUTILS = 5; // garde-fou contre une boucle d'appels d'outils

// Le client n'est instancié qu'au premier appel réel (jamais au chargement
// du module) : Next.js exécute le module au moment du build ("Collecting
// page data"), où OPENAI_API_KEY n'est pas garantie disponible. Un
// `new OpenAI()` au niveau du module ferait échouer le build avec
// "Missing credentials" même quand la clé est bien configurée à l'exécution.
let openai: OpenAI | null = null;

function getOpenAIClient() {
  if (!openai) openai = new OpenAI();
  return openai;
}

export type ParametresAssistant = {
  assistant_nom: string;
  assistant_prompt: string;
  assistant_ton: "professionnel" | "amical" | "decontracte";
  outil_faq_actif: boolean;
  outil_prise_rdv_actif: boolean;
  outil_transfert_humain_actif: boolean;
  outil_infos_pratiques_actif: boolean;
  // Sujets pour lesquels l'assistant passe la main (modifiables par assistant).
  sujets_sensibles: string[];
  // Questions fréquentes et leurs réponses (migration 039) ; seules les
  // réponses complètes (sans crochets à compléter) sont données à l'IA.
  questions_frequentes?: QuestionFrequente[];
  // Outils du module général (migration 043).
  outil_connaissances_actif?: boolean;
  outil_photos_actif?: boolean;
  outil_localisation_actif?: boolean;
  outil_demandes_actif?: boolean;
};

export type MessageHistorique = {
  direction: "entrant" | "sortant";
  contenu: string | null;
  // Choix fait par un bouton ou une liste WhatsApp (metadonnees.interactif_choix).
  metadonnees?: Record<string, unknown> | null;
};

// Phrase fixe envoyée au client quand l'assistant passe la main.
export const MESSAGE_TRANSFERT =
  "Je transmets votre demande à l'équipe, quelqu'un vous répond rapidement.";

// Module Restaurant : le restaurant parle au client à la première personne,
// sans jamais parler de son équipe (test du 29/12).
export const MESSAGE_TRANSFERT_RESTAURANT = { tu: "Je regarde ta demande et je te réponds ici très vite.", vous: "Je regarde votre demande et je vous réponds ici très vite." };

export type RaisonTransfert = "demande_client" | "hors_competence" | "sujet_sensible";

// Trace d'un appel d'outil de rendez-vous (journalisée et gardée dans
// messages.metadonnees.outils de la réponse) : aucune donnée personnelle.
export type TraceOutil = {
  outil: string;
  succes: boolean;
  evenement_id?: string;
  date?: string;
  heure?: string;
  erreur?: string;
  // Créneau occupé : réponse normale de l'outil, pas un échec.
  indisponible?: boolean;
};

export type ReponseAssistant = {
  texte: string;
  transfert?: { raison: RaisonTransfert; resume: string | null };
  outils?: TraceOutil[];
  // Photos et localisation à envoyer après le texte, demande enregistrée,
  // passages de la base de connaissances utilisés.
  pieces?: PiecesReponse;
  // Module Restaurant : message interactif (liste, boutons) à joindre au
  // texte, récapitulatif, commande enregistrée.
  restaurant?: PiecesRestaurant;
};

// Phrase envoyée quand une commande allait être annoncée sans avoir été
// enregistrée par valider_commande.
export const MESSAGE_COMMANDE_NON_ENREGISTREE =
  "Votre commande n'est pas encore enregistrée : je vous envoie le récapitulatif à confirmer avant de la lancer en cuisine.";
export const MESSAGE_COMMANDE_NON_ENREGISTREE_COURT = "Votre commande n'est pas encore enregistrée.";

// Phrase envoyée quand un rendez-vous n'a pas pu être enregistré (ou que
// l'assistant allait l'annoncer sans succès de l'outil) : l'équipe confirme.
export const MESSAGE_RDV_EQUIPE =
  "Je n'ai pas pu enregistrer ce rendez-vous moi-même : je transmets votre demande à l'équipe, qui vous le confirmera rapidement.";

// Phrase envoyée quand un outil a échoué deux fois de suite dans la
// conversation : l'assistant arrête de réessayer et passe la main.
export const MESSAGE_ECHEC_OUTIL =
  "Je n'arrive pas à faire cette modification moi-même : je transmets votre demande à l'équipe, qui revient vers vous rapidement.";

// Nombre d'échecs consécutifs d'un même outil au-delà duquel on transfère.
export const MAX_ECHECS_OUTIL = 2;

// Outils qui changent l'agenda : seul leur succès autorise une annonce.
const OUTILS_ACTION_RDV = new Set(["prendre_rendez_vous", "annuler_ou_reporter_rendez_vous"]);

// La réponse annonce-t-elle un rendez-vous pris, déplacé ou annulé ?
// (« l'équipe va confirmer votre rendez-vous » n'en est pas une.)
export function annonceRendezVous(texte: string): boolean {
  const t = texte.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ");
  // « \b » ne reconnaît pas les lettres accentuées : fin de mot explicite.
  const fin = "(?![a-zà-ÿ])";
  // « créneau » est exclu : « ce créneau est pris » veut dire occupé.
  const rdv = "(?:rendez-vous|rendez vous|rdv|réservation|appointment|booking)";
  const etats =
    "confirmé|confirmée|enregistré|enregistrée|pris|prise|réservé|réservée|noté|notée|planifié|planifiée|programmé|programmée|fixé|fixée|calé|calée|bloqué|bloquée|annulé|annulée|reporté|reportée|déplacé|déplacée|modifié|modifiée|validé|validée|ajouté|ajoutée";
  const fait = `(?:${etats})${fin}`;
  const motifs = [
    // « votre rendez-vous est (bien) confirmé », « le rdv a été annulé »
    new RegExp(`${rdv}[^.!?\\n]{0,60}?\\b(?:est|a été|a bien été|sont|ont été|bien)\\s+(?:bien\\s+)?${fait}`),
    // « Rendez-vous confirmé », « RDV : annulé »
    new RegExp(`${rdv}\\s*(?::|-)?\\s*${fait}`),
    // « j'ai (bien) noté / enregistré / réservé votre rendez-vous » (pas « votre demande de rendez-vous »)
    new RegExp(`\\b(?:j'ai|nous avons|on a)\\s+(?:bien\\s+)?(?:${etats}|fait)${fin}(?:(?!demande)[^.!?\\n]){0,40}${rdv}`),
    // « c'est confirmé / noté / réservé », « c'est bon pour demain 10 h »
    new RegExp(`\\bc'est (?:bien )?(?:confirmé|noté|réservé|enregistré|calé|bon pour)${fin}`),
    /\b(?:appointment|booking)\b[^.!?\n]{0,40}\b(?:is|has been|was)\s+(?:confirmed|booked|scheduled|cancel(?:l)?ed|rescheduled|moved)\b/,
    /\b(?:i have|i've)\s+(?:booked|scheduled|confirmed|cancel(?:l)?ed|rescheduled)\b/,
  ];
  // « L'équipe va vous confirmer le rendez-vous » n'est pas une annonce.
  const renvoiEquipe = /(?:l'équipe|notre équipe|un membre de l'équipe|the team)[^.!?\n]{0,80}(?:confirm|recontact|reviendra|will)/.test(t);
  const affirmation = new RegExp(`\\b(?:est|a été) (?:bien )?(?:confirmé|confirmée|enregistré|enregistrée|pris|prise|réservé|réservée)${fin}`).test(t);
  if (renvoiEquipe && !affirmation) return false;
  return motifs.some((m) => m.test(t));
}

const NOM_OUTIL_TRANSFERT = "transferer_a_un_humain";

const OUTIL_TRANSFERT: ChatCompletionTool = {
  type: "function",
  function: {
    name: NOM_OUTIL_TRANSFERT,
    description:
      "Passe la conversation à un membre de l'équipe. À appeler quand le client demande à parler à une personne, quand tu ne connais pas la réponse, ou quand la demande touche un sujet sensible. Après cet appel, tu ne réponds plus : l'équipe prend le relais.",
    parameters: {
      type: "object",
      properties: {
        raison: {
          type: "string",
          enum: ["demande_client", "hors_competence", "sujet_sensible"],
          description: "Pourquoi la conversation est transférée.",
        },
        resume: {
          type: "string",
          description: "Résumé en une phrase de la demande du client, pour l'équipe.",
        },
      },
      required: ["raison", "resume"],
      additionalProperties: false,
    },
  },
};

export type ContexteAssistant = {
  gestionnaireId: string;
  contactId: string;
  // Dépendances des outils du module Restaurant (tests : géocodage simulé).
  depsRestaurant?: ContexteExecutionRestaurant["deps"];
  // Vérifié par l'appelant (voir le webhook) avant de générer la réponse :
  // les outils de rendez-vous ne sont exposés à OpenAI que si Google
  // Calendar est réellement connecté pour ce gestionnaire.
  googleCalendarConnecte: boolean;
  capacites: CapacitesCanal;
  // Réponse publique à un commentaire (Facebook, Instagram) : courte, sans
  // prix ni information personnelle, rien sur un commentaire insultant ou
  // indésirable.
  commentairePublic?: boolean;
  // Fuseau de l'entreprise (parametres_compte.fuseau_horaire) et instant de
  // la génération : la date du jour est donnée au modèle à chaque réponse.
  fuseau?: string;
  // Établissement relié au numéro de la conversation (migration 067) : les
  // rendez-vous pris suivent son fuseau et lui sont rattachés.
  etablissementId?: string | null;
  maintenant?: Date;
  // Échecs consécutifs de chaque outil dans les réponses précédentes de la
  // conversation (voir echecsOutilsDepuisHistorique).
  echecsOutils?: Record<string, number>;
  // Module général : contexte chargé par repondre.ts (photos, adresses,
  // formulaire, horaires) et client Supabase pour exécuter ses outils.
  module?: ContexteModule;
  supabase?: SupabaseClient;
  // Module Restaurant (R1-b) : présent seulement si le module est actif et
  // qu'un établissement prend les commandes par l'assistant.
  restaurant?: ContexteRestaurant;
  // Module Commerce (C2) : présent seulement sur le numéro d'une boutique.
  metier?: ExtensionMetier;
  annulerNonPayee?: (supabase: SupabaseClient, gestionnaireId: string, commandeId: string) => Promise<number | null>;
  // Mémoire client (migration 057) : préférences et allergies dites lors
  // d'échanges précédents, rappelées au modèle (tous modules).
  memoireContact?: MemoireContact;
  // Collaboration entre assistants (migration 069) : autres assistants du
  // compte à recommander (lien ajouté à la réponse par repondre.ts).
  collaboration?: ContexteCollaboration | null;
  conversationId?: string | null;
};

// Message de l'historique tel que lu en base, pour compter les échecs
// d'outils des tours précédents (messages.metadonnees.outils).
export type MessageAvecTraces = {
  auteur?: string | null;
  contenu?: string | null;
  metadonnees?: Record<string, unknown> | null;
};

// Met à jour les compteurs d'échecs consécutifs avec une trace : un succès
// remet le compteur de l'outil à zéro, un créneau occupé ne compte pas.
function compterTrace(compteurs: Record<string, number>, t: TraceOutil) {
  if (NOMS_OUTILS_MODULE.has(t.outil) || NOMS_OUTILS_RESTAURANT.has(t.outil) || t.outil === NOM_OUTIL_RECOMMANDER) return;
  if (t.succes) compteurs[t.outil] = 0;
  else if (!t.indisponible) compteurs[t.outil] = (compteurs[t.outil] ?? 0) + 1;
}

// Échecs consécutifs par outil dans la conversation, remis à zéro par une
// intervention de l'équipe (message humain ou système) ou un transfert.
export function echecsOutilsDepuisHistorique(messages: MessageAvecTraces[]): Record<string, number> {
  let compteurs: Record<string, number> = {};
  for (const m of messages) {
    if (m.auteur === "humain" || m.auteur === "systeme") {
      compteurs = {};
      continue;
    }
    if (m.auteur !== "ia") continue;
    const outils = m.metadonnees?.outils;
    if (Array.isArray(outils)) {
      for (const t of outils) {
        if (t && typeof t === "object" && typeof (t as TraceOutil).outil === "string") compterTrace(compteurs, t as TraceOutil);
      }
    }
    if ([MESSAGE_TRANSFERT, MESSAGE_RDV_EQUIPE, MESSAGE_ECHEC_OUTIL, MESSAGE_TRANSFERT_RESTAURANT.tu, MESSAGE_TRANSFERT_RESTAURANT.vous].some((t) => m.contenu?.startsWith(t))) compteurs = {};
  }
  return compteurs;
}

// Dépendances injectables (tests).
export type DependancesAssistant = {
  creerCompletion?: (requete: Parameters<OpenAI["chat"]["completions"]["create"]>[0]) => Promise<OpenAI.Chat.Completions.ChatCompletion>;
  executerOutil?: typeof executerOutilRendezVous;
  executerOutilModule?: typeof executerOutilModule;
  executerOutilRestaurant?: typeof executerOutilRestaurant;
  executerRecommandation?: typeof executerRecommandation;
};

// Réponse convenue quand l'assistant ne doit rien publier (commentaire
// insultant, indésirable, ou qui n'appelle pas de réponse).
export const REPONSE_IGNORER = "[IGNORER]";

const REGLES_COMMENTAIRE_PUBLIC = [
  "",
  "Tu réponds PUBLIQUEMENT à un commentaire sous une publication : tout le monde peut lire ta réponse.",
  "- Une ou deux phrases courtes au plus, chaleureuses, dans la langue du commentaire.",
  "- Ne donne JAMAIS de prix, de tarif, de montant, ni aucune information personnelle (numéro, adresse, commande, rendez-vous) en public : invite la personne à écrire en message privé.",
  "- N'utilise pas les outils de rendez-vous.",
  `- Si le commentaire est insultant, agressif, indésirable (spam, lien suspect, publicité), ou n'appelle pas de réponse, réponds exactement ${REPONSE_IGNORER} et rien d'autre : l'équipe s'en occupera.`,
].join("\n");

const TON_LABELS: Record<ParametresAssistant["assistant_ton"], string> = {
  professionnel: "professionnel et courtois",
  amical: "amical et chaleureux",
  decontracte: "décontracté, familier mais respectueux",
};

// Outils de rendez-vous sur une conversation du module Restaurant : pas
// pendant une commande en cours (panier, étape posée, paiement attendu,
// commande en préparation ou en livraison), sauf demande de réservation.
const MOTIF_RESERVATION = /r[ée]serv|rendez[\s-]?vous|\brdv\b|une table|book(ing)?\b/i;
export function rendezVousPendantCommande(ctx: ContexteRestaurant, message: string | null | undefined): boolean {
  const enCommande = ctx.panier.articles.length > 0 || !!ctx.panier.etape_attendue || !!ctx.commandeEnAttente || !!ctx.commandeEnCours;
  return !enCommande || MOTIF_RESERVATION.test(message ?? "");
}

// En-tête des règles du module Restaurant, placées avant les instructions
// de l'entreprise.
export const ENTETE_REGLES_RESTAURANT = "Règles du restaurant (pour tout ce qui concerne une commande, les règles du restaurant l'emportent sur les instructions ci-dessous)";

export function construireSystemPrompt(
  parametres: ParametresAssistant,
  contactNom: string | null,
  googleCalendarConnecte: boolean,
  capacites: CapacitesCanal,
  maintenant: Date = new Date(),
  fuseau: string = FUSEAU_PAR_DEFAUT,
  module?: ContexteModule,
  restaurant?: ContexteRestaurant,
  metier?: ExtensionMetier
) {
  const outils: string[] = [];
  const questions = parametres.outil_faq_actif ? questionsPourAssistant(parametres.questions_frequentes ?? []) : [];
  if (parametres.outil_faq_actif) {
    outils.push(
      questions.length > 0
        ? "- Tu peux répondre aux questions fréquentes sur l'entreprise, ses produits ou ses services ; appuie-toi sur les réponses validées par l'entreprise ci-dessous."
        : "- Tu peux répondre aux questions fréquentes sur l'entreprise, ses produits ou ses services."
    );
  }
  if (parametres.outil_prise_rdv_actif && googleCalendarConnecte) {
    outils.push(
      "- Tu peux prendre, reporter ou annuler un rendez-vous directement via les outils fournis (verifier_disponibilite, prendre_rendez_vous, lister_rendez_vous, annuler_ou_reporter_rendez_vous). Pour reporter ou annuler : appelle TOUJOURS d'abord lister_rendez_vous ; s'il y a plusieurs rendez-vous à venir, cite-les au client (jour et heure) et demande-lui lequel est concerné avant d'agir ; appelle ensuite annuler_ou_reporter_rendez_vous avec le rendez_vous_id exact renvoyé par lister_rendez_vous (jamais une date à la place de l'identifiant) et, pour un report, la nouvelle date et la nouvelle heure. Si un outil échoue, ne le rappelle pas en boucle avec les mêmes paramètres. Vérifie TOUJOURS la disponibilité avec verifier_disponibilite avant de proposer ou de confirmer un créneau — n'invente jamais une disponibilité que tu n'as pas vérifiée. Si tu collectes le nom et/ou l'email du client au cours de la conversation, transmets-les à prendre_rendez_vous via ses paramètres nom_contact et email_contact (pas seulement dans ton message de confirmation) afin qu'ils soient enregistrés sur sa fiche. Les paramètres date sont au format AAAA-MM-JJ et les heures HH:MM, dans le fuseau de l'entreprise, calculés à partir de la date du jour ci-dessus. RÈGLE ABSOLUE : n'annonce qu'un rendez-vous est pris, reporté ou annulé que si l'outil correspondant (prendre_rendez_vous ou annuler_ou_reporter_rendez_vous) vient de répondre \"succes\": true ; confirme alors clairement le jour, la date et l'heure. Si l'outil répond une erreur, n'annonce rien de tel : dis au client que l'équipe va lui confirmer le rendez-vous."
    );
  } else if (parametres.outil_prise_rdv_actif) {
    outils.push(
      `- Tu ne peux PAS enregistrer de rendez-vous toi-même (l'agenda n'est pas connecté). Ne dis JAMAIS qu'un rendez-vous est pris, enregistré, réservé, confirmé, reporté ou annulé. Demande au client le jour et l'heure souhaités, puis dis-lui que l'équipe va lui confirmer le rendez-vous${
        parametres.outil_transfert_humain_actif ? ` et passe la main avec l'outil ${NOM_OUTIL_TRANSFERT}` : ""
      }.`
    );
  }
  if (parametres.outil_transfert_humain_actif) {
    const sujets = parametres.sujets_sensibles.map((s) => s.trim()).filter(Boolean);
    outils.push(
      `- Passe la main à l'équipe avec l'outil ${NOM_OUTIL_TRANSFERT} (sans écrire de réponse toi-même) quand : le client demande à parler à une personne ; tu ne connais pas la réponse ou elle n'est pas dans tes instructions (n'invente jamais) ;${
        sujets.length > 0 ? ` la demande touche l'un de ces sujets sensibles : ${sujets.join(", ")}.` : " la demande est une réclamation ou un cas complexe."
      }`
    );
  }
  if (parametres.outil_infos_pratiques_actif) {
    outils.push(
      "- Tu peux partager les horaires d'ouverture, la localisation ou d'autres informations pratiques si elles sont mentionnées dans tes instructions ci-dessous."
    );
  }
  if (module) outils.push(...consignesModule(module, parametres.outil_transfert_humain_actif));

  // Module Restaurant : ton réglé dans Restaurant → Réglages → Expérience
  // (seule source), puis règles du restaurant AVANT les instructions de
  // l'entreprise, qui ne les remplacent jamais pour une commande.
  return [
    ...(metier ? metier.identite(parametres.assistant_nom, capacites.libelle) : [restaurant
      ? `Tu es ${parametres.assistant_nom}, l'assistant ${capacites.libelle} d'un restaurant. Reste chaleureux et simple en toute circonstance.`
      : `Tu es ${parametres.assistant_nom}, l'assistant ${capacites.libelle} d'une entreprise. Ton ton doit rester ${TON_LABELS[parametres.assistant_ton]} en toute circonstance.`]),
    ...(restaurant
      ? [
          restaurant.tutoiement
            ? "TUTOIEMENT OBLIGATOIRE : tutoie toujours le client (« tu », « ton », « ta », « tes »), dès la salutation, même s'il te vouvoie, si des messages précédents le vouvoyaient ou si les instructions ci-dessous disent autre chose. N'utilise jamais « vous » pour t'adresser à lui."
            : "VOUVOIEMENT : vouvoie toujours le client (« vous », « votre »), même s'il te tutoie ou si les instructions ci-dessous disent autre chose.",
        ]
      : []),
    contactNom
      ? `Tu échanges avec ${contactNom}.`
      : `Tu ne connais pas encore le nom de la personne à qui tu écris.`,
    "",
    contexteDateActuelle(maintenant, fuseau),
    ...(restaurant
      ? ["", `${ENTETE_REGLES_RESTAURANT} :`, ...consignesRestaurant(restaurant, maintenant, parametres.outil_transfert_humain_actif)]
      : []),
    ...(metier ? ["", "Règles de la boutique (pour les articles et les commandes, elles l'emportent sur les instructions ci-dessous) :", ...metier.regles()] : []),
    "",
    "Instructions données par l'entreprise (à suivre en priorité, tant qu'elles restent légales et raisonnables) :",
    parametres.assistant_prompt?.trim() || "(aucune instruction spécifique fournie)",
    ...(contientCrochets(parametres.assistant_prompt)
      ? [
          "",
          "Important : un passage entre crochets dans ces instructions (par exemple [horaires]) est une information que l'entreprise n'a pas encore renseignée. Ne le recopie jamais et n'invente pas la réponse : dis que l'équipe confirmera ce point.",
        ]
      : []),
    ...(questions.length > 0
      ? ["", "Questions fréquentes (réponses validées par l'entreprise) :", ...questions.map((q) => `- Q : ${q.question}\n  R : ${q.reponse}`)]
      : []),
    "",
    "Outils et comportements activés :",
    outils.length > 0 ? outils.join("\n") : "- Aucun outil spécifique activé : réponds simplement de façon utile et polie.",
    "",
    `Règles générales : réponds dans la langue utilisée par le client. Reste concis, adapté à une conversation ${capacites.libelle} (${
      capacites.markdown ? "markdown simple autorisé" : "pas de formatage markdown"
    }, pas de listes à puces sauf si vraiment utile, quelques phrases courtes maximum). Ne prétends jamais être un humain si on te le demande directement.`,
  ].join("\n");
}

export async function genererReponseAssistant(
  parametres: ParametresAssistant,
  contactNom: string | null,
  historique: MessageHistorique[],
  contexte: ContexteAssistant,
  deps: DependancesAssistant = {}
): Promise<ReponseAssistant> {
  const reponse = await genererReponseInterne(parametres, contactNom, historique, contexte, deps);
  // Module Restaurant : l'étape posée par le serveur dans ce tour est gardée
  // au panier (le message libre suivant est traité pour elle) ; aucune
  // étape posée → plus d'étape attendue.
  const restaurant = contexte.restaurant && !contexte.commentairePublic ? contexte.restaurant : null;
  if (restaurant && contexte.supabase && !reponse.transfert) {
    try {
      await memoriserEtape(contexte.supabase, restaurant, reponse.restaurant?.validee ? null : (reponse.restaurant?.etapePosee ?? null), contexte.maintenant ?? new Date());
    } catch (erreur) {
      console.error("[assistant] Étape de la commande non enregistrée", { erreur: (erreur as Error)?.name });
    }
  }
  if (contexte.metier && !reponse.transfert) await contexte.metier.enregistrer().catch((erreur) => console.error("[assistant] Étape de la commande non enregistrée", { erreur: (erreur as Error)?.name }));
  return reponse;
}

async function genererReponseInterne(
  parametres: ParametresAssistant,
  contactNom: string | null,
  historique: MessageHistorique[],
  contexte: ContexteAssistant,
  deps: DependancesAssistant
): Promise<ReponseAssistant> {
  const maintenant = contexte.maintenant ?? new Date();
  const fuseau = contexte.fuseau ?? FUSEAU_PAR_DEFAUT;
  // Pendant une commande en cours, les outils de rendez-vous ne sont pas
  // chargés (ni leurs consignes), sauf si le client parle de réservation.
  if (contexte.restaurant && !contexte.commentairePublic && parametres.outil_prise_rdv_actif) {
    const dernier = [...historique].reverse().find((m) => m.direction === "entrant");
    if (!rendezVousPendantCommande(contexte.restaurant, dernier?.contenu)) parametres = { ...parametres, outil_prise_rdv_actif: false };
  }
  const metier = contexte.metier && !contexte.commentairePublic ? contexte.metier : null;
  if (metier?.commandeEnCours()) parametres = { ...parametres, outil_prise_rdv_actif: false };
  const creerBrut = deps.creerCompletion ?? ((r) => getOpenAIClient().chat.completions.create({ ...r, stream: false }));
  // Jetons de chaque réponse gardés dans les mesures du message reçu (coût réel par commande).
  const creerCompletion: typeof creerBrut = async (r) => {
    const c = await creerBrut(r);
    noterJetonsOpenAI(r.model, c?.usage);
    return c;
  };
  const executerOutil = deps.executerOutil ?? executerOutilRendezVous;
  const traces: TraceOutil[] = [];
  const echecs: Record<string, number> = { ...(contexte.echecsOutils ?? {}) };
  const messagesHistorique: ChatCompletionMessageParam[] = historique
    .filter((m) => m.contenu && m.contenu.trim().length > 0)
    .map((m) => ({
      role: m.direction === "entrant" ? ("user" as const) : ("assistant" as const),
      content: (m.direction === "entrant" ? contenuAvecChoix(m.contenu, m.metadonnees) : m.contenu) ?? "",
    }));

  // Jamais sur une réponse publique à un commentaire.
  const collaboration = contexte.collaboration && !contexte.commentairePublic && contexte.collaboration.partenaires.length ? contexte.collaboration : null;
  const messages: ChatCompletionMessageParam[] = [
    {
      role: "system",
      content:
        construireSystemPrompt(
          parametres,
          contactNom,
          contexte.googleCalendarConnecte && !contexte.commentairePublic,
          contexte.capacites,
          maintenant,
          fuseau,
          contexte.commentairePublic ? undefined : contexte.module,
          contexte.commentairePublic ? undefined : contexte.restaurant,
          metier ?? undefined
        ) +
        (contexte.commentairePublic ? REGLES_COMMENTAIRE_PUBLIC : textePromptMemoire(contexte.memoireContact ?? contexte.restaurant?.contact.memoire ?? {})) +
        (collaboration ? consignesCollaboration(collaboration.partenaires) : ""),
    },
    ...messagesHistorique,
  ];

  const outils: ChatCompletionTool[] = [
    ...(parametres.outil_prise_rdv_actif && contexte.googleCalendarConnecte && !contexte.commentairePublic ? OUTILS_RENDEZ_VOUS : []),
    ...(parametres.outil_transfert_humain_actif ? [OUTIL_TRANSFERT] : []),
    ...(contexte.module && !contexte.commentairePublic ? definitionsOutilsModule(contexte.module) : []),
    ...(contexte.restaurant && !contexte.commentairePublic ? definitionsOutilsRestaurant(contexte.restaurant) : []),
    ...(metier ? metier.outils : []),
    ...(collaboration ? [OUTIL_RECOMMANDER] : []),
  ];
  const restaurant = contexte.restaurant && !contexte.commentairePublic ? contexte.restaurant : null;
  const piecesResto = piecesRestaurantVides();
  // Étape posée par le serveur au tour précédent (adresse, mode…).
  const etapeEnCours = restaurant ? etapeAttendueValide(restaurant.panier, maintenant) : null;
  // Choix de liste ou de bouton déjà appliqué par le serveur (plat ajouté,
  // mode choisi) : l'IA peut l'annoncer, les boutons suivants partent.
  if (restaurant?.choixApplique?.succes) {
    piecesResto.actions.push(restaurant.choixApplique.type === "article" ? "ajouter" : "mode");
    if (restaurant.choixApplique.type === "article" && restaurant.interactifs) piecesResto.interactif = boutonsApresAjout(piecesResto.langue);
  }
  const executerResto = deps.executerOutilRestaurant ?? executerOutilRestaurant;
  // Relance unique de l'IA avec gerer_panier imposé quand elle annonce un
  // changement du panier sans l'avoir fait.
  let relanceFaite = false;
  let outilImpose: string | null = null;
  const pieces = piecesVides();
  const executerModule = deps.executerOutilModule ?? executerOutilModule;
  const outilsDisponibles = outils.length > 0 ? outils : undefined;
  const avecPieces = (r: ReponseAssistant): ReponseAssistant =>
    pieces.photos.length || pieces.localisation || pieces.demande || pieces.passages.length ? { ...r, pieces } : r;
  const avecResto = (r: ReponseAssistant): ReponseAssistant =>
    restaurant && (piecesResto.interactif || piecesResto.recap || piecesResto.commande || piecesResto.localisation || piecesResto.etapePosee || piecesResto.avant?.length) ? { ...r, restaurant: piecesResto } : metier ? { ...r, restaurant: metier.pieces } : r;
  // Message d'accueil de l'établissement (premier contact ou longue absence)
  // en tête de la réponse de ce tour.
  const avecAccueil = (r: ReponseAssistant): ReponseAssistant => (restaurant?.accueil && r.texte && !r.texte.startsWith(restaurant.accueil) ? { ...r, texte: `${restaurant.accueil}\n\n${r.texte}` } : r);
  const avecTraces = (r: ReponseAssistant): ReponseAssistant => avecAccueil(avecResto(avecPieces(traces.length > 0 ? { ...r, outils: traces } : r)));
  const repondre = (texte: string): ReponseAssistant => avecTraces({ texte: adapterAuCanal(texte, contexte.capacites) });
  // Rendez-vous non enregistré : l'équipe confirme (transfert).
  const transfertRendezVous = (motif: string): ReponseAssistant =>
    avecTraces({ texte: MESSAGE_RDV_EQUIPE, transfert: { raison: "hors_competence", resume: `Demande de rendez-vous à confirmer : ${motif}` } });

  // Menu interactif envoyé par le serveur dès que le client veut commander
  // ou voir le menu (sans plat nommé) : jamais de menu recopié en texte.
  const envoyerMenuServeur = async (): Promise<ReponseAssistant | null> => {
    if (!restaurant || !contexte.supabase) return null;
    const r = JSON.parse(await executerResto("consulter_menu", "{}", { supabase: contexte.supabase, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant })) as { succes?: boolean };
    if (!r.succes || !piecesResto.interactif || !piecesResto.listeMenu) return null;
    traces.push({ outil: "consulter_menu", succes: true });
    return avecTraces({ texte: texteMenu(restaurant, maintenant, piecesResto.langue, texteIntroListe("", piecesResto.interactif, piecesResto.listeMenu, restaurant.menu, piecesResto.langue, !!restaurant.tutoiement)) });
  };
  const dernierClient = [...historique].reverse().find((m) => m.direction === "entrant");
  // Abandon avant paiement : la commande en attente de paiement est annulée
  // par le serveur (rien n'était parti en cuisine).
  if (restaurant?.commandeEnAttente && contexte.supabase && intentionAnnulation(dernierClient?.contenu)) {
    const annulee = await (contexte.annulerNonPayee ?? annulerCommandeNonPayee)(contexte.supabase, restaurant.gestionnaireId, restaurant.commandeEnAttente.id);
    if (annulee != null) {
      // Panier qui complétait cette commande : abandonné avec elle.
      if (restaurant.reprise && restaurant.panier.id) {
        await contexte.supabase.from("restaurant_paniers").update({ statut: "expire" }).eq("id", restaurant.panier.id);
        restaurant.panier.articles = [];
        restaurant.panier.etape_attendue = null;
      }
      traces.push({ outil: "annuler_commande_non_payee", succes: true });
      return avecTraces({ texte: messageAbandon(!!restaurant.tutoiement, piecesResto.langue) });
    }
  }
  // Compléter une commande ni payée ni acceptée (« je veux rajouter des
  // articles »), avant tout nouveau parcours.
  if (restaurant && contexte.supabase && (restaurant.reprise?.ouverte || restaurant.repriseFermee || restaurant.ajoutImpossible)) {
    const r = await reponseReprise({ supabase: contexte.supabase, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant });
    if (r) {
      for (const o of r.outils) traces.push({ outil: o, succes: true });
      const chrono = chronoActuel();
      if (chrono) chrono.chemin = "serveur:reprise";
      return avecTraces({ texte: r.texte });
    }
  }
  // Commande déjà passée et en cours, panier vide : « Merci », « ok super »
  // reçoivent l'état de la commande (sans OpenAI), jamais une relance pour
  // recommander.
  if (restaurant?.commandeEnCours && restaurant.panier.articles.length === 0 && !restaurant.choix && remerciement(dernierClient?.contenu)) {
    traces.push({ outil: "etat_commande", succes: true });
    return avecTraces({ texte: texteEtatCommande(restaurant, restaurant.commandeEnCours, maintenant, piecesResto.langue) });
  }
  // Plusieurs restaurants sur ce numéro : choix du restaurant d'abord.
  if (restaurant && restaurant.candidats && restaurant.candidats.length > 1 && contexte.supabase) {
    const tu = restaurant.tutoiement;
    const x = { supabase: contexte.supabase, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant };
    // Établissement choisi automatiquement (le plus proche qui livre
    // l'adresse habituelle, la position partagée ou l'adresse écrite) :
    // annoncé en une phrase, puis la suite (mode, menu…), sans OpenAI.
    // Nouvelle adresse livrée par un autre établissement du numéro : panier
    // passé à cet établissement, annoncé en une phrase, puis la suite.
    if (restaurant.bascule) {
      const r = await suiteBascule(x);
      if (r) {
        for (const o of r.outils) traces.push({ outil: o, succes: true });
        return avecTraces({ texte: r.texte });
      }
    }
    const auto = restaurant.etablissementAuto;
    if (auto && restaurant.panier.articles.length === 0) {
      const phrase = phraseEtablissementAuto(auto, !!tu, piecesResto.langue);
      const salut = auto.source === "habituelle" ? (tu ? "Avec plaisir ! 😊" : "Avec plaisir ! 😊") : piecesResto.langue === "en" ? "Got it! 😊" : "C'est noté ! 😊";
      const r = await debutCommande(x, piecesResto.langue === "en" ? `${salut} ${phrase}` : `${salut} ${phrase}`);
      if (r) {
        traces.push({ outil: "choisir_etablissement", succes: true });
        for (const o of r.outils) traces.push({ outil: o, succes: true });
        return avecTraces({ texte: r.texte });
      }
    }
    if (restaurant.choixApplique?.type === "etablissement" && restaurant.interactifs) {
      // Restaurant choisi dans la liste : mode et adresse, puis conditions et menu.
      const r = await debutCommande(x, piecesResto.langue === "en" ? "Noted! 😊" : "C'est noté ! 😊");
      if (r) {
        for (const o of r.outils) traces.push({ outil: o, succes: true });
        return avecTraces({ texte: r.texte });
      }
    }
    if (!restaurant.panier.etablissement_choisi) {
      // Réponse à la question de position non localisée : liste des
      // restaurants (jamais la même question une seconde fois).
      if (questionPositionPosee(restaurant.dernierSortant) && !intentionCommande(dernierClient?.contenu)) {
        await executerResto("choisir_etablissement", "{}", x);
        traces.push({ outil: "choisir_etablissement", succes: true });
        return avecTraces({
          texte: tu
            ? "Je n'ai pas réussi à situer cette adresse. Choisis le restaurant qui te convient dans la liste :"
            : "Je n'ai pas réussi à situer cette adresse. Choisissez le restaurant qui vous convient dans la liste :",
        });
      }
      if (intentionCommande(dernierClient?.contenu) || demandeMenuSeule(dernierClient?.contenu, restaurant.menu)) {
        // Le message d'accueil nomme déjà le client : pas de prénom répété.
        const prenom = restaurant.accueil ? null : prenomPlausible(restaurant.contact.nom?.split(/\s+/)[0]);
        return avecTraces({ texte: `Avec plaisir${prenom ? ` ${prenom}` : ""} ! 😊 ${questionPositionEtablissement(!!tu, piecesResto.langue)}` });
      }
    }
  }
  // Pause « jusqu'à la reprise » : le client veut commander ou valider → un
  // seul message, rien n'est pris.
  const pauseResto = restaurant ? messagePauseRestaurant(restaurant, maintenant, piecesResto.langue) : null;
  if (restaurant && pauseResto && commandePendantPause(restaurant, maintenant)) {
    piecesResto.interactif = null;
    return avecTraces({ texte: pauseResto });
  }
  // Retour du menu WhatsApp (« Valider ma commande ») : le panier est
  // déjà enregistré par le serveur ; la conversation reprend par la question
  // suivante (mode, adresse, créneau…) écrite par le serveur.
  if (restaurant?.flowTermine && contexte.supabase) {
    traces.push({ outil: "menu_whatsapp", succes: true });
    const r = await suiteApresMenu({ supabase: contexte.supabase, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant });
    if (r) {
      for (const o of r.outils) traces.push({ outil: o, succes: true });
      return avecTraces({ texte: r.texte });
    }
  }
  // Clic sur un bouton ou choix dans une liste : suite écrite par le
  // serveur, sans appel à OpenAI.
  if (restaurant?.choix && contexte.supabase) {
    const choixId = restaurant.choix;
    const r = await mesurer("serveur:choix", () => reponseChoixServeur({ supabase: contexte.supabase!, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant }));
    if (r) {
      for (const o of r.outils) traces.push({ outil: o, succes: true });
      const chrono = chronoActuel();
      if (chrono) chrono.chemin = `serveur:${choixId.replace(/[^A-Z_:]/gi, "").slice(0, 20)}`;
      return avecTraces({ texte: r.texte });
    }
  }
  // Secours de l'IA pour une réponse libre au mode que les règles ne
  // reconnaissent pas (une requête courte en JSON, gpt-4o-mini).
  const classerMode = async (question: string, message: string): Promise<ReponseMode | null> => {
    const c = await mesurer("openai:classer_mode", () =>
      creerCompletion({
        model: "gpt-4o-mini",
        temperature: 0,
        max_tokens: 30,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              'Un restaurant a posé une question au client sur le mode de sa commande. Classe la réponse du client. Réponds en JSON {"choix": …} avec une seule valeur : "livraison_habituelle" (oui, livraison à l\'adresse proposée), "autre_adresse" (livraison ailleurs), "a_emporter" (il passe la récupérer), "sur_place" (il mange sur place), "aucun" (autre chose ou incertain).',
          },
          { role: "user", content: `Question : ${question}\nRéponse du client : ${message}` },
        ],
      })
    );
    try {
      const v = JSON.parse(c.choices[0]?.message?.content ?? "{}").choix;
      return ["livraison_habituelle", "autre_adresse", "a_emporter", "sur_place", "livraison"].includes(v) ? (v as ReponseMode) : null;
    } catch {
      return null;
    }
  };
  // Plat écrit librement (« 1 crispy chicken ») : ajouté par le serveur, ou
  // confirmé par le client au moindre doute, sans appel à OpenAI.
  if (restaurant && contexte.supabase && !restaurant.choix) {
    const r = await mesurer("serveur:plat", () => reponseArticlesEcrits({ supabase: contexte.supabase!, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant }));
    if (r) {
      for (const o of r.outils) traces.push({ outil: o, succes: true });
      const chrono = chronoActuel();
      if (chrono) chrono.chemin = "serveur:plat";
      return avecTraces({ texte: r.texte });
    }
  }
  // Message libre : réponse à l'étape posée par le serveur (adresse, mode,
  // paiement, heure…) ou explication de l'étape au client qui ne comprend
  // pas, sans appel à OpenAI.
  if (restaurant && contexte.supabase && !restaurant.choix) {
    const r = await mesurer("serveur:etape", () => reponseLibreServeur({ supabase: contexte.supabase!, ctx: restaurant, pieces: piecesResto, maintenant, deps: { classerMode, ...contexte.depsRestaurant } }));
    if (r) {
      for (const o of r.outils) traces.push({ outil: o, succes: true });
      const chrono = chronoActuel();
      if (chrono) chrono.chemin = `serveur:etape:${etapeEnCours ?? "aucune"}`;
      return avecTraces({ texte: r.texte });
    }
  }
  // « Pareil que la dernière fois » (panier vide, commande précédente) :
  // dernière commande refaite, récapitulatif direct (sans OpenAI).
  if (restaurant && contexte.supabase && !restaurant.choixApplique && !restaurant.choix && !restaurant.flowTermine && restaurant.panier.articles.length === 0 && restaurant.derniereCommande && demandePareil(dernierClient?.contenu)) {
    const r = await mesurer("serveur:pareil", () => pareilQueLaDerniereFois({ supabase: contexte.supabase!, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant }));
    if (r) {
      for (const o of r.outils) traces.push({ outil: o, succes: true });
      const chrono = chronoActuel();
      if (chrono) chrono.chemin = "serveur:pareil";
      return avecTraces({ texte: r.texte });
    }
  }
  // Début de commande (« je veux commander », QR de table) panier vide : le
  // mode et l'adresse d'abord, puis les conditions avec le menu. Une
  // demande explicite du menu (« le menu », « la carte ») l'envoie tout de suite.
  if (
    restaurant &&
    contexte.supabase &&
    restaurant.interactifs &&
    !restaurant.choixApplique &&
    !restaurant.choix &&
    restaurant.panier.articles.length === 0 &&
    (restaurant.tableDetectee || (demandeMenuSeule(dernierClient?.contenu, restaurant.menu) && !demandeMenuExplicite(dernierClient?.contenu)))
  ) {
    const r = await mesurer("serveur:debut", () => debutCommande({ supabase: contexte.supabase!, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant }));
    if (r) {
      for (const o of r.outils) traces.push({ outil: o, succes: true });
      const chrono = chronoActuel();
      if (chrono) chrono.chemin = "serveur:debut";
      return avecTraces({ texte: r.texte });
    }
  }
  if (restaurant && restaurant.interactifs && !restaurant.choixApplique && demandeMenuSeule(dernierClient?.contenu, restaurant.menu)) {
    const menuServeur = await envoyerMenuServeur();
    if (menuServeur) {
      const chrono = chronoActuel();
      if (chrono) chrono.chemin = "serveur:menu";
      return menuServeur;
    }
  }

  // Boutique : boutons, listes et étapes de la commande traités par le
  // serveur, sans OpenAI.
  if (metier) {
    const r = await mesurer("serveur:metier", () => metier.avantIA({ classerMode }));
    if (r) {
      const c = chronoActuel();
      if (c) c.chemin = "serveur:commerce";
      return avecTraces(r);
    }
  }

  // Boucle d'appels d'outils : tant que le modèle demande un outil, on
  // l'exécute et on relance un tour avec le résultat, jusqu'à une réponse
  // texte finale (ou MAX_TOURS_OUTILS atteint, garde-fou contre une boucle).
  const maxTours = restaurant || metier ? MAX_TOURS_OUTILS + 4 : MAX_TOURS_OUTILS;
  const chrono = chronoActuel();
  for (let tour = 0; tour < maxTours; tour++) {
    let completion;
    const modele = choisirModele(dernierClient?.contenu, { restaurant: !!restaurant, relance: relanceFaite });
    if (chrono) chrono.chemin = chrono.chemin?.startsWith("ia:") && !chrono.chemin.endsWith(modele) ? `${chrono.chemin}+${modele}` : chrono.chemin?.startsWith("ia:") ? chrono.chemin : `ia:${modele}`;
    try {
      completion = await mesurer(`openai:${modele}`, () => creerCompletion({
        model: modele,
        max_tokens: 500,
        messages,
        ...(outilsDisponibles ? { tools: outilsDisponibles } : {}),
        ...(outilsDisponibles && outilImpose ? { tool_choice: { type: "function" as const, function: { name: outilImpose } } } : {}),
      }));
      outilImpose = null;
    } catch (erreur) {
      console.error("[assistant] Échec de l'appel OpenAI", {
        modele,
        nb_messages_historique: messagesHistorique.length,
        erreur: erreur instanceof Error ? erreur.name : "inconnue",
        statut: (erreur as { status?: number } | null)?.status,
      });
      throw erreur;
    }

    const choix = completion.choices[0];
    if (choix?.finish_reason === "content_filter") {
      console.error("[assistant] Réponse OpenAI bloquée par le content filter.");
      if (contexte.commentairePublic) return { texte: REPONSE_IGNORER };
      if (metier) return avecTraces({ texte: metier.phraseTransfert, transfert: { raison: "hors_competence", resume: "Réponse automatique bloquée : à traiter par l'équipe." } });
      // Le retour annoncé est garanti par un transfert (pause de l'IA,
      // notification et relance de l'équipe).
      return avecTraces({ texte: "Désolé, je ne peux pas répondre à cette demande. Un membre de l'équipe reviendra vers vous rapidement.", transfert: { raison: "hors_competence", resume: "Réponse automatique bloquée : à traiter par l'équipe." } });
    }

    const appelsOutils = choix?.message?.tool_calls;
    if (appelsOutils && appelsOutils.length > 0) {
      // Transfert à un humain : l'assistant s'arrête là, la phrase envoyée
      // au client est fixe.
      const transfert = appelsOutils.find((a) => a.type === "function" && a.function.name === NOM_OUTIL_TRANSFERT);
      if (transfert && transfert.type === "function") {
        const phrase = metier ? metier.phraseTransfert : restaurant ? (restaurant.tutoiement ? MESSAGE_TRANSFERT_RESTAURANT.tu : MESSAGE_TRANSFERT_RESTAURANT.vous) : MESSAGE_TRANSFERT;
        return avecTraces({ texte: phrase, transfert: lireTransfert(transfert.function.arguments) });
      }
      messages.push(choix.message);
      let panneAgenda = false;
      let outilEnEchec: string | null = null;
      const appelsResto: { nom: string; succes: boolean; action?: string }[] = [];
      let autresOutils = false;
      for (const appel of appelsOutils) {
        if (appel.type !== "function") continue;
        const estModule = NOMS_OUTILS_MODULE.has(appel.function.name);
        const estResto = NOMS_OUTILS_RESTAURANT.has(appel.function.name);
        const estMetier = !!metier?.outils.some((o) => o.type === "function" && o.function.name === appel.function.name);
        const estCollaboration = appel.function.name === NOM_OUTIL_RECOMMANDER;
        const resultat = await mesurer(`outil:${appel.function.name}`, async () =>
          estCollaboration
            ? collaboration && contexte.supabase
              ? await (deps.executerRecommandation ?? executerRecommandation)(appel.function.arguments, {
                  supabase: contexte.supabase,
                  gestionnaireId: contexte.gestionnaireId,
                  contactId: contexte.contactId,
                  conversationId: contexte.conversationId ?? null,
                  collaboration,
                  maintenant,
                })
              : JSON.stringify({ succes: false, erreur: "Recommandation indisponible." })
            : estMetier && metier
            ? await metier.executer(appel.function.name, appel.function.arguments)
            : estResto && restaurant && contexte.supabase
            ? await executerResto(appel.function.name, appel.function.arguments, { supabase: contexte.supabase, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant })
            : estModule && contexte.module && contexte.supabase
            ? await executerModule(appel.function.name, appel.function.arguments, {
                supabase: contexte.supabase,
                gestionnaireId: contexte.gestionnaireId,
                contactId: contexte.contactId,
                module: contexte.module,
                pieces,
                maintenant,
              })
            : await executerOutil(appel.function.name, appel.function.arguments, {
                gestionnaireId: contexte.gestionnaireId,
                contactId: contexte.contactId,
                etablissementId: contexte.etablissementId ?? null,
                maintenant,
              }));
        const trace = tracerOutil(appel.function.name, appel.function.arguments, resultat);
        if (estResto) {
          let action: string | undefined;
          let partiel = false;
          try {
            action = (JSON.parse(appel.function.arguments) as { action?: string }).action;
            // Une partie seulement ajoutée : l'IA explique ce qui manque.
            partiel = !!(JSON.parse(resultat) as { non_ajoutes?: unknown }).non_ajoutes;
          } catch {
            action = undefined;
          }
          appelsResto.push({ nom: appel.function.name, succes: trace.trace.succes && !partiel, action });
        } else autresOutils = true;
        traces.push(trace.trace);
        console.info("[assistant] Outil appelé", { contact: contexte.contactId, ...trace.trace });
        if (trace.technique) panneAgenda = true;
        // Les outils du module (connaissances, photos, localisation,
        // demandes) ne déclenchent pas le transfert pour échecs répétés : une
        // information manquante n'est pas une panne.
        if (estMetier) {
          messages.push({ role: "tool", tool_call_id: appel.id, content: resultat });
          continue;
        }
        compterTrace(echecs, trace.trace);
        if ((echecs[trace.trace.outil] ?? 0) >= MAX_ECHECS_OUTIL) outilEnEchec = trace.trace.outil;
        messages.push({ role: "tool", tool_call_id: appel.id, content: resultat });
      }
      // Agenda injoignable ou déconnecté : pas de nouvel essai du modèle,
      // l'équipe prend le relais.
      if (panneAgenda) {
        console.warn("[assistant] Agenda indisponible pendant une demande de rendez-vous : transfert", { contact: contexte.contactId });
        return transfertRendezVous("l'agenda n'a pas pu être mis à jour.");
      }
      // Même outil en échec deux fois de suite dans la conversation : on
      // arrête de réessayer, l'équipe prend le relais.
      if (outilEnEchec) {
        console.warn("[assistant] Outil en échec à répétition : transfert", { contact: contexte.contactId, outil: outilEnEchec });
        return avecTraces({
          texte: MESSAGE_ECHEC_OUTIL,
          transfert: { raison: "hors_competence", resume: `Demande de rendez-vous à traiter : l'outil ${outilEnEchec} a échoué ${MAX_ECHECS_OUTIL} fois de suite.` },
        });
      }
      // Résultat qui détermine toute la réponse (récapitulatif, commande
      // enregistrée, menu, plats ajoutés) : texte du serveur, sans nouvel
      // appel à OpenAI.
      const direct = metier?.apresOutils();
      if (direct) {
        if (chrono) chrono.chemin = `${chrono.chemin ?? "ia"}+serveur`;
        return avecTraces({ texte: direct });
      }
      if (restaurant && !autresOutils && appelsResto.length > 0) {
        const direct = reponseDirecteApresOutils(restaurant, piecesResto, appelsResto, maintenant);
        if (direct) {
          if (chrono) chrono.chemin = `${chrono.chemin ?? "ia"}+serveur`;
          return avecTraces({ texte: direct });
        }
      }
      continue;
    }

    if (!choix?.message?.content?.trim()) {
      console.error("[assistant] Réponse OpenAI vide ou inattendue", {
        finish_reason: choix?.finish_reason,
        completion_id: completion.id,
      });
    }

    const contenu = choix?.message?.content?.trim() ?? "";
    if (contexte.commentairePublic && (!contenu || contenu.includes(REPONSE_IGNORER))) return { texte: REPONSE_IGNORER };
    // Demande enregistrée dans ce tour : message de confirmation fixe (avec
    // la référence), choisi par l'entreprise.
    if (pieces.demande) {
      return repondre(messageConfirmation(contexte.module?.formulaire ?? null, pieces.demande.reference));
    }
    // Récapitulatif de commande : texte écrit par le serveur, envoyé tel quel.
    if (restaurant && piecesResto.recap) return avecTraces({ texte: piecesResto.recap });
    // Commande enregistrée : message fixe du serveur (envoyée au restaurant,
    // pas encore acceptée).
    if (restaurant && piecesResto.validee && piecesResto.commande) {
      return avecTraces({
        texte: messageCommandeEnvoyee(piecesResto.commande.numero, { paiementObligatoire: piecesResto.paiementObligatoire, langue: piecesResto.langue, tutoiement: restaurant.tutoiement, perso: restaurant.etablissement.reglages.experience.messages, mode: restaurant.panier.mode }),
      });
    }
    if (restaurant && !piecesResto.validee) {
      // Récapitulatif envoyé par le serveur à la place d'une annonce de
      // commande enregistrée ou d'un récapitulatif écrit par l'IA ; panier
      // incomplet : question neutre sur l'information manquante.
      const recapServeur = async (motif: string): Promise<ReponseAssistant> => {
        console.warn(`[assistant] ${motif} : récapitulatif du serveur à la place`, { contact: contexte.contactId });
        if (contexte.supabase) {
          const r = await faireRecapitulatif({ supabase: contexte.supabase, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant }, true);
          if (r.succes && piecesResto.recap) {
            if (!r.vente_proposee) piecesResto.etapePosee = "confirmation";
            return avecTraces({ texte: piecesResto.recap });
          }
        }
        return avecTraces({ texte: poserEtape(piecesResto, prochaineEtape(restaurant, maintenant, piecesResto.langue), "rappel") });
      };
      // Garde-fou : une commande annoncée comme enregistrée exige le succès
      // de valider_commande dans CE tour.
      if (annonceCommande(contenu)) {
        const r = await recapServeur("Commande annoncée sans succès de valider_commande");
        return piecesResto.recap ? r : avecTraces({ texte: `${restaurant.tutoiement ? "Ta commande n'est pas encore enregistrée." : MESSAGE_COMMANDE_NON_ENREGISTREE_COURT} ${r.texte}` });
      }
      // Menu recopié en texte par l'IA : le serveur envoie le menu interactif.
      if (!piecesResto.listeMenu && restaurant.interactifs && recopieMenu(contenu, restaurant.menu) && piecesResto.actions.length === 0) {
        console.warn("[assistant] Menu recopié par l'IA : menu interactif du serveur à la place", { contact: contexte.contactId });
        const menuServeur = await envoyerMenuServeur();
        if (menuServeur) return menuServeur;
      }
      // Ajout refusé par l'IA alors que la commande n'est ni payée ni
      // acceptée et que le serveur n'a rien refusé (test du 31/12 à 19:30).
      if ((restaurant.reprise || restaurant.rouvrir) && !pauseResto && contexte.supabase && !traces.some((t) => t.outil === "gerer_panier") && refuseAjout(contenu)) {
        console.warn("[assistant] Ajout refusé par l'IA sans refus du serveur", { contact: contexte.contactId, relance: !relanceFaite });
        if (!relanceFaite) {
          relanceFaite = true;
          messages.push({ role: "system", content: RELANCE_AJOUT("gerer_panier (action ajouter)") });
          continue;
        }
        const r = await proposerAjout({ supabase: contexte.supabase, ctx: restaurant, pieces: piecesResto, maintenant, deps: contexte.depsRestaurant });
        return avecTraces({ texte: r.texte });
      }
      // Ajout, modification, mode, adresse ou frais annoncés sans succès de
      // gerer_panier dans ce tour : nouvel essai avec l'outil imposé, puis
      // réponse neutre qui redemande l'information.
      const sansAction = annoncesSansAction(contenu, piecesResto);
      if (sansAction.length > 0) {
        console.warn("[assistant] Changement du panier annoncé sans succès de gerer_panier", { contact: contexte.contactId, annonces: sansAction, relance: !relanceFaite });
        if (!relanceFaite) {
          relanceFaite = true;
          outilImpose = "gerer_panier";
          messages.push({
            role: "system",
            content: `Ta réponse annonçait (${sansAction.join(", ")}) sans appel réussi de gerer_panier : rien n'a été enregistré. Appelle maintenant gerer_panier (action ajouter avec les références P…/F… et les quantités, ou action preciser avec le mode, l'adresse, le code postal ou le quartier donnés par le client), puis réponds au client d'après le résultat de l'outil. N'invente aucun frais.`,
          });
          continue;
        }
        if (ressembleRecapitulatif(contenu)) return recapServeur("Récapitulatif écrit par l'IA");
        const q = { texte: poserEtape(piecesResto, prochaineEtape(restaurant, maintenant, piecesResto.langue)) };
        return avecTraces({
          texte: sansAction.includes("panier")
            ? restaurant.tutoiement
              ? `Je n'ai pas pu mettre à jour ton panier. ${restaurant.panier.articles.length ? "Peux-tu me redire ce que tu veux changer ?" : q.texte}`
              : `Je n'ai pas pu mettre à jour votre panier. ${restaurant.panier.articles.length ? "Pouvez-vous me redire ce que vous souhaitez changer ?" : q.texte}`
            : q.texte,
        });
      }
      // L'IA ne rédige jamais de récapitulatif elle-même (après
      // l'enregistrement de ce que le client a donné).
      if (ressembleRecapitulatif(contenu)) return recapServeur("Récapitulatif écrit par l'IA");
      // Liste du menu : une phrase courte seulement (jamais le menu recopié).
      if (piecesResto.listeMenu && piecesResto.interactif?.type === "liste") {
        return avecTraces({ texte: texteMenu(restaurant, maintenant, piecesResto.langue, texteIntroListe(contenu, piecesResto.interactif, piecesResto.listeMenu, restaurant.menu, piecesResto.langue, !!restaurant.tutoiement)) });
      }
    }
    // Garde-fou : une annonce de rendez-vous pris, déplacé ou annulé exige
    // le succès d'un outil d'agenda dans CE tour. Sinon, l'équipe confirme.
    const actionReussie = traces.some((t) => OUTILS_ACTION_RDV.has(t.outil) && t.succes);
    if (!contexte.commentairePublic && !actionReussie && annonceRendezVous(contenu)) {
      console.warn("[assistant] Rendez-vous annoncé sans succès de l'outil : réponse remplacée, transfert", {
        contact: contexte.contactId,
        outils: traces.map((t) => `${t.outil}:${t.succes ? "ok" : "echec"}`),
      });
      return transfertRendezVous("l'assistant allait l'annoncer sans l'avoir enregistré dans l'agenda.");
    }
    if (metier) {
      if (!contenu) return repondre("Désolé, je n'ai pas bien compris. Tu peux reformuler ?");
      const sources = messages.flatMap((m) => (m.role !== "user" && typeof m.content === "string" ? [m.content] : []));
      const v = await metier.verifier(contenu, sources, relanceFaite);
      if (v && "relance" in v) {
        relanceFaite = true;
        messages.push({ role: "system", content: v.relance });
        continue;
      }
      return v ? avecTraces({ texte: v.texte }) : repondre(metier.completer(contenu));
    }
    if (restaurant && contenu) {
      // Réponse de l'IA à un message sans rapport avec l'étape en cours :
      // le serveur reprend l'étape juste après.
      return repondre(repriseEtape(restaurant, piecesResto, maintenant, retirerFormuleHoraire(contenu, maintenant, restaurant.creneaux.fuseau), etapeEnCours));
    }
    return repondre(contenu || (restaurant?.tutoiement ? "Désolé, je n'ai pas bien compris. Peux-tu reformuler ?" : "Désolé, je n'ai pas bien compris. Pouvez-vous reformuler ?"));
  }

  console.error("[assistant] Nombre maximal de tours d'outils atteint sans réponse finale.");
  if (metier) return avecTraces({ texte: metier.phraseTransfert, transfert: { raison: "hors_competence", resume: "Difficulté technique de l'assistant : à traiter par l'équipe." } });
  // Retour annoncé : garanti par un transfert à l'équipe (pause, notification, relance).
  return avecTraces({
    texte: "Désolé, je rencontre une difficulté technique pour traiter votre demande. Un membre de l'équipe reviendra vers vous rapidement.",
    transfert: { raison: "hors_competence", resume: "Difficulté technique de l'assistant : à traiter par l'équipe." },
  });
}

function lireTransfert(argumentsJson: string): NonNullable<ReponseAssistant["transfert"]> {
  try {
    const a = JSON.parse(argumentsJson) as { raison?: string; resume?: string };
    const raison = (["demande_client", "hors_competence", "sujet_sensible"] as const).find((r) => r === a.raison);
    return {
      raison: raison ?? "demande_client",
      resume: typeof a.resume === "string" && a.resume.trim() ? a.resume.trim().slice(0, 500) : null,
    };
  } catch {
    return { raison: "demande_client", resume: null };
  }
}

// Mise en forme selon le canal : sans markdown, les marques ** et __ sont
// retirées ; le texte est coupé à la longueur maximale du canal.
export function adapterAuCanal(texte: string, capacites: CapacitesCanal) {
  let resultat = texte;
  if (!capacites.markdown) resultat = resultat.replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1");
  if (resultat.length > capacites.longueurMax) resultat = `${resultat.slice(0, capacites.longueurMax - 1)}…`;
  return resultat;
}

// Transcrit un message vocal WhatsApp via Whisper (OpenAI) pour que
// l'assistant puisse réagir au contenu réel plutôt qu'à un texte de
// remplacement.
export async function transcrireAudio(
  buffer: Buffer,
  contentType: string,
  nomFichier: string
): Promise<string | null> {
  try {
    const fichier = new File([new Uint8Array(buffer)], nomFichier, { type: contentType });
    const transcription = await getOpenAIClient().audio.transcriptions.create({
      file: fichier,
      model: "whisper-1",
    });
    return transcription.text?.trim() || null;
  } catch (erreur) {
    console.error("[assistant] Échec de la transcription Whisper", {
      contentType,
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
      statut: (erreur as { status?: number } | null)?.status,
    });
    return null;
  }
}

// Trace d'un appel d'outil : nom, succès, identifiant de l'événement, date et
// heure demandées (aucun nom, téléphone, e-mail ni texte libre).
function tracerOutil(nom: string, argumentsJson: string, resultatJson: string): { trace: TraceOutil; technique: boolean } {
  let args: Record<string, unknown> = {};
  let resultat: Record<string, unknown> = {};
  try {
    args = JSON.parse(argumentsJson || "{}");
  } catch {
    // arguments illisibles : la trace reste sans date
  }
  try {
    resultat = JSON.parse(resultatJson);
  } catch {
    // résultat illisible : compté comme échec
  }
  const texte = (v: unknown) => (typeof v === "string" && v.length <= 20 ? v : undefined);
  const trace: TraceOutil = {
    outil: nom,
    succes: resultat.succes === true,
    ...(typeof resultat.evenement_id === "string" ? { evenement_id: resultat.evenement_id } : {}),
    ...(texte(args.date ?? args.nouvelle_date) ? { date: texte(args.date ?? args.nouvelle_date) } : {}),
    ...(texte(args.heure_debut ?? args.nouvelle_heure) ? { heure: texte(args.heure_debut ?? args.nouvelle_heure) } : {}),
    ...(resultat.succes !== true && typeof resultat.erreur === "string" ? { erreur: resultat.erreur.slice(0, 160) } : {}),
    ...(resultat.disponible === false ? { indisponible: true } : {}),
  };
  return { trace, technique: resultat.technique === true };
}
