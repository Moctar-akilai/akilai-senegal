import { afterEach, describe, expect, it, vi } from "vitest";
import { urlApplication, urlRetourOAuth } from "@/lib/url-application";
import { urlRetourPublication } from "@/lib/publication/comptes/comptes";
import { urlRetour as urlRetourMeta } from "@/lib/meta-social/connexion";
import { construireUrlAutorisationGoogle, redirectUriGoogleAgenda } from "@/lib/integrations/google-calendar";

// URL de retour OAuth : toujours sur APP_URL (domaine vérifié), jamais sur
// l'origine de la requête (ancienne adresse vercel.app comprise).
describe("URL de l'application et URL de retour OAuth", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("APP_URL, sans barre finale ; app.akilai.sn par défaut", () => {
    vi.stubEnv("APP_URL", "https://app.akilai.sn/");
    expect(urlApplication()).toBe("https://app.akilai.sn");
    vi.stubEnv("APP_URL", "");
    expect(urlApplication()).toBe("https://app.akilai.sn");
  });

  it("Google Agenda, YouTube, LinkedIn, TikTok et Meta reviennent sur APP_URL, quelle que soit l'origine", () => {
    vi.stubEnv("APP_URL", "https://app.akilai.sn");
    vi.stubEnv("GOOGLE_CLIENT_ID", "id-test");
    const ancienne = "https://akilai-senegal.vercel.app";
    expect(redirectUriGoogleAgenda()).toBe("https://app.akilai.sn/api/integrations/google-calendar/callback");
    const autorisation = new URL(construireUrlAutorisationGoogle("state"));
    expect(autorisation.searchParams.get("redirect_uri")).toBe("https://app.akilai.sn/api/integrations/google-calendar/callback");
    for (const f of ["youtube", "linkedin", "linkedin-profil", "tiktok"] as const) {
      expect(urlRetourPublication(f, ancienne)).toBe(`https://app.akilai.sn/api/auth/${f}/callback`);
    }
    expect(urlRetourMeta(ancienne)).toBe("https://app.akilai.sn/api/auth/meta/callback");
  });

  it("développement local : retour sur localhost", () => {
    expect(urlRetourOAuth("/api/auth/youtube/callback", "http://localhost:3000")).toBe("http://localhost:3000/api/auth/youtube/callback");
    expect(urlRetourOAuth("/x", "http://localhost.evil.com")).toBe(`${urlApplication()}/x`);
  });
});
