// ============================================================================
// Menu WhatsApp (Flow) de la boutique — sans dépendance serveur (migration 087).
//
// Même principe que le menu du Restaurant (restaurant/flows/flow-commun.ts, où
// sont notées les règles de Meta apprises en production) : le Flow publié ne
// contient que la structure des écrans, tout le contenu vient du serveur.
//
//   ACCUEIL → RAYONS_k → ARTICLES_k → ARTICLE_k → RAYONS_k+1 …
//   (RAYONS_k | ARTICLES_k) → PANIER_k → (RAYONS_k+1 | ARTICLE_k+1 | FIN)
//
// - Un seul rayon : l'écran des rayons est sauté.
// - ARTICLE : photo, prix, une caractéristique après l'autre ; seules les
//   valeurs qui mènent à une combinaison disponible sont proposées.
// - Meta refuse les boucles : chaque tour a ses propres écrans.
// - Le premier écran est figé à la publication (rayons) : republier quand ils
//   changent.
// ============================================================================

import { messageDernierTour } from "@/lib/commandes/menu-suite";
import { couper, formaterPrix, type Devise } from "@/lib/commandes/prix-commun";
import { nombreEt } from "@/lib/pluriel";
import type { ArticlePanier } from "@/lib/restaurant/commandes-commun";
import { champ, couperFlow, ECRAN_ACCUEIL_FLOW, ECRAN_FIN_FLOW, ecranListeJson, element, FLOW_JSON_VERSION, harmoniserListe, IMAGE_VIDE, LETTRES_TOURS, LIMITES_FLOW, tableau, type ElementListe, type Option } from "@/lib/restaurant/flows/flow-commun";
import { completerSelonModele } from "@/lib/restaurant/flows/modele-donnees";
import { ICONE_PANIER, ICONE_SAC } from "@/lib/restaurant/flows/icones-flow";
import { disponible, fourchettePrix, memeTexte, prixVariante, type Produit, type Variante } from "./catalogue-commun";
import { articlePour, libelleArticle, presentation, questionAxe, valeursPossibles, varianteChoisie, vendable, type ArticleBoutique } from "./commande-commun";
import type { RayonDisponible } from "./vitrine";

// À augmenter quand un champ d'écran change : l'ancien Flow n'est alors plus
// envoyé (liste en repli) jusqu'à la republication.
export const VERSION_FLOW_BOUTIQUE = 1;
// 1 + 4 × 5 + 1 = 22 écrans, autant que le menu du Restaurant (50 ne
// s'affichaient pas sur le téléphone).
export const TOURS_BOUTIQUE: number = 5;
export const AXES_FLOW = 3;
// Au-delà : liste déroulante (un groupe de boutons est limité à 20 options).
const BOUTONS_MAX = 8;
export const PAR_ECRAN = 17;
const QUANTITE_MAX = 10;

export type EcranBoutique = "RAYONS" | "ARTICLES" | "ARTICLE" | "PANIER";
export const nomEcranBoutique = (base: EcranBoutique, tour: number) => `${base}_${LETTRES_TOURS[Math.min(TOURS_BOUTIQUE, Math.max(1, tour)) - 1]}`;
export function lireEcranBoutique(nom: string | undefined): { base: EcranBoutique | null; tour: number } {
  const m = /^(RAYONS|ARTICLES|ARTICLE|PANIER)_([A-Z])$/.exec(nom ?? "");
  const i = m ? LETTRES_TOURS.indexOf(m[2]) : -1;
  return m && i >= 0 ? { base: m[1] as EcranBoutique, tour: Math.min(i + 1, TOURS_BOUTIQUE) } : { base: null, tour: 1 };
}

export function routesBoutique(): Record<string, string[]> {
  const n = nomEcranBoutique;
  const r: Record<string, string[]> = { [ECRAN_ACCUEIL_FLOW]: [n("RAYONS", 1), n("ARTICLES", 1)] };
  for (let k = 1; k <= TOURS_BOUTIQUE; k++) {
    const suivants = k < TOURS_BOUTIQUE ? [n("RAYONS", k + 1), n("ARTICLES", k + 1)] : [];
    r[n("RAYONS", k)] = [n("ARTICLES", k), n("PANIER", k)];
    r[n("ARTICLES", k)] = [n("ARTICLE", k), n("PANIER", k)];
    r[n("ARTICLE", k)] = [...suivants, n("PANIER", k)];
    r[n("PANIER", k)] = [...suivants, ...(suivants.length ? [n("ARTICLE", k + 1)] : []), ECRAN_FIN_FLOW];
  }
  r[ECRAN_FIN_FLOW] = [];
  return r;
}

