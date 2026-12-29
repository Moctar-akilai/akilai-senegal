import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { basculerVersPageHebergee } from "@/lib/restaurant/paiements/checkout";

// Repli de la page de paiement AkilAI : le formulaire Stripe intégré ne
// s'ouvre pas → session sur la page sécurisée hébergée par Stripe (une seule
// fois par paiement, mise à jour conditionnelle côté serveur).
export const dynamic = "force-dynamic";

export async function POST(_requete: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  try {
    const url = await basculerVersPageHebergee(createServiceClient(), code);
    if (!url) return NextResponse.json({ ok: false, error: "Paiement indisponible." }, { status: 409 });
    return NextResponse.json({ ok: true, data: { url } });
  } catch (erreur) {
    console.error("[restaurant] Page de paiement : repli impossible", (erreur as Error)?.name);
    return NextResponse.json({ ok: false, error: "Paiement indisponible pour l'instant." }, { status: 502 });
  }
}
