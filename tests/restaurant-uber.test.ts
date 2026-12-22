import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  corpsCourse,
  corpsDevis,
  fraisClientUber,
  livreurDepuis,
  montantDepuisCentimes,
  statutPlusRecent,
  traduireErreurUber,
  validerAjustement,
  validerIdentifiantsForme,
} from "@/lib/restaurant/uber/uber-commun";
import { demanderJeton, devisUber, ErreurUber, PORTEE_UBER, URL_JETON_UBER } from "@/lib/restaurant/uber/api";
import { recevoirWebhookUber, validerSignatureUber } from "@/lib/restaurant/uber/reception";
import { messageSuivi, paiementsPossibles, REGLAGES_DEFAUT, validerLivraison } from "@/lib/restaurant/commandes-commun";
import { normaliserTelephone } from "@/lib/crm/import";

const ETAB = "22222222-2222-4222-8222-222222222222";
const maintenant = new Date("2026-12-22T12:00:00Z");

describe("Uber Direct : frais au client", () => {
  it("centimes → montant selon la devise", () => {
    expect(montantDepuisCentimes(599, "EUR")).toBe(5.99);
    expect(montantDepuisCentimes(150000, "XOF")).toBe(1500);
  });
  it("tarif Uber identique, avec marge ou prise en charge", () => {
    expect(fraisClientUber(6, { mode: "identique", pourcentage: 0, fixe: 0 }, "EUR")).toBe(6);
    expect(fraisClientUber(6, { mode: "marge", pourcentage: 10, fixe: 0.5 }, "EUR")).toBe(7.1);
    expect(fraisClientUber(6, { mode: "prise_en_charge", pourcentage: 50, fixe: 0 }, "EUR")).toBe(3);
    expect(fraisClientUber(6, { mode: "prise_en_charge", pourcentage: 100, fixe: 2 }, "EUR")).toBe(0);
  });
  it("réglage validé", () => {
    const lire = (x: unknown) => (Number.isFinite(Number(String(x).replace(",", "."))) ? Number(String(x).replace(",", ".")) : null);
    expect(validerAjustement({ mode: "marge", pourcentage: "10,5", fixe: "" }, lire)).toEqual({ mode: "marge", pourcentage: 10.5, fixe: 0 });
    expect(validerAjustement({ mode: "prise_en_charge", pourcentage: "150" }, lire)).toMatch(/Pourcentage invalide/);
    expect(validerAjustement({ mode: "marge", pourcentage: "", fixe: "" }, lire)).toEqual({ mode: "identique", pourcentage: 0, fixe: 0 });
  });
  it("tarif Uber seulement avec l'expédition Uber Direct", () => {
    expect(validerLivraison({ zones: [], expedition: "livreurs", frais_mode: "uber" }, "EUR")).toMatch(/Uber Direct/);
    const r = validerLivraison({ zones: [], expedition: "uber_direct", frais_mode: "uber", uber_creation: "avance", uber_avance_minutes: 15, uber_ajustement: { mode: "marge", pourcentage: 5 } }, "EUR");
    expect(r).toMatchObject({ expedition: "uber_direct", frais_mode: "uber", uber_creation: "avance", uber_avance_minutes: 15, uber_ajustement: { mode: "marge", pourcentage: 5 } });
    expect(validerLivraison({ zones: [], expedition: "uber_direct", uber_avance_minutes: 7 }, "EUR")).toMatch(/Avance/);
  });
  it("le livreur Uber n'encaisse rien : pas de paiement à la livraison", () => {
    const p = { ...REGLAGES_DEFAUT.paiement, sur_place: true, a_la_livraison: true, lien_actif: false, lien_texte: null };
    expect(paiementsPossibles("livraison", p)).toContain("livraison");
    expect(paiementsPossibles("livraison", p, false, true)).not.toContain("livraison");
  });
  it("message « en route » avec le lien de suivi", () => {
    const m = messageSuivi("en_livraison", { numero: 7, mode: "livraison", pret_estime_le: null, temps_estime_minutes: null, motif_refus: null, uber_tracking_url: "https://www.ubereats.com/orders/abc" }, "Chez Awa", maintenant, "Europe/Paris");
    expect(m).toContain("https://www.ubereats.com/orders/abc");
  });
});

