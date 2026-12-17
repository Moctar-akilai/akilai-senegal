import { NextResponse, type NextRequest } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { createServiceClient } from "@/lib/supabase/service";
import { cheminCookie, cookieNonce, nouveauNonce, signerState, urlRetourPublication } from "@/lib/publication/comptes/comptes";
import { estIdFournisseur, fournisseurComptes } from "@/lib/publication/comptes/fournisseurs";
import { lireReglagesPublication } from "@/lib/publication/modules";
import { FOURNISSEURS_PARCOURS } from "@/lib/auth/parcours-examen";

// « Connecter LinkedIn / TikTok / YouTube » (navigation complète) :
// /api/auth/linkedin|linkedin-profil|tiktok|youtube/connecter. state signé lié
// au gestionnaire de la session et à un nonce gardé dans un cookie httpOnly
// limité à /api/auth/<fournisseur>, puis redirection vers le réseau.
export const runtime = "nodejs";

function retourParametres(request: NextRequest, params: Record<string, string>) {
  const destination = new URL("/dashboard/parametres", request.url);
  for (const [k, v] of Object.entries(params)) destination.searchParams.set(k, v);
  destination.hash = "publication";
  return NextResponse.redirect(destination);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ fournisseur: string }> }) {
  const { fournisseur } = await params;
  if (!estIdFournisseur(fournisseur)) return NextResponse.json({ ok: false, error: "Introuvable." }, { status: 404 });

  let gestionnaire: Awaited<ReturnType<typeof getGestionnaireActuel>>;
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  // Compte d'examen : seulement les fournisseurs du parcours.
  if (gestionnaire.parcoursExamen && !FOURNISSEURS_PARCOURS[gestionnaire.parcoursExamen].includes(fournisseur)) {
    return NextResponse.json({ ok: false, error: "Introuvable." }, { status: 404 });
  }

  const reglages = await lireReglagesPublication(createServiceClient(), gestionnaire.id);
  if (!reglages.moduleActif) return NextResponse.json({ ok: false, error: "Introuvable." }, { status: 404 });

  const f = fournisseurComptes(fournisseur);
  if (!f.configure()) return retourParametres(request, { pub: "non_configure", reseau: fournisseur });

  try {
    const nonce = nouveauNonce();
    const url = f.urlAutorisation(signerState(fournisseur, gestionnaire.id, nonce), urlRetourPublication(fournisseur, request.nextUrl.origin));
    const reponse = NextResponse.redirect(url);
    reponse.cookies.set(cookieNonce(fournisseur), nonce, {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax",
      path: cheminCookie(fournisseur),
      maxAge: 600,
    });
    return reponse;
  } catch (erreur) {
    console.error("[publication] Démarrage de la connexion impossible", { fournisseur, erreur: (erreur as Error).name });
    return retourParametres(request, { pub: "erreur", reseau: fournisseur });
  }
}
