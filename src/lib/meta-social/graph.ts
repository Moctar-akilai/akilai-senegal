import { VERSION_GRAPH } from "@/lib/whatsapp/meta-inscription";

// ============================================================================
// Appels à l'API Graph pour l'app Meta n° 2 « AkilAI Social » (Facebook et
// Instagram). Ne jamais utiliser ici META_APP_ID / META_APP_SECRET (app
// WhatsApp) : seulement META_SOCIAL_APP_ID / META_SOCIAL_APP_SECRET.
//
// Les jetons passent dans l'en-tête Authorization (jamais dans l'URL, qui
// peut finir dans des journaux) ; les erreurs ne gardent que le code, le
// sous-code et le type Meta, jamais le corps complet.
// ============================================================================

export const GRAPH = "https://graph.facebook.com";
export { VERSION_GRAPH };

export type Requete = (url: string, init?: RequestInit) => Promise<Response>;

export class ErreurGraph extends Error {
  constructor(
    message: string,
    public statut: number,
    public code?: number,
    public sousCode?: number
  ) {
    super(message);
    this.name = "ErreurGraph";
  }

  // Jeton expiré ou révoqué (code 190 OAuthException, 102 session) : la
  // connexion est « à reconnecter ».
  get jetonInvalide() {
    return this.code === 190 || this.code === 102;
  }
}

export function identifiantsApp() {
  const appId = process.env.META_SOCIAL_APP_ID;
  const secret = process.env.META_SOCIAL_APP_SECRET;
  if (!appId || !secret) throw new Error("META_SOCIAL_APP_ID ou META_SOCIAL_APP_SECRET n'est pas configurée.");
  return { appId, secret };
}

type OptionsAppel = {
  methode?: "GET" | "POST" | "DELETE";
  jeton?: string;
  query?: Record<string, string>;
  corps?: Record<string, unknown>;
  requete?: Requete;
};

export async function appelGraph<T = Record<string, unknown>>(chemin: string, options: OptionsAppel = {}): Promise<T> {
  const url = new URL(`${GRAPH}/${VERSION_GRAPH}/${chemin.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  if (options.jeton) headers.Authorization = `Bearer ${options.jeton}`;
  if (options.corps) headers["Content-Type"] = "application/json";

  const reponse = await (options.requete ?? fetch)(url.toString(), {
    method: options.methode ?? "GET",
    headers,
    body: options.corps ? JSON.stringify(options.corps) : undefined,
    cache: "no-store",
  });
  const json = (await reponse.json().catch(() => ({}))) as Record<string, unknown>;
  if (!reponse.ok || json.error) {
    const e = (json.error ?? {}) as { message?: string; code?: number; error_subcode?: number; type?: string };
    throw new ErreurGraph(
      `Graph ${reponse.status} ${e.type ?? ""} ${e.code ?? ""}`.trim(),
      reponse.status,
      e.code,
      e.error_subcode
    );
  }
  return json as T;
}
