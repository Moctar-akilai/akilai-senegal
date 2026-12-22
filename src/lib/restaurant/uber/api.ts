import { ErreurLivraison } from "../livraison/livraison-commun";
import { traduireErreurUber } from "./uber-commun";

// ============================================================================
// Appels à l'API Uber Direct (côté serveur seulement). Documentation :
// developer.uber.com/docs/deliveries. Le jeton passe dans l'en-tête
// Authorization: Bearer, l'identifiant et le secret du client dans le corps
// de la demande de jeton (x-www-form-urlencoded) ; rien de tout cela n'est
// journalisé. fetch est injectable pour les tests.
// ============================================================================

export const URL_JETON_UBER = "https://auth.uber.com/oauth/v2/token";
export const URL_API_UBER = "https://api.uber.com/v1";
export const PORTEE_UBER = "eats.deliveries";

export type Fetch = typeof fetch;
export type DependancesUber = { fetch?: Fetch; maintenant?: () => Date };
const DELAI_MS = 12_000;

// Erreur Uber traduite (cadre commun des prestataires, migration 049).
const SANS_LIVREUR = new Set(["couriers_busy", "robo_couriers_busy", "address_undeliverable_limited_couriers"]);
export class ErreurUber extends ErreurLivraison {
  constructor(code: string | null, status: number | null, texte?: string) {
    const t = traduireErreurUber(code, status);
    super(texte ?? t.texte, { status, code, definitif: t.definitif, livraisonImpossible: "livraisonImpossible" in t && t.livraisonImpossible === true, sansLivreur: !!code && SANS_LIVREUR.has(code) });
    this.name = "ErreurUber";
  }
}

async function lire(reponse: Response) {
  const texte = await reponse.text();
  try {
    return texte ? (JSON.parse(texte) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Jeton client_credentials (30 jours). Erreurs de la doc : invalid_client,
// invalid_scope, invalid_request, unauthorized, server_error.
export async function demanderJeton(identifiants: { client_id: string; client_secret: string }, deps: DependancesUber = {}) {
  const f = deps.fetch ?? fetch;
  let reponse: Response;
  try {
    reponse = await f(URL_JETON_UBER, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: identifiants.client_id, client_secret: identifiants.client_secret, grant_type: "client_credentials", scope: PORTEE_UBER }).toString(),
      signal: AbortSignal.timeout(DELAI_MS),
    });
  } catch {
    throw new ErreurUber(null, null, "Uber est injoignable pour le moment : réessayez dans un instant.");
  }
  const corps = await lire(reponse);
  if (!reponse.ok || typeof corps?.access_token !== "string") {
    const code = typeof corps?.error === "string" ? corps.error : null;
    if (code === "invalid_client" || reponse.status === 401) throw new ErreurUber("unauthorized", 401, "Uber refuse ce Client ID ou ce Client Secret : copiez-les à nouveau depuis l'onglet Developer.");
    if (code === "invalid_scope") throw new ErreurUber("unauthorized", 403, "Ces identifiants n'ont pas accès aux livraisons Uber Direct (portée eats.deliveries).");
    if (reponse.status === 429) throw new ErreurUber("customer_limited", 429, "Trop de demandes de connexion envoyées à Uber : réessayez dans une heure.");
    throw new ErreurUber(code, reponse.status >= 500 ? reponse.status : 400, reponse.status >= 500 ? undefined : "Uber a refusé la demande de connexion.");
  }
  const expire = typeof corps.expires_in === "number" && corps.expires_in > 0 ? corps.expires_in : 2_592_000;
  return { jeton: corps.access_token, expireDansSecondes: expire };
}

export async function appelerUber(jeton: string, methode: "GET" | "POST", chemin: string, corps: unknown, deps: DependancesUber = {}) {
  const f = deps.fetch ?? fetch;
  let reponse: Response;
  try {
    reponse = await f(`${URL_API_UBER}${chemin}`, {
      method: methode,
      headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" },
      ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
      signal: AbortSignal.timeout(DELAI_MS),
    });
  } catch {
    throw new ErreurUber("request_timeout", null);
  }
  const json = await lire(reponse);
  if (!reponse.ok) throw new ErreurUber(typeof json?.code === "string" ? json.code : null, reponse.status);
  return json ?? {};
}

const chemin = (customerId: string, suite: string) => `/customers/${encodeURIComponent(customerId)}${suite}`;

export const devisUber = (jeton: string, customerId: string, corps: unknown, deps?: DependancesUber) => appelerUber(jeton, "POST", chemin(customerId, "/delivery_quotes"), corps, deps);
export const creerLivraisonUber = (jeton: string, customerId: string, corps: unknown, deps?: DependancesUber) => appelerUber(jeton, "POST", chemin(customerId, "/deliveries"), corps, deps);
export const lireLivraisonUber = (jeton: string, customerId: string, id: string, deps?: DependancesUber) => appelerUber(jeton, "GET", chemin(customerId, `/deliveries/${encodeURIComponent(id)}`), undefined, deps);
export const annulerLivraisonUber = (jeton: string, customerId: string, id: string, corps: unknown, deps?: DependancesUber) =>
  appelerUber(jeton, "POST", chemin(customerId, `/deliveries/${encodeURIComponent(id)}/cancel`), corps, deps);
