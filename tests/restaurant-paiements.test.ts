import { createHash, createHmac, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { BaseMemoire } from "./base-memoire";
import type { Etablissement } from "@/lib/restaurant/menu-commun";
import { paiementsPossibles, REGLAGES_DEFAUT, type ArticlePanier, type ReglagesCommande } from "@/lib/restaurant/commandes-commun";
import { apercuCle, modeTestDepuisCles, texteLienPaiement, validerClesForme } from "@/lib/restaurant/paiements/paiements-commun";
import { verifierHashPaydunya, verifierSignatureStripe } from "@/lib/restaurant/paiements/fournisseurs";
import { compteAvecCles, connecterComptePaiement, deconnecterComptePaiement } from "@/lib/restaurant/paiements/paiements";
import { appliquerPaiementConfirme, MOTIF_ANNULATION_PAIEMENT, referencesNotification, traiterPaiementsEnAttente, type PaiementLigne } from "@/lib/restaurant/paiements/suivi-paiements";
import { creerCommande, refuserCommande, type EtablissementCommande } from "@/lib/restaurant/commandes";
import { calculerStatistiquesRestaurant, lignesCsvRestaurant, partSansIntervention, tauxVentes, type LigneStat } from "@/lib/restaurant/statistiques-restaurant";

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CMD = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const PAI = "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0";
const COMPTE = "e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0";
const MAINTENANT = new Date("2026-12-22T12:30:00Z");

beforeAll(() => {
  process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
});

const etab: Etablissement = { id: E, nom: "Chez Awa", adresse_id: null, devise: "XOF", horaires_mode: "ouverture", horaires_commande: {}, debut_service_soir: "16:00", fuseau_horaire: "Africa/Dakar", position: 0 };

function reglages(enLigne: ReglagesCommande["paiement"]["en_ligne"]): ReglagesCommande {
  return { ...REGLAGES_DEFAUT, commandes_actives: true, modes: ["sur_place", "a_emporter", "livraison"], paiement: { ...REGLAGES_DEFAUT.paiement, sur_place: true, en_ligne: enLigne }, paiement_connecte: "paydunya" };
}

const article: ArticlePanier = { id: "l1", type: "produit", ref_id: "p1", nom: "Yassa", prix_unitaire: 3000, quantite: 2, options: [], choix: [], remarque: null } as unknown as ArticlePanier;

function base() {
  const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 7 }) });
  b.inserer("restaurant_etablissements", { ...etab, gestionnaire_id: G });
  return b;
}

function entree(enLigne: ReglagesCommande["paiement"]["en_ligne"]) {
  const e: EtablissementCommande = { ...etab, reglages: reglages(enLigne) };
  return {
    gestionnaireId: G,
    etablissement: e,
    conversation: { id: null as unknown as string, canal: "whatsapp" as const, contact_id: null as unknown as string },
    contact: { nom: "Awa", telephone: "+221770000001" },
    articles: [article],
    mode: "a_emporter" as const,
    table_nom: null,
    creneau: null,
    adresse: null,
    paiement: "en_ligne" as const,
    nom_client: null,
    remarque: null,
    frais: 0,
  };
}

const lienFactice = async () => ({
  referenceExterne: "tok_123",
  url: "https://paydunya.com/checkout/invoice/tok_123",
  lienTableau: null,
  code: "AbCdEf123456",
  urlClient: "https://app.akilai.sn/c/AbCdEf123456",
  interface: "heberge" as const,
  clientSecret: null,
  expireLe: new Date(MAINTENANT.getTime() + 30 * 60_000),
  compte: { id: COMPTE, fournisseur: "paydunya", mode_test: true, cles: {} } as never,
});

function paiement(p: Partial<PaiementLigne> = {}): PaiementLigne {
  return {
    id: PAI,
    gestionnaire_id: G,
    etablissement_id: E,
    commande_id: CMD,
    compte_id: null,
    fournisseur: "paydunya",
    mode_test: true,
    obligatoire: true,
    montant: 6000,
    devise: "XOF",
    statut: "en_attente",
    reference_externe: "tok_123",
    url: "https://paydunya.com/checkout/invoice/tok_123",
    expire_le: new Date(MAINTENANT.getTime() + 30 * 60_000).toISOString(),
    rappel_envoye_le: null,
    derniere_verification_le: null,
    created_at: MAINTENANT.toISOString(),
    ...p,
  };
}

