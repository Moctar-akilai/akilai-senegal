import { describe, expect, it } from "vitest";
import { choisirModele, MODELE_RAPIDE } from "@/lib/assistant/ia";
import { avecChrono, Chrono, mesurer, nomRequeteSupabase, fetchMesure } from "@/lib/mesures/chrono";

describe("choix du modèle", () => {
  it("GPT-4o-mini pour les étapes simples du module Restaurant et les salutations", () => {
    expect(choisirModele("Burger royal", { restaurant: true, relance: false })).toBe(MODELE_RAPIDE);
    expect(choisirModele("Livre au 6 rue de la pomme 31000 Toulouse", { restaurant: true, relance: false })).toBe(MODELE_RAPIDE);
    expect(choisirModele("Bonjour", { restaurant: false, relance: false })).toBe(MODELE_RAPIDE);
  });
  it("GPT-4o pour les messages complexes, hors Restaurant et pour la relance d'un garde-fou", () => {
    expect(choisirModele("Est-ce que le burger contient des allergènes ?", { restaurant: true, relance: false })).toBe("gpt-4o");
    expect(choisirModele("Ma commande n'est jamais arrivée, je veux être remboursé", { restaurant: true, relance: false })).toBe("gpt-4o");
    expect(choisirModele("Burger royal", { restaurant: true, relance: true })).toBe("gpt-4o");
    expect(choisirModele("Quels sont vos tarifs pour une coupe ?", { restaurant: false, relance: false })).toBe("gpt-4o");
    expect(choisirModele("x".repeat(200), { restaurant: true, relance: false })).toBe("gpt-4o");
  });
});

describe("chronométrage", () => {
  it("étapes mesurées dans le contexte du traitement seulement", async () => {
    const c = new Chrono(Date.now() - 300);
    await avecChrono(c, async () => {
      await mesurer("openai:gpt-4o-mini", async () => new Promise((r) => setTimeout(r, 15)));
      await mesurer("outil:gerer_panier", async () => undefined);
      await mesurer("twilio:envoi", async () => undefined);
      c.envoiFait();
    });
    // Hors contexte : rien n'est noté.
    await mesurer("openai:gpt-4o", async () => undefined);
    const r = c.resume();
    expect(r.openai.appels).toBe(1);
    expect(r.openai.modeles).toEqual(["gpt-4o-mini"]);
    expect(r.openai.total_ms).toBeGreaterThanOrEqual(10);
    expect(r.outils).toHaveLength(1);
    expect(r.twilio.appels).toBe(1);
    expect(r.attente_ms).toBeGreaterThanOrEqual(300);
    expect(r.premier_envoi_ms).toBeGreaterThanOrEqual(300);
  });
  it("nom des requêtes Supabase : table, rpc, stockage (jamais de valeur)", () => {
    expect(nomRequeteSupabase("https://x.supabase.co/rest/v1/messages?select=id&conversation_id=eq.abc", "GET")).toBe("supabase:messages:get");
    expect(nomRequeteSupabase("https://x.supabase.co/rest/v1/rpc/reserver_evenement_webhook", "POST")).toBe("supabase:rpc:reserver_evenement_webhook:post");
    expect(nomRequeteSupabase("https://x.supabase.co/storage/v1/object/medias/a.jpg", "PUT")).toBe("supabase:storage:put");
  });
  it("fetch instrumenté : sans chrono, appel direct", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response("[]")) as typeof fetch;
    try {
      const c = new Chrono();
      await avecChrono(c, () => fetchMesure("https://x.supabase.co/rest/v1/contacts?id=eq.1"));
      await fetchMesure("https://x.supabase.co/rest/v1/contacts?id=eq.1");
      expect(c.resume().supabase.requetes).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});
