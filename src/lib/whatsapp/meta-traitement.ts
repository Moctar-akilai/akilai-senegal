import type { SupabaseClient } from "@supabase/supabase-js";
import {
  enregistrerMessage,
  obtenirConversation,
  signalerMessageHumain,
  type Conversation,
} from "@/lib/canaux/conversations";
import { noterEchoMeta } from "./surveillance";

// ============================================================================
// Traitement des événements Meta de la coexistence (enregistrés par
// meta-reception.ts, réservés par traitement.ts). Aucun de ces traitements
// ne déclenche l'IA ni n'envoie de message.
//
// - echo       (smb_message_echoes) : message tapé par l'équipe du client dans
//                l'application WhatsApp Business → messages, sortant, auteur
//                « humain », dans la conversation du contact ; l'IA de cette
//                conversation se met en pause (passage de main) ;
// - historique (history) : historique importé une seule fois à la
//                connexion → messages marqués importe = true, dédoublonnés
//                par wamid ; refus du client (code 2593109) noté ;
// - contacts   (smb_app_state_sync) : contacts de l'application → contacts
//                créés (importe = true) ou nom complété ; une suppression
//                dans l'application ne supprime rien dans le CRM ;
// - compte     (account_update) : PARTNER_REMOVED / ACCOUNT_OFFBOARDED →
//                numéro marqué hors ligne et client prévenu.
//
// Le client est retrouvé par phone_number_id (ou à défaut waba_id) dans
// channel_accounts ; un WABA inconnu est ignoré (l'événement reste
// enregistré). Journaux : identifiants techniques seulement.
// ============================================================================

export type ResultatMeta = "echo" | "historique" | "contacts" | "compte" | "autre";

export class ErreurTraitementMeta extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "ErreurTraitementMeta";
  }
}

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === "object" && !Array.isArray(v) ? (v as Objet) : {});
const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const chaine = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

const TAILLE_LOT = 500;

export type CanalMeta = {
  id: string;
  gestionnaire_id: string;
  historique_progression: number | null;
  automatisation_id: string | null;
};

export async function trouverCanalMeta(
  supabase: SupabaseClient,
  ids: { phoneNumberId?: string | null; wabaId?: string | null }
): Promise<CanalMeta | null> {
  const colonnes = "id, gestionnaire_id, historique_progression, automatisation_id";
  for (const [colonne, valeur] of [
    ["phone_number_id", ids.phoneNumberId],
    ["waba_id", ids.wabaId],
  ] as const) {
    if (!valeur) continue;
    const { data, error } = await supabase
      .from("channel_accounts")
      .select(colonnes)
      .eq("canal", "whatsapp")
      .eq(colonne, valeur)
      .neq("statut", "deconnecte")
      .limit(1)
      .maybeSingle();
    if (error) throw new ErreurTraitementMeta("Lecture du numéro connecté impossible", error.code);
    if (data) return data as CanalMeta;
  }
  return null;
}

// Numéro WhatsApp Meta (chiffres seuls) → format des contacts (« +221… »).
export function telephoneDepuisMeta(numero: unknown): string | null {
  const chiffres = typeof numero === "string" ? numero.replace(/\D/g, "") : "";
  return chiffres.length >= 8 && chiffres.length <= 15 ? `+${chiffres}` : null;
}

function dateDepuisTimestamp(ts: unknown): string | null {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : null;
}

const LIBELLES_MEDIA: Record<string, string> = {
  image: "image",
  video: "vidéo",
  audio: "message vocal",
  document: "document",
  sticker: "autocollant",
  location: "position",
  contacts: "contact",
};

// Texte enregistré pour un message Meta (texte, légende, ou libellé du média).
export function contenuMessageMeta(message: Objet): string {
  const type = chaine(message.type) ?? "inconnu";
  if (type === "text") return chaine(objet(message.text).body) ?? "";
  const legende = chaine(objet(message[type]).caption);
  if (legende) return legende;
  if (type === "media_placeholder") return "(média)";
  return `(${LIBELLES_MEDIA[type] ?? type} envoyé depuis WhatsApp Business)`;
}

