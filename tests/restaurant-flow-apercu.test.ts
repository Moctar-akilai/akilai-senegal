import { describe, expect, it } from "vitest";
import { createCipheriv, createDecipheriv, publicEncrypt, randomBytes, constants } from "node:crypto";
import { genererClesFlow } from "@/lib/restaurant/flows/chiffrement-flow";
import { flowAJour, flowJsonVersion, traiterRequeteFlow, versionDeRequete } from "@/lib/restaurant/flows/flows";
import * as v3 from "@/lib/restaurant/flows/flow-v3";
import { ACCUEIL_PAR_DEFAUT, champsDeclares, contientEmoji, construireFlowJson, ecranCategories, ecranExtra, extrasPanier, optionsAccueil, empreinteAccueil, type AccueilFlow, ecranProduits, ecranRecap, FIN_NEUTRE, FLOW_VERSION, IDENTIFIANT_ECRAN_VALIDE, LIMITES_FLOW, lireVersionFlow, nomEcran, TAILLE_MAX_FLOW_JSON, TOURS_FLOW } from "@/lib/restaurant/flows/flow-commun";
import { completerSelonModele } from "@/lib/restaurant/flows/modele-donnees";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { creerFauxSupabase } from "./faux-supabase";
import type { MenuCompact } from "@/lib/restaurant/menu-commun";
import { panierVide } from "@/lib/restaurant/commandes-commun";

