import { describe, expect, it } from "vitest";
import { basculerVersPageHebergee, etatPageCheckout, lirePageCheckout } from "@/lib/restaurant/paiements/checkout";
import { etatCheckout } from "@/lib/restaurant/paiements/checkout-commun";
import { createCipheriv, createDecipheriv, publicEncrypt, randomBytes, constants } from "node:crypto";
import sharp from "sharp";
import { genererClesFlow } from "@/lib/restaurant/flows/chiffrement-flow";
import { traiterRequeteFlow } from "@/lib/restaurant/flows/flows";
import { FLOW_VERSION } from "@/lib/restaurant/flows/flow-commun";
import { demandeDepuisFormulaire as demandeClassique } from "@/lib/restaurant/flows/flow-v3";
import { menuDisponible } from "@/lib/restaurant/menu";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { BaseMemoire } from "./base-memoire";
import { verifierContreFlow } from "./flow-regles-meta";
import { G, MENU_DEMO, NUMERO_DEMO, idEtablissement, remplirDemo } from "./demo-burger";

// Restaurant de démonstration « AkilAI Burger » (29/12) : le menu complet
// (29 plats, 3 formules, 7 groupes d'options, un plat en rupture, desserts
// le soir seulement) rejoué dans le menu WhatsApp, écran par écran, contre
// les règles de Meta ; poids des réponses chiffrées mesuré avec des photos
// de synthèse (1200 × 1200, JPEG 85) compressées comme en production.

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY ?? randomBytes(32).toString("base64");
const { publique, privee } = genererClesFlow();
const JETON = "jeton-de-session-demo-burger-01";
const TOULOUSE = idEtablissement("toulouse");
const MIDI = new Date("2026-12-29T11:00:00Z"); // 12:00 à Paris : desserts indisponibles
const SOIR = new Date("2026-12-29T18:30:00Z"); // 19:30 : desserts proposés

