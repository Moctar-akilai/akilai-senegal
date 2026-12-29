import { createHmac } from "node:crypto";
import { describe, expect, it, vi, beforeAll } from "vitest";
import {
  allergenesDepuisHubrise,
  changementPossible,
  corpsCommandeHubrise,
  isoAvecDecalage,
  lireMontant,
  messageErreurHubrise,
  montantHubrise,
  planDepuisCatalogue,
  SCOPE_HUBRISE,
  statutDepuisCaisse,
  ErreurCatalogue,
} from "@/lib/restaurant/hubrise/hubrise-commun";
import { recevoirCallbackHubrise, validerSignatureHubrise } from "@/lib/restaurant/hubrise/reception";
import { signerStateHubrise, verifierStateHubrise, urlAutorisationHubrise } from "@/lib/restaurant/hubrise/connexion";
import { echangerCode } from "@/lib/restaurant/hubrise/api";
import type { Commande } from "@/lib/restaurant/commandes-commun";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.HUBRISE_CLIENT_ID = "client-test";
  process.env.HUBRISE_CLIENT_SECRET = "secret-test";
});

// Catalogue au format de la doc HubRise (GET /catalogs/:id).
const CATALOGUE = {
  id: "cat1",
  data: {
    categories: [
      { ref: "PLATS", name: "Plats" },
      { ref: "BOIS", name: "Boissons", parent_ref: null },
    ],
    option_lists: [
      { ref: "SAUCE", name: "Sauce", min_selections: 1, max_selections: 1, options: [{ ref: "S1", name: "Yassa", price: "0.00 EUR" }, { ref: "S2", name: "Mafé", price: "1.50 EUR" }] },
      { ref: "SUPP", name: "Suppléments", min_selections: 0, max_selections: null, options: [{ ref: "X1", name: "Œuf", price: "1.00 EUR" }, { ref: "X2", name: "Fromage", price: "1.20 EUR" }] },
    ],
    products: [
      {
        ref: "POULET",
        category_ref: "PLATS",
        name: "Poulet",
        description: "Poulet braisé",
        tax_rate: { eat_in: "10", collection: "10", delivery: "10" },
        nutrition: { allergens: ["gluten_wheat", "nuts_almond", "milk"] },
        skus: [
          { ref: "POULET-M", name: "Moyen", price: "9.00 EUR", option_list_refs: ["SAUCE", "SUPP"] },
          { ref: "POULET-G", name: "Grand", price: "12.00 EUR", option_list_refs: ["SAUCE"], restrictions: { dow: "12345--" } },
        ],
      },
      { ref: "BISSAP", category_ref: "BOIS", name: "Bissap", skus: [{ ref: "BISSAP-1", price: "2.50 EUR" }] },
      { ref: "MASQUE", category_ref: "BOIS", name: "Ancien", skus: [{ ref: "OLD", price: "1.00 EUR", restrictions: { enabled: false } }] },
    ],
    deals: [{ ref: "D1", name: "Menu" }],
    charges: [{ type: "delivery", ref: "LIV", name: "Frais de livraison", price: "3.00 EUR" }],
  },
};

