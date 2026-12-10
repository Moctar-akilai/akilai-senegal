import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { capacitesCanal } from "@/lib/canaux";
import { lireFiltres, motifRecherche, trierConversations, type ConversationListe } from "@/lib/canaux/boite";
import { estDansFenetre24h, FENETRE_SERVICE_CLIENT_MS } from "@/lib/whatsapp/envoi";
import { DELAI_REPONSE_PRIVEE_MS } from "@/lib/meta-social/commentaires";
import { ACTION_MESSAGE_MODELE, lireTarifs, tarifPour } from "@/lib/credits/credits";
import { paysDuNumero } from "@/lib/credits/credits-commun";
import { BoiteDeReception } from "./BoiteDeReception";
import type { CommentaireVue, ConversationDetail, MessageVue, ModeleEnvoyable, NoteVue } from "./types";

// ============================================================================
// Boîte de réception unifiée : toutes les conversations (un contact × un
// canal × un numéro), et la conversation choisie (?c=<id>).
// Lecture en service_role, toujours filtrée par le gestionnaire de la
// session ; écritures par /api/dashboard/write.
// ============================================================================

const NB_CONVERSATIONS_MAX = 200;
const NB_MESSAGES_MAX = 300;
const DUREE_URL_SIGNEE_S = 60 * 60;

type Params = Record<string, string | string[] | undefined>;

export default async function MessagesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const filtres = lireFiltres(params);
  const idChoisi = typeof params.c === "string" ? params.c : "";

  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  // --- Liste ------------------------------------------------------------------
  let requete = supabase
    .from("conversations")
    .select(
      "id, canal, contact_id, publication_id, statut, ia_active, ia_pause_raison, dernier_message_apercu, dernier_message_le, non_lus, etiquettes, contact:contacts(nom, telephone, nom_utilisateur)"
    )
    .eq("gestionnaire_id", user.id)
    .order("dernier_message_le", { ascending: false, nullsFirst: false })
    .limit(NB_CONVERSATIONS_MAX);
  if (filtres.canal) requete = requete.eq("canal", filtres.canal);
  if (filtres.statut) requete = requete.eq("statut", filtres.statut);
  if (filtres.pause) requete = requete.eq("ia_active", false);
  if (filtres.nonLus) requete = requete.gt("non_lus", 0);
  if (filtres.etiquette) requete = requete.contains("etiquettes", [filtres.etiquette]);

  let rechercheSansResultat = false;
  if (filtres.q) {
    // Nom ou numéro du contact, ou contenu d'un message (texte ou transcription).
    const motif = motifRecherche(filtres.q);
    const [{ data: contacts }, { data: messages }] = await Promise.all([
      supabase
        .from("contacts")
        .select("id")
        .eq("gestionnaire_id", user.id)
        .or(`nom.ilike.${motif},telephone.ilike.${motif},nom_utilisateur.ilike.${motif}`)
        .limit(200),
      supabase
        .from("messages")
        .select("conversation_id")
        .eq("gestionnaire_id", user.id)
        .or(`contenu.ilike.${motif},transcription.ilike.${motif}`)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);
    const idsContacts = (contacts ?? []).map((c) => c.id as string);
    const idsConversations = [...new Set((messages ?? []).map((m) => m.conversation_id as string))];
    const conditions = [
      idsContacts.length ? `contact_id.in.(${idsContacts.join(",")})` : null,
      idsConversations.length ? `id.in.(${idsConversations.join(",")})` : null,
    ].filter(Boolean);
    if (conditions.length) requete = requete.or(conditions.join(","));
    else rechercheSansResultat = true;
  }

  const [{ data: lignes }, { data: toutesEtiquettes }, { data: canaux }] = await Promise.all([
    rechercheSansResultat ? Promise.resolve({ data: [] }) : requete,
    supabase.from("conversations").select("etiquettes").eq("gestionnaire_id", user.id).neq("etiquettes", "{}").limit(500),
    supabase.from("conversations").select("canal").eq("gestionnaire_id", user.id).limit(500),
  ]);

  const conversations = trierConversations(
    ((lignes ?? []) as unknown as (ConversationListe & { contact: ConversationListe["contact"] | ConversationListe["contact"][] })[]).map(
      (c) => ({ ...c, contact: Array.isArray(c.contact) ? c.contact[0] ?? null : c.contact })
    )
  );
  const etiquettes = [...new Set((toutesEtiquettes ?? []).flatMap((c) => (c.etiquettes as string[]) ?? []))].sort((a, b) =>
    a.localeCompare(b, "fr")
  );
  const canauxPresents = [...new Set((canaux ?? []).map((c) => c.canal as string))];

  // --- Conversation choisie ---------------------------------------------------
  const detail = idChoisi ? await chargerConversation(supabase, user.id, idChoisi) : null;

  return (
    <BoiteDeReception
      gestionnaireId={user.id}
      conversations={conversations}
      filtres={filtres}
      etiquettesConnues={etiquettes}
      canaux={canauxPresents}
      detail={detail}
      idChoisi={idChoisi}
    />
  );
}