function requete(donnees: unknown) {
  const cle = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-128-gcm", cle, iv);
  const chiffre = Buffer.concat([c.update(JSON.stringify(donnees), "utf8"), c.final(), c.getAuthTag()]);
  return {
    corps: {
      encrypted_flow_data: chiffre.toString("base64"),
      encrypted_aes_key: publicEncrypt({ key: publique, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, cle).toString("base64"),
      initial_vector: iv.toString("base64"),
    },
    lire: (reponse: string) => {
      const brut = Buffer.from(reponse, "base64");
      const d = createDecipheriv("aes-128-gcm", cle, Buffer.from(iv.map((o) => o ^ 0xff)));
      d.setAuthTag(brut.subarray(brut.length - 16));
      return JSON.parse(Buffer.concat([d.update(brut.subarray(0, brut.length - 16)), d.final()]).toString("utf8"));
    },
  };
}

// Photo de synthèse ressemblant à une photo de plat (dégradés, formes,
// grain) : 1200 × 1200, JPEG qualité 85 (≈ ce qu'un client importe).
async function photo(graine: number): Promise<Buffer> {
  const teinte = (graine * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200">
    <defs><radialGradient id="g" cx="50%" cy="45%" r="60%"><stop offset="0" stop-color="hsl(${teinte},70%,60%)"/><stop offset="1" stop-color="hsl(${(teinte + 40) % 360},40%,20%)"/></radialGradient></defs>
    <rect width="1200" height="1200" fill="url(#g)"/>
    <ellipse cx="600" cy="640" rx="430" ry="260" fill="hsl(${(teinte + 180) % 360},30%,85%)"/>
    <ellipse cx="600" cy="560" rx="300" ry="170" fill="hsl(${(teinte + 20) % 360},65%,40%)"/>
    <ellipse cx="600" cy="520" rx="280" ry="70" fill="hsl(${(teinte + 60) % 360},70%,55%)"/>
    ${Array.from({ length: 40 }, (_, i) => `<circle cx="${(i * 97 + graine * 13) % 1200}" cy="${(i * 53 + graine * 7) % 1200}" r="${8 + (i % 5) * 6}" fill="hsl(${(teinte + i * 9) % 360},60%,${30 + (i % 4) * 12}%)" opacity="0.7"/>`).join("")}
  </svg>`;
  const base = await sharp(Buffer.from(svg)).raw().toBuffer({ resolveWithObject: true });
  // Grain : variation pseudo-aléatoire de ±12 par pixel.
  let x = graine * 2654435761;
  for (let i = 0; i < base.data.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    base.data[i] = Math.max(0, Math.min(255, base.data[i] + ((x >> 16) % 25) - 12));
  }
  return sharp(base.data, { raw: base.info }).jpeg({ quality: 85 }).toBuffer();
}

async function baseDemo(photos: boolean) {
  const b = new BaseMemoire({}, {});
  remplirDemo(b, { photos, etablissements: ["toulouse"] });
  b.inserer("restaurant_flows", { channel_account_id: NUMERO_DEMO, gestionnaire_id: G, cle_privee_chiffree: chiffrerCleApi(privee), flow_version: FLOW_VERSION, accueil: null });
  b.inserer("restaurant_flow_sessions", { jeton: JETON, gestionnaire_id: G, channel_account_id: NUMERO_DEMO, conversation_id: "conv-demo", contact_id: null, etablissement_id: TOULOUSE, expire_le: "2999-01-01T00:00:00Z", termine_le: null });
  if (photos) {
    const client = b.client();
    let n = 0;
    for (const cle of [...MENU_DEMO.produits.map((p) => p.cle), ...MENU_DEMO.formules.map((f) => f.cle)]) await client.storage.from("restaurant").upload(`${G}/produits/${cle}.jpg`, await photo(++n));
  }
  return b;
}

type Reponse = { screen: string; data: Record<string, unknown> };
type Element = { id: string; "main-content": { title: string }; "on-click-action": { payload: Record<string, string> } };

function parcours(b: BaseMemoire, maintenant: Date) {
  const poids: { ecran: string; octets: number; quoi: string }[] = [];
  const etape = async (de: string, data: Record<string, unknown>, quoi: string): Promise<Reponse> => {
    const r = requete({ version: "3.0", flow_token: JETON, action: "data_exchange", screen: de, data });
    const rep = await traiterRequeteFlow(b.client(), NUMERO_DEMO, r.corps, { maintenant: () => maintenant });
    expect(rep.statut, `${de} ${JSON.stringify(data)}`).toBe(200);
    const e = r.lire(rep.corps) as Reponse;
    verifierContreFlow(de, e);
    poids.push({ ecran: e.screen, octets: Buffer.byteLength(rep.corps), quoi });
    return e;
  };
  return { etape, poids };
}

const elements = (e: Reponse) => (e.data.elements ?? []) as Element[];

describe("restaurant de démonstration AkilAI Burger : menu WhatsApp", () => {
  it("menu chargé : 6 catégories, 29 plats, 3 formules, au plus 20 éléments par liste", async () => {
    const b = await baseDemo(false);
    const menu = await menuDisponible(b.client(), G, TOULOUSE, SOIR);
    expect(MENU_DEMO.produits.length).toBeGreaterThanOrEqual(25);
    expect(MENU_DEMO.produits.length).toBeLessThanOrEqual(30);
    expect(menu.categories.map((c) => c.nom)).toEqual(["Burgers", "Poulet", "Accompagnements", "Boissons", "Desserts", "Sauces"]);
    // Liste des catégories : catégories + Formules + « Voir ma commande ».
    expect(menu.categories.length + 2).toBeLessThanOrEqual(20);
    for (const c of menu.categories) expect(c.produits.length, c.nom).toBeLessThanOrEqual(20);
    expect(menu.formules.map((f) => f.nom)).toEqual(["Menu Classic", "Menu Signature", "Menu Poulet"]);
    // Rupture : Chicken Wings hors du menu et hors des étapes du Menu Poulet.
    expect(menu.ruptures).toEqual(["Chicken Wings x6"]);
    expect(menu.categories.flatMap((c) => c.produits).some((p) => p.nom.startsWith("Chicken Wings"))).toBe(false);
    expect(menu.formules[2].etapes[0].choix).toHaveLength(2);
    // Option en rupture (Jalapeños) retirée du groupe « Un petit extra ? ».
    const classic = menu.categories[0].produits[0];
    expect(classic.options?.find((g) => g.nom === "Un petit extra ?")?.options.map((o) => o.nom)).toEqual(["Bacon", "Cheddar", "Oignons frits"]);
    // Midi : les desserts (servis le soir) forment la catégorie indisponible.
    const midi = await menuDisponible(b.client(), G, TOULOUSE, MIDI);
    expect(midi.categories.map((c) => c.nom)).not.toContain("Desserts");
    expect(midi.categories_indisponibles).toEqual(["Desserts"]);
  });

  it("parcours complet rejoué contre les règles de Meta (catégories, chaque liste de plats, chaque fiche, options, formule, extra, résumé)", async () => {
    const b = await baseDemo(false);
    const { etape } = parcours(b, MIDI);
    const cats = await etape("ACCUEIL", { action: "menu" }, "catégories");
    expect(cats.screen).toBe("CATEGORIES_A");
    const titres = elements(cats).map((x) => x["main-content"].title);
    expect(titres).toEqual(expect.arrayContaining(["Burgers", "Poulet", "Accompagnements", "Boissons", "Sauces", "Formules", "Desserts"]));
    // Catégorie indisponible : affichée, l'appui le rappelle sans liste de plats.
    const desserts = elements(cats).find((x) => x["main-content"].title === "Desserts")!;
    const rappel = await etape("CATEGORIES_A", desserts["on-click-action"].payload, "desserts");
    expect(rappel.screen).toBe("CATEGORIES_A");
    expect(String(rappel.data.liste_titre)).toMatch(/indisponible/i);
    let fiches = 0;
    for (const c of elements(cats).filter((x) => x["main-content"].title !== "Desserts" && x["on-click-action"].payload.categorie)) {
      const liste = await etape("CATEGORIES_A", c["on-click-action"].payload, `plats ${c["main-content"].title}`);
      expect(liste.screen, c["main-content"].title).toBe("PRODUITS_A");
      expect(elements(liste).length).toBeLessThanOrEqual(20);
      for (const p of elements(liste)) {
        const f = await etape("PRODUITS_A", p["on-click-action"].payload, `fiche ${p["main-content"].title}`);
        expect(f.screen, p["main-content"].title).toBe("PRODUIT_A");
        fiches++;
      }
    }
    // 29 plats − 1 en rupture − 4 desserts (le soir seulement) + 3 formules.
    expect(fiches).toBe(29 - 1 - 4 + 3);
  });
});

// Groupe de la fiche dont le titre commence par « debut » : index 1 à 6.
function slot(fiche: Reponse, debut: string): number {
  for (let i = 1; i <= 6; i++) if (String(fiche.data[`s${i}_titre`]).startsWith(debut) && fiche.data[`s${i}_visible`] !== false) return i;
  throw new Error(`groupe « ${debut} » absent : ${[1, 2, 3, 4, 5, 6].map((i) => fiche.data[`s${i}_titre`]).join(" | ")}`);
}
const idOption = (fiche: Reponse, i: number, titre: string) => (fiche.data[`s${i}_options`] as { id: string; title: string }[]).find((o) => o.title.startsWith(titre))!.id;

describe("restaurant de démonstration AkilAI Burger : composition dans le menu WhatsApp", () => {
  it("burger avec 2 sauces et un extra, menu composé étape par étape, « Un petit extra ? » puis résumé et enregistrement", async () => {
    const b = await baseDemo(false);
    const { etape } = parcours(b, SOIR);
    const cats = await etape("ACCUEIL", { action: "menu" }, "catégories");
    const burgers = elements(cats).find((x) => x["main-content"].title === "Burgers")!;
    const liste = await etape("CATEGORIES_A", burgers["on-click-action"].payload, "burgers");
    const classic = elements(liste).find((x) => x["main-content"].title === "Classic Burger")!;
    let fiche = await etape("PRODUITS_A", classic["on-click-action"].payload, "fiche");
    const sauces = slot(fiche, "Sauces (2 max)");
    const extra = slot(fiche, "Un petit extra ?");
    // Jalapeños (en rupture) absents ; supplément affiché sur chaque option.
    expect((fiche.data[`s${extra}_options`] as { title: string }[]).map((o) => o.title)).toEqual(["Bacon", "Cheddar", "Oignons frits"]);
    expect((fiche.data[`s${sauces}_options`] as { description?: string }[]).every((o) => o.description === "+0,50 €")).toBe(true);
    const choix = { [`c${sauces}`]: [idOption(fiche, sauces, "Ketchup"), idOption(fiche, sauces, "Barbecue")], [`c${extra}`]: [idOption(fiche, extra, "Bacon")] };
    fiche = await etape("PRODUIT_A", { ref: fiche.data.ref, categorie: fiche.data.categorie, quantite: "1", maj: "1", ...choix }, "fiche mise à jour");
    expect(String(fiche.data.bouton)).toContain("11,40 €"); // 8,90 + 2 × 0,50 + 1,50
    const apres = await etape("PRODUIT_A", { ref: fiche.data.ref, categorie: fiche.data.categorie, quantite: "1", ajout: "1", ...choix }, "ajout");
    expect(apres.screen).toBe("CATEGORIES_B");

    // Menu Classic : burger, accompagnement, boisson (suppléments par plat).
    const formules = elements(apres).find((x) => x["main-content"].title === "Formules")!;
    const listeF = await etape("CATEGORIES_B", formules["on-click-action"].payload, "formules");
    const menuClassic = elements(listeF).find((x) => x["main-content"].title === "Menu Classic")!;
    let f = await etape("PRODUITS_B", menuClassic["on-click-action"].payload, "fiche formule");
    const [s1, s2, s3] = [slot(f, "Étape 1"), slot(f, "Étape 2"), slot(f, "Étape 3")];
    expect(f.data.complet).toBe(false);
    const etapes = { [`r${s1}`]: idOption(f, s1, "Smash Burger"), [`r${s2}`]: idOption(f, s2, "Potatoes"), [`r${s3}`]: idOption(f, s3, "Limonade") };
    f = await etape("PRODUIT_B", { ref: f.data.ref, categorie: f.data.categorie, quantite: "1", maj: "1", ...etapes }, "formule mise à jour");
    expect(f.data.complet).toBe(true);
    expect(String(f.data.bouton)).toContain("14,20 €"); // 11,90 + 1,50 + 0,30 + 0,50
    const apresF = await etape("PRODUIT_B", { ref: f.data.ref, categorie: f.data.categorie, quantite: "1", ajout: "1", ...etapes }, "ajout formule");
    expect(apresF.screen).toBe("CATEGORIES_C");

    // « Voir ma commande » → « Un petit extra ? » (ventes « les deux ») → résumé.
    const voir = elements(apresF)[0];
    expect(voir["main-content"].title).toMatch(/Voir ma commande/);
    const extraEcran = await etape("CATEGORIES_C", voir["on-click-action"].payload, "extra");
    expect(extraEcran.screen).toBe("EXTRA_C");
    const premier = elements(extraEcran).find((x) => x["on-click-action"].payload.extra)!;
    const recap = await etape("EXTRA_C", premier["on-click-action"].payload, "résumé");
    expect(recap.screen).toBe("RECAP_C");
    const panier = b.table("restaurant_paniers")[0] as { articles: { nom: string; vente?: string }[] };
    expect(panier.articles.map((a) => a.nom)).toEqual(expect.arrayContaining(["Classic Burger", "Menu Classic"]));
    expect(panier.articles.some((a) => a.vente === "menu")).toBe(true);
    const fin = await etape("RECAP_C", { enregistrer: "1" }, "fin");
    expect(fin.screen).toBe("FIN");
  });
});

describe("rejeu du 31/12 à 15:07 : chaque groupe d'options compte seulement ses choix", () => {
  // Taille (obligatoire, une seule) + Sauces (facultatif, 2 au plus).
  type Choix = { taille: string; sauces: string[] };
  const cas: (Choix & { prix: number })[] = [
    { taille: "L", sauces: [], prix: 4.3 },
    { taille: "M", sauces: ["Ketchup", "Samouraï"], prix: 4.5 },
    { taille: "L", sauces: ["Ketchup", "Samouraï"], prix: 5.3 },
    { taille: "XL", sauces: ["Mayonnaise", "Sauce burger maison"], prix: 6 },
    { taille: "M", sauces: [], prix: 3.5 },
  ];

  it("menu WhatsApp : toutes les sélections valides sont ajoutées, au bon prix", async () => {
    for (const c of cas) {
      const b = await baseDemo(false);
      const { etape } = parcours(b, SOIR);
      const cats = await etape("ACCUEIL", { action: "menu" }, "catégories");
      const acc = elements(cats).find((x) => x["main-content"].title === "Accompagnements")!;
      const plats = await etape("CATEGORIES_A", acc["on-click-action"].payload, "plats");
      const fiche = await etape("PRODUITS_A", elements(plats).find((x) => x["main-content"].title === "Potatoes")!["on-click-action"].payload, "fiche");
      const [t, s] = [slot(fiche, "Taille"), slot(fiche, "Sauces")];
      const envoyer = (sauces: string[]) =>
        etape("PRODUIT_A", { ref: fiche.data.ref, categorie: fiche.data.categorie, quantite: "1", ajout: "1", [`r${t}`]: idOption(fiche, t, c.taille), [`c${s}`]: sauces.map((x) => idOption(fiche, s, x)) }, "ajout");
      // Trop de sauces : toujours refusé, pour ce groupe seulement.
      const trop = await envoyer(["Ketchup", "Curry", "Barbecue"]);
      expect(trop.data.error_message).toBe("2 choix au plus pour « Sauces (2 max) ».");
      const apres = await envoyer(c.sauces);
      expect(apres.data.error_message, JSON.stringify(c)).toBeUndefined();
      expect(apres.screen).toBe("CATEGORIES_B");
      const [a] = (b.table("restaurant_paniers")[0] as { articles: ArticlePanier[] }).articles;
      expect(a.options.map((o) => [o.groupe, o.nom])).toEqual([["Taille", c.taille], ...c.sauces.map((x) => ["Sauces (2 max)", x])]);
      expect(a.prix_unitaire).toBeCloseTo(c.prix);
    }
  });

  it("menu classique, commande écrite et commande refaite : même résultat ; un même nom dans deux groupes n'est pas mélangé", async () => {
    const b = await baseDemo(false);
    const menu = await menuDisponible(b.client(), G, TOULOUSE, SOIR);
    const plat = menu.categories.flatMap((c) => c.produits).find((p) => p.nom === "Potatoes")!;
    for (const c of cas) {
      const attendu = [c.taille, ...c.sauces];
      const noms = (r: ReturnType<typeof construireArticle>) => ("erreur" in r ? r.erreur : r.article.options.map((o) => o.nom));
      expect(noms(construireArticle(menu, demandeClassique({ ref: plat.ref, quantite: "1", r1: c.taille, c2: c.sauces })))).toEqual(attendu);
      const ecrit = construireArticle(menu, { ref: plat.ref, options: attendu });
      expect(noms(ecrit)).toEqual(attendu);
      expect(noms(construireArticle(menu, { ref: plat.ref, options: [`taille ${c.taille.toLowerCase()}`, ...c.sauces.map((x) => x.toLowerCase())] }))).toEqual(attendu);
      if ("article" in ecrit) expect(panierDepuisCommande(menu, [ecrit.article]).articles[0]?.options).toEqual(ecrit.article.options);
    }
    const double = { ...plat, options: [{ ...plat.options![1], nom: "Sauce offerte", max: 1 }, { ...plat.options![1], nom: "Sauce en plus", max: 1 }] };
    const r = construireArticle({ ...menu, categories: [{ ...menu.categories[0], produits: [double] }] }, { ref: plat.ref, groupes: [["Ketchup"], ["Curry"]] });
    expect("article" in r && r.article.options.map((o) => `${o.groupe} : ${o.nom}`)).toEqual(["Sauce offerte : Ketchup", "Sauce en plus : Curry"]);
  });
});

describe("restaurant de démonstration AkilAI Burger : poids des réponses avec photos", () => {
  it("réponses data_exchange les plus lourdes sous 100 Ko chiffrées (vignettes 72 px, fiche 480 px)", async () => {
    const b = await baseDemo(true);
    const { etape, poids } = parcours(b, SOIR);
    const cats = await etape("ACCUEIL", { action: "menu" }, "catégories");
    for (const c of elements(cats).filter((x) => x["on-click-action"].payload.categorie)) {
      const liste = await etape("CATEGORIES_A", c["on-click-action"].payload, `plats ${c["main-content"].title}`);
      for (const p of elements(liste)) await etape("PRODUITS_A", p["on-click-action"].payload, `fiche ${p["main-content"].title}`);
    }
    const max = (debut: string) => poids.filter((p) => p.ecran.startsWith(debut)).sort((a, b) => b.octets - a.octets)[0];
    const rapport = { categories: max("CATEGORIES"), plats: max("PRODUITS"), fiche: max("PRODUIT_") };
    console.log("[demo-burger] poids des réponses chiffrées :", JSON.stringify(rapport));
    for (const r of Object.values(rapport)) expect(r.octets, r.quoi).toBeLessThan(100_000);
  }, 30_000);
});

// --- Conversation : deux établissements sur le même numéro -----------------------
import { genererReponseAssistant, type MessageHistorique, type ParametresAssistant } from "@/lib/assistant/ia";
import { chargerContexteRestaurant, construireArticle, panierDepuisCommande, type ContexteExecutionRestaurant } from "@/lib/assistant/outils-restaurant";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import type { MemoireContact } from "@/lib/contacts/memoire-commun";
import type { ResultatGeocodage } from "@/lib/restaurant/geocodage";
import { adresseComplete } from "@/lib/restaurant/commandes-commun";

const BARBES = idEtablissement("barbes");
const CONV = "c0c0c0c0-0000-4000-8000-00000000c0c0";
const CONTACT = "c1c1c1c1-0000-4000-8000-00000000c1c1";
const PARAMETRES: ParametresAssistant = {
  assistant_nom: "Akilai Restaurant",
  assistant_prompt: "Tu prends les commandes d'AkilAI Burger.",
  assistant_ton: "amical",
  outil_faq_actif: true,
  outil_prise_rdv_actif: false,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
};
// Géocodage simulé (aucun appel réseau) : adresses de Paris et de Toulouse.
const ADRESSES: Record<string, ResultatGeocodage> = {
  // Test réel du 29/12 à 23:58 : rue sans ville, cherchée autour de chaque établissement.
  "10 rue alsace lorraine toulouse": { latitude: 43.6047, longitude: 1.4458, adresse: "10 Rue d'Alsace Lorraine 31000 Toulouse", code_postal: "31000", ville: "Toulouse", precision: "exacte", rue: "10 Rue d'Alsace Lorraine", nom_rue: "Rue d'Alsace Lorraine", score: 0.92 },
  "10 rue alsace lorraine": { latitude: 49.4431, longitude: 1.0993, adresse: "10 Rue d'Alsace Lorraine 76000 Rouen", code_postal: "76000", ville: "Rouen", precision: "exacte", rue: "10 Rue d'Alsace Lorraine", nom_rue: "Rue d'Alsace Lorraine", score: 0.9 },
  "8 rue de la paix toulouse": { latitude: 43.6052, longitude: 1.4471, adresse: "8 Rue de la Paix 31000 Toulouse", code_postal: "31000", ville: "Toulouse", precision: "exacte", rue: "8 Rue de la Paix", nom_rue: "Rue de la Paix", score: 0.9 },
  "8 rue de la paix paris": { latitude: 48.8849, longitude: 2.349, adresse: "8 Rue de la Paix 75018 Paris", code_postal: "75018", ville: "Paris", precision: "exacte", rue: "8 Rue de la Paix", nom_rue: "Rue de la Paix", score: 0.9 },
  "12 rue de la goutte d'or, paris": { latitude: 48.8853, longitude: 2.3538, adresse: "12 Rue de la Goutte d'Or 75018 Paris", code_postal: "75018", ville: "Paris", precision: "exacte", rue: "12 Rue de la Goutte d'Or", nom_rue: "Rue de la Goutte d'Or", score: 0.95 },
  "toulouse": { latitude: 43.6045, longitude: 1.444, adresse: "Toulouse", code_postal: null, ville: "Toulouse", precision: "approximative" },
  "saint-denis": { latitude: 48.9362, longitude: 2.3574, adresse: "Saint-Denis", code_postal: "93200", ville: "Saint-Denis", precision: "approximative" },
};
// Test réel du 29/12 à 23:19 : « 10 rue de la pomme » (avec le code postal
// de l'adresse précédente) donnait « 10 Rue de la Chapelle 75018 Paris ».
const rue = (numero: string, nom: string, cp: string, ville: string, latitude: number, longitude: number): ResultatGeocodage => ({
  latitude,
  longitude,
  adresse: `${numero} ${nom} ${cp} ${ville}`,
  code_postal: cp,
  ville,
  precision: "exacte",
  rue: `${numero} ${nom}`,
  nom_rue: nom,
  score: 0.92,
});
Object.assign(ADRESSES, {
  "5 rue joseph dijon 75018": rue("5", "Rue Joseph Dijon", "75018", "Paris", 48.8925, 2.348),
  "10 rue de la pomme 75018": rue("10", "Rue de la Chapelle", "75018", "Paris", 48.8899, 2.3597),
  "10 rue de la pomme 31000 toulouse": rue("10", "Rue de la Pomme", "31000", "Toulouse", 43.6008, 1.4463),
  "10 rue de la pomme, 31000 toulouse": rue("10", "Rue de la Pomme", "31000", "Toulouse", 43.6008, 1.4463),
  "6 rue de la pomme": rue("6", "Rue de la Pomme", "31000", "Toulouse", 43.6006, 1.4465),
  "10 rue de la faourette": rue("10", "Rue de la Faourette", "31100", "Toulouse", 43.5789, 1.4102),
  "10 rue de la faourette 31100": rue("10", "Rue de la Faourette", "31100", "Toulouse", 43.5789, 1.4102),
  // Test réel du 31/12 à 13:00 : la même rue seule, ou avec la ville de chaque établissement.
  "15 rue de la faourette": rue("15", "Rue de la Faourette", "31100", "Toulouse", 43.57855, 1.420891),
  "15 rue de la faourette toulouse": rue("15", "Rue de la Faourette", "31100", "Toulouse", 43.57855, 1.420891),
  "15 rue de la faourette paris": rue("15", "Rue de la Faourette", "31100", "Toulouse", 43.57855, 1.420891),
  "rue de la faourette toulouse": rue("", "Rue de la Faourette", "31100", "Toulouse", 43.57855, 1.420891),
  // La phrase entière : le service trouve quand même la rue.
  "je suis au 15 rue de la faourette": rue("15", "Rue de la Faourette", "31100", "Toulouse", 43.57855, 1.420891),
  "3 rue de la république 69001 lyon": rue("3", "Rue de la République", "69001", "Lyon", 45.7645, 4.8357),
});
const recherches: string[] = [];
const geocoder = (async (t: string) => {
  recherches.push(t);
  const cle = (x: string) => x.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  return Object.entries(ADRESSES).find(([k]) => cle(k) === cle(t))?.[1] ?? null;
}) as never;
const deps = { geocodage: true, geocoder } as ContexteExecutionRestaurant["deps"];

type Tour = { client: string; metadonnees?: Record<string, unknown>; ia?: { nom: string; args: unknown }[] };
async function converser(tours: Tour[], opts: { memoire?: MemoireContact; avant?: { contenu: string; il_y_a_jours: number }; stripe?: boolean; pause?: string; seul?: boolean } = {}) {
  const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 1 }) });
  remplirDemo(b, { paiementConnecte: opts.stripe === false ? null : "stripe" });
  if (opts.pause || opts.seul) {
    // Un seul établissement, en pause ou non.
    const l = b.table("restaurant_etablissements");
    l.splice(0, l.length, ...l.filter((e) => e.id === TOULOUSE));
    l[0].pause_jusqu_au = opts.pause ?? null;
  }
  const historique: (MessageHistorique & { created_at: string })[] = [];
  let instant = MIDI.getTime();
  if (opts.avant) historique.push({ direction: "entrant", contenu: opts.avant.contenu, metadonnees: {}, created_at: new Date(instant - opts.avant.il_y_a_jours * 86_400_000).toISOString() });
  const sorties: { texte: string; interactif: unknown; ctx: Awaited<ReturnType<typeof chargerContexteRestaurant>> }[] = [];
  for (const t of tours) {
    instant += 20_000;
    const maintenant = new Date(instant);
    historique.push({ direction: "entrant", contenu: t.client, metadonnees: t.metadonnees ?? {}, created_at: maintenant.toISOString() });
    const ctx = await chargerContexteRestaurant(
      b.client(),
      {
        gestionnaireId: G,
        conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO_DEMO, dernier_entrant_le: maintenant.toISOString() },
        contact: { nom: "Awa Diallo", telephone: "+33600000002", memoire: opts.memoire },
        historique,
        maintenant,
      },
      { geocoder, geocodage: true }
    );
    const r = await genererReponseAssistant(
      PARAMETRES,
      "Awa Diallo",
      historique,
      { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant, supabase: b.client(), restaurant: ctx ?? undefined, depsRestaurant: deps },
      {
        creerCompletion: async () => {
          const a = t.ia?.shift();
          if (!a) throw new Error("aucun appel à OpenAI attendu");
          return { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: a.nom, arguments: JSON.stringify(a.args) } }] } }] } as never;
        },
      }
    );
    instant += 5_000;
    historique.push({ direction: "sortant", contenu: r.texte, metadonnees: {}, created_at: new Date(instant).toISOString() });
    sorties.push({ texte: r.texte, interactif: r.restaurant?.interactif ?? null, ctx });
  }
  return { b, sorties };
}
const panierDe = (b: BaseMemoire) => b.table("restaurant_paniers")[0] as { etablissement_id: string; etablissement_choisi: boolean; mode: string | null; adresse: { texte: string | null; confirmee?: boolean } | null };

describe("étape adresse commune : réponses libres au Restaurant (31/12, #007)", () => {
  const bouton = (id: string) => ({ client: "x", metadonnees: { interactif_choix: `x (${id})` } });
  const CARTE = "Voici ton adresse sur la carte : 10 Rue de la Faourette 31100 Toulouse. C'est bien ça ?";
  const memoire = { adresse: { texte: "6 Rue de la Pomme", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.6006, longitude: 1.4465, enregistree_le: "2026-12-28T12:00:00Z" } } as MemoireContact;
  it("« Non au… », « livre-moi au… » : carte à confirmer, à chaque question d'adresse", async () => {
    for (const client of ["Non au 10 rue de la faourette", "non, plutôt au 10 rue de la faourette", "livre-moi au 10 rue de la faourette", "10 rue de la faourette 31100"]) {
      for (const avant of [[], [bouton("ADRESSE_AUTRE")], [bouton("MODE:livraison"), { client: "non au 6 rue de la pomme" }]]) {
        const { sorties } = await converser([{ client: "Je veux commander" }, ...avant, { client }], { seul: true, memoire });
        expect(sorties.at(-1)!.texte, `${client} (${avant.length})`).toBe(CARTE);
      }
    }
  });
});

const bouton = (id: string) => ({ client: "x", metadonnees: { interactif_choix: `x (${id})` } });
describe("rejeu du 31/12 à 13:00 : adresse écrite dans une phrase", () => {
  const CARTE = "Voici ton adresse sur la carte : 15 Rue de la Faourette 31100 Toulouse. C'est bien ça ?";
  const PHRASES = ["Je suis au 15 rue de la faourette", "15 rue de la faourette", "J'habite au 15 rue de la faourette", "Bonjour, on est au 15 rue de la faourette stp", "Mon adresse c'est 15 rue de la faourette", "Salut moi c'est le 15 rue de la faourette"];

  it("choix du restaurant : le plus proche d'office, jamais « Je n'ai pas réussi à situer cette adresse »", async () => {
    for (const client of PHRASES) {
      recherches.length = 0;
      const { b, sorties } = await converser([{ client: "Bonjour je voudrai commander" }, { client }, OK_CARTE]);
      expect(sorties[1].texte, client).toBe(`C'est noté ! 😊 Je te prépare ça depuis mon restaurant de Toulouse Capitole. ${CARTE}`);
      // Cherchée dans la ville de chaque établissement.
      expect(recherches).toEqual(expect.arrayContaining(["15 rue de la faourette, Toulouse", "15 rue de la faourette, Paris"]));
      expect(sorties[2].texte).toMatch(/Choisis tes plats/);
      expect(panierDe(b)).toMatchObject({ etablissement_id: TOULOUSE, etablissement_choisi: true, mode: "livraison", adresse: { texte: "15 Rue de la Faourette", confirmee: true } });
    }
  });

  it("livraison, restaurant de Paris déjà choisi : passage à Toulouse", async () => {
    for (const client of PHRASES) {
      const { b, sorties } = await converser([{ client: "Je veux commander" }, { client }], { memoire: HABITUELLE_PARIS, avant: { contenu: "Merci", il_y_a_jours: 3 } });
      expect(sorties[1].texte, client).toBe(`Je te prépare ça depuis mon restaurant de Toulouse Capitole. ${CARTE}`);
      expect(panierDe(b)).toMatchObject({ etablissement_id: TOULOUSE });
    }
  });

  it("livraison, un seul restaurant : cherchée d'abord dans sa ville", async () => {
    for (const client of PHRASES) {
      recherches.length = 0;
      const { sorties } = await converser([{ client: "Je veux commander" }, bouton("MODE:livraison"), { client }], { seul: true });
      expect(sorties[2].texte, client).toBe(CARTE);
      expect(recherches).toEqual(["15 rue de la faourette, Toulouse"]);
    }
  });

  it("rue sans numéro, ville dans une phrase", async () => {
    for (const client of ["je suis rue de la faourette", "je suis à Toulouse"]) {
      const { b, sorties } = await converser([{ client: "Je veux commander" }, { client }]);
      expect(sorties[1].texte, client).toMatch(/restaurant de Toulouse Capitole/);
      expect(panierDe(b)).toMatchObject({ etablissement_id: TOULOUSE, mode: "livraison" });
    }
  });
});

