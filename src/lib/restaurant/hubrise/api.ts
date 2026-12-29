import {
  CHEMIN_CALLBACK_HUBRISE,
  evenementsCallbackHubrise,
  infosLocationDepuisHubrise,
  type InfosLocationHubrise,
  PAUSE_APRES_429_MS,
  messageErreurHubrise,
  URL_API_HUBRISE,
  URL_JETON_HUBRISE,
  URL_REVOCATION_HUBRISE,
  type EntreeInventaire,
} from "./hubrise-commun";
import { urlApplication } from "@/lib/url-application";

// ============================================================================
// Appels à HubRise (côté serveur seulement). Le jeton d'accès passe dans
// l'en-tête X-Access-Token, l'identifiant et le secret du client OAuth en
// HTTP Basic vers manager.hubrise.com ; ni l'un ni l'autre n'est journalisé.
// fetch est injectable pour les tests.
// ============================================================================

export type Fetch = typeof fetch;
export type DependancesHubrise = { fetch?: Fetch };
const DELAI_MS = 12_000;

export class ErreurHubrise extends Error {
  status: number;
  // 429 : délai avant de rappeler HubRise (en-tête Retry-After s'il est
  // présent, sinon une minute : les fenêtres de HubRise commencent à la minute).
  reessayerApresMs: number | null;
  constructor(message: string, status: number, reessayerApresMs: number | null = null) {
    super(message);
    this.name = "ErreurHubrise";
    this.status = status;
    this.reessayerApresMs = reessayerApresMs;
  }
}

export function delaiRetryAfter(valeur: string | null, maintenant = Date.now()): number {
  if (valeur) {
    const s = Number(valeur);
    if (Number.isFinite(s) && s >= 0) return Math.min(3600_000, Math.max(1000, s * 1000));
    const d = Date.parse(valeur);
    if (Number.isFinite(d)) return Math.min(3600_000, Math.max(1000, d - maintenant));
  }
  return PAUSE_APRES_429_MS;
}

export function identifiantsClient() {
  const id = process.env.HUBRISE_CLIENT_ID;
  const secret = process.env.HUBRISE_CLIENT_SECRET;
  if (!id || !secret) return null;
  return { id, secret };
}

async function appeler(f: Fetch, url: string, init: RequestInit) {
  let reponse: Response;
  try {
    reponse = await f(url, { ...init, signal: AbortSignal.timeout(DELAI_MS) });
  } catch {
    throw new ErreurHubrise("HubRise est injoignable pour le moment.", 0);
  }
  const texte = await reponse.text();
  let corps: unknown = null;
  try {
    corps = texte ? JSON.parse(texte) : null;
  } catch {
    corps = null;
  }
  if (!reponse.ok) {
    const attente = reponse.status === 429 ? delaiRetryAfter(reponse.headers.get("retry-after")) : null;
    throw new ErreurHubrise(messageErreurHubrise(reponse.status, corps), reponse.status, attente);
  }
  return { corps, entetes: reponse.headers };
}

function basic() {
  const c = identifiantsClient();
  if (!c) throw new ErreurHubrise("La connexion HubRise n'est pas encore configurée.", 503);
  return `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString("base64")}`;
}

export type ReponseJeton = {
  access_token: string;
  account_id: string;
  location_id: string | null;
  catalog_id: string | null;
  customer_list_id: string | null;
  account_name: string | null;
  location_name: string | null;
  catalog_name: string | null;
  customer_list_name: string | null;
};

// Échange du code d'autorisation (10 min, usage unique) contre le jeton.
export async function echangerCode(code: string, deps: DependancesHubrise = {}): Promise<ReponseJeton> {
  const { corps } = await appeler(deps.fetch ?? fetch, URL_JETON_HUBRISE, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: basic() },
    body: new URLSearchParams({ code }).toString(),
  });
  const b = (corps ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" && v ? v : null);
  if (!s(b.access_token) || !s(b.account_id)) throw new ErreurHubrise("Réponse de HubRise incomplète.", 502);
  return {
    access_token: b.access_token as string,
    account_id: b.account_id as string,
    location_id: s(b.location_id),
    catalog_id: s(b.catalog_id),
    customer_list_id: s(b.customer_list_id),
    account_name: s(b.account_name),
    location_name: s(b.location_name),
    catalog_name: s(b.catalog_name),
    customer_list_name: s(b.customer_list_name),
  };
}

export async function revoquerJeton(jeton: string, deps: DependancesHubrise = {}) {
  await appeler(deps.fetch ?? fetch, URL_REVOCATION_HUBRISE, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: basic() },
    body: new URLSearchParams({ token: jeton }).toString(),
  });
}