function statutLivraisonHistorique(statut: unknown): string | null {
  switch (statut) {
    case "delivered":
      return "livre";
    case "read":
    case "played":
      return "lu";
    case "sent":
      return "envoye";
    case "error":
      return "echec";
    case "pending":
      return "en_attente";
    default:
      return null;
  }
}

// Contacts d'un gestionnaire par téléphone ; les absents sont créés
// (importe = true pour ceux venus de l'application WhatsApp Business).
async function contactsParTelephone(
  supabase: SupabaseClient,
  gestionnaireId: string,
  demandes: Map<string, { nom?: string | null; premiere?: string | null; derniere?: string | null }>,
  importe: boolean
): Promise<Map<string, string>> {
  const telephones = [...demandes.keys()];
  const resultat = new Map<string, string>();

  const lire = async (lot: string[]) => {
    const { data, error } = await supabase
      .from("contacts")
      .select("id, telephone, nom")
      .eq("gestionnaire_id", gestionnaireId)
      .in("telephone", lot);
    if (error) throw new ErreurTraitementMeta("Lecture des contacts impossible", error.code);
    return (data ?? []) as { id: string; telephone: string; nom: string | null }[];
  };

  for (let i = 0; i < telephones.length; i += 200) {
    const lot = telephones.slice(i, i + 200);
    const existants = await lire(lot);
    for (const c of existants) resultat.set(c.telephone, c.id);

    // Nom complété seulement s'il est vide dans le CRM.
    for (const c of existants) {
      const nom = demandes.get(c.telephone)?.nom;
      if (nom && !c.nom) {
        const { error } = await supabase.from("contacts").update({ nom }).eq("id", c.id);
        if (error) console.error("[meta] Nom du contact non complété", { contact: c.id, code: error.code });
      }
    }

    const manquants = lot.filter((t) => !resultat.has(t));
    if (manquants.length === 0) continue;
    const maintenant = new Date().toISOString();
    const { error } = await supabase.from("contacts").upsert(
      manquants.map((telephone) => {
        const d = demandes.get(telephone) ?? {};
        return {
          gestionnaire_id: gestionnaireId,
          telephone,
          nom: d.nom ?? null,
          importe,
          premiere_interaction: d.premiere ?? maintenant,
          derniere_interaction: d.derniere ?? maintenant,
        };
      }),
      { onConflict: "gestionnaire_id,telephone", ignoreDuplicates: true }
    );
    if (error) throw new ErreurTraitementMeta("Création des contacts impossible", error.code);
    for (const c of await lire(manquants)) resultat.set(c.telephone, c.id);
  }
  return resultat;
}

// Messages importés (historique) : regroupés par conversation du contact sur
// ce numéro, dédoublonnés par identifiant fournisseur (wamid).
async function insererMessagesImportes(
  supabase: SupabaseClient,
  canal: CanalMeta,
  lignes: { contactId: string; direction: "entrant" | "sortant"; contenu: string; wamid: string; statut: string | null; date: string }[]
) {
  const conversations = new Map<string, Conversation>();
  for (const contactId of new Set(lignes.map((l) => l.contactId))) {
    conversations.set(
      contactId,
      await obtenirConversation(supabase, {
        gestionnaireId: canal.gestionnaire_id,
        contactId,
        canal: "whatsapp",
        channelAccountId: canal.id,
      })
    );
  }
  for (let i = 0; i < lignes.length; i += TAILLE_LOT) {
    const lot = lignes.slice(i, i + TAILLE_LOT).map((l) => ({
      conversation_id: conversations.get(l.contactId)!.id,
      gestionnaire_id: canal.gestionnaire_id,
      contact_id: l.contactId,
      canal: "whatsapp",
      direction: l.direction,
      auteur: l.direction === "entrant" ? "client" : "humain",
      type: "texte",
      contenu: l.contenu,
      identifiant_fournisseur: l.wamid,
      statut_livraison: l.statut,
      importe: true,
      metadonnees: { fournisseur: "meta", source: "historique" },
      created_at: l.date,
    }));
    const { error } = await supabase
      .from("messages")
      .upsert(lot, { onConflict: "identifiant_fournisseur", ignoreDuplicates: true });
    if (error) throw new ErreurTraitementMeta("Enregistrement des messages impossible", error.code);
  }
  // Récapitulatif des conversations (dernier message, dernier entrant), sans
  // compter l'historique comme non lu.
  for (const [contactId, conversation] of conversations) {
    const propres = lignes.filter((l) => l.contactId === contactId);
    const dernier = propres.reduce((a, b) => (b.date > a.date ? b : a));
    const entrants = propres.filter((l) => l.direction === "entrant").map((l) => l.date).sort();
    const { data: actuelle } = await supabase
      .from("conversations")
      .select("dernier_message_le, dernier_entrant_le")
      .eq("id", conversation.id)
      .maybeSingle();
    const a = (actuelle ?? {}) as { dernier_message_le?: string | null; dernier_entrant_le?: string | null };
    const maj: Objet = {};
    if (!a.dernier_message_le || new Date(dernier.date) > new Date(a.dernier_message_le)) {
      maj.dernier_message_le = dernier.date;
      maj.dernier_message_apercu = dernier.contenu.slice(0, 200);
    }
    const dernierEntrant = entrants[entrants.length - 1];
    if (dernierEntrant && (!a.dernier_entrant_le || new Date(dernierEntrant) > new Date(a.dernier_entrant_le))) {
      maj.dernier_entrant_le = dernierEntrant;
    }
    if (Object.keys(maj).length === 0) continue;
    const { error } = await supabase.from("conversations").update(maj).eq("id", conversation.id);
    if (error) console.error("[meta] Récapitulatif de conversation non mis à jour", { conversation: conversation.id, code: error.code });
  }
}

