// ============================================================================
// Embedded Signup Meta : vérifications côté serveur (règle n° 10 de CLAUDE.md).
//
// Le jeton « business » obtenu en échange du code est celui de l'utilisateur
// système d'intégration créé par Meta dans le portefeuille du client. Il sert
// ici à vérifier le WABA et le numéro, puis il est gardé chiffré par la route
// de finalisation (jeton-compte.ts) pour gérer le compte du client ; jamais
// journalisé, jamais renvoyé au navigateur.
//
// Sources (Meta, décembre 2026) :
// - échange du code : GET https://graph.facebook.com/<version>/oauth/access_token
//   ?client_id&client_secret&code (code valable 5 minutes)
//   developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider
// - événement de fin en coexistence : FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING,
//   qui ne contient que waba_id
//   developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
// - champs du numéro : display_phone_number, is_on_biz_app, platform_type.
// ============================================================================

export const VERSION_GRAPH = process.env.META_GRAPH_VERSION || "v27.0";
const GRAPH = "https://graph.facebook.com";

export type EvenementInscription = "FINISH" | "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" | "FINISH_ONLY_WABA";

export class ErreurInscription extends Error {
  constructor(message: string, public statutHttp = 400) {
    super(message);
    this.name = "ErreurInscription";
  }
}

export type NumeroVerifie = {
  wabaId: string;
  phoneNumberId: string;
  numeroE164: string;
  nomAffiche: string | null;
  mode: "coexistence" | "api_seule";
  // Diagnostic sans secret (debug_token + champs du numéro), journalisé et
  // gardé pour le backoffice (channel_accounts.meta_diagnostic).
  diagnostic: DiagnosticJeton;
};

export type DiagnosticJeton = {
  type: string | null;
  app_id: string | null;
  application: string | null;
  user_id: string | null;
  scopes: string[];
  granular_scopes: { scope: string; target_ids: string[] | null }[];
  expires_at: number | null;
  data_access_expires_at: number | null;
  numero: { is_on_biz_app: boolean | null; platform_type: string | null };
};

type DonneesDebug = {
  is_valid?: boolean;
  type?: string;
  app_id?: string;
  application?: string;
  user_id?: string;
  scopes?: string[];
  granular_scopes?: { scope?: string; target_ids?: string[] }[];
  expires_at?: number;
  data_access_expires_at?: number;
};

// Extrait de debug_token sans aucune valeur secrète (jamais le jeton).
export function diagnosticDepuisDebug(debug: DonneesDebug | undefined): Omit<DiagnosticJeton, "numero"> {
  return {
    type: typeof debug?.type === "string" ? debug.type : null,
    app_id: typeof debug?.app_id === "string" ? debug.app_id : null,
    application: typeof debug?.application === "string" ? debug.application : null,
    user_id: typeof debug?.user_id === "string" ? debug.user_id : null,
    scopes: Array.isArray(debug?.scopes) ? debug.scopes.filter((x) => typeof x === "string") : [],
    granular_scopes: Array.isArray(debug?.granular_scopes)
      ? debug.granular_scopes
          .filter((g) => typeof g?.scope === "string")
          .map((g) => ({
            scope: g.scope as string,
            target_ids: Array.isArray(g.target_ids) ? g.target_ids.filter((x) => typeof x === "string") : null,
          }))
      : [],
    expires_at: typeof debug?.expires_at === "number" ? debug.expires_at : null,
    data_access_expires_at: typeof debug?.data_access_expires_at === "number" ? debug.data_access_expires_at : null,
  };
}

type RequeteGraph = (url: string, init?: RequestInit) => Promise<Response>;

export type DependancesMeta = { requete?: RequeteGraph };

function identifiantsApp() {
  const appId = process.env.NEXT_PUBLIC_META_APP_ID;
  const secret = process.env.META_APP_SECRET;
  if (!appId || !secret) throw new ErreurInscription("Connexion WhatsApp non configurée sur le serveur.", 500);
  return { appId, secret };
}

async function lireJson(reponse: Response) {
  return (await reponse.json().catch(() => null)) as Record<string, unknown> | null;
}

// Numéro affiché par Meta (ex. « +221 77 123 45 67 », « +1 555-136-5892 »)
// vers le format E.164 (« +221771234567 »).
export function versE164(numeroAffiche: string | null | undefined): string | null {
  if (!numeroAffiche) return null;
  const chiffres = numeroAffiche.replace(/\D/g, "");
  if (chiffres.length < 8 || chiffres.length > 15 || chiffres.startsWith("0")) return null;
  return `+${chiffres}`;
}

// Échange le code de l'Embedded Signup contre le jeton business du client.
export async function echangerCode(code: string, deps: DependancesMeta = {}): Promise<string> {
  const requete = deps.requete ?? fetch;
  const { appId, secret } = identifiantsApp();
  const url = new URL(`${GRAPH}/${VERSION_GRAPH}/oauth/access_token`);
  url.searchParams.set("client_id", appId);
  url.searchParams.set("client_secret", secret);
  url.searchParams.set("code", code);
  const reponse = await requete(url.toString(), { cache: "no-store" });
  const corps = await lireJson(reponse);
  if (!reponse.ok || typeof corps?.access_token !== "string") {
    throw new ErreurInscription(
      "Meta a refusé la connexion (code expiré ou déjà utilisé). Relancez « Connecter mon WhatsApp »."
    );
  }
  return corps.access_token;
}

