import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { ErreurPaiementDemo, payerDemo } from "@/lib/restaurant/demo";

// « Payer (démonstration) » (migration 081). Rien n'est lu de la requête à
// part le code court : l'établissement vient de la commande en base, et le
// paiement simulé est refusé (403) pour tout établissement qui n'est pas en
// démonstration ; la commande reste alors non payée.
export const dynamic = "force-dynamic";

export async function POST(_requete: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  try {
    const r = await payerDemo(createServiceClient(), code);
    return NextResponse.json({ ok: true, data: { statut: r.statut } }, { headers: { "Cache-Control": "no-store" } });
  } catch (erreur) {
    if (erreur instanceof ErreurPaiementDemo) return NextResponse.json({ ok: false, error: erreur.message }, { status: erreur.status });
    console.error("[demo] Paiement simulé impossible", { erreur: (erreur as Error)?.name });
    return NextResponse.json({ ok: false, error: "Paiement impossible pour le moment." }, { status: 500 });
  }
}
