import { enTeteBasic, ErreurTwilio, lireAuthTokenSousCompte, type LecteurJetonSousCompte } from "./sous-comptes";

// ============================================================================
// API Senders de Twilio (WhatsApp, Tech Provider) — v2.
// https://www.twilio.com/docs/whatsapp/api/senders
// https://www.twilio.com/docs/whatsapp/isv/tech-provider-program/integration-guide
//
// - Base : https://messaging.twilio.com/v2/Channels/Senders (corps JSON en
//   snake_case : sender_id, configuration.waba_id, webhook.callback_url…).
// - Ressource sur un sous-domaine : elle doit être appelée avec les
//   identifiants DU SOUS-COMPTE (les identifiants du compte principal ne
//   valent que pour les ressources v2010). L'auth token du sous-compte est
//   relu via l'API Accounts et gardé en mémoire (sous-comptes.ts, option A).
// - La création est asynchrone : statut CREATING, puis ONLINE ou OFFLINE
//   (raisons dans offline_reasons). Twilio ne notifie pas le changement de
//   statut du Sender : on l'interroge (job pg_cron de reprise).
// ============================================================================

const API_SENDERS = "https://messaging.twilio.com/v2/Channels/Senders";

export type StatutSenderTwilio =
  | "CREATING"
  | "ONLINE"
  | "OFFLINE"
  | "PENDING_VERIFICATION"
  | "VERIFYING"
  | "ONLINE:UPDATING"
  | "TWILIO_REVIEW"
  | "DRAFT"
  | "STUBBED";

export type SenderTwilio = {
  sid: string;
  status: StatutSenderTwilio | string;
  sender_id: string | null;
  configuration?: { waba_id?: string | null } | null;
  webhook?: {
    callback_url?: string | null;
    callback_method?: string | null;
    status_callback_url?: string | null;
    status_callback_method?: string | null;
  } | null;
  offline_reasons?: { code?: string | null; message?: string | null }[] | null;
  // Note de qualité (« HIGH »…) et limite d'envoi (« 10K Customers/24hr »)
  // fixées par Meta, en lecture seule.
  properties?: { quality_rating?: string | null; messaging_limit?: string | null } | null;
};

export type StatutChannel = "en_cours" | "en_attente_verification" | "en_ligne" | "hors_ligne" | "erreur";

// Traduction du statut Twilio du Sender en statut de channel_accounts.
export function statutChannelDepuisSender(statut: string | null | undefined): StatutChannel {
  switch (statut) {
    case "ONLINE":
    case "ONLINE:UPDATING":
      return "en_ligne";
    case "PENDING_VERIFICATION":
      return "en_attente_verification";
    case "OFFLINE":
      return "erreur";
    default:
      // CREATING, VERIFYING, TWILIO_REVIEW, DRAFT, STUBBED, inconnu.
      return "en_cours";
  }
}

// Messages lisibles pour les erreurs Twilio les plus fréquentes à la
// création d'un Sender (liste de la doc Senders, « Monitoring errors »).
const MESSAGES_ERREURS: Record<string, string> = {
  "63100": "Twilio a refusé les informations du numéro (erreur de validation).",
  "63102":
    "Ce numéro dépend d'un autre compte WhatsApp Business que le sous-compte Twilio utilisé, et Twilio n'accepte qu'un compte WhatsApp Business par sous-compte. AkilAI crée un sous-compte dédié à ce compte : cliquez sur « Réessayer ».",
  "63104": "Le compte WhatsApp Business a atteint son nombre maximum de numéros.",
  "63110": "Ce numéro est déjà enregistré sur WhatsApp et n'a pas pu être rattaché (coexistence non acceptée par Twilio ?).",
  "63111": "Meta ne trouve pas ce numéro ou ce compte WhatsApp Business.",
  "63113": "Le numéro n'a pas pu être vérifié.",
  "63114": "Trop de codes de vérification demandés : réessayez plus tard.",
  "63116": "L'enregistrement automatique a échoué (code de vérification non reçu).",
};

