import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";

// Audit HubRise (guide « Online Ordering Solutions », migration 073) : heure
// définitive (confirmed_time) renvoyée par la caisse, horaires et temps de
// préparation lus depuis HubRise, modifications de commande faites dans la
// caisse, paiement sans champ « type » obsolète.

process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.HUBRISE_CLIENT_ID ??= "client";
process.env.HUBRISE_CLIENT_SECRET ??= "secret";

const { chiffrerCleApi } = await import("@/lib/integrations/chiffrement");
const commun = await import("@/lib/restaurant/hubrise/hubrise-commun");
const { traiterMiseAJourCaisse } = await import("@/lib/restaurant/hubrise/commandes-caisse");
const { traiterEvenementHubrise } = await import("@/lib/restaurant/hubrise/traitement");
const { instantSuivi, messageSuivi } = await import("@/lib/restaurant/commandes-commun");
const { pretDepuisHeureCaisse } = await import("@/lib/restaurant/commandes");
const { texteMessageSuivi } = await import("@/lib/restaurant/suivi-messages-commun");

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T = new Date("2026-12-29T17:00:00Z"); // 18:00 à Paris

function reponse(status: number, corps: unknown) {
  return new Response(JSON.stringify(corps), { status, headers: { "content-type": "application/json" } });
}

function base(cx: Record<string, unknown> = {}) {
  const b = new BaseMemoire();
  b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Europe/Paris" });
  b.inserer("restaurant_etablissements", {
    id: E,
    gestionnaire_id: G,
    nom: "Chez Awa",
    devise: "EUR",
    menu_source: "akilai",
    horaires_mode: "ouverture",
    horaires_commande: {},
    debut_service_soir: "17:00",
    preparation_minutes: 20,
    pause_jusqu_au: null,
    livraison: { delai_minutes: 30 },
    fuseau_horaire: "Europe/Paris",
  });
  b.inserer("restaurant_hubrise", {
    id: "cx1",
    gestionnaire_id: G,
    etablissement_id: E,
    jeton_chiffre: chiffrerCleApi("jeton-hubrise"),
    account_id: "acc",
    location_id: "loc-1",
    statut: "connecte",
    callback_actif: true,
    envoyer_commandes: true,
    import_auto: false,
    horaires_caisse: true,
    pause_par_caisse: false,
    fuseau: "Europe/Paris",
    created_at: T.toISOString(),
    ...cx,
  });
  return b;
}

const LOCATION = {
  id: "loc-1",
  name: "Toulouse",
  account: { currency: "EUR" },
  timezone: { name: "Europe/Paris" },
  cutoff_time: "06:00",
  opening_hours: {
    monday: [
      { from: "11:30", to: "14:30" },
      { from: "18:30", to: "01:00" },
    ],
    tuesday: [{ from: "18:00", to: "22:00" }],
    saturday: [
      { from: "10:00", to: "12:00" },
      { from: "12:30", to: "15:00" },
      { from: "19:00", to: "23:00" },
    ],
  },
  preparation_time: 15,
  order_acceptance: { mode: "busy", extra_preparation_time: 10 },
};