// --- Flow JSON publié chez Meta -------------------------------------------------

export type AccueilBoutique = { rayons: string[] };
export const lireAccueilBoutique = (v: unknown): AccueilBoutique => {
  const r = (v as { rayons?: unknown } | null)?.rayons;
  return { rayons: Array.isArray(r) ? r.filter((x): x is string => typeof x === "string").slice(0, LIMITES_FLOW.options) : [] };
};
export const memeAccueil = (a: AccueilBoutique, b: AccueilBoutique) => JSON.stringify(a.rayons) === JSON.stringify(b.rayons);

function ecranAccueil(a: AccueilBoutique) {
  const plusieurs = a.rayons.length > 1;
  return {
    id: ECRAN_ACCUEIL_FLOW,
    title: "Boutique",
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "TextHeading", text: "Nos articles" },
        plusieurs
          ? {
              type: "RadioButtonsGroup",
              name: "rayon",
              label: "Choisis un rayon",
              required: false,
              "data-source": a.rayons.map((nom, i) => ({ id: `r${i + 1}`, title: couperFlow(nom, LIMITES_FLOW.titre) })),
              "on-select-action": { name: "data_exchange", payload: { accueil: "${form.rayon}" } },
            }
          : { type: "TextBody", text: "Choisis tes articles, ajoute-les à ton panier, puis valide ta commande." },
        { type: "Footer", label: plusieurs ? "Voir tous les rayons" : "Voir les articles", "on-click-action": { name: "data_exchange", payload: { ouvrir: "boutique" } } },
      ],
    },
  };
}

function ecranArticleJson(id: string) {
  const charge: Record<string, string> = { article: "${data.article}", rayon: "${data.rayon}", ligne: "${data.ligne}", quantite: "${form.quantite}" };
  for (let i = 1; i <= AXES_FLOW; i++) Object.assign(charge, { [`b${i}`]: `\${form.b${i}}`, [`l${i}`]: `\${form.l${i}}` });
  // Chaque choix rafraîchit la fiche : photo, prix, valeurs suivantes.
  const maj = { name: "data_exchange", payload: { ...charge, maj: "1" } };
  const donnees: Record<string, unknown> = {};
  const choix: unknown[] = [];
  for (let i = 1; i <= AXES_FLOW; i++) {
    for (const t of ["b", "l"]) {
      Object.assign(donnees, {
        [`${t}${i}_options`]: tableau([{ id: "M", title: "M" }]),
        [`${t}${i}_visible`]: champ("boolean", i === 1 && t === "b"),
        [`${t}${i}_init`]: champ("string", ""),
      });
      choix.push({
        type: t === "b" ? "RadioButtonsGroup" : "Dropdown",
        name: `${t}${i}`,
        label: `\${data.titre${i}}`,
        "data-source": `\${data.${t}${i}_options}`,
        required: `\${data.${t}${i}_visible}`,
        visible: `\${data.${t}${i}_visible}`,
        "init-value": `\${data.${t}${i}_init}`,
        "on-select-action": maj,
      });
    }
    donnees[`titre${i}`] = champ("string", "Taille");
  }
  return {
    id,
    title: "Article",
    data: {
      article: champ("string", "a1"),
      rayon: champ("string", "r1"),
      ligne: champ("string", ""),
      nom: champ("string", "Manteau slim"),
      prix_texte: champ("string", "30,00 €"),
      description: champ("string", "Coupe droite, doublé"),
      description_visible: champ("boolean", true),
      image: champ("string", IMAGE_VIDE),
      image_visible: champ("boolean", false),
      ...donnees,
      quantites: tableau([{ id: "1", title: "1" }]),
      q_init: champ("string", "1"),
      note: champ("string", "Quelle taille veux-tu ?"),
      note_visible: champ("boolean", false),
      bouton: champ("string", "Ajouter au panier"),
      complet: champ("boolean", true),
    },
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "Image", src: "${data.image}", height: 260, "scale-type": "cover", visible: "${data.image_visible}" },
        { type: "TextHeading", text: "${data.nom}" },
        { type: "TextSubheading", text: "${data.prix_texte}" },
        { type: "TextBody", text: "${data.description}", visible: "${data.description_visible}" },
        ...choix,
        { type: "Dropdown", name: "quantite", label: "Quantité", "data-source": "${data.quantites}", required: true, "init-value": "${data.q_init}", "on-select-action": maj },
        { type: "TextCaption", text: "${data.note}", visible: "${data.note_visible}" },
        { type: "Footer", label: "${data.bouton}", enabled: "${data.complet}", "on-click-action": { name: "data_exchange", payload: { ...charge, ajout: "1" } } },
      ],
    },
  };
}