export function messageErreurSender(code: string | number | null | undefined, messageTwilio?: string | null) {
  const cle = code === null || code === undefined ? "" : String(code);
  const lisible = MESSAGES_ERREURS[cle];
  if (lisible) return `${lisible} (code Twilio ${cle})`;
  if (cle) return `Twilio a refusé l'enregistrement du numéro (code ${cle}${messageTwilio ? ` : ${messageTwilio}` : ""}).`;
  return messageTwilio ? `Twilio : ${messageTwilio}` : "Twilio a refusé l'enregistrement du numéro.";
}

export function raisonHorsLigne(sender: SenderTwilio) {
  const raison = sender.offline_reasons?.[0];
  return messageErreurSender(raison?.code ?? null, raison?.message ?? null);
}

// --- Appels HTTP --------------------------------------------------------------

export type ClientSenders = {
  lire: (sousCompteSid: string, senderSid: string) => Promise<SenderTwilio | null>;
  listerWhatsapp: (sousCompteSid: string) => Promise<SenderTwilio[]>;
  creer: (sousCompteSid: string, demande: DemandeCreationSender) => Promise<SenderTwilio>;
  // DELETE /v2/Channels/Senders/{Sid} : vrai si supprimé, faux s'il
  // n'existait déjà plus (404).
  supprimer: (sousCompteSid: string, senderSid: string) => Promise<boolean>;
};

export type DemandeCreationSender = {
  numeroE164: string;
  wabaId: string;
  urlWebhook: string;
  urlStatut: string;
};

async function appelSenders(
  sousCompteSid: string,
  chemin: string,
  init: RequestInit,
  lireJeton: LecteurJetonSousCompte
) {
  const jeton = await lireJeton(sousCompteSid);
  const reponse = await fetch(`${API_SENDERS}${chemin}`, {
    ...init,
    headers: { Authorization: enTeteBasic(sousCompteSid, jeton), ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const corps = (await reponse.json().catch(() => null)) as Record<string, unknown> | null;
  return { reponse, corps };
}

function erreurDepuis(reponse: Response, corps: Record<string, unknown> | null) {
  return new ErreurTwilio(
    typeof corps?.message === "string" ? corps.message : `Twilio a répondu ${reponse.status}`,
    reponse.status,
    typeof corps?.code === "number" ? corps.code : null
  );
}

export function creerClientSenders(lireJeton: LecteurJetonSousCompte = lireAuthTokenSousCompte): ClientSenders {
  return {
    async lire(sousCompteSid, senderSid) {
      const { reponse, corps } = await appelSenders(sousCompteSid, `/${senderSid}`, { method: "GET" }, lireJeton);
      if (reponse.status === 404) return null;
      if (!reponse.ok) throw erreurDepuis(reponse, corps);
      return corps as unknown as SenderTwilio;
    },

    async listerWhatsapp(sousCompteSid) {
      const { reponse, corps } = await appelSenders(
        sousCompteSid,
        "?Channel=whatsapp&PageSize=100",
        { method: "GET" },
        lireJeton
      );
      if (!reponse.ok) throw erreurDepuis(reponse, corps);
      return Array.isArray(corps?.senders) ? (corps.senders as SenderTwilio[]) : [];
    },

    async creer(sousCompteSid, demande) {
      const { reponse, corps } = await appelSenders(
        sousCompteSid,
        "",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sender_id: `whatsapp:${demande.numeroE164}`,
            configuration: { waba_id: demande.wabaId },
            webhook: {
              callback_url: demande.urlWebhook,
              callback_method: "POST",
              status_callback_url: demande.urlStatut,
              status_callback_method: "POST",
            },
          }),
        },
        lireJeton
      );
      if (!reponse.ok) throw erreurDepuis(reponse, corps);
      return corps as unknown as SenderTwilio;
    },

    async supprimer(sousCompteSid, senderSid) {
      if (!/^XE[0-9a-fA-F]{32}$/.test(senderSid)) throw new ErreurTwilio("Identifiant de Sender invalide", 400, null);
      const { reponse, corps } = await appelSenders(sousCompteSid, `/${senderSid}`, { method: "DELETE" }, lireJeton);
      if (reponse.status === 404) return false;
      if (!reponse.ok) throw erreurDepuis(reponse, corps);
      return true;
    },
  };
}
