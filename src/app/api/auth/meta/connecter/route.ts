import { NextResponse, type NextRequest } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import {
  COOKIE_NONCE,
  nouveauNonce,
  signerStateMeta,
  urlAutorisationMeta,
  urlRetour,
} from "@/lib/meta-social/connexion";

// Bouton « Connecter Facebook & Instagram » (navigation complète) : state
// signé lié au gestionnaire de la session et à un nonce gardé dans un cookie
// httpOnly, puis redirection vers le dialogue Facebook Login for Business
// (config_id de l'app AkilAI Social). Retour : /api/auth/meta/callback.
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  let gestionnaire: { id: string };
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  try {
    const nonce = nouveauNonce();
    const url = urlAutorisationMeta(signerStateMeta(gestionnaire.id, nonce), urlRetour(request.nextUrl.origin));
    const reponse = NextResponse.redirect(url);
    reponse.cookies.set(COOKIE_NONCE, nonce, {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax",
      path: "/api/auth/meta",
      maxAge: 600,
    });
    return reponse;
  } catch (erreur) {
    console.error("[meta-social] Démarrage de la connexion impossible", { erreur: (erreur as Error).name });
    const destination = new URL("/dashboard/parametres", request.url);
    destination.searchParams.set("meta", "erreur");
    destination.hash = "facebook-instagram";
    return NextResponse.redirect(destination);
  }
}
