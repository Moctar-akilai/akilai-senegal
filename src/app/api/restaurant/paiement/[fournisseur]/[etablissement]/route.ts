import { after, NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { compteAvecCles } from "@/lib/restaurant/paiements/paiements";
import { referencesNotification, traiterNotification } from "@/lib/restaurant/paiements/suivi-paiements";
import { FOURNISSEURS_PAIEMENT, type Fournisseur } from "@/lib/restaurant/paiements/paiements-commun";

// Notification de paiement d'un fournisseur (Stripe, Flutterwave, PayDunya)
// pour le compte connecté d'un établissement (adresse stable par
// établissement, donnée au fournisseur avant même la connexion). La signature est vérifiée avec le
// secret de CE compte, la réponse est immédiate (200), puis le paiement est
// relu chez le fournisseur en tâche de fond (after) : la notification seule
// ne suffit jamais à marquer une commande payée. Les mises à jour étant
// conditionnelles, une notification reçue deux fois ne change rien.

export const runtime = "nodejs";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest, { params }: { params: Promise<{ fournisseur: string; etablissement: string }> }) {
  const { fournisseur, etablissement } = await params;
  if (!FOURNISSEURS_PAIEMENT.includes(fournisseur as Fournisseur) || !UUID.test(etablissement)) return NextResponse.json({ ok: false, error: "Introuvable" }, { status: 404 });
  const corps = (await request.text()).slice(0, 200_000);
  const supabase = createServiceClient();
  const compte = await compteAvecCles(supabase, { etablissementId: etablissement });
  // Compte déconnecté : 200 pour que le fournisseur cesse de réessayer.
  if (!compte || compte.fournisseur !== fournisseur) return NextResponse.json({ ok: true, data: null });
  const references = referencesNotification(compte.fournisseur, compte, corps, request.headers);
  if (references === null) {
    console.warn("[restaurant] Notification de paiement refusée : signature invalide", { compte: compte.id, fournisseur });
    return NextResponse.json({ ok: false, error: "Signature invalide" }, { status: 401 });
  }
  if (references.length > 0) {
    after(async () => {
      try {
        await traiterNotification(createServiceClient(), compte, references);
      } catch (erreur) {
        console.error("[restaurant] Notification de paiement non traitée", { compte: compte.id, erreur: (erreur as Error)?.name });
      }
    });
  }
  return NextResponse.json({ ok: true, data: null });
}
