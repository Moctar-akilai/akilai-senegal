import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { urlRappelStatut } from "./envoi";
import type { NumeroVerifie } from "./meta-inscription";
import { DELAI_SYNCHRO_MS } from "./meta-coexistence";
import {
  chercherSousCompteParNom,
  creerSousCompteTwilio,
  ErreurTwilio,
  noterWabaSousCompte,
  obtenirSousCompte,
  wabaDepuisErreur63102,
  wabaDuSousCompte,
} from "./sous-comptes";
import {
  creerClientSenders,
  messageErreurSender,
  raisonHorsLigne,
  statutChannelDepuisSender,
  type ClientSenders,
  type SenderTwilio,
  type StatutChannel,
} from "./twilio-senders";
import { variantesNumeroWhatsApp } from "./twilio";

// ============================================================================
// Connexion d'un numéro WhatsApp Business client (après l'Embedded Signup).
//
// Parcours, rejouable sans doublon (channel_accounts.etape) :
//   verifie     → numéro vérifié auprès de Meta, ligne channel_accounts créée
//   sous_compte → sous-compte Twilio du WABA du numéro obtenu (créé s'il
//                 manquait : Twilio n'accepte qu'un WABA par sous-compte)
//   sender      → Sender créé (ou retrouvé) dans ce sous-compte
//   termine     → numéro rattaché à l'assistant choisi
// Ensuite, le statut du Sender est suivi jusqu'à « en ligne » par le job
// pg_cron de reprise (/api/whatsapp/reprise → suivreConnexionsEnCours).
//
// Déconnexion depuis l'application WhatsApp Business (account_update
// PARTNER_REMOVED, meta-traitement.ts) : Meta retire tous les partenaires du
// WABA, Twilio compris, mais le Sender reste ONLINE chez Twilio et ne reçoit
// plus rien. La ligne passe hors_ligne avec sender_a_reenregistrer ; à la
// reconnexion suivante (nouvel Embedded Signup), le Sender est supprimé puis
// recréé dans le même sous-compte (doc Senders : « Delete a Sender », puis
// création avec configuration.waba_id), et suivi jusqu'à ONLINE.
// Journaux : identifiants techniques uniquement, jamais le numéro.
// ============================================================================

// Numéros qui ne peuvent jamais être connectés par un client : numéro
// d'AkilAI (compte principal), Carnéo (autre application), sandbox Twilio.
export const NUMEROS_RESERVES = ["+33758734484", "+221781004811", "+14155238886"];

export const MAX_TENTATIVES_CONNEXION = 3;
const DELAI_MAX_ENREGISTREMENT_MS = 3 * 24 * 60 * 60 * 1000;

export class ErreurConnexion extends Error {
  constructor(message: string, public statutHttp = 400) {
    super(message);
    this.name = "ErreurConnexion";
  }
}

export type LigneChannel = {
  id: string;
  gestionnaire_id: string;
  statut: string;
  etape: "verifie" | "sous_compte" | "sender" | "termine";
  numero_e164: string;
  waba_id: string;
  phone_number_id: string | null;
  twilio_sous_compte_sid: string | null;
  twilio_sender_sid: string | null;
  automatisation_id: string | null;
  tentatives: number;
  created_at: string;
  meta_connecte_le: string | null;
  sender_a_reenregistrer: boolean;
};

const COLONNES =
  "id, gestionnaire_id, statut, etape, numero_e164, waba_id, phone_number_id, twilio_sous_compte_sid, twilio_sender_sid, automatisation_id, tentatives, created_at, meta_connecte_le, sender_a_reenregistrer";

export type DependancesConnexion = {
  supabase: SupabaseClient;
  senders: ClientSenders;
  chercherSousCompteParNom: (nom: string) => Promise<string | null>;
  creerSousCompte: (nom: string) => Promise<string>;
  maintenant: () => Date;
};

export function dependancesConnexionParDefaut(supabase?: SupabaseClient): DependancesConnexion {
  return {
    supabase: supabase ?? createServiceClient(),
    senders: creerClientSenders(),
    chercherSousCompteParNom,
    creerSousCompte: creerSousCompteTwilio,
    maintenant: () => new Date(),
  };
}

export function urlWebhookEntrant(): string {
  const base =
    process.env.APP_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined);
  if (!base) throw new ErreurConnexion("APP_URL non configurée sur le serveur.", 500);
  return `${base.replace(/\/$/, "")}/api/whatsapp/webhook`;
}

