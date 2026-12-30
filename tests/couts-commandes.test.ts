import { describe, expect, it } from "vitest";
import { coutConsommation, lireConsommation, synthetiser, tarifOpenAI, validerTarifs, XOF_PAR_EUR, type TarifsCoutsReels } from "@/lib/couts/couts-commandes-commun";
import { avecChrono, Chrono, noterJetonsOpenAI } from "@/lib/mesures/chrono";

const TARIFS: TarifsCoutsReels = {
  twilio_entrant_usd: 0.005,
  twilio_sortant_usd: 0.005,
  openai_usd_par_million: { "gpt-4o": { entree: 2.5, sortie: 10 }, "gpt-4o-mini": { entree: 0.15, sortie: 0.6 } },
  taux_usd_eur: 0.9,
  reference_commande_eur: 0.83,
  reference_commande_xof: 300,
};

describe("coût réel par commande", () => {
  it("jetons OpenAI notés par modèle dans les mesures du message reçu, rien hors traitement chronométré", async () => {
    const c = new Chrono();
    await avecChrono(c, async () => {
      noterJetonsOpenAI("gpt-4o-mini", { prompt_tokens: 1200, completion_tokens: 80 });
      noterJetonsOpenAI("gpt-4o-mini", { prompt_tokens: 1000, completion_tokens: 20 });
      noterJetonsOpenAI("gpt-4o", { prompt_tokens: 3000, completion_tokens: 150 });
    });
    noterJetonsOpenAI("gpt-4o", { prompt_tokens: 999, completion_tokens: 999 });
    expect(c.resume().openai.jetons).toEqual({ "gpt-4o-mini": { entree: 2200, sortie: 100, appels: 2 }, "gpt-4o": { entree: 3000, sortie: 150, appels: 1 } });
    expect(new Chrono().resume().openai.jetons).toBeUndefined();
  });

  it("coût d'une commande : messages Twilio + jetons + modèles, en USD puis en euros", () => {
    const conso = lireConsommation({ entrants: 10, sortants: 20, jetons: { "gpt-4o-mini": { entree: 2_000_000, sortie: 100_000 }, "gpt-4o": { entree: 100_000, sortie: 10_000 } }, modeles: { USD: { montant: -0.0425, nombre: 1 } } })!;
    const d = coutConsommation(conso, TARIFS);
    expect(d.twilio_usd).toBeCloseTo(0.15, 6);
    expect(d.openai_usd).toBeCloseTo(0.3 + 0.06 + 0.25 + 0.1, 6);
    expect(d.modeles_usd).toBeCloseTo(0.0425, 6);
    expect(d.total_eur).toBeCloseTo((0.15 + 0.71 + 0.0425) * 0.9, 6);
  });

  it("modèle versionné rattaché à son tarif ; modèle inconnu signalé et compté à 0", () => {
    expect(tarifOpenAI(TARIFS, "gpt-4o-mini-2024-07-18")).toEqual({ entree: 0.15, sortie: 0.6 });
    const d = coutConsommation({ entrants: 0, sortants: 0, jetons: { "o9-futur": { entree: 1000, sortie: 10 } }, modeles: {} }, TARIFS);
    expect(d.openai_usd).toBe(0);
    expect(d.modeles_sans_tarif).toEqual(["o9-futur"]);
  });

  it("synthèse par établissement : moyenne dans la devise, part du prix de comparaison", () => {
    const conso = { entrants: 10, sortants: 10, jetons: {}, modeles: {} };
    const s = synthetiser(
      [
        { etablissementId: "toulouse", devise: "EUR", conso },
        { etablissementId: "toulouse", devise: "EUR", conso },
        { etablissementId: "dakar", devise: "XOF", conso },
      ],
      TARIFS
    );
    const t = s.find((x) => x.etablissementId === "toulouse")!;
    expect(t.commandes).toBe(2);
    expect(t.moyenne).toBeCloseTo(0.1 * 0.9, 6);
    expect(t.partReference).toBeCloseTo((0.1 * 0.9) / 0.83, 6);
    const d = s.find((x) => x.etablissementId === "dakar")!;
    expect(d.moyenne).toBeCloseTo(0.1 * 0.9 * XOF_PAR_EUR, 6);
    expect(d.reference).toBe(300);
  });

  it("tarifs du backoffice validés (virgule décimale acceptée, valeurs absurdes refusées)", () => {
    const ok = validerTarifs({ twilio_entrant_usd: "0,005", twilio_sortant_usd: "0.005", taux_usd_eur: "0.92", reference_commande_eur: "0.83", reference_commande_xof: "300", openai_usd_par_million: { "gpt-4o": { entree: "2,5", sortie: "10" } } });
    expect(ok).toMatchObject({ ok: { twilio_entrant_usd: 0.005, openai_usd_par_million: { "gpt-4o": { entree: 2.5, sortie: 10 } } } });
    expect(validerTarifs({ twilio_entrant_usd: "5", twilio_sortant_usd: "0", taux_usd_eur: "1", reference_commande_eur: "1", reference_commande_xof: "1", openai_usd_par_million: {} })).toHaveProperty("erreur");
    expect(validerTarifs({ twilio_entrant_usd: "0", twilio_sortant_usd: "0", taux_usd_eur: "1", reference_commande_eur: "1", reference_commande_xof: "1", openai_usd_par_million: { "mauvais nom !": { entree: 1, sortie: 1 } } })).toHaveProperty("erreur");
  });

  it("migration 077 : tarifs réservés au backoffice, fonctions fermées aux clients, job SQL sans appel HTTP", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("supabase/migration_077_couts_reels_commandes.sql", "utf8");
    expect(sql).toMatch(/alter table public\.tarifs_couts_reels enable row level security/);
    expect(sql).toMatch(/revoke all on public\.tarifs_couts_reels from anon, authenticated/);
    expect(sql.match(/revoke execute on function public\.\w+\([^)]*\) from public, anon, authenticated/g)).toHaveLength(2);
    expect(sql).toMatch(/cron\.schedule\('akilai-consommation-commandes', '\*\/15 \* \* \* \*', 'select public\.figer_consommation_commandes\(\)'\)/);
  });
});
