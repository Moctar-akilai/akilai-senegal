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

  it("ajout au panier pendant l'aperçu : écran du panier, rien n'est enregistré", async () => {
    const { client, appels } = base();
    const r = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "PRODUIT", data: { action: "ajouter", ref: "P1", categorie: "c1", quantite: "1" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU, images: false });
    expect(rep.statut).toBe(200);
    expect(r.lire(rep.corps).screen).toBe("PANIER");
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

describe("menu WhatsApp : parcours ACCUEIL → CATEGORIES → PRODUITS → PRODUIT → PANIER", () => {
  const MENU_OPTIONS = {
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
        ],
      },
    ],
  } as unknown as MenuCompact;

  async function etape(donnees: Record<string, unknown>) {
    const { client } = base();
    const r = requete({ version: "3.0", flow_token: "flows-builder-9339ac44", ...donnees });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU_OPTIONS, images: false });
    expect(rep.statut).toBe(200);
    return r.lire(rep.corps) as { screen: string; data: Record<string, unknown> };
  }

  it("chaque réponse respecte le routing_model et les données déclarées", async () => {
    // « Voir le menu » depuis l'accueil, sans « action » dans la charge (comme le 25/12 à 02:32).
    const categories = await etape({ action: "data_exchange", screen: "ACCUEIL", data: {} });
    expect(categories.screen).toBe("CATEGORIES");
    verifierContreFlow("ACCUEIL", categories);
    const idCategorie = (categories.data.categories as { id: string }[])[0].id;

    const produits = await etape({ action: "data_exchange", screen: "CATEGORIES", data: { action: "categorie", categorie: idCategorie } });
    expect(produits.screen).toBe("PRODUITS");
    verifierContreFlow("CATEGORIES", produits);

    const produit = await etape({ action: "data_exchange", screen: "PRODUITS", data: { action: "produit", produit: "P1", categorie: idCategorie } });
    expect(produit.screen).toBe("PRODUIT");
    verifierContreFlow("PRODUITS", produit);

    const panier = await etape({ action: "data_exchange", screen: "PRODUIT", data: { action: "ajouter", ref: "P1", categorie: idCategorie, quantite: "1", remarque: "", r1: "À point" } });
    expect(panier.screen).toBe("PANIER");
    verifierContreFlow("PRODUIT", panier);
    expect(String(panier.data.lignes)).toContain("Burger Royal");

    // Lien « Voir ma commande » depuis les catégories.
    const panierDirect = await etape({ action: "data_exchange", screen: "CATEGORIES", data: { action: "panier" } });
    verifierContreFlow("CATEGORIES", panierDirect);
    // Retour par la flèche (refresh_on_back) sur les catégories.
    const retour = await etape({ action: "BACK", screen: "CATEGORIES" });
    verifierContreFlow("CATEGORIES", retour);
  });

  it("charges sans « action » : action déduite de l'écran d'origine", async () => {
    const { client } = base();
    const r1 = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "CATEGORIES", data: { categorie: "c1" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r1.corps, { menu: async () => MENU_OPTIONS, images: false });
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