function commande(b: BaseMemoire, statut: string, paiement_statut = "a_payer") {
  b.inserer("restaurant_commandes", {
    id: CMD,
    gestionnaire_id: G,
    etablissement_id: E,
    numero: 7,
    conversation_id: null,
    statut,
    paiement_statut,
    paiement_mode: "en_ligne",
    mode: "a_emporter",
    devise: "XOF",
    total: 6000,
    sous_total: 6000,
    frais_livraison: 0,
    articles: [article],
    suivi_client: {},
    created_at: MAINTENANT.toISOString(),
  });
}

const etatPaye = { statut: "payee" as const, moyen: "Wave", reference: "R-998", lienTableau: "https://app.paydunya.com/x" };

describe("restaurant R1-c : clés et signatures", () => {
  it("forme des clés : clé restreinte Stripe exigée, mode test détecté, aperçu masqué", () => {
    expect(validerClesForme("stripe", { cle: "sk_live_abcdefghijklmnop" })).toMatch(/clé restreinte/);
    expect(validerClesForme("stripe", { cle: "pk_test_abcdefghijklmnop" })).toMatch(/publiable/);
    expect(validerClesForme("stripe", { cle: "rk_test_abcdefghijklmnop" })).toEqual({ cle: "rk_test_abcdefghijklmnop" });
    expect(validerClesForme("flutterwave", { cle: "FLWSECK_TEST-abcdefghijkl", hash: "court" })).toMatch(/20 caractères/);
    expect(validerClesForme("paydunya", { master: "m", prive: "live_private_x", jeton: "test_y" })).toMatch(/tous les deux/);
    expect(modeTestDepuisCles("stripe", { cle: "rk_test_x" })).toBe(true);
    expect(modeTestDepuisCles("flutterwave", { cle: "FLWSECK-x" })).toBe(false);
    const apercu = apercuCle("rk_live_abcdefghijklmnop1234");
    expect(apercu).toContain("1234");
    expect(apercu).not.toContain("abcdefghijklmnop");
  });

  it("signature Stripe (HMAC, tolérance de 5 min) et hash PayDunya", () => {
    const secret = "whsec_test";
    const corps = JSON.stringify({ type: "checkout.session.completed", data: { object: { object: "checkout.session", id: "cs_1" } } });
    const t = Math.floor(MAINTENANT.getTime() / 1000);
    const sig = createHmac("sha256", secret).update(`${t}.${corps}`).digest("hex");
    expect(verifierSignatureStripe(corps, `t=${t},v1=${sig}`, secret, MAINTENANT)).toBe(true);
    expect(verifierSignatureStripe(corps + " ", `t=${t},v1=${sig}`, secret, MAINTENANT)).toBe(false);
    expect(verifierSignatureStripe(corps, `t=${t},v1=${sig}`, secret, new Date(MAINTENANT.getTime() + 10 * 60_000))).toBe(false);

    const compte = { cles: { webhook_secret: secret } } as never;
    expect(referencesNotification("stripe", compte, corps, new Headers({ "stripe-signature": `t=${t},v1=${sig}` }), MAINTENANT)).toEqual(["cs_1"]);
    expect(referencesNotification("stripe", compte, corps, new Headers({ "stripe-signature": "t=1,v1=00" }), MAINTENANT)).toBeNull();

    const master = "master-key";
    const hash = createHash("sha512").update(master).digest("hex");
    expect(verifierHashPaydunya(hash, master)).toBe(true);
    expect(verifierHashPaydunya("abc", master)).toBe(false);
    const ipn = `data%5Bhash%5D=${hash}&data%5Binvoice%5D%5Btoken%5D=tok_123`;
    expect(referencesNotification("paydunya", { cles: { master } } as never, ipn, new Headers({ "content-type": "application/x-www-form-urlencoded" }))).toEqual(["tok_123"]);
    expect(referencesNotification("flutterwave", { cles: { hash: "un-hash-secret-assez-long" } } as never, "{}", new Headers({ "verif-hash": "faux" }))).toBeNull();
  });

  it("connexion : clés vérifiées puis chiffrées (jamais en clair), webhook Stripe créé, déconnexion qui efface tout", async () => {
    const b = base();
    b.table("restaurant_etablissements")[0].devise = "EUR";
    const appels: string[] = [];
    const fetchFactice = (async (url: string, init?: RequestInit) => {
      appels.push(`${init?.method ?? "GET"} ${String(url).replace("https://api.stripe.com/v1", "")}`);
      if (String(url).includes("/webhook_endpoints") && init?.method === "POST") return new Response(JSON.stringify({ id: "we_1", secret: "whsec_x" }), { status: 200 });
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as typeof fetch;
    const c = await connecterComptePaiement(b.client(), G, { etablissement_id: E, fournisseur: "stripe", cles: { cle: "rk_test_abcdefghijklmnop" } }, { fetch: fetchFactice });
    expect(c).toMatchObject({ fournisseur: "stripe", mode_test: true, notification: "webhook" });
    const ligne = b.table("restaurant_comptes_paiement")[0];
    expect(JSON.stringify(ligne)).not.toContain("rk_test_abcdefghijklmnop");
    expect(JSON.stringify(c)).not.toContain("rk_test_abcdefghijklmnop");
    expect((await compteAvecCles(b.client(), { etablissementId: E }))?.cles).toMatchObject({ cle: "rk_test_abcdefghijklmnop", webhook_secret: "whsec_x" });
    expect(b.table("restaurant_etablissements")[0].paiement_connecte).toBe("stripe");

    await deconnecterComptePaiement(b.client(), G, { etablissement_id: E }, { fetch: fetchFactice });
    expect(b.table("restaurant_comptes_paiement")).toHaveLength(0);
    expect(b.table("restaurant_etablissements")[0].paiement_connecte).toBeNull();
    expect(appels).toContain("DELETE /webhook_endpoints/we_1");
  });

  it("clé refusée par le fournisseur : rien n'est enregistré", async () => {
    const b = base();
    const refus = (async () => new Response(JSON.stringify({ message: "Invalid key" }), { status: 401 })) as unknown as typeof fetch;
    await expect(connecterComptePaiement(b.client(), G, { etablissement_id: E, fournisseur: "flutterwave", cles: { cle: "FLWSECK_TEST-abcdefghijkl", hash: "un-hash-secret-assez-long" } }, { fetch: refus })).rejects.toThrow();
    expect(b.table("restaurant_comptes_paiement")).toHaveLength(0);
  });
});

describe("restaurant R1-c : paiement dans la commande", () => {
  it("moyens proposés selon le réglage par mode", () => {
    const p = reglages({ sur_place: "choix", a_emporter: "obligatoire", livraison: "non" }).paiement;
    expect(paiementsPossibles("a_emporter", p, true)).toEqual(["en_ligne"]);
    expect(paiementsPossibles("sur_place", p, true)).toContain("en_ligne");
    expect(paiementsPossibles("sur_place", p, false)).not.toContain("en_ligne");
    expect(texteLienPaiement({ url: "https://x", montant: "6 000 F CFA", minutes: 30, obligatoire: true, test: true })).toMatch(/Mode test/);
  });

  it("paiement obligatoire : commande en attente de paiement, pas annoncée à l'équipe", async () => {
    const b = base();
    const annonces: unknown[] = [];
    const c = await creerCommande(b.client(), entree({ sur_place: "non", a_emporter: "obligatoire", livraison: "non" }), {
      preparerLien: lienFactice,
      notifierEquipe: async (_s, x) => (annonces.push(x), { envoyes: 0, raison: null }),
      maintenant: () => MAINTENANT,
    });
    expect(c.statut).toBe("attente_paiement");
    // Lien envoyé au client : page de paiement AkilAI (migration 075).
    expect(c.lien_paiement).toMatchObject({ obligatoire: true, test: true, url: "https://app.akilai.sn/c/AbCdEf123456", code: "AbCdEf123456" });
    expect(b.table("restaurant_paiements")[0]).toMatchObject({ obligatoire: true, montant: 6000, reference_externe: "tok_123", url: "https://paydunya.com/checkout/invoice/tok_123", code: "AbCdEf123456", interface: "heberge" });
    expect(annonces).toHaveLength(0);
    expect(b.table("notifications")).toHaveLength(0);
  });

  it("au choix du client, paiement en ligne choisi : la commande attend le paiement (jamais en cuisine avant) ; lien impossible → rien d'enregistré", async () => {
    const b = base();
    const annonces: unknown[] = [];
    const c = await creerCommande(b.client(), entree({ sur_place: "non", a_emporter: "choix", livraison: "non" }), { preparerLien: lienFactice, notifierEquipe: async (_s, x) => (annonces.push(x), { envoyes: 0, raison: null }), maintenant: () => MAINTENANT });
    expect(c.statut).toBe("attente_paiement");
    expect(annonces).toHaveLength(0);

    // Lien impossible (migration 076) : commande gardée en attente de
    // paiement, nouvel essai dans 1 minute, rien en cuisine.
    const b2 = base();
    const c2 = await creerCommande(b2.client(), entree({ sur_place: "non", a_emporter: "choix", livraison: "non" }), {
      preparerLien: async () => {
        throw new Error("panne");
      },
      notifierEquipe: async () => ({ envoyes: 0, raison: null }),
      maintenant: () => MAINTENANT,
    });
    expect(c2.lien_en_attente).toBeTruthy();
    expect(c2.lien_paiement).toBeUndefined();
    expect(b2.table("restaurant_commandes")[0]).toMatchObject({ statut: "attente_paiement", lien_essais: 1, lien_relance_le: new Date(MAINTENANT.getTime() + 60_000).toISOString() });
  });

  it("paiement confirmé : en attente → nouvelle et payée, annoncée ; une seconde notification ne change rien", async () => {
    const b = base();
    commande(b, "attente_paiement");
    b.inserer("restaurant_paiements", { ...paiement() });
    const annonces: unknown[] = [];
    const deps = { notifierEquipe: async (_s: unknown, x: unknown) => void annonces.push(x), maintenant: () => MAINTENANT } as never;
    expect(await appliquerPaiementConfirme(b.client(), paiement(), etatPaye, deps)).toBe("envoyee_en_cuisine");
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "nouvelle", paiement_statut: "payee", paiement_moyen: "Wave", paiement_reference: "R-998", paiement_mode_test: true });
    expect(annonces).toHaveLength(1);
    expect(b.table("notifications").some((n) => n.type === "nouvelle_commande")).toBe(true);
    expect(await appliquerPaiementConfirme(b.client(), paiement(), etatPaye, deps)).toBe("deja_traite");
    expect(annonces).toHaveLength(1);
  });

  it("paiement reçu pour une commande refusée : « À rembourser », jamais remboursé automatiquement", async () => {
    const b = base();
    commande(b, "refusee");
    b.inserer("restaurant_paiements", { ...paiement() });
    expect(await appliquerPaiementConfirme(b.client(), paiement(), etatPaye, { maintenant: () => MAINTENANT })).toBe("a_rembourser");
    expect(b.table("restaurant_commandes")[0].paiement_statut).toBe("a_rembourser");
    expect(b.table("notifications").some((n) => n.type === "commande_a_rembourser")).toBe(true);
  });

  it("refus après paiement en ligne : la commande passe « À rembourser »", async () => {
    const b = base();
    commande(b, "nouvelle", "payee");
    await refuserCommande(b.client(), G, { id: CMD, motif: "Rupture" }, { envoyer: async () => ({ sid: "SM1" }) as never });
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "refusee", paiement_statut: "a_rembourser" });
  });

  it("rappel unique à mi-délai puis annulation à l'expiration, client prévenu", async () => {
    const b = base();
    commande(b, "attente_paiement");
    b.inserer("restaurant_paiements", { ...paiement() });
    const mi = new Date(MAINTENANT.getTime() + 16 * 60_000);
    expect((await traiterPaiementsEnAttente(b.client(), { maintenant: () => mi })).rappels).toBe(1);
    expect(b.table("restaurant_paiements")[0].rappel_envoye_le).toBeTruthy();
    expect((await traiterPaiementsEnAttente(b.client(), { maintenant: () => new Date(mi.getTime() + 60_000) })).rappels).toBe(0);

    const apres = new Date(MAINTENANT.getTime() + 31 * 60_000);
    expect((await traiterPaiementsEnAttente(b.client(), { maintenant: () => apres })).expires).toBe(1);
    expect(b.table("restaurant_paiements")[0].statut).toBe("expiree");
    const c = b.table("restaurant_commandes")[0];
    expect(c).toMatchObject({ statut: "annulee", motif_annulation: MOTIF_ANNULATION_PAIEMENT });
    expect(Object.keys(c.suivi_client as object)).toContain("paiement_expire");
  });
});

