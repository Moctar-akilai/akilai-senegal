import type { NextConfig } from "next";

// Ancienne adresse Vercel du tableau de bord : les pages renvoient vers le
// domaine vérifié (APP_URL, https://app.akilai.sn) pour que la session, les
// cookies des connexions OAuth et les URL de retour soient sur le même
// domaine. Les routes API (webhooks signés, retours OAuth déjà lancés) ne
// sont pas redirigées.
const ANCIEN_DOMAINE_VERCEL = "akilai-senegal.vercel.app";
const URL_APPLICATION = (process.env.APP_URL?.trim() || "https://app.akilai.sn").replace(/\/+$/, "");

// Page de paiement AkilAI (migration 075) : checkout.akilai.fr/<code> et
// checkout.akilai.sn/<code> affichent /c/<code>. Le reste de l'application
// n'est pas servi sur ces domaines (renvoi vers APP_URL), sauf /api (état du
// paiement relu par la page, Stripe.js) et les fichiers de Next.js.
const HOTES_CHECKOUT = "checkout\\.akilai\\.(fr|sn)";

const nextConfig: NextConfig = {
  async rewrites() {
    return {
      beforeFiles: [{ source: "/:code([A-Za-z0-9]{12})", has: [{ type: "host" as const, value: HOTES_CHECKOUT }], destination: "/c/:code" }],
      afterFiles: [],
      fallback: [],
    };
  },
  async redirects() {
    const versApplication = (source: string) => ({
      source,
      has: [{ type: "host" as const, value: ANCIEN_DOMAINE_VERCEL }],
      destination: `${URL_APPLICATION}${source}`,
      permanent: false,
    });
    return [
      "/",
      "/login",
      "/dashboard",
      "/dashboard/:chemin*",
      "/admin",
      "/admin/:chemin*",
      // Début des connexions OAuth : lancées depuis le domaine de l'application.
      "/api/auth/:fournisseur/connecter",
      "/api/integrations/google-calendar/autoriser",
    ]
      .map(versApplication)
      .concat(
        ["/", "/login", "/dashboard", "/dashboard/:chemin*", "/admin", "/admin/:chemin*"].map((source) => ({
          source,
          has: [{ type: "host" as const, value: HOTES_CHECKOUT }],
          destination: `${URL_APPLICATION}${source}`,
          permanent: false,
        }))
      );
  },
};

export default nextConfig;
