import twilio from "twilio";

// ============================================================================
// Accès à Twilio : choix du compte, client REST, signature des webhooks,
// téléchargement des médias.
//
// « Quel compte » : aujourd'hui tout passe par le compte principal
// d'AkilAI. Demain, chaque client aura son sous-compte Twilio (règle n° 6
// de CLAUDE.md). On l'appellera avec les identifiants du compte PRINCIPAL et
// le SID du sous-compte dans l'URL (/2010-04-01/Accounts/{SID sous-compte}/…),
// ce que Twilio autorise pour les ressources v2010 comme Messages
// (https://www.twilio.com/docs/iam/api/subaccounts, section Authentication) :
// aucun auth token de sous-compte n'est donc stocké.
// ============================================================================

export type CompteTwilio = { type: "principal" } | { type: "sous_compte"; accountSid: string };

export const COMPTE_PRINCIPAL: CompteTwilio = { type: "principal" };

function identifiantsPrincipaux() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!accountSid || !authToken) {
    throw new Error("TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN non configurées.");
  }
  return { accountSid, authToken };
}

// Les clients ne sont instanciés qu'au premier appel réel (jamais au
// chargement du module), sinon le build Next.js échoue quand les variables
// ne sont pas disponibles au moment de « Collecting page data ».
const clients = new Map<string, ReturnType<typeof twilio>>();

export function getClientTwilio(compte: CompteTwilio = COMPTE_PRINCIPAL) {
  const { accountSid, authToken } = identifiantsPrincipaux();
  const cle = compte.type === "principal" ? accountSid : compte.accountSid;
  let client = clients.get(cle);
  if (!client) {
    client =
      compte.type === "principal"
        ? twilio(accountSid, authToken)
        : twilio(accountSid, authToken, { accountSid: compte.accountSid });
    clients.set(cle, client);
  }
  return client;
}

// Déduit le compte à partir de l'AccountSid reçu dans un webhook. Cette
// valeur n'est pas encore authentifiée : elle sert seulement à choisir la
// clé de vérification de la signature, qui doit ensuite être valide.
export function compteDepuisAccountSid(accountSid: string | undefined | null): CompteTwilio {
  const principal = process.env.TWILIO_ACCOUNT_SID;
  if (!accountSid || accountSid === principal) return COMPTE_PRINCIPAL;
  return { type: "sous_compte", accountSid };
}

// Clé utilisée pour vérifier X-Twilio-Signature.
// - Compte principal : son auth token (comportement inchangé).
// - Sous-compte : Twilio signe par défaut avec l'auth token « du compte »
//   (https://www.twilio.com/docs/usage/webhooks/webhooks-security), c'est-à-dire
//   vraisemblablement celui du sous-compte, que l'on ne stocke pas. La voie
//   prévue est une « shared key » Twilio (en-tête
//   X-Twilio-Webhooks-Signature-Settings, https://www.twilio.com/docs/usage/webhooks/webhook-shared-keys),
//   à brancher ici avec la session « sous-comptes ». D'ici là, une requête
//   d'un sous-compte est refusée.
function cleDeSignature(compte: CompteTwilio): string | null {
  if (compte.type === "principal") return process.env.TWILIO_AUTH_TOKEN ?? null;
  return null;
}

// Vérifie la signature Twilio d'une requête webhook entrante.
// `url` doit être l'URL publique exacte appelée par Twilio (schéma https et
// chaîne de requête compris), et `params` les champs form-encoded du corps.
export function validerSignatureTwilio(
  signature: string | null,
  url: string,
  params: Record<string, string>,
  compte: CompteTwilio = COMPTE_PRINCIPAL
) {
  if (!signature) return false;
  const cle = cleDeSignature(compte);
  if (!cle) return false;
  return twilio.validateRequest(cle, signature, url, params);
}

export function numeroSansPrefixeWhatsApp(numero: string) {
  return numero.replace(/^whatsapp:/, "");
}

export function numeroAvecPrefixeWhatsApp(numero: string) {
  const propre = numero.replace(/[\s.-]/g, "");
  return propre.startsWith("whatsapp:") ? propre : `whatsapp:${propre}`;
}

// Les deux écritures possibles d'un même numéro (avec et sans « whatsapp: »),
// pour retrouver un numéro enregistré dans automatisations.numero_whatsapp
// quelle que soit sa forme.
export function variantesNumeroWhatsApp(numero: string) {
  const sans = numeroSansPrefixeWhatsApp(numero.trim());
  return Array.from(new Set([`whatsapp:${sans}`, sans]));
}

// Télécharge un média Twilio (ex. message vocal). Les URL de médias Twilio
// ne sont pas publiques : authentification Basic avec le compte principal
// (valable aussi pour les médias des sous-comptes, ressources v2010).
export async function telechargerMediaTwilio(mediaUrl: string) {
  const url = new URL(mediaUrl);
  if (url.protocol !== "https:" || url.hostname !== "api.twilio.com") {
    throw new Error("URL de média inattendue (hôte non Twilio).");
  }
  const { accountSid, authToken } = identifiantsPrincipaux();
  const identifiants = Buffer.from(`${accountSid}:${authToken}`).toString("base64");

  const reponse = await fetch(url, {
    headers: { Authorization: `Basic ${identifiants}` },
  });
  if (!reponse.ok) throw new Error(`Échec du téléchargement du média Twilio (${reponse.status})`);

  const contentType = reponse.headers.get("content-type") ?? "application/octet-stream";
  const buffer = Buffer.from(await reponse.arrayBuffer());
  return { buffer, contentType };
}