// Écran d'accueil figé à la publication (catégories du restaurant).
const ACCUEIL_TEST: AccueilFlow = { categories: ["Burgers", "Boissons", "Desserts"], formules: true, dernieres: true, tutoiement: true };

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
    expect(ecran.screen).toBe("CATEGORIES_A");
    expect(ecran.data.elements[0]["main-content"].title).toBe("Burgers");
    expect(appels.some((a) => a.table === "restaurant_paniers")).toBe(false);
  });

  it("ajout depuis la fiche pendant l'aperçu : retour aux catégories avec la confirmation, rien n'est enregistré", async () => {
    const { client, appels } = base();
    const r = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "PRODUIT_A", data: { ref: "P1", categorie: "c1", quantite: "1", ajout: "1" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU, images: false });
    expect(rep.statut).toBe(200);
    const e = r.lire(rep.corps);
    expect(e.screen).toBe("CATEGORIES_B");
    expect(e.data.liste_titre).toContain("Burger Royal ajouté");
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

// --- Règles de Meta (doc « Flow JSON », « Components », codes d'erreur) ---------
type Composant = { type: string; name?: string; [k: string]: unknown };
type Ecran = { id: string; terminal?: boolean; data?: Record<string, { type: string }>; layout: { children: Composant[] } };

const identifiantEcranValide = (id: string) => IDENTIFIANT_ECRAN_VALIDE.test(id);

// Vérifie le Flow JSON publié contre les règles de validation de Meta.
function verifierFlowJson(f: { routing_model: Record<string, string[]>; screens: unknown[] } = construireFlowJson()) {
  const ecrans = f.screens as unknown as Ecran[];
  const routes = f.routing_model as Record<string, string[]>;
  const ids = ecrans.map((e) => e.id);
  expect(ids.length).toBeLessThanOrEqual(100); // MAX_SCREENS_NUMBER
  // Identifiants d'écrans : lettres et « _ » seulement (refus Meta du 29/12 sur « CATEGORIES_1 »).
  for (const id of [...ids, ...Object.keys(f.routing_model), ...Object.values(f.routing_model).flat()]) expect(identifiantEcranValide(id), id).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
  expect(Object.keys(routes).sort()).toEqual([...ids].sort());
  // Routes : écrans existants, jamais l'écran lui-même, 10 branches au plus par écran.
  for (const [de, vers] of Object.entries(routes)) {
    expect(vers.length, de).toBeLessThanOrEqual(10);
    for (const v of vers) {
      expect(ids).toContain(v);
      expect(v).not.toBe(de);
    }
  }
  // Graphe sans cycle (« Loop detected in the routing model »).
  const etat = new Map<string, number>();
  const visiter = (n: string): void => {
    expect(etat.get(n), `cycle par ${n}`).not.toBe(1);
    if (etat.get(n) === 2) return;
    etat.set(n, 1);
    for (const v of routes[n] ?? []) visiter(v);
    etat.set(n, 2);
  };
  visiter("ACCUEIL");
  // Un seul écran d'entrée (sans arête entrante), tous atteignables, chaque chemin finit sur un terminal.
  const entrants = new Set(Object.values(routes).flat());
  expect(ids.filter((i) => !entrants.has(i))).toEqual(["ACCUEIL"]);
  expect([...etat.keys()].sort()).toEqual([...ids].sort());
  for (const e of ecrans) if (!(routes[e.id] ?? []).length) expect(e.terminal, `${e.id} sans route doit être terminal`).toBe(true);
  for (const e of ecrans) {
    const enfants = e.layout.children;
    const compte = (t: string) => enfants.filter((c) => c.type === t).length;
    expect(enfants.length).toBeLessThanOrEqual(50);
    expect(compte("Footer")).toBeLessThanOrEqual(1);
    expect(compte("EmbeddedLink")).toBeLessThanOrEqual(2);
    expect(compte("Image")).toBeLessThanOrEqual(3);
    if (e.terminal) expect(compte("Footer"), `${e.id} : Footer obligatoire`).toBe(1);
    // Longueurs des textes fixes (doc Meta « Components »).
    for (const c of enfants) {
      const fixe = (v: unknown) => typeof v === "string" && !v.includes("${");
      const max: Record<string, [string, number][]> = {
        Footer: [["label", 35]],
        TextHeading: [["text", 80]],
        TextSubheading: [["text", 80]],
        TextBody: [["text", 4096]],
        TextCaption: [["text", 409]],
        TextInput: [["label", 20], ["helper-text", 80]],
        Dropdown: [["label", 20]],
        RadioButtonsGroup: [["label", 30]],
        CheckboxGroup: [["label", 30]],
        NavigationList: [["label", 80], ["description", 300]],
      };
      if ((c.type === "Footer" || c.type === "EmbeddedLink") && fixe(c[c.type === "Footer" ? "label" : "text"]))
        expect(contientEmoji(String(c[c.type === "Footer" ? "label" : "text"])), `${e.id}.${c.type} sans émoji`).toBe(false);
      for (const [cle, n] of max[c.type] ?? []) if (fixe(c[cle])) expect((c[cle] as string).length, `${e.id}.${c.type}.${cle}`).toBeLessThanOrEqual(n);
      if (c.type === "Dropdown" && Array.isArray(c["data-source"])) expect((c["data-source"] as unknown[]).length).toBeLessThanOrEqual(200);
    }
    // NavigationList : seule sur l'écran, 2 au plus, jamais sur un terminal.
    if (compte("NavigationList")) {
      expect(enfants.every((c) => c.type === "NavigationList"), e.id).toBe(true);
      expect(compte("NavigationList")).toBeLessThanOrEqual(2);
      expect(e.terminal).toBeFalsy();
    }
    const texte = JSON.stringify(enfants);
    // « complete » seulement sur un écran terminal ; jamais de clé « action » dans une charge.
    if (texte.includes('"complete"')) expect(e.terminal, e.id).toBe(true);
    expect(texte).not.toContain('"action":');
    // Chaque ${data.x} est déclaré ; chaque ${form.x} est un composant de l'écran.
    for (const m of texte.matchAll(/\$\{data\.([a-z0-9_]+)\}/gi)) expect(Object.keys(e.data ?? {}), `${e.id} : data.${m[1]}`).toContain(m[1]);
    const noms = enfants.map((c) => c.name).filter(Boolean);
    for (const m of texte.matchAll(/\$\{form\.([a-z0-9_]+)\}/gi)) expect(noms, `${e.id} : form.${m[1]}`).toContain(m[1]);
    // Données déclarées avec un exemple.
    for (const [nom, def] of Object.entries(e.data ?? {})) expect(def, `${e.id}.${nom}`).toHaveProperty("__example__");
  }
  return f;
}

// Ce que voit l'écran : WhatsApp retire de la réponse les clés réservées
// (« error_message » s'affiche en bandeau d'erreur et n'arrive jamais dans
// les données de l'écran, journal du 29/12 à 03:06:44 sur PRODUIT_A). Les
// données restantes doivent correspondre exactement au data model déclaré :
// aucune clé requise manquante, aucune clé en trop, aucun type faux.
function verifierModeleStrict(declares: Record<string, { type: string; items?: unknown }>, reponse: { screen: string; data: Record<string, unknown> }) {
  const vues = Object.fromEntries(Object.entries(reponse.data).filter(([k]) => k !== "error_message"));
  if ("error_message" in reponse.data) expect(typeof reponse.data.error_message, `${reponse.screen}.error_message`).toBe("string");
  expect(Object.keys(declares), `${reponse.screen} : clé réservée déclarée`).not.toContain("error_message");
  expect(Object.keys(vues).sort(), `${reponse.screen} : clés`).toEqual(Object.keys(declares).sort());
  for (const [nom, def] of Object.entries(declares)) {
    const v = vues[nom];
    const type = Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
    expect(type, `${reponse.screen}.${nom}`).toBe(def.type);
    if (def.type === "number") expect(Number.isFinite(v as number), `${reponse.screen}.${nom}`).toBe(true);
    if (def.type === "array" && (def.items as { type?: string } | undefined)?.type === "string") for (const x of v as unknown[]) expect(typeof x).toBe("string");
  }
}

// Règles des composants de Meta appliquées aux données réelles d'une réponse
// (les références ${data.x} du Flow JSON sont résolues), pour ne plus les
// découvrir une à une sur le téléphone : listes de navigation (1 à 20
// éléments, longueurs, identifiants uniques, add-ons « start »/« end » sur
// tous les éléments ou aucun, journal du 29/12 à 03:16:47, badge sur un seul
// élément), groupes d'options et listes déroulantes (source non vide,
// identifiants uniques, longueurs, valeur initiale parmi les options),
// textes et libellés (longueurs).
type Noeud = Record<string, unknown> & { type?: string; children?: Noeud[] };
function resoudre(v: unknown, data: Record<string, unknown>): unknown {
  if (typeof v !== "string") return v;
  const m = /^\$\{data\.([A-Za-z0-9_]+)\}$/.exec(v);
  if (m) return data[m[1]];
  return v.replace(/\$\{data\.([A-Za-z0-9_]+)\}/g, (_, k) => String(data[k] ?? ""));
}
const TEXTE_MAX: Record<string, number> = { TextHeading: 80, TextSubheading: 80, TextBody: 4096, TextCaption: 409 };
function verifierComposants(ecran: { id: string; layout: { children: unknown[] } }, data: Record<string, unknown>) {
  const ou = (n: Noeud, champ: string) => `${ecran.id} ${n.type}${n.name ? ` '${n.name}'` : ""} ${champ}`;
  const parcourir = (noeuds: unknown[]) => {
    for (const brut of noeuds) {
      const n = brut as Noeud;
      const val = (k: string) => resoudre(n[k], data);
      if (n.type && n.type in TEXTE_MAX) expect(String(val("text")).length, ou(n, "text")).toBeLessThanOrEqual(TEXTE_MAX[n.type]);
      if (n.type === "Footer") expect(String(val("label")).length, ou(n, "label")).toBeLessThanOrEqual(35);
      // Émoji dans un lien ou un bouton du bas : losange « ? » sur le téléphone.
      if (n.type === "Footer") expect(contientEmoji(String(val("label"))), ou(n, "label sans émoji")).toBe(false);
      if (n.type === "EmbeddedLink") expect(contientEmoji(String(val("text"))), ou(n, "text sans émoji")).toBe(false);
      if (n.type === "TextInput" || n.type === "Dropdown") expect(String(val("label")).length, ou(n, "label")).toBeLessThanOrEqual(20);
      if (n.type === "RadioButtonsGroup" || n.type === "CheckboxGroup") expect(String(val("label")).length, ou(n, "label")).toBeLessThanOrEqual(30);
      if (n.type === "Image") expect(String(val("src")).length, ou(n, "src")).toBeGreaterThan(0);
      if (n.type === "RadioButtonsGroup" || n.type === "CheckboxGroup" || n.type === "Dropdown") {
        const options = val("data-source") as { id: string; title: string; description?: string }[];
        expect(Array.isArray(options) && options.length > 0, ou(n, "data-source non vide")).toBe(true);
        expect(options.length, ou(n, "data-source")).toBeLessThanOrEqual(n.type === "Dropdown" ? 200 : 20);
        expect(new Set(options.map((o) => o.id)).size, ou(n, "identifiants uniques")).toBe(options.length);
        for (const o of options) {
          expect(typeof o.id === "string" && o.id.length > 0, ou(n, "id")).toBe(true);
          expect(o.title.length, ou(n, `title « ${o.title} »`)).toBeLessThanOrEqual(30);
          expect((o.description ?? "").length, ou(n, "description")).toBeLessThanOrEqual(300);
        }
        const init = val("init-value");
        const ids = options.map((o) => o.id);
        if (typeof init === "string" && init) expect(ids, ou(n, "init-value")).toContain(init);
        if (Array.isArray(init)) for (const x of init) expect(ids, ou(n, "init-value")).toContain(x);
        if (n.type === "CheckboxGroup") {
          const max = val("max-selected-items");
          const min = val("min-selected-items");
          if (typeof max === "number") expect(max, ou(n, "max-selected-items")).toBeLessThanOrEqual(options.length);
          if (typeof min === "number" && typeof max === "number") expect(min, ou(n, "min ≤ max")).toBeLessThanOrEqual(max);
        }
      }
      if (n.type === "NavigationList") {
        expect(String(val("label") ?? "").length, ou(n, "label")).toBeLessThanOrEqual(80);
        expect(String(val("description") ?? "").length, ou(n, "description")).toBeLessThanOrEqual(300);
        const items = val("list-items") as { id: string; "main-content": Record<string, string>; start?: Record<string, string>; end?: Record<string, string>; badge?: string; "on-click-action": { name: string; payload: Record<string, string> } }[];
        expect(items.length, ou(n, "éléments")).toBeGreaterThanOrEqual(1);
        expect(items.length, ou(n, "éléments")).toBeLessThanOrEqual(20);
        expect(new Set(items.map((x) => x.id)).size, ou(n, "identifiants uniques")).toBe(items.length);
        for (const addon of ["start", "end"] as const) {
          const avec = items.filter((x) => x[addon]).length;
          expect(avec === 0 || avec === items.length, ou(n, `add-on « ${addon} » sur ${avec} élément(s) sur ${items.length}`)).toBe(true);
        }
        expect(items.filter((x) => x.badge).length, ou(n, "badge")).toBeLessThanOrEqual(1);
        for (const x of items) {
          expect(x["main-content"].title.length, ou(n, "title")).toBeGreaterThan(0);
          expect(x["main-content"].title.length, ou(n, "title")).toBeLessThanOrEqual(30);
          expect((x["main-content"].description ?? "").length, ou(n, "description")).toBeLessThanOrEqual(20);
          expect((x["main-content"].metadata ?? "").length, ou(n, "metadata")).toBeLessThanOrEqual(80);
          if (x.start) expect(String(x.start.image ?? "").length, ou(n, "start.image")).toBeGreaterThan(0);
          if (x.end) {
            expect(Object.keys(x.end).length, ou(n, "end vide")).toBeGreaterThan(0);
            for (const v of Object.values(x.end)) expect(v.length, ou(n, `end « ${v} »`)).toBeLessThanOrEqual(10);
          }
          expect(["data_exchange", "navigate"], ou(n, "on-click-action")).toContain(x["on-click-action"].name);
        }
      }
      if (Array.isArray(n.children)) parcourir(n.children);
    }
  };
  parcourir(ecran.layout.children);
}

// Réponse du point de terminaison : écran permis depuis l'écran d'origine,
// champs déclarés tous présents et du bon type, limites des composants.
function verifierContreFlow(de: string, reponse: { screen: string; data: Record<string, unknown> }) {
  const f = construireFlowJson();
  const routes = f.routing_model as Record<string, string[]>;
  expect(de === reponse.screen || (routes[de] ?? []).includes(reponse.screen), `${de} → ${reponse.screen}`).toBe(true);
  const ecran = (f.screens as unknown as Ecran[]).find((x) => x.id === reponse.screen)!;
  verifierModeleStrict(ecran.data ?? {}, reponse);
  verifierComposants(ecran, reponse.data);
  if (ecran.layout.children.some((c) => c.type === "NavigationList")) {
    expect(String(reponse.data.liste_titre).length).toBeLessThanOrEqual(LIMITES_FLOW.liste.label);
    expect(String(reponse.data.liste_description).length).toBeLessThanOrEqual(300);
    const elements = reponse.data.elements as { id: string; "main-content": Record<string, string>; end?: Record<string, string>; start?: { image: string }; "on-click-action": { name: string; payload: Record<string, string> } }[];
    expect(elements.length).toBeGreaterThanOrEqual(1);
    expect(elements.length).toBeLessThanOrEqual(20);
    for (const x of elements) {
      expect(x["main-content"].title.length).toBeLessThanOrEqual(30);
      expect((x["main-content"].description ?? "").length).toBeLessThanOrEqual(20);
      expect((x["main-content"].metadata ?? "").length).toBeLessThanOrEqual(80);
      for (const v of Object.values(x.end ?? {})) expect(v.length).toBeLessThanOrEqual(10);
      expect(x["on-click-action"].name).toBe("data_exchange");
      expect(Object.keys(x["on-click-action"].payload)).not.toContain("action");
      expect(Object.values(x["on-click-action"].payload).every((v) => v !== "")).toBe(true);
    }
  }
  if (reponse.screen.startsWith("PRODUIT_")) {
    expect(String(reponse.data.bouton).length).toBeLessThanOrEqual(35);
    expect(String(reponse.data.nom).length).toBeLessThanOrEqual(80);
    expect(String(reponse.data.manquant_texte).length).toBeLessThanOrEqual(409);
    for (const q of reponse.data.quantites as { title: string }[]) expect(q.title.length).toBeLessThanOrEqual(30);
    for (let i = 1; i <= 6; i++) {
      const options = reponse.data[`s${i}_options`] as { id: string; title: string }[];
      expect(options.length).toBeLessThanOrEqual(20);
      for (const o of options as { title: string; description?: string }[]) {
        expect(o.title.length).toBeLessThanOrEqual(30);
        expect((o.description ?? "").length).toBeLessThanOrEqual(300);
      }
      expect(String(reponse.data[`s${i}_titre`]).length, `s${i}_titre`).toBeLessThanOrEqual(30);
      const r = reponse.data[`r${i}_init`] as string;
      if (r) expect(options.map((o) => o.id)).toContain(r);
      for (const c of reponse.data[`c${i}_init`] as string[]) expect(options.map((o) => o.id)).toContain(c);
    }
    expect((reponse.data.quantites as { id: string }[]).map((q) => q.id)).toContain(reponse.data.q_init);
  }
}

describe("menu WhatsApp v4 : Flow JSON conforme aux règles de Meta", () => {
  it("identifiants d'écrans : l'ancien nommage à chiffres (refusé par Meta le 29/12) est rejeté", () => {
    for (const ancien of ["CATEGORIES_1", "PRODUITS_12", "RECAP_3", "PRODUIT_1"]) expect(identifiantEcranValide(ancien), ancien).toBe(false);
    for (const nouveau of ["ACCUEIL", "FIN", "CATEGORIES_A", "PRODUIT_L"]) expect(identifiantEcranValide(nouveau), nouveau).toBe(true);
    expect(nomEcran("CATEGORIES", 1)).toBe("CATEGORIES_A");
    expect(nomEcran("RECAP", TOURS_FLOW)).toBe("RECAP_D");
  });
  it("routes en avant sans cycle, écrans, composants et charges valides", () => {
    const f = verifierFlowJson();
    // Après un ajout, retour aux catégories du tour suivant ; résumé → continuer, modifier, enregistrer.
    expect(f.routing_model.ACCUEIL).toEqual(["CATEGORIES_A", "PRODUITS_A"]);
    expect(f.routing_model.PRODUIT_A).toEqual(["CATEGORIES_B", "RECAP_A"]);
    expect(f.routing_model.CATEGORIES_A).toEqual(["PRODUITS_A", "RECAP_A", "EXTRA_A"]);
    expect(f.routing_model.EXTRA_A).toEqual(["RECAP_A"]);
    expect(f.routing_model.RECAP_A).toEqual(["CATEGORIES_B", "PRODUIT_B", "FIN"]);
    expect(f.routing_model[nomEcran("PRODUIT", TOURS_FLOW)]).toEqual([nomEcran("RECAP", TOURS_FLOW), nomEcran("EXTRA", TOURS_FLOW)]);
    // Avec les catégories figées à la publication : mêmes règles.
    verifierFlowJson(construireFlowJson(ACCUEIL_TEST));
  });
});

describe("menu WhatsApp v4 : parcours rejoué écran par écran contre le Flow JSON", () => {
  const MENU_V4 = {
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
            options: [
              { nom: "Cuisson", obligatoire: true, choix: "unique", min: 1, max: 1, options: [{ nom: "À point", prix: 0 }, { nom: "Bien cuit", prix: 0 }] },
              { nom: "Suppléments", obligatoire: false, choix: "multiple", min: 0, max: 2, options: [{ nom: "Bacon", prix: 1.5 }, { nom: "Oignons", prix: 0.5 }] },
            ],
          },
          { id: "p2", ref: "P2", nom: "Frites", prix: 3.5, options: [] },
        ],
      },
      { nom: "Boissons", produits: [{ id: "p3", ref: "P3", nom: "Coca", prix: 2.5, options: [] }] },
    ],
    formules: [{ ref: "F1", id: "f1", nom: "Menu Royal", prix: 15, etapes: [{ nom: "Burger", quantite: 1, choix: [{ ref: "P1", supplement: 0 }] }, { nom: "Boisson", quantite: 1, choix: [{ ref: "P3", supplement: 0.5 }] }] }],
    categories_indisponibles: ["Desserts"],
  } as unknown as MenuCompact;

  // Session réelle + panier gardé en mémoire (comme restaurant_paniers).
  function avecSession(flowVersion: number = FLOW_VERSION, opts: { accueil?: AccueilFlow; experience?: Record<string, unknown> } = {}) {
    let ligne: Record<string, unknown> | null = null;
    const ecritures: string[] = [];
    const { client } = creerFauxSupabase((a) => {
      if (a.table === "restaurant_flows") return { data: { gestionnaire_id: "g-1", cle_privee_chiffree: PRIVEE_CHIFFREE, flow_version: flowVersion, accueil: opts.accueil ?? null } };
      if (a.table === "restaurant_flow_sessions")
        return { data: { jeton: "jeton-de-session-0123456789", gestionnaire_id: "g-1", channel_account_id: "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", conversation_id: "conv-1", contact_id: "ct-1", etablissement_id: "etab-1", expire_le: "2999-01-01T00:00:00Z", termine_le: null } };
      if (a.table === "restaurant_etablissements") return { data: { experience: opts.experience ?? { ton: "tutoiement" } } };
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
      const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { menu: async () => MENU_V4, images: false });
      expect(rep.statut).toBe(200);
      const e = r.lire(rep.corps) as { screen: string; data: Record<string, unknown> };
      if (flowVersion === 3) {
        // Menu classique : route permise et champs déclarés de la v3.
        expect(v3.routePermise(de, e.screen), `${de} → ${e.screen}`).toBe(true);
        verifierModeleStrict(v3.champsDeclares(e.screen) as Record<string, { type: string }>, e);
        verifierComposants((v3.construireFlowJson().screens as unknown as { id: string; layout: { children: unknown[] } }[]).find((x) => x.id === e.screen)!, e.data);
      } else verifierContreFlow(de, e);
      return e;
    };
    return { etape, ecritures, panier: () => ligne };
  }
  type Element = { id: string; "main-content": { title: string; description?: string; metadata?: string }; end?: { title?: string }; "on-click-action": { payload: Record<string, string> } };
  const elements = (e: { data: Record<string, unknown> }) => e.data.elements as Element[];
  const articles = (e: { data: Record<string, unknown> }) => e.data.articles as { id: string; title: string; description?: string }[];
  // Appui sur un élément de liste : sa charge, telle que WhatsApp l'envoie.
  const appui = (e: { data: Record<string, unknown> }, titre: string) => elements(e).find((x) => x["main-content"].title.startsWith(titre))!["on-click-action"].payload;

  it("catégories → plats → fiche (total en direct) → retour aux catégories → résumé → modifier → enregistrer", async () => {
    const { etape, panier } = avecSession();
    // ACCUEIL → CATEGORIES_A : pas de « Voir ma commande » panier vide, Desserts indisponible.
    const cat1 = await etape("ACCUEIL", "data_exchange", { ouvrir: "menu" });
    expect(cat1.screen).toBe("CATEGORIES_A");
    expect(elements(cat1).map((x) => x["main-content"].title)).toEqual(["Burgers", "Boissons", "Formules", "Desserts"]);
    expect(elements(cat1).at(-1)!["main-content"].metadata).toBe("Indisponible pour le moment");
    // Appui sur une catégorie indisponible : même écran, rappel en titre.
    const indispo = await etape("CATEGORIES_A", "data_exchange", appui(cat1, "Desserts"));
    expect(indispo.screen).toBe("CATEGORIES_A");
    expect(indispo.data.liste_titre).toBe("Desserts : indisponible pour le moment");

    // Plats : un appui ouvre la fiche, sans bouton « Continuer ».
    const plats = await etape("CATEGORIES_A", "data_exchange", appui(cat1, "Burgers"));
    expect(plats.screen).toBe("PRODUITS_A");
    expect(elements(plats)[0]).toMatchObject({ "main-content": { title: "Burger Royal", description: "À composer" }, end: { title: "12,50 €" } });
    const fiche = await etape("PRODUITS_A", "data_exchange", appui(plats, "Burger Royal"));
    expect(fiche.screen).toBe("PRODUIT_A");
    expect(fiche.data.complet).toBe(false);
    expect(fiche.data.manquant_texte).toBe("Sélectionne une option : Cuisson");
    expect(fiche.data.bouton).toBe("Ajouter au panier · 12,50 €");

    // Choix (on-select-action) : même fiche, total et bouton à jour, choix gardés.
    const base = { ref: "P1", categorie: "c1", quantite: "1" };
    const apresCuisson = await etape("PRODUIT_A", "data_exchange", { ...base, r1: "À point", maj: "1" });
    expect(apresCuisson.screen).toBe("PRODUIT_A");
    expect(apresCuisson.data.complet).toBe(true);
    expect(apresCuisson.data.manquant).toBe(false);
    const apresBacon = await etape("PRODUIT_A", "data_exchange", { ...base, quantite: "2", r1: "À point", c2: ["Bacon"], maj: "1" });
    expect(apresBacon.data.bouton).toBe("Ajouter au panier · 28,00 €");
    expect(apresBacon.data.c2_init).toEqual(["Bacon"]);

    // « Ajouter au panier » : retour aux catégories (tour 2) avec « Voir ma commande ».
    const cat2 = await etape("PRODUIT_A", "data_exchange", { ...base, quantite: "2", r1: "À point", c2: ["Bacon"], ajout: "1" });
    expect(cat2.screen).toBe("CATEGORIES_B");
    expect(cat2.data.liste_titre).toBe("✓ 2 × Burger Royal ajoutés");
    expect(elements(cat2)[0]).toMatchObject({ "main-content": { title: "Voir ma commande", description: "2 produits" }, end: { title: "28,00 €" } });

    // Plat simple : fiche, ajout direct par le bouton (rien de requis).
    const boissons = await etape("CATEGORIES_B", "data_exchange", appui(cat2, "Boissons"));
    const coca = await etape("PRODUITS_B", "data_exchange", appui(boissons, "Coca"));
    expect(coca.data.complet).toBe(true);
    const cat3 = await etape("PRODUIT_B", "data_exchange", { ref: "P3", categorie: "c2", quantite: "1", ajout: "1" });
    expect(cat3.screen).toBe("CATEGORIES_C");
    expect(elements(cat3)[0].end?.title).toBe("30,50 €");

    // Formule composée étape par étape (dernier tour : l'ajout mène au résumé).
    const formules = await etape("CATEGORIES_C", "data_exchange", appui(cat3, "Formules"));
    const menuRoyal = await etape("PRODUITS_C", "data_exchange", appui(formules, "Menu Royal"));
    expect(menuRoyal.data.s1_titre).toBe("Étape 1 · Burger · Requis");
    expect(menuRoyal.data.complet).toBe(false);
    const fBase = { ref: "F1", categorie: "formules", quantite: "1" };
    const etape2 = await etape("PRODUIT_C", "data_exchange", { ...fBase, r1: "P1", r2: "P3", maj: "1" });
    expect(etape2.data.bouton).toBe("Ajouter au panier · 15,50 €");
    const cat4 = await etape("PRODUIT_C", "data_exchange", { ...fBase, r1: "P1", r2: "P3", ajout: "1" });
    expect(cat4.screen).toBe("CATEGORIES_D");
    // Panier non vide : plus de « dernières commandes » (aucune ici de toute façon).
    expect(elements(cat4).some((x) => x.id === "dernieres")).toBe(false);
    const recap = await etape("CATEGORIES_D", "data_exchange", appui(cat4, "Voir ma commande"));
    expect(recap.screen).toBe("RECAP_D");
    // Dernier tour (TOURS_FLOW = 4) : ni Modifier ni Continuer, invitation à écrire ;
    // « Enregistrer ma commande · total » dans le bouton du bas.
    expect(recap.data).toMatchObject({ continuer_visible: false, articles_visible: false, lignes_visible: true, complet: true, total: "Total : 46,00 € · 4 produits", bouton: "Enregistrer ma commande · 46,00 €" });
    expect(String(recap.data.lignes).split("\n")).toHaveLength(3);
    expect(String(recap.data.limite)).toBe("Pour ajouter d'autres plats, enregistre ta commande puis écris-moi.");

    // Enregistrer (bouton du bas) → FIN (terminal, « complete »).
    const fin = await etape("RECAP_D", "data_exchange", { enregistrer: "1" });
    expect(fin.screen).toBe("FIN");
    expect(fin.data.total).toBe("Total : 46,00 €");
    expect(fin.data.avertissement).toBe("Tu pourras encore la modifier avant qu'elle soit envoyée au restaurant.");
    const articles = (panier()?.articles ?? []) as { nom: string; quantite: number }[];
    expect(articles.map((a) => `${a.quantite} × ${a.nom}`)).toEqual(["2 × Burger Royal", "1 × Coca", "1 × Menu Royal"]);
  });

  it("résumé → modifier (fiche pré-remplie) → mis à jour → enregistrer", async () => {
    const { etape, panier } = avecSession();
    const base = { ref: "P1", categorie: "c1", quantite: "2", r1: "À point", c2: ["Bacon"] };
    const cat2 = await etape("PRODUIT_A", "data_exchange", { ...base, ajout: "1" });
    expect(cat2.screen).toBe("CATEGORIES_B");
    const recap = await etape("CATEGORIES_B", "data_exchange", appui(cat2, "Voir ma commande"));
    expect(recap.screen).toBe("RECAP_B");
    expect(articles(recap).map((x) => x.title)).toEqual(["2 × Burger Royal"]);
    expect(recap.data).toMatchObject({ continuer_visible: true, articles_visible: true, lignes_visible: false, total: "Total : 28,00 € · 2 produits", bouton: "Enregistrer ma commande · 28,00 €", complet: true });

    // Appui sur un article (on-select-action du groupe) : fiche pré-remplie.
    const modif = await etape("RECAP_B", "data_exchange", { modifier: articles(recap)[0].id });
    expect(modif.screen).toBe("PRODUIT_C");
    expect(modif.data.r1_init).toBe("À point");
    expect(modif.data.c2_init).toEqual(["Bacon"]);
    expect(modif.data.q_init).toBe("2");
    expect(String(modif.data.bouton)).toMatch(/^Mettre à jour · 28,00 €/);
    const recap2 = await etape("PRODUIT_C", "data_exchange", { ref: "P1", categorie: "c1", ligne: String(modif.data.ligne), quantite: "1", r1: "Bien cuit", ajout: "1" });
    expect(recap2.screen).toBe("RECAP_C");
    expect(recap2.data.message).toBe("✓ Burger Royal modifié");
    expect(articles(recap2)[0]).toMatchObject({ title: "1 × Burger Royal", description: "12,50 € · Bien cuit" });
    const fin = await etape("RECAP_C", "data_exchange", { enregistrer: "1" });
    expect(fin.screen).toBe("FIN");
    expect(fin.data.total).toBe("Total : 12,50 €");
    expect(((panier()?.articles ?? []) as { quantite: number }[]).map((a) => a.quantite)).toEqual([1]);
  });

  it("résumé → continuer ma commande, et retirer un article (quantité 0)", async () => {
    const { etape, panier } = avecSession();
    const cat2 = await etape("PRODUIT_A", "data_exchange", { ref: "P3", categorie: "c2", quantite: "1", ajout: "1" });
    const recap = await etape("CATEGORIES_B", "data_exchange", appui(cat2, "Voir ma commande"));
    // « + Continuer ma commande » (lien en tête du résumé).
    const cat3 = await etape("RECAP_B", "data_exchange", { continuer: "1" });
    expect(cat3.screen).toBe("CATEGORIES_C");
    expect(elements(cat3)[0]["main-content"].title).toBe("Voir ma commande");
    const ficheCoca = await etape("RECAP_B", "data_exchange", { modifier: articles(recap)[0].id });
    expect(ficheCoca.screen).toBe("PRODUIT_C");
    const recap3 = await etape("PRODUIT_C", "data_exchange", { ref: "P3", categorie: "c2", ligne: String(ficheCoca.data.ligne), quantite: "0", ajout: "1" });
    expect(recap3.screen).toBe("RECAP_C");
    expect(recap3.data.message).toBe("✓ Coca retiré");
    // Panier vidé : texte « vide », bouton du bas désactivé ; le groupe caché
    // garde une option (Meta en exige au moins une).
    expect(recap3.data).toMatchObject({ articles_visible: false, lignes: "Ton panier est vide.", lignes_visible: true, complet: false, continuer_visible: true });
    expect(articles(recap3)).toHaveLength(1);
    expect(panier()?.articles ?? []).toEqual([]);
  });

  it("dernier tour : l'ajout mène au résumé, sans « Continuer » ni « Modifier »", async () => {
    const { etape } = avecSession();
    const r = await etape(nomEcran("PRODUIT", TOURS_FLOW), "data_exchange", { ref: "P2", categorie: "c1", quantite: "1", ajout: "1" });
    expect(r.screen).toBe(nomEcran("RECAP", TOURS_FLOW));
    expect(r.data).toMatchObject({ continuer_visible: false, articles_visible: false, lignes_visible: true, bouton: "Enregistrer ma commande · 3,50 €" });
    expect(String(r.data.limite)).toContain("enregistre ta commande puis écris-moi");
  });

  it("accueil figé à la publication : un appui sur une catégorie ouvre ses plats directement", async () => {
    const { etape } = avecSession(FLOW_VERSION, { accueil: ACCUEIL_TEST });
    // Options statiques : dernières commandes, catégories (a1, a2…), formules.
    expect(optionsAccueil(ACCUEIL_TEST).map((o) => o.id)).toEqual(["dernieres", "a1", "a2", "a3", "formules"]);
    const burgers = await etape("ACCUEIL", "data_exchange", { accueil: "a1" });
    expect(burgers.screen).toBe("PRODUITS_A");
    expect(burgers.data.liste_titre).toBe("Burgers");
    const boissons = await etape("ACCUEIL", "data_exchange", { accueil: "a2" });
    expect(elements(boissons).map((x) => x["main-content"].title)).toEqual(["Coca"]);
    const formules = await etape("ACCUEIL", "data_exchange", { accueil: "formules" });
    expect(formules.data.liste_titre).toBe("Formules");
    // Catégorie indisponible maintenant : catégories du moment avec le rappel.
    const desserts = await etape("ACCUEIL", "data_exchange", { accueil: "a3" });
    expect(desserts.screen).toBe("CATEGORIES_A");
    expect(desserts.data.liste_titre).toBe("Desserts : indisponible pour le moment");
    // Catégorie retirée depuis la publication (indice inconnu) : catégories.
    const inconnue = await etape("ACCUEIL", "data_exchange", { accueil: "a9" });
    expect(inconnue.screen).toBe("CATEGORIES_A");
    // Pas encore de commande à refaire : catégories avec un mot d'explication.
    const dernieres = await etape("ACCUEIL", "data_exchange", { accueil: "dernieres" });
    expect(dernieres.screen).toBe("CATEGORIES_A");
    expect(dernieres.data.liste_titre).toBe("Pas encore de commande à refaire");
    // « Voir tout le menu » (bouton du bas).
    const tout = await etape("ACCUEIL", "data_exchange", { ouvrir: "menu" });
    expect(tout.screen).toBe("CATEGORIES_A");
  });

  it("« Un petit extra ? » (mode dans le menu) : écran juste avant le résumé, une seule fois", async () => {
    const { etape, panier } = avecSession(FLOW_VERSION, { experience: { ton: "tutoiement", ventes: { mode: "menu", suggestion_generale: "p3" } } });
    const cat2 = await etape("PRODUIT_A", "data_exchange", { ref: "P2", categorie: "c1", quantite: "1", ajout: "1" });
    const extra = await etape("CATEGORIES_B", "data_exchange", appui(cat2, "Voir ma commande"));
    expect(extra.screen).toBe("EXTRA_B");
    expect(extra.data.liste_titre).toBe("Un petit extra ?");
    expect(elements(extra).map((x) => [x["main-content"].title, x.end?.title])).toEqual([
      ["Coca", "2,50 €"],
      ["Non merci", FIN_NEUTRE],
    ]);
    const recap = await etape("EXTRA_B", "data_exchange", appui(extra, "Coca"));
    expect(recap.screen).toBe("RECAP_B");
    expect(recap.data.message).toBe("✓ 1 × Coca ajouté");
    expect(articles(recap).map((a) => a.title)).toEqual(["1 × Frites", "1 × Coca"]);
    const lignes = (panier()?.articles ?? []) as { nom: string; vente?: string }[];
    expect(lignes.find((a) => a.nom === "Coca")?.vente).toBe("menu");
    expect((panier()?.vente_detail as { menu_vu?: boolean } | undefined)?.menu_vu).toBe(true);
    // Déjà proposé : « Voir ma commande » mène directement au résumé.
    const cat3 = await etape("RECAP_B", "data_exchange", { continuer: "1" });
    const recap2 = await etape("CATEGORIES_C", "data_exchange", appui(cat3, "Voir ma commande"));
    expect(recap2.screen).toBe("RECAP_C");
  });

  it("« Un petit extra ? » : « Non merci » mène au résumé ; au dernier tour, l'ajout passe par l'écran extra", async () => {
    const { etape } = avecSession(FLOW_VERSION, { experience: { ton: "tutoiement", ventes: { mode: "les_deux", suggestion_generale: "p3" } } });
    const extra = await etape(nomEcran("PRODUIT", TOURS_FLOW), "data_exchange", { ref: "P2", categorie: "c1", quantite: "1", ajout: "1" });
    expect(extra.screen).toBe(nomEcran("EXTRA", TOURS_FLOW));
    const recap = await etape(extra.screen, "data_exchange", appui(extra, "Non merci"));
    expect(recap.screen).toBe(nomEcran("RECAP", TOURS_FLOW));
    expect(articles(recap)).toHaveLength(1);
  });

  it("charges sans « action » : action déduite de l'écran d'origine", async () => {
    const { client } = base();
    const r1 = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "CATEGORIES_A", data: { categorie: "c1" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r1.corps, { menu: async () => MENU_V4, images: false });
    expect(r1.lire(rep.corps).screen).toBe("PRODUITS_A");
  });

  it("menu classique publié (flow_version 3) : parcours v3 rejoué (catégories → plats → ajout direct → panier)", async () => {
    const { etape, panier } = avecSession(3);
    const cat = await etape("ACCUEIL", "data_exchange", { ouvrir: "menu" });
    expect(cat.screen).toBe("CATEGORIES");
    const plats = await etape("CATEGORIES", "data_exchange", { categorie: "c1" });
    expect(plats.screen).toBe("PRODUITS");
    // Frites (sans option obligatoire) : ajout direct, la liste se réaffiche avec la confirmation.
    const apres = await etape("PRODUITS", "data_exchange", { produit: "P2", categorie: "c1", quantite: "2" });
    expect(apres.screen).toBe("PRODUITS");
    const fiche = await etape("PRODUITS", "data_exchange", { produit: "P1", categorie: "c1", quantite: "1" });
    expect(fiche.screen).toBe("PRODUIT");
    const ajoute = await etape("PRODUIT", "data_exchange", { ref: "P1", categorie: "c1", quantite: "1", r1: "À point", ajout: "1" });
    expect(ajoute.screen).toBe("PRODUIT");
    const p = await etape("PRODUIT", "data_exchange", { vers_panier: "1" });
    expect(p.screen).toBe("PANIER");
    expect(((panier()?.articles ?? []) as { nom: string; quantite: number }[]).map((a) => `${a.quantite} × ${a.nom}`)).toEqual(["2 × Frites", "1 × Burger Royal"]);
  });

  it("notification d'erreur du client WhatsApp : accusé de réception", async () => {
    const { client } = base();
    const r = requete({ action: "data_exchange", flow_token: "flows-builder-9339ac44", screen: "ACCUEIL", data: { error: "INVALID_SCREEN", error_message: "Invalid screen" } });
    const rep = await traiterRequeteFlow(client, "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9", r.corps, { images: false });
    expect(r.lire(rep.corps)).toEqual({ data: { acknowledged: true } });
    expect(rep.motif).toBe("erreur_signalee");
  });
});