// --- Écho : message envoyé depuis l'application WhatsApp Business ------------

export async function traiterEchoMeta(evenementId: string, charge: Objet, supabase: SupabaseClient): Promise<ResultatMeta> {
  const metadata = objet(charge.metadata);
  const message = objet(charge.message);
  const wamid = chaine(message.id);
  const canal = await trouverCanalMeta(supabase, {
    phoneNumberId: chaine(metadata.phone_number_id),
    wabaId: chaine(charge.waba_id),
  });
  if (!canal) {
    console.info("[meta] Écho d'un WABA inconnu : ignoré", { evenement: evenementId });
    return "autre";
  }
  const telephone = telephoneDepuisMeta(message.to) ?? telephoneDepuisMeta(objet(liste(charge.contacts)[0]).wa_id);
  if (!wamid || !telephone) {
    // Destinataire identifié seulement par son identifiant Meta (BSUID) :
    // impossible de le rattacher à un contact du CRM.
    console.info("[meta] Écho sans numéro de destinataire : ignoré", { evenement: evenementId });
    return "autre";
  }

  const date = dateDepuisTimestamp(message.timestamp) ?? new Date().toISOString();
  const contacts = await contactsParTelephone(
    supabase,
    canal.gestionnaire_id,
    new Map([[telephone, { premiere: date, derniere: date }]]),
    false
  );
  const contactId = contacts.get(telephone);
  if (!contactId) throw new ErreurTraitementMeta("Contact introuvable pour l'écho");

  const conversation = await obtenirConversation(supabase, {
    gestionnaireId: canal.gestionnaire_id,
    contactId,
    canal: "whatsapp",
    channelAccountId: canal.id,
  });
  const { doublon } = await enregistrerMessage(supabase, conversation, {
    canal: "whatsapp",
    direction: "sortant",
    auteur: "humain",
    type: "texte",
    contenu: contenuMessageMeta(message),
    identifiantFournisseur: wamid,
    statutLivraison: "envoye",
    metadonnees: { fournisseur: "meta", source: "app_whatsapp_business" },
    date,
  });
  await noterEchoMeta(supabase, canal.id);
  // L'équipe du client répond elle-même : l'IA se met en pause sur cette
  // conversation (ou sa reprise est repoussée).
  if (!doublon) await signalerMessageHumain(supabase, conversation, canal.automatisation_id);
  const { error } = await supabase.from("contacts").update({ derniere_interaction: date }).eq("id", contactId);
  if (error) console.error("[meta] derniere_interaction non mise à jour", { contact: contactId, code: error.code });
  return "echo";
}

// --- Historique importé -------------------------------------------------------