describe("Point de vente HubRise : horaires et temps de préparation", () => {
  it("lecture de GET /location : horaires, cutoff, préparation, affluence", () => {
    const i = commun.infosLocationDepuisHubrise(LOCATION);
    expect(i.fuseau).toBe("Europe/Paris");
    expect(i.opening_hours?.monday).toHaveLength(2);
    expect(i.preparation_time).toBe(15);
    expect(i.order_acceptance).toMatchObject({ mode: "busy", extra_preparation_time: 10 });
    expect(commun.preparationDepuisHubrise(i)).toBe(25);
    expect(commun.infosLocationDepuisHubrise({ opening_hours: null }).opening_hours).toBeNull();
  });

  it("conversion en horaires de commande : minuit, deux services, plage du soir seule, jour fermé", () => {
    const { horaires, avertissements } = commun.horairesCommandeDepuisHubrise(commun.infosLocationDepuisHubrise(LOCATION).opening_hours!, "06:00", "17:00");
    expect(horaires["1"]).toEqual({ midi: { debut: "11:30", fin: "14:30" }, soir: { debut: "18:30", fin: "23:59" } });
    expect(horaires["2"]).toEqual({ midi: null, soir: { debut: "18:00", fin: "22:00" } });
    expect(horaires["6"]).toEqual({ midi: { debut: "10:00", fin: "12:00" }, soir: { debut: "12:30", fin: "23:00" } });
    expect(horaires["3"]).toEqual({ midi: null, soir: null });
    expect(avertissements.some((a) => a.startsWith("Lundi") && a.includes("minuit"))).toBe(true);
    expect(avertissements.some((a) => a.startsWith("Samedi"))).toBe(true);
  });

  it("callback location.update avec « suivre la caisse » : horaires, préparation et pause appliqués", async () => {
    const b = base();
    // Reprise toujours dans le futur (le test ne dépend pas de la date du jour).
    const reprise = new Date(Math.ceil((Date.now() + 2 * 3_600_000) / 3_600_000) * 3_600_000);
    const f = vi.fn(async () => reponse(200, { ...LOCATION, order_acceptance: { mode: "paused", resume_at: reprise.toISOString() } }));
    const r = await traiterEvenementHubrise(b.client(), { id: "ev", charge_utile: { resource_type: "location", event_type: "update", location_id: "loc-1" } }, { caisse: { fetch: f as never } } as never);
    expect(r).toBe("caisse_catalogue");
    expect(String((f.mock.calls[0] as unknown as [string])[0])).toBe("https://api.hubrise.com/v1/location");
    const e = b.table("restaurant_etablissements")[0]!;
    expect(e.horaires_mode).toBe("specifiques");
    expect((e.horaires_commande as Record<string, unknown>)["1"]).toEqual({ midi: { debut: "11:30", fin: "14:30" }, soir: { debut: "18:30", fin: "23:59" } });
    expect(e.preparation_minutes).toBe(15);
    expect(new Date(e.pause_jusqu_au as string).toISOString()).toBe(reprise.toISOString());
    expect(b.table("restaurant_hubrise")[0]).toMatchObject({ pause_par_caisse: true, location_erreur: null });

    // La caisse reprend : pause levée, supplément d'affluence ajouté.
    f.mockImplementation(async () => reponse(200, LOCATION));
    await traiterEvenementHubrise(b.client(), { id: "ev2", charge_utile: { resource_type: "location", event_type: "update", location_id: "loc-1" } }, { caisse: { fetch: f as never } } as never);
    expect(b.table("restaurant_etablissements")[0]).toMatchObject({ pause_jusqu_au: null, preparation_minutes: 25 });
    expect(b.table("restaurant_hubrise")[0]).toMatchObject({ pause_par_caisse: false });
  });

  it("sans « suivre la caisse » : horaires lus et affichés, établissement inchangé", async () => {
    const b = base({ horaires_caisse: false });
    const f = vi.fn(async () => reponse(200, LOCATION));
    await traiterEvenementHubrise(b.client(), { id: "ev", charge_utile: { resource_type: "location", event_type: "update", location_id: "loc-1" } }, { caisse: { fetch: f as never } } as never);
    expect(b.table("restaurant_etablissements")[0]).toMatchObject({ horaires_mode: "ouverture", preparation_minutes: 20 });
    expect((b.table("restaurant_hubrise")[0]!.location_infos as { preparation_time: number }).preparation_time).toBe(15);
  });

  it("le callback suit location.update", () => {
    expect(commun.evenementsCallbackHubrise(false).location).toEqual(["update"]);
  });
});

