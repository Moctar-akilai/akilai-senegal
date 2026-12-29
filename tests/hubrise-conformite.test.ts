import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";

// Conformité avec l'Integration Guide de HubRise (migration 062) : portée,
// callback, import du catalogue au choix, paiement toujours présent, clients
// créés/mis à jour avant la commande puis anonymisés, alerte « new » après
// 5 minutes, limites d'appels (429), images ≤ 1 Mo.

process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.HUBRISE_CLIENT_ID ??= "client";
process.env.HUBRISE_CLIENT_SECRET ??= "secret";

const { chiffrerCleApi } = await import("@/lib/integrations/chiffrement");
const commun = await import("@/lib/restaurant/hubrise/hubrise-commun");
const { delaiRetryAfter, enregistrerCallback, ErreurHubrise, lireInventaire } = await import("@/lib/restaurant/hubrise/api");
const { clientPourCommande, anonymiserClientsHubrise } = await import("@/lib/restaurant/hubrise/clients");
const { synchroniserCatalogue } = await import("@/lib/restaurant/hubrise/synchro");
const { connexionAvecJeton } = await import("@/lib/restaurant/hubrise/connexion");
const { alerterCommandesCaisseNonRecues } = await import("@/lib/restaurant/commandes");
const { traiterEvenementHubrise } = await import("@/lib/restaurant/hubrise/traitement");

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const T = new Date("2026-12-23T12:00:00Z");

function reponse(status: number, corps: unknown, entetes: Record<string, string> = {}) {
  return new Response(corps === null ? "" : JSON.stringify(corps), { status, headers: { "content-type": "application/json", ...entetes } });
}

function base(cx: Record<string, unknown> = {}) {
  const b = new BaseMemoire();
  b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Europe/Paris" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "EUR", menu_source: "hubrise", horaires_mode: "ouverture", horaires_commande: {}, debut_service_soir: "17:00", livraison: {} });
  b.inserer("restaurant_hubrise", {
    id: "cx1",
    gestionnaire_id: G,
    etablissement_id: E,
    jeton_chiffre: chiffrerCleApi("jeton-hubrise"),
    account_id: "acc",
    location_id: "loc-1",
    catalog_id: "cat-1",
    customer_list_id: "cl-1",
    statut: "connecte",
    callback_actif: true,
    envoyer_commandes: true,
    import_auto: true,
    limite_jusqu_au: null,
    clients_erreur: null,
    derniere_synchro_le: null,
    synchro_statut: null,
    synchro_resume: {},
    created_at: T.toISOString(),
    ...cx,
  });
  return b;
}

describe("Portée et callback (guide : Online Ordering Solutions)", () => {
  it("portée recommandée + inventory.read (justifié : disponibilité des produits)", () => {
    expect(commun.SCOPE_HUBRISE).toBe("location[orders.write,customer_list.write,catalog.read,inventory.read]");
    expect(commun.JUSTIFICATION_INVENTAIRE).toMatch(/rupture/);
  });

  it("callback actif : order.update, et catalog.update seulement en import automatique", async () => {
    expect(commun.evenementsCallbackHubrise(true)).toEqual({ order: ["update"], inventory: ["update", "patch"], location: ["update"], catalog: ["update"] });
    expect(commun.evenementsCallbackHubrise(false)).toEqual({ order: ["update"], inventory: ["update", "patch"], location: ["update"] });
    const f = vi.fn(async () => reponse(200, {}));
    await enregistrerCallback("jeton", false, { fetch: f as never });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.hubrise.com/v1/callback");
    expect(JSON.parse(String(init.body))).toMatchObject({ url: "https://app.akilai.sn/api/hubrise/callback", events: { order: ["update"], inventory: ["update", "patch"] } });
  });

  it("inventaire refusé (ancienne connexion sans inventory.read) : aucune rupture importée, pas d'erreur", async () => {
    const f = vi.fn(async () => reponse(403, { error_type: "forbidden" }));
    expect(await lireInventaire("jeton", { fetch: f as never })).toEqual([]);
  });
});