export async function traiterHistoriqueMeta(
  evenementId: string,
  charge: Objet,
  supabase: SupabaseClient
): Promise<ResultatMeta> {
  const metadata = objet(charge.metadata);
  const canal = await trouverCanalMeta(supabase, {
    phoneNumberId: chaine(metadata.phone_number_id),
    wabaId: chaine(charge.waba_id),
  });
  if (!canal) {
    console.info("[meta] Historique d'un WABA inconnu : ignoré", { evenement: evenementId });
    return "autre";
  }
  const numeroEntreprise = (chaine(metadata.display_phone_number) ?? "").replace(/\D/g, "");

  let refuse = false;
  let progression: number | null = null;
  const demandesContacts = new Map<string, { premiere?: string | null; derniere?: string | null }>();
  const messages: { telephone: string; message: Objet }[] = [];

  for (const bloc of liste(charge.history)) {
    const b = objet(bloc);
    if (liste(b.errors).some((e) => objet(e).code === 2593109)) refuse = true;
    const p = Number(objet(b.metadata).progress);
    if (Number.isFinite(p)) progression = Math.max(progression ?? 0, Math.min(100, Math.max(0, Math.round(p))));

    for (const fil of liste(b.threads)) {
      const f = objet(fil);
      const telephone = telephoneDepuisMeta(objet(f.context).wa_id) ?? telephoneDepuisMeta(f.id);
      if (!telephone) continue; // utilisateur sans numéro (identifiant Meta seulement)
      for (const m of liste(f.messages)) {
        const message = objet(m);
        if (!chaine(message.id)) continue;
        const date = dateDepuisTimestamp(message.timestamp);
        const demande = demandesContacts.get(telephone) ?? {};
        if (date) {
          if (!demande.premiere || date < demande.premiere) demande.premiere = date;
          if (!demande.derniere || date > demande.derniere) demande.derniere = date;
        }
        demandesContacts.set(telephone, demande);
        messages.push({ telephone, message });
      }
    }
  }
  // Les webhooks « history » qui ne décrivent que le média d'un message déjà
  // reçu (message_echoes) n'ajoutent rien : le message est déjà enregistré.

  if (messages.length > 0) {
    const contacts = await contactsParTelephone(supabase, canal.gestionnaire_id, demandesContacts, true);
    const lignes: Parameters<typeof insererMessagesImportes>[2] = [];
    for (const { telephone, message } of messages) {
      const contactId = contacts.get(telephone);
      if (!contactId) continue;
      const depuisEntreprise = numeroEntreprise !== "" && String(message.from ?? "").replace(/\D/g, "") === numeroEntreprise;
      lignes.push({
        contactId,
        direction: depuisEntreprise ? "sortant" : "entrant",
        contenu: contenuMessageMeta(message),
        wamid: chaine(message.id)!,
        statut: depuisEntreprise ? statutLivraisonHistorique(objet(message.history_context).status) : "recu",
        date: dateDepuisTimestamp(message.timestamp) ?? new Date().toISOString(),
      });
    }
    if (lignes.length > 0) await insererMessagesImportes(supabase, canal, lignes);
  }

  const maj: Objet = {};
  if (refuse) maj.historique_statut = "refuse";
  else if (progression !== null) {
    const nouvelle = Math.max(progression, canal.historique_progression ?? 0);
    maj.historique_progression = nouvelle;
    maj.historique_statut = nouvelle >= 100 ? "termine" : "en_cours";
  }
  if (Object.keys(maj).length > 0) {
    const { error } = await supabase.from("channel_accounts").update(maj).eq("id", canal.id);
    if (error) throw new ErreurTraitementMeta("Avancement de l'historique non enregistré", error.code);
  }
  console.info("[meta] Historique importé", {
    evenement: evenementId,
    canal: canal.id,
    messages: messages.length,
    progression,
    refuse,
  });
  return "historique";
}

// --- Contacts de l'application ------------------------------------------------

