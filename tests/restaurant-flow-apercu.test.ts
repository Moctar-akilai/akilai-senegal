import { describe, expect, it } from "vitest";
import { createCipheriv, createDecipheriv, publicEncrypt, randomBytes, constants } from "node:crypto";
import { genererClesFlow } from "@/lib/restaurant/flows/chiffrement-flow";
import { traiterRequeteFlow } from "@/lib/restaurant/flows/flows";
import { construireFlowJson } from "@/lib/restaurant/flows/flow-commun";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { creerFauxSupabase } from "./faux-supabase";
import type { MenuCompact } from "@/lib/restaurant/menu-commun";

// Aperçu interactif du Gestionnaire WhatsApp : jeton « flows-builder-… »
// sans session chez nous → menu de l'établissement du numéro, rien en base.

process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
const { publique, privee } = genererClesFlow();
const PRIVEE_CHIFFREE = chiffrerCleApi(privee);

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

const MENU = {
  devise: "EUR",
  ouvert: true,
  raison: null,
  categories: [{ nom: "Burgers", produits: [{ id: "p1", ref: "P1", nom: "Burger Royal", prix: 12.5, options: [] }] }],
  formules: [],
} as unknown as MenuCompact;

function base() {
  return creerFauxSupabase((a) => {
    if (a.table === "restaurant_flows") return { data: { gestionnaire_id: "g-1", cle_privee_chiffree: PRIVEE_CHIFFREE } };
    if (a.table === "restaurant_flow_sessions") return { data: null };
    if (a.table === "restaurant_etablissements") {
      const parCompte = a.filtres.some((f) => f[1] === "channel_account_id");
      return { data: parCompte ? { id: "etab-1" } : { experience: { ton: "tutoiement" } } };
    }
    return {};
  });
}

describe("menu WhatsApp : aperçu du Gestionnaire WhatsApp", () => {
  it("jeton flows-builder- : menu de l'établissement du numéro, aucun panier lu ni écrit", async () => {
    const { client, appels } = base();
    const r = requete({ action: "INIT", flow_token: "flows-builder-9339ac44", version: "3.0" });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU, images: false });
    expect(rep.statut).toBe(200);
    // INIT : seul l'écran d'entrée ACCUEIL est permis.
    expect(r.lire(rep.corps).screen).toBe("ACCUEIL");
    expect(appels.some((a) => a.table === "restaurant_paniers")).toBe(false);
  });

  it("« Voir le menu » depuis l'accueil : catégories du menu de l'établissement", async () => {
    const { client, appels } = base();
    const r = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "ACCUEIL", data: { action: "menu" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU, images: false });
    const ecran = r.lire(rep.corps);
    expect(ecran.screen).toBe("CATEGORIES");
    expect(ecran.data.categories[0].title).toBe("Burgers");
    expect(appels.some((a) => a.table === "restaurant_paniers")).toBe(false);
  });

  it("ajout depuis la fiche pendant l'aperçu : fiche réaffichée avec la confirmation, rien n'est enregistré", async () => {
    const { client, appels } = base();
    const r = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "PRODUIT", data: { ref: "P1", categorie: "c1", quantite: "1" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU, images: false });
    expect(rep.statut).toBe(200);
    const e = r.lire(rep.corps);
    expect(e.screen).toBe("PRODUIT");
    expect(e.data.message).toContain("Burger Royal ajouté");
    expect(appels.some((a) => a.table === "restaurant_paniers")).toBe(false);
  });

  it("autre jeton inconnu : toujours 427", async () => {
    const { client } = base();
    const r = requete({ action: "INIT", flow_token: "jeton-inconnu-1234567890" });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU, images: false });
    expect(rep.statut).toBe(427);
    expect(rep.motif).toBe("jeton_inconnu_ou_expire");
  });
});

