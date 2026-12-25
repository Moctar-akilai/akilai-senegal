// ============================================================================
// Menu WhatsApp (WhatsApp Flow « Menu », R1-d) — sans dépendance serveur.
//
// Flow à point de terminaison (données servies par AkilAI, doc Meta « Flow
// JSON » et « Implementing endpoints ») : le Flow publié chez Meta ne
// contient que la structure des écrans ; les catégories, plats, prix,
// options, ruptures et horaires viennent à chaque ouverture de
// menuDisponible (menu HubRise compris). Une modification du menu est donc
// visible tout de suite, sans republier le Flow.
//
// Écrans : CATEGORIES (catégories avec photo) → PRODUITS (plats avec photo et
// prix) → PRODUIT (photo, description, jusqu'à 6 groupes d'options ou étapes
// de formule en choix unique ou multiple avec minimum et maximum, quantité,
// remarque, bouton « Ajouter au panier · prix ») → PANIER (« Voir ma
// commande », articles à retirer, « Enregistrer ma commande »). Le panier est
// la ligne restaurant_paniers de la conversation ; « Enregistrer » termine le
// Flow (action complete) et la conversation reprend (mode, adresse,
// récapitulatif).
// ============================================================================

import type { ArticlePanier, Panier } from "../commandes-commun";
import { formaterPrix, type Devise, type MenuCompact } from "../menu-commun";

// v2 (25/12) : premier écran ACCUEIL statique (aucune donnée dynamique), ouvert
// en « navigate » sans appel au point de terminaison ; le bouton « Voir le
// menu » appelle ensuite le point de terminaison. Envoyé par Twilio, un Flow
// dont le premier écran dépend du point de terminaison s'ouvrait en erreur sans
// qu'aucune requête n'arrive (test du 25/12 à 02:21), alors que l'aperçu du
// Gestionnaire WhatsApp appelait bien le point de terminaison.
export const FLOW_VERSION = 2;
export const ECRAN_ACCUEIL_FLOW = "ACCUEIL";
export const FLOW_JSON_VERSION = "7.1";
export const SLOTS_FLOW = 6;
export const LIMITES_FLOW = { options: 20, titre: 30, description: 300, imageListeOctets: 100_000, imageOctets: 300_000 };

// Image transparente 1 × 1 (Image cachée quand le plat n'a pas de photo).
export const IMAGE_VIDE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const couperFlow = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);

type Option = { id: string; title: string; description?: string; image?: string };
const OPTION_EXEMPLE: Option[] = [{ id: "P1", title: "Burger Royal", description: "12,50 €", image: IMAGE_VIDE }];
const champ = (type: string, exemple: unknown) => ({ type, __example__: exemple });
const tableau = (exemple: Option[]) => ({
  type: "array",
  items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, description: { type: "string" }, image: { type: "string" } } },
  __example__: exemple,
});

// --- Flow JSON publié chez Meta -----------------------------------------------------