describe("Commande : paiement, client, options, charges", () => {
  const commande = {
    id: "c1",
    numero: 12,
    mode: "sur_place",
    table_nom: null,
    creneau: null,
    adresse: null,
    articles: [{ id: "l1", type: "produit", ref_id: "p1", nom: "Burger", quantite: 1, prix_unitaire: 14, options: [{ groupe: "Sauces", nom: "Ketchup", prix: 0.5 }, { groupe: "Sauces", nom: "Ketchup", prix: 0.5 }], choix: [], remarque: null }],
    remarque: null,
    nom_client: "Awa Diop",
    telephone_client: "+33600000000",
    devise: "EUR",
    frais_livraison: 0,
    frais_service: 1,
    remises: [],
    total: 15,
    paiement_mode: "sur_place",
    paiement_statut: "a_payer",
    paiement_fournisseur: null,
    paiement_moyen: null,
    paiement_reference: null,
    canal: "whatsapp",
  } as never;
  const correspondances = { p1: { produit_nom: "Burger", sku_nom: null, sku_ref: "BRG", options: { Sauces: { Ketchup: "K1" } } } };

  it("au moins un paiement, même « sur place » ; options identiques en objets séparés ; ref de la charge de service", () => {
    const corps = commun.corpsCommandeHubrise({ commande, correspondances, fuseau: "Europe/Paris", maintenant: T, chargeLivraison: null, chargeService: { ref: "SRV", nom: "Frais de service" } });
    expect(corps.payments).toEqual([{ name: "À régler sur place", ref: "AKILAI_SUR_PLACE", amount: "15.00 EUR" }]);
    const item = (corps.items as Record<string, unknown>[])[0];
    expect(item.sku_ref).toBe("BRG");
    expect(item.options).toEqual([
      { option_list_name: "Sauces", name: "Ketchup", ref: "K1", price: "0.50 EUR", quantity: 1 },
      { option_list_name: "Sauces", name: "Ketchup", ref: "K1", price: "0.50 EUR", quantity: 1 },
    ]);
    expect(corps.charges).toEqual([{ name: "Frais de service", ref: "SRV", price: "1.00 EUR" }]);
    expect(corps).toMatchObject({ private_ref: "c1", asap: true });
    expect(corps.expected_time).toBeUndefined();
  });

  it("heure attendue dans le fuseau du point de vente, jamais dans le passé", () => {
    const futur = commun.corpsCommandeHubrise({ commande: { ...(commande as object), creneau: "2026-12-23T12:30:00Z" } as never, correspondances, fuseau: "Europe/Paris", maintenant: T, chargeLivraison: null });
    expect(futur).toMatchObject({ asap: false, expected_time: "2026-12-23T13:30:00+01:00" });
    const passe = commun.corpsCommandeHubrise({ commande: { ...(commande as object), creneau: "2026-12-23T11:30:00Z" } as never, correspondances, fuseau: "Europe/Paris", maintenant: T, chargeLivraison: null });
    expect(passe).toMatchObject({ asap: true });
    expect(passe.expected_time).toBeUndefined();
  });

  it("client de la liste : customer_id seul ; sinon client invité", () => {
    const avec = commun.corpsCommandeHubrise({ commande, correspondances, fuseau: "Europe/Paris", maintenant: T, chargeLivraison: null, customerId: "cu-9" });
    expect(avec.customer_id).toBe("cu-9");
    expect(avec.customer).toBeUndefined();
    const invite = commun.corpsCommandeHubrise({ commande, correspondances, fuseau: "Europe/Paris", maintenant: T, chargeLivraison: null });
    expect(invite.customer).toEqual({ first_name: "Awa", last_name: "Diop", phone: "+33600000000" });
  });

  it("plats sans code de référence signalés à l'import", () => {
    const plan = commun.planDepuisCatalogue(
      { currency: "EUR", data: { categories: [{ ref: "C", name: "Plats" }], products: [{ category_ref: "C", name: "Burger", skus: [{ name: null, price: "10.00 EUR" }] }], option_lists: [], charges: [{ type: "service", name: "Frais de service", ref: "SRV", price: "1.00 EUR" }] } },
      "EUR"
    );
    expect(plan.charge_service).toEqual({ ref: "SRV", nom: "Frais de service" });
    expect(plan.avertissements.join(" ")).toMatch(/sans code de référence/);
  });
});