describe("HubRise : catalogue → plan du menu", () => {
  it("une ligne par variante, options, allergènes, jours, masquage, livraison", () => {
    const plan = planDepuisCatalogue(CATALOGUE, "EUR", [{ sku_ref: "BISSAP-1", stock: "0" }, { option_ref: "S2", stock: "0" }]);
    expect(plan.categories.map((c) => c.nom)).toEqual(["Plats", "Boissons"]);
    expect(plan.produits.map((p) => p.nom)).toEqual(["Poulet (Moyen)", "Poulet (Grand)", "Bissap", "Ancien"]);
    const moyen = plan.produits[0];
    expect(moyen.prix).toBe(9);
    expect(moyen.taux_tva).toBe(10);
    expect(moyen.sku_ref).toBe("POULET-M");
    expect(moyen.produit_nom).toBe("Poulet");
    expect(moyen.groupes_cles).toEqual(["SAUCE", "SUPP"]);
    expect(moyen.allergenes?.sort()).toEqual(["fruits_a_coque", "gluten", "lait"]);
    expect(plan.produits[1].jours).toEqual([1, 2, 3, 4, 5]);
    expect(plan.produits[2].rupture).toBe(true);
    expect(plan.produits[2].allergenes).toBeNull(); // non fourni : reste modifiable
    expect(plan.produits[3].masque).toBe(true);
    const sauce = plan.groupes.find((g) => g.cle === "SAUCE")!;
    expect(sauce).toMatchObject({ choix: "unique", obligatoire: true, minimum: 1, maximum: 1 });
    expect(sauce.options[1]).toMatchObject({ ref: "S2", prix: 1.5, rupture: true });
    expect(plan.groupes.find((g) => g.cle === "SUPP")).toMatchObject({ choix: "multiple", obligatoire: false });
    expect(plan.charge_livraison).toEqual({ ref: "LIV", nom: "Frais de livraison" });
    expect(plan.avertissements.some((a) => a.includes("formules"))).toBe(true);
  });

  it("devise différente → erreur de synchronisation", () => {
    expect(() => planDepuisCatalogue(CATALOGUE, "XOF")).toThrow(ErreurCatalogue);
  });

  it("stock expiré ignoré, allergènes vides = aucun", () => {
    const plan = planDepuisCatalogue(CATALOGUE, "EUR", [{ sku_ref: "BISSAP-1", stock: "0", expires_at: "2000-01-01T00:00:00Z" }]);
    expect(plan.produits[2].rupture).toBe(false);
    expect(allergenesDepuisHubrise([])).toEqual([]);
    expect(allergenesDepuisHubrise(null)).toBeNull();
  });
});

describe("HubRise : formats", () => {
  it("montants", () => {
    expect(montantHubrise(8.9, "EUR")).toBe("8.90 EUR");
    expect(montantHubrise(3500, "XOF")).toBe("3500.00 XOF");
    expect(lireMontant("8.90 EUR")).toEqual({ montant: 8.9, devise: "EUR" });
    expect(lireMontant("8,90")).toBeNull();
  });
  it("heure locale avec décalage", () => {
    expect(isoAvecDecalage(new Date("2026-12-22T12:30:00Z"), "Europe/Paris")).toBe("2026-12-22T13:30:00+01:00");
    expect(isoAvecDecalage(new Date("2026-12-22T12:30:00Z"), "Africa/Dakar")).toBe("2026-12-22T12:30:00+00:00");
  });
  it("portée minimale", () => {
    expect(SCOPE_HUBRISE).toBe("location[orders.write,customer_list.write,catalog.read,inventory.read]");
  });
  it("erreurs lisibles", () => {
    expect(messageErreurHubrise(401, {})).toContain("reconnectez");
    expect(messageErreurHubrise(422, { errors: [{ field: "items", message: "is invalid" }] })).toContain("items is invalid");
  });
});

describe("HubRise : statuts", () => {
  it("correspondance caisse → AkilAI", () => {
    expect(statutDepuisCaisse("accepted")).toBe("acceptee");
    expect(statutDepuisCaisse("awaiting_shipment")).toBe("prete");
    expect(statutDepuisCaisse("awaiting_collection")).toBe("prete");
    expect(statutDepuisCaisse("cancelled")).toBe("refusee");
    expect(statutDepuisCaisse("rejected")).toBe("refusee");
    expect(statutDepuisCaisse("received")).toBeNull();
  });
  it("jamais en arrière", () => {
    expect(changementPossible("en_preparation", "acceptee")).toBe(false);
    expect(changementPossible("nouvelle", "prete")).toBe(true);
    expect(changementPossible("terminee", "refusee")).toBe(false);
  });
});

