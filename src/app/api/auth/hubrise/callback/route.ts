import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { createServiceClient } from "@/lib/supabase/service";
import { echangerCode, ErreurHubrise } from "@/lib/restaurant/hubrise/api";
import {
  CHEMIN_COOKIE_HUBRISE,
  connexionAvecJeton,
  COOKIE_NONCE_HUBRISE,
  enregistrerConnexionHubrise,
  ErreurConnexionHubrise,
  verifierStateHubrise,
} from "@/lib/restaurant/hubrise/connexion";
import { synchroniserCatalogue } from "@/lib/restaurant/hubrise/synchro";

// Retour OAuth de HubRise : https://app.akilai.sn/api/auth/hubrise/callback.
// state vérifié (signature, expiration, nonce du cookie, gestionnaire de la
// session) ; code (10 min, usage unique) échangé côté serveur en HTTP Basic ;
// jeton chiffré avec les identifiants de compte, point de vente, catalogue et
// liste clients ; callback HubRise enregistré. Jamais de jeton dans l'URL ni
// les journaux.
export const runtime = "nodejs";
export const maxDuration = 60;

const RAISONS: Record<number, string> = { 404: "etablissement", 409: "deja_connecte" };

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const redirection = (e: string | null, p: Record<string, string>) => {
    const d = new URL("/dashboard/restaurant/reglages", url.origin);
    d.searchParams.set("vue", "connexions");
    if (e) d.searchParams.set("e", e);
    for (const [k, v] of Object.entries(p)) d.searchParams.set(k, v);
    const reponse = NextResponse.redirect(d);
    reponse.cookies.set(COOKIE_NONCE_HUBRISE, "", { path: CHEMIN_COOKIE_HUBRISE, maxAge: 0 });
    return reponse;
  };

  let gestionnaireSession: string;
  try {
    gestionnaireSession = (await getGestionnaireActuel()).id;
  } catch {
    return NextResponse.redirect(new URL("/login", url.origin));
  }
  const etablissementId = verifierStateHubrise(url.searchParams.get("state"), request.cookies.get(COOKIE_NONCE_HUBRISE)?.value, gestionnaireSession);
  if (url.searchParams.get("error")) return redirection(etablissementId, { hubrise: "annule" });
  if (!etablissementId) {
    console.warn("[hubrise] Retour OAuth refusé : state invalide");
    return redirection(null, { hubrise: "erreur", raison: "state" });
  }
  const code = url.searchParams.get("code");
  if (!code) return redirection(etablissementId, { hubrise: "erreur", raison: "code" });

  const supabase = createServiceClient();
  try {
    const jeton = await echangerCode(code);
    await enregistrerConnexionHubrise(supabase, gestionnaireSession, etablissementId, jeton);
    // Menu déjà réglé sur la caisse (reconnexion) : synchronisation tout de suite.
    after(async () => {
      const cx = await connexionAvecJeton(supabase, { etablissementId, gestionnaireId: gestionnaireSession });
      if (cx) await synchroniserCatalogue(supabase, cx, { forcer: true }).catch(() => undefined);
    });
    return redirection(etablissementId, { hubrise: "connecte" });
  } catch (erreur) {
    console.error("[hubrise] Retour OAuth impossible", {
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
      status: erreur instanceof ErreurHubrise ? erreur.status : erreur instanceof ErreurConnexionHubrise ? erreur.status : undefined,
    });
    if (erreur instanceof ErreurConnexionHubrise) {
      if (erreur.message.startsWith("La devise")) return redirection(etablissementId, { hubrise: "erreur", raison: "devise" });
      if (erreur.message.startsWith("Choisissez")) return redirection(etablissementId, { hubrise: "erreur", raison: "point_de_vente" });
      return redirection(etablissementId, { hubrise: "erreur", raison: RAISONS[erreur.status] ?? "enregistrement" });
    }
    return redirection(etablissementId, { hubrise: "erreur", raison: "echange" });
  }
}