// Écran ordinaire : Meta interdit un bouton du bas à côté d'une liste de navigation.
function ecranPanierJson(id: string) {
  return {
    id,
    title: "Mon panier",
    data: {
      message: champ("string", "✓ Manteau (M, Rouge) ajouté"),
      continuer_visible: champ("boolean", true),
      articles: tableau([{ id: "l1", title: "1 × Manteau", description: "M, Rouge · 30,00 €" }]),
      articles_visible: champ("boolean", true),
      lignes: champ("string", "1 × Manteau (M, Rouge) : 30,00 €"),
      lignes_visible: champ("boolean", false),
      total: champ("string", "Total : 30,00 €"),
      note: champ("string", "Livraison et paiement : juste après."),
      bouton: champ("string", "Valider ma commande · 30,00 €"),
      complet: champ("boolean", true),
    },
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "TextSubheading", text: "${data.message}" },
        { type: "EmbeddedLink", text: "+ Continuer mes achats", visible: "${data.continuer_visible}", "on-click-action": { name: "data_exchange", payload: { continuer: "1" } } },
        {
          type: "RadioButtonsGroup",
          name: "ligne",
          label: "Modifier un article",
          description: "Touche un article pour le changer ou le retirer",
          required: false,
          "data-source": "${data.articles}",
          visible: "${data.articles_visible}",
          "on-select-action": { name: "data_exchange", payload: { modifier: "${form.ligne}" } },
        },
        { type: "TextBody", text: "${data.lignes}", visible: "${data.lignes_visible}" },
        { type: "TextSubheading", text: "${data.total}" },
        { type: "TextCaption", text: "${data.note}" },
        { type: "Footer", label: "${data.bouton}", enabled: "${data.complet}", "on-click-action": { name: "data_exchange", payload: { valider: "1" } } },
      ],
    },
  };
}

type EcranJson = { id: string; terminal?: boolean; data?: Record<string, { type: string }>; layout: { children: unknown[] } };
export function construireFlowBoutique(accueil: AccueilBoutique = { rayons: [] }) {
  const ecrans: unknown[] = [ecranAccueil(accueil)];
  for (let k = 1; k <= TOURS_BOUTIQUE; k++) {
    ecrans.push(ecranListeJson(nomEcranBoutique("RAYONS", k), "Boutique"), ecranListeJson(nomEcranBoutique("ARTICLES", k), "Boutique"), ecranArticleJson(nomEcranBoutique("ARTICLE", k)), ecranPanierJson(nomEcranBoutique("PANIER", k)));
  }
  ecrans.push({
    id: ECRAN_FIN_FLOW,
    title: "Ma commande",
    terminal: true,
    data: { lignes: champ("string", "1 × Manteau (M, Rouge) : 30,00 €"), total: champ("string", "Total : 30,00 €") },
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "TextHeading", text: "Tout est bon ?" },
        { type: "TextBody", text: "${data.lignes}" },
        { type: "TextSubheading", text: "${data.total}" },
        { type: "TextCaption", text: "Je te demande la livraison et le paiement juste après, dans la conversation." },
        { type: "Footer", label: "Valider ma commande", "on-click-action": { name: "complete", payload: { panier: "${data.total}" } } },
      ],
    },
  });
  return { version: FLOW_JSON_VERSION, data_api_version: "3.0", routing_model: routesBoutique(), screens: ecrans as EcranJson[] };
}

let cache: Map<string, Record<string, { type: string }>> | null = null;
export function donneesEcranBoutique(ecran: string, data: Record<string, unknown>): Record<string, unknown> {
  cache ??= new Map(construireFlowBoutique().screens.map((s) => [s.id, s.data ?? {}]));
  return completerSelonModele(cache.get(ecran) ?? {}, data);
}
export const routePermiseBoutique = (de: string | undefined, vers: string) => !de || de === vers || (routesBoutique()[de] ?? []).includes(vers);

// --- Contenu des écrans ------------------------------------------------------------

export type ReponseEcran = { screen: string; data: Record<string, unknown> };
export type Vignettes = Record<string, string>; // id du produit ou du rayon → JPEG base64

