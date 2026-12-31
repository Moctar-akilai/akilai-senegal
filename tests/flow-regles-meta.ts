import { expect } from "vitest";
import { construireFlowJson, contientEmoji, IDENTIFIANT_ECRAN_VALIDE, LIMITES_FLOW } from "@/lib/restaurant/flows/flow-commun";

// Règles de Meta (doc « Flow JSON », « Components ») vérifiées sur les
// réponses du point de terminaison : partagées par les rejeux du menu
// WhatsApp (restaurant-flow-apercu, restaurant-demo-burger).
type Composant = { type: string; name?: string; [k: string]: unknown };
export type Ecran = { id: string; terminal?: boolean; data?: Record<string, { type: string }>; layout: { children: Composant[] } };

// Ce que voit l'écran : WhatsApp retire de la réponse les clés réservées
// (« error_message » s'affiche en bandeau d'erreur et n'arrive jamais dans
// les données de l'écran, journal du 29/12 à 03:06:44 sur PRODUIT_A). Les
// données restantes doivent correspondre exactement au data model déclaré :
// aucune clé requise manquante, aucune clé en trop, aucun type faux.
export function verifierModeleStrict(declares: Record<string, { type: string; items?: unknown }>, reponse: { screen: string; data: Record<string, unknown> }) {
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
export function verifierComposants(ecran: { id: string; layout: { children: unknown[] } }, data: Record<string, unknown>) {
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
export function verifierContreFlow(de: string, reponse: { screen: string; data: Record<string, unknown> }) {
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

export const identifiantEcranValide = (id: string) => IDENTIFIANT_ECRAN_VALIDE.test(id);

// Vérifie le Flow JSON publié contre les règles de validation de Meta.
export function verifierFlowJson(f: { routing_model: Record<string, string[]>; screens: unknown[] } = construireFlowJson()) {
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
