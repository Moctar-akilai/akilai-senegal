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
  if (!/^[0-9a-f-]{36}$/i.test(compte)) return new Response("", { status: 404 });
  const brut = await requete.text();
  if (!validerSignatureMeta(brut, requete.headers.get("x-hub-signature-256"))) return new Response("", { status: 432 });
  let corps: Record<string, unknown>;
  try {
    corps = JSON.parse(brut);
  } catch {
    return new Response("", { status: 421 });
  }
  try {
    const r = await traiterRequeteFlow(createServiceClient(), compte, corps);
    return new Response(r.corps, { status: r.statut, headers: { "Content-Type": r.type } });
  } catch (erreur) {
    console.error("[restaurant] Point de terminaison du Flow en échec", { compte, erreur: (erreur as Error)?.name });
    return new Response("", { status: 500 });
  }
}
