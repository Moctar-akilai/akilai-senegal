import { describe, expect, it, vi } from "vitest";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { BaseMemoire, rpcMouvementCredits } from "./base-memoire";
import { corpsCommandeHubrise, livraisonDepuisHubrise, noteExpedition, statutLivraisonHubrise } from "@/lib/restaurant/hubrise/hubrise-commun";
import { traiterMiseAJourCaisse } from "@/lib/restaurant/hubrise/commandes-caisse";
import { appliquerLivraisonCaisse, appliquerStatutCaisse, changerStatutCommande, enregistrerReglagesCommande, lireCommande } from "@/lib/restaurant/commandes";
import { validerLivraison, type Commande } from "@/lib/restaurant/commandes-commun";
import { connecterUber } from "@/lib/restaurant/uber/compte";
import { connecterStuart } from "@/lib/restaurant/stuart/compte";
import { changerEnvoiCommandes, deconnecterHubrise } from "@/lib/restaurant/hubrise/connexion";

// Expédition « Géré par ma caisse / HubRise » (migration 050) : AkilAI ne
// commande aucune course, transmet adresse, frais et instructions à HubRise
// et suit les statuts de livraison remontés par HubRise.

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const T = new Date("2026-12-22T12:30:00Z");
const LIEN = "https://suivi.exemple-caisse.fr/abc123";

const corpsModeles = {
  livraison_en_route: "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} est en route. Suivez votre livreur ici : {{lien_suivi}} . Merci pour votre commande !",
  livraison_effectuee: "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} a été livrée. Bon appétit et merci pour votre confiance !",
};

process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");

const LIVRAISON = { expedition: "caisse", zones: [{ id: "z1", nom: "Plateau", type: "quartiers", rayon_km: null, valeurs: ["Plateau"], frais: 3 }], livreurs: [] };

function base(opts: { expedition?: string; hubrise?: boolean; envoi?: boolean; uber?: boolean; stuart?: boolean; statut?: string; prestataire?: string | null } = {}) {
  const b = new BaseMemoire({}, { appliquer_mouvement_credits: rpcMouvementCredits });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "EUR", modes: ["livraison"], livraison: { ...LIVRAISON, expedition: opts.expedition ?? "caisse" }, delai_acceptation_minutes: 10, preparation_minutes: 20 });
  if (opts.hubrise !== false) b.inserer("restaurant_hubrise", { id: "h1", gestionnaire_id: G, etablissement_id: E, statut: "connecte", envoyer_commandes: opts.envoi ?? true, location_id: "loc-1", jeton_chiffre: chiffrerCleApi("jeton-test") });
  if (opts.uber) b.inserer("restaurant_uber_direct", { id: "u1", gestionnaire_id: G, etablissement_id: E });
  if (opts.stuart) b.inserer("restaurant_stuart", { id: "s1", gestionnaire_id: G, etablissement_id: E });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: CA, dernier_entrant_le: new Date(T.getTime() - 30 * 3600_000).toISOString(), statut: "ouvert", ia_active: true });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa Diop", telephone: "+33600000001" });
  b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33100000000", twilio_sous_compte_sid: "AC" + "1".repeat(32), statut: "en_ligne", numero_interne: false });
  b.inserer("tarifs_credits", { action: "message_modele", categorie: "utilitaire", pays: "*", credits: 1, cout_fournisseur_estime: 0.01, devise: "USD", actif: true });
  for (const nom of Object.keys(corpsModeles) as (keyof typeof corpsModeles)[]) {
    b.inserer("modeles_whatsapp", { id: `m-${nom}`, gestionnaire_id: G, channel_account_id: CA, nom, langue: "fr", categorie: "utilitaire", categorie_meta: "utilitaire", corps: corpsModeles[nom], variables: [], statut: "approuve", twilio_content_sid: `HX${nom}` });
  }
  b.inserer("restaurant_commandes", {
    id: ID, gestionnaire_id: G, etablissement_id: E, numero: 42, conversation_id: CONV, contact_id: CONTACT, canal: "whatsapp",
    statut: opts.statut ?? "prete", mode: "livraison", articles: [], devise: "EUR", sous_total: 20, frais_livraison: 3, total: 23,
    paiement_mode: "livraison", paiement_statut: "a_payer", suivi_client: { acceptee: { le: T.toISOString(), moyen: "session", erreur: null } },
    hubrise_statut: "envoyee", hubrise_order_id: "ord-1", livraison_prestataire: opts.prestataire ?? null, livraison_statut: opts.prestataire ? "recherche" : null,
    acceptee_le: T.toISOString(), prete_le: T.toISOString(),
  });
  return b;
}
const ligne = (b: BaseMemoire) => b.table("restaurant_commandes")[0];
const commande = (b: BaseMemoire) => ({ ...lireCommande(ligne(b)), gestionnaire_id: G });

