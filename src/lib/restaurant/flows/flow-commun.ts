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
// Écrans (v4/v5, 29/12 : listes de navigation, routes en avant seulement) :
//   ACCUEIL → CATEGORIES_k → PRODUITS_k → PRODUIT_k → CATEGORIES_k+1 …
//   CATEGORIES_k → RECAP_k → (CATEGORIES_k+1 | PRODUIT_k+1 | FIN)
// - CATEGORIES : liste de navigation (photo, nom, nombre de plats, flèche),
//   « Voir ma commande · N produits · total » en tête dès que le panier n'est
//   pas vide, catégories indisponibles « Indisponible pour le moment ».
// - PRODUITS : plats (photo, nom, prix, flèche) ; un appui ouvre la fiche.
// - PRODUIT : grande photo, prix, groupes « Requis » / « Facultatif » avec le
//   supplément de chaque option ; chaque choix rafraîchit la fiche (total du
//   bouton « Ajouter au panier · total », actif seulement quand tout est
//   rempli) ; l'ajout ramène aux catégories (tour suivant).
// - RECAP : articles (appui = Modifier), « Continuer ma commande », total,
//   « Valider ma commande » → FIN (terminal, complete).
// Meta interdit les cycles : chaque tour a ses propres écrans (TOURS_FLOW).
// Le panier est la ligne restaurant_paniers de la conversation, enregistrée à
// chaque ajout ou modification ; « Enregistrer » termine le Flow et la
// conversation reprend (mode, adresse, récapitulatif).
// WhatsApp ne transmet pas la clé « action » d'une charge ni les valeurs
// vides (test du 25/12 à 02:32-02:42) : chaque bouton envoie un jeu de clés
// qui lui est propre (vers_panier, produit, ref, ligne…), lu par
// actionDepuisEcran.
// ============================================================================

import { messageDernierTour } from "@/lib/commandes/menu-suite";
import { nombreEt } from "@/lib/pluriel";
import type { ArticlePanier, Panier } from "../commandes-commun";
import { demandeQuestionOption, formaterPrix, type Devise, type MenuCompact } from "../menu-commun";
import { ventesDansMenu, type ReglagesVentes } from "../experience-commun";
import { completerSelonModele } from "./modele-donnees";
import { ICONE_COUVERTS, ICONE_CROIX, ICONE_HISTORIQUE, ICONE_PANIER } from "./icones-flow";

// v2 (25/12) : premier écran ACCUEIL statique (aucune donnée dynamique), ouvert
// en « navigate » sans appel au point de terminaison ; le bouton « Voir le
// menu » appelle ensuite le point de terminaison. Envoyé par Twilio, un Flow
// dont le premier écran dépend du point de terminaison s'ouvrait en erreur sans
// qu'aucune requête n'arrive (test du 25/12 à 02:21), alors que l'aperçu du
// Gestionnaire WhatsApp appelait bien le point de terminaison.
// v3 (25/12) : panier de plusieurs plats, clés de charge sans « action ».
// v4 (29/12) : listes de navigation (NavigationList), fiche du plat avec total
// en direct, retour aux catégories après chaque ajout, résumé de commande.
// v5 (29/12) : v4 allégée. Publiée par Meta, la v4 à 12 tours (50 écrans,
// 227 Ko de Flow JSON) restait en chargement infini sur le téléphone et dans
// l'aperçu du Gestionnaire WhatsApp, sans aucune requête au point de
// terminaison : TOURS_FLOW ramené à 3 (14 écrans). Le numéro de version
// change pour que la v4 publiée ne soit plus envoyée (liste en repli).
// v6 (29/12) : v5 sans « error_message » dans le data model de la fiche
// (clé réservée que WhatsApp retire des données : fiche en erreur,
// « payload-schema-error »). La v5 publiée n'est plus envoyée.
// v7 (29/12, retours du test de bout en bout) : ACCUEIL = catégories du
// restaurant figées à la publication (boutons radio statiques : un appui ouvre
// la catégorie ; Twilio n'offre aucun moyen de passer des données au premier
// écran, voir AccueilFlow), écran « Un petit extra ? » (EXTRA_k) avant le
// résumé en mode « dans le menu », résumé (RECAP_k) avec « Continuer ma
// commande » en tête et « Valider ma commande · total » dans le Footer
// (Meta interdit tout autre composant à côté d'une liste de navigation : le
// résumé n'en est plus une).
// v8 (29/12) : « + Continuer ma commande » (l'émoji « ➕ » s'affichait en
// losange « ? »), groupe « Modifier un article » + aide (champ articles_aide
// ajouté au modèle de données : une v7 publiée n'est plus envoyée, republier).
export const FLOW_VERSION = 8;
// Menu classique (v3, 5 écrans, flow-v3.ts) : republiable en un clic depuis
// Réglages → Expérience si le menu à listes ne s'affiche pas.
export const FLOW_VERSION_CLASSIQUE = 3;
export type VersionFlow = typeof FLOW_VERSION | typeof FLOW_VERSION_CLASSIQUE;
export const lireVersionFlow = (v: unknown): VersionFlow => (Number(v) === FLOW_VERSION_CLASSIQUE ? FLOW_VERSION_CLASSIQUE : FLOW_VERSION);
// Taille maximale du Flow JSON visée (le client WhatsApp ne chargeait pas 227 Ko).
export const TAILLE_MAX_FLOW_JSON = 90_000;
export const ECRAN_ACCUEIL_FLOW = "ACCUEIL";
export const ECRAN_FIN_FLOW = "FIN";
// NavigationList : Flow JSON 6.2 et plus ; update/on-select-action : 6.0 et plus.
export const FLOW_JSON_VERSION = "7.1";
export const SLOTS_FLOW = 6;
// Tours du menu : un tour = catégories → plats → fiche (ou résumé). Meta
// interdit les cycles dans le routing_model : les écrans sont répétés
// (CATEGORIES_A … CATEGORIES_L) pour revenir « aux catégories » après chaque
// ajout en allant toujours en avant. 1 + 4 × TOURS_FLOW + 1 écrans (100 au plus
// chez Meta, mais 50 écrans ne s'affichaient pas : 3 tours = 14 écrans, environ
// 57 Ko). Au dernier tour, le résumé invite à enregistrer puis à écrire les
// autres plats dans la conversation. Ajustable ici (12 au plus, LETTRES_TOURS).
// Identifiants d'écrans : lettres et « _ » seulement (Meta refuse les chiffres,
// publication du 29/12 : « should only consist of alphabets and underscores »).
// v7 (29/12) : 4 tours (22 écrans, ~84 Ko) ; 5 tours dépassaient 105 Ko,
// au-delà des ~90 Ko visés (la v5 à 57 Ko s'affichait, la v4 à 227 Ko non).
export const TOURS_FLOW: number = 4;
export const LETTRES_TOURS = "ABCDEFGHIJKL";
export const IDENTIFIANT_ECRAN_VALIDE = /^[A-Za-z_]+$/;
export const LIMITES_FLOW = {
  options: 20,
  titre: 30,
  description: 300,
  imageListeOctets: 100_000,
  imageOctets: 300_000,
  // NavigationList (doc Meta) : 20 éléments ; titre 30, description 20,
  // métadonnée 80 ; bloc de fin 10 caractères ; libellé de la liste 80.
  liste: { elements: 20, titre: 30, description: 20, metadata: 80, fin: 10, label: 80, descriptionListe: 300 },
  // Libellé d'un groupe d'options (RadioButtonsGroup / CheckboxGroup) et d'un bouton.
  libelleGroupe: 30,
  bouton: 35,
};