export function construireFlowJson() {
  const slotsData: Record<string, unknown> = {};
  const slotsComposants: unknown[] = [];
  const charge: Record<string, string> = { action: "ajouter", ref: "${data.ref}", categorie: "${data.categorie}", quantite: "${form.quantite}", remarque: "${form.remarque}" };
  for (let i = 1; i <= SLOTS_FLOW; i++) {
    Object.assign(slotsData, {
      [`s${i}_titre`]: champ("string", "Cuisson"),
      [`s${i}_options`]: tableau([{ id: "A point", title: "À point" }]),
      [`s${i}_unique`]: champ("boolean", i === 1),
      [`s${i}_multiple`]: champ("boolean", false),
      [`s${i}_requis_unique`]: champ("boolean", i === 1),
      [`s${i}_requis_multiple`]: champ("boolean", false),
      [`s${i}_min`]: champ("number", 0),
      [`s${i}_max`]: champ("number", 1),
    });
    slotsComposants.push(
      { type: "RadioButtonsGroup", name: `r${i}`, label: `\${data.s${i}_titre}`, "data-source": `\${data.s${i}_options}`, required: `\${data.s${i}_requis_unique}`, visible: `\${data.s${i}_unique}` },
      {
        type: "CheckboxGroup",
        name: `c${i}`,
        label: `\${data.s${i}_titre}`,
        "data-source": `\${data.s${i}_options}`,
        required: `\${data.s${i}_requis_multiple}`,
        visible: `\${data.s${i}_multiple}`,
        "min-selected-items": `\${data.s${i}_min}`,
        "max-selected-items": `\${data.s${i}_max}`,
      }
    );
    charge[`r${i}`] = `\${form.r${i}}`;
    charge[`c${i}`] = `\${form.c${i}}`;
  }
  const quantites = Array.from({ length: 10 }, (_, n) => ({ id: String(n + 1), title: String(n + 1) }));
  return {
    version: FLOW_JSON_VERSION,
    data_api_version: "3.0",
    // Meta n'accepte que des routes en avant (pas de retour ni de cycle) :
    // le retour passe par la flèche native de WhatsApp (refresh_on_back).
    routing_model: { ACCUEIL: ["CATEGORIES"], CATEGORIES: ["PRODUITS", "PANIER"], PRODUITS: ["PRODUIT", "PANIER"], PRODUIT: ["PANIER"], PANIER: [] },
    screens: [
      {
        id: "ACCUEIL",
        title: "Menu",
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextHeading", text: "Notre menu" },
            { type: "TextBody", text: "Choisissez vos plats, ajoutez-les au panier puis enregistrez votre commande." },
            { type: "Footer", label: "Voir le menu", "on-click-action": { name: "data_exchange", payload: { action: "menu" } } },
          ],
        },
      },
      {
        id: "CATEGORIES",
        title: "Menu",
        refresh_on_back: true,
        data: { intro: champ("string", "Choisis une catégorie."), categories: tableau(OPTION_EXEMPLE), lien_panier: champ("string", "Voir ma commande (2)"), panier_visible: champ("boolean", true), error_message: champ("string", "") },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextBody", text: "${data.intro}" },
            { type: "RadioButtonsGroup", name: "categorie", label: "Catégories", "data-source": "${data.categories}", required: true },
            { type: "EmbeddedLink", text: "${data.lien_panier}", visible: "${data.panier_visible}", "on-click-action": { name: "data_exchange", payload: { action: "panier" } } },
            { type: "Footer", label: "Voir les plats", "on-click-action": { name: "data_exchange", payload: { action: "categorie", categorie: "${form.categorie}" } } },
          ],
        },
      },
      {
        id: "PRODUITS",
        title: "Menu",
        data: { titre: champ("string", "Burgers"), categorie: champ("string", "c1"), produits: tableau(OPTION_EXEMPLE), error_message: champ("string", "") },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextSubheading", text: "${data.titre}" },
            { type: "RadioButtonsGroup", name: "produit", label: "Plats", "data-source": "${data.produits}", required: true },
            { type: "Footer", label: "Choisir", "on-click-action": { name: "data_exchange", payload: { action: "produit", produit: "${form.produit}", categorie: "${data.categorie}" } } },
          ],
        },
      },
      {
        id: "PRODUIT",
        title: "Menu",
        data: {
          ref: champ("string", "P1"),
          categorie: champ("string", "c1"),
          nom: champ("string", "Burger Royal"),
          description: champ("string", "Steak, cheddar, sauce maison"),
          image: champ("string", IMAGE_VIDE),
          image_visible: champ("boolean", false),
          bouton: champ("string", "Ajouter au panier · 12,50 €"),
          error_message: champ("string", ""),
          ...slotsData,
        },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "Image", src: "${data.image}", height: 180, "scale-type": "cover", visible: "${data.image_visible}" },
            { type: "TextHeading", text: "${data.nom}" },
            { type: "TextBody", text: "${data.description}" },
            ...slotsComposants,
            { type: "Dropdown", name: "quantite", label: "Quantité", "data-source": quantites, required: true, "init-value": "1" },
            { type: "TextInput", name: "remarque", label: "Remarque (facultatif)", required: false },
            { type: "Footer", label: "${data.bouton}", "on-click-action": { name: "data_exchange", payload: charge } },
          ],
        },
      },
      {
        id: "PANIER",
        title: "Ma commande",
        terminal: true,
        data: { lignes: champ("string", "1 × Burger Royal : 12,50 €"), totaux: champ("string", "Sous-total : 12,50 €"), lignes_options: tableau([{ id: "a1", title: "1 × Burger Royal" }]), a_articles: champ("boolean", true), error_message: champ("string", "") },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextBody", text: "${data.lignes}" },
            { type: "TextSubheading", text: "${data.totaux}" },
            { type: "CheckboxGroup", name: "retirer", label: "Retirer des articles", "data-source": "${data.lignes_options}", required: false, visible: "${data.a_articles}" },
            { type: "TextCaption", text: "Pour ajouter d'autres plats, revenez en arrière avec la flèche en haut de l'écran." },
            { type: "Footer", label: "Enregistrer ma commande", "on-click-action": { name: "complete", payload: { retirer: "${form.retirer}" } } },
          ],
        },
      },
    ],
  };
}

