import { describe, expect, it } from "vitest";
import { createCipheriv, createDecipheriv, publicEncrypt, randomBytes, constants } from "node:crypto";
import { genererClesFlow } from "@/lib/restaurant/flows/chiffrement-flow";
import { traiterRequeteFlow } from "@/lib/restaurant/flows/flows";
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