describe("menu WhatsApp : poids du Flow JSON (chargement infini de la v4 à 12 tours)", () => {
  const taille = (j: unknown) => Buffer.byteLength(JSON.stringify(j));
  it("v7 : 4 tours, 22 écrans, sous la taille visée (90 Ko), avec 20 catégories à l'accueil", () => {
    const f = construireFlowJson();
    expect(TOURS_FLOW).toBe(4);
    expect(f.screens).toHaveLength(1 + 5 * TOURS_FLOW + 1);
    expect(taille(f)).toBeLessThan(TAILLE_MAX_FLOW_JSON);
    const plein = construireFlowJson({ ...ACCUEIL_TEST, categories: Array.from({ length: 30 }, (_, i) => `Catégorie au nom assez long n° ${i + 1}`) });
    expect(taille(plein)).toBeLessThan(TAILLE_MAX_FLOW_JSON);
    verifierFlowJson(plein);
  });
  it("écran ACCUEIL : catégories en boutons radio statiques conformes (20 au plus, libellés coupés), empreinte", () => {
    for (const a of [ACCUEIL_TEST, { ...ACCUEIL_TEST, categories: Array.from({ length: 30 }, (_, i) => `Catégorie au nom vraiment très long n° ${i + 1}`) }, ACCUEIL_PAR_DEFAUT]) {
      const f = construireFlowJson(a);
      const accueil = (f.screens as unknown as { id: string; layout: { children: unknown[] } }[]).find((e) => e.id === "ACCUEIL")!;
      verifierComposants(accueil, {});
    }
    const plein = optionsAccueil({ ...ACCUEIL_TEST, categories: Array.from({ length: 30 }, (_, i) => `C${i}`) });
    expect(plein).toHaveLength(20);
    expect(plein.at(-1)!.id).toBe("formules");
    expect(empreinteAccueil(ACCUEIL_TEST)).toBe(empreinteAccueil({ ...ACCUEIL_TEST }));
    expect(empreinteAccueil(ACCUEIL_TEST)).not.toBe(empreinteAccueil({ ...ACCUEIL_TEST, categories: ["Burgers", "Boissons"] }));
    expect(empreinteAccueil(ACCUEIL_TEST)).not.toBe(empreinteAccueil({ ...ACCUEIL_TEST, tutoiement: false }));
  });
  it("écran ACCUEIL statique : aucune donnée, aucune référence dynamique ; versions compatibles NavigationList", () => {
    const f = construireFlowJson(ACCUEIL_TEST);
    const accueil = f.screens.find((e) => e.id === "ACCUEIL")!;
    expect(accueil.data).toBeUndefined();
    // Seule référence : le choix fait sur l'écran lui-même (${form.categorie}).
    expect(JSON.stringify(accueil)).not.toMatch(/\$\{data\./);
    expect(JSON.stringify(accueil).match(/\$\{form\.[a-z_]+\}/g)).toEqual(["${form.categorie}"]);
    // NavigationList : Flow JSON 6.2 et plus ; data_api_version 3.0 (point de terminaison).
    const [maj, min] = f.version.split(".").map(Number);
    expect(maj > 6 || (maj === 6 && min >= 2)).toBe(true);
    expect(f.data_api_version).toBe("3.0");
  });
});

describe("menu classique (v3) gardé pour la bascule", () => {
  it("Flow JSON v3 (5 écrans, libellé de remarque ramené à 20 caractères) conforme aux mêmes règles", () => {
    const f = flowJsonVersion(3);
    expect(f.screens.map((e) => e.id)).toEqual(["ACCUEIL", "CATEGORIES", "PRODUITS", "PRODUIT", "PANIER"]);
    expect(Buffer.byteLength(JSON.stringify(f))).toBeLessThan(20_000);
    verifierFlowJson(f as unknown as { routing_model: Record<string, string[]>; screens: unknown[] });
    expect(flowJsonVersion(FLOW_VERSION)).toEqual(construireFlowJson());
  });
  it("version d'une requête : écran d'origine, sinon version publiée ; v4 à 12 tours n'est plus envoyée", () => {
    expect(versionDeRequete("CATEGORIES_A", 3)).toBe(FLOW_VERSION);
    expect(versionDeRequete("PANIER", FLOW_VERSION)).toBe(3);
    expect(versionDeRequete("ACCUEIL", 3)).toBe(3);
    expect(versionDeRequete(undefined, FLOW_VERSION)).toBe(FLOW_VERSION);
    expect(versionDeRequete("ACCUEIL", 4)).toBe(FLOW_VERSION);
    expect([flowAJour(3), flowAJour(4), flowAJour(5), flowAJour(FLOW_VERSION), flowAJour(null)]).toEqual([true, false, false, true, false]);
    expect([lireVersionFlow(3), lireVersionFlow("3"), lireVersionFlow(undefined), lireVersionFlow(4)]).toEqual([3, FLOW_VERSION, FLOW_VERSION, FLOW_VERSION].map((v, i) => (i === 1 ? 3 : v)));
  });
});

describe("refus de Meta à la publication : message complet gardé et lisible", () => {
  it("toutes les validation_errors sont gardées, sans coupure, une par ligne", async () => {
    const { messageValidationMeta, detailRefusMeta } = await import("@/lib/restaurant/flows/flows");
    const erreurs = Array.from({ length: 30 }, (_, i) => ({ error: "INVALID_PROPERTY_VALUE", message: `'ECRAN_${"X".repeat(i)}' should only consist of alphabets and underscores.` }));
    const m = messageValidationMeta(erreurs);
    expect(m.length).toBeGreaterThan(1000);
    const detail = detailRefusMeta(m);
    expect(detail).toHaveLength(30);
    expect(detail[29]).toContain("X".repeat(29));
    // Ancien format (une ligne, séparateur « ; »), déjà enregistré en base.
    expect(detailRefusMeta("Menu refusé par Meta : 'CATEGORIES_1' should only consist of alphabets and underscores. ; 'RECAP_1' should only consist of alphabets and underscores.")).toHaveLength(2);
  });
});

describe("réponses complétées d'après le data model déclaré (journal du 29/12 à 03:06:44)", () => {
  it("aucun écran, ni du menu à listes ni du menu classique, ne déclare la clé réservée error_message", () => {
    for (const f of [construireFlowJson(), v3.construireFlowJson()]) {
      for (const e of f.screens as { id: string; data?: Record<string, unknown> }[]) expect(Object.keys(e.data ?? {}), e.id).not.toContain("error_message");
    }
  });
  it("champs absents, undefined ou de mauvais type → valeur neutre du type ; champs en trop retirés ; error_message gardé seulement avec un texte", () => {
    const declares = { nom: { type: "string" }, complet: { type: "boolean" }, max: { type: "number" }, options: { type: "array" }, choix: { type: "array", items: { type: "string" } } };
    expect(completerSelonModele(declares, { nom: undefined, complet: "oui", max: "3", options: null, choix: ["a", 2], inconnu: 1, error_message: "" })).toEqual({ nom: "", complet: false, max: 3, options: [], choix: ["a"] });
    expect(completerSelonModele(declares, { nom: "Burger", complet: true, max: 2, options: [{ id: "1" }], choix: [], error_message: "Plat indisponible" })).toEqual({ nom: "Burger", complet: true, max: 2, options: [{ id: "1" }], choix: [], error_message: "Plat indisponible" });
  });
});

describe("listes de navigation : add-ons sur tous les éléments ou aucun (journal du 29/12 à 03:16:47)", () => {
  const MENU_ADDONS = {
    devise: "EUR",
    ouvert: true,
    raison: null,
    categories: [
      { nom: "Burgers", produits: [{ id: "p1", ref: "P1", nom: "Burger Royal", prix: 12.5, options: [] }, { id: "p2", ref: "P2", nom: "Cheese", prix: 9, options: [] }] },
      { nom: "Boissons", produits: [{ id: "p3", ref: "P3", nom: "Coca-cola", prix: 2.5, options: [] }] },
    ],
    formules: [],
    categories_indisponibles: ["Desserts"],
  } as unknown as MenuCompact;
  const ecrans = construireFlowJson().screens as unknown as { id: string; layout: { children: unknown[] } }[];
  const verifier = (e: { screen: string; data: Record<string, unknown> }) => verifierComposants(ecrans.find((x) => x.id === e.screen)!, e.data);
  const panier = (n: number) => {
    const p = panierVide("e");
    for (let i = 0; i < n; i++) p.articles.push({ id: `a${i}`, type: "produit", ref_id: "p1", nom: "Burger Royal", quantite: 1, prix_unitaire: 12.5, options: [], choix: [], remarque: null } as never);
    return p;
  };
  const sansIndispo = { ...MENU_ADDONS, categories_indisponibles: [] } as unknown as MenuCompact;

  it("tour A sans panier : aucune ligne n'a de « end », photo sur une seule catégorie → image vide sur les autres", () => {
    const e = ecranCategories(sansIndispo, panierVide("e"), { p1: "IMG" }, { tutoiement: true, tour: 1 });
    verifier(e);
    expect(e.data.elements.every((x) => !x.end)).toBe(true);
    expect(e.data.elements.map((x) => x.start?.image !== undefined)).toEqual([true, true]);
  });
  it("tour B avec « Voir ma commande » : total, « › » sur les catégories, « Indispo » sur la catégorie indisponible", () => {
    const e = ecranCategories(MENU_ADDONS, panier(1), {}, { tutoiement: true, tour: 2, message: "✓ Burger Royal ajouté" });
    expect(e.screen).toBe("CATEGORIES_B");
    verifier(e);
    expect(e.data.elements.map((x) => [x["main-content"].title, x.end?.title])).toEqual([
      ["Voir ma commande", "12,50 €"],
      ["Burgers", FIN_NEUTRE],
      ["Boissons", FIN_NEUTRE],
      ["Desserts", "Indispo"],
    ]);
  });
  it("dernières commandes : seulement tant que le panier est vide", () => {
    const dernieres = [{ ref: "D1", titre: "Burger + Coca · 15,00 €", description: "1 × Burger Royal, 1 × Coca" }];
    const vide = ecranCategories(MENU_ADDONS, panierVide("e"), {}, { tutoiement: true, tour: 1, dernieres });
    expect(vide.data.elements.some((x) => x.id === "dernieres")).toBe(true);
    verifier(vide);
    const plein = ecranCategories(MENU_ADDONS, panier(1), {}, { tutoiement: true, tour: 2, dernieres });
    expect(plein.data.elements.some((x) => x.id === "dernieres")).toBe(false);
  });
  it("écran « Un petit extra ? » : add-ons cohérents, suggestions hors panier", () => {
    const menu = { ...MENU_ADDONS, categories: [...MENU_ADDONS.categories, { nom: "Boissons fraîches", produits: [{ id: "b9", ref: "P9", nom: "Eau", prix: 1.5 }] }] } as MenuCompact;
    const extras = extrasPanier(menu, panier(1), { mode: "menu", suggestion_generale: null });
    expect(extras.map((x) => x.nom)).toEqual(["Coca-cola"]);
    const e = ecranExtra(menu, extras, {}, { tutoiement: true, tour: 1 });
    verifier(e);
    expect(extrasPanier(menu, panier(1), { mode: "apres", suggestion_generale: null })).toEqual([]);
  });
  it("catégorie indisponible sans panier : « end » partout aussi", () => {
    const e = ecranCategories(MENU_ADDONS, panierVide("e"), {}, { tutoiement: true, tour: 1 });
    verifier(e);
    expect(e.data.elements.every((x) => x.end)).toBe(true);
  });
  it("plats : photo sur certains seulement → image vide sur les autres ; prix sur tous", () => {
    const e = ecranProduits(MENU_ADDONS, "c1", { p2: "IMG" }, { tour: 2 })!;
    verifier(e);
    expect(e.data.elements.every((x) => x.start && x.end)).toBe(true);
  });
  it("résumé (écran ordinaire depuis la v7) : composants conformes, panier vide et dernier tour", () => {
    const flow = construireFlowJson();
    const ecranJson = (id: string) => (flow.screens as unknown as { id: string; layout: { children: unknown[] } }[]).find((x) => x.id === id)!;
    const r = ecranRecap(panier(2), "EUR", { tutoiement: true, tour: 2 });
    verifierModeleStrict(champsDeclares(r.screen), r);
    verifierComposants(ecranJson(r.screen), r.data);
    expect(r.data.articles.map((a) => a.title)).toEqual(["1 × Burger Royal", "1 × Burger Royal"]);
    const vide = ecranRecap(panierVide("e"), "EUR", { tutoiement: true, tour: TOURS_FLOW });
    verifierModeleStrict(champsDeclares(vide.screen), vide);
    verifierComposants(ecranJson(vide.screen), vide.data);
    expect(vide.data.articles).toHaveLength(1);
    // Bouton du bas : 35 caractères au plus, même avec un total en F CFA.
    const xof = ecranRecap({ ...panier(1), articles: panier(1).articles.map((a) => ({ ...a, prix_unitaire: 125000 })) }, "XOF", { tutoiement: true, tour: 1 });
    expect(xof.data.bouton.length).toBeLessThanOrEqual(35);
    expect(xof.data.bouton).toMatch(/^Enregistrer/);
  });
});
