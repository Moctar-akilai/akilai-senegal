import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "crypto";
import { BaseMemoire } from "./base-memoire";

process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

// Renouvellement du jeton Google Agenda : refus définitif de Google (400
// invalid_grant) → intégration en erreur, jetons chiffrés effacés,
// notification ; panne passagère → rien n'est effacé.
const G = "11111111-1111-4111-8111-111111111111";
let base: BaseMemoire;
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => base.client() }));

const { chiffrerCleApi } = await import("@/lib/integrations/chiffrement");
const { obtenirConnexionGoogleCalendar } = await import("@/lib/integrations/google-calendar");

describe("Google Agenda : renouvellement du jeton", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "id-test");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret-test");
    base = new BaseMemoire();
    base.inserer("integrations", {
      gestionnaire_id: G,
      fournisseur: "google_calendar",
      statut: "connecte",
      config: {
        access_token_chiffre: chiffrerCleApi("acces"),
        refresh_token_chiffre: chiffrerCleApi("refresh"),
        expiry_date: Date.now() - 1000,
        calendar_id: "primary",
        autorisations: ["https://www.googleapis.com/auth/calendar.events"],
      },
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("refus définitif : statut erreur, jetons effacés (config null), notification", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 })));
    await expect(obtenirConnexionGoogleCalendar(G)).rejects.toMatchObject({ definitif: true });
    const ligne = base.table("integrations")[0];
    expect(ligne.statut).toBe("erreur");
    expect(ligne.config).toBeNull();
    expect(String(ligne.message_erreur)).toMatch(/reconnectez Google Agenda/);
    expect(base.table("notifications").map((n) => n.type)).toEqual(["google_agenda_deconnecte"]);
  });

  it("panne passagère (503) : jetons gardés, statut inchangé", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    await expect(obtenirConnexionGoogleCalendar(G)).rejects.toMatchObject({ definitif: false });
    const ligne = base.table("integrations")[0];
    expect(ligne.statut).toBe("connecte");
    expect((ligne.config as Record<string, unknown>).refresh_token_chiffre).toBeTruthy();
  });
});