// Libellé de groupe ≤ 30 caractères, le suffixe (« · Requis ») toujours gardé.
const libelleGroupe = (nom: string, suffixe: string) => `${couperFlow(nom, LIMITES_FLOW.libelleGroupe - suffixe.length)}${suffixe}`;

// Image transparente 1 × 1 (Image cachée quand le plat n'a pas de photo).
export const IMAGE_VIDE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

export const couperFlow = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);

export type Option = { id: string; title: string; description?: string; image?: string };
export const champ = (type: string, exemple: unknown) => ({ type, __example__: exemple });
export const tableau = (exemple: Option[]) => ({
  type: "array",
  items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, description: { type: "string" }, image: { type: "string" } } },
  __example__: exemple,
});
const tableauTextes = (exemple: string[]) => ({ type: "array", items: { type: "string" }, __example__: exemple });

// --- Écrans et tours ---------------------------------------------------------------

export type BaseEcran = "CATEGORIES" | "PRODUITS" | "PRODUIT" | "EXTRA" | "RECAP";
export const nomEcran = (base: BaseEcran, tour: number) => `${base}_${LETTRES_TOURS[Math.min(TOURS_FLOW, Math.max(1, tour)) - 1]}`;
export function lireEcran(nom: string | undefined): { base: BaseEcran | "ACCUEIL" | "FIN" | null; tour: number } {
  if (nom === ECRAN_ACCUEIL_FLOW || nom === ECRAN_FIN_FLOW) return { base: nom, tour: 1 };
  const m = /^(CATEGORIES|PRODUITS|PRODUIT|EXTRA|RECAP)_([A-Z])$/.exec(nom ?? "");
  const i = m ? LETTRES_TOURS.indexOf(m[2]) : -1;
  if (!m || i < 0) return { base: null, tour: 1 };
  return { base: m[1] as BaseEcran, tour: Math.min(i + 1, TOURS_FLOW) };
}
// Écran affiché après un ajout au tour t : catégories du tour suivant, ou le
// résumé au dernier tour.
export const ecranApresAjout = (tour: number) => (tour < TOURS_FLOW ? nomEcran("CATEGORIES", tour + 1) : nomEcran("RECAP", tour));

export function routingModel(): Record<string, string[]> {
  // ACCUEIL : une catégorie ouvre ses plats ; « Voir le menu », une catégorie
  // indisponible ou supprimée depuis la publication → catégories du tour A.
  const r: Record<string, string[]> = { [ECRAN_ACCUEIL_FLOW]: [nomEcran("CATEGORIES", 1), nomEcran("PRODUITS", 1)] };
  for (let k = 1; k <= TOURS_FLOW; k++) {
    const suivant = k < TOURS_FLOW ? nomEcran("CATEGORIES", k + 1) : null;
    const extra = nomEcran("EXTRA", k);
    // « Voir ma commande » : résumé, ou d'abord « Un petit extra ? ».
    r[nomEcran("CATEGORIES", k)] = [nomEcran("PRODUITS", k), nomEcran("RECAP", k), extra];
    // Une des dernières commandes ajoutée en un appui depuis la liste des plats
    // (au dernier tour : résumé, ou d'abord « Un petit extra ? »).
    r[nomEcran("PRODUITS", k)] = suivant ? [nomEcran("PRODUIT", k), suivant] : [nomEcran("PRODUIT", k), nomEcran("RECAP", k), extra];
    // Ajout → catégories du tour suivant ; modification d'un article → résumé.
    r[nomEcran("PRODUIT", k)] = suivant ? [suivant, nomEcran("RECAP", k)] : [nomEcran("RECAP", k), extra];
    r[extra] = [nomEcran("RECAP", k)];
    // Résumé → continuer (catégories), modifier un article (fiche), enregistrer.
    r[nomEcran("RECAP", k)] = suivant ? [suivant, nomEcran("PRODUIT", k + 1), ECRAN_FIN_FLOW] : [ECRAN_FIN_FLOW];
  }
  r[ECRAN_FIN_FLOW] = [];
  return r;
}

// --- Flow JSON publié chez Meta -----------------------------------------------------

// Élément d'une liste de navigation (doc Meta « NavigationList ») : action
// propre à chaque élément, avec une clé qui lui est propre (WhatsApp ne
// transmet ni la clé « action » ni les valeurs vides).
export type ElementListe = {
  id: string;
  "main-content": { title: string; description?: string; metadata?: string };
  start?: { image: string };
  end?: { title?: string; description?: string; metadata?: string };
  "on-click-action": { name: "data_exchange"; payload: Record<string, string> };
};
const texteObjet = (cles: string[]) => ({ type: "object", properties: Object.fromEntries(cles.map((c) => [c, { type: "string" }])) });
const tableauListe = (exemple: ElementListe[]) => ({
  type: "array",
  items: {
    type: "object",
    properties: {
      id: { type: "string" },
      "main-content": texteObjet(["title", "description", "metadata"]),
      start: texteObjet(["image"]),
      end: texteObjet(["title", "description", "metadata"]),
      "on-click-action": { type: "object", properties: { name: { type: "string" }, payload: { type: "object" } } },
    },
  },
  __example__: exemple,
});
const EXEMPLE_LISTE: ElementListe[] = [
  { id: "c1", "main-content": { title: "Burgers", description: "4 plats" }, start: { image: IMAGE_VIDE }, end: { title: "12,50 €" }, "on-click-action": { name: "data_exchange", payload: { categorie: "c1" } } },
];

// Écran fait d'une seule liste de navigation (Meta : aucun autre composant,
// pas de Footer, jamais terminal) ; le libellé de la liste sert de titre et de
// confirmation (« ✓ Burger Royal ajouté »).
export function ecranListeJson(id: string, titre: string) {
  return {
    id,
    title: titre,
    data: { liste_titre: champ("string", "Notre menu"), liste_description: champ("string", "Choisis une catégorie."), elements: tableauListe(EXEMPLE_LISTE) },
    layout: {
      type: "SingleColumnLayout",
      children: [{ type: "NavigationList", name: "liste", label: "${data.liste_titre}", description: "${data.liste_description}", "list-items": "${data.elements}" }],
    },
  };
}