const prix = (n: number, d: Devise) => formaterPrix(n, d).replace(/[\u202f\u00a0]/g, " ");
// Fin de ligne : 10 caractères au plus chez Meta (« 150 000 F », « 30,00 € »).
function prixCourt(n: number, d: Devise) {
  const t = prix(n, d).replace(" F CFA", " F");
  return t.length <= LIMITES_FLOW.liste.fin ? t : t.replace(/ (F|€)$/, "");
}
const totalDe = (articles: ArticlePanier[]) => articles.reduce((s, a) => s + a.prix_unitaire * a.quantite, 0);

function lignePanier(articles: ArticlePanier[], devise: Devise): ElementListe[] {
  if (!articles.length) return [];
  const n = articles.reduce((s, a) => s + a.quantite, 0);
  return [element("panier", "Voir mon panier", { vers_panier: "1" }, { description: nombreEt(n, "article"), fin: prixCourt(totalDe(articles), devise), image: ICONE_PANIER })];
}

function ecranListe(screen: string, titre: string, aide: string, elements: ElementListe[]): ReponseEcran {
  return { screen, data: { liste_titre: couperFlow(titre, LIMITES_FLOW.liste.label), liste_description: aide, elements: harmoniserListe(elements.slice(0, LIMITES_FLOW.liste.elements), ICONE_SAC) } };
}

// 20 lignes au plus : 17 par page, le panier, « Revenir au début » et « Voir la suite ».
const pages = (page: number, total: number, charge: (n: number) => Record<string, string>) => [
  ...(page > 1 ? [element("debut", "Revenir au début", charge(1))] : []),
  ...(page * PAR_ECRAN < total ? [element("suite", "Voir la suite", charge(page + 1), { description: `${total - page * PAR_ECRAN} de plus` })] : []),
];

export function ecranRayons(rayons: RayonDisponible[], articles: ArticlePanier[], devise: Devise, o: { tour: number; page?: number; message?: string | null; vignettes?: Vignettes }): ReponseEcran {
  const page = Math.min(Math.max(1, o.page ?? 1), Math.max(1, Math.ceil(rayons.length / PAR_ECRAN)));
  const lignes = rayons.slice((page - 1) * PAR_ECRAN, page * PAR_ECRAN).map((r) => element(r.id ?? "aucun", r.nom, { rayon: r.id ?? "aucun" }, { description: nombreEt(r.nombre, "article"), image: o.vignettes?.[r.id ?? "aucun"] }));
  const elements = [...lignePanier(articles, devise), ...(lignes.length ? lignes : [element("vide", "Rien pour le moment", { page_rayons: "1" }, { metadata: "Je n'ai rien de disponible à la vente en ce moment" })]), ...pages(page, rayons.length, (n) => ({ page_rayons: String(n) }))];
  return ecranListe(nomEcranBoutique("RAYONS", o.tour), o.message ?? "Nos rayons", "Choisis un rayon.", elements);
}

export function ecranArticles(rayon: { id: string; nom: string }, produits: Produit[], total: number, articles: ArticlePanier[], devise: Devise, jour: string, o: { tour: number; page: number; message?: string | null; vignettes?: Vignettes }): ReponseEcran {
  const lignes = produits.map((p) => {
    const f = fourchettePrix({ ...p, variantes: p.variantes.filter((v) => vendable(p, v)) }, jour, devise);
    const { titre, description } = presentation(p);
    // Pas de texte barré possible dans une liste : « au lieu de ».
    const avant = f.barre ? [`au lieu de ${prix(f.barre, devise)}`, `avant ${prix(f.barre, devise).replace(" CFA", "")}`].find((t) => t.length <= LIMITES_FLOW.liste.description) : undefined;
    const valeurs = p.axes[0] ? valeursPossibles(p, []).map((i) => p.axes[0].valeurs[i]).join(", ") : "";
    return element(p.id, titre, { article: p.id, rayon: rayon.id }, { description: avant ?? (f.min < f.max ? "À partir de" : undefined), metadata: [valeurs, description].filter(Boolean).join(" · ") || undefined, image: o.vignettes?.[p.id], fin: prixCourt(f.min, devise) });
  });
  return ecranListe(nomEcranBoutique("ARTICLES", o.tour), o.message ?? (rayon.id === "aucun" ? "Nos articles" : rayon.nom), "Touche un article pour le voir.", [...lignePanier(articles, devise), ...lignes, ...pages(o.page, total, (n) => ({ page: String(n), rayon: rayon.id }))]);
}

