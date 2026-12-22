import { NextResponse, type NextRequest } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { createServiceClient } from "@/lib/supabase/service";
import { modulesActifs } from "@/lib/publication/modules";
import { identifiantsClient } from "@/lib/restaurant/hubrise/api";
import { CHEMIN_COOKIE_HUBRISE, COOKIE_NONCE_HUBRISE, nouveauNonceHubrise, signerStateHubrise, urlAutorisationHubrise } from "@/lib/restaurant/hubrise/connexion";

// « Connecter HubRise » (Restaurant → Réglages → Connexions), par
// établissement (?e=). state signé lié à la session, à l'établissement et à
// un nonce gardé dans un cookie httpOnly limité à /api/auth/hubrise, puis
// redirection vers HubRise (choix du compte, du point de vente et du
// catalogue). Route propre à HubRise : les routes OAuth existantes ne
// changent pas.
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function retour(request: NextRequest, e: string | null, params: Record<string, string>) {
  const d = new URL("/dashboard/restaurant/reglages", request.url);
  d.searchParams.set("vue", "connexions");
  if (e) d.searchParams.set("e", e);
  for (const [k, v] of Object.entries(params)) d.searchParams.set(k, v);
  return NextResponse.redirect(d);
}

export async function GET(request: NextRequest) {
  let gestionnaire: Awaited<ReturnType<typeof getGestionnaireActuel>>;
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (gestionnaire.parcoursExamen) return NextResponse.json({ ok: false, error: "Introuvable." }, { status: 404 });
  const supabase = createServiceClient();
  if (!(await modulesActifs(supabase, gestionnaire.id)).includes("restaurant")) return NextResponse.json({ ok: false, error: "Introuvable." }, { status: 404 });

  const e = request.nextUrl.searchParams.get("e");
  if (!e || !UUID.test(e)) return retour(request, null, { hubrise: "erreur" });
  const { data: etab } = await supabase.from("restaurant_etablissements").select("id, nom, devise").eq("id", e).eq("gestionnaire_id", gestionnaire.id).maybeSingle();
  if (!etab) return retour(request, null, { hubrise: "erreur" });
  if (!identifiantsClient()) return retour(request, e, { hubrise: "non_configure" });

  try {
    const nonce = nouveauNonceHubrise();
    const l = etab as { id: string; nom: string; devise: string };
    const url = urlAutorisationHubrise(signerStateHubrise(gestionnaire.id, l.id, nonce), { nom: l.nom, devise: l.devise, entreprise: null }, request.nextUrl.origin);
    const reponse = NextResponse.redirect(url);
    reponse.cookies.set(COOKIE_NONCE_HUBRISE, nonce, {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax",
      path: CHEMIN_COOKIE_HUBRISE,
      maxAge: 900,
    });
    return reponse;
  } catch (erreur) {
    console.error("[hubrise] Démarrage de la connexion impossible", { erreur: (erreur as Error).name });
    return retour(request, e, { hubrise: "erreur" });
  }
}