function ecranProduitJson(id: string) {
  const slotsData: Record<string, unknown> = {};
  const slotsComposants: unknown[] = [];
  const charge: Record<string, string> = { ref: "${data.ref}", categorie: "${data.categorie}", ligne: "${data.ligne}", quantite: "${form.quantite}", remarque: "${form.remarque}" };
  for (let i = 1; i <= SLOTS_FLOW; i++) {
    charge[`r${i}`] = `\${form.r${i}}`;
    charge[`c${i}`] = `\${form.c${i}}`;
  }
  // Chaque choix rafraîchit la fiche (total du bouton, « Sélectionnez une
  // option », bouton actif) ; le bouton du bas ajoute l'article.
  const maj = { name: "data_exchange", payload: { ...charge, maj: "1" } };
  for (let i = 1; i <= SLOTS_FLOW; i++) {
    Object.assign(slotsData, {
      [`s${i}_titre`]: champ("string", "Cuisson · Requis"),
      [`s${i}_options`]: tableau([{ id: "A point", title: "À point", description: "+0,50 €" }]),
      [`s${i}_unique`]: champ("boolean", i === 1),
      [`s${i}_multiple`]: champ("boolean", false),
      [`s${i}_requis_unique`]: champ("boolean", i === 1),
      [`s${i}_requis_multiple`]: champ("boolean", false),
      [`s${i}_min`]: champ("number", 0),
      [`s${i}_max`]: champ("number", 1),
      [`r${i}_init`]: champ("string", ""),
      [`c${i}_init`]: tableauTextes([]),
    });
    slotsComposants.push(
      {
        type: "RadioButtonsGroup",
        name: `r${i}`,
        label: `\${data.s${i}_titre}`,
        "data-source": `\${data.s${i}_options}`,
        required: `\${data.s${i}_requis_unique}`,
        visible: `\${data.s${i}_unique}`,
        "init-value": `\${data.r${i}_init}`,
        "on-select-action": maj,
      },
      {
        type: "CheckboxGroup",
        name: `c${i}`,
        label: `\${data.s${i}_titre}`,
        "data-source": `\${data.s${i}_options}`,
        required: `\${data.s${i}_requis_multiple}`,
        visible: `\${data.s${i}_multiple}`,
        "min-selected-items": `\${data.s${i}_min}`,
        "max-selected-items": `\${data.s${i}_max}`,
        "init-value": `\${data.c${i}_init}`,
        "on-select-action": maj,
      }
    );
  }
  return {
    id,
    title: "Menu",
    data: {
      ref: champ("string", "P1"),
      categorie: champ("string", "c1"),
      ligne: champ("string", ""),
      nom: champ("string", "Burger Royal"),
      prix_texte: champ("string", "12,50 €"),
      description: champ("string", "Steak, cheddar, sauce maison"),
      image: champ("string", IMAGE_VIDE),
      image_visible: champ("boolean", false),
      bouton: champ("string", "Ajouter au panier · 12,50 €"),
      complet: champ("boolean", true),
      manquant: champ("boolean", false),
      manquant_texte: champ("string", "Sélectionnez une option"),
      quantites: tableau([{ id: "1", title: "1" }]),
      q_init: champ("string", "1"),
      remarque_init: champ("string", ""),
      ...slotsData,
    },
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "Image", src: "${data.image}", height: 220, "scale-type": "cover", visible: "${data.image_visible}" },
        { type: "TextHeading", text: "${data.nom}" },
        { type: "TextSubheading", text: "${data.prix_texte}" },
        { type: "TextBody", text: "${data.description}" },
        ...slotsComposants,
        { type: "Dropdown", name: "quantite", label: "Quantité", "data-source": "${data.quantites}", required: true, "init-value": "${data.q_init}", "on-select-action": maj },
        { type: "TextInput", name: "remarque", label: "Remarque", "helper-text": "Facultatif", required: false, "init-value": "${data.remarque_init}" },
        { type: "TextCaption", text: "${data.manquant_texte}", visible: "${data.manquant}" },
        { type: "Footer", label: "${data.bouton}", enabled: "${data.complet}", "on-click-action": { name: "data_exchange", payload: { ...charge, ajout: "1" } } },
      ],
    },
  };
}

// Écran d'accueil figé à la publication (aucune donnée : Twilio ouvre le Flow
// en « navigate » sur ce premier écran et son contenu whatsapp/flows n'a aucun
// champ pour des données initiales ; un premier écran demandé au point de
// terminaison s'ouvrait en erreur, test du 25/12 à 02:21). Il montre donc les
// catégories du restaurant telles qu'au moment de la publication, en boutons
// radio statiques (forme documentée par Meta ; une liste de navigation n'a de
// forme documentée que dynamique) : un appui ouvre la catégorie. Le contenu
// en direct (prix, ruptures, horaires, panier, dernières commandes) arrive dès
// l'écran suivant. Une catégorie ajoutée, renommée ou retirée demande de
// republier (empreinteAccueil, bandeau dans Réglages → Expérience) ; une
// catégorie retirée ou indisponible mène aux catégories du moment.
export type AccueilFlow = { categories: string[]; formules: boolean; dernieres: boolean; tutoiement: boolean };
export const ACCUEIL_PAR_DEFAUT: AccueilFlow = { categories: [], formules: false, dernieres: false, tutoiement: true };
export const ID_ACCUEIL_DERNIERES = "dernieres";
export const ID_ACCUEIL_FORMULES = "formules";
export const idAccueilCategorie = (n: number) => `a${n + 1}`;

export function optionsAccueil(a: AccueilFlow): Option[] {
  const options: Option[] = [];
  if (a.dernieres) options.push({ id: ID_ACCUEIL_DERNIERES, title: a.tutoiement ? "Tes dernières commandes" : "Vos dernières commandes", description: "Recommander en un appui" });
  const place = LIMITES_FLOW.options - options.length - (a.formules ? 1 : 0);
  a.categories.slice(0, place).forEach((nom, n) => options.push({ id: idAccueilCategorie(n), title: couperFlow(nom, LIMITES_FLOW.titre) }));
  if (a.formules) options.push({ id: ID_ACCUEIL_FORMULES, title: "Formules" });
  return options;
}

// Empreinte de ce que l'écran d'accueil publié affiche : différente de celle
// du menu actuel → republier pour mettre l'accueil à jour.
export function empreinteAccueil(a: AccueilFlow): string {
  const t = JSON.stringify(optionsAccueil(a));
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (Math.imul(31, h) + t.charCodeAt(i)) | 0;
  return `${a.categories.length}-${(h >>> 0).toString(36)}`;
}