// Test réel du 31/12 de 19:10 à 19:12 (#015) : l'IA a transmis la référence du
// Double Cheese pour « 1 crispy chicken », le serveur l'a ajouté tel quel.
describe("rejeu du 31/12 à 19:12 : le plat écrit, jamais un autre", () => {
  const debut: Tour[] = [{ client: "je veux commander" }, { client: "À emporter", metadonnees: { interactif_choix: "À emporter (MODE:a_emporter)" } }];
  const articles = (b: BaseMemoire) => ((b.table("restaurant_paniers").find((p) => p.statut === "actif")?.articles ?? []) as { nom: string; quantite: number }[]).map((a) => `${a.quantite} ${a.nom}`);
  const ecrire = async (...t: (string | Tour)[]) => {
    const r = await converser([...debut, ...t.map((x) => (typeof x === "string" ? { client: x } : x))], { seul: true });
    return { articles: articles(r.b), sorties: r.sorties.slice(2) };
  };

  it("les trois phrases et leurs variantes : Crispy Chicken ajouté sans l'IA", async () => {
    for (const t of ["1 crispy chicken", "un crispy chicken", "CRISPY CHICKEN", "Tu peux rajouter un crispy chicken", "tu peux rajouté 1 Crispy chicken ?", "encore un crispy chicken stp"]) {
      const r = await ecrire(t);
      expect(r.articles, t).toEqual(["1 Crispy Chicken"]);
      expect(r.sorties[0].texte, t).toBe("Crispy Chicken : c'est ajouté à ton panier. Tu veux autre chose ?");
    }
    expect((await ecrire("1 crispy chicken", "encore un crispy chicken")).articles).toEqual(["2 Crispy Chicken"]);
    expect((await ecrire("deux crispy chicken")).articles).toEqual(["2 Crispy Chicken"]);
  });

  it("faute ou nom incomplet : « Tu veux dire … ? », rien n'est ajouté avant le oui", async () => {
    const doute = await ecrire("2 cripsy chiken");
    expect(doute.articles).toEqual([]);
    expect(doute.sorties[0]).toMatchObject({ texte: "Tu veux dire 2 × Crispy Chicken ?", interactif: { boutons: [{ id: expect.stringMatching(/^AJOUTER:P\d+x2$/), titre: "Oui, l'ajouter" }, { id: "MENU" }] } });
    const id = (doute.sorties[0].interactif as { boutons: { id: string }[] }).boutons[0].id;
    expect((await ecrire("2 cripsy chiken", "oui")).articles).toEqual(["2 Crispy Chicken"]);
    expect((await ecrire("2 cripsy chiken", { client: "Oui, l'ajouter", metadonnees: { interactif_choix: `Oui, l'ajouter (${id})` } })).articles).toEqual(["2 Crispy Chicken"]);
    const non = await ecrire("1 cripsy chiken", "non");
    expect(non.articles).toEqual([]);
    expect(non.sorties[1].texte).toMatch(/^D'accord ! Écris-moi le plat/);
    const plusieurs = await ecrire("un cheese");
    expect(plusieurs.sorties[0]).toMatchObject({ interactif: { type: "liste", items: [{ titre: "Cheese Burger" }, { titre: "Double Cheese" }] } });
  });

  it("plat à options : la question d'abord, la quantité est gardée", async () => {
    const r = await ecrire("2 cola zéro");
    expect(r.articles).toEqual([]);
    expect(r.sorties[0].texte).toMatch(/pour ton Cola zéro \?$/);
    expect((r.sorties[0].interactif as { boutons: { id: string }[] }).boutons[0].id).toMatch(/^AJOUTER:P\d+x2~0$/);
  });

  it("l'IA transmet la référence d'un autre plat ou d'une formule : corrigée, ou confirmation demandée", async () => {
    const ajout = (ref: string, plus = {}) => [{ nom: "gerer_panier", args: { action: "ajouter", ref, quantite: 1, ...plus } }];
    expect((await ecrire({ client: "1 crispy chicken bien croustillant", ia: ajout("P3") })).articles).toEqual(["1 Crispy Chicken"]);
    expect((await ecrire({ client: "1 crispy chicken bien croustillant", ia: ajout("F2") })).articles).toEqual(["1 Crispy Chicken"]);
    const kebab = await ecrire({ client: "un kebab bien garni", ia: ajout("P3") });
    expect(kebab.articles).toEqual([]);
    expect(kebab.sorties[0].texte).toBe("Tu veux dire Double Cheese ?");
  });
});

describe("pause des commandes du Restaurant", () => {
  const bouton = (id: string) => ({ client: "x", metadonnees: { interactif_choix: `x (${id})` } });
  it("à durée connue : message inchangé, commande préparée pour la reprise", async () => {
    const { sorties } = await converser([{ client: "Je veux commander" }, bouton("MODE:a_emporter")], { pause: "2026-12-29T13:00:00Z" });
    expect(sorties[0].texte).toMatch(/Tu veux te faire livrer, passer récupérer ou manger sur place \?$/);
    expect(sorties[1].texte).toMatch(/^Parfait ! Je suis fermé pour le moment : je te la prépare pour 14:00 au plus tôt\./);
  });
  it("« jusqu'à la reprise » : un seul message, jamais une date dans 30 jours ni une commande", async () => {
    const PAUSE = "Je ne prends pas de commande pour le moment 🙏 Écris-moi un peu plus tard.";
    const { b, sorties } = await converser(
      [{ client: "Je veux commander" }, { client: "Le menu" }, bouton("AJOUTER:P1"), bouton("PANIER"), ...["VALIDER", "MODE:a_emporter", "PAIEMENT:sur_place", "CONFIRMER"].map(bouton), { client: "comme d'hab" }],
      { pause: "2027-01-28T11:00:00Z" }
    );
    const [veut, menu, ajout, panier, ...reste] = sorties;
    expect(veut.texte.endsWith(PAUSE)).toBe(true);
    expect(veut.texte).not.toContain("👇");
    expect(menu.texte).toBe(`Voici le menu 👇 ${PAUSE}`);
    expect(ajout.texte).toBe(`Classic Burger : c'est ajouté à ton panier. ${PAUSE}`);
    expect(panier.texte).toMatch(/Classic Burger[^]*Écris-moi un peu plus tard\.$/);
    expect(JSON.stringify([ajout.interactif, panier.interactif])).not.toContain("VALIDER");
    for (const r of reste) expect(r).toMatchObject({ texte: PAUSE, interactif: null });
    expect(b.table("restaurant_commandes")).toHaveLength(0);
    expect((b.table("restaurant_paniers")[0] as { articles: unknown[] }).articles).toHaveLength(1);
  });
});

describe("restaurant de démonstration AkilAI Burger : deux établissements sur le numéro de démo", () => {
  it("nouveau client : message d'accueil puis une seule question (position, ville ou adresse), sans prénom répété", async () => {
    const { sorties } = await converser([{ client: "Je veux commander" }]);
    expect(sorties[0].texte).toBe(
      "Bonjour Awa, bienvenue chez AkilAI Burger ! Ici, tu commandes directement dans le chat : tu choisis, tu paies, je prépare et je te livre.\n\nAvec plaisir ! 😊 Partage ta position ou écris-moi ta ville ou ton adresse, je te prépare ça depuis mon restaurant le plus proche."
    );
  });

  it("adresse écrite à Paris : restaurant de Barbès en une phrase, adresse confirmée sur la carte, jamais redemandée", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "12 rue de la Goutte d'Or, Paris" }, { client: "C'est bien ça", metadonnees: { interactif_choix: "C'est bien ça (ADRESSE_OK)" } }]);
    const t = sorties[1].texte;
    expect(t).toMatch(/^C'est noté ! 😊 Je te prépare ça depuis mon restaurant de Paris Barbès\./);
    expect(t).not.toMatch(/Partage ta position|livrer, passer|ton adresse de livraison/);
    // Nouvelle adresse écrite : toujours confirmée sur la carte.
    expect(t).toMatch(/12 Rue de la Goutte d'Or 75018 Paris\. C'est bien ça \?/);
    expect(sorties[1].interactif).toMatchObject({ boutons: [{ id: "ADRESSE_OK" }, { id: "ADRESSE_KO" }] });
    expect(t).not.toMatch(/bienvenue/);
    expect(t.match(/Je te prépare ça depuis/g)).toHaveLength(1);
    const t2 = sorties[2].texte;
    expect(t2).toMatch(/Choisis tes plats dans le menu/);
    expect(t2).not.toMatch(/Je te prépare ça depuis|ton adresse/);
    expect(t2).toMatch(/-10 % sur ta première commande .* et livraison offerte dès/);
    expect(panierDe(b)).toMatchObject({ etablissement_id: BARBES, etablissement_choisi: true, mode: "livraison", adresse: { texte: "12 Rue de la Goutte d'Or", confirmee: true } });
  });

  it("position partagée à Toulouse : restaurant du Capitole, livraison à la position", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "", metadonnees: { localisation_client: { latitude: 43.6065, longitude: 1.4486, adresse: null } } }]);
    expect(sorties[1].texte).toMatch(/^C'est noté ! 😊 Je te prépare ça depuis mon restaurant de Toulouse Capitole\./);
    expect(panierDe(b)).toMatchObject({ etablissement_id: TOULOUSE, mode: "livraison" });
  });

  it("ville seule (Toulouse) : restaurant le plus proche, adresse précise demandée ensuite (pas la ville une 2e fois)", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "Toulouse" }]);
    expect(sorties[1].texte).toMatch(/Toulouse Capitole/);
    expect(sorties[1].texte).not.toMatch(/Partage ta position ou écris-moi ta ville/);
    expect(panierDe(b)).toMatchObject({ etablissement_id: TOULOUSE, mode: "livraison" });
  });

  it("adresse hors zone (Saint-Denis) : aucun ne livre, retrait proposé au plus proche (Barbès)", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "Saint-Denis" }]);
    expect(sorties[1].texte).toMatch(/^C'est noté ! 😊 Je ne livre pas encore à cette adresse\. Mon restaurant le plus proche est celui de Paris Barbès \(à 5,\d km\) : je te prépare ta commande à emporter\./);
    expect(panierDe(b)).toMatchObject({ etablissement_id: BARBES, mode: "a_emporter" });
  });

  it("adresse introuvable : liste des restaurants, la question n'est pas reposée", async () => {
    const { sorties } = await converser([{ client: "Je veux commander" }, { client: "chez ma tante" }]);
    expect(sorties[1].texte).toMatch(/^Je n'ai pas réussi à situer cette adresse\. Choisis le restaurant/);
    expect(sorties[1].interactif).toMatchObject({ type: "liste", items: [{ id: `ETAB:${TOULOUSE}` }, { id: `ETAB:${BARBES}` }] });
  });

  it("adresse habituelle desservie par Barbès : restaurant choisi d'office, livraison habituelle proposée en une question", async () => {
    const memoire: MemoireContact = { adresse: { texte: "12 Rue de la Goutte d'Or, 75018 Paris", quartier: null, code_postal: "75018", ville: "Paris", latitude: 48.8853, longitude: 2.3538 } };
    const { b, sorties } = await converser(
      [{ client: "Je veux commander" }, { client: "Livraison", metadonnees: { interactif_choix: "Livraison (ADRESSE_HABITUELLE)" } }],
      { memoire, avant: { contenu: "Merci !", il_y_a_jours: 3 } }
    );
    expect(sorties[0].texte).toMatch(/^Avec plaisir ! 😊 Je te prépare ça depuis mon restaurant de Paris Barbès\. Je te livre au 12 Rue de la Goutte d'Or/);
    expect(panierDe(b)).toMatchObject({ etablissement_id: BARBES, etablissement_choisi: true });
    // Test réel du 29/12 (#001) : le restaurant n'est annoncé qu'une fois par commande.
    expect(sorties[1].texte).toMatch(/^Parfait ! /);
    expect(sorties[1].texte).not.toMatch(/Je te prépare ça depuis|AkilAI Burger/);
  });

  it("France sans paiement en ligne connecté : la livraison n'est pas proposée, retrait au plus proche", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "12 rue de la Goutte d'Or, Paris" }], { stripe: false });
    expect(sorties[1].texte).toMatch(/Je ne livre pas encore à cette adresse\. Mon restaurant le plus proche est celui de Paris Barbès/);
    expect(panierDe(b)).toMatchObject({ etablissement_id: BARBES, mode: "a_emporter" });
  });

  it("message d'accueil : après 40 jours d'absence oui, après 3 jours non", async () => {
    const long = await converser([{ client: "Je veux commander" }], { avant: { contenu: "Merci", il_y_a_jours: 40 } });
    expect(long.sorties[0].texte).toMatch(/^Bonjour Awa, bienvenue chez AkilAI Burger !/);
    const court = await converser([{ client: "Je veux commander" }], { avant: { contenu: "Merci", il_y_a_jours: 3 } });
    expect(court.sorties[0].texte).toMatch(/^Avec plaisir Awa ! 😊 Partage ta position/);
  });
});