const COMMANDE: Commande = {
  id: "11111111-1111-4111-8111-111111111111",
  etablissement_id: "e",
  numero: 7,
  conversation_id: null,
  contact_id: null,
  canal: "whatsapp",
  statut: "nouvelle",
  mode: "livraison",
  table_nom: null,
  creneau: "2026-12-22T19:00:00Z",
  adresse: { texte: "12 rue Carnot", quartier: "Plateau", code_postal: null, latitude: 14.67, longitude: -17.43, zone: null },
  articles: [
    { id: "a1", type: "produit", ref_id: "p1", nom: "Poulet (Moyen)", quantite: 2, prix_unitaire: 11.5, options: [{ groupe: "Sauce", nom: "Mafé", prix: 1.5 }, { groupe: "Suppléments", nom: "Œuf", prix: 1 }], choix: [], remarque: "Sans piment" },
  ],
  remarque: "Sonner deux fois",
  nom_client: "Awa Diop Ndiaye",
  telephone_client: "+221770000000",
  devise: "EUR",
  sous_total: 23,
  frais_livraison: 3,
  total: 26,
  paiement_mode: "livraison",
  paiement_statut: "a_payer",
  paiement_fournisseur: null,
  paiement_moyen: null,
  paiement_reference: null,
  paiement_lien_tableau: null,
  paiement_mode_test: false,
  rembourse_le: null,
  annulee_le: null,
  motif_annulation: null,
  recue_le: null,
  vente_additionnelle: null,
  intervention_humaine: null,
  temps_estime_minutes: null,
  pret_estime_le: null,
  motif_refus: null,
  refus_automatique: false,
  acceptee_le: null,
  prete_le: null,
  en_livraison_le: null,
  terminee_le: null,
  refusee_le: null,
  payee_le: null,
  course_commandee_le: null,
  livreurs_prevenus_le: null,
  suivi_client: {},
  hubrise_statut: null,
  hubrise_order_id: null,
  hubrise_tentatives: 0,
  hubrise_erreur: null,
  hubrise_statut_caisse: null,
  hubrise_envoyee_le: null,
  hubrise_relais_erreur: null,
  livraison_prestataire: null,
  livraison_statut: null,
  livraison_id: null,
  livraison_job_id: null,
  livraison_reference: null,
  livraison_suivi_url: null,
  livraison_frais: null,
  livraison_frais_prevus: null,
  livraison_devise: null,
  livraison_mode_test: null,
  livraison_livreur: null,
  livraison_retrait_eta: null,
  livraison_arrivee_eta: null,
  livraison_creation_prevue_le: null,
  livraison_erreur: null,
  livraison_tentatives: 0,
  livraison_creations: 0,
  livraison_bascule_de: null,
  livraison_bascule_le: null,
  created_at: "2026-12-22T18:00:00Z",
};

describe("HubRise : commande AkilAI → commande HubRise", () => {
  const correspondances = { p1: { produit_nom: "Poulet", sku_nom: "Moyen", sku_ref: "POULET-M", options: { Sauce: { Mafé: "S2" }, Suppléments: { Œuf: "X1" } } } };

  it("livraison à régler : références, options, frais, client, paiement « à la livraison »", () => {
    const corps = corpsCommandeHubrise({ commande: COMMANDE, correspondances, fuseau: "Africa/Dakar", maintenant: new Date("2026-12-22T18:05:00Z"), chargeLivraison: { ref: "LIV", nom: "Frais de livraison" } });
    expect(corps).toMatchObject({
      private_ref: COMMANDE.id,
      ref: "7",
      status: "new",
      service_type: "delivery",
      asap: false,
      expected_time: "2026-12-22T19:00:00+00:00",
      charges: [{ name: "Frais de livraison", ref: "LIV", price: "3.00 EUR" }],
      customer: { first_name: "Awa", last_name: "Diop Ndiaye", phone: "+221770000000", address_1: "12 rue Carnot", address_2: "Plateau", latitude: "14.67", longitude: "-17.43" },
    });
    expect(corps.payments).toEqual([{ name: "À régler à la livraison (non payé)", ref: "AKILAI_LIVRAISON", amount: "0.00 EUR" }]);
    expect(String(corps.customer_notes)).toContain("à régler à la livraison");
    const item = (corps.items as Record<string, unknown>[])[0];
    expect(item).toMatchObject({ product_name: "Poulet", sku_name: "Moyen", sku_ref: "POULET-M", price: "9.00 EUR", quantity: "2", customer_notes: "Sans piment" });
    expect(item.options).toEqual([
      { option_list_name: "Sauce", name: "Mafé", ref: "S2", price: "1.50 EUR", quantity: 1 },
      { option_list_name: "Suppléments", name: "Œuf", ref: "X1", price: "1.00 EUR", quantity: 1 },
    ]);
  });

  it("sur place payée en ligne : table, paiement, asap", () => {
    const c: Commande = { ...COMMANDE, mode: "sur_place", table_nom: "4", creneau: null, adresse: null, frais_livraison: 0, total: 23, paiement_mode: "en_ligne", paiement_statut: "payee", paiement_fournisseur: "stripe", paiement_reference: "cs_1" };
    const corps = corpsCommandeHubrise({ commande: c, correspondances, fuseau: "Europe/Paris", maintenant: new Date(), chargeLivraison: null });
    expect(corps).toMatchObject({ service_type: "eat_in", table_name: "4", asap: true });
    expect(corps.charges).toBeUndefined();
    expect(corps.payments).toEqual([{ name: "En ligne", ref: "AKILAI_STRIPE", amount: "23.00 EUR", info: { transaction_id: "cs_1", provider: "stripe" } }]);
    expect((corps.customer as Record<string, unknown>).address_1).toBeUndefined();
  });
});

