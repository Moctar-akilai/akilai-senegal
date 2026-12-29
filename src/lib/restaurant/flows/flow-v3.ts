// ============================================================================
// Menu WhatsApp CLASSIQUE (Flow v3, gardé le 29/12) — sans dépendance serveur.
//
// Version publiée le 25/12 qui s'affichait sur les téléphones (5 écrans,
// 13,8 Ko de Flow JSON). Gardée telle quelle pour revenir à un menu qui marche
// en un clic (Réglages → Expérience → « Menu classique ») si le menu à listes
// (flow-commun.ts) ne s'affiche pas. Le point de terminaison choisit la
// version d'après restaurant_flows.flow_version et l'écran d'origine.
//
// Flow à point de terminaison (données servies par AkilAI, doc Meta « Flow
// JSON » et « Implementing endpoints ») : le Flow publié chez Meta ne
// contient que la structure des écrans ; les catégories, plats, prix,
// options, ruptures et horaires viennent à chaque ouverture de
// menuDisponible (menu HubRise compris). Une modification du menu est donc
// visible tout de suite, sans republier le Flow.
//
// Écrans (v3, panier de plusieurs plats ; routes en avant seulement, chaque
// écran peut se mettre à jour lui-même par data_exchange) :
//   ACCUEIL → CATEGORIES → PRODUITS → PRODUIT → PANIER
//   (+ CATEGORIES → PANIER, PRODUITS → PANIER)
// - PRODUITS : plat + quantité + « Ajouter au panier » ; un plat sans option
//   obligatoire est ajouté tout de suite et l'écran se réaffiche avec la
//   confirmation et le bandeau « Voir mon panier · N articles · total » ; un
//   plat à options obligatoires ou une formule ouvre la fiche PRODUIT.
// - PRODUIT : options, quantité, remarque ; « Ajouter » réaffiche la fiche
//   avec la confirmation (flèche de retour → plats) et le lien « Voir mon
//   panier » ; les catégories se rafraîchissent au retour (refresh_on_back).
// - PANIER : article + nouvelle quantité (0 = retirer) puis « Mettre à jour le
//   panier » (même écran), « Enregistrer ma commande » (complete).
// Le panier est la ligne restaurant_paniers de la conversation, enregistrée à
// chaque ajout ou modification ; « Enregistrer » termine le Flow et la
// conversation reprend (mode, adresse, récapitulatif).
// WhatsApp ne transmet pas la clé « action » d'une charge ni les valeurs
// vides (test du 25/12 à 02:32-02:42) : chaque bouton envoie un jeu de clés
// qui lui est propre (vers_panier, produit, ref, ligne…), lu par
// actionDepuisEcran.
// ============================================================================

import type { ArticlePanier, Panier } from "../commandes-commun";
import { formaterPrix, type Devise, type MenuCompact } from "../menu-commun";
import { ventesDansMenu, type ReglagesVentes } from "../experience-commun";

