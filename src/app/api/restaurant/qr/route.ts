import { NextResponse, type NextRequest } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { createServiceClient } from "@/lib/supabase/service";
import { modulesActifs } from "@/lib/publication/modules";
import { lireEtablissementCommande, listerTables } from "@/lib/restaurant/commandes";
import { numeroPourQr, pdfQrTables } from "@/lib/restaurant/qr";

// PDF imprimable des QR codes des tables d'un établissement (?e=), 6 par
// page A4, avec le nom du restaurant et « Commandez sur WhatsApp ». Session
// obligatoire ; module Restaurant actif ; jamais pour un parcours d'examen.
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  let gestionnaire;
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return NextResponse.json({ ok: false, error: "Connectez-vous pour continuer." }, { status: 401 });
  }
  if (gestionnaire.parcoursExamen) return NextResponse.json({ ok: false, error: "Non disponible." }, { status: 403 });
  const supabase = createServiceClient();
  if (!(await modulesActifs(supabase, gestionnaire.id)).includes("restaurant")) {
    return NextResponse.json({ ok: false, error: "Le module Restaurant n'est pas activé sur votre compte." }, { status: 403 });
  }
  try {
    const e = await lireEtablissementCommande(supabase, gestionnaire.id, request.nextUrl.searchParams.get("e"));
    const tables = await listerTables(supabase, gestionnaire.id, e.id);
    const filtre = request.nextUrl.searchParams.get("table");
    const choisies = filtre ? tables.filter((t) => t.id === filtre) : tables;
    if (choisies.length === 0) return NextResponse.json({ ok: false, error: "Ajoutez d'abord des tables." }, { status: 400 });
    const numero = await numeroPourQr(supabase, gestionnaire.id, e.reglages.channel_account_id);
    if (!numero) return NextResponse.json({ ok: false, error: "Connectez d'abord un numéro WhatsApp." }, { status: 409 });
    const pdf = await pdfQrTables({ restaurant: e.nom, numero, tables: choisies.map((t) => t.nom) });
    const nom = `qr-tables-${e.nom.normalize("NFD").replace(/[^\w]+/g, "-").toLowerCase().slice(0, 40) || "restaurant"}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${nom}"`, "Cache-Control": "private, no-store" },
    });
  } catch (erreur) {
    const status = (erreur as { status?: number })?.status;
    if (status === 404 || status === 400) return NextResponse.json({ ok: false, error: "Établissement introuvable." }, { status: 404 });
    console.error("[restaurant] PDF des QR codes impossible", { erreur: (erreur as Error)?.name });
    return NextResponse.json({ ok: false, error: "PDF impossible pour le moment." }, { status: 500 });
  }
}