function api(jeton: string, deps: DependancesHubrise) {
  const f = deps.fetch ?? fetch;
  return (methode: string, chemin: string, corps?: unknown) =>
    appeler(f, `${URL_API_HUBRISE}${chemin}`, {
      method: methode,
      headers: { "X-Access-Token": jeton, Accept: "application/json", ...(corps !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(corps !== undefined ? { body: JSON.stringify(corps) } : {}),
    });
}

export type LocationHubrise = { id: string; name: string | null; currency: string | null; timezone: string | null; infos: InfosLocationHubrise };

// Point de vente (doc « Locations ») : nom, devise, fuseau, et horaires,
// temps de préparation et acceptation des commandes (migration 073).
export async function lireLocation(jeton: string, deps: DependancesHubrise = {}): Promise<LocationHubrise> {
  const { corps } = await api(jeton, deps)("GET", "/location");
  const b = (corps ?? {}) as { id?: string; name?: string; account?: { currency?: string }; timezone?: { name?: string } };
  return { id: b.id ?? "", name: b.name ?? null, currency: b.account?.currency ?? null, timezone: b.timezone?.name ?? null, infos: infosLocationDepuisHubrise(corps) };
}

export const urlCallbackHubrise = () => `${urlApplication()}${CHEMIN_CALLBACK_HUBRISE}`;

// Callback actif (remplace le précédent s'il existe).
export async function enregistrerCallback(jeton: string, importAuto = true, deps: DependancesHubrise = {}) {
  await api(jeton, deps)("POST", "/callback", { url: urlCallbackHubrise(), events: evenementsCallbackHubrise(importAuto) });
}

export async function supprimerCallback(jeton: string, deps: DependancesHubrise = {}) {
  await api(jeton, deps)("DELETE", "/callback");
}

export async function lireCatalogue(jeton: string, catalogId: string, deps: DependancesHubrise = {}) {
  const { corps } = await api(jeton, deps)("GET", `/catalogs/${encodeURIComponent(catalogId)}`);
  return corps;
}

// Inventaire (ruptures de la caisse) : la portée recommandée par HubRise ne
// comprend pas inventory.read ; un refus (403) laisse les ruptures gérées
// dans AkilAI.
export async function lireInventaire(jeton: string, deps: DependancesHubrise = {}): Promise<EntreeInventaire[]> {
  try {
    const { corps } = await api(jeton, deps)("GET", "/location/inventory");
    return Array.isArray(corps) ? (corps as EntreeInventaire[]) : [];
  } catch (erreur) {
    if (erreur instanceof ErreurHubrise && (erreur.status === 403 || erreur.status === 404)) return [];
    throw erreur;
  }
}

// --- Clients (liste de clients du point de vente) ---------------------------------

export async function creerClientHubrise(jeton: string, listeId: string, client: Record<string, unknown>, deps: DependancesHubrise = {}): Promise<string> {
  const { corps } = await api(jeton, deps)("POST", `/customer_lists/${encodeURIComponent(listeId)}/customers`, client);
  const id = (corps as { id?: unknown } | null)?.id;
  if (typeof id !== "string" || !id) throw new ErreurHubrise("Réponse de HubRise incomplète.", 502);
  return id;
}

export async function modifierClientHubrise(jeton: string, listeId: string, clientId: string, client: Record<string, unknown>, deps: DependancesHubrise = {}) {
  await api(jeton, deps)("PATCH", `/customer_lists/${encodeURIComponent(listeId)}/customers/${encodeURIComponent(clientId)}`, client);
}

// Anonymisation (RGPD) : définitive chez HubRise, s'applique aussi aux
// commandes du client.
export async function anonymiserClientHubrise(jeton: string, listeId: string, clientId: string, deps: DependancesHubrise = {}) {
  await api(jeton, deps)("POST", `/customer_lists/${encodeURIComponent(listeId)}/customers/${encodeURIComponent(clientId)}/anonymise`);
}

export async function creerCommandeHubrise(jeton: string, corps: Record<string, unknown>, deps: DependancesHubrise = {}): Promise<{ id: string; status: string | null }> {
  const { corps: r } = await api(jeton, deps)("POST", "/location/orders", corps);
  const b = (r ?? {}) as { id?: string; status?: string };
  if (!b.id) throw new ErreurHubrise("Réponse de HubRise incomplète.", 502);
  return { id: b.id, status: b.status ?? null };
}

// Retrouve une commande déjà envoyée (essai précédent sans réponse).
export async function chercherCommandeParRef(jeton: string, privateRef: string, deps: DependancesHubrise = {}): Promise<{ id: string; status: string | null } | null> {
  const { corps } = await api(jeton, deps)("GET", `/location/orders?private_ref=${encodeURIComponent(privateRef)}`);
  const l = Array.isArray(corps) ? (corps as { id?: string; status?: string }[]) : [];
  return l[0]?.id ? { id: l[0].id, status: l[0].status ?? null } : null;
}

export async function lireCommandeHubrise(jeton: string, orderId: string, deps: DependancesHubrise = {}) {
  const { corps } = await api(jeton, deps)("GET", `/location/orders/${encodeURIComponent(orderId)}`);
  return (corps ?? {}) as { id?: string; status?: string; confirmed_time?: string | null; delivery?: Record<string, unknown> | null; custom_fields?: Record<string, unknown> };
}

export async function modifierStatutHubrise(jeton: string, orderId: string, statut: string, confirmedTime?: string | null, deps: DependancesHubrise = {}) {
  await api(jeton, deps)("PATCH", `/location/orders/${encodeURIComponent(orderId)}`, { status: statut, ...(confirmedTime ? { confirmed_time: confirmedTime } : {}) });
}
