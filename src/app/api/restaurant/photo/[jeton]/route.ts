import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { BUCKET_RESTAURANT } from "@/lib/restaurant/menu";
import { lireJetonPhoto } from "@/lib/restaurant/photo-publique";

// Photo d'un plat pour WhatsApp (Twilio et Meta vont la chercher) : jeton
// signé limité à la photo de ce plat (voir photo-publique.ts).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function servir(jeton: string, avecCorps: boolean) {
  const lu = lireJetonPhoto(jeton);
  if (!lu) return NextResponse.json({ ok: false, error: "Photo introuvable." }, { status: 404 });
  const supabase = createServiceClient();
  const { data } = await supabase.from("restaurant_produits").select("photo_chemin").eq("id", lu.produitId).maybeSingle();
  const chemin = (data as { photo_chemin: string | null } | null)?.photo_chemin;
  if (!chemin) return NextResponse.json({ ok: false, error: "Photo introuvable." }, { status: 404 });
  const { data: fichier, error } = await supabase.storage.from(BUCKET_RESTAURANT).download(chemin);
  if (error || !fichier) {
    console.error("[restaurant] Photo publique : lecture impossible", { produit: lu.produitId });
    return NextResponse.json({ ok: false, error: "Photo introuvable." }, { status: 404 });
  }
  const octets = new Uint8Array(await fichier.arrayBuffer());
  const entetes = new Headers({
    "Content-Type": fichier.type && fichier.type.startsWith("image/") ? fichier.type : "image/jpeg",
    "Content-Length": String(octets.byteLength),
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
  return new Response(avecCorps ? octets : null, { status: 200, headers: entetes });
}

export async function GET(_r: NextRequest, { params }: { params: Promise<{ jeton: string }> }) {
  return servir((await params).jeton, true);
}

export async function HEAD(_r: NextRequest, { params }: { params: Promise<{ jeton: string }> }) {
  return servir((await params).jeton, false);
}