function ecranAccueilJson(a: AccueilFlow) {
  const options = optionsAccueil(a);
  const t = a.tutoiement;
  return {
    id: ECRAN_ACCUEIL_FLOW,
    title: "Menu",
    layout: {
      type: "SingleColumnLayout",
      children: options.length
        ? [
            { type: "TextHeading", text: "Notre menu" },
            {
              type: "RadioButtonsGroup",
              name: "categorie",
              label: t ? "Choisis une catégorie" : "Choisissez une catégorie",
              required: false,
              "data-source": options,
              "on-select-action": { name: "data_exchange", payload: { accueil: "${form.categorie}" } },
            },
            { type: "Footer", label: "Voir tout le menu", "on-click-action": { name: "data_exchange", payload: { ouvrir: "menu" } } },
          ]
        : [
            { type: "TextHeading", text: "Notre menu" },
            { type: "TextBody", text: t ? "Choisis tes plats, ajoute-les au panier puis valide ta commande." : "Choisissez vos plats, ajoutez-les au panier puis validez votre commande." },
            { type: "Footer", label: "Voir le menu", "on-click-action": { name: "data_exchange", payload: { ouvrir: "menu" } } },
          ],
    },
  };
}

// Résumé (v7) : écran ordinaire (une liste de navigation interdit tout autre
// composant, dont le Footer). « + Continuer ma commande » en tête (lien,
// sauf au dernier tour), articles en boutons radio (un appui ouvre la fiche
// pour modifier), total, puis le bouton du bas « Valider ma commande ·
// total » → écran final.
function ecranRecapJson(id: string) {
  return {
    id,
    title: "Ma commande",
    data: {
      message: champ("string", "✓ Burger Royal ajouté"),
      message_visible: champ("boolean", true),
      continuer_visible: champ("boolean", true),
      articles_label: champ("string", "Modifier un article"),
      articles_aide: champ("string", "Touche un article pour le changer ou le retirer"),
      articles: tableau([{ id: "l1", title: "2 × Burger Royal", description: "25,00 € · Saignant" }]),
      articles_visible: champ("boolean", true),
      lignes: champ("string", "2 × Burger Royal : 25,00 €"),
      lignes_visible: champ("boolean", false),
      total: champ("string", "Total : 25,00 €"),
      limite: champ("string", "Pour ajouter d'autres plats, ferme le menu et écris-les-moi."),
      limite_visible: champ("boolean", false),
      bouton: champ("string", "Valider ma commande · 25,00 €"),
      complet: champ("boolean", true),
    },
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "TextSubheading", text: "${data.message}", visible: "${data.message_visible}" },
        { type: "EmbeddedLink", text: "+ Continuer ma commande", visible: "${data.continuer_visible}", "on-click-action": { name: "data_exchange", payload: { continuer: "1" } } },
        {
          type: "RadioButtonsGroup",
          name: "article",
          label: "${data.articles_label}",
          description: "${data.articles_aide}",
          required: false,
          "data-source": "${data.articles}",
          visible: "${data.articles_visible}",
          "on-select-action": { name: "data_exchange", payload: { modifier: "${form.article}" } },
        },
        { type: "TextBody", text: "${data.lignes}", visible: "${data.lignes_visible}" },
        { type: "TextSubheading", text: "${data.total}" },
        { type: "TextCaption", text: "${data.limite}", visible: "${data.limite_visible}" },
        { type: "Footer", label: "${data.bouton}", enabled: "${data.complet}", "on-click-action": { name: "data_exchange", payload: { enregistrer: "1" } } },
      ],
    },
  };
}

export function construireFlowJson(accueil: AccueilFlow = ACCUEIL_PAR_DEFAUT) {
  const ecrans: unknown[] = [ecranAccueilJson(accueil)];
  for (let k = 1; k <= TOURS_FLOW; k++) {
    ecrans.push(
      ecranListeJson(nomEcran("CATEGORIES", k), "Menu"),
      ecranListeJson(nomEcran("PRODUITS", k), "Menu"),
      ecranProduitJson(nomEcran("PRODUIT", k)),
      ecranListeJson(nomEcran("EXTRA", k), "Un petit extra ?"),
      ecranRecapJson(nomEcran("RECAP", k))
    );
  }
  ecrans.push({
    id: ECRAN_FIN_FLOW,
    title: "Ma commande",
    terminal: true,
    data: { titre: champ("string", "Tout est bon ?"), lignes: champ("string", "1 × Burger Royal : 12,50 €"), total: champ("string", "Total : 12,50 €"), avertissement: champ("string", "Je te confirme le total juste après.") },
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "TextHeading", text: "${data.titre}" },
        { type: "TextBody", text: "${data.lignes}" },
        { type: "TextSubheading", text: "${data.total}" },
        { type: "TextCaption", text: "${data.avertissement}" },
        { type: "Footer", label: "Valider ma commande", "on-click-action": { name: "complete", payload: { panier: "${data.total}" } } },
      ],
    },
  });
  return {
    version: FLOW_JSON_VERSION,
    data_api_version: "3.0",
    // Meta n'accepte que des routes en avant (pas de retour ni de cycle).
    routing_model: routingModel(),
    screens: ecrans as { id: string; terminal?: boolean; data?: Record<string, { type: string }>; layout: { children: unknown[] } }[],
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
  const s = flowJson().screens.find((x) => x.id === ecran);
  return s?.data ?? {};
}

export function routePermise(de: string | undefined, vers: string): boolean {
  if (!de || de === vers) return true;
  return (flowJson().routing_model[de] ?? []).includes(vers);
}

// Exactement les champs déclarés de l'écran, du bon type (voir modele-donnees.ts).
export function donneesCompletes(ecran: string, data: Record<string, unknown>): Record<string, unknown> {
  return completerSelonModele(champsDeclares(ecran), data);
}

// Action d'après l'écran d'origine et les clés reçues : WhatsApp ne transmet
// ni la clé « action » d'une charge ni les valeurs vides (test du 25/12 à
// 02:32-02:42) ; chaque élément et chaque bouton envoie sa propre clé.
export type ActionFlow = "menu" | "accueil" | "extra" | "categorie" | "indisponible" | "recap" | "produit" | "maj" | "ajouter" | "modifier" | "continuer" | "enregistrer" | "rien";
export function actionDepuisEcran(ecran: string | undefined, charge: Record<string, unknown>): ActionFlow {
  const a = (cle: string) => typeof charge[cle] === "string" && (charge[cle] as string) !== "";
  const { base } = lireEcran(ecran);
  if (base === "ACCUEIL") return a("accueil") ? "accueil" : "menu";
  if (base === null) return "menu";
  if (base === "CATEGORIES") return a("vers_recap") ? "recap" : a("categorie") ? "categorie" : a("indispo") ? "indisponible" : "rien";
  if (base === "PRODUITS") return a("produit") ? "produit" : "rien";
  if (base === "PRODUIT") return a("maj") ? "maj" : a("ref") ? "ajouter" : "rien";
  if (base === "EXTRA") return a("extra") ? "extra" : "recap";
  if (base === "RECAP") return a("modifier") ? "modifier" : a("continuer") ? "continuer" : a("enregistrer") ? "enregistrer" : "rien";
  return "rien";
}