describe("Heure définitive de la caisse (confirmed_time)", () => {
  const commande = (x: Record<string, unknown> = {}) =>
    ({
      id: "c1",
      gestionnaire_id: G,
      etablissement_id: E,
      numero: 12,
      statut: "acceptee",
      mode: "livraison",
      total: 20,
      articles: [{ type: "produit", ref_id: "p1", nom: "Burger", quantite: 2, prix_unitaire: 10, options: [] }],
      suivi_client: {},
      hubrise_order_id: "ord-1",
      hubrise_statut: "envoyee",
      heure_confirmee_caisse: "2026-12-29T17:40:00.000Z",
      caisse_modifications: null,
      pret_estime_le: "2026-12-29T17:10:00.000Z",
      ...x,
    }) as never;

  it("en livraison, l'heure confirmée est l'heure d'arrivée : prête = arrivée - trajet", () => {
    expect(pretDepuisHeureCaisse(new Date("2026-12-29T18:00:00Z"), "livraison", 30, T).toISOString()).toBe("2026-12-29T17:30:00.000Z");
    expect(pretDepuisHeureCaisse(new Date("2026-12-29T17:10:00Z"), "livraison", 30, T).toISOString()).toBe(T.toISOString());
    expect(pretDepuisHeureCaisse(new Date("2026-12-29T17:20:00Z"), "a_emporter", 30, T).toISOString()).toBe("2026-12-29T17:20:00.000Z");
  });

  it("le message au client donne l'heure de la caisse, sans ajouter le trajet", () => {
    const c = { numero: 12, mode: "livraison", pret_estime_le: "2026-12-29T17:10:00Z", temps_estime_minutes: 10, motif_refus: null, heure_confirmee_caisse: "2026-12-29T17:50:00Z" } as never;
    expect(instantSuivi("acceptee", c, T, 30)?.toISOString()).toBe("2026-12-29T17:50:00.000Z");
    expect(messageSuivi("acceptee", c, "Chez Awa", T, "Europe/Paris", { tutoiement: true, delaiLivraisonMinutes: 30 })).toContain("vers 18:50");
    expect(messageSuivi("heure_modifiee", c, "Chez Awa", T, "Europe/Paris", { tutoiement: true, delaiLivraisonMinutes: 30 })).toBe("Petit changement pour ta commande #012 : elle arrivera chez toi vers 18:50.");
    expect(texteMessageSuivi("heure_modifiee", { numero: "#012", mode: "a_emporter", heure: "19:05" }, { tutoiement: false })).toBe("Petit changement pour votre commande #012 : elle sera prête vers 19:05.");
  });

  it("callback order.update : nouvelle heure après l'acceptation → client prévenu ; même heure → rien", async () => {
    const b = new BaseMemoire();
    b.inserer("restaurant_commandes", commande());
    b.inserer("restaurant_hubrise", { id: "cx1", gestionnaire_id: G, etablissement_id: E, location_id: "loc-1", statut: "connecte", jeton_chiffre: chiffrerCleApi("j") });
    const appliquer = vi.fn(async () => undefined);
    const heure = vi.fn(async () => undefined);
    const ev = (confirmed: string, status = "accepted") => ({ order_id: "ord-1", location_id: "loc-1", new_state: { status, confirmed_time: confirmed } });
    expect(await traiterMiseAJourCaisse(b.client(), ev("2026-12-29T18:55:00+01:00"), appliquer, {}, undefined, heure)).toBe("heure");
    expect(heure).toHaveBeenCalledTimes(1);
    expect((heure.mock.calls[0] as unknown as [unknown, Date])[1].toISOString()).toBe("2026-12-29T17:55:00.000Z");
    expect(appliquer).not.toHaveBeenCalled();
    heure.mockClear();
    expect(await traiterMiseAJourCaisse(b.client(), ev("2026-12-29T18:40:00+01:00"), appliquer, {}, undefined, heure)).toBe("inchange");
    expect(heure).not.toHaveBeenCalled();
    // Passage en préparation avec une nouvelle heure : statut puis heure.
    expect(await traiterMiseAJourCaisse(b.client(), ev("2026-12-29T19:05:00+01:00", "in_preparation"), appliquer, {}, undefined, heure)).toBe("en_preparation");
    expect(appliquer).toHaveBeenCalledTimes(1);
    expect(heure).toHaveBeenCalledTimes(1);
  });

  it("acceptation par la caisse : l'heure passe par l'acceptation, pas par le message « heure modifiée »", async () => {
    const b = new BaseMemoire();
    b.inserer("restaurant_commandes", commande({ statut: "nouvelle", heure_confirmee_caisse: null }));
    b.inserer("restaurant_hubrise", { id: "cx1", gestionnaire_id: G, etablissement_id: E, location_id: "loc-1", statut: "connecte", jeton_chiffre: chiffrerCleApi("j") });
    const appliquer = vi.fn(async () => undefined);
    const heure = vi.fn(async () => undefined);
    const r = await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "accepted", confirmed_time: "2026-12-29T18:45:00+01:00" } }, appliquer, {}, undefined, heure);
    expect(r).toBe("acceptee");
    expect((appliquer.mock.calls[0] as unknown as [unknown, string, { confirmedTime: Date }])[2].confirmedTime.toISOString()).toBe("2026-12-29T17:45:00.000Z");
    expect(heure).not.toHaveBeenCalled();
  });

  it("annulation par la caisse → commande refusée côté AkilAI", async () => {
    const b = new BaseMemoire();
    b.inserer("restaurant_commandes", commande());
    b.inserer("restaurant_hubrise", { id: "cx1", gestionnaire_id: G, etablissement_id: E, location_id: "loc-1", statut: "connecte", jeton_chiffre: chiffrerCleApi("j") });
    const appliquer = vi.fn(async () => undefined);
    const r = await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "cancelled" } }, appliquer);
    expect(r).toBe("refusee");
    expect((appliquer.mock.calls[0] as unknown as [unknown, string])[1]).toBe("refusee");
  });
});