export async function traiterContactsMeta(
  evenementId: string,
  charge: Objet,
  supabase: SupabaseClient
): Promise<ResultatMeta> {
  const metadata = objet(charge.metadata);
  const canal = await trouverCanalMeta(supabase, {
    phoneNumberId: chaine(metadata.phone_number_id),
    wabaId: chaine(charge.waba_id),
  });
  if (!canal) {
    console.info("[meta] Contacts d'un WABA inconnu : ignorés", { evenement: evenementId });
    return "autre";
  }
  const demandes = new Map<string, { nom?: string | null }>();
  for (const element of liste(charge.state_sync)) {
    const e = objet(element);
    if (e.type !== "contact" || e.action !== "add") continue; // « remove » : rien n'est supprimé du CRM
    const contact = objet(e.contact);
    const telephone = telephoneDepuisMeta(contact.phone_number);
    if (!telephone) continue;
    demandes.set(telephone, { nom: chaine(contact.full_name) ?? chaine(contact.first_name) });
  }
  if (demandes.size > 0) await contactsParTelephone(supabase, canal.gestionnaire_id, demandes, true);
  console.info("[meta] Contacts synchronisés", { evenement: evenementId, canal: canal.id, nombre: demandes.size });
  return "contacts";
}

// --- Changement de compte -----------------------------------------------------

const RAISONS_DECONNEXION: Record<string, string> = {
  PRIMARY_INACTIVITY: "l'application WhatsApp Business n'a pas été ouverte depuis environ 14 jours",
  COMPANION_INACTIVITY: "un appareil lié est resté inactif environ 30 jours",
  CHANGE_NUMBER: "le numéro a été changé",
  USER_RE_REGISTERED: "le compte a été réinstallé sur un autre téléphone",
  BUSINESS_DOWNGRADE: "le numéro est passé sur l'application WhatsApp classique",
  ACCOUNT_DISCONNECTED: "le compte a été déconnecté",
};

export async function traiterCompteMeta(evenementId: string, charge: Objet, supabase: SupabaseClient): Promise<ResultatMeta> {
  const evenement = chaine(charge.event);
  if (evenement !== "PARTNER_REMOVED" && evenement !== "ACCOUNT_OFFBOARDED") return "compte";
  const canal = await trouverCanalMeta(supabase, { wabaId: chaine(charge.waba_id) });
  if (!canal) {
    console.info("[meta] Changement de compte d'un WABA inconnu : ignoré", { evenement: evenementId });
    return "autre";
  }
  const raison = RAISONS_DECONNEXION[chaine(objet(charge.disconnection_info).reason) ?? ""];
  const message = `WhatsApp Business s'est déconnecté d'AkilAI${raison ? ` : ${raison}` : ""}. Vos clients ne reçoivent plus de réponse automatique : reconnectez votre WhatsApp depuis Paramètres.`;
  // Meta a retiré tous les partenaires du WABA, Twilio compris : le Sender
  // Twilio devra être réenregistré à la prochaine connexion (connexion.ts).
  const { error } = await supabase
    .from("channel_accounts")
    .update({
      statut: "hors_ligne",
      derniere_erreur: message,
      meta_deconnecte_le: new Date().toISOString(),
      sender_a_reenregistrer: true,
    })
    .eq("id", canal.id);
  if (error) throw new ErreurTraitementMeta("Mise à jour du numéro impossible", error.code);
  const { error: erreurNotif } = await supabase.from("notifications").insert({
    gestionnaire_id: canal.gestionnaire_id,
    type: "whatsapp_erreur",
    titre: "WhatsApp déconnecté",
    message,
    lien: "/dashboard/parametres#whatsapp",
  });
  if (erreurNotif) console.error("[meta] Notification non créée", { canal: canal.id, code: erreurNotif.code });
  console.info("[meta] Numéro déconnecté par Meta", { evenement: evenementId, canal: canal.id });
  return "compte";
}

export async function traiterEvenementMeta(
  evenement: { id: string; type_evenement: string; charge_utile: unknown },
  supabase: SupabaseClient
): Promise<ResultatMeta> {
  const charge = objet(evenement.charge_utile);
  switch (evenement.type_evenement) {
    case "echo":
      return traiterEchoMeta(evenement.id, charge, supabase);
    case "historique":
      return traiterHistoriqueMeta(evenement.id, charge, supabase);
    case "contacts":
      return traiterContactsMeta(evenement.id, charge, supabase);
    case "compte":
      return traiterCompteMeta(evenement.id, charge, supabase);
    default:
      return "autre";
  }
}