async function chargerConversation(
  supabase: ReturnType<typeof createServiceClient>,
  gestionnaireId: string,
  conversationId: string
): Promise<ConversationDetail | null> {
  const { data: conversation } = await supabase
    .from("conversations")
    .select(
      "id, canal, contact_id, channel_account_id, publication_id, publication_lien, statut, ia_active, ia_pause_raison, ia_pause_le, ia_reprise_prevue_le, dernier_entrant_le, non_lus, etiquettes"
    )
    .eq("id", conversationId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (!conversation) return null;

  const [{ data: contact }, { data: compte }, { data: messages }, { data: notes }, { data: commentaires }, { data: modeles }] = await Promise.all([
    supabase.from("contacts").select("id, nom, telephone, nom_utilisateur, consentement_marketing").eq("id", conversation.contact_id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    conversation.channel_account_id
      ? supabase
          .from("channel_accounts")
          .select("numero_e164, nom, statut")
          .eq("id", conversation.channel_account_id)
          .eq("gestionnaire_id", gestionnaireId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("messages")
      .select("id, direction, auteur, type, contenu, media_url, media_type, transcription, statut_livraison, importe, metadonnees, created_at")
      .eq("conversation_id", conversation.id)
      .eq("gestionnaire_id", gestionnaireId)
      .order("created_at", { ascending: false })
      .limit(NB_MESSAGES_MAX),
    supabase
      .from("notes_conversation")
      .select("id, contenu, created_at")
      .eq("conversation_id", conversation.id)
      .eq("gestionnaire_id", gestionnaireId)
      .order("created_at", { ascending: true }),
    conversation.publication_id
      ? supabase
          .from("comments")
          .select("id, texte, commentaire_le, reponse_publique_id, reponse_privee_le")
          .eq("conversation_id", conversation.id)
          .eq("gestionnaire_id", gestionnaireId)
          .order("commentaire_le", { ascending: true })
          .limit(100)
      : Promise.resolve({ data: [] }),
    conversation.canal === "whatsapp" && conversation.channel_account_id
      ? supabase
          .from("modeles_whatsapp")
          .select("id, nom, categorie, categorie_meta, corps, variables, entete, pied, boutons")
          .eq("gestionnaire_id", gestionnaireId)
          .eq("channel_account_id", conversation.channel_account_id)
          .eq("statut", "approuve")
          .neq("origine", "interne")
          .order("nom", { ascending: true })
      : Promise.resolve({ data: [] }),
  ]);

  // URL signées (1 h) des médias stockés chez AkilAI : vocaux dans
  // audios-whatsapp, images et documents dans medias-messages.
  const messagesVue: MessageVue[] = await Promise.all(
    [...(messages ?? [])].reverse().map(async (m) => {
      let mediaSigne: string | null = null;
      const chemin = m.media_url as string | null;
      if (chemin && !/^https?:\/\//.test(chemin) && ["audio", "image", "document"].includes(m.type)) {
        const bucket = m.type === "audio" ? "audios-whatsapp" : "medias-messages";
        const { data } = await supabase.storage.from(bucket).createSignedUrl(chemin, DUREE_URL_SIGNEE_S);
        mediaSigne = data?.signedUrl ?? null;
      }
      const meta = (m.metadonnees ?? {}) as Record<string, unknown>;
      return {
        id: m.id,
        direction: m.direction,
        auteur: m.auteur,
        type: m.type,
        contenu: m.contenu,
        transcription: m.transcription,
        mediaSigne,
        mediaType: m.media_type,
        nomFichier: typeof meta.nom_fichier === "string" ? meta.nom_fichier : null,
        source: typeof meta.source === "string" ? meta.source : null,
        nature: meta.modele
          ? "modele"
          : meta.reponse_privee
            ? "reponse_privee"
            : meta.reponse_publique
              ? "reponse_publique"
              : meta.commentaire
                ? "commentaire"
                : null,
        statutLivraison: m.statut_livraison,
        importe: m.importe,
        retire: meta.retire === true,
        date: m.created_at,
      };
    })
  );

  const capacites = capacitesCanal(conversation.canal);
  const filCommentaires = Boolean(conversation.publication_id);
  const avecFenetre = capacites.fenetreReponseMs !== null && !filCommentaires;
  const dansFenetre = !avecFenetre || estDansFenetre24h(conversation.dernier_entrant_le);
  const finFenetre =
    avecFenetre && conversation.dernier_entrant_le
      ? new Date(new Date(conversation.dernier_entrant_le).getTime() + FENETRE_SERVICE_CLIENT_MS).toISOString()
      : null;

  const tarifs = (modeles ?? []).length > 0 ? await lireTarifs(supabase, ACTION_MESSAGE_MODELE) : [];
  const pays = paysDuNumero((contact as { telephone?: string | null } | null)?.telephone ?? null);

  return {
    modeles: ((modeles ?? []) as (ModeleEnvoyable & { categorie_meta: ModeleEnvoyable["categorie"] | null })[]).map(
      ({ categorie_meta, ...m }) => {
        const categorie = categorie_meta ?? m.categorie;
        const tarif = tarifPour(tarifs, categorie, pays);
        return { ...m, categorie, credits: tarif ? Number(tarif.credits) : null };
      }
    ),
    consentementMarketing: ((contact as { consentement_marketing?: string } | null)?.consentement_marketing ??
      "inconnu") as ConversationDetail["consentementMarketing"],
    id: conversation.id,
    canal: conversation.canal,
    statut: conversation.statut,
    iaActive: conversation.ia_active,
    iaPauseRaison: conversation.ia_pause_raison,
    iaRepriseLe: conversation.ia_reprise_prevue_le,
    nonLus: conversation.non_lus,
    etiquettes: conversation.etiquettes ?? [],
    contact: {
      id: conversation.contact_id,
      nom: contact?.nom ?? (contact?.nom_utilisateur ? `@${contact.nom_utilisateur}` : null),
      telephone: contact?.telephone ?? null,
    },
    numeroEntreprise: (compte as { numero_e164: string | null } | null)?.numero_e164 ?? null,
    peutRepondre:
      Boolean(conversation.channel_account_id) &&
      (conversation.canal === "whatsapp" || (compte as { statut: string } | null)?.statut === "en_ligne"),
    dansFenetre,
    finFenetre,
    longueurMax: capacites.longueurMax,
    mediasSortants: capacites.mediasSortants,
    messages: messagesVue,
    notes: (notes ?? []) as NoteVue[],
    publication: conversation.publication_id ? { id: conversation.publication_id, lien: conversation.publication_lien } : null,
    commentaires: ((commentaires ?? []) as {
      id: string;
      texte: string | null;
      commentaire_le: string;
      reponse_publique_id: string | null;
      reponse_privee_le: string | null;
    }[]).map(
      (c): CommentaireVue => ({
        id: c.id,
        texte: c.texte,
        date: c.commentaire_le,
        reponduPubliquement: Boolean(c.reponse_publique_id),
        reponsePriveeEnvoyee: Boolean(c.reponse_privee_le),
        limitePrivee: new Date(new Date(c.commentaire_le).getTime() + DELAI_REPONSE_PRIVEE_MS).toISOString(),
      })
    ),
    compteNom: (compte as { nom: string | null } | null)?.nom ?? null,
  };
}