const nbArticles = (panier: Panier) => panier.articles.reduce((s, a) => s + a.quantite, 0);
const totalPanier = (panier: Panier) => panier.articles.reduce((s, a) => s + a.prix_unitaire * a.quantite, 0);

// Plat à ajouter sans passer par ses options (aucune option obligatoire, pas
// de « Un petit extra ? ») : utilisé par la liste de repli et l'assistant.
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

export type Miniatures = Record<string, string>; // id du plat ou de la formule → JPEG base64
type ProduitMenu = MenuCompact["categories"][number]["produits"][number];
type FormuleMenu = MenuCompact["formules"][number];

const prix = (v: number, d: Devise) => formaterPrix(v, d).replace(/\u202f|\u00a0/g, " ");

export function idCategorie(i: number) {
  return `c${i + 1}`;
}

// Dernières commandes du client dans le menu WhatsApp (catégorie en tête,
// chacune ajoutée au panier en un appui) : références D1, D2…, refaites avec
// le menu actuel par le serveur.
export type CommandeFlow = { ref: string; titre: string; description: string };
export const CATEGORIE_DERNIERES = "dernieres";
export const estRefDerniere = (ref: string) => /^D\d{1,2}$/i.test(ref);

export function element(id: string, titre: string, payload: Record<string, string>, opts: { description?: string; metadata?: string; image?: string; fin?: string; finDescription?: string } = {}): ElementListe {
  const L = LIMITES_FLOW.liste;
  const fin = { ...(opts.fin ? { title: couperFlow(opts.fin, L.fin) } : {}), ...(opts.finDescription ? { description: couperFlow(opts.finDescription, L.fin) } : {}) };
  return {
    id,
    "main-content": {
      title: couperFlow(titre, L.titre),
      ...(opts.description ? { description: couperFlow(opts.description, L.description) } : {}),
      ...(opts.metadata ? { metadata: couperFlow(opts.metadata, L.metadata) } : {}),
    },
    ...(opts.image ? { start: { image: opts.image } } : {}),
    ...(Object.keys(fin).length ? { end: fin } : {}),
    "on-click-action": { name: "data_exchange", payload },
  };
}

// Add-ons d'une liste de navigation : Meta refuse une liste où seuls certains
// éléments portent « start » ou « end » (« NavigationList 'liste' cannot have
// only some items in the list with "end" add-on present », journal du 29/12 à
// 03:16:47 sur CATEGORIES_B : « Voir ma commande » avait un total, les
// catégories rien). Tous ou aucun : image vide (1 px transparent) pour une
// ligne sans photo, « › » pour une ligne sans texte de fin.
export const FIN_NEUTRE = "›";

// Émojis (pictogrammes, drapeaux, sélecteur de variante) : le lien
// EmbeddedLink les affiche en losange « ? » (test du 29/12 : « ➕ »). Textes
// fixes du Flow sans émoji ; « ✓ », « › », « × » s'affichent (caractères
// simples, testés sur téléphone).
export const REGEX_EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{20E3}]/u;
export function contientEmoji(texte: string): boolean {
  return REGEX_EMOJI.test(texte);
}
// Bloc « start » d'une ligne sans photo : icône des couverts (verte, PNG
// embarqué) plutôt qu'une image vide, que WhatsApp affiche en carré blanc
// (test du 29/12).
export function harmoniserListe(elements: ElementListe[], icone: string = ICONE_COUVERTS): ElementListe[] {
  const avecDebut = elements.some((e) => e.start);
  const avecFin = elements.some((e) => e.end);
  return elements.map((e) => ({
    ...e,
    ...(avecDebut && !e.start ? { start: { image: icone } } : {}),
    ...(avecFin && !e.end ? { end: { title: FIN_NEUTRE } } : {}),
  }));
}

const pluriel = (n: number, mot: string) => nombreEt(n, mot);

// Ligne « Voir ma commande · N produits · total » en tête des catégories,
// dès que le panier n'est pas vide.
export function elementCommande(panier: Panier, devise: Devise): ElementListe | null {
  const n = nbArticles(panier);
  if (!n) return null;
  return element("commande", "Voir ma commande", { vers_recap: "1" }, { description: pluriel(n, "produit"), fin: prix(totalPanier(panier), devise), image: ICONE_PANIER });
}

export function ecranCategories(menu: MenuCompact, panier: Panier, miniatures: Miniatures, opts: { tutoiement: boolean; message?: string | null; dernieres?: CommandeFlow[]; tour?: number }) {
  const t = opts.tutoiement;
  const elements: ElementListe[] = [];
  const commande = elementCommande(panier, menu.devise);
  if (commande) elements.push(commande);
  // Dernières commandes : seulement tant que le panier est vide (dès qu'un
  // plat est ajouté, elles disparaissent des écrans suivants).
  const dernieres = nbArticles(panier) ? [] : (opts.dernieres ?? []);
  if (dernieres.length) {
    elements.push(element(CATEGORIE_DERNIERES, t ? "Tes dernières commandes" : "Vos dernières commandes", { categorie: CATEGORIE_DERNIERES }, { description: pluriel(dernieres.length, "commande"), metadata: "En un appui", image: ICONE_HISTORIQUE }));
  }
  menu.categories.forEach((c, i) => {
    if (!c.produits.length) return;
    const image = c.produits.map((p) => miniatures[p.id]).find(Boolean);
    elements.push(element(idCategorie(i), c.nom, { categorie: idCategorie(i) }, { description: pluriel(c.produits.length, "plat"), image }));
  });
  if (menu.formules.length) {
    const image = menu.formules.map((f) => miniatures[f.id]).find(Boolean);
    elements.push(element("formules", "Formules", { categorie: "formules" }, { description: pluriel(menu.formules.length, "formule"), image }));
  }
  // Catégories sans plat proposé maintenant : visibles, sans photo, avec
  // « Indisponible pour le moment » (une liste de navigation ne peut pas
  // griser un élément : l'appui le rappelle simplement).
  (menu.categories_indisponibles ?? []).forEach((nom, i) => {
    elements.push(element(`x${i + 1}`, nom, { indispo: `x${i + 1}` }, { metadata: "Indisponible pour le moment", fin: "Indispo" }));
  });
  const intro = menu.ouvert ? (t ? "Choisis une catégorie." : "Choisissez une catégorie.") : `Commandes fermées pour l'instant (${menu.raison ?? "fermé"}) : menu du prochain créneau.`;
  return {
    screen: nomEcran("CATEGORIES", opts.tour ?? 1),
    data: {
      liste_titre: couperFlow(opts.message ?? "Notre menu", LIMITES_FLOW.liste.label),
      liste_description: intro,
      elements: harmoniserListe(elements.slice(0, LIMITES_FLOW.liste.elements)),
    },
  };
}

