import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { urlApplication } from "@/lib/url-application";
import { urlCheckout } from "@/lib/restaurant/paiements/checkout-commun";

// ============================================================================
// Ancienne adresse du bouton « Payer » (R1-d), gardée pour les liens déjà
// envoyés : /api/restaurant/payer/<id du paiement>. Un paiement qui a un code
// (migration 075) est renvoyé vers la page de paiement AkilAI
// (checkout.akilai.fr/<code>) ; sinon, comme avant, vers la page du
// fournisseur tant que le lien est valable. Aucune donnée n'est affichée.
// ============================================================================

export const dynamic = "force-dynamic";

export async function GET(_requete: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fin = NextResponse.redirect(`${urlApplication()}/paiement/merci?etat=indisponible`, 302);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fin;
  const supabase = createServiceClient();
  const { data } = await supabase.from("restaurant_paiements").select("url, statut, expire_le, code, devise").eq("id", id).maybeSingle();
  const p = data as { url: string | null; statut: string; expire_le: string | null; code: string | null; devise: string } | null;
  if (p?.code) return NextResponse.redirect(urlCheckout(p.code, p.devise, urlApplication()), 302);
  if (!p?.url || !p.url.startsWith("https://")) return fin;
  if (p.statut === "payee") return NextResponse.redirect(`${urlApplication()}/paiement/merci`, 302);
  if (p.statut !== "en_attente" || (p.expire_le && Date.parse(p.expire_le) < Date.now())) return fin;
  return NextResponse.redirect(p.url, 302);
}
