import { createServiceClient } from "@/lib/supabase/service";
import { validerSignatureMeta } from "@/lib/whatsapp/meta-reception";
import { traiterRequeteFlow } from "@/lib/restaurant/flows/flows";

// Point de terminaison du menu WhatsApp (Flow) d'un numéro (R1-d).
// Ce n'est pas un webhook mais un échange de données : WhatsApp attend la
// réponse chiffrée (10 s au plus). Signature X-Hub-Signature-256 vérifiée
// avec le secret de l'app WhatsApp (432 si invalide, doc Meta) ;
// déchiffrement impossible → 421 ; jeton inconnu ou expiré → 427.
// Journaux : identifiants techniques seulement.

export const runtime = "nodejs";
export const maxDuration = 15;

export async function POST(requete: Request, { params }: { params: Promise<{ compte: string }> }) {
  const { compte } = await params;
  const debut = Date.now();
  const region = process.env.VERCEL_REGION ?? null;
  // Chaque appel est journalisé (entrée et issue) : sans ces lignes, un refus
  // (432, 421, 427) ne laissait aucune trace. Jamais le contenu ni le jeton.
  const fin = (statut: number, motif: string, extra: Record<string, unknown> = {}) => {
    console.info("[restaurant] Flow : réponse", { compte, statut, motif, ms: Date.now() - debut, region, ...extra });
  };
  if (!/^[0-9a-f-]{36}$/i.test(compte)) return new Response("", { status: 404 });
  const brut = await requete.text();
  const signature = requete.headers.get("x-hub-signature-256");
  console.info("[restaurant] Flow : requête reçue", { compte, octets: brut.length, signature: !!signature, region });
  if (!validerSignatureMeta(brut, signature)) {
    fin(432, signature ? "signature_invalide" : "signature_absente");
    return new Response("", { status: 432 });
  }
  let corps: Record<string, unknown>;
  try {
    corps = JSON.parse(brut);
  } catch {
    fin(421, "json_invalide");
    return new Response("", { status: 421 });
  }
  try {
    const r = await traiterRequeteFlow(createServiceClient(), compte, corps);
    fin(r.statut, r.motif ?? "ok", { action: r.action ?? null, octets_reponse: r.corps.length });
    return new Response(r.corps, { status: r.statut, headers: { "Content-Type": r.type } });
  } catch (erreur) {
    console.error("[restaurant] Point de terminaison du Flow en échec", { compte, erreur: (erreur as Error)?.name, message: (erreur as Error)?.message?.slice(0, 200), ms: Date.now() - debut, region });
    return new Response("", { status: 500 });
  }
}
