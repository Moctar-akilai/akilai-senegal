import { NextResponse, type NextRequest } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { createServiceClient } from "@/lib/supabase/service";
import {
  COOKIE_NONCE,
  echangerCodeMeta,
  enregistrerPagesEnAttente,
  listerPagesMeta,
  urlRetour,
  verifierStateMeta,
} from "@/lib/meta-social/connexion";
import { ErreurGraph } from "@/lib/meta-social/graph";

// Retour du dialogue Facebook Login for Business (app AkilAI Social).
// state vérifié (signature, expiration, nonce du cookie, gestionnaire de la
// session) ; code échangé côté serveur ; le jeton d'utilisateur ne sert qu'à
// lister les Pages et n'est jamais stocké. Le client choisit ensuite ses
// Pages dans les Paramètres (?meta=choisir&s=<sélection>).
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const redirection = (params: Record<string, string>) => {
    const destination = new URL("/dashboard/parametres", url.origin);
    for (const [k, v] of Object.entries(params)) destination.searchParams.set(k, v);
    destination.hash = "facebook-instagram";
    const reponse = NextResponse.redirect(destination);
    reponse.cookies.set(COOKIE_NONCE, "", { path: "/api/auth/meta", maxAge: 0 });
    return reponse;
  };

  let gestionnaireSession: string | null = null;
  try {
    gestionnaireSession = (await getGestionnaireActuel()).id;
  } catch {
    return NextResponse.redirect(new URL("/login", url.origin));
  }

  const gestionnaireId = verifierStateMeta(
    url.searchParams.get("state"),
    request.cookies.get(COOKIE_NONCE)?.value,
    gestionnaireSession
  );
  if (!gestionnaireId) {
    console.warn("[meta-social] Retour OAuth refusé : state invalide");
    return redirection({ meta: "erreur", raison: "state" });
  }
  if (url.searchParams.get("error")) {
    return redirection({ meta: "annule" });
  }
  const code = url.searchParams.get("code");
  if (!code) return redirection({ meta: "erreur", raison: "code" });

  try {
    const jetonUtilisateur = await echangerCodeMeta(code, urlRetour(url.origin));
    const { metaUserId, pages } = await listerPagesMeta(jetonUtilisateur);
    if (pages.length === 0) return redirection({ meta: "aucune_page" });
    const attenteId = await enregistrerPagesEnAttente(createServiceClient(), gestionnaireId, metaUserId, pages);
    return redirection({ meta: "choisir", s: attenteId });
  } catch (erreur) {
    console.error("[meta-social] Retour OAuth impossible", {
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
      code: erreur instanceof ErreurGraph ? erreur.code : undefined,
    });
    return redirection({ meta: "erreur", raison: "echange" });
  }
}
