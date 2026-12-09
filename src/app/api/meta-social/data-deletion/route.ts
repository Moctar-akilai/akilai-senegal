import type { NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import {
  enregistrerDemandeSuppression,
  lireSignedRequest,
  signedRequestDeLaRequete,
  supprimerDonnees,
  urlStatutSuppression,
} from "@/lib/meta-social/conformite";

// Rappel de suppression des données de l'app AkilAI Social. Répond
// { url, confirmation_code } (format attendu par Meta) ; la page
// /suppression-donnees/<code> affiche l'état de la demande.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const requete = lireSignedRequest(await signedRequestDeLaRequete(request));
  if (!requete) {
    console.warn("[meta-social] Suppression refusée : signed_request invalide");
    return Response.json({ error: "Requête signée invalide." }, { status: 400 });
  }
  try {
    const supabase = createServiceClient();
    const bilan = await supprimerDonnees(supabase, requete.user_id);
    const code = await enregistrerDemandeSuppression(supabase, requete.user_id, bilan);
    console.info("[meta-social] Données supprimées", bilan);
    return Response.json({ url: urlStatutSuppression(request.nextUrl.origin, code), confirmation_code: code });
  } catch (erreur) {
    console.error("[meta-social] Suppression des données impossible", { erreur: (erreur as Error).name });
    return Response.json({ error: "Traitement impossible." }, { status: 500 });
  }
}