// --- 1. Enregistrement du numéro vérifié ---------------------------------------

export async function enregistrerNumeroVerifie(
  supabase: SupabaseClient,
  gestionnaireId: string,
  verifie: NumeroVerifie,
  automatisationId: string
): Promise<string> {
  if (NUMEROS_RESERVES.includes(verifie.numeroE164)) {
    throw new ErreurConnexion("Ce numéro ne peut pas être connecté depuis un compte client.", 409);
  }

  // L'assistant choisi doit appartenir au gestionnaire.
  const { data: assistant, error: erreurAssistant } = await supabase
    .from("automatisations")
    .select("id")
    .eq("id", automatisationId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (erreurAssistant) throw new ErreurConnexion("Lecture de l'assistant impossible.", 500);
  if (!assistant) throw new ErreurConnexion("Assistant introuvable.", 404);

  // Un numéro n'appartient qu'à un seul gestionnaire.
  const { data: existant, error: erreurLecture } = await supabase
    .from("channel_accounts")
    .select(
      "id, gestionnaire_id, meta_connecte_le, meta_deconnecte_le, meta_synchro_limite_le, synchro_contacts_le, synchro_historique_le"
    )
    .eq("canal", "whatsapp")
    .eq("numero_e164", verifie.numeroE164)
    .maybeSingle();
  if (erreurLecture) throw new ErreurConnexion("Lecture des numéros connectés impossible.", 500);
  if (existant && existant.gestionnaire_id !== gestionnaireId) {
    throw new ErreurConnexion("Ce numéro est déjà connecté à un autre compte AkilAI.", 409);
  }

  const { data: autreAssistant, error: erreurRoutage } = await supabase
    .from("automatisations")
    .select("id, gestionnaire_id")
    .in("numero_whatsapp", variantesNumeroWhatsApp(verifie.numeroE164))
    .neq("gestionnaire_id", gestionnaireId)
    .limit(1)
    .maybeSingle();
  if (erreurRoutage) throw new ErreurConnexion("Lecture des assistants impossible.", 500);
  if (autreAssistant) throw new ErreurConnexion("Ce numéro est déjà utilisé par un autre compte AkilAI.", 409);

  // Chaque connexion réussie fait repartir la date de connexion et le délai
  // de 24 h de la synchronisation (coexistence) depuis maintenant.
  const maintenant = new Date();
  const valeurs: Record<string, unknown> = {
    gestionnaire_id: gestionnaireId,
    canal: "whatsapp",
    fournisseur: "twilio",
    statut: "en_cours",
    mode: verifie.mode,
    numero_e164: verifie.numeroE164,
    waba_id: verifie.wabaId,
    phone_number_id: verifie.phoneNumberId,
    automatisation_id: automatisationId,
    derniere_erreur: null,
    tentatives: 0,
    meta_connecte_le: maintenant.toISOString(),
    meta_synchro_limite_le:
      verifie.mode === "coexistence" ? new Date(maintenant.getTime() + DELAI_SYNCHRO_MS).toISOString() : null,
  };

  if (existant) {
    // Reconnexion du même numéro : on garde sous-compte et Sender déjà
    // obtenus (la reprise repart de l'étape atteinte), sauf après une
    // déconnexion Meta (sender_a_reenregistrer, traité par poursuivreConnexion).
    // Meta n'autorise chaque synchronisation qu'une fois par inscription : elle
    // redevient possible (et nécessaire) après une déconnexion, ou si la
    // précédente n'a pas abouti dans son délai (le client a dû se déconnecter).
    if (doitRefaireSynchro(existant, maintenant)) Object.assign(valeurs, SYNCHRO_REMISE_A_ZERO);
    const { error } = await supabase.from("channel_accounts").update(valeurs).eq("id", existant.id);
    if (error) throw new ErreurConnexion("Enregistrement du numéro impossible.", 500);
    return existant.id as string;
  }

  const { data: cree, error } = await supabase
    .from("channel_accounts")
    .insert({ ...valeurs, etape: "verifie" })
    .select("id")
    .single();
  if (error?.code === "23505") {
    throw new ErreurConnexion("Ce numéro est déjà connecté à un autre compte AkilAI.", 409);
  }
  if (error || !cree) throw new ErreurConnexion("Enregistrement du numéro impossible.", 500);
  return cree.id as string;
}

const SYNCHRO_REMISE_A_ZERO = {
  meta_abonnement_erreur: null,
  synchro_contacts_le: null,
  synchro_contacts_requete: null,
  synchro_contacts_erreur: null,
  synchro_historique_le: null,
  synchro_historique_requete: null,
  synchro_historique_erreur: null,
  historique_statut: null,
  historique_progression: null,
  synchro_prise_en_charge_le: null,
};

export function doitRefaireSynchro(
  ligne: {
    meta_connecte_le?: string | null;
    meta_deconnecte_le?: string | null;
    meta_synchro_limite_le?: string | null;
    synchro_contacts_le?: string | null;
    synchro_historique_le?: string | null;
  },
  maintenant: Date
) {
  const deconnecteDepuis =
    Boolean(ligne.meta_deconnecte_le) &&
    (!ligne.meta_connecte_le || new Date(ligne.meta_deconnecte_le as string) > new Date(ligne.meta_connecte_le));
  const incompleteExpiree =
    !(ligne.synchro_contacts_le && ligne.synchro_historique_le) &&
    Boolean(ligne.meta_synchro_limite_le) &&
    new Date(ligne.meta_synchro_limite_le as string) < maintenant;
  return deconnecteDepuis || incompleteExpiree;
}

// --- 2. Suite du parcours (sous-compte, Sender, rattachement) -----------------

async function lireLigne(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from("channel_accounts").select(COLONNES).eq("id", id).maybeSingle();
  if (error) throw new ErreurConnexion("Lecture du numéro connecté impossible.", 500);
  if (!data) throw new ErreurConnexion("Numéro connecté introuvable.", 404);
  return data as unknown as LigneChannel;
}

async function majLigne(supabase: SupabaseClient, id: string, valeurs: Record<string, unknown>) {
  const { error } = await supabase.from("channel_accounts").update(valeurs).eq("id", id);
  if (error) throw new ErreurConnexion("Mise à jour du numéro connecté impossible.", 500);
}

async function notifier(
  supabase: SupabaseClient,
  gestionnaireId: string,
  type: "whatsapp_connecte" | "whatsapp_erreur",
  titre: string,
  message: string
) {
  const { error } = await supabase
    .from("notifications")
    .insert({ gestionnaire_id: gestionnaireId, type, titre, message, lien: "/dashboard/parametres" });
  if (error) console.error("[connexion-whatsapp] Notification non créée", { code: error.code });
}

// Erreur définitive (inutile de réessayer automatiquement) : refus Twilio
// 4xx hors 401/429, ou erreur de connexion explicite.
function estDefinitive(erreur: unknown) {
  if (erreur instanceof ErreurTwilio) {
    return erreur.statutHttp >= 400 && erreur.statutHttp < 500 && ![401, 408, 429].includes(erreur.statutHttp);
  }
  return erreur instanceof ErreurConnexion && erreur.statutHttp < 500;
}

function messageLisible(erreur: unknown) {
  if (erreur instanceof ErreurTwilio) return messageErreurSender(erreur.code, erreur.message);
  if (erreur instanceof ErreurConnexion) return erreur.message;
  return "Erreur temporaire lors de l'enregistrement du numéro. Nouvel essai automatique.";
}

// Après une déconnexion Meta : supprime le Sender du sous-compte (s'il existe
// encore) pour qu'il soit recréé, donc réenregistré auprès de Meta, à
// l'étape suivante. Jamais sur le compte principal ni un numéro réservé.
async function reinitialiserSender(deps: DependancesConnexion, ligne: LigneChannel): Promise<LigneChannel> {
  const sousCompte = ligne.twilio_sous_compte_sid as string;
  if (sousCompte === process.env.TWILIO_ACCOUNT_SID || NUMEROS_RESERVES.includes(ligne.numero_e164)) {
    throw new ErreurConnexion("Ce numéro ne peut pas être réenregistré automatiquement : contactez le support AkilAI.", 409);
  }
  let supprime = false;
  if (ligne.twilio_sender_sid) supprime = await deps.senders.supprimer(sousCompte, ligne.twilio_sender_sid);
  const valeurs = {
    twilio_sender_sid: null,
    etape: "sous_compte" as const,
    statut_fournisseur: null,
    sender_a_reenregistrer: false,
  };
  await majLigne(deps.supabase, ligne.id, valeurs);
  console.info("[connexion-whatsapp] Sender réinitialisé après déconnexion Meta", {
    channel_account: ligne.id,
    sender: ligne.twilio_sender_sid,
    supprime,
  });
  return { ...ligne, ...valeurs };
}

function senderCorrespond(sender: SenderTwilio, numeroE164: string) {
  return (sender.sender_id ?? "").replace(/^whatsapp:/, "") === numeroE164;
}

async function rattacherAssistant(supabase: SupabaseClient, ligne: LigneChannel) {
  if (!ligne.automatisation_id) return;
  const numero = `whatsapp:${ligne.numero_e164}`;
  // Retire le numéro d'un autre assistant du même client (unicité en base).
  const { error: erreurRetrait } = await supabase
    .from("automatisations")
    .update({ numero_whatsapp: null })
    .eq("gestionnaire_id", ligne.gestionnaire_id)
    .in("numero_whatsapp", variantesNumeroWhatsApp(ligne.numero_e164))
    .neq("id", ligne.automatisation_id);
  if (erreurRetrait) throw new ErreurConnexion("Rattachement à l'assistant impossible.", 500);

  const { error } = await supabase
    .from("automatisations")
    .update({ numero_whatsapp: numero, statut: "actif" })
    .eq("id", ligne.automatisation_id)
    .eq("gestionnaire_id", ligne.gestionnaire_id);
  if (error?.code === "23505") throw new ErreurConnexion("Ce numéro est déjà utilisé par un autre assistant.", 409);
  if (error) throw new ErreurConnexion("Rattachement à l'assistant impossible.", 500);
}

// Applique le statut du Sender à la ligne (+ notification au changement).
async function appliquerStatutSender(
  deps: DependancesConnexion,
  ligne: LigneChannel,
  sender: SenderTwilio
): Promise<StatutChannel> {
  let statut = statutChannelDepuisSender(sender.status);
  // Juste après une (ré)inscription, Twilio renvoie OFFLINE quelques minutes
  // sans raison (doc « Register senders ») : encore en cours, pas une erreur.
  if (statut === "erreur" && !(sender.offline_reasons && sender.offline_reasons.length > 0)) statut = "en_cours";
  const valeurs: Record<string, unknown> = {
    statut_fournisseur: sender.status,
    statut,
    derniere_verification_le: deps.maintenant().toISOString(),
  };
  if (statut === "en_ligne") {
    valeurs.derniere_erreur = null;
    if (ligne.statut !== "en_ligne") valeurs.en_ligne_le = deps.maintenant().toISOString();
  } else if (statut === "erreur") {
    valeurs.derniere_erreur = raisonHorsLigne(sender);
  } else if (statut === "en_attente_verification") {
    valeurs.derniere_erreur = "Twilio attend un code de vérification pour ce numéro : contactez le support AkilAI.";
  }
  await majLigne(deps.supabase, ligne.id, valeurs);

  if (statut !== ligne.statut) {
    if (statut === "en_ligne") {
      await notifier(
        deps.supabase,
        ligne.gestionnaire_id,
        "whatsapp_connecte",
        "WhatsApp connecté",
        `Votre numéro ${ligne.numero_e164} est en ligne : votre assistant répond désormais à vos clients.`
      );
    } else if (statut === "erreur") {
      await notifier(
        deps.supabase,
        ligne.gestionnaire_id,
        "whatsapp_erreur",
        "Connexion WhatsApp en erreur",
        String(valeurs.derniere_erreur)
      );
    }
  }
  return statut;
}

export type ResultatConnexion = { statut: string; derniereErreur: string | null };

// Exécute les étapes restantes. Ne lève pas d'erreur : l'échec est
// enregistré dans la ligne (derniere_erreur lisible, tentatives).
export async function poursuivreConnexion(channelId: string, deps: DependancesConnexion): Promise<ResultatConnexion> {
  const { supabase } = deps;
  let ligne = await lireLigne(supabase, channelId);

  try {
    // Reconnexion après une déconnexion Meta : réenregistrement du Sender.
    if (ligne.sender_a_reenregistrer && ligne.statut === "en_cours" && ligne.twilio_sous_compte_sid) {
      ligne = await reinitialiserSender(deps, ligne);
    }

    // Pas encore de Sender dans un sous-compte rattaché à un AUTRE WABA (ex. :
    // sous-compte du premier numéro du client) : on change de sous-compte.
    if (ligne.twilio_sous_compte_sid && !ligne.twilio_sender_sid) {
      const waba = await wabaDuSousCompte(supabase, ligne.twilio_sous_compte_sid);
      if (waba && waba !== ligne.waba_id) {
        console.info("[connexion-whatsapp] Sous-compte d'un autre WABA : changement de sous-compte", {
          channel_account: ligne.id,
        });
        await majLigne(supabase, ligne.id, { twilio_sous_compte_sid: null, etape: "verifie" });
        ligne = { ...ligne, twilio_sous_compte_sid: null, etape: "verifie" };
      }
    }

    if (ligne.etape === "verifie" || !ligne.twilio_sous_compte_sid) {
      const { data: profil } = await supabase
        .from("profils")
        .select("nom")
        .eq("id", ligne.gestionnaire_id)
        .maybeSingle();
      const sid = await obtenirSousCompte(
        { id: ligne.gestionnaire_id, nom: (profil?.nom as string | null) ?? null },
        ligne.waba_id,
        { supabase, chercherParNom: deps.chercherSousCompteParNom, creer: deps.creerSousCompte }
      );
      await majLigne(supabase, ligne.id, { twilio_sous_compte_sid: sid, etape: "sous_compte" });
      ligne = { ...ligne, twilio_sous_compte_sid: sid, etape: "sous_compte" };
    }

    let sender: SenderTwilio | null = null;
    if (ligne.etape === "sous_compte" || !ligne.twilio_sender_sid) {
      const sousCompte = ligne.twilio_sous_compte_sid as string;
      if (ligne.twilio_sender_sid) sender = await deps.senders.lire(sousCompte, ligne.twilio_sender_sid);
      if (!sender) {
        const existants = await deps.senders.listerWhatsapp(sousCompte);
        sender = existants.find((s) => senderCorrespond(s, ligne.numero_e164)) ?? null;
      }
      if (!sender) {
        sender = await deps.senders.creer(sousCompte, {
          numeroE164: ligne.numero_e164,
          wabaId: ligne.waba_id,
          urlWebhook: urlWebhookEntrant(),
          urlStatut: urlRappelStatut() ?? urlWebhookEntrant().replace(/webhook$/, "statut"),
        });
      }
      await majLigne(supabase, ligne.id, { twilio_sender_sid: sender.sid, etape: "sender" });
      ligne = { ...ligne, twilio_sender_sid: sender.sid, etape: "sender" };
    }

    if (ligne.etape === "sender") {
      await rattacherAssistant(supabase, ligne);
      await majLigne(supabase, ligne.id, { etape: "termine", tentatives: 0 });
      ligne = { ...ligne, etape: "termine", tentatives: 0 };
    }

    if (!sender && ligne.twilio_sender_sid && ligne.twilio_sous_compte_sid) {
      sender = await deps.senders.lire(ligne.twilio_sous_compte_sid, ligne.twilio_sender_sid);
      if (!sender) {
        // Sender supprimé côté Twilio : on le recrée au prochain passage.
        await majLigne(supabase, ligne.id, { twilio_sender_sid: null, etape: "sous_compte", statut: "en_cours" });
        return { statut: "en_cours", derniereErreur: null };
      }
    }
    const statut = sender ? await appliquerStatutSender(deps, ligne, sender) : (ligne.statut as StatutChannel);

    // Délai dépassé sans passer en ligne.
    if (
      (statut === "en_cours" || statut === "en_attente_verification") &&
      deps.maintenant().getTime() - new Date(ligne.meta_connecte_le ?? ligne.created_at).getTime() >
        DELAI_MAX_ENREGISTREMENT_MS
    ) {
      const message = "L'enregistrement du numéro chez Twilio n'a pas abouti après 3 jours : contactez le support AkilAI.";
      await majLigne(supabase, ligne.id, { statut: "erreur", derniere_erreur: message });
      await notifier(supabase, ligne.gestionnaire_id, "whatsapp_erreur", "Connexion WhatsApp en erreur", message);
      return { statut: "erreur", derniereErreur: message };
    }
    const relue = await lireStatut(supabase, ligne.id);
    return relue;
  } catch (erreur) {
    // 63102 : le sous-compte est déjà relié à un autre WABA. On note ce WABA
    // et on libère la ligne : « Réessayer » prendra un sous-compte dédié.
    if (erreur instanceof ErreurTwilio && erreur.code === 63102 && ligne.twilio_sous_compte_sid && !ligne.twilio_sender_sid) {
      const autreWaba = wabaDepuisErreur63102(erreur.message);
      if (autreWaba && autreWaba !== ligne.waba_id) {
        await noterWabaSousCompte(supabase, ligne.twilio_sous_compte_sid, autreWaba);
        await supabase
          .from("channel_accounts")
          .update({ twilio_sous_compte_sid: null, etape: "verifie" })
          .eq("id", ligne.id);
      }
    }
    const tentatives = ligne.tentatives + 1;
    const definitive = estDefinitive(erreur) || tentatives >= MAX_TENTATIVES_CONNEXION;
    const message = messageLisible(erreur);
    console.error("[connexion-whatsapp] Étape échouée", {
      channel_account: ligne.id,
      etape: ligne.etape,
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
      code: erreur instanceof ErreurTwilio ? erreur.code : null,
    });
    await supabase
      .from("channel_accounts")
      .update({
        tentatives,
        derniere_erreur: message,
        statut: definitive ? "erreur" : "en_cours",
        derniere_verification_le: deps.maintenant().toISOString(),
      })
      .eq("id", ligne.id);
    if (definitive) {
      await notifier(supabase, ligne.gestionnaire_id, "whatsapp_erreur", "Connexion WhatsApp en erreur", message);
    }
    return { statut: definitive ? "erreur" : "en_cours", derniereErreur: message };
  }
}

async function lireStatut(supabase: SupabaseClient, id: string): Promise<ResultatConnexion> {
  const { data } = await supabase.from("channel_accounts").select("statut, derniere_erreur").eq("id", id).maybeSingle();
  return {
    statut: (data?.statut as string) ?? "en_cours",
    derniereErreur: (data?.derniere_erreur as string | null) ?? null,
  };
}

// Relance manuelle (bouton « Réessayer ») : remet le compteur à zéro.
export async function relancerConnexion(channelId: string, gestionnaireId: string, deps: DependancesConnexion) {
  const { data, error } = await deps.supabase
    .from("channel_accounts")
    .select("id, statut, sender_a_reenregistrer")
    .eq("id", channelId)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("canal", "whatsapp")
    .eq("numero_interne", false)
    .maybeSingle();
  if (error) throw new ErreurConnexion("Lecture du numéro connecté impossible.", 500);
  if (!data) throw new ErreurConnexion("Numéro connecté introuvable.", 404);
  if (data.statut === "deconnecte") throw new ErreurConnexion("Ce numéro a été déconnecté : relancez la connexion.");
  if (data.sender_a_reenregistrer) {
    throw new ErreurConnexion(
      "WhatsApp Business s'est déconnecté d'AkilAI : utilisez « Reconnecter mon WhatsApp » pour le réactiver."
    );
  }
  await majLigne(deps.supabase, channelId, { tentatives: 0, statut: "en_cours", derniere_erreur: null });
  return poursuivreConnexion(channelId, deps);
}

// --- 3. Suivi périodique (job pg_cron via /api/whatsapp/reprise) ---------------

export async function suivreConnexionsEnCours(deps: DependancesConnexion, limite = 10) {
  const seuil = new Date(deps.maintenant().getTime() - 60 * 1000).toISOString();
  const { data, error } = await deps.supabase
    .from("channel_accounts")
    .select("id, derniere_verification_le, created_at")
    .eq("canal", "whatsapp")
    .eq("numero_interne", false)
    .in("statut", ["en_cours", "en_attente_verification"])
    .order("updated_at", { ascending: true })
    .limit(limite * 3);
  if (error) {
    console.error("[connexion-whatsapp] Lecture des connexions en cours impossible", { code: error.code });
    return { suivies: 0 };
  }
  const aSuivre = ((data ?? []) as { id: string; derniere_verification_le: string | null; created_at: string }[])
    .filter((l) => (l.derniere_verification_le ?? l.created_at) < seuil)
    .slice(0, limite);
  for (const ligne of aSuivre) {
    await poursuivreConnexion(ligne.id, deps);
  }
  return { suivies: aSuivre.length };
}
