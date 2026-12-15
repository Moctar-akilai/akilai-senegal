// ============================================================================
// Appels HTTP des API de publication (LinkedIn, TikTok, YouTube) : fetch
// injectable pour les tests, erreurs typées. Jamais de jeton dans une URL ni
// dans un journal : les jetons passent dans l'en-tête Authorization ou dans le
// corps d'un formulaire envoyé au serveur OAuth du réseau.
// ============================================================================

export type Requete = (url: string, init?: RequestInit) => Promise<Response>;

export type FournisseurApi = "linkedin" | "tiktok" | "youtube";

export class ErreurApi extends Error {
  constructor(
    public fournisseur: FournisseurApi,
    public statut: number,
    // Code d'erreur du réseau (invalid_grant, quotaExceeded, spam_risk…).
    public code: string | null,
    // Détail technique (message du réseau), jamais montré tel quel au client.
    public detail: string | null,
    // Délai demandé par le réseau (Retry-After), en secondes.
    public reessayerApresS: number | null = null
  ) {
    super(`${fournisseur} ${statut} ${code ?? ""}`.trim());
    this.name = "ErreurApi";
  }
}

export const requeteParDefaut: Requete = (url, init) => fetch(url, init);

function retryAfter(reponse: Response) {
  const v = reponse.headers.get("retry-after");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// Extrait le code d'erreur des formats des trois réseaux :
// - OAuth (tous) : { error: "invalid_grant", error_description }
// - TikTok API : { error: { code: "spam_risk_too_many_posts", message } }
// - Google API : { error: { code: 403, message, errors: [{ reason: "quotaExceeded" }] } }
// - LinkedIn : { status: 422, serviceErrorCode, code: "…", message }
export function codeErreur(corps: unknown): { code: string | null; detail: string | null } {
  if (!corps || typeof corps !== "object") return { code: null, detail: null };
  const c = corps as Record<string, unknown>;
  if (typeof c.error === "string") return { code: c.error, detail: typeof c.error_description === "string" ? c.error_description : null };
  if (c.error && typeof c.error === "object") {
    const e = c.error as Record<string, unknown>;
    const raisons = Array.isArray(e.errors) ? (e.errors as Record<string, unknown>[]) : [];
    const raison = raisons.find((r) => typeof r.reason === "string")?.reason as string | undefined;
    const code = raison ?? (typeof e.code === "string" ? e.code : typeof e.status === "string" ? e.status : null);
    return { code: code ?? null, detail: typeof e.message === "string" ? e.message : null };
  }
  if (typeof c.code === "string" || typeof c.serviceErrorCode === "number") {
    return {
      code: typeof c.code === "string" ? c.code : String(c.serviceErrorCode),
      detail: typeof c.message === "string" ? c.message : null,
    };
  }
  return { code: null, detail: typeof c.message === "string" ? c.message : null };
}

async function lireCorps(reponse: Response): Promise<unknown> {
  const texte = await reponse.text();
  if (!texte) return null;
  try {
    return JSON.parse(texte);
  } catch {
    return texte.slice(0, 300);
  }
}

// Appel JSON : lève ErreurApi si le statut n'est pas 2xx, ou si TikTok
// renvoie un code d'erreur différent de « ok » dans un 200.
export async function appelJson<T>(fournisseur: FournisseurApi, url: string, init: RequestInit, requete: Requete = requeteParDefaut): Promise<{ corps: T; reponse: Response }> {
  let reponse: Response;
  try {
    reponse = await requete(url, init);
  } catch {
    throw new ErreurApi(fournisseur, 0, "reseau", "Réseau injoignable.");
  }
  const corps = await lireCorps(reponse);
  if (!reponse.ok) {
    const { code, detail } = codeErreur(corps);
    throw new ErreurApi(fournisseur, reponse.status, code, detail, retryAfter(reponse));
  }
  if (fournisseur === "tiktok" && corps && typeof corps === "object") {
    const e = (corps as { error?: { code?: string; message?: string } }).error;
    if (e && typeof e === "object" && e.code && e.code !== "ok") throw new ErreurApi(fournisseur, reponse.status, e.code, e.message ?? null);
  }
  return { corps: corps as T, reponse };
}

export function corpsFormulaire(valeurs: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(valeurs).toString(),
  };
}

// L'erreur dit-elle que l'autorisation n'est plus valable (jeton révoqué,
// expiré, mot de passe changé…) ? Le compte doit alors être reconnecté.
export function estErreurAutorisation(e: unknown) {
  if (!(e instanceof ErreurApi)) return false;
  if (e.code && ["invalid_grant", "invalid_token", "access_token_invalid", "unauthorized_client", "REVOKED_ACCESS_TOKEN", "EXPIRED_ACCESS_TOKEN", "authError"].includes(e.code)) return true;
  return e.statut === 401;
}
