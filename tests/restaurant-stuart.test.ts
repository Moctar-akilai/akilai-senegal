import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { normaliserTelephone } from "@/lib/crm/import";
import { lireReglagesLivraison, paiementsPossibles, REGLAGES_DEFAUT, validerLivraison } from "@/lib/restaurant/commandes-commun";
import { avanceStatutLivraison, ecartBascule, ErreurLivraison, ordrePrestataires, type EtatCourse, type Prestataire } from "@/lib/restaurant/livraison/livraison-commun";
import type { CompteLivraison, Connecteur, Connecteurs } from "@/lib/restaurant/livraison/prestataires";
import { creerCourse, devisPourPanier, traiterEvenementLivraison } from "@/lib/restaurant/livraison/courses";
import { corpsCourseStuart, corpsTarifStuart, referenceStuart, statutCommunStuart, statutDepuisSujet, traduireErreurStuart, URL_STUART_TEST, validerIdentifiantsStuart } from "@/lib/restaurant/stuart/stuart-commun";
import { demanderJetonStuart, ErreurStuart } from "@/lib/restaurant/stuart/api";
import { connecteurStuart, etatJobStuart } from "@/lib/restaurant/stuart/connecteur";
import { cleWebhookStuartValide, recevoirWebhookStuart } from "@/lib/restaurant/stuart/reception";
import { statutCommunUber } from "@/lib/restaurant/uber/uber-commun";

// AkilAI Connect, étape 3 (migration 049) : Stuart et cadre commun des
// prestataires de livraison (devis comparés, bascule, statuts communs).

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T = new Date("2026-12-22T11:30:00Z");
const retrait = { nom: "Chez Awa", adresse: "10 rue de Lappe, 75011 Paris", latitude: 48.853, longitude: 2.372, telephone: "+33123456789" };
const adresse = { texte: "5 avenue Foch", quartier: null, code_postal: "75116", latitude: null, longitude: null };

