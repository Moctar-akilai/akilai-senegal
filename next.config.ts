import type { NextConfig } from "next";

// Ancienne adresse Vercel du tableau de bord : les pages renvoient vers le
// domaine vérifié (APP_URL, https://app.akilai.sn) pour que la session, les
// cookies des connexions OAuth et les URL de retour soient sur le même
// domaine. Les routes API (webhooks signés, retours OAuth déjà lancés) ne
// sont pas redirigées.
const ANCIEN_DOMAINE_VERCEL = "akilai-senegal.vercel.app";
const URL_APPLICATION = (process.env.APP_URL?.trim() || "https://app.akilai.sn").replace(/\/+$/, "");

const nextConfig: NextConfig = {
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
    ].map(versApplication);
  },
};

export default nextConfig;
