import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { enregistrerClicAvis } from "@/lib/restaurant/fidelisation";
import { urlApplication } from "@/lib/url-application";

// Lien de la demande d'avis Google (R4) : le clic est compté (statistique
// « clics sur le lien »), puis le client est envoyé vers le lien d'avis
// actuel de l'établissement. Jeton aléatoire propre à chaque demande ; aucun
// numéro ni nom dans l'adresse. Jeton inconnu ou lien retiré : page d'accueil.

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  let lien: string | null = null;
  try {
    lien = await enregistrerClicAvis(createServiceClient(), jeton);
  } catch (erreur) {
    console.error("[restaurant] Clic d'avis non enregistré", { erreur: (erreur as Error)?.name });
  }
  const reponse = NextResponse.redirect(lien ?? urlApplication(), 302);
  reponse.headers.set("Cache-Control", "no-store");
  reponse.headers.set("Referrer-Policy", "no-referrer");
  return reponse;
}