// --- Données des écrans (réponses du point de terminaison) ---------------------------

// Champs déclarés par écran (Flow JSON publié) et routes permises : chaque
// réponse du point de terminaison doit viser un écran permis depuis l'écran
// d'origine et fournir tous les champs déclarés, du bon type (sinon WhatsApp
// renvoie une notification d'erreur et affiche « Une erreur s'est produite »).
let flowJsonCache: ReturnType<typeof construireFlowJson> | null = null;
function flowJson() {
  return (flowJsonCache ??= construireFlowJson());
}

export function champsDeclares(ecran: string): Record<string, { type: string }> {
  const s = flowJson().screens.find((x) => x.id === ecran) as { data?: Record<string, { type: string }> } | undefined;
  return s?.data ?? {};
}

export function routePermise(de: string | undefined, vers: string): boolean {
  if (!de || de === vers) return true;
  return ((flowJson().routing_model as Record<string, string[]>)[de] ?? []).includes(vers);
}

// Complète les champs déclarés absents (texte vide, faux, zéro, liste vide).
export function donneesCompletes(ecran: string, data: Record<string, unknown>): Record<string, unknown> {
  const sortie = { ...data };
  for (const [nom, def] of Object.entries(champsDeclares(ecran))) {
    if (sortie[nom] !== undefined) continue;
    sortie[nom] = def.type === "boolean" ? false : def.type === "number" ? 0 : def.type === "array" ? [] : "";
  }
  return sortie;
}

// Action du bouton, même si WhatsApp ne renvoie pas le champ « action » de la
// charge (test du 25/12 à 02:32 : data_exchange depuis ACCUEIL sans « action »,
// la réponse PANIER était hors du routing_model) : déduite de l'écran d'origine.
export function actionDepuisEcran(ecran: string | undefined, charge: Record<string, unknown>): string {
  const brute = typeof charge.action === "string" ? charge.action : "";
  if (ecran === "ACCUEIL") return "menu";
  if (brute) return brute;
  if (ecran === "CATEGORIES") return typeof charge.categorie === "string" && charge.categorie ? "categorie" : "panier";
  if (ecran === "PRODUITS") return "produit";
  if (ecran === "PRODUIT") return "ajouter";
  return "";
}

export type Miniatures = Record<string, string>; // id du plat ou de la formule → JPEG base64
type ProduitMenu = MenuCompact["categories"][number]["produits"][number];
type FormuleMenu = MenuCompact["formules"][number];

const prix = (v: number, d: Devise) => formaterPrix(v, d).replace(/\u202f|\u00a0/g, " ");

export function idCategorie(i: number) {
  return `c${i + 1}`;
}

export function ecranCategories(menu: MenuCompact, panier: Panier, miniatures: Miniatures, opts: { tutoiement: boolean; message?: string | null }) {
  const categories: Option[] = menu.categories
    .filter((c) => c.produits.length)
    .slice(0, LIMITES_FLOW.options - (menu.formules.length ? 1 : 0))
    .map((c) => {
      const i = menu.categories.indexOf(c);
      const image = c.produits.map((p) => miniatures[p.id]).find(Boolean);
      return { id: idCategorie(i), title: couperFlow(c.nom, LIMITES_FLOW.titre), description: `${c.produits.length} ${c.produits.length > 1 ? "plats" : "plat"}`, ...(image ? { image } : {}) };
    });
  if (menu.formules.length) {
    const image = menu.formules.map((f) => miniatures[f.id]).find(Boolean);
    categories.push({ id: "formules", title: "Formules", description: `${menu.formules.length} ${menu.formules.length > 1 ? "formules" : "formule"}`, ...(image ? { image } : {}) });
  }
  const n = panier.articles.reduce((s, a) => s + a.quantite, 0);
  return {
    screen: "CATEGORIES",
    data: {
      intro: opts.message ?? (menu.ouvert ? (opts.tutoiement ? "Choisis une catégorie." : "Choisissez une catégorie.") : `Commandes fermées pour l'instant (${menu.raison ?? "fermé"}) : menu du prochain créneau.`),
      categories,
      lien_panier: `Voir ma commande (${n})`,
      panier_visible: n > 0,
    },
  };
}

