import type { SupabaseClient } from "@supabase/supabase-js";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { enregistrerMessage, lireConversation } from "@/lib/canaux/conversations";
import { estDansFenetre24h, type AuteurMessageSortant } from "@/lib/whatsapp/envoi";
import { appelGraph, ErreurGraph, type Requete } from "./graph";
import { COLONNES_COMPTE_SOCIAL, marquerAReconnecter, type CompteSocial } from "./connexion";

// ============================================================================
// Envois Facebook et Instagram (app AkilAI Social), point de passage unique :
// - messages Messenger / Instagram Direct : POST /{page-id}/messages ou
//   /{ig-id}/messages (jeton de Page), messaging_type RESPONSE, refusés hors
//   de la fenêtre de 24 h (dernier_entrant_le de la conversation) ;
// - réponse publique à un commentaire : POST /{commentaire}/comments
//   (Facebook) ou /{commentaire}/replies (Instagram) ;
// - réponse privée à un commentaire : POST /{page|ig}/messages avec
//   recipient.comment_id (une seule, dans les 7 jours : réservée en base
//   avant l'envoi, voir commentaires.ts).
// Chaque envoi est tracé dans messages AVANT l'appel (en_attente), puis
// complété (identifiant Meta, envoye) ou marqué en échec. Un jeton refusé
// (code 190) fait passer le compte « à reconnecter ».
// ============================================================================

export class ErreurEnvoiSocial extends Error {
  constructor(message: string, public code: "hors_fenetre" | "compte_indisponible" | "refuse") {
    super(message);
    this.name = "ErreurEnvoiSocial";
  }
}

// Longueur maximale d'un texte (Messenger : 2 000 ; Instagram : moins de
// 1 000 caractères).
const LONGUEUR_MAX: Record<string, number> = { messenger: 2000, instagram: 1000 };

export function couperTexte(texte: string, canal: string) {
  const max = LONGUEUR_MAX[canal] ?? 2000;
  return texte.length > max ? `${texte.slice(0, max - 1)}…` : texte;
}

export type DependancesEnvoiSocial = { requete?: Requete; maintenant?: () => Date };

export async function lireCompteSocial(supabase: SupabaseClient, channelAccountId: string) {
  const { data, error } = await supabase
    .from("channel_accounts")
    .select(COLONNES_COMPTE_SOCIAL)
    .eq("id", channelAccountId)
    .in("canal", ["facebook", "instagram"])
    .maybeSingle();
  if (error) throw new Error(`Lecture du compte Meta impossible (${error.code ?? "?"})`);
  return data as CompteSocial | null;
}

function jetonDuCompte(compte: CompteSocial | null) {
  if (!compte || compte.statut !== "en_ligne" || !compte.jeton_chiffre) {
    throw new ErreurEnvoiSocial(
      compte?.statut === "a_reconnecter"
        ? "Facebook & Instagram doivent être reconnectés dans les Paramètres."
        : "Ce compte n'est plus connecté.",
      "compte_indisponible"
    );
  }
  return dechiffrerCleApi(compte.jeton_chiffre);
}

// Identifiant de l'expéditeur côté Meta : la Page (Messenger) ou le compte
// Instagram.
function expediteur(compte: CompteSocial) {
  return compte.canal === "instagram" ? compte.ig_user_id! : compte.page_id;
}

async function appelProtege<T>(supabase: SupabaseClient, compte: CompteSocial, appel: (jeton: string) => Promise<T>) {
  const jeton = jetonDuCompte(compte);
  try {
    return await appel(jeton);
  } catch (erreur) {
    if (erreur instanceof ErreurGraph && erreur.jetonInvalide) await marquerAReconnecter(supabase, compte);
    throw erreur;
  }
}

export type MediaSocial = { chemin: string; url: string; type: "image" | "document"; typeMime: string; nomFichier?: string | null };

export type DemandeMessageSocial = {
  supabase: SupabaseClient;
  conversationId: string;
  // Identifiant du contact chez Meta (PSID ou IGSID).
  destinataire: string;
  corps: string;
  auteur: AuteurMessageSortant;
  media?: MediaSocial;
  metadonnees?: Record<string, unknown>;
};