export function ecranProduits(menu: MenuCompact, categorie: string, miniatures: Miniatures, opts: { message?: string | null; dernieres?: CommandeFlow[]; tutoiement?: boolean; tour?: number } = {}) {
  const devise = menu.devise;
  const t = opts.tutoiement !== false;
  const ecran = (titre: string, elements: ElementListe[]) => ({
    screen: nomEcran("PRODUITS", opts.tour ?? 1),
    data: {
      liste_titre: couperFlow(opts.message ?? titre, LIMITES_FLOW.liste.label),
      liste_description: categorie === CATEGORIE_DERNIERES ? (t ? "Touche une commande pour l'ajouter au panier." : "Touchez une commande pour l'ajouter au panier.") : t ? "Touche un plat pour le choisir." : "Touchez un plat pour le choisir.",
      elements: harmoniserListe(elements.slice(0, LIMITES_FLOW.liste.elements)),
    },
  });
  if (categorie === CATEGORIE_DERNIERES) {
    if (!opts.dernieres?.length) return null;
    return ecran(t ? "Tes dernières commandes" : "Vos dernières commandes", opts.dernieres.map((d) => element(d.ref, d.titre, { produit: d.ref, categorie }, { metadata: d.description })));
  }
  if (categorie === "formules") {
    if (!menu.formules.length) return null;
    return ecran("Formules", menu.formules.map((f) => element(f.ref, f.nom, { produit: f.ref, categorie }, { description: "À composer", metadata: f.etapes.map((e) => e.nom).join(" + "), image: miniatures[f.id], fin: prix(f.prix, devise) })));
  }
  const i = Number(/^c(\d+)$/.exec(categorie)?.[1] ?? 0) - 1;
  const c = menu.categories[i];
  if (!c?.produits.length) return null;
  return ecran(
    couperFlow(c.nom, 80),
    c.produits.map((p) =>
      element(p.ref, p.nom, { produit: p.ref, categorie }, { description: (p.options ?? []).some((g) => g.obligatoire) ? "À composer" : undefined, metadata: p.description, image: miniatures[p.id], fin: prix(p.prix, devise) })
    )
  );
}

type Slot = { titre: string; groupe?: string; options: Option[]; supplements: Record<string, number>; unique: boolean; requis: boolean; min: number; max: number; extra?: boolean };

function slotExtra(extras: ProduitMenu[], devise: Devise): Slot {
  return {
    titre: libelleGroupe(TITRE_EXTRA, " · Facultatif"),
    options: extras.map((x) => ({ id: `+${x.ref}`, title: couperFlow(x.nom, LIMITES_FLOW.titre), description: `+${prix(x.prix, devise)}` })),
    supplements: Object.fromEntries(extras.map((x) => [`+${x.ref}`, x.prix])),
    unique: false,
    requis: false,
    min: 0,
    max: extras.length,
    extra: true,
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
    const options = g.options.slice(0, LIMITES_FLOW.options);
    return {
      titre: libelleGroupe(g.nom, g.obligatoire ? " · Requis" : " · Facultatif"),
      groupe: g.nom,
      options: options.map((o) => ({ id: o.nom.slice(0, 80), title: couperFlow(o.nom, LIMITES_FLOW.titre), ...(o.prix ? { description: `+${prix(o.prix, devise)}` } : {}) })),
      supplements: Object.fromEntries(options.map((o) => [o.nom.slice(0, 80), o.prix])),
      unique,
      requis: g.obligatoire,
      min: g.obligatoire ? Math.max(1, g.min || 1) : 0,
      max,
    };
  });
  if (extras.length && slots.length < SLOTS_FLOW) slots.push(slotExtra(extras, devise));
  return slots;
}

// Formule composée étape par étape : un groupe par étape, dans l'ordre,
// chaque choix modifiable jusqu'à l'ajout.
export function slotsFormule(f: FormuleMenu, menu: MenuCompact, extras: ProduitMenu[] = []): Slot[] | null {
  if (f.etapes.length > SLOTS_FLOW) return null;
  const parRef = new Map(menu.categories.flatMap((c) => c.produits).map((p) => [p.ref, p]));
  const slots: Slot[] = f.etapes.map((e, n) => {
    const choix = e.choix.filter((c) => parRef.has(c.ref)).slice(0, LIMITES_FLOW.options);
    return {
      titre: libelleGroupe(`Étape ${n + 1} · ${e.nom}`, `${e.quantite > 1 ? ` (${e.quantite})` : ""} · Requis`),
      options: choix.map((c) => ({ id: c.ref, title: couperFlow(parRef.get(c.ref)!.nom, LIMITES_FLOW.titre), ...(c.supplement ? { description: `+${prix(c.supplement, menu.devise)}` } : {}) })),
      supplements: Object.fromEntries(choix.map((c) => [c.ref, c.supplement])),
      unique: e.quantite === 1,
      requis: true,
      min: e.quantite,
      max: e.quantite,
    };
  });
  if (extras.length && slots.length < SLOTS_FLOW) slots.push(slotExtra(extras, menu.devise));
  return slots;
}

// Choix en cours sur la fiche (renvoyés à chaque rafraîchissement).
export type SaisieFiche = { r: string[]; c: string[][]; quantite: number; remarque: string };
const listeTextes = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []).filter((x): x is string => typeof x === "string" && x !== "-");

export function saisieDepuisCharge(charge: Record<string, unknown>): SaisieFiche {
  const r: string[] = [];
  const c: string[][] = [];
  for (let i = 1; i <= SLOTS_FLOW; i++) {
    r.push(listeTextes(charge[`r${i}`])[0] ?? "");
    c.push(listeTextes(charge[`c${i}`]));
  }
  const q = Number(charge.quantite);
  return { r, c, quantite: Number.isInteger(q) && q >= 0 && q <= 10 ? q : 1, remarque: typeof charge.remarque === "string" ? charge.remarque.slice(0, 200) : "" };
}