// --- Test réel du 29/12 de 23:19 à 23:27 : adresse et établissement -----------------
const HABITUELLE_TOULOUSE: MemoireContact = { adresse: { texte: "6 Rue de la Pomme, 31000 Toulouse", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.6006, longitude: 1.4465 } };
const HABITUELLE_PARIS: MemoireContact = { adresse: { texte: "12 Rue de la Goutte d'Or, 75018 Paris", quartier: null, code_postal: "75018", ville: "Paris", latitude: 48.8853, longitude: 2.3538 } };
const OK_CARTE = { client: "C'est bien ça", metadonnees: { interactif_choix: "C'est bien ça (ADRESSE_OK)" } };
const panierComplet = (b: BaseMemoire) => b.table("restaurant_paniers")[0] as { etablissement_id: string; mode: string | null; adresse: (Parameters<typeof adresseComplete>[0] & { confirmee?: boolean | null; introuvable?: string | null }) | null };

describe("rejeu du 29/12 à 23:19 : l'établissement suit l'adresse, géocodage contrôlé", () => {
  it("adresse habituelle à Toulouse, puis une adresse à Paris : passage à Paris Barbès en une phrase, carte à confirmer, récapitulatif avec l'adresse confirmée", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "5 rue Joseph Dijon 75018" }, OK_CARTE], { memoire: HABITUELLE_TOULOUSE, avant: { contenu: "Merci", il_y_a_jours: 3 } });
    expect(sorties[0].texte).toMatch(/Je te prépare ça depuis mon restaurant de Toulouse Capitole\. Je te livre au 6 Rue de la Pomme/);
    // Avant : « Je ne livre pas encore à cette adresse » (x4).
    expect(sorties[1].texte).toBe("Je te prépare ça depuis mon restaurant de Paris Barbès. Voici ton adresse sur la carte : 5 Rue Joseph Dijon 75018 Paris. C'est bien ça ?");
    expect(sorties[1].texte).not.toMatch(/ne livre pas/);
    expect(sorties[1].interactif).toMatchObject({ boutons: [{ id: "ADRESSE_OK" }, { id: "ADRESSE_KO" }] });
    expect(sorties[2].texte).toMatch(/^Parfait ! [\s\S]*Choisis tes plats dans le menu/);
    expect(sorties[2].texte).not.toMatch(/Je te prépare ça depuis/);
    const p = panierComplet(b);
    expect(p).toMatchObject({ etablissement_id: BARBES, mode: "livraison", adresse: { texte: "5 Rue Joseph Dijon", code_postal: "75018", ville: "Paris", confirmee: true } });
    // Récapitulatif : rue, code postal et ville du même résultat (avant :
    // « 7 rue de la pomme, 31000 Paris »).
    expect(adresseComplete(p.adresse)).toBe("5 Rue Joseph Dijon, 75018 Paris");
  });

  it("rue inexistante : « 10 rue de la pomme 75018 » n'est jamais remplacée par la rue de la Chapelle ; la ville est demandée, puis l'adresse complétée est confirmée sur la carte", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "10 rue de la pomme 75018" }, { client: "31000 Toulouse" }], { memoire: HABITUELLE_TOULOUSE, avant: { contenu: "Merci", il_y_a_jours: 3 } });
    expect(sorties[1].texte).toBe("Je ne trouve pas « 10 rue de la pomme » 🤔 Tu peux me donner la ville ou le code postal ?");
    expect(sorties[1].texte).not.toMatch(/Chapelle/);
    expect(sorties[2].texte).toBe("Voici ton adresse sur la carte : 10 Rue de la Pomme 31000 Toulouse. C'est bien ça ?");
    expect(panierComplet(b)).toMatchObject({ etablissement_id: TOULOUSE, adresse: { texte: "10 Rue de la Pomme", code_postal: "31000", ville: "Toulouse", confirmee: false, introuvable: null } });
  });

  it("adresse sans ville : recherche sans la ville de l'adresse précédente, établissement recalculé, carte à confirmer", async () => {
    recherches.length = 0;
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "6 rue de la pomme" }], { memoire: HABITUELLE_PARIS, avant: { contenu: "Merci", il_y_a_jours: 3 } });
    // Rue sans ville : cherchée dans la ville de chaque établissement, puis seule ;
    // jamais avec le code postal de l'adresse précédente.
    expect(recherches.filter((r) => /pomme/i.test(r)).sort()).toEqual(["6 rue de la pomme", "6 rue de la pomme, Paris", "6 rue de la pomme, Toulouse"]);
    expect(recherches.some((r) => /pomme.*75018/i.test(r))).toBe(false);
    expect(sorties[1].texte).toBe("Je te prépare ça depuis mon restaurant de Toulouse Capitole. Voici ton adresse sur la carte : 6 Rue de la Pomme 31000 Toulouse. C'est bien ça ?");
    expect(panierComplet(b)).toMatchObject({ etablissement_id: TOULOUSE, adresse: { confirmee: false } });
  });

  it("position partagée à Paris alors que Toulouse était choisi : passage à Paris Barbès, position exacte sans carte à confirmer", async () => {
    const { b, sorties } = await converser(
      [{ client: "Je veux commander" }, { client: "", metadonnees: { localisation_client: { latitude: 48.8853, longitude: 2.3538, adresse: "12 Rue de la Goutte d'Or, Paris" } } }],
      { memoire: HABITUELLE_TOULOUSE, avant: { contenu: "Merci", il_y_a_jours: 3 } }
    );
    expect(sorties[1].texte).toMatch(/^Je te prépare ça depuis mon restaurant de Paris Barbès\. Parfait ! [\s\S]*Choisis tes plats/);
    expect(panierComplet(b)).toMatchObject({ etablissement_id: BARBES, mode: "livraison", adresse: { latitude: 48.8853, confirmee: true } });
  });

  it("23:58 : « 10 rue alsace lorraine » sans ville après Paris Barbès → trouvée seulement à Toulouse, Toulouse Capitole proposé avec la carte", async () => {
    recherches.length = 0;
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "10 rue alsace lorraine" }, OK_CARTE], { memoire: HABITUELLE_PARIS, avant: { contenu: "Merci", il_y_a_jours: 3 } });
    expect(sorties[0].texte).toMatch(/Paris Barbès/);
    // Avant : recherche seule (Rouen), puis « Je ne livre pas encore à cette adresse ».
    expect(sorties[1].texte).toBe("Je te prépare ça depuis mon restaurant de Toulouse Capitole. Voici ton adresse sur la carte : 10 Rue d'Alsace Lorraine 31000 Toulouse. C'est bien ça ?");
    expect(recherches).toEqual(expect.arrayContaining(["10 rue alsace lorraine, Toulouse", "10 rue alsace lorraine, Paris"]));
    expect(sorties[2].texte).toMatch(/^Parfait ! [\s\S]*Choisis tes plats/);
    const p = panierComplet(b);
    expect(p).toMatchObject({ etablissement_id: TOULOUSE, mode: "livraison", adresse: { texte: "10 Rue d'Alsace Lorraine", code_postal: "31000", ville: "Toulouse", confirmee: true } });
    expect(adresseComplete(p.adresse!)).toBe("10 Rue d'Alsace Lorraine, 31000 Toulouse");
  });

  it("rue présente dans les deux villes : « Dans quelle ville ? » avec un bouton par ville, puis le restaurant de la ville choisie", async () => {
    const { b, sorties } = await converser(
      [{ client: "Je veux commander" }, { client: "8 rue de la paix" }, { client: "Toulouse", metadonnees: { interactif_choix: "Toulouse (VILLE:Toulouse)" } }],
      { memoire: HABITUELLE_PARIS, avant: { contenu: "Merci", il_y_a_jours: 3 } }
    );
    expect(sorties[1].texte).toMatch(/^Dans quelle ville \? Je trouve « 8 rue de la paix » à (Toulouse et Paris|Paris et Toulouse)\.$/);
    expect(sorties[1].texte).not.toMatch(/ne livre pas/);
    expect(sorties[1].interactif).toMatchObject({ type: "boutons" });
    expect((sorties[1].interactif as { boutons: { id: string }[] }).boutons.map((x) => x.id).sort()).toEqual(["VILLE:Paris", "VILLE:Toulouse"]);
    expect(sorties[2].texte).toBe("Je te prépare ça depuis mon restaurant de Toulouse Capitole. Voici ton adresse sur la carte : 8 Rue de la Paix 31000 Toulouse. C'est bien ça ?");
    expect(panierComplet(b)).toMatchObject({ etablissement_id: TOULOUSE, adresse: { ville: "Toulouse", confirmee: false } });
  });

  it("rue présente dans les deux villes, ville écrite « Paris » : même restaurant, carte sans nouvelle annonce", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "8 rue de la paix" }, { client: "Paris" }], { memoire: HABITUELLE_PARIS, avant: { contenu: "Merci", il_y_a_jours: 3 } });
    expect(sorties[2].texte).toBe("Voici ton adresse sur la carte : 8 Rue de la Paix 75018 Paris. C'est bien ça ?");
    expect(panierComplet(b)).toMatchObject({ etablissement_id: BARBES, adresse: { ville: "Paris", confirmee: false } });
  });

  it("restaurant pas encore choisi, rue présente dans les deux villes : « Dans quelle ville ? » puis le restaurant de la ville choisie", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "8 rue de la paix" }, { client: "Paris", metadonnees: { interactif_choix: "Paris (VILLE:Paris)" } }]);
    expect(sorties[0].texte).toMatch(/Partage ta position ou écris-moi ta ville/);
    expect(sorties[1].texte).toMatch(/^Dans quelle ville \? Je trouve « 8 rue de la paix »/);
    expect(sorties[2].texte).toMatch(/Je te prépare ça depuis mon restaurant de Paris Barbès\. Voici ton adresse sur la carte : 8 Rue de la Paix 75018 Paris\. C'est bien ça \?$/);
    expect(b.table("restaurant_paniers")).toHaveLength(1);
    expect(panierComplet(b)).toMatchObject({ etablissement_id: BARBES, mode: "livraison", adresse: { ville: "Paris", confirmee: false } });
  });

  it("aucun établissement ne livre (Lyon) : une seule formulation, bouton « À emporter » au restaurant le plus proche", async () => {
    const { b, sorties } = await converser([{ client: "Je veux commander" }, { client: "3 rue de la République 69001 Lyon" }], { memoire: HABITUELLE_TOULOUSE, avant: { contenu: "Merci", il_y_a_jours: 3 } });
    expect(sorties[1].texte).toBe("Je ne livre pas encore à cette adresse 😔 Tu peux me donner une autre adresse, partager ta position, ou venir la chercher à mon restaurant de Toulouse Capitole.");
    expect(sorties[1].interactif).toMatchObject({ boutons: [{ id: "MODE:a_emporter", titre: "À emporter" }] });
    expect(panierComplet(b)).toMatchObject({ etablissement_id: TOULOUSE });
  });
});

