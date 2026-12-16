import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { BUCKET_MEDIAS_PUBLICATION } from "@/lib/publication/medias";
import { lireJetonMedia } from "@/lib/canaux/publication/reel/commun";
import { fichierVerificationTiktok } from "@/lib/publication/verification-tiktok";

// Adresse publique temporaire (1 h) d'un média de la médiathèque, pour les
// réseaux qui vont chercher les fichiers eux-mêmes (TikTok PULL_FROM_URL).
// Jeton signé (HMAC, ENCRYPTION_KEY) limité à un fichier de la médiathèque ;
// le fichier est relayé en flux depuis Supabase Storage (pas de limite de
// taille de réponse).
//
// Même préfixe : le fichier de vérification de propriété TikTok
// (https://app.akilai.sn/api/publication/media/<nom du fichier>), servi sans
// connexion, sans redirection ni expiration, en text/plain (variables
// TIKTOK_URL_VERIFICATION_FICHIER et TIKTOK_URL_VERIFICATION_CONTENU).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function reponseVerification(contenu: string, avecCorps: boolean) {
  return new Response(avecCorps ? contenu : null, {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
  });
}

async function servir(jeton: string, avecCorps: boolean) {
  const verification = fichierVerificationTiktok(jeton);
  if (verification !== null) return reponseVerification(verification, avecCorps);

  const fichier = lireJetonMedia(jeton);
  if (!fichier) return NextResponse.json({ ok: false, error: "Lien expiré ou invalide." }, { status: 404 });
  const { data, error } = await createServiceClient().storage.from(BUCKET_MEDIAS_PUBLICATION).createSignedUrl(fichier.chemin, 5 * 60);
  if (error || !data?.signedUrl) return NextResponse.json({ ok: false, error: "Fichier introuvable." }, { status: 404 });
  const source = await fetch(data.signedUrl);
  if (!source.ok || !source.body) return NextResponse.json({ ok: false, error: "Fichier introuvable." }, { status: 404 });
  const entetes = new Headers({ "Content-Type": fichier.typeMime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  const longueur = source.headers.get("content-length");
  if (longueur) entetes.set("Content-Length", longueur);
  if (!avecCorps) {
    await source.body.cancel();
    return new Response(null, { status: 200, headers: entetes });
  }
  return new Response(source.body, { status: 200, headers: entetes });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ jeton: string }> }) {
  return servir((await params).jeton, true);
}

export async function HEAD(_request: NextRequest, { params }: { params: Promise<{ jeton: string }> }) {
  return servir((await params).jeton, false);
}