// Article du panier → choix de la fiche (bouton « Modifier » du résumé).
export function saisieDepuisArticle(menu: MenuCompact, a: ArticlePanier, slots: Slot[]): SaisieFiche {
  const r: string[] = [];
  const c: string[][] = [];
  const formule = menu.formules.find((f) => f.id === a.ref_id);
  const refDe = new Map(menu.categories.flatMap((x) => x.produits).map((p) => [p.id, p.ref]));
  for (let i = 0; i < SLOTS_FLOW; i++) {
    const s = slots[i];
    let valeurs: string[] = [];
    if (s && !s.extra) {
      if (formule) {
        const etape = formule.etapes[i];
        valeurs = a.choix.filter((x) => !etape || x.etape === etape.nom).map((x) => refDe.get(x.produit_id) ?? "").filter((v) => s.options.some((o) => o.id === v));
      } else {
        valeurs = a.options.filter((o) => o.groupe === s.groupe).map((o) => o.nom.slice(0, 80)).filter((v) => s.options.some((o) => o.id === v));
      }
    }
    r.push(s?.unique ? (valeurs[0] ?? "") : "");
    c.push(s && !s.unique ? valeurs : []);
  }
  return { r, c, quantite: a.quantite, remarque: a.remarque ?? "" };
}

// Total et état de la fiche d'après les choix en cours.
export function evaluerFiche(base: number, slots: Slot[], saisie: SaisieFiche): { total: number; complet: boolean; manquants: string[] } {
  let supplements = 0;
  let extras = 0;
  const manquants: string[] = [];
  slots.forEach((s, i) => {
    const choisis = (s.unique ? [saisie.r[i]] : saisie.c[i] ?? []).filter((v) => v && s.options.some((o) => o.id === v));
    const somme = choisis.reduce((t, v) => t + (s.supplements[v] ?? 0), 0);
    if (s.extra) extras += somme;
    else supplements += somme;
    if (s.requis && choisis.length < (s.unique ? 1 : s.min)) manquants.push(s.groupe ?? s.titre.replace(/ · Requis$/, ""));
  });
  return { total: (base + supplements) * saisie.quantite + extras, complet: manquants.length === 0, manquants };
}

export function ecranProduit(
  menu: MenuCompact,
  ref: string,
  categorie: string,
  image: string | null,
  opts: { erreur?: string | null; extras?: ProduitMenu[]; tour?: number; saisie?: SaisieFiche | null; ligne?: ArticlePanier | null; tutoiement?: boolean } = {}
) {
  const produit = menu.categories.flatMap((c) => c.produits).find((p) => p.ref.toUpperCase() === ref.toUpperCase());
  const formule = produit ? null : menu.formules.find((f) => f.ref.toUpperCase() === ref.toUpperCase());
  if (!produit && !formule) return null;
  const extras = opts.ligne ? [] : (opts.extras ?? []);
  const slots = produit ? slotsProduit(produit, menu.devise, extras) : slotsFormule(formule!, menu, extras);
  if (!slots) return null;
  const article = (produit ?? formule)!;
  const edition = !!opts.ligne;
  const saisie = opts.saisie ?? (opts.ligne ? saisieDepuisArticle(menu, opts.ligne, slots) : { r: [], c: [], quantite: 1, remarque: "" });
  if (!edition && saisie.quantite < 1) saisie.quantite = 1;
  const etat = evaluerFiche(article.prix, slots, saisie);
  const retirer = edition && saisie.quantite === 0;
  const t = opts.tutoiement !== false;
  const quantites = [...(edition ? [{ id: "0", title: "0 (retirer l'article)" }] : []), ...Array.from({ length: 10 }, (_, n) => ({ id: String(n + 1), title: String(n + 1) }))];
  const data: Record<string, unknown> = {
    ref: article.ref,
    categorie,
    ligne: opts.ligne?.id ?? "",
    nom: couperFlow(article.nom, 80),
    prix_texte: prix(article.prix, menu.devise),
    description: couperFlow(produit?.description ?? (formule ? formule.etapes.map((e) => e.nom).join(" + ") : "") ?? "", 300) || " ",
    image: image ?? IMAGE_VIDE,
    image_visible: !!image,
    bouton: couperFlow(retirer ? "Retirer du panier" : `${edition ? "Mettre à jour" : "Ajouter au panier"} · ${prix(etat.total, menu.devise)}`, 35),
    complet: retirer || etat.complet,
    manquant: !retirer && !etat.complet,
    manquant_texte: couperFlow(`${t ? "Sélectionne" : "Sélectionnez"} une option : ${etat.manquants.join(", ")}`, 200),
    quantites,
    q_init: String(saisie.quantite),
    remarque_init: saisie.remarque,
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
      [`r${i}_init`]: s?.unique ? (saisie.r[i - 1] ?? "") : "",
      [`c${i}_init`]: s && !s.unique ? (saisie.c[i - 1] ?? []) : [],
    });
  }
  if (opts.erreur) data.error_message = opts.erreur;
  return { screen: nomEcran("PRODUIT", opts.tour ?? 1), data };
}

// Formulaire « Ajouter au panier » → demande d'article (options par nom pour
// un plat, références des plats choisis pour une formule).
// Les plats choisis dans « Un petit extra ? » (identifiants « +P3 ») sont
// rendus à part (extras), ajoutés comme lignes séparées.
export function demandeDepuisFormulaire(charge: Record<string, unknown>): { ref: string; quantite: number; options: string[]; choix: string[]; groupes?: string[][]; remarque: string | null; extras: string[] } {
  // Un tableau par groupe affiché : chaque choix reste compté dans son groupe.
  const parGroupe = Array.from({ length: SLOTS_FLOW }, (_, i) => [...listeTextes(charge[`r${i + 1}`]), ...listeTextes(charge[`c${i + 1}`])]);
  const tout = parGroupe.flat();
  const extras = tout.filter((v) => v.startsWith("+")).map((v) => v.slice(1)).filter((v) => /^P\d+$/i.test(v));
  const valeurs = tout.filter((v) => !v.startsWith("+"));
  const ref = typeof charge.ref === "string" ? charge.ref : "";
  const formule = /^F\d+$/i.test(ref);
  const q = Number(charge.quantite);
  const remarque = typeof charge.remarque === "string" && charge.remarque.trim() ? charge.remarque.trim().slice(0, 200) : null;
  return { ref, quantite: Number.isInteger(q) && q >= 1 && q <= 10 ? q : 1, options: formule ? [] : valeurs, choix: formule ? valeurs : [], ...(formule ? {} : { groupes: parGroupe.map((g) => g.filter((v) => !v.startsWith("+"))) }), remarque, extras };
}

const detailsArticle = (a: ArticlePanier) => [...a.options.map((o) => o.nom), ...a.choix.map((c) => c.nom)];
const ligneArticle = (a: ArticlePanier, devise: Devise) => {
  const d = detailsArticle(a);
  return `${a.quantite} × ${a.nom}${d.length ? ` (${d.join(", ")})` : ""} : ${prix(a.prix_unitaire * a.quantite, devise)}`;
};