export type SaisieArticle = { valeurs: (string | null)[]; quantite: number };
export function lireSaisieArticle(charge: Record<string, unknown>): SaisieArticle {
  const texte = (v: unknown) => (typeof v === "string" && v && v !== "-" ? v : null);
  const q = Number(charge.quantite);
  return { valeurs: Array.from({ length: AXES_FLOW }, (_, i) => texte(charge[`b${i + 1}`]) ?? texte(charge[`l${i + 1}`])), quantite: Number.isInteger(q) && q >= 0 && q <= QUANTITE_MAX ? q : 1 };
}

// Choix gardés tant qu'ils mènent à une combinaison disponible ; une
// caractéristique à une seule valeur possible est choisie d'office.
export function resoudreChoix(p: Produit, valeurs: (string | null)[]): { choix: number[]; variante: Variante | null } {
  const choix: number[] = [];
  for (let i = 0; i < p.axes.length; i++) {
    const possibles = valeursPossibles(p, choix);
    const voulu = possibles.find((x) => valeurs[i] !== null && valeurs[i] !== undefined && memeTexte(p.axes[i].valeurs[x], valeurs[i]!)) ?? (possibles.length === 1 ? possibles[0] : undefined);
    if (voulu === undefined) break;
    choix.push(voulu);
  }
  return { choix, variante: varianteChoisie(p, choix) };
}

// Quantité encore possible pour une variante, hors ligne en cours de modification.
export function quantiteMax(p: Produit, v: Variante, articles: ArticleBoutique[], ligne: string | null): number {
  const deja = articles.filter((a) => a.variante_id === v.id && a.id !== ligne).reduce((s, a) => s + a.quantite, 0);
  return Math.max(0, Math.min(QUANTITE_MAX, (p.suivi_stock ? disponible(v) : Infinity) - deja));
}

export function photoChoisie(p: Produit, choix: number[]): string | null {
  return (p.photos.find((f) => f.valeur && choix.some((i, a) => memeTexte(p.axes[a].valeurs[i], f.valeur!))) ?? p.photos[0])?.chemin ?? null;
}

export function ecranArticle(p: Produit, rayon: string, articles: ArticleBoutique[], devise: Devise, jour: string, o: { tour: number; saisie?: SaisieArticle; ligne?: ArticleBoutique | null; image?: string | null }): ReponseEcran {
  const saisie = o.saisie ?? (o.ligne ? { valeurs: o.ligne.options.map((x) => x.nom), quantite: o.ligne.quantite } : { valeurs: [], quantite: 1 });
  const { choix, variante } = resoudreChoix(p, saisie.valeurs);
  const { titre, description } = presentation(p);
  const f = fourchettePrix({ ...p, variantes: variante ? [variante] : p.variantes.filter((v) => vendable(p, v)) }, jour, devise);
  const max = variante ? quantiteMax(p, variante, articles, o.ligne?.id ?? null) : 1;
  const quantite = saisie.quantite === 0 && o.ligne ? 0 : Math.min(Math.max(1, saisie.quantite), Math.max(1, max));
  const retirer = quantite === 0;
  const manque = variante || retirer ? null : p.axes[choix.length];
  const plein = !!variante && !retirer && max < 1;
  const montant = variante ? prixVariante(p, variante, jour, devise).prix * quantite : 0;
  const action = o.ligne ? "Mettre à jour" : "Ajouter au panier";
  const data: Record<string, unknown> = {
    article: p.id,
    rayon,
    ligne: o.ligne?.id ?? "",
    nom: couperFlow(titre, 80),
    prix_texte: couperFlow(`${f.min === f.max ? prix(f.min, devise) : `De ${prix(f.min, devise)} à ${prix(f.max, devise)}`}${f.barre ? ` au lieu de ${prix(f.barre, devise)}` : ""}`, 80),
    description: description ? couper(description, 600) : " ",
    description_visible: !!description,
    image: o.image ?? IMAGE_VIDE,
    image_visible: !!o.image,
    quantites: [...(o.ligne ? [{ id: "0", title: "0 (retirer du panier)" }] : []), ...Array.from({ length: Math.max(1, max) }, (_, i) => ({ id: String(i + 1), title: String(i + 1) }))],
    q_init: String(quantite),
    note: manque ? questionAxe(manque.nom) : plein ? "Tu as déjà dans ton panier tout ce qu'il me reste." : " ",
    note_visible: !!manque || plein,
    bouton: retirer ? "Retirer du panier" : variante && !plein ? ([`${action} · ${prix(montant, devise)}`, `Valider · ${prix(montant, devise)}`].find((t) => t.length <= LIMITES_FLOW.bouton) ?? action) : action,
    complet: retirer || (!!variante && !plein),
  };
  for (let i = 0; i < AXES_FLOW; i++) {
    const axe = p.axes[i];
    // La caractéristique suivante n'apparaît qu'une fois la précédente choisie.
    const valeurs = axe && i <= choix.length ? valeursPossibles(p, choix.slice(0, i)).map((x) => axe.valeurs[x]) : [];
    const options: Option[] = valeurs.map((v) => ({ id: v, title: couperFlow(v, LIMITES_FLOW.titre) }));
    const init = i < choix.length ? axe.valeurs[choix[i]] : "";
    const boutons = options.length > 0 && options.length <= BOUTONS_MAX;
    const liste = options.length > BOUTONS_MAX;
    data[`titre${i + 1}`] = axe ? couperFlow(axe.nom, 20) : " ";
    Object.assign(data, { [`b${i + 1}_options`]: boutons ? options : [{ id: "-", title: "-" }], [`b${i + 1}_visible`]: boutons, [`b${i + 1}_init`]: boutons ? init : "" });
    Object.assign(data, { [`l${i + 1}_options`]: liste ? options : [{ id: "-", title: "-" }], [`l${i + 1}_visible`]: liste, [`l${i + 1}_init`]: liste ? init : "" });
  }
  return { screen: nomEcranBoutique("ARTICLE", o.tour), data };
}