describe("Uber Direct : identifiants", () => {
  const base = { customer_id: "a11e6f29-1234-4abc-8def-1234567890ab", client_id: "AbCdEf123456", client_secret: "secret-tres-long", telephone: "+33 1 23 45 67 89" };
  it("forme vérifiée avant tout appel", () => {
    expect(validerIdentifiantsForme(base, normaliserTelephone)).toMatchObject({ customer_id: base.customer_id, telephone: "+33123456789", mode_test: true, signing_key: null });
    expect(validerIdentifiantsForme({ ...base, customer_id: "123" }, normaliserTelephone)).toMatch(/Customer ID/);
    expect(validerIdentifiantsForme({ ...base, client_secret: "a b c d e f g h" }, normaliserTelephone)).toMatch(/Client Secret/);
    expect(validerIdentifiantsForme({ ...base, telephone: "abc" }, normaliserTelephone)).toMatch(/Téléphone/);
    expect(validerIdentifiantsForme({ ...base, mode_test: false }, normaliserTelephone)).toMatchObject({ mode_test: false });
  });
  it("jeton client_credentials, portée eats.deliveries, secret jamais dans l'URL", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ access_token: "jeton", expires_in: 2592000, token_type: "Bearer", scope: PORTEE_UBER }), { status: 200 }));
    const r = await demanderJeton({ client_id: "id", client_secret: "secret" }, { fetch: f as never });
    expect(r).toEqual({ jeton: "jeton", expireDansSecondes: 2592000 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL_JETON_UBER);
    expect(url).not.toContain("secret");
    const corps = new URLSearchParams(String(init.body));
    expect(corps.get("grant_type")).toBe("client_credentials");
    expect(corps.get("scope")).toBe("eats.deliveries");
  });
  it("identifiants refusés → message clair", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 }));
    await expect(demanderJeton({ client_id: "id", client_secret: "x" }, { fetch: f as never })).rejects.toThrow(/Client ID ou ce Client Secret/);
  });
  it("erreur Uber traduite (adresse non livrable)", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ code: "address_undeliverable", message: "x" }), { status: 400 }));
    const e = await devisUber("jeton", "cus_1234", {}, { fetch: f as never }).catch((x) => x);
    expect(e).toBeInstanceOf(ErreurUber);
    expect(e.livraisonImpossible).toBe(true);
    expect(e.definitif).toBe(true);
    expect(traduireErreurUber(null, 503).definitif).toBe(false);
  });
});

describe("Uber Direct : devis et course", () => {
  const retrait = { nom: "Chez Awa", adresse: "10 rue de la Paix, 75002 Paris", latitude: 48.87, longitude: 2.33, telephone: "+33123456789" };
  const adresse = { texte: "5 avenue Foch", quartier: null, code_postal: "75116", latitude: null, longitude: null };
  it("devis : adresses, téléphone, valeur en centimes", () => {
    const d = corpsDevis(retrait, adresse, { telephoneClient: "+33600000000", totalCentimes: 2450, pretLe: null, maintenant });
    expect(d).toMatchObject({ pickup_address: retrait.adresse, dropoff_address: "5 avenue Foch, 75116", pickup_latitude: 48.87, dropoff_phone_number: "+33600000000", manifest_total_value: 2450 });
    expect(d).not.toHaveProperty("dropoff_latitude");
  });
  it("course : devis, contenu, idempotence, livreur robot en test, heure de retrait", () => {
    const pret = new Date(maintenant.getTime() + 20 * 60_000);
    const c = corpsCourse(
      { ...retrait, etablissement: "Chez Awa" },
      adresse,
      { id: "c1", numero: "#7", nomClient: "Awa", telephoneClient: "+33600000000", articles: [{ nom: "Yassa", quantite: 2, prix_unitaire: 12.5, options: [{ nom: "Piquant" }], choix: [] }], total: 25, remarque: "Code 1234", pretLe: pret },
      { quoteId: "dqt_1", modeTest: true, maintenant }
    );
    expect(c).toMatchObject({ quote_id: "dqt_1", external_id: "c1", idempotency_key: "c1", manifest_total_value: 2500, pickup_ready_dt: pret.toISOString(), test_specifications: { robo_courier_specification: { mode: "auto" } } });
    expect(c.manifest_items[0]).toEqual({ name: "Yassa · Piquant", quantity: 2, size: "small", price: 1250 });
    expect(c.pickup_notes).toContain("#7");
    expect(c.dropoff_notes).toContain("Code 1234");
    const prod = corpsCourse({ ...retrait, etablissement: "Chez Awa" }, adresse, { id: "c1", numero: "#7", nomClient: null, telephoneClient: "+33600000000", articles: [], total: 0, remarque: null, pretLe: null }, { quoteId: null, modeTest: false, maintenant });
    expect(prod).not.toHaveProperty("test_specifications");
    expect(prod).not.toHaveProperty("quote_id");
  });
  it("statuts : jamais en arrière", () => {
    expect(statutPlusRecent(null, "pending")).toBe(true);
    expect(statutPlusRecent("a_creer", "pending")).toBe(true);
    expect(statutPlusRecent("pickup_complete", "pickup")).toBe(false);
    expect(statutPlusRecent("pickup", "dropoff")).toBe(true);
    expect(statutPlusRecent("delivered", "canceled")).toBe(false);
    expect(statutPlusRecent("canceled", "returned")).toBe(true);
  });
  it("livreur : nom et véhicule, jamais téléphone ni position", () => {
    const l = livreurDepuis({ name: "Moussa D.", vehicle_type: "bicycle", phone_number: "+15555555555", location: { lat: 1, lng: 2 }, rating: 4.86 });
    expect(l).toEqual({ nom: "Moussa D.", vehicule: "bicycle", note: 4.9 });
    expect(JSON.stringify(l)).not.toContain("555");
  });
});