describe("HubRise : sécurité", () => {
  it("signature X-HubRise-Hmac-SHA256", () => {
    const corps = '{"id":"ev1"}';
    const sig = createHmac("sha256", "secret-test").update(corps).digest("hex");
    expect(validerSignatureHubrise(corps, sig, "secret-test")).toBe(true);
    expect(validerSignatureHubrise(corps, sig, "autre")).toBe(false);
    expect(validerSignatureHubrise(corps, null, "secret-test")).toBe(false);
  });

  it("callback : signature invalide → 401 ; valide → enregistré puis traité", async () => {
    const corps = JSON.stringify({ id: "ev1", resource_type: "order", event_type: "update", location_id: "loc1", order_id: "o1" });
    const mauvaise = await recevoirCallbackHubrise(new Request("https://x/api/hubrise/callback", { method: "POST", body: corps, headers: { "x-hubrise-hmac-sha256": "00" } }), { secret: "secret-test" });
    expect(mauvaise.status).toBe(401);
    const upsert = vi.fn(() => ({ select: async () => ({ data: [{ id: "w1" }], error: null }) }));
    const traiter = vi.fn(async () => undefined);
    const taches: (() => Promise<unknown>)[] = [];
    const sig = createHmac("sha256", "secret-test").update(corps).digest("hex");
    const r = await recevoirCallbackHubrise(new Request("https://x/api/hubrise/callback", { method: "POST", body: corps, headers: { "x-hubrise-hmac-sha256": sig } }), {
      secret: "secret-test",
      supabase: () => ({ from: () => ({ upsert }) }) as never,
      planifier: (t) => taches.push(t),
      traiter,
    });
    expect(r.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith([expect.objectContaining({ fournisseur: "hubrise", type_evenement: "caisse", identifiant_fournisseur: "hubrise:ev1", compte_fournisseur: "loc1" })], expect.anything());
    await taches[0]();
    expect(traiter).toHaveBeenCalledWith("w1");
  });

  it("state OAuth lié à la session, à l'établissement et au nonce", () => {
    const state = signerStateHubrise("g1", "e1", "n1", 1000);
    expect(verifierStateHubrise(state, "n1", "g1", 2000)).toBe("e1");
    expect(verifierStateHubrise(state, "n2", "g1", 2000)).toBeNull();
    expect(verifierStateHubrise(state, "n1", "g2", 2000)).toBeNull();
    expect(verifierStateHubrise(state, "n1", "g1", 1000 + 16 * 60_000)).toBeNull();
    expect(verifierStateHubrise(state.replace(/.$/, "x"), "n1", "g1", 2000)).toBeNull();
  });

  it("URL d'autorisation : client, portée, retour sur app.akilai.sn", () => {
    const u = new URL(urlAutorisationHubrise("st", { nom: "Chez Awa", devise: "XOF", entreprise: null }));
    expect(u.origin + u.pathname).toBe("https://manager.hubrise.com/oauth2/v1/authorize");
    expect(u.searchParams.get("client_id")).toBe("client-test");
    expect(u.searchParams.get("scope")).toBe(SCOPE_HUBRISE);
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("redirect_uri")).toMatch(/\/api\/auth\/hubrise\/callback$/);
  });

  it("échange du code en HTTP Basic, côté serveur", async () => {
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("client-test:secret-test").toString("base64")}`);
      expect(String(init.body)).toBe("code=abc");
      return new Response(JSON.stringify({ access_token: "tok", account_id: "acc", location_id: "loc", catalog_id: "cat", customer_list_id: null, location_name: "Plateau" }), { status: 200 });
    });
    const r = await echangerCode("abc", { fetch: f as unknown as typeof fetch });
    expect(r).toMatchObject({ access_token: "tok", account_id: "acc", location_id: "loc", catalog_id: "cat", customer_list_id: null });
    expect(f.mock.calls[0][0]).toBe("https://manager.hubrise.com/oauth2/v1/token");
  });
});