describe("Clients HubRise", () => {
  it("créé à la première commande, puis mis à jour juste avant les suivantes", async () => {
    const b = base();
    const cx = (await connexionAvecJeton(b.client(), { etablissementId: E }))!;
    const f = vi.fn(async (url: string, init: RequestInit) => (init.method === "POST" ? reponse(200, { id: "cu-1" }) : reponse(200, { id: "cu-1" })));
    expect(await clientPourCommande(b.client(), cx, CONTACT, { first_name: "Awa", phone: "+336" }, { fetch: f as never })).toBe("cu-1");
    let [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.hubrise.com/v1/customer_lists/cl-1/customers");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ first_name: "Awa", private_ref: CONTACT, email_marketing: false, sms_marketing: false });
    expect(b.table("restaurant_hubrise_clients")[0]).toMatchObject({ contact_id: CONTACT, customer_id: "cu-1" });

    expect(await clientPourCommande(b.client(), cx, CONTACT, { first_name: "Awa", address_1: "3 rue" }, { fetch: f as never })).toBe("cu-1");
    [url, init] = f.mock.calls[1] as unknown as [string, RequestInit];
    expect(init.method).toBe("PATCH");
    expect(url).toBe("https://api.hubrise.com/v1/customer_lists/cl-1/customers/cu-1");
  });

  it("portée absente (403) : commande invité et message sur l'écran Connexions ; sans liste ni contact : invité", async () => {
    const b = base();
    const cx = (await connexionAvecJeton(b.client(), { etablissementId: E }))!;
    const f = vi.fn(async () => reponse(403, { error_type: "forbidden" }));
    expect(await clientPourCommande(b.client(), cx, CONTACT, { first_name: "Awa" }, { fetch: f as never })).toBeNull();
    expect(b.table("restaurant_hubrise")[0].clients_erreur).toMatch(/reconnectez HubRise/);
    expect(await clientPourCommande(b.client(), { ...cx, customer_list_id: null }, CONTACT, {}, { fetch: f as never })).toBeNull();
    expect(await clientPourCommande(b.client(), cx, null, {}, { fetch: f as never })).toBeNull();
  });

  it("« oublie mes informations » : POST …/anonymise puis lien effacé", async () => {
    const b = base();
    b.inserer("restaurant_hubrise_clients", { id: "l1", gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT, customer_list_id: "cl-1", customer_id: "cu-1", anonymise_le: null });
    const f = vi.fn(async () => reponse(200, { id: "cu-1", anonymised: true }));
    expect(await anonymiserClientsHubrise(b.client(), G, CONTACT, { fetch: f as never })).toBe(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(url).toBe("https://api.hubrise.com/v1/customer_lists/cl-1/customers/cu-1/anonymise");
    expect(b.table("restaurant_hubrise_clients")).toHaveLength(0);
  });
});

describe("Limites d'appels et import du catalogue", () => {
  it("Retry-After lu (secondes ou date), une minute par défaut", () => {
    expect(delaiRetryAfter("30")).toBe(30_000);
    expect(delaiRetryAfter(null)).toBe(60_000);
    expect(delaiRetryAfter(new Date(Date.now() + 120_000).toUTCString())).toBeGreaterThan(100_000);
  });

  it("429 : pause enregistrée, aucun appel pendant la pause, relecture au plus une fois par minute", async () => {
    const b = base();
    let cx = (await connexionAvecJeton(b.client(), { etablissementId: E }))!;
    const f = vi.fn(async () => reponse(429, { error_type: "too_many_requests" }, { "retry-after": "45" }));
    const r = await synchroniserCatalogue(b.client(), cx, {}, { fetch: f as never });
    expect(r.ok).toBe(false);
    const ligne = b.table("restaurant_hubrise")[0];
    expect(Date.parse(String(ligne.limite_jusqu_au))).toBeGreaterThan(Date.now() + 30_000);
    const appels = f.mock.calls.length;
    cx = (await connexionAvecJeton(b.client(), { etablissementId: E }))!;
    await synchroniserCatalogue(b.client(), cx, {}, { fetch: f as never });
    expect(f.mock.calls.length).toBe(appels);

    const b2 = base({ derniere_synchro_le: new Date(Date.now() - 20_000).toISOString() });
    const cx2 = (await connexionAvecJeton(b2.client(), { etablissementId: E }))!;
    const f2 = vi.fn(async () => reponse(200, {}));
    const r2 = await synchroniserCatalogue(b2.client(), cx2, { forcer: true }, { fetch: f2 as never });
    expect(r2.ok ? "" : r2.erreur).toMatch(/dans une minute/);
    expect(f2).not.toHaveBeenCalled();
  });

  it("import manuel : callback catalog.update ignoré", async () => {
    const b = base({ import_auto: false });
    const r = await traiterEvenementHubrise(b.client(), { id: "ev", charge_utile: { resource_type: "catalog", event_type: "update", location_id: "loc-1", catalog_id: "cat-1" } });
    expect(r).toBe("caisse_ignore");
  });

  it("ErreurHubrise porte le délai du 429", () => {
    expect(new ErreurHubrise("x", 429, 5000).reessayerApresMs).toBe(5000);
  });
});

describe("Alerte : commande toujours « new » chez HubRise après 5 minutes", () => {
  function avecCommande(envoyeeIlYa: number) {
    const b = base();
    b.inserer("restaurant_commandes", { id: "c1", gestionnaire_id: G, etablissement_id: E, numero: 3, statut: "nouvelle", hubrise_statut: "envoyee", hubrise_statut_caisse: "new", hubrise_alerte_le: null, hubrise_envoyee_le: new Date(T.getTime() - envoyeeIlYa * 60_000).toISOString(), created_at: T.toISOString() });
    return b;
  }

  it("après 5 minutes, pendant l'ouverture : une seule alerte", async () => {
    const b = avecCommande(6);
    expect(await alerterCommandesCaisseNonRecues(b.client(), T)).toBe(1);
    expect(await alerterCommandesCaisseNonRecues(b.client(), T)).toBe(0);
    const n = b.table("notifications").filter((x) => x.type === "commande_caisse_attente");
    expect(n).toHaveLength(1);
    expect(n[0].titre).toBe("Commande #003 pas encore reçue par la caisse");
  });

  it("avant 5 minutes ou déjà reçue par la caisse : rien", async () => {
    expect(await alerterCommandesCaisseNonRecues(avecCommande(3).client(), T)).toBe(0);
    const b = avecCommande(10);
    b.table("restaurant_commandes")[0].hubrise_statut_caisse = "received";
    expect(await alerterCommandesCaisseNonRecues(b.client(), T)).toBe(0);
  });
});

describe("Images", () => {
  it("plafond de 1 Mo", () => {
    expect(commun.TAILLE_MAX_IMAGE_HUBRISE).toBe(1024 * 1024);
  });
});

describe("Envoi après confirmation du paiement en ligne", () => {
  it("paiement en ligne non confirmé : rien n'est envoyé ; payé ou paiement sur place : envoyé", async () => {
    const { envoiCaissePermis } = await import("@/lib/restaurant/hubrise/commandes-caisse");
    expect(envoiCaissePermis({ paiement_mode: "en_ligne", paiement_statut: "a_payer", statut: "nouvelle" })).toBe(false);
    expect(envoiCaissePermis({ paiement_mode: "en_ligne", paiement_statut: "payee", statut: "nouvelle" })).toBe(true);
    expect(envoiCaissePermis({ paiement_mode: "sur_place", paiement_statut: "a_payer", statut: "nouvelle" })).toBe(true);
    expect(envoiCaissePermis({ paiement_mode: "en_ligne", paiement_statut: "a_payer", statut: "attente_paiement" })).toBe(false);
  });
});

describe("Ruptures de la caisse (inventory.read)", () => {
  const inventaire = [
    { sku_ref: "BURG", stock: "0" },
    { option_ref: "BACON", stock: "0" },
    { sku_ref: "FRITES", stock: "0", expires_at: "2026-12-23T11:00:00Z" },
  ];

  it("plats : rupture de la caisse appliquée, levée quand le stock revient, rupture manuelle jamais levée", () => {
    const r = commun.changementsRuptures(
      [
        { id: "p1", ref: "BURG", statut: "en_vente", rupture_par_caisse: false },
        { id: "p2", ref: "FRITES", statut: "rupture", rupture_par_caisse: true },
        { id: "p3", ref: "SALADE", statut: "rupture", rupture_par_caisse: false },
        { id: "p4", ref: null, statut: "en_vente", rupture_par_caisse: false },
      ],
      inventaire,
      T
    );
    expect(r).toEqual([
      { id: "p1", statut: "rupture", rupture_par_caisse: true },
      { id: "p2", statut: "en_vente", rupture_par_caisse: false },
    ]);
  });

  it("options : rupture par référence, rupture manuelle gardée", () => {
    const r = commun.optionsAvecRuptures(
      [
        { id: "o1", ref: "BACON", rupture: false },
        { id: "o2", ref: "OEUF", rupture: true, rupture_caisse: true },
        { id: "o3", ref: "CHEDDAR", rupture: true, rupture_manuelle: true },
      ],
      inventaire,
      T
    );
    expect(r.change).toBe(true);
    expect(r.options.map((o) => o.rupture)).toEqual([true, false, true]);
  });

  it("callback inventory en import manuel : seules les disponibilités changent (ref caisse d'un menu AkilAI comprise)", async () => {
    const b = base({ import_auto: false });
    b.inserer("restaurant_produits", { id: "p1", gestionnaire_id: G, etablissement_id: E, nom: "Burger", statut: "en_vente", rupture_par_caisse: false, hubrise_sku_ref: null, ref_caisse: "BURG", groupes_options: [] });
    const f = vi.fn(async () => reponse(200, [{ sku_ref: "BURG", stock: "0" }]));
    const r = await traiterEvenementHubrise(b.client(), { id: "ev", charge_utile: { resource_type: "inventory", event_type: "update", location_id: "loc-1" } }, { caisse: { fetch: f as never } } as never);
    expect(r).toBe("caisse_catalogue");
    expect(String((f.mock.calls[0] as unknown as [string])[0])).toContain("/location/inventory");
    expect(b.table("restaurant_produits")[0]).toMatchObject({ statut: "rupture", rupture_par_caisse: true });
  });
});

describe("Référence caisse d'un menu géré dans AkilAI", () => {
  it("plats, options et formules sans référence listés ; plats masqués ignorés", () => {
    const l = commun.elementsSansReference(
      [
        { nom: "Burger", statut: "en_vente", ref_caisse: null, groupes_options: ["g1"] },
        { nom: "Wrap", statut: "en_vente", ref_caisse: "WRAP", groupes_options: [] },
        { nom: "Ancien", statut: "masque", ref_caisse: null, groupes_options: [] },
      ],
      [{ id: "g1", nom: "Cuisson", options: [{ nom: "Saignant", ref: "S" }, { nom: "À point" }] }],
      [{ nom: "Menu midi", statut: "en_vente", ref_caisse: null }]
    );
    expect(l).toEqual([
      { type: "plat", nom: "Burger" },
      { type: "option", nom: "À point", detail: "Cuisson" },
      { type: "formule", nom: "Menu midi" },
    ]);
  });

  it("formule : sa référence en sku_ref et celles des plats choisis en options", () => {
    const items = commun.itemsHubrise(
      [{ id: "l1", type: "formule", ref_id: "f1", nom: "Menu midi", quantite: 1, prix_unitaire: 15, options: [], choix: [{ etape: "Plat", produit_id: "p1", nom: "Burger", supplement: 0 }], remarque: null } as never],
      { f1: { produit_nom: "Menu midi", sku_nom: null, sku_ref: "MENU-MIDI", options: { Plat: { Burger: "BURG" } } } },
      "EUR"
    );
    expect(items[0]).toMatchObject({ sku_ref: "MENU-MIDI", options: [{ option_list_name: "Plat", name: "Burger", ref: "BURG", quantity: 1 }] });
  });

  it("validation : référence facultative, 100 caractères au plus", async () => {
    const { lireRefCaisse } = await import("@/lib/restaurant/menu-commun");
    expect(lireRefCaisse("  BURG ")).toBe("BURG");
    expect(lireRefCaisse("")).toBeNull();
    expect(lireRefCaisse("x".repeat(101))).toBe("invalide");
  });
});

describe("Commande refusée par la caisse", () => {
  it("texte au client selon le ton", async () => {
    const { texteConfirmationManuelle } = await import("@/lib/restaurant/commandes");
    expect(texteConfirmationManuelle("#006", true)).toBe("Ta commande #006 est bien reçue. Le restaurant la confirme manuellement : je te préviens dès qu'elle est acceptée.");
    expect(texteConfirmationManuelle("#006", false)).toMatch(/^Votre commande #006 .* je vous préviens/);
  });

  it("hors fenêtre de 24 h : rien n'est envoyé, résultat gardé, une seule fois", async () => {
    const { prevenirClientConfirmationManuelle } = await import("@/lib/restaurant/commandes");
    const b = base();
    b.inserer("conversations", { id: "conv1", gestionnaire_id: G, canal: "whatsapp", channel_account_id: "ca1", contact_id: CONTACT, dernier_entrant_le: "2026-12-20T10:00:00Z" });
    b.inserer("restaurant_commandes", { id: "c1", gestionnaire_id: G, etablissement_id: E, numero: 6, conversation_id: "conv1", suivi_client: {} });
    const c = { id: "c1", numero: 6, etablissement_id: E, conversation_id: "conv1", suivi_client: {} };
    expect(await prevenirClientConfirmationManuelle(b.client(), c as never, { maintenant: () => T } as never)).toBe("aucun");
    expect((b.table("restaurant_commandes")[0].suivi_client as Record<string, { erreur: string }>).caisse_manuelle.erreur).toMatch(/24 h/);
    expect(await prevenirClientConfirmationManuelle(b.client(), c as never)).toBe("deja");
  });
});

describe("Suppression d'un contact du CRM", () => {
  it("fiches HubRise anonymisées avant la suppression ; HubRise injoignable → rien n'est supprimé", async () => {
    const { traiterActionContacts } = await import("@/lib/dashboard/actions-contacts");
    const b = base();
    b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa" });
    b.inserer("restaurant_hubrise_clients", { id: "m1", gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT, customer_list_id: "cl-1", customer_id: "cu-1", anonymise_le: null });
    const echec = vi.spyOn(globalThis, "fetch").mockResolvedValue(reponse(500, {}));
    const acteur = { id: G, role: "proprietaire" as const };
    expect((await traiterActionContacts("contact.supprimer", { id: CONTACT }, G, b.client()))?.status).toBe(403);
    const r1 = await traiterActionContacts("contact.supprimer", { id: CONTACT }, G, b.client(), acteur);
    expect(r1?.status).toBe(502);
    expect(b.table("contacts")).toHaveLength(1);
    echec.mockResolvedValue(reponse(200, {}));
    const r2 = await traiterActionContacts("contact.supprimer", { id: CONTACT }, G, b.client(), acteur);
    expect(r2?.status).toBe(200);
    expect(String(echec.mock.calls.at(-1)?.[0])).toBe("https://api.hubrise.com/v1/customer_lists/cl-1/customers/cu-1/anonymise");
    expect(b.table("contacts")).toHaveLength(0);
    expect(b.table("journal_activite")).toEqual([expect.objectContaining({ gestionnaire_id: G, utilisateur_id: G, role: "proprietaire", action: "contact.supprimer", cible_type: "contact", cible_id: CONTACT })]);
    expect(Object.keys(b.table("journal_activite")[0])).not.toContain("nom");
    echec.mockRestore();
  });

  it("rôles : propriétaire ou administrateur seulement", async () => {
    const { roleSensible } = await import("@/lib/auth/roles");
    expect(roleSensible(G, G, false)).toBe("proprietaire");
    expect(roleSensible("autre", G, true)).toBe("administrateur");
    expect(roleSensible("autre", G, false)).toBeNull();
  });
});