describe("Uber Direct : webhook", () => {
  const corps = JSON.stringify({ id: "evt_1", kind: "event.delivery_status", status: "pickup", delivery_id: "del_1", customer_id: "cus_1", data: { id: "del_1", status: "pickup" } });
  const signe = (cle: string, c = corps) => createHmac("sha256", cle).update(c).digest("hex");
  const requete = (sig: string | null, c = corps, entete = "x-uber-signature") =>
    new Request(`https://x/api/restaurant/livraison/uber/${ETAB}`, { method: "POST", body: c, headers: sig ? { [entete]: sig } : {} });

  it("signature HMAC-SHA256 hexadécimale du corps brut", () => {
    expect(validerSignatureUber(corps, signe("cle"), "cle")).toBe(true);
    expect(validerSignatureUber(corps, signe("cle").toUpperCase(), "cle")).toBe(true);
    expect(validerSignatureUber(corps, signe("autre"), "cle")).toBe(false);
    expect(validerSignatureUber(corps, signe("cle"), null)).toBe(false);
  });

  it("clé absente ou signature invalide → 401 ; compte inconnu → 200 sans rien", async () => {
    const supabase = () => ({}) as never;
    expect((await recevoirWebhookUber(requete(signe("cle")), ETAB, { supabase, cle: async () => ({ cle: null, compteId: "u1" }) })).status).toBe(401);
    expect((await recevoirWebhookUber(requete(signe("mauvaise")), ETAB, { supabase, cle: async () => ({ cle: "cle", compteId: "u1" }) })).status).toBe(401);
    expect((await recevoirWebhookUber(requete(signe("cle")), ETAB, { supabase, cle: async () => null })).status).toBe(200);
    expect((await recevoirWebhookUber(requete(signe("cle")), "pas-un-uuid", { supabase })).status).toBe(404);
  });

  it("valide → enregistré dans webhook_events puis traité ; renvoi ignoré", async () => {
    const upsert = vi.fn(() => ({ select: async () => ({ data: [{ id: "w1" }], error: null }) }));
    const update = vi.fn(() => ({ eq: async () => ({ error: null }) }));
    const traiter = vi.fn(async () => undefined);
    const taches: (() => Promise<unknown>)[] = [];
    const r = await recevoirWebhookUber(requete(signe("cle"), corps, "x-postmates-signature"), ETAB, {
      supabase: () => ({ from: (t: string) => (t === "webhook_events" ? { upsert } : { update }) }) as never,
      cle: async () => ({ cle: "cle", compteId: "u1" }),
      planifier: (t) => taches.push(t),
      traiter,
    });
    expect(r.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      [expect.objectContaining({ fournisseur: "uber_direct", type_evenement: "livraison", identifiant_fournisseur: "uber:evt_1", compte_fournisseur: ETAB })],
      expect.objectContaining({ ignoreDuplicates: true })
    );
    await taches[0]();
    expect(traiter).toHaveBeenCalledWith("w1");
  });

  it("autres événements (position du livreur) : 200, rien d'enregistré", async () => {
    const autre = JSON.stringify({ id: "evt_2", kind: "event.courier_update", delivery_id: "del_1" });
    const upsert = vi.fn();
    const r = await recevoirWebhookUber(requete(signe("cle", autre), autre), ETAB, {
      supabase: () => ({ from: () => ({ upsert }) }) as never,
      cle: async () => ({ cle: "cle", compteId: "u1" }),
    });
    expect(r.status).toBe(200);
    expect(upsert).not.toHaveBeenCalled();
  });
});