export function ecranProduits(menu: MenuCompact, categorie: string, miniatures: Miniatures) {
  const devise = menu.devise;
  if (categorie === "formules") {
    return {
      screen: "PRODUITS",
      data: { titre: "Formules", categorie, produits: menu.formules.slice(0, LIMITES_FLOW.options).map((f) => optionPlat(f.ref, f.nom, `${prix(f.prix, devise)}`, miniatures[f.id])) },
    };
  }
  const i = Number(/^c(\d+)$/.exec(categorie)?.[1] ?? 0) - 1;
  const c = menu.categories[i];
  if (!c) return null;
  return {
    screen: "PRODUITS",
    data: { titre: couperFlow(c.nom, 80), categorie, produits: c.produits.slice(0, LIMITES_FLOW.options).map((p) => optionPlat(p.ref, p.nom, `${prix(p.prix, devise)}${p.description ? ` · ${p.description}` : ""}`, miniatures[p.id])) },
  };
}

function optionPlat(ref: string, nom: string, description: string, image?: string): Option {
  return { id: ref, title: couperFlow(nom, LIMITES_FLOW.titre), description: couperFlow(description, LIMITES_FLOW.description), ...(image ? { image } : {}) };
}

type Slot = { titre: string; options: Option[]; unique: boolean; requis: boolean; min: number; max: number };

export function slotsProduit(p: ProduitMenu, devise: Devise): Slot[] | null {
  const groupes = p.options ?? [];
  if (groupes.filter((g) => g.obligatoire).length > SLOTS_FLOW) return null;
  const tries = [...groupes.filter((g) => g.obligatoire), ...groupes.filter((g) => !g.obligatoire)].slice(0, SLOTS_FLOW);
  return tries.map((g) => {
    const unique = g.choix === "unique";
    const max = unique ? 1 : Math.max(1, Math.min(g.max || g.options.length, g.options.length));
    return {
      titre: couperFlow(`${g.nom}${g.obligatoire ? " (obligatoire)" : ""}`, 80),
      options: g.options.slice(0, LIMITES_FLOW.options).map((o) => ({ id: o.nom.slice(0, 80), title: couperFlow(o.nom, LIMITES_FLOW.titre), ...(o.prix ? { description: `+${prix(o.prix, devise)}` } : {}) })),
      unique,
      requis: g.obligatoire,
      min: g.obligatoire ? Math.max(1, g.min || 1) : 0,
      max,
    };
  });
}

export function slotsFormule(f: FormuleMenu, menu: MenuCompact): Slot[] | null {
  if (f.etapes.length > SLOTS_FLOW) return null;
  const parRef = new Map(menu.categories.flatMap((c) => c.produits).map((p) => [p.ref, p]));
  return f.etapes.map((e) => ({
    titre: couperFlow(`${e.nom} (${e.quantite > 1 ? `${e.quantite} au choix` : "obligatoire"})`, 80),
    options: e.choix
      .filter((c) => parRef.has(c.ref))
      .slice(0, LIMITES_FLOW.options)
      .map((c) => ({ id: c.ref, title: couperFlow(parRef.get(c.ref)!.nom, LIMITES_FLOW.titre), ...(c.supplement ? { description: `+${prix(c.supplement, menu.devise)}` } : {}) })),
    unique: e.quantite === 1,
    requis: true,
    min: e.quantite,
    max: e.quantite,
  }));
}

