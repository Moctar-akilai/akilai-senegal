import { createServiceClient } from "@/lib/supabase/service";
import { validerSignatureMeta } from "@/lib/whatsapp/meta-reception";
import { traiterRequeteFlowBoutique } from "@/lib/commerce/flow";

// Point de terminaison du menu WhatsApp (Flow) d'une boutique : mêmes règles
// que celui du Restaurant (signature Meta 432, déchiffrement 421, jeton 427).
// Journaux : identifiants techniques seulement.

export const runtime = "nodejs";
export const maxDuration = 15;

export async function POST(requete: Request, { params }: { params: Promise<{ compte: string }> }) {
  const { compte } = await params;
  const debut = Date.now();
  const journal = (statut: number, motif: string, action: string | null = null) => console.info("[commerce] Menu WhatsApp : réponse", { compte, statut, motif, action, ms: Date.now() - debut });
  if (!/^[0-9a-f-]{36}$/i.test(compte)) return new Response("", { status: 404 });
  const brut = await requete.text();
  if (!validerSignatureMeta(brut, requete.headers.get("x-hub-signature-256"))) {
    journal(432, "signature_invalide");
    return new Response("", { status: 432 });
  }
  let corps: Record<string, unknown>;
  try {
    corps = JSON.parse(brut);
  } catch {
    journal(421, "json_invalide");
    return new Response("", { status: 421 });
  }
  try {
    const r = await traiterRequeteFlowBoutique(createServiceClient(), compte, corps);
    journal(r.statut, r.motif ?? "ok", r.action ?? null);
    return new Response(r.corps, { status: r.statut, headers: { "Content-Type": r.type } });
  } catch (erreur) {
    console.error("[commerce] Menu WhatsApp en échec", { compte, erreur: (erreur as Error)?.name, message: (erreur as Error)?.message?.slice(0, 200) });
    return new Response("", { status: 500 });
  }
}