// --- Paiement en ligne de test avec Stripe (règle France) --------------------------
import { connecterComptePaiement, enregistrerClePubliable } from "@/lib/restaurant/paiements/paiements";
import { traiterNotification, traiterPaiementsEnAttente } from "@/lib/restaurant/paiements/suivi-paiements";
import { compteAvecCles } from "@/lib/restaurant/paiements/paiements";
import { creerCommande, etablissementsCommande, refuserCommande } from "@/lib/restaurant/commandes";
import type { ArticlePanier } from "@/lib/restaurant/commandes-commun";

// API Stripe simulée (mode test) : session Checkout, paiement par la carte de
// test 4242 4242 4242 4242, remboursement.
function stripeTest() {
  const etat = { paye: false, montant: 1650, sessions: [] as URLSearchParams[] };
  const appels: { methode: string; chemin: string; idempotence: string | null }[] = [];
  const fetch: typeof globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const chemin = String(url).replace("https://api.stripe.com/v1", "");
    appels.push({ methode: init?.method ?? "GET", chemin, idempotence: new Headers(init?.headers).get("Idempotency-Key") });
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (chemin.startsWith("/webhook_endpoints") && init?.method === "POST") return json({ id: "we_demo", secret: "whsec_demo" });
    if (chemin === "/checkout/sessions" && init?.method === "POST") {
      const corps = new URLSearchParams(String(init.body ?? ""));
      etat.sessions.push(corps);
      if (corps.get("ui_mode") === "embedded_page") return json({ id: "cs_test_integre", client_secret: "cs_test_integre_secret_demo" });
      return json({ id: "cs_test_demo", url: "https://checkout.stripe.com/c/pay/cs_test_demo" });
    }
    if (chemin === "/payment_method_domains" && init?.method === "POST") return json({ id: "pmd_demo", domain_name: new URLSearchParams(String(init.body)).get("domain_name") });
    if (chemin.startsWith("/checkout/sessions/cs_test_integre/expire")) return json({ id: "cs_test_integre", status: "expired" });
    if (chemin.startsWith("/checkout/sessions/cs_test_demo/expire")) return json({ id: "cs_test_demo", status: "expired" });
    if (chemin.startsWith("/checkout/sessions/cs_test_demo"))
      return json(
        etat.paye
          ? { id: "cs_test_demo", status: "complete", payment_status: "paid", amount_total: etat.montant, currency: "eur", payment_intent: { id: "pi_demo", payment_method: { type: "card", card: {} } } }
          : { id: "cs_test_demo", status: "open", payment_status: "unpaid", amount_total: 1650, currency: "eur", payment_intent: null }
      );
    if (chemin === "/refunds" && init?.method === "POST") return json({ id: "re_demo" });
    return json({ data: [] });
  }) as typeof globalThis.fetch;
  return { etat, appels, fetch };
}

