import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { OUTILS_RENDEZ_VOUS, executerOutilRendezVous } from "./outils-rendezvous";
import type { CapacitesCanal } from "@/lib/canaux/types";

// ============================================================================
// Assistant IA, indépendant du canal : il reçoit l'historique d'une
// conversation (format commun) et les capacités du canal, et renvoie le
// texte à envoyer — ou une demande de transfert à un humain. Seule la mise
// en forme de la réponse dépend du canal (longueur, markdown).
// ============================================================================

const MODEL = "gpt-4o";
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
};

export type MessageHistorique = {
  direction: "entrant" | "sortant";
  contenu: string | null;
};

// Phrase fixe envoyée au client quand l'assistant passe la main.
export const MESSAGE_TRANSFERT =
  "Je transmets votre demande à l'équipe, quelqu'un vous répond rapidement.";

export type RaisonTransfert = "demande_client" | "hors_competence" | "sujet_sensible";

export type ReponseAssistant = {
  texte: string;
  transfert?: { raison: RaisonTransfert; resume: string | null };
};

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
  // Vérifié par l'appelant (voir le webhook) avant de générer la réponse :
  // les outils de rendez-vous ne sont exposés à OpenAI que si Google
  // Calendar est réellement connecté pour ce gestionnaire.
  googleCalendarConnecte: boolean;
  capacites: CapacitesCanal;
  // Réponse publique à un commentaire (Facebook, Instagram) : courte, sans
  // prix ni information personnelle, rien sur un commentaire insultant ou
  // indésirable.
  commentairePublic?: boolean;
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

function construireSystemPrompt(
  parametres: ParametresAssistant,
  contactNom: string | null,
  googleCalendarConnecte: boolean,
  capacites: CapacitesCanal
) {
  const outils: string[] = [];
  if (parametres.outil_faq_actif) {
    outils.push("- Tu peux répondre aux questions fréquentes sur l'entreprise, ses produits ou ses services.");
  }
  if (parametres.outil_prise_rdv_actif && googleCalendarConnecte) {
    outils.push(
      "- Tu peux prendre, reporter ou annuler un rendez-vous directement via les outils fournis (verifier_disponibilite, prendre_rendez_vous, annuler_ou_reporter_rendez_vous). Vérifie TOUJOURS la disponibilité avec verifier_disponibilite avant de proposer ou de confirmer un créneau — n'invente jamais une disponibilité que tu n'as pas vérifiée. Si tu collectes le nom et/ou l'email du client au cours de la conversation, transmets-les à prendre_rendez_vous via ses paramètres nom_contact et email_contact (pas seulement dans ton message de confirmation) afin qu'ils soient enregistrés sur sa fiche. Une fois un rendez-vous pris, reporté ou annulé, confirme-le clairement au client (jour et heure)."
    );
  } else if (parametres.outil_prise_rdv_actif) {
    outils.push(
      "- Tu peux aider le client à prendre rendez-vous : propose-lui d'indiquer ses disponibilités et confirme que la demande sera traitée."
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

  return [
    `Tu es ${parametres.assistant_nom}, l'assistant ${capacites.libelle} d'une entreprise. Ton ton doit rester ${TON_LABELS[parametres.assistant_ton]} en toute circonstance.`,
    contactNom
      ? `Tu échanges avec ${contactNom}.`
      : `Tu ne connais pas encore le nom de la personne à qui tu écris.`,
    "",
    "Instructions données par l'entreprise (à suivre en priorité, tant qu'elles restent légales et raisonnables) :",
    parametres.assistant_prompt?.trim() || "(aucune instruction spécifique fournie)",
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
  contexte: ContexteAssistant
): Promise<ReponseAssistant> {
  const messagesHistorique: ChatCompletionMessageParam[] = historique
    .filter((m) => m.contenu && m.contenu.trim().length > 0)
    .map((m) => ({
      role: m.direction === "entrant" ? ("user" as const) : ("assistant" as const),
      content: m.contenu!,
    }));

  const messages: ChatCompletionMessageParam[] = [
    {
      role: "system",
      content:
        construireSystemPrompt(parametres, contactNom, contexte.googleCalendarConnecte && !contexte.commentairePublic, contexte.capacites) +
        (contexte.commentairePublic ? REGLES_COMMENTAIRE_PUBLIC : ""),
    },
    ...messagesHistorique,
  ];

  const outils: ChatCompletionTool[] = [
    ...(parametres.outil_prise_rdv_actif && contexte.googleCalendarConnecte && !contexte.commentairePublic ? OUTILS_RENDEZ_VOUS : []),
    ...(parametres.outil_transfert_humain_actif ? [OUTIL_TRANSFERT] : []),
  ];
  const outilsDisponibles = outils.length > 0 ? outils : undefined;
  const repondre = (texte: string): ReponseAssistant => ({ texte: adapterAuCanal(texte, contexte.capacites) });

  // Boucle d'appels d'outils : tant que le modèle demande un outil, on
  // l'exécute et on relance un tour avec le résultat, jusqu'à une réponse
  // texte finale (ou MAX_TOURS_OUTILS atteint, garde-fou contre une boucle).
  for (let tour = 0; tour < MAX_TOURS_OUTILS; tour++) {
    let completion;
    try {
      completion = await getOpenAIClient().chat.completions.create({
        model: MODEL,
        max_tokens: 500,
        messages,
        ...(outilsDisponibles ? { tools: outilsDisponibles } : {}),
      });
    } catch (erreur) {
      console.error("[assistant] Échec de l'appel OpenAI", {
        modele: MODEL,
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
      return repondre("Désolé, je ne peux pas répondre à cette demande. Un membre de l'équipe reviendra vers vous rapidement.");
    }

    const appelsOutils = choix?.message?.tool_calls;
    if (appelsOutils && appelsOutils.length > 0) {
      // Transfert à un humain : l'assistant s'arrête là, la phrase envoyée
      // au client est fixe.
      const transfert = appelsOutils.find((a) => a.type === "function" && a.function.name === NOM_OUTIL_TRANSFERT);
      if (transfert && transfert.type === "function") {
        return { texte: MESSAGE_TRANSFERT, transfert: lireTransfert(transfert.function.arguments) };
      }
      messages.push(choix.message);
      for (const appel of appelsOutils) {
        if (appel.type !== "function") continue;
        const resultat = await executerOutilRendezVous(appel.function.name, appel.function.arguments, {
          gestionnaireId: contexte.gestionnaireId,
          contactId: contexte.contactId,
        });
        messages.push({ role: "tool", tool_call_id: appel.id, content: resultat });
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
    return repondre(contenu || "Désolé, je n'ai pas bien compris. Pouvez-vous reformuler ?");
  }

  console.error("[assistant] Nombre maximal de tours d'outils atteint sans réponse finale.");
  return repondre(
    "Désolé, je rencontre une difficulté technique pour traiter votre demande. Un membre de l'équipe reviendra vers vous rapidement."
  );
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
