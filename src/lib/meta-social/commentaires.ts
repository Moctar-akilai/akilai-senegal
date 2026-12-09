import type { SupabaseClient } from "@supabase/supabase-js";
import { enregistrerMessage, lireConversation, signalerMessageHumain } from "@/lib/canaux/conversations";
import type { AuteurMessageSortant } from "@/lib/whatsapp/envoi";
import { ErreurGraph } from "./graph";
import { envoyerReponsePrivee, ErreurEnvoiSocial, lireCompteSocial, publierReponsePublique, type DependancesEnvoiSocial } from "./envoi";

// ============================================================================
// Commentaires Facebook et Instagram (table comments, migration 028).
// Organisation : un commentaire = une ligne comments + un message entrant
// dans la conversation de la publication pour son auteur (une conversation
// par publication et par auteur, conversations.publication_id).
//
// - Réponse publique : sous le commentaire, enregistrée comme message sortant
//   de la conversation (identifiant « commentaire:<id> », ce qui permet de
//   reconnaître le webhook de notre propre réponse).
// - Réponse privée : UNE seule par commentaire, dans les 7 jours (Meta).
//   Réservée en base avant l'envoi (reponse_privee_le, mise à jour
//   conditionnelle), confirmée par reponse_privee_id ; un déclencheur refuse
//   toute modification d'une réponse confirmée, une contrainte refuse une
//   réponse au-delà de 7 jours. Si l'envoi échoue, la réservation est levée.
// ============================================================================

export const DELAI_REPONSE_PRIVEE_MS = 7 * 24 * 60 * 60 * 1000;

export class ErreurCommentaire extends Error {
  constructor(message: string, public statut = 400) {
    super(message);
    this.name = "ErreurCommentaire";
  }
}

export type Commentaire = {
  id: string;
  gestionnaire_id: string;
  channel_account_id: string;
  conversation_id: string;
  contact_id: string;
  canal: "facebook" | "instagram";
  commentaire_id: string;
  publication_id: string;
  texte: string | null;
  commentaire_le: string;
  reponse_publique_id: string | null;
  reponse_privee_le: string | null;
  reponse_privee_id: string | null;
};

export const COLONNES_COMMENTAIRE =
  "id, gestionnaire_id, channel_account_id, conversation_id, contact_id, canal, commentaire_id, publication_id, texte, commentaire_le, reponse_publique_id, reponse_privee_le, reponse_privee_id";

export function reponsePriveePossible(c: Pick<Commentaire, "reponse_privee_le" | "commentaire_le">, maintenant = new Date()) {
  return !c.reponse_privee_le && maintenant.getTime() - new Date(c.commentaire_le).getTime() < DELAI_REPONSE_PRIVEE_MS;
}

