import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireFacture, pdfFacture } from "@/lib/abonnements/factures";

// PDF d'une facture ou d'un avoir d'abonnement. Le client ne lit que ses
// factures émises ; un administrateur lit tout, brouillons compris.
export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gestionnaire = await getGestionnaireActuel().catch(() => null);
  if (!gestionnaire) return NextResponse.json({ ok: false, error: "Non connecté" }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, error: "Facture introuvable" }, { status: 404 });
  const supabase = createServiceClient();
  const facture = await lireFacture(supabase, id);
  const { data: profil } = await supabase.from("profils").select("est_admin").eq("id", gestionnaire.utilisateurId).maybeSingle();
  const admin = !!profil?.est_admin;
  if (!facture || (!admin && (facture.gestionnaire_id !== gestionnaire.id || facture.statut === "brouillon"))) {
    return NextResponse.json({ ok: false, error: "Facture introuvable" }, { status: 404 });
  }
  try {
    const octets = await pdfFacture(supabase, facture);
    const nom = facture.numero ? `${facture.type === "avoir" ? "avoir" : "facture"}-${facture.numero}.pdf` : `brouillon-${facture.periode}.pdf`;
    return new NextResponse(Buffer.from(octets), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${nom}"`, "Cache-Control": "private, no-store" },
    });
  } catch (erreur) {
    console.error("[abonnements] PDF impossible", { facture: id, erreur: (erreur as Error)?.message });
    return NextResponse.json({ ok: false, error: "PDF indisponible" }, { status: 500 });
  }
}
