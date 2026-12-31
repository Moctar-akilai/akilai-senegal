import { constants, createCipheriv, createDecipheriv, publicEncrypt, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { genererClesFlow } from "@/lib/restaurant/flows/chiffrement-flow";
import { ordonnerValeurs } from "@/lib/commerce/catalogue-commun";
import { bienvenue, presentation, questionAxe } from "@/lib/commerce/commande-commun";
import { construireFlowBoutique, donneesEcranBoutique, ecranArticles, ecranRayons, PAR_ECRAN, resoudreChoix, routePermiseBoutique, TOURS_BOUTIQUE, nomEcranBoutique, VERSION_FLOW_BOUTIQUE } from "@/lib/commerce/flow-commun";
import { etatMenuBoutique, publierFlowBoutique, traiterRequeteFlowBoutique } from "@/lib/commerce/flow";
import { lireProduits } from "@/lib/commerce/catalogue";
import { conversation } from "./boutique-conversation";
import { B, BASKET, boutiqueDemo, CONV, G, idVariante, NUMERO, ROBE, SAC, type BaseBoutique } from "./boutique-demo";
import { verifierComposants, verifierFlowJson, verifierModeleStrict } from "./flow-regles-meta";

// Menu WhatsApp (Flow) de la boutique : règles de Meta, parcours complet
// (requêtes chiffrées comme celles de WhatsApp), publication sans toucher au
// menu Restaurant du même numéro.

process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
const { publique, privee } = genererClesFlow();
const RESTAURANT = { gestionnaire_id: G, channel_account_id: NUMERO, statut: "actif", flow_id: "111", flow_version: 8, cle_publique: publique, cle_privee_chiffree: chiffrerCleApi(privee), updated_at: "2026-12-29T21:52:06Z" };

type Element = { id: string; "main-content": { title: string; description?: string; metadata?: string }; start?: object; end?: { title: string }; "on-click-action": { payload: Record<string, string> } };
type Ecran = { screen: string; data: Record<string, unknown> };
const net = (t: unknown) => String(t).replace(/[\u00a0\u202f]/g, " ");
const elements = (e: Ecran) => e.data.elements as Element[];
const titres = (e: Ecran) => elements(e).map((x) => x["main-content"].title);
const appui = (e: Ecran, titre: string) => {
  const x = elements(e).find((l) => l["main-content"].title === titre);
  if (!x) throw new Error(`« ${titre} » absent de : ${titres(e).join(", ")}`);
  return x["on-click-action"].payload;
};
const options = (e: Ecran, champ: string) => (e.data[champ] as { id: string; title: string }[]).map((o) => o.title);

function verifier(e: Ecran) {
  const ecran = construireFlowBoutique().screens.find((x) => x.id === e.screen)!;
  verifierModeleStrict(ecran.data ?? {}, e);
  verifierComposants(ecran, e.data);
}

function appeler(b: BaseBoutique, jeton: string, maintenant: () => Date) {
  return async (de: string, data?: Record<string, unknown>, action = "data_exchange") => {
    const cle = randomBytes(16);
    const iv = randomBytes(12);
    const c = createCipheriv("aes-128-gcm", cle, iv);
    const chiffre = Buffer.concat([c.update(JSON.stringify({ version: "3.0", flow_token: jeton, action, screen: de, data })), c.final(), c.getAuthTag()]);
    const corps = { encrypted_flow_data: chiffre.toString("base64"), encrypted_aes_key: publicEncrypt({ key: publique, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, cle).toString("base64"), initial_vector: iv.toString("base64") };
    const r = await traiterRequeteFlowBoutique(b.client(), NUMERO, corps, { maintenant });
    if (r.statut !== 200) return { screen: String(r.statut), data: {} };
    const brut = Buffer.from(r.corps, "base64");
    const d = createDecipheriv("aes-128-gcm", cle, Buffer.from(iv.map((o) => o ^ 0xff)));
    d.setAuthTag(brut.subarray(-16));
    const e = JSON.parse(Buffer.concat([d.update(brut.subarray(0, -16)), d.final()]).toString("utf8")) as Ecran;
    if (e.screen === "SUCCESS") return e; // catalogue fermé par le serveur
    expect(routePermiseBoutique(de, e.screen), `${de} → ${e.screen}`).toBe(true);
    verifier(e);
    return e;
  };
}

function boutiqueAvecFlow() {
  const b = boutiqueDemo();
  b.inserer("restaurant_flows", { ...RESTAURANT });
  b.inserer("commerce_flows", { gestionnaire_id: G, channel_account_id: NUMERO, statut: "actif", flow_id: "222", flow_version: VERSION_FLOW_BOUTIQUE, accueil: { rayons: ["Mode femme", "Accessoires"] }, publie_le: "2026-12-30T09:00:00Z" });
  return b;
}
async function ouvrir(b: BaseBoutique) {
  const c = conversation(b);
  const m = await c.dire("Bonjour, je veux voir vos produits");
  if (m.interactif?.type !== "flow") throw new Error("menu non proposé");
  return { c, m, flow: m.interactif, etape: appeler(b, m.interactif.jeton, c.maintenant) };
}
const panierDe = (b: BaseBoutique) => (b.table("restaurant_paniers").find((p) => p.statut === "actif")?.articles ?? []) as { nom: string; quantite: number; variante_id: string }[];

describe("présentation des articles", () => {
  it("tailles de S à XXL, sinon l'ordre saisi, jamais l'ordre alphabétique", () => {
    expect(ordonnerValeurs(["M", "S"])).toEqual(["S", "M"]);
    expect(ordonnerValeurs(["XXL", "l", "XS", "3XL", "M"])).toEqual(["XS", "M", "l", "XXL", "3XL"]);
    expect(ordonnerValeurs(["Rouge", "Bleu"])).toEqual(["Rouge", "Bleu"]);
    expect(ordonnerValeurs(["42", "38", "Unique"])).toEqual(["42", "38", "Unique"]);
  });
  it("description courte avec le nom, longue en dessous", () => {
    expect(presentation({ nom: "Manteau", description: "slim" })).toEqual({ titre: "Manteau slim", description: null });
    expect(presentation({ nom: "Manteau slim", description: "Slim" })).toEqual({ titre: "Manteau slim", description: null });
    expect(presentation({ nom: "Robe", description: "Robe longue en wax" })).toEqual({ titre: "Robe", description: "Robe longue en wax" });
    expect(presentation({ nom: "Sac", description: null })).toEqual({ titre: "Sac", description: null });
    expect(questionAxe("Taille")).toBe("Quelle taille veux-tu ?");
    expect(questionAxe("Parfum")).toBe("Quel parfum veux-tu ?");
    expect(questionAxe("Gravure")).toBe("Quel choix veux-tu pour « Gravure » ?");
    expect(bienvenue("AkilAi")).toBe("Bienvenue chez AkilAi !");
  });
  it("cas réel : « Manteau », « slim », tailles saisies M puis S, sans rayon", async () => {
    const b = boutiqueDemo();
    for (const t of ["commerce_produits", "commerce_variantes", "commerce_rayons"]) b.table(t).length = 0;
    b.table("restaurant_etablissements")[0].nom = "AkilAi";
    b.inserer("commerce_produits", { id: ROBE, gestionnaire_id: G, etablissement_id: B, rayon_id: null, nom: "Manteau", description: "slim", axes: [{ nom: "Taille", valeurs: ["M", "S"] }, { nom: "Couleur", valeurs: ["Rouge"] }], prix: 30, prix_barre: null, promotion: null, photos: [], statut: "en_vente", suivi_stock: true, position: 0 });
    ["M", "S"].forEach((t, i) => b.inserer("commerce_variantes", { id: idVariante(ROBE, i), gestionnaire_id: G, etablissement_id: B, produit_id: ROBE, valeurs: [t, "Rouge"], cle: `${t}|rouge`, sku: t, prix: null, stock: 5, reserve: 0, actif: true, position: i }));
    const c = conversation(b);
    const m = await c.dire("je veux voir vos articles");
    expect(m.texte).toBe("Bienvenue chez AkilAi ! Découvre nos articles ci-dessous, ou écris-moi ce que tu cherches 👇");
    expect(m.interactif).toMatchObject({ items: [{ titre: "Manteau slim", description: expect.stringMatching(/S, M/) }] });
    const fiche = await c.toucher("Manteau slim");
    expect(fiche.texte).toBe("*Manteau slim* — 30 F CFA\n\nQuelle taille veux-tu ?");
    expect(fiche.interactif).toMatchObject({ boutons: [{ titre: "S" }, { titre: "M" }] });
    // Le bouton « S » donne bien la taille S.
    expect((await c.toucher("S")).texte).toMatch(/Manteau \(S, Rouge\)/);
    expect(panierDe(b)[0].variante_id).toBe(idVariante(ROBE, 1));
  });
});

describe("plusieurs caractéristiques (31/12 à 15:07, menu du Restaurant)", () => {
  it("« L » n'est jamais lu dans « XL », ni « M » dans une couleur : chaque caractéristique est comparée seule", () => {
    const axes = [{ nom: "Taille", valeurs: ["M", "L", "XL"] }, { nom: "Couleur", valeurs: ["Marron", "Moutarde", "Lilas"] }];
    const variantes = axes[0].valeurs.flatMap((t) => axes[1].valeurs.map((c) => ({ id: `${t}-${c}`, valeurs: [t, c], stock: 3, reserve: 0, prix: null, sku: null, actif: true })));
    const p = { id: "p", nom: "Pull", axes, variantes, suivi_stock: true, statut: "en_vente" } as unknown as Parameters<typeof resoudreChoix>[0];
    for (const v of variantes) expect(resoudreChoix(p, v.valeurs).variante?.id).toBe(v.id);
  });
});

describe("Flow JSON de la boutique : règles de Meta", () => {
  it("écrans, routes sans boucle, composants, taille", () => {
    for (const rayons of [[], ["Mode femme", "Accessoires"], Array.from({ length: 20 }, (_, i) => `Un rayon au nom vraiment très long ${i}`)]) {
      const f = construireFlowBoutique({ rayons });
      verifierFlowJson(f);
      expect(Buffer.byteLength(JSON.stringify(f))).toBeLessThan(90_000);
      for (const e of f.screens) {
        // Les exemples du Flow JSON sont eux-mêmes valides.
        verifierComposants(e, Object.fromEntries(Object.entries(e.data ?? {}).map(([k, d]) => [k, (d as unknown as { __example__: unknown }).__example__])));
        verifierModeleStrict(e.data ?? {}, { screen: e.id, data: donneesEcranBoutique(e.id, {}) });
      }
    }
  });
  it("40 rayons et 40 articles : pages de 20 lignes au plus, panier compris", async () => {
    const rayons = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, nom: `Rayon ${i}`, nombre: 2 }));
    const b = boutiqueDemo();
    const [robe] = await lireProduits(b.client(), G, [ROBE]);
    const panier = [{ id: "l1", quantite: 12, prix_unitaire: 125_000, options: [], nom: "Robe" }] as never;
    for (const page of [1, 2, 3]) {
      const e = ecranRayons(rayons, panier, "XOF", { tour: 1, page });
      verifier({ screen: e.screen, data: donneesEcranBoutique(e.screen, e.data) });
      expect(titres(e as Ecran).includes("Voir la suite")).toBe(page < 3);
    }
    const p = Array.from({ length: PAR_ECRAN }, (_, i) => ({ ...robe, id: `p${i}`, nom: `Robe numéro ${i} au nom beaucoup trop long pour une ligne` }));
    const e = ecranArticles({ id: "r1", nom: "Robes" }, p, 40, panier, "XOF", "2026-12-30", { tour: 1, page: 2 });
    verifier({ screen: e.screen, data: donneesEcranBoutique(e.screen, e.data) });
    expect(elements(e as Ecran)).toHaveLength(20);
  });
});