type NumeroGraph = {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  is_on_biz_app?: boolean;
  platform_type?: string;
};

// Vérifie avec le jeton business que le WABA est bien partagé avec l'app et
// que le numéro y appartient, puis renvoie le numéro au format E.164.
export async function verifierWabaEtNumero(
  jeton: string,
  demande: { wabaId: string; phoneNumberId: string | null; evenement: EvenementInscription },
  deps: DependancesMeta = {}
): Promise<NumeroVerifie> {
  const requete = deps.requete ?? fetch;
  const { appId, secret } = identifiantsApp();

  // 1. Le jeton est valide, émis pour NOTRE app, et donne accès à ce WABA.
  const urlDebug = new URL(`${GRAPH}/${VERSION_GRAPH}/debug_token`);
  urlDebug.searchParams.set("input_token", jeton);
  urlDebug.searchParams.set("access_token", `${appId}|${secret}`);
  const reponseDebug = await requete(urlDebug.toString(), { cache: "no-store" });
  const debug = (await lireJson(reponseDebug))?.data as DonneesDebug | undefined;
  // Journal de diagnostic (portées, type, app ; jamais le jeton), avant toute
  // vérification pour qu'un refus reste explicable.
  console.info("[meta-inscription] Diagnostic du jeton", {
    waba: demande.wabaId,
    http: reponseDebug.status,
    valide: debug?.is_valid === true,
    ...diagnosticDepuisDebug(debug),
  });
  if (!reponseDebug.ok || !debug?.is_valid || debug.app_id !== appId) {
    throw new ErreurInscription("Jeton Meta invalide pour l'application AkilAI.");
  }
  const portee = debug.granular_scopes?.find((s) => s.scope === "whatsapp_business_management");
  if (!portee) throw new ErreurInscription("Permission whatsapp_business_management non accordée.");
  if (Array.isArray(portee.target_ids) && portee.target_ids.length > 0 && !portee.target_ids.includes(demande.wabaId)) {
    throw new ErreurInscription("Ce compte WhatsApp Business n'a pas été partagé avec AkilAI.");
  }

  // 2. Numéros du WABA, lus avec le jeton du client.
  const urlNumeros = new URL(`${GRAPH}/${VERSION_GRAPH}/${encodeURIComponent(demande.wabaId)}/phone_numbers`);
  urlNumeros.searchParams.set("fields", "id,display_phone_number,verified_name,is_on_biz_app,platform_type");
  const reponseNumeros = await requete(urlNumeros.toString(), {
    headers: { Authorization: `Bearer ${jeton}` },
    cache: "no-store",
  });
  const corpsNumeros = await lireJson(reponseNumeros);
  if (!reponseNumeros.ok) {
    throw new ErreurInscription("Impossible de lire les numéros de ce compte WhatsApp Business.");
  }
  const numeros = (Array.isArray(corpsNumeros?.data) ? corpsNumeros.data : []) as NumeroGraph[];

  // 3. Le bon numéro : celui renvoyé par Meta (FINISH), sinon — coexistence,
  //    où l'événement ne contient pas phone_number_id — le seul numéro de
  //    l'app WhatsApp Business du WABA.
  let numero: NumeroGraph | undefined;
  if (demande.phoneNumberId) {
    numero = numeros.find((n) => n.id === demande.phoneNumberId);
    if (!numero) throw new ErreurInscription("Ce numéro n'appartient pas au compte WhatsApp Business indiqué.");
  } else {
    const candidats = numeros.filter((n) => n.is_on_biz_app);
    const liste = candidats.length > 0 ? candidats : numeros;
    if (liste.length !== 1 || !liste[0].id) {
      throw new ErreurInscription(
        liste.length === 0
          ? "Aucun numéro trouvé sur ce compte WhatsApp Business."
          : "Plusieurs numéros sur ce compte WhatsApp Business : contactez le support AkilAI."
      );
    }
    numero = liste[0];
  }

  const numeroE164 = versE164(numero.display_phone_number);
  if (!numeroE164 || !numero.id) throw new ErreurInscription("Numéro renvoyé par Meta illisible.");

  const coexistence =
    demande.evenement === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || numero.is_on_biz_app === true;

  return {
    wabaId: demande.wabaId,
    phoneNumberId: numero.id,
    numeroE164,
    nomAffiche: numero.verified_name ?? null,
    mode: coexistence ? "coexistence" : "api_seule",
    diagnostic: {
      ...diagnosticDepuisDebug(debug),
      numero: {
        is_on_biz_app: typeof numero.is_on_biz_app === "boolean" ? numero.is_on_biz_app : null,
        platform_type: numero.platform_type ?? null,
      },
    },
  };
}