describe("restaurant de démonstration AkilAI Burger : paiement Stripe en mode test", () => {
  it("connexion de la clé rk_test, lien « Payer », paiement → « Payée » puis en cuisine, relance, refus avec remboursement automatique", async () => {
    const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 1 }) });
    remplirDemo(b, { etablissements: ["toulouse"] });
    b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO_DEMO, dernier_entrant_le: MIDI.toISOString(), statut: "ouvert", ia_active: true });
    b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa Diallo", telephone: "+33600000002" });
    if (!b.table("channel_accounts").length) b.inserer("channel_accounts", { id: NUMERO_DEMO, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33659888191", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
    const s = stripeTest();
    // Connexion dans Réglages → Paiement (clé restreinte de test).
    const compte = await connecterComptePaiement(b.client(), G, { etablissement_id: TOULOUSE, fournisseur: "stripe", cles: { cle: "rk_test_demoAkilaiBurger0123" } }, { fetch: s.fetch });
    expect(compte).toMatchObject({ fournisseur: "stripe", mode_test: true, notification: "webhook" });
    const etab = b.table("restaurant_etablissements")[0] as { paiement: Record<string, unknown>; paiement_connecte: string };
    expect(etab.paiement_connecte).toBe("stripe");
    // Règle France : livraison payée en ligne obligatoirement, retrait au choix.
    expect(etab.paiement.en_ligne).toEqual({ livraison: "obligatoire", a_emporter: "choix", sur_place: "choix" });

    // Commande livrée : en attente de paiement, jamais en cuisine avant.
    const [e] = await etablissementsCommande(b.client(), G);
    const articles = [
      { id: "l1", type: "produit", ref_id: "x", nom: "Classic Burger", prix_unitaire: 8.9, quantite: 1, options: [], choix: [], remarque: null },
      { id: "l2", type: "produit", ref_id: "y", nom: "Frites", prix_unitaire: 3.2, quantite: 1, options: [{ groupe: "Taille", nom: "M", prix: 0 }], choix: [], remarque: null },
      { id: "l3", type: "produit", ref_id: "z", nom: "Cola", prix_unitaire: 2.5, quantite: 1, options: [], choix: [], remarque: null },
    ] as unknown as ArticlePanier[];
    const annonces: unknown[] = [];
    const notifierEquipe = (async (_s: unknown, x: unknown) => (annonces.push(x), { envoyes: 0, raison: null })) as never;
    const c = await creerCommande(
      b.client(),
      {
        gestionnaireId: G,
        etablissement: e,
        conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT },
        contact: { nom: "Awa Diallo", telephone: "+33600000002" },
        articles,
        mode: "livraison",
        table_nom: null,
        creneau: null,
        adresse: { texte: "5 rue du Taur", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.6053, longitude: 1.4417, zone: "Centre (2 km)" },
        paiement: "en_ligne",
        nom_client: "Awa",
        remarque: null,
        frais: 1.9,
      },
      { fournisseurs: { fetch: s.fetch }, notifierEquipe, maintenant: () => MIDI }
    );
    expect(c.statut).toBe("attente_paiement");
    // Lien envoyé : page de paiement AkilAI ; sans clé publiable, elle renvoie vers la page Stripe.
    expect(c.lien_paiement?.url).toMatch(/^https:\/\/app\.akilai\.sn\/c\/[A-Za-z0-9]{12}$/);
    expect(b.table("restaurant_paiements")[0]).toMatchObject({ fournisseur: "stripe", mode_test: true, montant: 16.5, reference_externe: "cs_test_demo", url: "https://checkout.stripe.com/c/pay/cs_test_demo", interface: "heberge" });
    b.table("restaurant_paiements")[0].statut ??= "en_attente";
    expect((await lirePageCheckout(b.client(), c.lien_paiement!.code!, MIDI)).redirection).toBe("https://checkout.stripe.com/c/pay/cs_test_demo");
    expect(annonces).toHaveLength(0);

    // Valeur par défaut de la colonne en base (la base mémoire n'en a pas).
    b.table("restaurant_paiements")[0].statut ??= "en_attente";
    // Relance unique avant l'expiration (rappel_minutes = 10 avant la fin du lien de 30 min).
    const envoyes: string[] = [];
    const envoyer = (async (_c: unknown, p: { corps?: string; contentVariables?: Record<string, string> }) => (envoyes.push(p.corps ?? p.contentVariables?.["1"] ?? ""), { sid: `SM${envoyes.length}` })) as never;
    const creerContenu = (async () => "HXpayer") as never;
    const r1 = await traiterPaiementsEnAttente(b.client(), { maintenant: () => new Date(MIDI.getTime() + 21 * 60_000), fournisseurs: { fetch: s.fetch }, envoyer, creerContenu } as never);
    expect(r1.rappels).toBe(1);
    expect(envoyes.at(-1)).toMatch(/^Ta commande #001 \(16,50.€\) n'est pas encore payée/);

    // Paiement par carte de test puis notification de Stripe → « Payée », envoyée en cuisine.
    s.etat.paye = true;
    const lu = await compteAvecCles(b.client(), { etablissementId: TOULOUSE });
    await traiterNotification(b.client(), lu!, ["cs_test_demo"], { fournisseurs: { fetch: s.fetch }, notifierEquipe, maintenant: () => new Date(MIDI.getTime() + 22 * 60_000), envoyer, creerContenu } as never);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "nouvelle", paiement_statut: "payee", paiement_mode_test: true });
    expect(annonces).toHaveLength(1);
    expect(envoyes).toHaveLength(2);

    // Refus par le restaurant : remboursement automatique (Refunds : Écriture), idempotent.
    await refuserCommande(b.client(), G, { id: c.id, type: "affluence" }, { envoyer, creerContenu, paiements: { fetch: s.fetch }, maintenant: () => new Date(MIDI.getTime() + 25 * 60_000) } as never);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "refusee", paiement_statut: "remboursee", remboursement: { automatique: true, reference: "re_demo" } });
    expect(s.appels.find((a) => a.chemin === "/refunds")?.idempotence).toBe(`akilai-remboursement-${c.id}`);
    expect(envoyes.at(-1)).toBe("Désolé Awa, je ne peux pas prendre ta commande #001 tout de suite : j'ai trop de commandes en ce moment 😔 Tu peux réessayer d'ici une trentaine de minutes. Le remboursement est en cours.");
  });

  it("page de paiement AkilAI : clé publiable vérifiée, formulaire intégré, états de la page, repli vers la page Stripe, ancienne route", async () => {
    const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 1 }) });
    remplirDemo(b, { etablissements: ["toulouse"] });
    b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO_DEMO, dernier_entrant_le: MIDI.toISOString(), statut: "ouvert", ia_active: true });
    b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa Diallo", telephone: "+33600000002" });
    if (!b.table("channel_accounts").length) b.inserer("channel_accounts", { id: NUMERO_DEMO, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33659888191", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
    const s = stripeTest();
    await connecterComptePaiement(b.client(), G, { etablissement_id: TOULOUSE, fournisseur: "stripe", cles: { cle: "rk_test_51AbCdEfGhIjKlMnOp0123" } }, { fetch: s.fetch });

    // Clé publiable : forme, mode et compte comparés à la clé restreinte.
    await expect(enregistrerClePubliable(b.client(), G, { etablissement_id: TOULOUSE, publiable: "pk_live_51AbCdEfGhIjKlMnOpXYZ" }, { fetch: s.fetch })).rejects.toThrow(/même mode/);
    await expect(enregistrerClePubliable(b.client(), G, { etablissement_id: TOULOUSE, publiable: "pk_test_51ZzZzZzZzZzZzZzZzXYZ" }, { fetch: s.fetch })).rejects.toThrow(/deux comptes Stripe différents/);
    await expect(enregistrerClePubliable(b.client(), G, { etablissement_id: TOULOUSE, publiable: "sk_test_51AbCdEfGhIjKlMnOpXYZ" }, { fetch: s.fetch })).rejects.toThrow(/pas la clé publiable/);
    expect(await enregistrerClePubliable(b.client(), G, { etablissement_id: TOULOUSE, publiable: "pk_test_51AbCdEfGhIjKlMnOpXYZ" }, { fetch: s.fetch })).toEqual({ wallets: "ok" });
    expect(s.appels.filter((a) => a.chemin === "/payment_method_domains").length).toBeGreaterThan(0);

    const [e] = await etablissementsCommande(b.client(), G);
    const articles = [
      { id: "l1", type: "produit", ref_id: "x", nom: "Classic Burger", prix_unitaire: 8.9, quantite: 2, options: [{ groupe: "Sauce", nom: "Barbecue", prix: 0.5 }], choix: [], remarque: "Sans oignons" },
      { id: "l2", type: "produit", ref_id: "z", nom: "Cola", prix_unitaire: 2.5, quantite: 1, options: [], choix: [], remarque: null },
    ] as unknown as ArticlePanier[];
    const c = await creerCommande(
      b.client(),
      {
        gestionnaireId: G,
        etablissement: e,
        conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT },
        contact: { nom: "Awa Diallo", telephone: "+33600000002" },
        articles,
        mode: "livraison",
        table_nom: null,
        creneau: null,
        adresse: { texte: "5 rue du Taur", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.6053, longitude: 1.4417, zone: "Centre (2 km)" },
        paiement: "en_ligne",
        nom_client: "Awa",
        remarque: null,
        frais: 0,
      },
      { fournisseurs: { fetch: s.fetch }, notifierEquipe: (async () => ({ envoyes: 0, raison: null })) as never, maintenant: () => MIDI }
    );
    const code = c.lien_paiement!.code!;
    expect(code).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(c.lien_paiement!.url).toBe(`https://app.akilai.sn/c/${code}`);
    // Session Stripe intégrée : retour sur la page AkilAI seulement si le moyen l'exige.
    const session = s.etat.sessions.at(-1)!;
    expect(session.get("ui_mode")).toBe("embedded_page");
    expect(session.get("redirect_on_completion")).toBe("if_required");
    expect(session.get("return_url")).toBe(`https://app.akilai.sn/c/${code}?fin=1`);
    const ligne = b.table("restaurant_paiements")[0] as Record<string, unknown>;
    expect(ligne).toMatchObject({ interface: "integre", reference_externe: "cs_test_integre", code });
    expect(String(ligne.client_secret_chiffre)).not.toContain("cs_test_integre_secret_demo");
    ligne.statut ??= "en_attente";

    // Page : restaurant, récapitulatif, mode, adresse, formulaire intégré, retour WhatsApp.
    const page = await lirePageCheckout(b.client(), code, MIDI);
    expect(page).toMatchObject({ etat: "a_payer", modeTest: true, tu: true, whatsapp: "https://wa.me/33659888191", redirection: null, integre: { publiable: "pk_test_51AbCdEfGhIjKlMnOpXYZ", clientSecret: "cs_test_integre_secret_demo" } });
    expect(page.restaurant.nom).toBe("AkilAI Burger – Toulouse Capitole");
    expect(page.recap).toMatchObject({ numero: "#001", mode: "Livraison", total: expect.stringMatching(/^20,30.€$/) });
    expect(page.recap!.lignes[0]).toMatchObject({ libelle: "2 × Classic Burger", detail: "Barbecue (+0,50 €) · Remarque : Sans oignons".replace(/ €/g, "\u00a0€") });
    expect(page.recap!.adresse).toMatch(/5 rue du Taur/);
    // Code inconnu ou malformé : rien n'est lu.
    expect((await lirePageCheckout(b.client(), "ZZZZZZZZZZZZ", MIDI)).etat).toBe("introuvable");
    expect((await lirePageCheckout(b.client(), "../../etc", MIDI)).etat).toBe("introuvable");

    // La page ne confirme rien : tant que le webhook n'est pas passé, « à payer ».
    expect(await etatPageCheckout(b.client(), code, MIDI)).toBe("a_payer");
    // Repli : formulaire qui ne s'ouvre pas → page Stripe hébergée, une seule fois.
    const url = await basculerVersPageHebergee(b.client(), code, { fetch: s.fetch }, MIDI);
    expect(url).toBe("https://checkout.stripe.com/c/pay/cs_test_demo");
    expect(b.table("restaurant_paiements")[0]).toMatchObject({ interface: "heberge", reference_externe: "cs_test_demo", client_secret_chiffre: null });
    expect(s.appels.some((a) => a.chemin === "/checkout/sessions/cs_test_integre/expire")).toBe(true);
    expect(await basculerVersPageHebergee(b.client(), code, { fetch: s.fetch }, MIDI)).toBe("https://checkout.stripe.com/c/pay/cs_test_demo");
    expect(s.etat.sessions.filter((x) => x.get("ui_mode") !== "embedded_page")).toHaveLength(1);
    // Carte seule (Apple Pay et Google Pay en font partie) : pas de Bancontact, EPS…
    expect(s.etat.sessions.length).toBeGreaterThan(1);
    expect(s.etat.sessions.every((x) => x.getAll("payment_method_types[0]").join() === "card")).toBe(true);

    // Paiement confirmé par Stripe → page « payée ».
    s.etat.paye = true;
    s.etat.montant = 2030;
    const lu = await compteAvecCles(b.client(), { etablissementId: TOULOUSE });
    await traiterNotification(b.client(), lu!, ["cs_test_demo"], { fournisseurs: { fetch: s.fetch }, notifierEquipe: (async () => ({ envoyes: 0, raison: null })) as never, maintenant: () => new Date(MIDI.getTime() + 60_000), envoyer: (async () => ({ sid: "SM1" })) as never } as never);
    expect(await etatPageCheckout(b.client(), code, MIDI)).toBe("payee");
    // Expiré, annulé.
    expect(etatCheckout({ statut: "en_attente", expire_le: new Date(MIDI.getTime() - 1).toISOString() }, { statut: "attente_paiement", paiement_statut: "a_payer" }, MIDI)).toBe("expiree");
    expect(etatCheckout({ statut: "annulee", expire_le: null }, { statut: "annulee", paiement_statut: "a_payer" }, MIDI)).toBe("annulee");
    expect(etatCheckout({ statut: "payee", expire_le: null }, { statut: "refusee", paiement_statut: "remboursee" }, MIDI)).toBe("annulee");
  });
});