// Message Messenger ou Instagram Direct, dans la fenêtre de 24 h.
export async function envoyerMessageSocial(demande: DemandeMessageSocial, deps: DependancesEnvoiSocial = {}) {
  const { supabase } = demande;
  const maintenant = deps.maintenant ?? (() => new Date());
  const conversation = await lireConversation(supabase, demande.conversationId);
  if (!estDansFenetre24h(conversation.dernier_entrant_le, maintenant())) {
    throw new ErreurEnvoiSocial("Le client n'a pas écrit depuis plus de 24 h : réponse impossible.", "hors_fenetre");
  }
  if (!conversation.channel_account_id) throw new ErreurEnvoiSocial("Compte de la conversation inconnu.", "compte_indisponible");
  const compte = await lireCompteSocial(supabase, conversation.channel_account_id);
  jetonDuCompte(compte);
  const corps = couperTexte(demande.corps, conversation.canal);

  const { id: messageId } = await enregistrerMessage(supabase, conversation, {
    canal: conversation.canal,
    direction: "sortant",
    auteur: demande.auteur,
    type: demande.media?.type ?? "texte",
    contenu: corps || null,
    mediaUrl: demande.media?.chemin ?? null,
    mediaType: demande.media?.typeMime ?? null,
    statutLivraison: "en_attente",
    metadonnees: { fournisseur: "meta", ...(demande.metadonnees ?? {}), ...(demande.media?.nomFichier ? { nom_fichier: demande.media.nomFichier } : {}) },
    date: maintenant().toISOString(),
  });
  if (!messageId) throw new Error("Enregistrement du message sortant impossible");

  const envoyerUn = (jeton: string, message: Record<string, unknown>) =>
    appelGraph<{ message_id?: string }>(`${encodeURIComponent(expediteur(compte!))}/messages`, {
      methode: "POST",
      jeton,
      corps: {
        recipient: { id: demande.destinataire },
        ...(compte!.canal === "facebook" ? { messaging_type: "RESPONSE" } : {}),
        message,
      },
      requete: deps.requete,
    });

  let identifiant: string | null = null;
  try {
    identifiant = await appelProtege(supabase, compte!, async (jeton) => {
      // Média puis texte : Messenger et Instagram n'acceptent pas les deux
      // dans le même message.
      let dernier: string | null = null;
      if (demande.media) {
        const r = await envoyerUn(jeton, {
          attachment: { type: demande.media.type === "image" ? "image" : "file", payload: { url: demande.media.url, is_reusable: false } },
        });
        dernier = r.message_id ?? null;
      }
      if (corps) {
        const r = await envoyerUn(jeton, { text: corps });
        dernier = r.message_id ?? dernier;
      }
      return dernier;
    });
  } catch (erreur) {
    const code = erreur instanceof ErreurGraph ? String(erreur.code ?? erreur.statut) : erreur instanceof Error ? erreur.name : "inconnue";
    await supabase.from("messages").update({ statut_livraison: "echec", erreur_livraison: code }).eq("id", messageId);
    throw new ErreurEnvoiSocial(`Envoi refusé par Meta (code ${code}).`, "refuse");
  }

  const { error } = await supabase
    .from("messages")
    .update({ identifiant_fournisseur: identifiant, statut_livraison: "envoye" })
    .eq("id", messageId);
  if (error) console.error("[meta-social] Identifiant du message non enregistré", { message_id: messageId, code: error.code });
  return { messageId, identifiantFournisseur: identifiant ?? "" };
}

// Réponse publique sous un commentaire. Renvoie l'identifiant du commentaire
// créé.
export async function publierReponsePublique(
  supabase: SupabaseClient,
  compte: CompteSocial,
  commentaireId: string,
  texte: string,
  deps: DependancesEnvoiSocial = {}
) {
  const chemin = compte.canal === "instagram" ? `${encodeURIComponent(commentaireId)}/replies` : `${encodeURIComponent(commentaireId)}/comments`;
  const r = await appelProtege(supabase, compte, (jeton) =>
    appelGraph<{ id?: string }>(chemin, { methode: "POST", jeton, corps: { message: texte }, requete: deps.requete })
  );
  if (!r.id) throw new ErreurEnvoiSocial("Meta n'a pas confirmé la réponse.", "refuse");
  return r.id;
}

// Réponse privée (Messenger / Direct) à un commentaire.
export async function envoyerReponsePrivee(
  supabase: SupabaseClient,
  compte: CompteSocial,
  commentaireId: string,
  texte: string,
  deps: DependancesEnvoiSocial = {}
) {
  const r = await appelProtege(supabase, compte, (jeton) =>
    appelGraph<{ message_id?: string; recipient_id?: string }>(`${encodeURIComponent(expediteur(compte))}/messages`, {
      methode: "POST",
      jeton,
      corps: { recipient: { comment_id: commentaireId }, message: { text: texte } },
      requete: deps.requete,
    })
  );
  return { identifiant: r.message_id ?? null, destinataire: r.recipient_id ?? null };
}

// Profil d'un contact (nom, photo), au mieux : jamais bloquant.
export async function lireProfilContact(
  compte: CompteSocial,
  identifiant: string,
  deps: DependancesEnvoiSocial = {}
): Promise<{ nom: string | null; nomUtilisateur: string | null; photo: string | null }> {
  try {
    if (!compte.jeton_chiffre) return { nom: null, nomUtilisateur: null, photo: null };
    const jeton = dechiffrerCleApi(compte.jeton_chiffre);
    const champs = compte.canal === "instagram" ? "name,username,profile_pic" : "first_name,last_name,profile_pic";
    const p = await appelGraph<Record<string, string | undefined>>(encodeURIComponent(identifiant), {
      jeton,
      query: { fields: champs },
      requete: deps.requete,
    });
    const nom = p.name ?? ([p.first_name, p.last_name].filter(Boolean).join(" ") || null);
    return { nom: nom || p.username || null, nomUtilisateur: p.username ?? null, photo: p.profile_pic ?? null };
  } catch (erreur) {
    console.info("[meta-social] Profil du contact non disponible", { code: erreur instanceof ErreurGraph ? erreur.code : undefined });
    return { nom: null, nomUtilisateur: null, photo: null };
  }
}