export function ecranPanier(articles: ArticlePanier[], devise: Devise, o: { tour: number; message?: string | null }): ReponseEcran {
  const dernier = o.tour >= TOURS_BOUTIQUE;
  const total = prix(totalDe(articles), devise);
  const options = articles.slice(0, LIMITES_FLOW.options).map((a) => ({ id: a.id, title: couperFlow(`${a.quantite} × ${a.nom}`, LIMITES_FLOW.titre), description: [a.options.map((x) => x.nom).join(", "), prix(a.prix_unitaire * a.quantite, devise)].filter(Boolean).join(" · ") }));
  const modifiable = !dernier && options.length > 0;
  return {
    screen: nomEcranBoutique("PANIER", o.tour),
    data: {
      message: couperFlow(dernier ? messageDernierTour(o.message, { vide: !articles.length, tutoiement: true, articles: "articles" }) : (o.message ?? "Ton panier"), 80),
      // Au dernier tour, le lien ferme le catalogue et l'assistant en renvoie un.
      continuer_visible: true,
      articles: options.length ? options : [{ id: "vide", title: "Ton panier est vide" }],
      articles_visible: modifiable,
      lignes: articles.length ? lignesTexte(articles, devise) : "Ton panier est vide.",
      lignes_visible: !modifiable,
      total: articles.length ? `Total : ${total}` : "Total : 0",
      note: "Je te demande la livraison et le paiement juste après.",
      bouton: [`Valider ma commande · ${total}`, `Valider · ${total}`].find((t) => t.length <= LIMITES_FLOW.bouton) ?? "Valider ma commande",
      complet: articles.length > 0,
    },
  };
}

const lignesTexte = (articles: ArticlePanier[], devise: Devise) => couper(articles.map((a) => `${a.quantite} × ${libelleArticle(a)} : ${prix(a.prix_unitaire * a.quantite, devise)}`).join("\n"), 4000);

export const ecranFinBoutique = (articles: ArticlePanier[], devise: Devise): ReponseEcran => ({ screen: ECRAN_FIN_FLOW, data: { lignes: lignesTexte(articles, devise), total: `Total : ${prix(totalDe(articles), devise)}` } });

// Ligne ajoutée ou remplacée ; la même variante n'a jamais deux lignes.
export function placerArticle(articles: ArticleBoutique[], p: Produit, v: Variante, quantite: number, ligne: string | null, jour: string, devise: Devise, nouvelId: () => string): ArticleBoutique[] {
  const jumelle = articles.find((a) => a.variante_id === v.id && a.id !== ligne);
  const n = Math.min(quantite, quantiteMax(p, v, articles, ligne)) + (jumelle?.quantite ?? 0);
  const cible = jumelle?.id ?? ligne;
  const article = articlePour(p, v, n, jour, devise, cible ?? nouvelId());
  if (!cible) return [...articles, article];
  return articles.filter((a) => a.id === cible || a.id !== ligne).map((a) => (a.id === cible ? article : a));
}