// v2 (25/12) : premier écran ACCUEIL statique (aucune donnée dynamique), ouvert
// en « navigate » sans appel au point de terminaison ; le bouton « Voir le
// menu » appelle ensuite le point de terminaison. Envoyé par Twilio, un Flow
// dont le premier écran dépend du point de terminaison s'ouvrait en erreur sans
// qu'aucune requête n'arrive (test du 25/12 à 02:21), alors que l'aperçu du
// Gestionnaire WhatsApp appelait bien le point de terminaison.
// v3 (25/12) : panier de plusieurs plats (ajout depuis la liste des plats,
// quantités modifiables dans le panier), clés de charge sans « action ».
export const FLOW_VERSION_V3 = 3;
export const ECRANS_V3 = ["ACCUEIL", "CATEGORIES", "PRODUITS", "PRODUIT", "PANIER"];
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
  const charge: Record<string, string> = { ref: "${data.ref}", categorie: "${data.categorie}", quantite: "${form.quantite}", remarque: "${form.remarque}" };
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
  const quantitesPanier = [{ id: "0", title: "0 (retirer l'article)" }, ...quantites];
  // Bandeau du panier (catégories, plats, fiche) et confirmation d'ajout.
  const bandeauPanier = { lien_panier: champ("string", "Voir mon panier · 2 articles · 25,00 €"), panier_visible: champ("boolean", true) };
  const confirmation = { message: champ("string", "✓ 1 × Burger Royal ajouté"), message_visible: champ("boolean", false) };
  const lienPanier = { type: "EmbeddedLink", text: "${data.lien_panier}", visible: "${data.panier_visible}", "on-click-action": { name: "data_exchange", payload: { vers_panier: "${data.lien_panier}" } } };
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
            { type: "Footer", label: "Voir le menu", "on-click-action": { name: "data_exchange", payload: { ouvrir: "menu" } } },
          ],
        },
      },
      {
        id: "CATEGORIES",
        title: "Menu",
        refresh_on_back: true,
        data: { intro: champ("string", "Choisis une catégorie."), categories: tableau(OPTION_EXEMPLE), ...bandeauPanier, error_message: champ("string", "") },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextBody", text: "${data.intro}" },
            { type: "RadioButtonsGroup", name: "categorie", label: "Catégories", "data-source": "${data.categories}", required: true },
            lienPanier,
            { type: "Footer", label: "Voir les plats", "on-click-action": { name: "data_exchange", payload: { categorie: "${form.categorie}" } } },
          ],
        },
      },
      {
        id: "PRODUITS",
        title: "Menu",
        // Pas de refresh_on_back : la requête BACK ne porte pas la catégorie
        // affichée ; le bandeau se met à jour au prochain ajout depuis la liste.
        data: { titre: champ("string", "Burgers"), categorie: champ("string", "c1"), produits: tableau(OPTION_EXEMPLE), ...confirmation, ...bandeauPanier, error_message: champ("string", "") },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextSubheading", text: "${data.titre}" },
            { type: "TextBody", text: "${data.message}", visible: "${data.message_visible}" },
            { type: "RadioButtonsGroup", name: "produit", label: "Plats", "data-source": "${data.produits}", required: true },
            { type: "Dropdown", name: "quantite", label: "Quantité", "data-source": quantites, required: true, "init-value": "1" },
            lienPanier,
            { type: "Footer", label: "Ajouter au panier", "on-click-action": { name: "data_exchange", payload: { produit: "${form.produit}", quantite: "${form.quantite}", categorie: "${data.categorie}" } } },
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
          ...confirmation,
          ...bandeauPanier,
          error_message: champ("string", ""),
          ...slotsData,
        },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "Image", src: "${data.image}", height: 180, "scale-type": "cover", visible: "${data.image_visible}" },
            { type: "TextHeading", text: "${data.nom}" },
            { type: "TextBody", text: "${data.message}", visible: "${data.message_visible}" },
            { type: "TextBody", text: "${data.description}" },
            ...slotsComposants,
            { type: "Dropdown", name: "quantite", label: "Quantité", "data-source": quantites, required: true, "init-value": "1" },
            { type: "TextInput", name: "remarque", label: "Remarque", "helper-text": "Facultatif", required: false },
            lienPanier,
            { type: "Footer", label: "${data.bouton}", "on-click-action": { name: "data_exchange", payload: charge } },
          ],
        },
      },
      {
        id: "PANIER",
        title: "Mon panier",
        terminal: true,
        data: {
          lignes: champ("string", "1 × Burger Royal : 12,50 €"),
          totaux: champ("string", "Sous-total : 12,50 €"),
          lignes_options: tableau([{ id: "a1", title: "1 × Burger Royal" }]),
          a_articles: champ("boolean", true),
          ...confirmation,
          error_message: champ("string", ""),
        },
        layout: {
          type: "SingleColumnLayout",
          children: [
            { type: "TextBody", text: "${data.message}", visible: "${data.message_visible}" },
            { type: "TextBody", text: "${data.lignes}" },
            { type: "TextSubheading", text: "${data.totaux}" },
            { type: "Dropdown", name: "ligne", label: "Article à modifier", "data-source": "${data.lignes_options}", required: false, visible: "${data.a_articles}" },
            { type: "Dropdown", name: "nouvelle_quantite", label: "Nouvelle quantité", "data-source": quantitesPanier, required: false, visible: "${data.a_articles}" },
            {
              type: "EmbeddedLink",
              text: "Mettre à jour le panier",
              visible: "${data.a_articles}",
              "on-click-action": { name: "data_exchange", payload: { ligne: "${form.ligne}", nouvelle_quantite: "${form.nouvelle_quantite}" } },
            },
            { type: "TextCaption", text: "Pour ajouter d'autres plats, revenez en arrière avec la flèche en haut de l'écran." },
            { type: "Footer", label: "Enregistrer ma commande", enabled: "${data.a_articles}", "on-click-action": { name: "complete", payload: { panier: "${data.totaux}" } } },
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

// Action du bouton d'après l'écran d'origine et les clés reçues : WhatsApp ne
// transmet ni la clé « action » d'une charge ni les valeurs vides (test du
// 25/12 à 02:32-02:42 : depuis ACCUEIL [], depuis PRODUIT [ref,categorie,quantite]).
export type ActionFlow = "menu" | "categorie" | "produit" | "ajouter" | "panier" | "quantite";
export function actionDepuisEcran(ecran: string | undefined, charge: Record<string, unknown>): ActionFlow {
  const a = (cle: string) => typeof charge[cle] === "string" && (charge[cle] as string) !== "";
  if (ecran === "ACCUEIL") return "menu";
  if (a("vers_panier")) return "panier";
  if (ecran === "CATEGORIES") return a("categorie") ? "categorie" : "panier";
  if (ecran === "PRODUITS") return a("produit") ? "produit" : "panier";
  if (ecran === "PRODUIT") return a("ref") ? "ajouter" : "panier";
  if (ecran === "PANIER") return "quantite";
  return "menu";
}

// Lien « Voir mon panier · N articles · total » (caché tant que le panier est vide).
export function bandeau(panier: Panier, devise: Devise) {
  const n = panier.articles.reduce((s, a) => s + a.quantite, 0);
  const total = panier.articles.reduce((s, a) => s + a.prix_unitaire * a.quantite, 0);
  return { lien_panier: n ? `Voir mon panier · ${n} article${n > 1 ? "s" : ""} · ${prix(total, devise)}` : "Voir mon panier", panier_visible: n > 0 };
}

// Message de confirmation affiché en tête d'écran.
export function confirmationAjout(texte: string | null | undefined) {
  return { message: texte ?? " ", message_visible: !!texte };
}

// Plat à ajouter directement depuis la liste (aucune option obligatoire) ;
// sinon (options obligatoires, formule) la fiche PRODUIT s'ouvre.
// Un plat qui a des suggestions « Un petit extra ? » (ventes dans le menu)
// ouvre aussi sa fiche.
export function ajoutDirect(menu: MenuCompact, ref: string, ventes: ReglagesVentes = { mode: "aucune", suggestion_generale: null }): boolean {
  const produit = menu.categories.flatMap((c) => c.produits).find((p) => p.ref.toUpperCase() === ref.toUpperCase());
  return !!produit && !(produit.options ?? []).some((g) => g.obligatoire) && extrasPour(menu, ref, ventes).length === 0;
}

// Ventes dans le menu : groupe facultatif « Un petit extra ? » de la fiche
// d'un plat (ses suggestions) ou d'une formule (suggestion générale du
// restaurant). Plats disponibles sans option obligatoire, 5 au plus.
export const TITRE_EXTRA = "Un petit extra ?";
export function extrasPour(menu: MenuCompact, ref: string, ventes: ReglagesVentes): ProduitMenu[] {
  if (!ventesDansMenu(ventes)) return [];
  const produits = menu.categories.flatMap((c) => c.produits);
  const produit = produits.find((p) => p.ref.toUpperCase() === ref.toUpperCase());
  const simple = (p: ProduitMenu | undefined): p is ProduitMenu => !!p && !(p.options ?? []).some((g) => g.obligatoire) && p.ref.toUpperCase() !== ref.toUpperCase();
  const refs = produit ? (produit.suggestions ?? []) : [];
  const liste = produit ? refs.map((r) => produits.find((p) => p.ref === r)) : [produits.find((p) => p.id === ventes.suggestion_generale)];
  return liste.filter(simple).filter((p, i, t) => t.indexOf(p) === i).slice(0, 5);
}

// Nouvelle quantité d'une ligne du panier (0 = retirer) ; null si invalide.
export function changerQuantite(panier: Panier, ligne: unknown, quantite: unknown): { panier: Panier; nom: string; quantite: number } | null {
  const id = typeof ligne === "string" ? ligne : "";
  const q = Number(quantite);
  const article = panier.articles.find((x) => x.id === id);
  if (!article || !Number.isInteger(q) || q < 0 || q > 10) return null;
  const articles = q === 0 ? panier.articles.filter((x) => x.id !== id) : panier.articles.map((x) => (x.id === id ? { ...x, quantite: q } : x));
  return { panier: { ...panier, articles }, nom: article.nom, quantite: q };
}

export type Miniatures = Record<string, string>; // id du plat ou de la formule → JPEG base64
type ProduitMenu = MenuCompact["categories"][number]["produits"][number];
type FormuleMenu = MenuCompact["formules"][number];

const prix = (v: number, d: Devise) => formaterPrix(v, d).replace(/\u202f|\u00a0/g, " ");

export function idCategorie(i: number) {
  return `c${i + 1}`;
}

// Dernières commandes du client dans le menu WhatsApp (catégorie en tête,
// chacune ajoutée au panier en un clic) : références D1, D2…, refaites avec
// le menu actuel par le serveur.
export type CommandeFlow = { ref: string; titre: string; description: string };
export const CATEGORIE_DERNIERES = "dernieres";
export const estRefDerniere = (ref: string) => /^D\d{1,2}$/i.test(ref);

export function ecranCategories(menu: MenuCompact, panier: Panier, miniatures: Miniatures, opts: { tutoiement: boolean; message?: string | null; dernieres?: CommandeFlow[] }) {
  const dernieres = opts.dernieres ?? [];
  const categories: Option[] = menu.categories
    .filter((c) => c.produits.length)
    .slice(0, LIMITES_FLOW.options - (menu.formules.length ? 1 : 0) - (dernieres.length ? 1 : 0))
    .map((c) => {
      const i = menu.categories.indexOf(c);
      const image = c.produits.map((p) => miniatures[p.id]).find(Boolean);
      return { id: idCategorie(i), title: couperFlow(c.nom, LIMITES_FLOW.titre), description: `${c.produits.length} ${c.produits.length > 1 ? "plats" : "plat"}`, ...(image ? { image } : {}) };
    });
  if (menu.formules.length) {
    const image = menu.formules.map((f) => miniatures[f.id]).find(Boolean);
    categories.push({ id: "formules", title: "Formules", description: `${menu.formules.length} ${menu.formules.length > 1 ? "formules" : "formule"}`, ...(image ? { image } : {}) });
  }
  if (dernieres.length) {
    categories.unshift({
      id: CATEGORIE_DERNIERES,
      title: opts.tutoiement ? "Tes dernières commandes" : "Vos dernières commandes",
      description: `${dernieres.length} ${dernieres.length > 1 ? "commandes" : "commande"} · en un clic`,
    });
  }
  return {
    screen: "CATEGORIES",
    data: {
      intro: opts.message ?? (menu.ouvert ? (opts.tutoiement ? "Choisis une catégorie." : "Choisissez une catégorie.") : `Commandes fermées pour l'instant (${menu.raison ?? "fermé"}) : menu du prochain créneau.`),
      categories,
      ...bandeau(panier, menu.devise),
    },
  };
}

export function ecranProduits(menu: MenuCompact, categorie: string, miniatures: Miniatures, opts: { panier?: Panier; message?: string | null; dernieres?: CommandeFlow[]; tutoiement?: boolean } = {}) {
  const devise = menu.devise;
  const commun = { ...bandeau(opts.panier ?? { articles: [] } as unknown as Panier, devise), ...confirmationAjout(opts.message) };
  if (categorie === CATEGORIE_DERNIERES) {
    if (!opts.dernieres?.length) return null;
    return {
      screen: "PRODUITS",
      data: { titre: opts.tutoiement === false ? "Vos dernières commandes" : "Tes dernières commandes", categorie, produits: opts.dernieres.slice(0, LIMITES_FLOW.options).map((d) => optionPlat(d.ref, d.titre, d.description)), ...commun },
    };
  }
  if (categorie === "formules") {
    return {
      screen: "PRODUITS",
      data: { titre: "Formules", categorie, produits: menu.formules.slice(0, LIMITES_FLOW.options).map((f) => optionPlat(f.ref, f.nom, `${prix(f.prix, devise)} · à composer`, miniatures[f.id])), ...commun },
    };
  }
  const i = Number(/^c(\d+)$/.exec(categorie)?.[1] ?? 0) - 1;
  const c = menu.categories[i];
  if (!c) return null;
  return {
    screen: "PRODUITS",
    data: {
      titre: couperFlow(c.nom, 80),
      categorie,
      produits: c.produits
        .slice(0, LIMITES_FLOW.options)
        .map((p) => optionPlat(p.ref, p.nom, `${prix(p.prix, devise)}${(p.options ?? []).some((g) => g.obligatoire) ? " · à composer" : ""}${p.description ? ` · ${p.description}` : ""}`, miniatures[p.id])),
      ...commun,
    },
  };
}

function optionPlat(ref: string, nom: string, description: string, image?: string): Option {
  return { id: ref, title: couperFlow(nom, LIMITES_FLOW.titre), description: couperFlow(description, LIMITES_FLOW.description), ...(image ? { image } : {}) };
}

type Slot = { titre: string; options: Option[]; unique: boolean; requis: boolean; min: number; max: number };

function slotExtra(extras: ProduitMenu[], devise: Devise): Slot {
  return {
    titre: TITRE_EXTRA,
    options: extras.map((x) => ({ id: `+${x.ref}`, title: couperFlow(x.nom, LIMITES_FLOW.titre), description: `+${prix(x.prix, devise)}` })),
    unique: false,
    requis: false,
    min: 0,
    max: extras.length,
  };
}

export function slotsProduit(p: ProduitMenu, devise: Devise, extras: ProduitMenu[] = []): Slot[] | null {
  const groupes = p.options ?? [];
  if (groupes.filter((g) => g.obligatoire).length > SLOTS_FLOW) return null;
  const place = SLOTS_FLOW - (extras.length ? 1 : 0);
  const tries = [...groupes.filter((g) => g.obligatoire), ...groupes.filter((g) => !g.obligatoire)].slice(0, Math.max(place, groupes.filter((g) => g.obligatoire).length));
  const slots: Slot[] = tries.map((g) => {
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
  if (extras.length && slots.length < SLOTS_FLOW) slots.push(slotExtra(extras, devise));
  return slots;
}

export function slotsFormule(f: FormuleMenu, menu: MenuCompact, extras: ProduitMenu[] = []): Slot[] | null {
  if (f.etapes.length > SLOTS_FLOW) return null;
  const parRef = new Map(menu.categories.flatMap((c) => c.produits).map((p) => [p.ref, p]));
  const slots: Slot[] = f.etapes.map((e) => ({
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
  if (extras.length && slots.length < SLOTS_FLOW) slots.push(slotExtra(extras, menu.devise));
  return slots;
}

export function ecranProduit(menu: MenuCompact, ref: string, categorie: string, image: string | null, opts: { erreur?: string | null; panier?: Panier; message?: string | null; extras?: ProduitMenu[] } = {}) {
  const produit = menu.categories.flatMap((c) => c.produits).find((p) => p.ref.toUpperCase() === ref.toUpperCase());
  const formule = produit ? null : menu.formules.find((f) => f.ref.toUpperCase() === ref.toUpperCase());
  if (!produit && !formule) return null;
  const slots = produit ? slotsProduit(produit, menu.devise, opts.extras ?? []) : slotsFormule(formule!, menu, opts.extras ?? []);
  if (!slots) return null;
  const data: Record<string, unknown> = {
    ref: (produit ?? formule)!.ref,
    categorie,
    nom: couperFlow((produit ?? formule)!.nom, 80),
    description: couperFlow(produit?.description ?? (formule ? formule.etapes.map((e) => e.nom).join(" + ") : "") ?? "", 300) || " ",
    image: image ?? IMAGE_VIDE,
    image_visible: !!image,
    bouton: couperFlow(`${opts.message ? "Ajouter encore" : "Ajouter au panier"} · ${prix((produit ?? formule)!.prix, menu.devise)}`, 35),
    ...bandeau(opts.panier ?? ({ articles: [] } as unknown as Panier), menu.devise),
    ...confirmationAjout(opts.message),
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
// Les plats choisis dans « Un petit extra ? » (identifiants « +P3 ») sont
// rendus à part (extras), ajoutés comme lignes séparées.
export function demandeDepuisFormulaire(charge: Record<string, unknown>): { ref: string; quantite: number; options: string[]; choix: string[]; remarque: string | null; extras: string[] } {
  const liste = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []).filter((x): x is string => typeof x === "string" && x !== "-");
  const tout: string[] = [];
  for (let i = 1; i <= SLOTS_FLOW; i++) tout.push(...liste(charge[`r${i}`]), ...liste(charge[`c${i}`]));
  const extras = tout.filter((v) => v.startsWith("+")).map((v) => v.slice(1)).filter((v) => /^P\d+$/i.test(v));
  const valeurs = tout.filter((v) => !v.startsWith("+"));
  const ref = typeof charge.ref === "string" ? charge.ref : "";
  const formule = /^F\d+$/i.test(ref);
  const q = Number(charge.quantite);
  const remarque = typeof charge.remarque === "string" && charge.remarque.trim() ? charge.remarque.trim().slice(0, 200) : null;
  return { ref, quantite: Number.isInteger(q) && q >= 1 && q <= 10 ? q : 1, options: formule ? [] : valeurs, choix: formule ? valeurs : [], remarque, extras };
}

export function ecranPanier(panier: Panier, devise: Devise, opts: { tutoiement: boolean; message?: string | null }) {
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
      ...confirmationAjout(opts.message),
    },
  };
}

// Réponse « Enregistrer ma commande » reçue dans la conversation : jeton du
// Flow et lignes à retirer. Formes reconnues (test réel du 25/12 à 02:55 :
// Twilio envoie InteractiveData = {"flowResponse":{"panier","flow_token"}} et
// FlowData = la même réponse encodée deux fois en JSON) :
// - { flow_token, … } directement ;
// - { flowResponse: {…} } (Twilio) ;
// - { nfm_reply: { response_json: "…" } } (format Meta) ou { response_json } ;
// - chaînes JSON, éventuellement encodées plusieurs fois.
export function lireReponseFlow(brut: unknown, profondeur = 0): { jeton: string; retirer: string[] } | null {
  if (profondeur > 4) return null;
  let o: unknown = brut;
  if (typeof brut === "string") {
    try {
      o = JSON.parse(brut);
    } catch {
      return null;
    }
    if (typeof o === "string") return lireReponseFlow(o, profondeur + 1);
  }
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  for (const cle of ["flowResponse", "flow_response", "nfm_reply", "response_json"]) {
    const interne = r[cle] !== undefined ? lireReponseFlow(r[cle], profondeur + 1) : null;
    if (interne) return interne;
  }
  const jeton = typeof r.flow_token === "string" ? r.flow_token : null;
  if (!jeton || !/^[A-Za-z0-9_-]{16,80}$/.test(jeton)) return null;
  const retirer = (Array.isArray(r.retirer) ? r.retirer : []).filter((x): x is string => typeof x === "string" && /^[a-z0-9]{4,16}$/.test(x)).slice(0, 30);
  return { jeton, retirer };
}

// Clés présentes dans une réponse de Flow (journal, sans valeurs).
export function clesReponseFlow(brut: unknown, profondeur = 0): string[] {
  if (profondeur > 4 || brut == null) return [];
  let o: unknown = brut;
  if (typeof brut === "string") {
    try {
      o = JSON.parse(brut);
    } catch {
      return ["(texte)"];
    }
    if (typeof o === "string") return clesReponseFlow(o, profondeur + 1);
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return [];
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => {
    const sous = v && (typeof v === "object" || (typeof v === "string" && /^[{"]/.test(v))) ? clesReponseFlow(v, profondeur + 1) : [];
    return sous.length ? sous.map((x) => `${k}.${x}`) : [k];
  }).slice(0, 20);
}