// Rejoue le parcours du test du 25/12 à 02:32 et valide chaque réponse contre le
// Flow JSON publié : écran permis par le routing_model depuis l'écran
// d'origine, champs déclarés tous présents, aucun champ en trop, bons types.
function verifierContreFlow(de: string, reponse: { screen: string; data: Record<string, unknown> }) {
  const f = construireFlowJson();
  const routes = f.routing_model as Record<string, string[]>;
  expect(de === reponse.screen || (routes[de] ?? []).includes(reponse.screen), `${de} → ${reponse.screen}`).toBe(true);
  const ecran = f.screens.find((x) => x.id === reponse.screen) as { data?: Record<string, { type: string }> };
  const declares = ecran.data ?? {};
  expect(Object.keys(reponse.data).sort()).toEqual(Object.keys(declares).sort());
  for (const [nom, def] of Object.entries(declares)) {
    const v = reponse.data[nom];
    const type = Array.isArray(v) ? "array" : typeof v;
    expect(type, `${reponse.screen}.${nom}`).toBe(def.type);
  }
}

describe("menu WhatsApp v3 : panier de plusieurs plats, rejoué contre le Flow JSON", () => {
  const MENU_V3 = {
    ...MENU,
    categories: [
      {
        nom: "Burgers",
        produits: [
          {
            id: "p1",
            ref: "P1",
            nom: "Burger Royal",
            prix: 12.5,
            description: "Steak, cheddar",
            options: [{ nom: "Cuisson", obligatoire: true, choix: "unique", min: 1, max: 1, options: [{ nom: "À point", prix: 0 }, { nom: "Bien cuit", prix: 0 }] }],
          },
          { id: "p2", ref: "P2", nom: "Frites", prix: 3.5, options: [] },
        ],
      },
      { nom: "Boissons", produits: [{ id: "p3", ref: "P3", nom: "Coca", prix: 2.5, options: [] }] },
    ],
  } as unknown as MenuCompact;

  // Session réelle + panier gardé en mémoire (comme restaurant_paniers).
  function avecSession() {
    let ligne: Record<string, unknown> | null = null;
    const ecritures: string[] = [];
    const { client } = creerFauxSupabase((a) => {
      if (a.table === "restaurant_flows") return { data: { gestionnaire_id: "g-1", cle_privee_chiffree: PRIVEE_CHIFFREE } };
      if (a.table === "restaurant_flow_sessions")
        return { data: { jeton: "jeton-de-session-0123456789", gestionnaire_id: "g-1", channel_account_id: "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", conversation_id: "conv-1", contact_id: "ct-1", etablissement_id: "etab-1", expire_le: "2999-01-01T00:00:00Z", termine_le: null } };
      if (a.table === "restaurant_etablissements") return { data: { experience: { ton: "tutoiement" } } };
      if (a.table === "restaurant_paniers") {
        if (a.operation === "select" && !a.valeurs) return { data: ligne };
        if (a.operation === "insert" || a.operation === "update") {
          ecritures.push(a.operation);
          ligne = { ...(ligne ?? { id: "panier-1" }), ...(a.valeurs as Record<string, unknown>) };
          return { data: { id: "panier-1" } };
        }
      }
      return {};
    });
    const etape = async (de: string, action: string, data?: Record<string, unknown>) => {
      const r = requete({ version: "3.0", flow_token: "jeton-de-session-0123456789", action, screen: de, ...(data ? { data } : {}) });
      const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU_V3, images: false });
      expect(rep.statut).toBe(200);
      const e = r.lire(rep.corps) as { screen: string; data: Record<string, unknown> };
      verifierContreFlow(de, e);
      return e;
    };
    return { etape, ecritures, panier: () => ligne };
  }

  it("ACCUEIL → CATEGORIES → plusieurs plats → fiche à options → panier modifié → enregistrer", async () => {
    const { etape, ecritures, panier } = avecSession();
    // « Voir le menu » (WhatsApp n'envoie pas la clé « action »).
    const categories = await etape("ACCUEIL", "data_exchange", { ouvrir: "menu" });
    expect(categories.screen).toBe("CATEGORIES");
    expect(categories.data.panier_visible).toBe(false);

    const plats = await etape("CATEGORIES", "data_exchange", { categorie: "c1" });
    expect(plats.screen).toBe("PRODUITS");
    expect((plats.data.produits as { description: string }[])[0].description).toContain("à composer");

    // Frites × 2 : ajout direct, même écran, bandeau à jour.
    const apresFrites = await etape("PRODUITS", "data_exchange", { produit: "P2", quantite: "2", categorie: "c1" });
    expect(apresFrites.screen).toBe("PRODUITS");
    expect(apresFrites.data.message).toBe("✓ 2 × Frites ajoutés au panier");
    expect(apresFrites.data.lien_panier).toBe("Voir mon panier · 2 articles · 7,00 €");
    expect(ecritures).toEqual(["insert"]);

    // Burger : options obligatoires → fiche, puis ajout → fiche avec confirmation.
    const fiche = await etape("PRODUITS", "data_exchange", { produit: "P1", quantite: "1", categorie: "c1" });
    expect(fiche.screen).toBe("PRODUIT");
    const apresBurger = await etape("PRODUIT", "data_exchange", { ref: "P1", categorie: "c1", quantite: "1", r1: "À point" });
    expect(apresBurger.screen).toBe("PRODUIT");
    expect(String(apresBurger.data.message)).toContain("1 × Burger Royal ajouté");
    expect(apresBurger.data.lien_panier).toBe("Voir mon panier · 3 articles · 19,50 €");

    // Flèche de retour jusqu'aux catégories (refresh_on_back), puis autre catégorie.
    const retourCategories = await etape("CATEGORIES", "BACK");
    expect(retourCategories.screen).toBe("CATEGORIES");
    expect(retourCategories.data.lien_panier).toBe("Voir mon panier · 3 articles · 19,50 €");
    await etape("CATEGORIES", "data_exchange", { categorie: "c2" });
    await etape("PRODUITS", "data_exchange", { produit: "P3", quantite: "1", categorie: "c2" });

    // « Voir mon panier » depuis la liste.
    const vue = await etape("PRODUITS", "data_exchange", { vers_panier: "Voir mon panier · 4 articles · 22,00 €" });
    expect(vue.screen).toBe("PANIER");
    expect(String(vue.data.lignes).split("\n")).toHaveLength(3);
    expect(vue.data.a_articles).toBe(true);

    // Quantités : frites à 1, coca retiré (0) — même écran.
    const lignes = vue.data.lignes_options as { id: string; title: string }[];
    const frites = lignes.find((l) => l.title.includes("Frites"))!.id;
    const coca = lignes.find((l) => l.title.includes("Coca"))!.id;
    const q1 = await etape("PANIER", "data_exchange", { ligne: frites, nouvelle_quantite: "1" });
    expect(q1.data.message).toBe("✓ Frites : quantité 1");
    const q0 = await etape("PANIER", "data_exchange", { ligne: coca, nouvelle_quantite: "0" });
    expect(q0.data.message).toBe("✓ Coca retiré du panier");
    expect(q0.data.totaux).toBe("Sous-total : 16,00 €");
    // Lien « Mettre à jour » sans choix (valeurs vides non transmises) : panier réaffiché.
    const vide = await etape("PANIER", "data_exchange", {});
    expect(vide.screen).toBe("PANIER");

    // Panier gardé côté serveur à chaque changement.
    const articles = (panier()?.articles ?? []) as { nom: string; quantite: number }[];
    expect(articles.map((a) => `${a.quantite} × ${a.nom}`).sort()).toEqual(["1 × Burger Royal", "1 × Frites"]);
  });

  it("Flow JSON v3 : routes en avant, aucune clé « action » dans les charges, panier terminal", () => {
    const f = construireFlowJson();
    const texte = JSON.stringify(f);
    expect(texte).not.toContain('"action":');
    const ordre = ["ACCUEIL", "CATEGORIES", "PRODUITS", "PRODUIT", "PANIER"];
    for (const [de, vers] of Object.entries(f.routing_model as Record<string, string[]>)) for (const v of vers) expect(ordre.indexOf(v)).toBeGreaterThan(ordre.indexOf(de));
    expect(f.screens.find((x) => x.id === "PANIER")?.terminal).toBe(true);
  });

  it("charges sans « action » : action déduite de l'écran d'origine", async () => {
    const { client } = base();
    const r1 = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "CATEGORIES", data: { categorie: "c1" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r1.corps, { menu: async () => MENU_V3, images: false });
    expect(r1.lire(rep.corps).screen).toBe("PRODUITS");
  });

  it("notification d'erreur du client WhatsApp : accusé de réception", async () => {
    const { client } = base();
    const r = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "ACCUEIL", data: { error: "INVALID_SCREEN", error_message: "Invalid screen" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { images: false });
    expect(r.lire(rep.corps)).toEqual({ data: { acknowledged: true } });
    expect(rep.motif).toBe("erreur_signalee");
  });
});