export function ecranProduit(menu: MenuCompact, ref: string, categorie: string, image: string | null, opts: { erreur?: string | null } = {}) {
  const produit = menu.categories.flatMap((c) => c.produits).find((p) => p.ref.toUpperCase() === ref.toUpperCase());
  const formule = produit ? null : menu.formules.find((f) => f.ref.toUpperCase() === ref.toUpperCase());
  if (!produit && !formule) return null;
  const slots = produit ? slotsProduit(produit, menu.devise) : slotsFormule(formule!, menu);
  if (!slots) return null;
  const data: Record<string, unknown> = {
    ref: (produit ?? formule)!.ref,
    categorie,
    nom: couperFlow((produit ?? formule)!.nom, 80),
    description: couperFlow(produit?.description ?? (formule ? formule.etapes.map((e) => e.nom).join(" + ") : "") ?? "", 300) || " ",
    image: image ?? IMAGE_VIDE,
    image_visible: !!image,
    bouton: couperFlow(`Ajouter au panier · ${prix((produit ?? formule)!.prix, menu.devise)}`, 35),
  };
  for (let i = 1; i <= SLOTS_FLOW; i++) {
    const s = slots[i - 1];
    Object.assign(data, {
      [`s${i}_titre`]: s?.titre ?? " ",
      [`s${i}_options`]: s?.options.length ? s.options : [{ id: "-", title: "-" }],
      [`s${i}_unique`]: !!s && s.unique,
      [`s${i}_multiple`]: !!s && !s.unique,
      [`s${i}_requis_unique`]: !!s && s.unique && s.requis,
      [`s${i}_requis_multiple`]: !!s && !s.unique && s.requis,
      [`s${i}_min`]: s ? (s.unique ? 0 : s.min) : 0,
      [`s${i}_max`]: s ? (s.unique ? 1 : s.max) : 1,
    });
  }
  if (opts.erreur) data.error_message = opts.erreur;
  return { screen: "PRODUIT", data };
}

// Formulaire « Ajouter au panier » → demande d'article (options par nom pour
// un plat, références des plats choisis pour une formule).
export function demandeDepuisFormulaire(charge: Record<string, unknown>): { ref: string; quantite: number; options: string[]; choix: string[]; remarque: string | null } {
  const liste = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []).filter((x): x is string => typeof x === "string" && x !== "-");
  const valeurs: string[] = [];
  for (let i = 1; i <= SLOTS_FLOW; i++) valeurs.push(...liste(charge[`r${i}`]), ...liste(charge[`c${i}`]));
  const ref = typeof charge.ref === "string" ? charge.ref : "";
  const formule = /^F\d+$/i.test(ref);
  const q = Number(charge.quantite);
  const remarque = typeof charge.remarque === "string" && charge.remarque.trim() ? charge.remarque.trim().slice(0, 200) : null;
  return { ref, quantite: Number.isInteger(q) && q >= 1 && q <= 10 ? q : 1, options: formule ? [] : valeurs, choix: formule ? valeurs : [], remarque };
}

export function ecranPanier(panier: Panier, devise: Devise, opts: { tutoiement: boolean }) {
  const lignes = panier.articles.map((a: ArticlePanier) => {
    const details = [...a.options.map((o) => o.nom), ...a.choix.map((c) => c.nom)];
    return `${a.quantite} × ${a.nom}${details.length ? ` (${details.join(", ")})` : ""} : ${prix(a.prix_unitaire * a.quantite, devise)}`;
  });
  const st = panier.articles.reduce((s, a) => s + a.prix_unitaire * a.quantite, 0);
  return {
    screen: "PANIER",
    data: {
      lignes: lignes.length ? lignes.join("\n") : opts.tutoiement ? "Ton panier est vide." : "Votre panier est vide.",
      totaux: `Sous-total : ${prix(st, devise)}`,
      lignes_options: panier.articles.length ? panier.articles.slice(0, LIMITES_FLOW.options).map((a) => ({ id: a.id, title: couperFlow(`${a.quantite} × ${a.nom}`, LIMITES_FLOW.titre) })) : [{ id: "-", title: "-" }],
      a_articles: panier.articles.length > 0,
    },
  };
}

// Réponse « Enregistrer ma commande » reçue dans la conversation
// (InteractiveData de Twilio) : jeton du Flow et lignes à retirer.
export function lireReponseFlow(brut: unknown): { jeton: string; retirer: string[] } | null {
  let o: unknown = brut;
  if (typeof brut === "string") {
    try {
      o = JSON.parse(brut);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const interne = typeof r.response_json === "string" ? lireReponseFlow(r.response_json) : null;
  if (interne) return interne;
  const jeton = typeof r.flow_token === "string" ? r.flow_token : null;
  if (!jeton || !/^[A-Za-z0-9_-]{16,80}$/.test(jeton)) return null;
  const retirer = (Array.isArray(r.retirer) ? r.retirer : []).filter((x): x is string => typeof x === "string" && /^[a-z0-9]{4,16}$/.test(x)).slice(0, 30);
  return { jeton, retirer };
}