describe("Modifications de commande faites dans la caisse", () => {
  it("article retiré et total changé : résumé gardé ; commande identique : rien", () => {
    const c = { total: 20, articles: [{ quantite: 2 }] } as never;
    expect(commun.modificationsDepuisHubrise({ total: "20.00 EUR", items: [{ product_name: "Burger", quantity: "2" }] }, c)).toBeNull();
    const m = commun.modificationsDepuisHubrise(
      { total: "13.50 EUR", seller_notes: "Plus de frites", items: [{ product_name: "Burger", quantity: "1" }, { product_name: "Burger", quantity: "1", deleted: true }, { product_name: "Salade", quantity: "1" }] },
      c
    );
    expect(m).toEqual({ total: 13.5, devise: "EUR", articles: [{ nom: "Burger", quantite: 1 }, { nom: "Salade", quantite: 1 }], retires: ["Burger"], note_restaurant: "Plus de frites", code_retrait: null });
  });

  it("callback order.update : modifications enregistrées sur la commande", async () => {
    const b = new BaseMemoire();
    b.inserer("restaurant_commandes", { id: "c1", gestionnaire_id: G, etablissement_id: E, numero: 3, statut: "acceptee", mode: "a_emporter", total: 20, articles: [{ quantite: 2 }], suivi_client: {}, hubrise_order_id: "ord-1", caisse_modifications: null });
    b.inserer("restaurant_hubrise", { id: "cx1", gestionnaire_id: G, etablissement_id: E, location_id: "loc-1", statut: "connecte", jeton_chiffre: chiffrerCleApi("j") });
    await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "accepted", total: "10.00 EUR", items: [{ product_name: "Burger", quantity: "1" }] } }, vi.fn(async () => undefined));
    expect(b.table("restaurant_commandes")[0]!.caisse_modifications).toMatchObject({ total: 10, articles: [{ nom: "Burger", quantite: 1 }] });
  });
});

describe("Paiement en ligne envoyé avec la commande", () => {
  it("nom, ref, montant et info.transaction_id ; jamais de champ « type »", () => {
    const p = commun.paiementHubrise({ paiement_mode: "en_ligne", paiement_statut: "payee", paiement_moyen: "carte", paiement_fournisseur: "stripe", paiement_reference: "pi_123", total: 23, devise: "EUR" } as never);
    expect(p).toEqual({ name: "En ligne (carte)", ref: "AKILAI_STRIPE", amount: "23.00 EUR", info: { transaction_id: "pi_123", provider: "stripe" } });
    expect("type" in p).toBe(false);
  });
});