describe("restaurant R1-c : statistiques", () => {
  const ligne = (p: Partial<LigneStat>): LigneStat => ({
    created_at: "2026-12-21T12:10:00Z",
    recue_le: "2026-12-21T12:10:00Z",
    acceptee_le: "2026-12-21T12:12:00Z",
    statut: "terminee",
    mode: "a_emporter",
    devise: "XOF",
    total: 6000,
    articles: [article],
    paiement_mode: "sur_place",
    paiement_statut: "payee",
    motif_refus: null,
    refus_automatique: false,
    motif_annulation: null,
    vente_additionnelle: null,
    intervention_humaine: false,
    ...p,
  });

  it("chiffre d'affaires, panier moyen, produits, heures, ventes, refus et délai", () => {
    const lignes = [
      ligne({}),
      ligne({ mode: "livraison", total: 9000, paiement_mode: "en_ligne", vente_additionnelle: { type: "boisson", proposee: true, acceptee: true, montant: 1000 }, intervention_humaine: true, acceptee_le: "2026-12-21T12:14:00Z" }),
      ligne({ statut: "refusee", motif_refus: "Rupture", acceptee_le: null, vente_additionnelle: { type: "dessert", proposee: true, acceptee: false, montant: 0 } }),
      ligne({ statut: "annulee", motif_annulation: MOTIF_ANNULATION_PAIEMENT, acceptee_le: null }),
      ligne({ statut: "attente_paiement", acceptee_le: null }),
      ligne({ created_at: "2026-11-01T12:00:00Z", recue_le: "2026-11-01T12:00:00Z" }),
    ];
    const s = calculerStatistiquesRestaurant(lignes, new Date("2026-12-16T00:00:00Z"), new Date("2026-12-23T00:00:00Z"), "Africa/Dakar");
    expect(s.recues).toBe(4);
    expect(s.validees).toBe(2);
    expect(s.chiffreAffaires.XOF).toBe(15000);
    expect(s.panierMoyen.XOF).toBe(7500);
    expect(s.enLigne.nombre).toBe(1);
    expect(s.produits[0]).toMatchObject({ nom: "Yassa", quantite: 4 });
    expect(s.heures[12]).toBe(4);
    expect(s.ventes).toMatchObject({ proposees: 2, acceptees: 1 });
    expect(tauxVentes(s)).toBe(50);
    expect(partSansIntervention(s)).toBe(50);
    expect(s.refusees).toBe(1);
    expect(s.annulees).toBe(1);
    expect(s.motifs.map((m) => m.motif)).toEqual(expect.arrayContaining(["Refusée : Rupture", expect.stringContaining(MOTIF_ANNULATION_PAIEMENT)]));
    expect(s.delaiAcceptationSecondes).toBe(180);
    const { entete, lignes: csv } = lignesCsvRestaurant(s, null);
    expect(entete.length).toBeGreaterThan(1);
    expect(csv.length).toBeGreaterThan(5);
  });
});
