import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { urlApplication } from "@/lib/url-application";

// ============================================================================
// Bouton « Payer » des messages WhatsApp (R1-d). Le bouton de lien d'un
// message call-to-action de session n'accepte qu'une partie variable à la fin
// d'une adresse fixe : il pointe ici (/api/restaurant/payer/<id du
// paiement>), puis le serveur redirige vers la page de paiement du
// fournisseur du restaurant tant que le lien est valable. L'identifiant est
// un UUID aléatoire ; aucune donnée n'est affichée.
// ============================================================================

export const dynamic = "force-dynamic";

export async function GET(_requete: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fin = NextResponse.redirect(`${urlApplication()}/paiement/merci?etat=indisponible`, 302);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fin;
  const supabase = createServiceClient();
  const { data } = await supabase.from("restaurant_paiements").select("url, statut, expire_le").eq("id", id).maybeSingle();
  const p = data as { url: string | null; statut: string; expire_le: string | null } | null;
  if (!p?.url || !p.url.startsWith("https://")) return fin;
  if (p.statut === "payee") return NextResponse.redirect(`${urlApplication()}/paiement/merci`, 302);
  if (p.statut !== "en_attente" || (p.expire_le && Date.parse(p.expire_le) < Date.now())) return fin;
  return NextResponse.redirect(p.url, 302);
}
