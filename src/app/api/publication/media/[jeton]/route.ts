import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { BUCKET_MEDIAS_PUBLICATION } from "@/lib/publication/medias";
import { lireJetonMedia } from "@/lib/canaux/publication/reel/commun";

// Adresse publique temporaire (1 h) d'un média de la médiathèque, pour les
// réseaux qui vont chercher les fichiers eux-mêmes (TikTok PULL_FROM_URL :
// le préfixe https://app.akilai.sn/api/publication/media/ doit être vérifié
// dans le portail développeurs TikTok). Jeton signé (HMAC, ENCRYPTION_KEY)
// limité à un fichier de la médiathèque ; le fichier est relayé en flux
// depuis Supabase Storage (pas de limite de taille de réponse).
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(_request: NextRequest, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const fichier = lireJetonMedia(jeton);
  if (!fichier) return NextResponse.json({ ok: false, error: "Lien expiré ou invalide." }, { status: 404 });
  const { data, error } = await createServiceClient().storage.from(BUCKET_MEDIAS_PUBLICATION).createSignedUrl(fichier.chemin, 5 * 60);
  if (error || !data?.signedUrl) return NextResponse.json({ ok: false, error: "Fichier introuvable." }, { status: 404 });
  const source = await fetch(data.signedUrl);
  if (!source.ok || !source.body) return NextResponse.json({ ok: false, error: "Fichier introuvable." }, { status: 404 });
  const entetes = new Headers({ "Content-Type": fichier.typeMime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  const longueur = source.headers.get("content-length");
  if (longueur) entetes.set("Content-Length", longueur);
  return new Response(source.body, { status: 200, headers: entetes });
}