describe("parcours dans le menu WhatsApp", () => {
  it("rayon → article → taille → couleur → quantité → panier → Valider ma commande → suite dans la conversation", async () => {
    const b = boutiqueAvecFlow();
    const { c, m, flow, etape } = await ouvrir(b);
    expect(m.texte).toBe("Bienvenue chez Awa Mode ! Découvre nos articles ci-dessous, ou écris-moi ce que tu cherches 👇");
    // Liste gardée en repli.
    expect(flow).toMatchObject({ flowId: "222", bouton: "Voir les articles", repli: { type: "liste" } });
    expect((await etape("", undefined, "INIT")).screen).toBe("ACCUEIL");

    const mode = await etape("ACCUEIL", { accueil: "r1" });
    expect(mode).toMatchObject({ screen: "ARTICLES_A", data: { liste_titre: "Mode femme" } });
    expect(elements(mode)[0]).toMatchObject({ "main-content": { title: "Robe Awa", metadata: "S, M · Robe longue en wax" }, end: { title: "15 000 F" } });

    const robe = await etape("ARTICLES_A", appui(mode, "Robe Awa"));
    expect(robe.data).toMatchObject({ nom: "Robe Awa", description: "Robe longue en wax", complet: false, note: "Quelle taille veux-tu ?", b1_visible: true, b2_visible: false });
    expect(options(robe, "b1_options")).toEqual(["S", "M"]); // L épuisée
    const base = { article: ROBE, rayon: robe.data.rayon, quantite: "1" };
    // S n'existe qu'en Rouge : choisi d'office.
    const s = await etape("ARTICLE_A", { ...base, b1: "S", maj: "1" });
    expect(s.data).toMatchObject({ complet: true, b2_init: "Rouge" });
    expect(options(s, "b2_options")).toEqual(["Rouge"]);
    const taille = await etape("ARTICLE_A", { ...base, b1: "M", maj: "1" });
    expect(taille.data).toMatchObject({ complet: false, note: "Quelle couleur veux-tu ?", b1_init: "M" });
    expect(options(taille, "b2_options")).toEqual(["Rouge", "Bleu"]);
    const rouge = await etape("ARTICLE_A", { ...base, quantite: "2", b1: "M", b2: "Rouge", maj: "1" });
    expect(net(rouge.data.bouton)).toBe("Ajouter au panier · 30 000 F CFA");
    expect(options(rouge, "quantites")).toEqual(["1", "2"]); // 2 pièces restantes
    // Bleu : une seule pièce, la quantité est ramenée à 1.
    expect((await etape("ARTICLE_A", { ...base, quantite: "2", b1: "M", b2: "Bleu", maj: "1" })).data.q_init).toBe("1");

    const rayons = await etape("ARTICLE_A", { ...base, quantite: "2", b1: "M", b2: "Rouge", ajout: "1" });
    expect(rayons).toMatchObject({ screen: "RAYONS_B", data: { liste_titre: "✓ Robe Awa (M / Rouge) ajouté" } });
    expect(titres(rayons)).toEqual(["Voir mon panier", "Mode femme", "Accessoires"]);
    // 14 pointures : liste déroulante.
    const acc = await etape("RAYONS_B", appui(rayons, "Accessoires"));
    const basket = await etape("ARTICLES_B", appui(acc, "Basket Dakar"));
    expect(basket.data).toMatchObject({ b1_visible: false, l1_visible: true });
    expect(options(basket, "l1_options")).toHaveLength(14);
    const r3 = await etape("ARTICLE_B", { article: BASKET, rayon: basket.data.rayon, quantite: "1", l1: "42", ajout: "1" });

    const panier = await etape("RAYONS_C", appui(r3, "Voir mon panier"));
    expect(options(panier, "articles")).toEqual(["2 × Robe Awa", "1 × Basket Dakar"]);
    expect(net(panier.data.bouton)).toBe("Valider ma commande · 50 000 F CFA".length <= 35 ? "Valider ma commande · 50 000 F CFA" : "Valider · 50 000 F CFA");
    // Modifier la robe : fiche pré-remplie, puis 1 au lieu de 2.
    const ligne = (panier.data.articles as { id: string }[])[0].id;
    const modif = await etape("PANIER_C", { modifier: ligne });
    expect(modif).toMatchObject({ screen: "ARTICLE_D", data: { b1_init: "M", b2_init: "Rouge", q_init: "2", ligne } });
    const apres = await etape("ARTICLE_D", { ...base, ligne, quantite: "1", b1: "M", b2: "Rouge", ajout: "1" });
    expect(apres).toMatchObject({ screen: "PANIER_D", data: { message: "✓ Robe Awa (M / Rouge) modifié" } });
    expect(b.stock(idVariante(ROBE, 1))).toBe("2/0"); // rien n'est bloqué avant la confirmation

    const fin = await etape("PANIER_D", { valider: "1" });
    expect(fin.screen).toBe("FIN");
    expect(net(fin.data.lignes)).toBe("1 × Robe Awa (M, Rouge) : 15 000 F CFA\n1 × Basket Dakar (42) : 20 000 F CFA");

    // Retour dans la conversation, sans appel à l'IA.
    const suite = await c.dire("(commande enregistrée depuis le menu WhatsApp)", { metadonnees: { flow_fin: true, flow_reponse: { jeton: flow.jeton, retirer: [] } } });
    expect(suite.texte).toBe("1 Robe Awa et 1 Basket Dakar, c'est noté ! Tu veux te faire livrer ou passer récupérer ?");
    // Menu refermé : son jeton ne sert plus.
    expect((await etape("PANIER_D", { valider: "1" })).screen).toBe("427");
    // « Valider ma commande » dans le catalogue vaut confirmation.
    expect((await c.toucher("Retrait en boutique")).texte).toMatch(/#001 est bien enregistrée/);
    expect(b.stock(idVariante(ROBE, 1))).toBe("2/1");
  });

  it("le client peut écrire à la place du menu", async () => {
    const b = boutiqueAvecFlow();
    const { c } = await ouvrir(b);
    const r = await c.dire("je veux un sac cabas", { ia: [{ outils: [{ nom: "chercher_produits", args: { recherche: "sac cabas" } }] }, { outils: [{ nom: "ajouter_au_panier", args: { ref: "P1", valeurs: [] } }] }] });
    expect(r.texte).toMatch(/^Sac cabas : c'est ajouté/);
    expect(panierDe(b)[0]).toMatchObject({ nom: "Sac cabas", quantite: 1 });
  });

  it("article épuisé pendant la visite, panier retiré et quantité 0", async () => {
    const b = boutiqueAvecFlow();
    const { etape } = await ouvrir(b);
    await etape("ARTICLE_A", { article: SAC, rayon: "aucun", quantite: "3", ajout: "1" });
    expect((await etape("ARTICLE_B", { article: SAC, rayon: "aucun", quantite: "1", ajout: "1" })).data).toMatchObject({ complet: false, note: "Tu as déjà dans ton panier tout ce qu'il me reste." });
    const v = b.variante(idVariante(SAC, 0));
    v.stock = 1;
    const p = await etape("RAYONS_B", { vers_panier: "1" });
    expect(p.data.message).toBe("Il ne me reste que 1 × Sac cabas, j'ai ajusté ton panier.");
    const l = (p.data.articles as { id: string }[])[0].id;
    const retire = await etape("ARTICLE_C", { article: SAC, ligne: l, quantite: "0", ajout: "1" });
    expect(retire.data).toMatchObject({ message: "✓ Sac cabas retiré", complet: false, lignes: "Ton panier est vide." });
    v.stock = 0;
    expect((await etape("ARTICLES_C", { article: SAC, rayon: "aucun" })).data.message).toBe("Cet article n'est plus disponible");
    expect(panierDe(b)).toHaveLength(0);
  });

  it("dernier tour : « + Continuer mes achats » renvoie le catalogue, panier gardé ; un seul rayon : articles directement", async () => {
    const b = boutiqueAvecFlow();
    const { c, flow, etape } = await ouvrir(b);
    const z = nomEcranBoutique("ARTICLE", TOURS_BOUTIQUE);
    expect(await etape(z, { article: SAC, rayon: "aucun", quantite: "1", ajout: "1" })).toMatchObject({ screen: nomEcranBoutique("PANIER", TOURS_BOUTIQUE), data: { message: "Tu peux valider maintenant ou ajouter d'autres articles 👇", continuer_visible: true, articles_visible: false, lignes_visible: true, complet: true } });
    let jeton = flow.jeton;
    for (let tour = 0; tour < 2; tour++) {
      const params = { flow_token: flow.jeton, continuer: "1" };
      if (!tour) expect(await etape(nomEcranBoutique("PANIER", TOURS_BOUTIQUE), { continuer: "1" })).toEqual({ screen: "SUCCESS", data: { extension_message_response: { params } } });
      const r = await c.dire("(panier gardé, suite des achats)", { metadonnees: { flow_fin: true, flow_reponse: { jeton, retirer: [], continuer: true } } });
      expect(r.texte).toBe("Ton panier est gardé (1 article). Découvre nos articles ci-dessous, ou écris-moi ce que tu cherches 👇");
      expect(panierDe(b)).toHaveLength(1);
      expect(b.table("restaurant_commandes")).toHaveLength(0);
      const renvoye = r.interactif as { type: string; jeton: string };
      expect(renvoye.type).toBe("flow");
      expect(renvoye.jeton).not.toBe(jeton);
      jeton = renvoye.jeton;
    }
    // Le menu renvoyé fonctionne, l'ancien est refermé.
    expect((await etape("ACCUEIL", { ouvrir: "boutique" })).screen).toBe("427");
    const neuf = appeler(b, jeton, c.maintenant);
    expect(titres(await neuf("ACCUEIL", { ouvrir: "boutique" }))[0]).toBe("Voir mon panier");
    b.table("commerce_produits").forEach((p) => (p.statut = p.id === ROBE ? "en_vente" : "masque"));
    expect((await neuf("ACCUEIL", { ouvrir: "boutique" })).screen).toBe("ARTICLES_A");
    // Rayon du premier écran vidé depuis la publication.
    expect((await neuf("ACCUEIL", { accueil: "r2" })).data.liste_titre).toMatch(/Accessoires/);
  });

  it("aperçu du Gestionnaire WhatsApp : rien n'est enregistré ; jeton inconnu refusé", async () => {
    const b = boutiqueAvecFlow();
    const apercu = appeler(b, "flows-builder-1234", () => new Date("2026-12-30T10:00:00Z"));
    expect((await apercu("ARTICLE_A", { article: SAC, quantite: "1", ajout: "1" })).screen).toBe("RAYONS_B");
    expect(b.table("restaurant_paniers")).toHaveLength(0);
    expect((await appeler(b, "jeton-inconnu-0123456789", () => new Date())("ACCUEIL", {})).screen).toBe("427");
    expect((await apercu("ARTICLE_A", { error: "x", error_message: "y" }).catch(() => ({ screen: "accuse" }))).screen).toBe("accuse");
  });
});

describe("publication", () => {
  function meta(o: { cle?: string; refus?: boolean } = {}) {
    const appels: { url: string; methode: string; corps: string }[] = [];
    const fetchFaux = (async (url: string, init?: RequestInit) => {
      const corps = init?.body instanceof FormData ? [...init.body.keys()].join(",") : String(init?.body ?? "");
      appels.push({ url: String(url), methode: init?.method ?? "GET", corps });
      const u = String(url);
      if (o.refus && u.endsWith("/publish")) return Response.json({ error: { code: 139002, message: "Publishing failed" } }, { status: 400 });
      if (u.includes("whatsapp_business_encryption") && (init?.method ?? "GET") === "GET") return Response.json({ data: [{ business_public_key: o.cle ?? publique }] });
      if (u.endsWith("/flows")) return Response.json({ id: "333", validation_errors: [] });
      return Response.json({ success: true, status: "PUBLISHED", validation_errors: [] });
    }) as unknown as typeof fetch;
    return { appels, deps: { fetch: fetchFaux, jeton: "jeton-de-test" } as never };
  }
  function base(restaurant = true) {
    const b = boutiqueDemo();
    Object.assign(b.table("channel_accounts")[0], { waba_id: "900", phone_number_id: "901" });
    if (restaurant) b.inserer("restaurant_flows", { ...RESTAURANT });
    return b;
  }

  it("Flow séparé ; clé et menu du Restaurant intacts", async () => {
    const b = base();
    const avant = JSON.stringify(b.table("restaurant_flows"));
    const m = meta();
    await publierFlowBoutique(b.client(), G, NUMERO, m.deps);
    expect(JSON.stringify(b.table("restaurant_flows"))).toBe(avant);
    // Clé lue chez Meta, jamais renvoyée ; le Flow 111 du Restaurant n'est pas appelé.
    expect(m.appels.filter((a) => a.methode === "POST" && a.url.includes("encryption"))).toHaveLength(0);
    expect(m.appels.some((a) => /\/111(\/|\?|$)/.test(a.url))).toBe(false);
    expect(m.appels.find((a) => a.url.endsWith("/flows"))!.corps).toContain(`/api/commerce/flow/${NUMERO}`);
    expect(b.table("commerce_flows")[0]).toMatchObject({ statut: "actif", flow_id: "333", flow_version: VERSION_FLOW_BOUTIQUE, accueil: { rayons: ["Mode femme", "Accessoires"] } });
    expect(await etatMenuBoutique(b.client(), G, NUMERO)).toMatchObject({ enLigne: true, aRepublier: false });
    b.table("commerce_rayons")[0].nom = "Femme";
    expect((await etatMenuBoutique(b.client(), G, NUMERO)).aRepublier).toBe(true);
  });
  it("numéro sans clé : une clé est créée pour la boutique", async () => {
    const b = base(false);
    const m = meta();
    await publierFlowBoutique(b.client(), G, NUMERO, m.deps);
    expect(m.appels.filter((a) => a.methode === "POST" && a.url.includes("encryption"))).toHaveLength(1);
    expect(b.table("commerce_flows")[0].cle_privee_chiffree).toBeTruthy();
    expect(b.table("restaurant_flows")).toHaveLength(0);
  });
  it("refus de Meta : le menu déjà publié reste envoyé, le brouillon est gardé", async () => {
    const b = base();
    b.inserer("commerce_flows", { gestionnaire_id: G, channel_account_id: NUMERO, statut: "actif", flow_id: "222", flow_version: VERSION_FLOW_BOUTIQUE, accueil: { rayons: [] }, publie_le: "x" });
    await expect(publierFlowBoutique(b.client(), G, NUMERO, meta({ refus: true }).deps)).rejects.toThrow();
    expect(b.table("commerce_flows")[0]).toMatchObject({ statut: "erreur", flow_id: "222", flow_brouillon_id: "333" });
    expect((await conversation(b).dire("montre-moi tes articles")).interactif).toMatchObject({ type: "flow", flowId: "222" });
    expect(b.table("restaurant_flow_sessions")[0]).toMatchObject({ conversation_id: CONV, etablissement_id: B });
  });
});