async function lireCommentaire(supabase: SupabaseClient, gestionnaireId: string, commentaireId: string) {
  const { data, error } = await supabase
    .from("comments")
    .select(COLONNES_COMMENTAIRE)
    .eq("id", commentaireId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (error) throw new ErreurCommentaire("Lecture du commentaire impossible.", 500);
  if (!data) throw new ErreurCommentaire("Commentaire introuvable.", 404);
  return data as Commentaire;
}

async function compteEnLigne(supabase: SupabaseClient, commentaire: Commentaire) {
  const compte = await lireCompteSocial(supabase, commentaire.channel_account_id);
  if (!compte || compte.gestionnaire_id !== commentaire.gestionnaire_id) throw new ErreurCommentaire("Compte introuvable.", 404);
  if (compte.statut !== "en_ligne") {
    throw new ErreurCommentaire(
      compte.statut === "a_reconnecter"
        ? "Facebook & Instagram doivent être reconnectés dans les Paramètres."
        : "Ce compte n'est plus connecté.",
      409
    );
  }
  return compte;
}

function messageErreurMeta(erreur: unknown) {
  if (erreur instanceof ErreurCommentaire) return erreur;
  if (erreur instanceof ErreurEnvoiSocial) return new ErreurCommentaire(erreur.message, 409);
  if (erreur instanceof ErreurGraph) {
    return new ErreurCommentaire(
      erreur.jetonInvalide
        ? "Facebook & Instagram doivent être reconnectés dans les Paramètres."
        : `Meta a refusé l'envoi (code ${erreur.code ?? erreur.statut}).`,
      502
    );
  }
  return new ErreurCommentaire("Envoi impossible.", 500);
}

// Réponse publique (dashboard ou assistant).
export async function repondrePubliquement(
  supabase: SupabaseClient,
  commentaire: Commentaire,
  texte: string,
  auteur: AuteurMessageSortant,
  deps: DependancesEnvoiSocial & { metadonnees?: Record<string, unknown> } = {}
) {
  const corps = texte.trim();
  if (!corps) throw new ErreurCommentaire("Le message est vide.");
  const compte = await compteEnLigne(supabase, commentaire);
  const conversation = await lireConversation(supabase, commentaire.conversation_id);
  const { id: messageId } = await enregistrerMessage(supabase, conversation, {
    canal: conversation.canal,
    direction: "sortant",
    auteur,
    type: "texte",
    contenu: corps,
    statutLivraison: "en_attente",
    metadonnees: { fournisseur: "meta", reponse_publique: true, commentaire_id: commentaire.commentaire_id, ...(deps.metadonnees ?? {}) },
  });
  if (!messageId) throw new ErreurCommentaire("Enregistrement de la réponse impossible.", 500);

  let idReponse: string;
  try {
    idReponse = await publierReponsePublique(supabase, compte, commentaire.commentaire_id, corps, deps);
  } catch (erreur) {
    await supabase.from("messages").update({ statut_livraison: "echec", erreur_livraison: erreur instanceof ErreurGraph ? String(erreur.code) : "envoi" }).eq("id", messageId);
    throw messageErreurMeta(erreur);
  }
  await supabase
    .from("messages")
    .update({ identifiant_fournisseur: `commentaire:${idReponse}`, statut_livraison: "envoye" })
    .eq("id", messageId);
  await supabase
    .from("comments")
    .update({ reponse_publique_id: idReponse, reponse_publique_le: new Date().toISOString() })
    .eq("id", commentaire.id);
  return { messageId, idReponse };
}

// Réponse privée (dashboard) : une seule, dans les 7 jours.
export async function repondreEnPrive(
  supabase: SupabaseClient,
  gestionnaireId: string,
  commentaireId: string,
  texte: string,
  deps: DependancesEnvoiSocial = {}
) {
  const corps = texte.trim();
  if (!corps) throw new ErreurCommentaire("Le message est vide.");
  const commentaire = await lireCommentaire(supabase, gestionnaireId, commentaireId);
  const maintenant = deps.maintenant?.() ?? new Date();
  if (commentaire.reponse_privee_le) throw new ErreurCommentaire("Une réponse privée a déjà été envoyée pour ce commentaire.", 409);
  if (!reponsePriveePossible(commentaire, maintenant)) {
    throw new ErreurCommentaire("Ce commentaire a plus de 7 jours : la réponse privée n'est plus possible.", 409);
  }
  const compte = await compteEnLigne(supabase, commentaire);

  // Réservation : un seul envoi possible, même en cas de double clic.
  const { data: reservee, error: erreurReservation } = await supabase
    .from("comments")
    .update({ reponse_privee_le: maintenant.toISOString() })
    .eq("id", commentaire.id)
    .is("reponse_privee_le", null)
    .select("id");
  if (erreurReservation) {
    throw new ErreurCommentaire(
      erreurReservation.code === "23514"
        ? "Ce commentaire a plus de 7 jours : la réponse privée n'est plus possible."
        : "Réservation de la réponse privée impossible.",
      erreurReservation.code === "23514" ? 409 : 500
    );
  }
  if (((reservee ?? []) as unknown[]).length === 0) {
    throw new ErreurCommentaire("Une réponse privée a déjà été envoyée pour ce commentaire.", 409);
  }

  let envoi: { identifiant: string | null };
  try {
    envoi = await envoyerReponsePrivee(supabase, compte, commentaire.commentaire_id, corps, deps);
  } catch (erreur) {
    await supabase.from("comments").update({ reponse_privee_le: null }).eq("id", commentaire.id).is("reponse_privee_id", null);
    throw messageErreurMeta(erreur);
  }

  await supabase
    .from("comments")
    .update({ reponse_privee_id: envoi.identifiant ?? `envoye:${maintenant.getTime()}` })
    .eq("id", commentaire.id);

  const conversation = await lireConversation(supabase, commentaire.conversation_id);
  await enregistrerMessage(supabase, conversation, {
    canal: conversation.canal,
    direction: "sortant",
    auteur: "humain",
    type: "texte",
    contenu: corps,
    identifiantFournisseur: envoi.identifiant,
    statutLivraison: "envoye",
    metadonnees: { fournisseur: "meta", reponse_privee: true, commentaire_id: commentaire.commentaire_id, source: "dashboard" },
  });
  // Humain aux commandes : même pause que pour un écho.
  await signalerMessageHumain(supabase, conversation, compte.automatisation_id, maintenant);
  await supabase.from("conversations").update({ non_lus: 0 }).eq("id", conversation.id);
  return { identifiant: envoi.identifiant };
}

// Réponse publique depuis le dashboard : humain aux commandes (pause de l'IA
// comme pour un écho).
export async function repondrePubliquementDepuisDashboard(
  supabase: SupabaseClient,
  gestionnaireId: string,
  commentaireId: string,
  texte: string,
  deps: DependancesEnvoiSocial = {}
) {
  // Plusieurs réponses publiques restent possibles (Meta l'autorise).
  const commentaire = await lireCommentaire(supabase, gestionnaireId, commentaireId);
  const r = await repondrePubliquement(supabase, commentaire, texte, "humain", { ...deps, metadonnees: { source: "dashboard" } });
  const conversation = await lireConversation(supabase, commentaire.conversation_id);
  const compte = await lireCompteSocial(supabase, commentaire.channel_account_id);
  await signalerMessageHumain(supabase, conversation, compte?.automatisation_id);
  await supabase.from("conversations").update({ non_lus: 0 }).eq("id", conversation.id);
  return r;
}