describe("Stuart : règles pures", () => {
  it("identifiants : forme vérifiée, téléphone normalisé, test par défaut", () => {
    const base = { client_id: "abcdef123456", client_secret: "secretsecret", telephone: "+33 1 23 45 67 89" };
    expect(validerIdentifiantsStuart(base, normaliserTelephone)).toEqual({ client_id: "abcdef123456", client_secret: "secretsecret", telephone: "+33123456789", mode_test: true });
    expect(validerIdentifiantsStuart({ ...base, client_id: "a b" }, normaliserTelephone)).toMatch(/Client ID/);
    expect(validerIdentifiantsStuart({ ...base, client_secret: "a b c d e f g" }, normaliserTelephone)).toMatch(/Client Secret/);
    expect(validerIdentifiantsStuart({ ...base, mode_test: false }, normaliserTelephone)).toMatchObject({ mode_test: false });
  });

  it("jeton : POST /oauth/token en x-www-form-urlencoded, portée api, secret jamais dans l'URL", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ access_token: "jeton", token_type: "Bearer", expires_in: 2592000 }), { status: 200 }));
    expect(await demanderJetonStuart({ client_id: "id", client_secret: "secret" }, true, { fetch: f as never })).toEqual({ jeton: "jeton", expireDansSecondes: 2592000 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${URL_STUART_TEST}/oauth/token`);
    expect(url).not.toContain("secret");
    const corps = new URLSearchParams(String(init.body));
    expect(corps.get("grant_type")).toBe("client_credentials");
    expect(corps.get("scope")).toBe("api");
    const refus = vi.fn(async () => new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 }));
    await expect(demanderJetonStuart({ client_id: "id", client_secret: "x" }, true, { fetch: refus as never })).rejects.toThrow(/environnement de test/);
  });

  it("corps du tarif et de la course : colis, référence stable, contact, heure de retrait seulement si ≥ 3 min", () => {
    const tarif = corpsTarifStuart(retrait, adresse, { taille: "small", pretLe: null, maintenant: T });
    expect(tarif.job).not.toHaveProperty("pickup_at");
    expect(tarif.job.dropoffs[0]).toMatchObject({ package_type: "small", address: "5 avenue Foch, 75116" });
    expect(tarif.job.pickups[0]).toMatchObject({ coordinates: { lat: 48.853, long: 2.372 } });
    const pret = new Date(T.getTime() + 20 * 60_000);
    const ref = referenceStuart(7, "c1c2c3c4-0000-4000-8000-000000000000", 0);
    expect(ref).toBe("7-c1c2");
    expect(referenceStuart(7, "c1c2c3c4-0000-4000-8000-000000000000", 1)).toBe("7-c1c2-2");
    const c = corpsCourseStuart({ ...retrait, etablissement: "Chez Awa" }, adresse, { numero: "#007", reference: ref, nomClient: "Awa Diop", telephoneClient: "+33600000000", articles: [{ nom: "Yassa", quantite: 2, prix_unitaire: 12.5, options: [], choix: [{ nom: "Piquant" }] }], remarque: "Code 1234", pretLe: pret }, { taille: "medium", maintenant: T });
    expect(c.job.pickup_at).toBe(pret.toISOString());
    expect(c.job.dropoffs[0]).toMatchObject({ client_reference: "7-c1c2", package_type: "medium", contact: { firstname: "Awa", lastname: "Diop", phone: "+33600000000" } });
    expect(c.job.dropoffs[0].package_description).toContain("2 × Yassa · Piquant");
    expect(c.job.dropoffs[0].comment).toContain("Code 1234");
  });

  it("statuts Stuart et Uber → statuts communs", () => {
    expect(statutCommunStuart("pending")).toBe("recherche");
    expect(statutCommunStuart("almost_picking")).toBe("vers_restaurant");
    expect(statutCommunStuart("delivering")).toBe("vers_client");
    expect(statutCommunStuart("delivered")).toBe("livree");
    expect(statutCommunStuart("cancelled")).toBe("annulee");
    expect(statutDepuisSujet("courier_arriving", "pickup")).toBe("vers_restaurant");
    expect(statutDepuisSujet("courier_arriving", "dropoff")).toBe("vers_client");
    expect(statutDepuisSujet("package_returning", null)).toBe("retournee");
    expect(statutDepuisSujet("courier_moving", null)).toBeNull();
    expect(statutCommunUber("pickup_complete")).toBe("recuperee");
    expect(avanceStatutLivraison("vers_client", "vers_restaurant")).toBe(false);
    expect(avanceStatutLivraison("annulee", "retournee")).toBe(true);
  });

  it("job Stuart : livraison ciblée, livreur sans téléphone, job expiré = sans livreur", () => {
    const job = { id: 42, status: "in_progress", deliveries: [{ id: 99, status: "picking", client_reference: "7-c1c2", tracking_url: "https://stuart.followmy.delivery/99/abc", eta: { pickup: "2026-12-22T11:45:00Z" } }], driver: { display_name: "Moussa", phone: "+33699999999", transport_type: "bike" }, pricing: { price_tax_included: 7.2, currency: "EUR" } };
    const e = etatJobStuart(job, { reference: "7-c1c2" });
    expect(e).toMatchObject({ id: "99", job_id: "42", statut: "vers_restaurant", frais: 7.2, devise: "EUR", livreur: { nom: "Moussa", vehicule: "vélo" }, retrait_eta: "2026-12-22T11:45:00Z" });
    expect(JSON.stringify(e)).not.toContain("699999999");
    expect(etatJobStuart({ ...job, status: "expired", deliveries: [{ id: 99, status: "cancelled" }] })).toMatchObject({ statut: "annulee", sans_livreur: true });
  });

  it("erreurs : adresse hors zone = livraison impossible ; 5xx = passagère", () => {
    expect(traduireErreurStuart("OUT_OF_RANGE", 422)).toMatchObject({ definitif: true, livraisonImpossible: true });
    expect(traduireErreurStuart(null, 503).definitif).toBe(false);
    const e = new ErreurStuart("CANT_GEOCODE_ADDRESS", 422);
    expect(e).toBeInstanceOf(ErreurLivraison);
    expect(e.livraisonImpossible).toBe(true);
  });

  it("réglages : Stuart accepté, tarif du prestataire, choix et taille du colis ; paiement à la livraison retiré", () => {
    const r = validerLivraison({ zones: [], expedition: "stuart", frais_mode: "uber", choix_prestataire: "moins_cher", stuart_colis: "medium" }, "EUR");
    expect(r).toMatchObject({ expedition: "stuart", frais_mode: "uber", choix_prestataire: "moins_cher", stuart_colis: "medium" });
    expect(validerLivraison({ zones: [], expedition: "livreurs", frais_mode: "uber" }, "EUR")).toMatch(/Uber Direct ou Stuart/);
    expect(validerLivraison({ zones: [], expedition: "stuart", stuart_colis: "géant" }, "EUR")).toMatch(/colis/);
    // Réglages enregistrés avant la migration 049 : valeurs par défaut.
    expect(lireReglagesLivraison({ expedition: "uber_direct" })).toMatchObject({ expedition: "uber_direct", choix_prestataire: "priorite", stuart_colis: "small" });
    expect(paiementsPossibles("livraison", { ...REGLAGES_DEFAUT.paiement, a_la_livraison: true }, false, true)).not.toContain("livraison");
    expect(ordrePrestataires("stuart", ["uber_direct", "stuart"])).toEqual(["stuart", "uber_direct"]);
    expect(ordrePrestataires("uber_direct", ["stuart"])).toEqual(["stuart"]);
    expect(ecartBascule({ livraison_bascule_de: "uber_direct", livraison_frais: 8.5, livraison_frais_prevus: 6 })).toBe(2.5);
  });
});

describe("Stuart : notifications (webhooks v3)", () => {
  const ETAB = E;
  const corps = JSON.stringify({ version: "v3", event_id: "evt_1", topic: "courier_assigned", details: { package: { id: "99" }, courier: { name: "Moussa" } } });
  const requete = (cle: string | null, texte = corps) => new Request("https://app.akilai.sn/x", { method: "POST", body: texte, headers: cle ? { "X-Akilai-Webhook-Key": cle } : {} });

  it("clé comparée en temps constant", () => {
    expect(cleWebhookStuartValide("cle", "cle")).toBe(true);
    expect(cleWebhookStuartValide("autre", "cle")).toBe(false);
    expect(cleWebhookStuartValide(null, "cle")).toBe(false);
    expect(cleWebhookStuartValide("cle", null)).toBe(false);
  });

  it("clé absente ou fausse → 401 ; compte inconnu → 200 ; adresse invalide → 404", async () => {
    const supabase = () => new BaseMemoire().client();
    expect((await recevoirWebhookStuart(requete(null), ETAB, { supabase, cle: async () => ({ cle: "cle", compteId: "s1" }) })).status).toBe(401);
    expect((await recevoirWebhookStuart(requete("mauvaise"), ETAB, { supabase, cle: async () => ({ cle: "cle", compteId: "s1" }) })).status).toBe(401);
    expect((await recevoirWebhookStuart(requete("cle"), ETAB, { supabase, cle: async () => ({ cle: null, compteId: "s1" }) })).status).toBe(401);
    expect((await recevoirWebhookStuart(requete("cle"), ETAB, { supabase, cle: async () => null })).status).toBe(200);
    expect((await recevoirWebhookStuart(requete("cle"), "pas-un-uuid", { supabase })).status).toBe(404);
  });

  it("événement enregistré une seule fois (event_id), 200 immédiat, traitement planifié ; courier_moving ignoré", async () => {
    const b = new BaseMemoire();
    const traiter = vi.fn(async () => undefined);
    const taches: (() => Promise<unknown>)[] = [];
    const deps = { supabase: () => b.client(), cle: async () => ({ cle: "cle", compteId: "s1" }), planifier: (t: () => Promise<unknown>) => void taches.push(t), traiter };
    expect((await recevoirWebhookStuart(requete("cle"), ETAB, deps)).status).toBe(200);
    expect((await recevoirWebhookStuart(requete("cle"), ETAB, deps)).status).toBe(200);
    expect(b.table("webhook_events")).toHaveLength(1);
    expect(b.table("webhook_events")[0]).toMatchObject({ fournisseur: "stuart", type_evenement: "livraison", identifiant_fournisseur: "stuart:evt_1", compte_fournisseur: ETAB });
    for (const t of taches) await t();
    expect(traiter).toHaveBeenCalledTimes(1);
    const position = JSON.stringify({ version: "v3", event_id: "evt_2", topic: "courier_moving", details: { package: { id: "99" } } });
    expect((await recevoirWebhookStuart(requete("cle", position), ETAB, deps)).status).toBe(200);
    expect(b.table("webhook_events")).toHaveLength(1);
  });

  it("lecture d'un événement : annulation sans livreur, position ignorée", () => {
    const compte = {} as never;
    expect(connecteurStuart.lireEvenement({ version: "v3", topic: "package_canceled", details: { package: { id: "99" }, cancelation: { actor: "operations", key: "no_supply" } } }, compte)).toMatchObject({
      livraisonId: "99",
      etat: { statut: "annulee", sans_livreur: true, annulee_par_prestataire: true, raison: "aucun livreur disponible" },
    });
    expect(connecteurStuart.lireEvenement({ version: "v3", topic: "courier_moving", details: { package: { id: "99" } } }, compte)?.etat.statut).toBeNull();
  });
});

// --- Cadre commun : devis comparés et bascule ------------------------------------------

function compte(p: Prestataire): CompteLivraison {
  return { id: `${p}-compte`, gestionnaire_id: G, etablissement_id: E, mode_test: true, telephone_retrait: "+33123456789", notifications: true };
}

function faux(p: Prestataire, o: Partial<Connecteur> = {}): Connecteur {
  return {
    prestataire: p,
    table: p === "stuart" ? "restaurant_stuart" : "restaurant_uber_direct",
    lireCompte: async () => compte(p),
    devis: async () => ({ reference: null, tarif: 6, devise: "EUR", expire_le: new Date(T.getTime() + 15 * 60_000).toISOString(), livraison_eta: null }),
    creer: async (): Promise<EtatCourse> => ({ id: `${p}-course`, job_id: p === "stuart" ? "42" : null, statut: "recherche", frais: 6, devise: "EUR" }),
    lire: async () => ({ id: `${p}-course`, statut: "recherche" }),
    annuler: async () => ({ id: `${p}-course`, statut: "annulee" }),
    lireEvenement: () => null,
    ...o,
  };
}

function base() {
  const b = new BaseMemoire();
  b.inserer("adresses_entreprise", { id: "ad1", gestionnaire_id: G, nom: "Bastille", adresse: retrait.adresse, latitude: null, longitude: null, position: 0 });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", adresse_id: "ad1", devise: "EUR", livraison: { expedition: "uber_direct", stuart_colis: "small" } });
  return b;
}

const entreeDevis = (choix: "priorite" | "moins_cher") => ({
  gestionnaireId: G,
  etablissement: { id: E, nom: "Chez Awa", adresse_id: "ad1", devise: "EUR" as const },
  livraison: { ...REGLAGES_DEFAUT.livraison, expedition: "uber_direct" as const, frais_mode: "uber" as const, choix_prestataire: choix, uber_ajustement: { mode: "marge" as const, pourcentage: 0, fixe: 1 } },
  adresse,
  telephone: "+33600000000",
  sousTotal: 30,
  pretLe: null,
  maintenant: T,
});

describe("Cadre commun : devis au récapitulatif", () => {
  it("le moins cher : devis demandés aux deux, Stuart retenu et mémorisé, frais client avec la marge", async () => {
    const cs: Connecteurs = {
      uber_direct: faux("uber_direct", { devis: async () => ({ reference: "dqt_1", tarif: 7.5, devise: "EUR", expire_le: T.toISOString(), livraison_eta: null }) }),
      stuart: faux("stuart", { devis: async () => ({ reference: null, tarif: 5.9, devise: "EUR", expire_le: T.toISOString(), livraison_eta: null }) }),
    };
    const d = await devisPourPanier(base().client(), entreeDevis("moins_cher"), { connecteurs: cs });
    expect(d).toMatchObject({ prestataire: "stuart", quote_id: null, tarif: 5.9, frais_client: 6.9 });
    expect(d.compares).toEqual([
      { prestataire: "uber_direct", tarif: 7.5, devise: "EUR", erreur: null },
      { prestataire: "stuart", tarif: 5.9, devise: "EUR", erreur: null },
    ]);
  });

  it("priorité : l'autre prestataire n'est sollicité que si le premier ne livre pas l'adresse", async () => {
    const stuartDevis = vi.fn(async () => ({ reference: null, tarif: 9, devise: "EUR", expire_le: T.toISOString(), livraison_eta: null }));
    const ok: Connecteurs = { uber_direct: faux("uber_direct"), stuart: faux("stuart", { devis: stuartDevis }) };
    expect(await devisPourPanier(base().client(), entreeDevis("priorite"), { connecteurs: ok })).toMatchObject({ prestataire: "uber_direct", tarif: 6 });
    expect(stuartDevis).not.toHaveBeenCalled();
    const refus: Connecteurs = {
      uber_direct: faux("uber_direct", { devis: async () => { throw new ErreurLivraison("Hors zone Uber.", { livraisonImpossible: true }); } }),
      stuart: faux("stuart", { devis: stuartDevis }),
    };
    expect(await devisPourPanier(base().client(), entreeDevis("priorite"), { connecteurs: refus })).toMatchObject({ prestataire: "stuart", tarif: 9 });
  });

  it("un seul prestataire connecté et adresse refusée : l'erreur remonte (l'assistant propose le retrait)", async () => {
    const cs: Connecteurs = {
      uber_direct: faux("uber_direct", { devis: async () => { throw new ErreurLivraison("Hors zone.", { livraisonImpossible: true }); } }),
      stuart: faux("stuart", { lireCompte: async () => null }),
    };
    await expect(devisPourPanier(base().client(), entreeDevis("moins_cher"), { connecteurs: cs })).rejects.toMatchObject({ livraisonImpossible: true });
  });
});

describe("Cadre commun : création et bascule", () => {
  function commande(b: BaseMemoire, extra: Record<string, unknown> = {}) {
    return b.inserer("restaurant_commandes", {
      id: "c1c2c3c4-0000-4000-8000-000000000000",
      gestionnaire_id: G,
      etablissement_id: E,
      numero: 7,
      conversation_id: null,
      statut: "prete",
      mode: "livraison",
      adresse,
      articles: [],
      nom_client: "Awa",
      telephone_client: "+33600000000",
      total: 36,
      sous_total: 30,
      frais_livraison: 6,
      suivi_client: {},
      livraison_prestataire: "uber_direct",
      livraison_statut: "a_creer",
      livraison_frais: 6,
      livraison_frais_prevus: 6,
      livraison_tentatives: 0,
      livraison_creations: 0,
      ...extra,
    });
  }

  it("Stuart : course créée avec une référence stable, prestataire et job gardés", async () => {
    const b = base();
    commande(b, { livraison_prestataire: "stuart" });
    const creer = vi.fn(faux("stuart").creer);
    const c = await creerCourse(b.client(), G, "c1c2c3c4-0000-4000-8000-000000000000", { connecteurs: { uber_direct: faux("uber_direct"), stuart: faux("stuart", { creer }) }, maintenant: () => T });
    expect(c).toMatchObject({ livraison_prestataire: "stuart", livraison_statut: "recherche", livraison_id: "stuart-course", livraison_job_id: "42", livraison_reference: "7-c1c2" });
    expect((creer.mock.calls[0] as unknown[])[2]).toMatchObject({ reference: "7-c1c2", taille: "small", devisId: null });
  });

  it("refus définitif d'Uber : course commandée chez Stuart, restaurant prévenu, écart à sa charge", async () => {
    const b = base();
    commande(b);
    const cs: Connecteurs = {
      uber_direct: faux("uber_direct", { creer: async () => { throw new ErreurLivraison("Aucun livreur Uber.", { definitif: true, sansLivreur: true }); } }),
      stuart: faux("stuart", { creer: async () => ({ id: "99", job_id: "42", statut: "recherche", frais: 8.5, devise: "EUR" }) }),
    };
    const c = await creerCourse(b.client(), G, "c1c2c3c4-0000-4000-8000-000000000000", { connecteurs: cs, maintenant: () => T });
    expect(c).toMatchObject({ livraison_prestataire: "stuart", livraison_bascule_de: "uber_direct", livraison_statut: "recherche", livraison_frais: 8.5, livraison_frais_prevus: 6 });
    expect(ecartBascule(c!)).toBe(2.5);
    const notifs = b.table("notifications");
    expect(notifs).toHaveLength(1);
    expect(notifs[0]).toMatchObject({ type: "livraison_bascule" });
    expect(String(notifs[0].message)).toMatch(/pas refacturé/);
    // Le client garde ses frais.
    expect(b.table("restaurant_commandes")[0].frais_livraison).toBe(6);
  });

  it("les deux refusent : échec, mode manuel, alerte livraison_erreur (une seule bascule)", async () => {
    const b = base();
    commande(b);
    const refus = (p: Prestataire) => faux(p, { creer: async () => { throw new ErreurLivraison("Refusé.", { definitif: true }); } });
    const c = await creerCourse(b.client(), G, "c1c2c3c4-0000-4000-8000-000000000000", { connecteurs: { uber_direct: refus("uber_direct"), stuart: refus("stuart") }, maintenant: () => T });
    expect(c).toBeNull();
    const l = b.table("restaurant_commandes")[0];
    expect(l).toMatchObject({ livraison_statut: "echec", livraison_prestataire: "stuart", livraison_bascule_de: "uber_direct" });
    expect(b.table("notifications").map((n) => n.type)).toEqual(["livraison_bascule", "livraison_erreur"]);
  });

  it("sans second prestataire : comportement Uber inchangé (échec puis alerte)", async () => {
    const b = base();
    commande(b);
    const cs: Connecteurs = { uber_direct: faux("uber_direct", { creer: async () => { throw new ErreurLivraison("Refusé.", { definitif: true }); } }), stuart: faux("stuart", { lireCompte: async () => null }) };
    await creerCourse(b.client(), G, "c1c2c3c4-0000-4000-8000-000000000000", { connecteurs: cs, maintenant: () => T });
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ livraison_statut: "echec", livraison_prestataire: "uber_direct" });
    expect(b.table("restaurant_commandes")[0].livraison_bascule_de ?? null).toBeNull();
    expect(b.table("notifications").map((n) => n.type)).toEqual(["livraison_erreur"]);
  });

  it("Stuart annule faute de livreur avant la récupération : la course passe chez Uber", async () => {
    const b = base();
    commande(b, { livraison_prestataire: "stuart", livraison_statut: "recherche", livraison_id: "99", livraison_job_id: "42", livraison_reference: "7-c1c2" });
    const creerUber = vi.fn(async (): Promise<EtatCourse> => ({ id: "uber-1", statut: "recherche", frais: 6.4, devise: "EUR" }));
    const cs: Connecteurs = {
      uber_direct: faux("uber_direct", { creer: creerUber }),
      stuart: faux("stuart", { lireEvenement: connecteurStuart.lireEvenement as never }),
    };
    const r = await traiterEvenementLivraison(
      b.client(),
      "stuart",
      { compte_fournisseur: E, charge_utile: { version: "v3", topic: "package_canceled", details: { package: { id: "99" }, cancelation: { actor: "system", key: "no_supply" } } } },
      { connecteurs: cs, maintenant: () => T }
    );
    expect(r).toBe("applique");
    expect(creerUber).toHaveBeenCalledTimes(1);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ livraison_prestataire: "uber_direct", livraison_bascule_de: "stuart", livraison_id: "uber-1", livraison_statut: "recherche", livraison_reference: "7-c1c2-2" });
  });
});