describe("Caisse : statuts de livraison HubRise", () => {
  it("correspondance avec les statuts communs", () => {
    expect(statutLivraisonHubrise("pending")).toBe("recherche");
    expect(statutLivraisonHubrise("pickup_waiting")).toBe("vers_restaurant");
    expect(statutLivraisonHubrise("dropoff_approaching")).toBe("vers_client");
    expect(statutLivraisonHubrise("delivered")).toBe("livree");
    expect(statutLivraisonHubrise("cancelled")).toBe("annulee");
    expect(statutLivraisonHubrise("inconnu")).toBeNull();
  });

  it("livraison lue sans téléphone ni position du livreur ; lien de suivi https seulement", () => {
    const l = livraisonDepuisHubrise({ carrier: "Coursiers Plateau", status: "dropoff_enroute", tracking_url: LIEN, driver_name: "Moussa", driver_phone: "+221770000000", driver_latitude: "14.6", fee: "4.50 EUR", estimated_dropoff_at: "2026-12-22T13:00:00+00:00" })!;
    expect(l).toMatchObject({ statut: "vers_client", suivi_url: LIEN, livreur: { nom: "Moussa", vehicule: null, note: null }, transporteur: "Coursiers Plateau", frais: 4.5, devise: "EUR", arrivee_eta: "2026-12-22T13:00:00.000Z" });
    expect(JSON.stringify(l)).not.toContain("+221");
    expect(JSON.stringify(l)).not.toContain("14.6");
    expect(livraisonDepuisHubrise({ status: "pending", tracking_url: "http://x.fr" })!.suivi_url).toBeNull();
  });
});

describe("Caisse : commande envoyée à HubRise", () => {
  const c = { ...lireCommande(base().table("restaurant_commandes")[0]), adresse: { texte: "12 rue Carnot", quartier: "Plateau", code_postal: null, latitude: null, longitude: null, zone: "Plateau" }, remarque: "Code 1234, 2e étage" } as Commande;

  it("adresse, frais et instructions ; la caisse organise la course", () => {
    const corps = corpsCommandeHubrise({ commande: c, correspondances: {}, fuseau: "Africa/Dakar", maintenant: T, chargeLivraison: null, expedition: "caisse" });
    expect(corps).toMatchObject({ service_type: "delivery", charges: [{ name: "Livraison", price: "3.00 EUR" }], customer: { address_1: "12 rue Carnot", address_2: "Plateau", delivery_notes: "Code 1234, 2e étage — Zone : Plateau" } });
    expect(String(corps.customer_notes)).toContain(noteExpedition("caisse")!);
  });

  it("livraison offerte : ligne de frais à 0 pour la caisse", () => {
    const corps = corpsCommandeHubrise({ commande: { ...c, frais_livraison: 0 }, correspondances: {}, fuseau: "Africa/Dakar", maintenant: T, chargeLivraison: null, expedition: "caisse" });
    expect(corps.charges).toEqual([{ name: "Livraison offerte", price: "0.00 EUR" }]);
  });

  it("course commandée par AkilAI (Uber Direct) : la caisse est prévenue de ne pas en commander une autre", () => {
    const corps = corpsCommandeHubrise({ commande: c, correspondances: {}, fuseau: "Africa/Dakar", maintenant: T, chargeLivraison: null, expedition: "uber_direct" });
    expect(String(corps.customer_notes)).toContain("Livreur Uber Direct déjà commandé par AkilAI");
    expect((corps.customer as Record<string, unknown>).delivery_notes).toBeUndefined();
  });
});

