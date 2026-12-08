import type { SupabaseClient } from "@supabase/supabase-js";
import type { CompteTwilio } from "./twilio";

// ============================================================================
// Sous-comptes Twilio (un par client, règle n° 6 de CLAUDE.md).
//
// Option A retenue pour leurs identifiants : AUCUN auth token de sous-compte
// n'est stocké. Quand on en a besoin (API Senders sur messaging.twilio.com,
// vérification de la signature des webhooks du sous-compte), on le relit via
// l'API Accounts v2010 avec les identifiants du compte PRINCIPAL — Twilio
// l'autorise pour les ressources v2010 de ses sous-comptes et la ressource
// Account renvoie auth_token
// (https://www.twilio.com/docs/iam/api/subaccounts#authentication,
//  https://www.twilio.com/docs/iam/api/account). Il est gardé en mémoire
// quelques minutes, jamais écrit en base ni dans un journal.
// ============================================================================

const API_TWILIO = "https://api.twilio.com/2010-04-01";
const DUREE_CACHE_MS = 5 * 60 * 1000;

const MOTIF_ACCOUNT_SID = /^AC[0-9a-f]{32}$/;

export function identifiantsPrincipaux() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!accountSid || !authToken) {
    throw new Error("TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN non configurées.");
  }
  return { accountSid, authToken };
}

export function enTeteBasic(utilisateur: string, motDePasse: string) {
  return `Basic ${Buffer.from(`${utilisateur}:${motDePasse}`).toString("base64")}`;
}

export class ErreurTwilio extends Error {
  constructor(
    message: string,
    public statutHttp: number,
    public code: number | null = null
  ) {
    super(message);
    this.name = "ErreurTwilio";
  }
}

