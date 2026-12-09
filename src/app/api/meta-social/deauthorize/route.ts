import type { NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { desautoriser, lireSignedRequest, signedRequestDeLaRequete } from "@/lib/meta-social/conformite";

// Rappel de désautorisation de l'app AkilAI Social (Meta → POST
// signed_request). Jetons effacés, comptes déconnectés, historique conservé.
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const requete = lireSignedRequest(await signedRequestDeLaRequete(request));
  if (!requete) {
    console.warn("[meta-social] Désautorisation refusée : signed_request invalide");
    return Response.json({ ok: false, error: "Requête signée invalide." }, { status: 400 });
  }
  try {
    const nombre = await desautoriser(createServiceClient(), requete.user_id);
    console.info("[meta-social] Désautorisation traitée", { comptes: nombre });
    return Response.json({ ok: true });
  } catch (erreur) {
    console.error("[meta-social] Désautorisation impossible", { erreur: (erreur as Error).name });
    return Response.json({ ok: false, error: "Traitement impossible." }, { status: 500 });
  }
}
