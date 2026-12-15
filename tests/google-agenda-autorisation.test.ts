import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { BaseMemoire } from "./base-memoire";

// ============================================================================
// Google Agenda : autorisation réduite à calendar.events, vérifiée au retour
// de Google (case décochée → intégration non connectée), invitation à se
// reconnecter pour les comptes connectés avec l'ancien accès complet.
// ============================================================================

const route = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => route.client }));

import {
  autorisationAgendaAncienne,
  autorisationAgendaSuffisante,
  construireUrlAutorisationGoogle,
  lireAutorisations,
  signerState,
  SCOPE_GOOGLE_AGENDA,
  SCOPE_GOOGLE_AGENDA_ANCIEN,
} from "@/lib/integrations/google-calendar";
import { GET as callback } from "@/app/api/integrations/google-calendar/callback/route";

const G = "55555555-5555-4555-8555-555555555555";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.GOOGLE_CLIENT_ID = "client-test";
  process.env.GOOGLE_CLIENT_SECRET = "secret-test";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// Faux Google : réponse de l'échange de code avec les autorisations données.
function fauxGoogle(scope: string) {
  const appels: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      appels.push(String(url).split("?")[0]);
      if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "ya29.test", refresh_token: "1//refresh", expires_in: 3600, scope }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    })
  );
  return appels;
}

function requeteRetour() {
  const state = signerState(G);
  return new NextRequest(`https://app.akilai.sn/api/integrations/google-calendar/callback?code=4/abc&state=${encodeURIComponent(state)}`);
}

describe("Google Agenda : autorisation demandée", () => {
  it("l'URL de connexion demande calendar.events seule, jamais l'accès complet", () => {
    const url = new URL(construireUrlAutorisationGoogle("etat"));
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/calendar.events");
    expect(url.searchParams.get("scope")).not.toBe(SCOPE_GOOGLE_AGENDA_ANCIEN);
  });

  it("lecture et contrôle des autorisations accordées", () => {
    expect(lireAutorisations(`${SCOPE_GOOGLE_AGENDA} openid`)).toEqual([SCOPE_GOOGLE_AGENDA, "openid"]);
    expect(lireAutorisations(undefined)).toEqual([]);
    expect(autorisationAgendaSuffisante([SCOPE_GOOGLE_AGENDA])).toBe(true);
    expect(autorisationAgendaSuffisante([])).toBe(false);
    expect(autorisationAgendaSuffisante(["https://www.googleapis.com/auth/calendar.readonly"])).toBe(false);
  });

  it("invitation à se reconnecter : connexions anciennes ou à accès complet seulement", () => {
    expect(autorisationAgendaAncienne({})).toBe(true); // connexion antérieure, rien d'enregistré
    expect(autorisationAgendaAncienne({ autorisations: [SCOPE_GOOGLE_AGENDA_ANCIEN] })).toBe(true);
    expect(autorisationAgendaAncienne({ autorisations: [SCOPE_GOOGLE_AGENDA] })).toBe(false);
    expect(autorisationAgendaAncienne(null)).toBe(false);
  });
});

describe("Google Agenda : retour de Google", () => {
  it("autorisation accordée : intégration connectée, autorisations enregistrées", async () => {
    const base = new BaseMemoire({ integrations: [{ colonnes: ["gestionnaire_id", "fournisseur"] }] });
    route.client = base.client();
    fauxGoogle(SCOPE_GOOGLE_AGENDA);
    const reponse = await callback(requeteRetour());
    expect(reponse.headers.get("location")).toContain("google_calendar=succes");
    const ligne = base.table("integrations")[0];
    expect(ligne).toMatchObject({ gestionnaire_id: G, fournisseur: "google_calendar", statut: "connecte" });
    expect((ligne.config as { autorisations: string[] }).autorisations).toEqual([SCOPE_GOOGLE_AGENDA]);
  });

  it("case décochée : message clair, rien d'enregistré, accès partiel révoqué", async () => {
    const base = new BaseMemoire({ integrations: [{ colonnes: ["gestionnaire_id", "fournisseur"] }] });
    route.client = base.client();
    const appels = fauxGoogle("");
    const reponse = await callback(requeteRetour());
    const location = new URL(reponse.headers.get("location")!);
    expect(location.searchParams.get("google_calendar")).toBe("erreur");
    expect(location.searchParams.get("message")).toMatch(/autorisation de gérer les événements de votre agenda/);
    expect(base.table("integrations")).toHaveLength(0);
    expect(appels).toContain("https://oauth2.googleapis.com/revoke");
  });

  it("case décochée alors qu'une connexion fonctionne : elle reste en place, pas de révocation", async () => {
    const base = new BaseMemoire({ integrations: [{ colonnes: ["gestionnaire_id", "fournisseur"] }] });
    base.inserer("integrations", { gestionnaire_id: G, fournisseur: "google_calendar", statut: "connecte", config: { refresh_token_chiffre: "x", access_token_chiffre: "y" } });
    route.client = base.client();
    const appels = fauxGoogle("https://www.googleapis.com/auth/calendar.readonly");
    const reponse = await callback(requeteRetour());
    expect(reponse.headers.get("location")).toContain("google_calendar=erreur");
    expect(appels).not.toContain("https://oauth2.googleapis.com/revoke");
    expect(base.table("integrations")[0]).toMatchObject({ statut: "connecte", config: { refresh_token_chiffre: "x" } });
  });
});
