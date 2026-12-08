import twilio from "twilio";
import { identifiantsPrincipaux, lireAuthTokenSousCompte, type LecteurJetonSousCompte } from "./sous-comptes";

// ============================================================================
// Accès à Twilio : choix du compte, client REST, signature des webhooks,
// téléchargement des médias.
//
// « Quel compte » : le numéro d'AkilAI et la sandbox sont sur le compte
// principal ; chaque client a son sous-compte (règle n° 6 de CLAUDE.md).
// - Messages et médias (API v2010) : identifiants du compte PRINCIPAL + SID
//   du sous-compte dans l'URL (/2010-04-01/Accounts/{SID}/…), ce que Twilio
//   autorise (https://www.twilio.com/docs/iam/api/subaccounts, Authentication).
// - API Senders (messaging.twilio.com) et signature des webhooks d'un
//   sous-compte : il faut l'auth token du sous-compte. Il est relu à la
//   demande via l'API Accounts et gardé en mémoire (sous-comptes.ts), jamais
//   stocké.
// ============================================================================

export type CompteTwilio = { type: "principal" } | { type: "sous_compte"; accountSid: string };

export const COMPTE_PRINCIPAL: CompteTwilio = { type: "principal" };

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

// Clé utilisée pour vérifier X-Twilio-Signature : Twilio signe avec l'auth
// token du compte propriétaire du Sender
// (https://www.twilio.com/docs/usage/webhooks/webhooks-security).
// - Compte principal : TWILIO_AUTH_TOKEN.
// - Sous-compte : son auth token, relu via l'API Accounts (option A).
// Le compte doit avoir été identifié AVANT (AccountSid connu), voir
// resoudreCompteWebhook dans sous-comptes.ts.
export async function cleDeSignature(
  compte: CompteTwilio,
  lireJeton: LecteurJetonSousCompte = lireAuthTokenSousCompte
): Promise<string | null> {
  if (compte.type === "principal") return process.env.TWILIO_AUTH_TOKEN ?? null;
  return lireJeton(compte.accountSid);
}

// Vérifie la signature Twilio d'une requête webhook entrante.
// `url` doit être l'URL publique exacte appelée par Twilio (schéma https et
// chaîne de requête compris), et `params` les champs form-encoded du corps.
// `cle` : l'auth token du compte (par défaut celui du compte principal).
export function validerSignatureTwilio(
  signature: string | null,
  url: string,
  params: Record<string, string>,
  cle: string | null | undefined = process.env.TWILIO_AUTH_TOKEN
) {
  if (!signature || !cle) return false;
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
