import { ErreurLivraison } from "../livraison/livraison-commun";
import { PORTEE_STUART, traduireErreurStuart, urlStuart } from "./stuart-commun";

// ============================================================================
// Appels à l'API Stuart (côté serveur seulement). Documentation :
// api-docs.stuart.com. Le jeton passe dans l'en-tête Authorization: Bearer,
// l'identifiant et le secret du client dans le corps de la demande de jeton
// (x-www-form-urlencoded) ; rien de tout cela n'est journalisé. Délai de
// 12 s par appel ; fetch est injectable pour les tests.
// ============================================================================

export type Fetch = typeof fetch;
export type DependancesStuart = { fetch?: Fetch; maintenant?: () => Date };
const DELAI_MS = 12_000;

const SANS_LIVREUR = new Set(["LOCATION_TEMPORARILY_UNAVAILABLE"]);

export class ErreurStuart extends ErreurLivraison {
  donnees: unknown;
  constructor(code: string | null, status: number | null, texte?: string, donnees?: unknown) {
    const t = traduireErreurStuart(code, status);
    super(texte ?? t.texte, { status, code, definitif: t.definitif, livraisonImpossible: t.livraisonImpossible === true, sansLivreur: !!code && SANS_LIVREUR.has(code) });
    this.name = "ErreurStuart";
    this.donnees = donnees ?? null;
  }
}

async function lire(reponse: Response) {
  const texte = await reponse.text();
  try {
    return texte ? (JSON.parse(texte) as unknown) : null;
  } catch {
    return null;
  }
}

// Jeton client_credentials (1 mois). 401 : invalid_client / invalid_grant.
export async function demanderJetonStuart(identifiants: { client_id: string; client_secret: string }, modeTest: boolean, deps: DependancesStuart = {}) {
  const f = deps.fetch ?? fetch;
  let reponse: Response;
  try {
    reponse = await f(`${urlStuart(modeTest)}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: identifiants.client_id, client_secret: identifiants.client_secret, grant_type: "client_credentials", scope: PORTEE_STUART }).toString(),
      signal: AbortSignal.timeout(DELAI_MS),
    });
  } catch {
    throw new ErreurStuart(null, null, "Stuart est injoignable pour le moment : réessayez dans un instant.");
  }
  const corps = (await lire(reponse)) as Record<string, unknown> | null;
  if (!reponse.ok || typeof corps?.access_token !== "string") {
    const code = typeof corps?.error === "string" ? corps.error : null;
    if (reponse.status === 401 || code === "invalid_client" || code === "invalid_grant") {
      throw new ErreurStuart("invalid_client", 401, `Stuart refuse ce Client ID ou ce Client Secret pour l'environnement ${modeTest ? "de test" : "de production"} : copiez-les à nouveau, et cochez ou décochez « Identifiants de test » selon leur origine.`);
    }
    if (reponse.status === 429) throw new ErreurStuart(null, 429, "Trop de demandes de connexion envoyées à Stuart : réessayez dans quelques minutes.");
    throw new ErreurStuart(code, reponse.status >= 500 ? reponse.status : 400, reponse.status >= 500 ? undefined : "Stuart a refusé la demande de connexion.");
  }
  const expire = typeof corps.expires_in === "number" && corps.expires_in > 0 ? corps.expires_in : 30 * 24 * 3600;
  return { jeton: corps.access_token, expireDansSecondes: expire };
}

export async function appelerStuart(jeton: string, modeTest: boolean, methode: "GET" | "POST" | "DELETE", chemin: string, corps: unknown, deps: DependancesStuart = {}) {
  const f = deps.fetch ?? fetch;
  let reponse: Response;
  try {
    reponse = await f(`${urlStuart(modeTest)}${chemin}`, {
      method: methode,
      headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json", Accept: "application/json" },
      ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
      signal: AbortSignal.timeout(DELAI_MS),
    });
  } catch {
    throw new ErreurStuart(null, null);
  }
  const json = await lire(reponse);
  if (!reponse.ok) {
    const o = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
    throw new ErreurStuart(typeof o.error === "string" ? o.error : null, reponse.status, undefined, o.data);
  }
  return json ?? {};
}

const objet = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const tarifStuart = async (jeton: string, modeTest: boolean, corps: unknown, deps?: DependancesStuart) => objet(await appelerStuart(jeton, modeTest, "POST", "/v2/jobs/pricing", corps, deps));
export const creerJobStuart = async (jeton: string, modeTest: boolean, corps: unknown, deps?: DependancesStuart) => objet(await appelerStuart(jeton, modeTest, "POST", "/v2/jobs", corps, deps));
export const lireJobStuart = async (jeton: string, modeTest: boolean, jobId: string, deps?: DependancesStuart) =>
  objet(await appelerStuart(jeton, modeTest, "GET", `/v2/jobs/${encodeURIComponent(jobId)}`, undefined, deps));
// Recherche d'une course par sa référence (après un résultat ambigu).
export async function chercherJobStuart(jeton: string, modeTest: boolean, reference: string, deps?: DependancesStuart) {
  const r = await appelerStuart(jeton, modeTest, "GET", `/v2/jobs?client_reference=${encodeURIComponent(reference)}&page=1&per_page=5`, undefined, deps);
  const liste = Array.isArray(r) ? r : Array.isArray(objet(r).jobs) ? (objet(r).jobs as unknown[]) : [];
  return liste.map(objet).find((j) => Array.isArray(j.deliveries) && (j.deliveries as unknown[]).some((d) => objet(d).client_reference === reference)) ?? null;
}
export const annulerLivraisonStuart = (jeton: string, modeTest: boolean, livraisonId: string, corps: unknown, deps?: DependancesStuart) =>
  appelerStuart(jeton, modeTest, "POST", `/v2/deliveries/${encodeURIComponent(livraisonId)}/cancel`, corps, deps);
export const creerWebhookStuart = async (jeton: string, modeTest: boolean, corps: unknown, deps?: DependancesStuart) => objet(await appelerStuart(jeton, modeTest, "POST", "/v2/webhooks", corps, deps));
export const supprimerWebhookStuart = (jeton: string, modeTest: boolean, id: string, deps?: DependancesStuart) => appelerStuart(jeton, modeTest, "DELETE", `/v2/webhooks/${encodeURIComponent(id)}`, undefined, deps);
