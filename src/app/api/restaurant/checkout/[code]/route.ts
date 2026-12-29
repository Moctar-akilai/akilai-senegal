import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { etatPageCheckout } from "@/lib/restaurant/paiements/checkout";

// État d'un paiement relu par la page de paiement AkilAI après le paiement.
// Lecture seule par le code court (non devinable) : aucun montant, aucune
// donnée du client ; la confirmation vient du webhook ou de la vérification.
export const dynamic = "force-dynamic";

export async function GET(_requete: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const etat = await etatPageCheckout(createServiceClient(), code);
  return NextResponse.json({ ok: true, data: { etat } }, { headers: { "Cache-Control": "no-store" } });
}