// Résumé de la commande : chaque article (appui = « Modifier »), « Continuer
// ma commande », total, « Valider ma commande ».
export function ecranRecap(panier: Panier, devise: Devise, opts: { tutoiement: boolean; message?: string | null; tour?: number }) {
  const tour = opts.tour ?? 1;
  const t = opts.tutoiement;
  const dernierTour = tour >= TOURS_FLOW;
  const vide = t ? "Ton panier est vide." : "Votre panier est vide.";
  const total = prix(totalPanier(panier), devise);
  const articles: Option[] = panier.articles.slice(0, LIMITES_FLOW.options).map((a) => {
    const d = detailsArticle(a);
    const desc = [prix(a.prix_unitaire * a.quantite, devise), d.join(", "), a.remarque ? `Remarque : ${a.remarque}` : ""].filter(Boolean).join(" · ");
    return { id: a.id, title: couperFlow(`${a.quantite} × ${a.nom}`, LIMITES_FLOW.titre), description: couperFlow(desc, LIMITES_FLOW.description) };
  });
  const modifiable = !dernierTour && articles.length > 0;
  const lignes = panier.articles.length ? panier.articles.map((a) => ligneArticle(a, devise)).join("\n") : vide;
  const complet = panier.articles.length > 0;
  const etiquettes = [`Valider ma commande · ${total}`, `Valider · ${total}`, "Valider ma commande"];
  return {
    screen: nomEcran("RECAP", tour),
    data: {
      message: couperFlow(dernierTour ? messageDernierTour(opts.message, { vide: !complet, tutoiement: t, articles: "plats" }) : (opts.message ?? (t ? "Ta commande" : "Votre commande")), 80),
      message_visible: true,
      // Au dernier tour, le lien ferme le menu et l'assistant en renvoie un.
      continuer_visible: true,
      // WhatsApp ajoute « (facultatif) » au libellé d'un choix non obligatoire :
      // libellé court, consigne dans l'aide (description, Flow JSON ≥ 4.0).
      articles_label: "Modifier un article",
      articles_aide: t ? "Touche un article pour le changer ou le retirer" : "Touchez un article pour le changer ou le retirer",
      // Un groupe d'options exige au moins une option, même caché.
      articles: articles.length ? articles : [{ id: "vide", title: couperFlow(vide, LIMITES_FLOW.titre) }],
      articles_visible: modifiable,
      lignes,
      lignes_visible: !modifiable,
      total: complet ? `Total : ${total} · ${pluriel(nbArticles(panier), "produit")}` : vide,
      limite: t ? "Je te confirme le total juste après." : "Je vous confirme le total juste après.",
      limite_visible: complet,
      bouton: etiquettes.find((e) => e.length <= LIMITES_FLOW.bouton) ?? "Valider",
      complet,
    },
  };
}

// « Un petit extra ? » (mode « dans le menu ») : juste avant le résumé, les
// suggestions des plats du panier (ou la suggestion générale du restaurant,
// sinon une boisson ou un dessert absents du panier), plats sans option
// obligatoire, 5 au plus. Un appui ajoute le plat ; « Non merci, voir ma
// commande » mène au résumé.
export function extrasPanier(menu: MenuCompact, panier: Panier, ventes: ReglagesVentes): ProduitMenu[] {
  if (!ventesDansMenu(ventes) || !panier.articles.length) return [];
  const produits = menu.categories.flatMap((c) => c.produits);
  const dans = new Set(panier.articles.map((a) => a.ref_id));
  // Ajoutable d'un appui : aucune option obligatoire à demander.
  const simple = (p: ProduitMenu | undefined): p is ProduitMenu => !!p && !dans.has(p.id) && !demandeQuestionOption(p);
  const refs = panier.articles.flatMap((a) => produits.find((p) => p.id === a.ref_id)?.suggestions ?? []);
  const candidats: (ProduitMenu | undefined)[] = refs.map((r) => produits.find((p) => p.ref === r));
  if (ventes.suggestion_generale) candidats.push(produits.find((p) => p.id === ventes.suggestion_generale));
  const liste: ProduitMenu[] = candidats.filter(simple);
  if (!liste.length) {
    // Une boisson, puis un dessert, d'après le nom de la catégorie.
    for (const motif of [/boisson|drink|soft|jus|bière|vin/i, /dessert|douceur|sucré|pâtisserie/i]) {
      const c = menu.categories.find((x) => motif.test(x.nom));
      const p = c?.produits.filter(simple).sort((x, y) => x.prix - y.prix)[0];
      if (p) liste.push(p);
    }
  }
  return liste.filter((p, i, tab) => tab.indexOf(p) === i).slice(0, 5);
}

export function ecranExtra(menu: MenuCompact, extras: ProduitMenu[], miniatures: Miniatures, opts: { tutoiement: boolean; message?: string | null; tour?: number }) {
  const t = opts.tutoiement;
  const elements = extras.map((p) => element(p.ref, p.nom, { extra: p.ref }, { metadata: p.description, image: miniatures[p.id], fin: prix(p.prix, menu.devise), finDescription: "Ajouter" }));
  elements.push(element("non", "Non merci", { extra_non: "1" }, { description: "Voir ma commande", image: ICONE_CROIX }));
  return {
    screen: nomEcran("EXTRA", opts.tour ?? 1),
    data: {
      liste_titre: couperFlow(opts.message ?? TITRE_EXTRA, LIMITES_FLOW.liste.label),
      liste_description: t ? "Touche un plat pour l'ajouter à ta commande." : "Touchez un plat pour l'ajouter à votre commande.",
      elements: harmoniserListe(elements),
    },
  };
}

// Écran terminal : dernier regard avant « Valider ma commande » (Meta
// n'autorise « complete » que sur un écran terminal, où une liste de
// navigation est interdite).
export function ecranFin(panier: Panier, devise: Devise, opts: { tutoiement: boolean }) {
  return {
    screen: ECRAN_FIN_FLOW,
    data: {
      titre: "Tout est bon ?",
      lignes: panier.articles.map((a) => ligneArticle(a, devise)).join("\n") || " ",
      total: `Total : ${prix(totalPanier(panier), devise)}`,
      avertissement: opts.tutoiement ? "Je te confirme le total juste après." : "Je vous confirme le total juste après.",
    },
  };
}

// Réponse « Valider ma commande » reçue dans la conversation : jeton du
// Flow et lignes à retirer. Formes reconnues (test réel du 25/12 à 02:55 :
// Twilio envoie InteractiveData = {"flowResponse":{"panier","flow_token"}} et
// FlowData = la même réponse encodée deux fois en JSON) :
// - { flow_token, … } directement ;
// - { flowResponse: {…} } (Twilio) ;
// - { nfm_reply: { response_json: "…" } } (format Meta) ou { response_json } ;
// - chaînes JSON, éventuellement encodées plusieurs fois.
export function lireReponseFlow(brut: unknown, profondeur = 0): { jeton: string; retirer: string[]; continuer?: true } | null {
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
  return { jeton, retirer, ...(r.continuer === "1" ? { continuer: true as const } : {}) };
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
