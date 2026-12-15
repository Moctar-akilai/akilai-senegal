import { NextResponse, type NextRequest } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { createServiceClient } from "@/lib/supabase/service";
import {
  cheminCookie,
  cookieNonce,
  enregistrerAttente,
  enregistrerComptes,
  ErreurCompte,
  urlRetourPublication,
  verifierState,
} from "@/lib/publication/comptes/comptes";
import { estIdFournisseur, fournisseurComptes } from "@/lib/publication/comptes/fournisseurs";
import { ErreurApi } from "@/lib/publication/comptes/http";

// Retour OAuth de LinkedIn (page ou profil), TikTok et YouTube. state vérifié
// (signature propre au fournisseur, expiration, nonce du cookie, gestionnaire
// de la session) ; code échangé côté serveur ; comptes listés. Un seul compte
// → connecté tout de suite ; plusieurs (pages LinkedIn) → choix dans les
// Paramètres (?pub=choisir&s=<sélection>). Jamais de jeton dans l'URL ni les
// journaux.
export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ fournisseur: string }> }) {
  const { fournisseur } = await params;
  if (!estIdFournisseur(fournisseur)) return NextResponse.json({ ok: false, error: "Introuvable." }, { status: 404 });
  const url = request.nextUrl;
  const redirection = (p: Record<string, string>) => {
    const destination = new URL("/dashboard/parametres", url.origin);
    destination.searchParams.set("reseau", fournisseur);
    for (const [k, v] of Object.entries(p)) destination.searchParams.set(k, v);
    destination.hash = "publication";
    const reponse = NextResponse.redirect(destination);
    reponse.cookies.set(cookieNonce(fournisseur), "", { path: cheminCookie(fournisseur), maxAge: 0 });
    return reponse;
  };

  let gestionnaireSession: string;
  try {
    gestionnaireSession = (await getGestionnaireActuel()).id;
  } catch {
    return NextResponse.redirect(new URL("/login", url.origin));
  }

  const gestionnaireId = verifierState(fournisseur, url.searchParams.get("state"), request.cookies.get(cookieNonce(fournisseur))?.value, gestionnaireSession);
  if (!gestionnaireId) {
    console.warn("[publication] Retour OAuth refusé : state invalide", { fournisseur });
    return redirection({ pub: "erreur", raison: "state" });
  }
  if (url.searchParams.get("error")) return redirection({ pub: "annule" });
  const code = url.searchParams.get("code");
  if (!code) return redirection({ pub: "erreur", raison: "code" });

  const f = fournisseurComptes(fournisseur);
  const supabase = createServiceClient();
  try {
    const jetons = await f.echangerCode(code, urlRetourPublication(fournisseur, url.origin));
    const comptes = await f.listerComptes(jetons);
    if (comptes.length === 0) return redirection({ pub: "aucun_compte" });
    if (comptes.length === 1) {
      await enregistrerComptes(supabase, gestionnaireId, fournisseur, jetons, comptes);
      return redirection({ pub: "connecte" });
    }
    const attenteId = await enregistrerAttente(supabase, gestionnaireId, fournisseur, jetons, comptes);
    return redirection({ pub: "choisir", s: attenteId });
  } catch (erreur) {
    console.error("[publication] Retour OAuth impossible", {
      fournisseur,
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
      statut: erreur instanceof ErreurApi ? erreur.statut : undefined,
      code: erreur instanceof ErreurApi ? erreur.code : undefined,
    });
    if (erreur instanceof ErreurCompte && erreur.statut === 400) return redirection({ pub: "autorisations" });
    return redirection({ pub: "erreur", raison: "echange" });
  }
}