describe("Caisse : réglages et risque de double course", () => {
  const valeurs = { ...LIVRAISON, minimum: "", seuil_gratuit: "", delai_minutes: 30, frais_mode: "zones" };

  it("validation : mode caisse accepté, tarif du prestataire refusé", () => {
    expect(validerLivraison(valeurs, "EUR")).toMatchObject({ expedition: "caisse", frais_mode: "zones" });
    expect(validerLivraison({ ...valeurs, frais_mode: "uber" }, "EUR")).toEqual(expect.stringMatching(/Uber Direct ou Stuart/));
  });

  it("HubRise non connecté ou envoi désactivé → refus", async () => {
    await expect(enregistrerReglagesCommande(base({ expedition: "livreurs", hubrise: false }).client(), G, { etablissement_id: E, section: "livraison", valeurs })).rejects.toThrow(/Connectez d'abord HubRise/);
    await expect(enregistrerReglagesCommande(base({ expedition: "livreurs", envoi: false }).client(), G, { etablissement_id: E, section: "livraison", valeurs })).rejects.toThrow(/Connectez d'abord HubRise/);
  });

  it("Uber Direct ou Stuart connecté → refus avec le risque de double course", async () => {
    await expect(enregistrerReglagesCommande(base({ expedition: "livreurs", uber: true }).client(), G, { etablissement_id: E, section: "livraison", valeurs })).rejects.toThrow(/double course.*Uber Direct/);
    await expect(enregistrerReglagesCommande(base({ expedition: "livreurs", stuart: true }).client(), G, { etablissement_id: E, section: "livraison", valeurs })).rejects.toThrow(/double course.*Stuart/);
  });

  it("HubRise connecté, aucun prestataire → enregistré", async () => {
    const b = base({ expedition: "livreurs" });
    await enregistrerReglagesCommande(b.client(), G, { etablissement_id: E, section: "livraison", valeurs });
    expect((b.table("restaurant_etablissements")[0].livraison as { expedition: string }).expedition).toBe("caisse");
  });

  it("mode caisse : connecter Uber Direct ou Stuart est refusé avant tout appel au prestataire", async () => {
    const fetch = vi.fn();
    await expect(connecterUber(base().client(), G, { etablissement_id: E, client_id: "x", client_secret: "y", customer_id: "z" }, { fetch } as never)).rejects.toThrow(/double course/);
    await expect(connecterStuart(base().client(), G, { etablissement_id: E, client_id: "x", client_secret: "y" }, { fetch } as never)).rejects.toThrow(/double course/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("mode caisse : l'envoi des commandes à la caisse ne peut pas être coupé ; déconnexion → course organisée par l'équipe", async () => {
    const b = base();
    await expect(changerEnvoiCommandes(b.client(), G, E, false)).rejects.toThrow(/gérées par votre caisse/);
    await deconnecterHubrise(b.client(), G, E, { fetch: vi.fn() } as never);
    expect((b.table("restaurant_etablissements")[0].livraison as { expedition: string }).expedition).toBe("prestataire");
  });
});

describe("Caisse : aucune course commandée par AkilAI", () => {
  it("« Prête » en livraison : ni livreurs prévenus, ni course Uber/Stuart", async () => {
    const b = base({ statut: "en_preparation" });
    const envoyerModele = vi.fn();
    await changerStatutCommande(b.client(), G, { id: ID, statut: "prete" }, { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(ligne(b)).toMatchObject({ statut: "prete", livraison_statut: null });
    expect(ligne(b).livreurs_prevenus_le ?? null).toBeNull();
    expect(envoyerModele).not.toHaveBeenCalled();
  });
});

describe("Caisse : suivi de la livraison remontée par HubRise", () => {
  it("livreur en route : commande « En livraison », lien de suivi gardé, client prévenu avec livraison_en_route", async () => {
    const b = base();
    const envoyerModele = vi.fn(async () => ({ sid: "SM1", statut: "queued" }));
    const change = await appliquerLivraisonCaisse(b.client(), commande(b), { status: "dropoff_enroute", tracking_url: LIEN, driver_name: "Moussa", driver_phone: "+221770000000", carrier: "Coursiers" }, { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(change).toBe(true);
    expect(ligne(b)).toMatchObject({ statut: "en_livraison", livraison_prestataire: "caisse", livraison_statut: "vers_client", livraison_suivi_url: LIEN, livraison_livreur: { nom: "Moussa" }, livraison_transporteur: "Coursiers" });
    expect(JSON.stringify(ligne(b))).not.toContain("+221770000000");
    const envoi = (envoyerModele.mock.calls[0] as unknown[])[1] as { contentSid: string; variables: Record<string, string> };
    expect(envoi.contentSid).toBe("HXlivraison_en_route");
    expect(Object.values(envoi.variables)).toContain(LIEN);
  });

  it("livrée : commande « Terminée » et livraison_effectuee envoyé une seule fois", async () => {
    const b = base();
    const envoyerModele = vi.fn(async () => ({ sid: "SM2", statut: "queued" }));
    const deps = { envoyerModele: envoyerModele as never, maintenant: () => T };
    await appliquerLivraisonCaisse(b.client(), commande(b), { status: "dropoff_enroute", tracking_url: LIEN }, deps);
    await appliquerLivraisonCaisse(b.client(), commande(b), { status: "delivered" }, deps);
    await appliquerLivraisonCaisse(b.client(), commande(b), { status: "delivered" }, deps);
    expect(ligne(b)).toMatchObject({ statut: "terminee", livraison_statut: "livree" });
    const modeles = envoyerModele.mock.calls.map((c) => ((c as unknown[])[1] as { contentSid: string }).contentSid);
    expect(modeles).toEqual(["HXlivraison_en_route", "HXlivraison_effectuee"]);
  });

  it("caisse sans suivi détaillé : « Terminée » après « En livraison » vaut livraison effectuée", async () => {
    const b = base({ statut: "en_livraison" });
    const envoyerModele = vi.fn(async () => ({ sid: "SM3", statut: "queued" }));
    await appliquerStatutCaisse(b.client(), commande(b), "terminee", { confirmedTime: null, motif: null }, { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(((envoyerModele.mock.calls[0] as unknown[])[1] as { contentSid: string }).contentSid).toBe("HXlivraison_effectuee");
  });

  it("course annulée dans la caisse : alerte à l'équipe", async () => {
    const b = base();
    await appliquerLivraisonCaisse(b.client(), commande(b), { status: "cancelled" }, { maintenant: () => T });
    expect(ligne(b).livraison_statut).toBe("annulee");
    expect(b.table("notifications")).toEqual([expect.objectContaining({ type: "livraison_erreur", gestionnaire_id: G })]);
  });

  it("commande dont la course est commandée par AkilAI (Stuart) : la livraison HubRise est ignorée", async () => {
    const b = base({ expedition: "stuart", prestataire: "stuart" });
    expect(await appliquerLivraisonCaisse(b.client(), commande(b), { status: "delivered" }, { maintenant: () => T })).toBe(false);
    expect(ligne(b)).toMatchObject({ statut: "prete", livraison_prestataire: "stuart", livraison_statut: "recherche" });
  });

  it("callback HubRise : la livraison est appliquée avant le statut, même si celui-ci ne change pas", async () => {
    const b = base();
    const appliquer = vi.fn(async () => undefined);
    const livraison = vi.fn(async () => true);
    const r = await traiterMiseAJourCaisse(b.client(), { order_id: "ord-1", location_id: "loc-1", new_state: { status: "awaiting_shipment", delivery: { status: "pickup_enroute" } } }, appliquer, {}, livraison);
    expect(livraison).toHaveBeenCalledWith(expect.objectContaining({ id: ID }), { status: "pickup_enroute" });
    expect(appliquer).not.toHaveBeenCalled(); // déjà « Prête »
    expect(r).toBe("livraison");
  });
});