// Appel REST au compte principal (v2010). Les messages d'erreur Twilio sont
// conservés (ils ne contiennent pas de secret) ; le corps n'est jamais loggé.
async function appelPrincipal(chemin: string, init: RequestInit = {}) {
  const { accountSid, authToken } = identifiantsPrincipaux();
  const reponse = await fetch(`${API_TWILIO}${chemin}`, {
    ...init,
    headers: { Authorization: enTeteBasic(accountSid, authToken), ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const corps = (await reponse.json().catch(() => null)) as Record<string, unknown> | null;
  if (!reponse.ok) {
    throw new ErreurTwilio(
      typeof corps?.message === "string" ? corps.message : `Twilio a répondu ${reponse.status}`,
      reponse.status,
      typeof corps?.code === "number" ? corps.code : null
    );
  }
  return corps ?? {};
}

// --- Jeton d'un sous-compte, en mémoire seulement ----------------------------

type EntreeCache = { authToken: string; expireA: number };
const cacheJetons = new Map<string, EntreeCache>();

export type LecteurJetonSousCompte = (accountSid: string) => Promise<string>;

export const lireAuthTokenSousCompte: LecteurJetonSousCompte = async (accountSid) => {
  if (!MOTIF_ACCOUNT_SID.test(accountSid)) throw new Error("SID de sous-compte invalide.");
  const maintenant = Date.now();
  const enCache = cacheJetons.get(accountSid);
  if (enCache && enCache.expireA > maintenant) return enCache.authToken;

  const { accountSid: principal } = identifiantsPrincipaux();
  const compte = await appelPrincipal(`/Accounts/${accountSid}.json`);
  // Le sous-compte doit appartenir au compte principal et être actif.
  if (compte.owner_account_sid !== principal || compte.sid !== accountSid) {
    throw new Error("Ce sous-compte n'appartient pas au compte Twilio principal.");
  }
  if (compte.status !== "active") throw new Error("Sous-compte Twilio inactif.");
  if (typeof compte.auth_token !== "string" || !compte.auth_token) {
    throw new Error("Jeton du sous-compte indisponible.");
  }
  cacheJetons.set(accountSid, { authToken: compte.auth_token, expireA: maintenant + DUREE_CACHE_MS });
  return compte.auth_token;
};

// Pour les tests uniquement.
export function viderCacheJetonsSousComptes() {
  cacheJetons.clear();
}

// --- Création (idempotente) du sous-compte d'un client ------------------------

export function nomSousCompte(nomClient: string | null | undefined, gestionnaireId: string) {
  const nom = (nomClient ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || "Client";
  return `AkilAI – ${nom} – ${gestionnaireId.slice(0, 8)}`;
}

export type DependancesSousCompte = {
  supabase: SupabaseClient;
  // Recherche d'un sous-compte existant par nom (reprise après une création
  // Twilio réussie mais non enregistrée en base).
  chercherParNom: (nom: string) => Promise<string | null>;
  creer: (nom: string) => Promise<string>;
};

export async function chercherSousCompteParNom(nom: string) {
  const resultat = await appelPrincipal(
    `/Accounts.json?FriendlyName=${encodeURIComponent(nom)}&Status=active&PageSize=20`
  );
  const { accountSid: principal } = identifiantsPrincipaux();
  const comptes = Array.isArray(resultat.accounts) ? (resultat.accounts as Record<string, unknown>[]) : [];
  const trouve = comptes.find(
    (c) => c.friendly_name === nom && c.owner_account_sid === principal && c.sid !== principal
  );
  return typeof trouve?.sid === "string" ? trouve.sid : null;
}

export async function creerSousCompteTwilio(nom: string) {
  const corps = new URLSearchParams({ FriendlyName: nom });
  const compte = await appelPrincipal("/Accounts.json", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: corps.toString(),
  });
  if (typeof compte.sid !== "string") throw new Error("Réponse Twilio inattendue (pas de SID).");
  // Le jeton renvoyé à la création n'est pas conservé (option A).
  return compte.sid;
}

// Renvoie le SID du sous-compte du client, en le créant si besoin.
export async function obtenirSousCompte(
  gestionnaire: { id: string; nom: string | null },
  deps: DependancesSousCompte
): Promise<string> {
  const { data: existant, error } = await deps.supabase
    .from("sous_comptes_twilio")
    .select("account_sid")
    .eq("gestionnaire_id", gestionnaire.id)
    .maybeSingle();
  if (error) throw new Error("Lecture du sous-compte impossible.");
  if (existant?.account_sid) return existant.account_sid as string;

  const nom = nomSousCompte(gestionnaire.nom, gestionnaire.id);
  const sid = (await deps.chercherParNom(nom)) ?? (await deps.creer(nom));

  const { error: erreurInsertion } = await deps.supabase
    .from("sous_comptes_twilio")
    .insert({ gestionnaire_id: gestionnaire.id, account_sid: sid, nom_convivial: nom });
  if (erreurInsertion && erreurInsertion.code !== "23505") {
    throw new Error("Enregistrement du sous-compte impossible.");
  }
  if (erreurInsertion) {
    // Course entre deux requêtes : on relit la ligne gagnante.
    const { data: relu } = await deps.supabase
      .from("sous_comptes_twilio")
      .select("account_sid")
      .eq("gestionnaire_id", gestionnaire.id)
      .maybeSingle();
    if (relu?.account_sid) return relu.account_sid as string;
    throw new Error("Enregistrement du sous-compte impossible.");
  }
  return sid;
}

// --- Identification du compte d'un webhook ------------------------------------

export type ResolutionCompte =
  | { connu: true; compte: CompteTwilio }
  | { connu: false };

// Un AccountSid reçu dans un webhook est accepté seulement s'il s'agit du
// compte principal ou d'un sous-compte enregistré dans sous_comptes_twilio.
export async function resoudreCompteWebhook(
  accountSid: string | undefined | null,
  supabase: SupabaseClient
): Promise<ResolutionCompte> {
  const principal = process.env.TWILIO_ACCOUNT_SID;
  if (!accountSid || accountSid === principal) return { connu: true, compte: { type: "principal" } };
  if (!MOTIF_ACCOUNT_SID.test(accountSid)) return { connu: false };
  const { data, error } = await supabase
    .from("sous_comptes_twilio")
    .select("account_sid")
    .eq("account_sid", accountSid)
    .maybeSingle();
  if (error) throw new Error("Lecture des sous-comptes impossible.");
  if (!data) return { connu: false };
  return { connu: true, compte: { type: "sous_compte", accountSid } };
}
