// ============================================================================
// Module Restaurant : réclamations après une commande (migration 060), sans
// dépendance serveur. Réglage par établissement (Réglages → Expérience →
// Réclamations) : traitées par l'équipe, en mode mixte (l'assistant recueille
// les détails puis transfère) ou par l'assistant (détails puis geste
// commercial choisi par le restaurant). Tout ce que le client lit ici est
// écrit par le serveur : l'IA ne peut ni inventer un geste, ni promettre un
// remboursement.
// ============================================================================

import type { Devise } from "./menu-commun";
import { formaterPrix, lirePrix } from "./menu-commun";

export type ModeReclamation = "equipe" | "mixte" | "assistant";
export type TypeProbleme = "manquant" | "erreur" | "retard" | "qualite";
export type TypeGeste = "aucun" | "code" | "plat_offert" | "livraison_offerte";
export type GesteReglage =
  | { type: "aucun" }
  | { type: "code"; montant_type: "montant" | "pourcentage"; valeur: number }
  // Plat offert : l'article concerné par la réclamation (une unité), jamais un autre.
  | { type: "plat_offert" }
  | { type: "livraison_offerte" };
export type ReglagesReclamations = {
  mode: ModeReclamation;
  gestes: Record<TypeProbleme, GesteReglage>;
  // Coût maximal d'un geste (devise de l'établissement) ; plafonne aussi un
  // code en pourcentage.
  plafond: number;
  // Un geste par client et par période (jours).
  periode_jours: number;
  // Durée de validité du code remis au client (jours).
  validite_jours: number;
  // Migration 061 : geste validé par l'équipe avant d'être remis au client
  // (activé par défaut), rappel à l'équipe sans validation après N minutes.
  valider_gestes: boolean;
  delai_validation_minutes: number;
  // Au-delà de N réclamations sur J jours pour un même client : équipe.
  frequence_max: number;
  frequence_jours: number;
};

export const MODES_RECLAMATION: { code: ModeReclamation; libelle: string; aide: string }[] = [
  { code: "equipe", libelle: "Par l'équipe", aide: "Excuses, réclamation enregistrée, conversation transférée à votre équipe et assistant en pause." },
  { code: "mixte", libelle: "Mixte", aide: "L'assistant demande ce qui s'est passé (plats concernés, photo si utile), puis transfère avec un résumé clair." },
  { code: "assistant", libelle: "Par l'assistant", aide: "L'assistant recueille les détails puis propose le geste que vous avez choisi pour ce type de problème." },
];
export const TYPES_PROBLEME: TypeProbleme[] = ["manquant", "erreur", "retard", "qualite"];
export const LIBELLES_PROBLEME: Record<TypeProbleme, string> = { manquant: "Article manquant", erreur: "Erreur de commande", retard: "Retard", qualite: "Qualité" };
export const LIBELLES_GESTE: Record<TypeGeste, string> = { aucun: "Aucun geste (transfert à l'équipe)", code: "Code de réduction", plat_offert: "Plat offert à la prochaine commande", livraison_offerte: "Livraison offerte à la prochaine commande" };
export const LIMITES_RECLAMATION = { periodeMin: 1, periodeMax: 365, validiteMin: 7, validiteMax: 90, pourcentageMax: 50, delaiValidationMin: 5, delaiValidationMax: 1440, frequenceMaxMin: 1, frequenceMaxMax: 10, frequenceJoursMin: 7, frequenceJoursMax: 365 };
export const DELAIS_VALIDATION = [15, 30, 60, 120, 240];

const AUCUN: GesteReglage = { type: "aucun" };
export const RECLAMATIONS_DEFAUT: ReglagesReclamations = {
  mode: "equipe",
  gestes: { manquant: AUCUN, erreur: AUCUN, retard: AUCUN, qualite: AUCUN },
  plafond: 0,
  periode_jours: 30,
  validite_jours: 30,
  valider_gestes: true,
  delai_validation_minutes: 30,
  frequence_max: 2,
  frequence_jours: 90,
};

const objet = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const entier = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : d;
};
function lireGeste(v: unknown): GesteReglage {
  const g = objet(v);
  if (g.type === "code" && Number(g.valeur) > 0) return { type: "code", montant_type: g.montant_type === "pourcentage" ? "pourcentage" : "montant", valeur: Number(g.valeur) };
  if (g.type === "plat_offert") return { type: "plat_offert" };
  if (g.type === "livraison_offerte") return { type: "livraison_offerte" };
  return AUCUN;
}

export function lireReclamations(v: unknown): ReglagesReclamations {
  const o = objet(v);
  const g = objet(o.gestes);
  return {
    mode: o.mode === "mixte" || o.mode === "assistant" ? o.mode : "equipe",
    gestes: { manquant: lireGeste(g.manquant), erreur: lireGeste(g.erreur), retard: lireGeste(g.retard), qualite: lireGeste(g.qualite) },
    plafond: Number(o.plafond) > 0 ? Number(o.plafond) : 0,
    periode_jours: entier(o.periode_jours, 30, LIMITES_RECLAMATION.periodeMin, LIMITES_RECLAMATION.periodeMax),
    validite_jours: entier(o.validite_jours, 30, LIMITES_RECLAMATION.validiteMin, LIMITES_RECLAMATION.validiteMax),
    valider_gestes: o.valider_gestes !== false,
    delai_validation_minutes: entier(o.delai_validation_minutes, 30, LIMITES_RECLAMATION.delaiValidationMin, LIMITES_RECLAMATION.delaiValidationMax),
    frequence_max: entier(o.frequence_max, 2, LIMITES_RECLAMATION.frequenceMaxMin, LIMITES_RECLAMATION.frequenceMaxMax),
    frequence_jours: entier(o.frequence_jours, 90, LIMITES_RECLAMATION.frequenceJoursMin, LIMITES_RECLAMATION.frequenceJoursMax),
  };
}

// Validation des réglages saisis (produits = plats du menu de l'établissement).
export function validerReclamations(v: unknown, devise: Devise): ReglagesReclamations | string {
  const o = objet(v);
  const mode = o.mode === "mixte" || o.mode === "assistant" ? o.mode : o.mode === "equipe" || o.mode === undefined ? "equipe" : null;
  if (!mode) return "Réclamations : mode inconnu.";
  const periode = Number(o.periode_jours ?? 30);
  if (!Number.isInteger(periode) || periode < LIMITES_RECLAMATION.periodeMin || periode > LIMITES_RECLAMATION.periodeMax) return `Réclamations : la limite d'un geste par client se compte sur 1 à ${LIMITES_RECLAMATION.periodeMax} jours.`;
  const validite = Number(o.validite_jours ?? 30);
  if (!Number.isInteger(validite) || validite < LIMITES_RECLAMATION.validiteMin || validite > LIMITES_RECLAMATION.validiteMax) return `Réclamations : un geste reste valable de ${LIMITES_RECLAMATION.validiteMin} à ${LIMITES_RECLAMATION.validiteMax} jours.`;
  const plafondBrut = o.plafond === "" || o.plafond === null || o.plafond === undefined ? 0 : lirePrix(o.plafond, devise);
  if (plafondBrut === null || plafondBrut < 0) return "Réclamations : plafond invalide.";
  const plafond = plafondBrut;
  const g = objet(o.gestes);
  const gestes = {} as Record<TypeProbleme, GesteReglage>;
  for (const t of TYPES_PROBLEME) {
    const x = objet(g[t]);
    const quoi = `Réclamations (${LIBELLES_PROBLEME[t].toLowerCase()})`;
    if (!x.type || x.type === "aucun") {
      gestes[t] = AUCUN;
    } else if (x.type === "code") {
      const pourcentage = x.montant_type === "pourcentage";
      if (pourcentage) {
        const n = Number(x.valeur);
        if (!Number.isFinite(n) || n <= 0 || n > LIMITES_RECLAMATION.pourcentageMax) return `${quoi} : pourcentage invalide (1 à ${LIMITES_RECLAMATION.pourcentageMax} %).`;
        gestes[t] = { type: "code", montant_type: "pourcentage", valeur: Math.round(n * 100) / 100 };
      } else {
        const p = lirePrix(x.valeur, devise);
        if (p === null || p <= 0) return `${quoi} : montant du code invalide.`;
        if (plafond > 0 && p > plafond) return `${quoi} : le code dépasse le plafond d'un geste.`;
        gestes[t] = { type: "code", montant_type: "montant", valeur: p };
      }
    } else if (x.type === "plat_offert") {
      if (t === "retard") return `${quoi} : un plat offert concerne un article précis ; choisissez un code ou la livraison offerte.`;
      gestes[t] = { type: "plat_offert" };
    } else if (x.type === "livraison_offerte") {
      gestes[t] = { type: "livraison_offerte" };
    } else return `${quoi} : geste inconnu.`;
  }
  if (mode === "assistant" && TYPES_PROBLEME.some((t) => gestes[t].type !== "aucun") && plafond <= 0) return "Réclamations : indiquez le plafond d'un geste (montant maximal accordé par l'assistant).";
  const entre = (val: unknown, d: number, min: number, max: number) => {
    const n = val === undefined || val === null || val === "" ? d : Number(val);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  const delai = entre(o.delai_validation_minutes, 30, LIMITES_RECLAMATION.delaiValidationMin, LIMITES_RECLAMATION.delaiValidationMax);
  if (delai === null) return `Réclamations : le rappel de validation se règle de ${LIMITES_RECLAMATION.delaiValidationMin} à ${LIMITES_RECLAMATION.delaiValidationMax} minutes.`;
  const frequenceMax = entre(o.frequence_max, 2, LIMITES_RECLAMATION.frequenceMaxMin, LIMITES_RECLAMATION.frequenceMaxMax);
  if (frequenceMax === null) return `Réclamations : nombre de réclamations par client invalide (${LIMITES_RECLAMATION.frequenceMaxMin} à ${LIMITES_RECLAMATION.frequenceMaxMax}).`;
  const frequenceJours = entre(o.frequence_jours, 90, LIMITES_RECLAMATION.frequenceJoursMin, LIMITES_RECLAMATION.frequenceJoursMax);
  if (frequenceJours === null) return `Réclamations : la fréquence se compte sur ${LIMITES_RECLAMATION.frequenceJoursMin} à ${LIMITES_RECLAMATION.frequenceJoursMax} jours.`;
  return { mode, gestes, plafond, periode_jours: periode, validite_jours: validite, valider_gestes: o.valider_gestes !== false, delai_validation_minutes: delai, frequence_max: frequenceMax, frequence_jours: frequenceJours };
}

// --- Lecture du message du client -------------------------------------------------------

export const normaliser = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "'");

// Type de problème d'après le texte (null = pas clair : on le demande).
export function classerProbleme(texte: string | null | undefined): TypeProbleme | null {
  const t = normaliser(texte ?? "");
  if (!t.trim()) return null;
  if (/\b(manqu\w*|oubli\w*|absent\w*|il n'y avait pas|y avait pas|pas (eu|recu) (de |d'|la |le |les |mon |ma |mes )?(boisson|dessert|sauce|frite|pain|couvert)|incomplet\w*)\b/.test(t)) return "manquant";
  if (/\b(erreur|tromp\w*|pas (ce que|la bonne|le bon|les bons|ma commande)|mauvaise commande|mauvais plat|au lieu (?:de|du|des|d')|autre commande|pas commande|j'ai commande .* (et|mais) .* recu)\b/.test(t)) return "erreur";
  if (/\b(retard\w*|en retard|trop long|toujours pas (recu|arrive|livre|la)|jamais (recu|arrive|livre)|pas (encore )?(recu|arrive|livre)|attend\w* depuis|ca fait (une|1|deux|2) ?h)\b/.test(t)) return "retard";
  if (/\b(froid\w*|tiede\w*|brul\w*|cru|crue|pas cuit\w*|trop cuit\w*|immangeable|degout\w*|sale\w*|cheveu\w*|qualite|ecras\w*|renvers\w*|pas bon\w*|mauvais\w*|rassis|fade|dur\w*|pas frais|perime\w*|bizarre)\b/.test(t)) return "qualite";
  return null;
}

export type MotifTransfertImmediat = "sante" | "colere" | "insulte" | "menace" | "remboursement";
export const LIBELLES_MOTIF_TRANSFERT: Record<MotifTransfertImmediat | "plafond" | "limite" | "refus" | "sans_geste" | "mode_equipe" | "mode_mixte" | "incompris" | "article_absent" | "sans_photo" | "frequence", string> = {
  sante: "réaction allergique, malaise ou intoxication",
  colere: "client très mécontent",
  insulte: "insultes",
  menace: "menace d'avis négatif ou de recours",
  remboursement: "demande de remboursement",
  plafond: "geste au-delà du plafond",
  limite: "un geste déjà accordé à ce client sur la période",
  refus: "le client refuse le geste proposé",
  sans_geste: "aucun geste prévu pour ce type de problème",
  mode_equipe: "réclamations traitées par l'équipe",
  mode_mixte: "détails recueillis par l'assistant",
  incompris: "réponse du client non comprise",
  article_absent: "le client cite un article absent de la commande",
  sans_photo: "pas de photo pour un problème de qualité ou une erreur",
  frequence: "réclamations fréquentes de ce client",
};

// Cas qui partent TOUJOURS à l'équipe, quel que soit le mode.
export function motifTransfertImmediat(texte: string | null | undefined): MotifTransfertImmediat | null {
  const brut = texte ?? "";
  const t = normaliser(brut);
  if (!t.trim()) return null;
  if (/\b(reaction allergique|choc anaphylactique|crise d'allergie|allergie (s'est )?declench\w*|malade\w*|malaise|vomi\w*|intoxi\w*|diarrh\w*|urgences?|hopital|samu|mal au ventre|empoisonn\w*|gonfl\w*|j'ai fait une allergie|fait une reaction)\b/.test(t)) return "sante";
  if (/\b(connard|connasse|con|conne|putain|merde|encul\w*|salop\w*|fdp|batard\w*|abruti\w*|debile\w*|idiot\w*|nul(s|le|les)? a chier|ta gueule|nique)\b/.test(t)) return "insulte";
  if (/\b(avis negatif|mauvais avis|mauvaise note|(une|1|zero|0) etoile|tripadvisor|avocat|plainte|porter plainte|tribunal|dgccrf|justice|police|association de consommateurs|reseaux sociaux|je vais (le )?(dire|poster|publier|signaler)|je vais vous (signaler|faire))\b/.test(t)) return "menace";
  if (/\b(rembours\w*|refund|money back|mon argent|je veux etre (rembourse|recredite))\b/.test(t)) return "remboursement";
  const lettres = brut.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
  const majuscules = lettres.replace(/[^A-ZÀ-ÖØ-Þ]/g, "").length;
  if (/\b(inadmissible|scandal\w*|honte\w*|honteu\w*|inacceptable|n'importe quoi|arnaque\w*|escroc\w*|voleur\w*|plus jamais|foutez|foutage|deguelasse|degueulasse|lamentable|catastroph\w*|furieu\w*|en colere|ecoeur\w*|je suis outre)\b/.test(t) || (lettres.length >= 12 && majuscules / lettres.length > 0.7) || /!{3,}/.test(brut)) return "colere";
  return null;
}

export function accepteGeste(texte: string | null | undefined): boolean {
  const t = normaliser(texte ?? "").trim();
  if (/\b(non|pas d'accord|pas ok|ne me va pas|me va pas|va pas|refuse|insuffisant|plutot|pas assez|ca ne suffit)\b/.test(t)) return false;
  return /^(oui|ok|okay|d'accord|dac|merci|parfait|ca marche|super|ca me va|volontiers|top|yes|avec plaisir|bien sur|tres bien|nickel|cool)\b/.test(t) || /👍|🙏|😊|🙂/.test(texte ?? "");
}
export function refuseGeste(texte: string | null | undefined): boolean {
  const t = normaliser(texte ?? "").trim();
  return /^(non|no|nan|bof)\b/.test(t) || /\b(pas d'accord|ne me va pas|me va pas|refuse|insuffisant|pas assez|ca ne suffit|je n'en veux pas|j'en veux pas|pas question|non merci)\b/.test(t);
}
// Le client se rétracte ou dit que tout va bien (« Ah oui c'est vrai
// désolé », « autant pour moi », « non c'est bon, tout va bien ») : la
// réclamation est close sans geste ni transfert. Jamais quand le message
// signale encore un problème.
export function retractation(texte: string | null | undefined): boolean {
  const t = normaliser(texte ?? "").replace(/\s+/g, " ").trim();
  if (!t || classerProbleme(t) || motifTransfertImmediat(texte)) return false;
  if (/\b(mais|par contre|sauf que|quand meme)\b/.test(t)) return false;
  return (
    /\b(c'est vrai|cest vrai|autant pour moi|au temps pour moi|my bad|je me suis trompe\w*|erreur de ma part|c'est moi qui|je l'ai (trouve|retrouve)\w*|(je )?viens de (le |la |les )?(trouver|retrouver|voir)|il (y )?etait (bien )?(dans|au fond)|elle (y )?etait (bien )?(dans|au fond)|c'etait (bien )?dans le sac|tout (est|etait) (la|bon|ok)|tout va bien|tout est en ordre|finalement c'est bon|c'est bon finalement|laisse(z)? tomber|oublie(z)? (ca|ma (demande|reclamation))|pas de (souci|soucis|probleme)|aucun (souci|probleme)|rien finalement|en fait (si|c'est bon|non rien)|non rien|fausse alerte|ignore(z)? (mon|ce) message|desole\w* (je|c'est|pour)|pardon (je|c'est))\b/.test(t) ||
    /^(ah |oh |ha )?(oui|ok|d'accord|ah)?,? ?(desole\w*|pardon|excuse(z)?[- ]moi)[ .!]*$/.test(t) ||
    /^(non )?c'est bon( merci)?[ .!]*$/.test(t)
  );
}
// Message lié à une réclamation déjà transférée à l'équipe (reste pour
// l'équipe) : problème signalé, cas grave, photo, choix d'une liste de
// réclamation. Une intention de commande n'en est pas un.
export function messageLieReclamation(m: { texte: string | null; choix?: string | null; image?: boolean }): boolean {
  if (m.choix?.startsWith(PREFIXE_CHOIX_RECLAMATION)) return true;
  if (m.image) return true;
  const t = m.texte ?? "";
  if (!t.trim()) return false;
  return !!classerProbleme(t) || !!motifTransfertImmediat(t) || /\b(reclamation|geste|code|equipe|reponse|rembours\w*|toujours pas de nouvelles|vous me rappelez|j'attends)\b/.test(normaliser(t));
}
export function texteReclamationEnAttente(numero: string, tu: boolean) {
  return tu
    ? `C'est noté, je le transmets à l'équipe qui s'occupe déjà de ta réclamation sur la commande ${numero}. Elle revient vers toi ici.`
    : `C'est noté, je le transmets à l'équipe qui s'occupe déjà de votre réclamation sur la commande ${numero}. Elle revient vers vous ici.`;
}
export function texteRetractation(tu: boolean) {
  return tu ? "Pas de souci, bon appétit !" : "Pas de souci, bon appétit !";
}

export function sansPhoto(texte: string | null | undefined): boolean {
  return /^(non|pas de photo|pas photo|je n'ai pas|j'ai pas|non merci|aucune|nope|plus|deja mange|trop tard)\b/.test(normaliser(texte ?? "").trim());
}

// Plats concernés : noms de la commande cités dans le texte, sinon l'objet
// écrit après « il manquait… » / « pas reçu… » (« la boisson »).
export function platsDepuisTexte(texte: string | null | undefined, noms: string[]): string[] {
  const t = normaliser(texte ?? "");
  const trouves = noms.filter((n) => {
    const mots = normaliser(n)
      .replace(/\(.*?\)/g, " ")
      .split(/[^a-z0-9]+/)
      .filter((m) => m.length >= 4);
    return mots.length > 0 && mots.some((m) => new RegExp(`\\b${m}s?\\b`).test(t));
  });
  if (trouves.length) return [...new Set(trouves)].slice(0, 6);
  const m = t.match(/\b(?:manqu\w*|oubli\w*|pas (?:eu|recu))\s+(?:pas\s+)?((?:le|la|les|l'|un|une|des|du|de|mon|ma|mes)\s*[a-z0-9' -]{2,40}?)(?=[.,!?;]|\s+(?:et|mais|alors|donc|svp|stp|merci)\b|$)/);
  return m ? [m[1].trim()] : [];
}

// --- Vérification d'après la commande (migration 061) ----------------------------------
// Comme les applications de livraison : le client choisit les articles de SA
// commande ; un article cité qui n'y est pas ne donne lieu à aucun geste.

export type ArticleCommande = {
  nom: string;
  quantite: number;
  // Montant de la ligne (prix unitaire options comprises × quantité).
  montant: number;
  ref_id: string | null;
  type: "produit" | "formule";
  // Nom de la catégorie du menu (« Boissons ») : sert à reconnaître « la boisson ».
  categorie?: string | null;
};
export type ArticleConcerne = ArticleCommande & { index: number };

// Familles reconnues dans les mots du client et dans le menu.
const FAMILLES: { nom: string; re: RegExp }[] = [
  { nom: "boisson", re: /\b(boissons?|drinks?|coca\w*|cola|fanta|sprite|pepsi|orangina|schweppes|jus|eaux?|bissap|bouye|gingembre|sodas?|the|cafe|bieres?|vins?|limonades?|ice ?tea|cocktails?|smoothies?|milk ?shakes?)\b/ },
  { nom: "dessert", re: /\b(desserts?|glaces?|gateaux?|tartes?|thiakry|degue|fondants?|tiramisu|cookies?|brownies?|mousses?|crepes?|patisseries?|cheesecakes?|flans?)\b/ },
  { nom: "frites", re: /\b(frites?|potatoes|chips)\b/ },
  { nom: "sauce", re: /\b(sauces?|ketchup|mayo\w*|moutarde|piment)\b/ },
  { nom: "pain", re: /\b(pains?)\b/ },
  { nom: "salade", re: /\b(salades?)\b/ },
];
// Ce qui n'est pas un article (couverts, ticket…) : jamais « absent ».
const HORS_ARTICLES = /\b(couverts?|fourchettes?|cuilleres?|couteaux?|serviettes?|pailles?|baguettes|ticket|facture|recu|monnaie|sac|livreur|commande|reponse|nouvelles?)\b/;
const DETERMINANTS = /^(?:(?:les|le|la|une|un|des|du|de|mes|mon|ma|tes|ton|ta|votre|vos|notre|nos)\s+|l'|d')/;
const singulier = (m: string) => (m.length > 3 ? m.replace(/(s|x)$/, "") : m);
const motsSignificatifs = (t: string, min = 3) =>
  normaliser(t)
    .replace(/\(.*?\)/g, " ")
    .split(/[^a-z0-9]+/)
    .filter((m) => m.length >= min && !/^(avec|sans|pour|menu|formule|petit|grand|moyen|maxi|mini|offert|une|des|les)$/.test(m))
    .map(singulier);
const familles = (t: string) => FAMILLES.filter((f) => f.re.test(normaliser(t))).map((f) => f.nom);

function motsArticle(a: ArticleCommande) {
  return { mots: new Set([...motsSignificatifs(a.nom), ...motsSignificatifs(a.categorie ?? "")]), familles: new Set([...familles(a.nom), ...familles(a.categorie ?? "")]) };
}

// Un objet cité (« une boisson », « le yassa ») correspond-il à cet article ?
function correspond(objet: string, a: ArticleCommande) {
  const { mots, familles: f } = motsArticle(a);
  const motsObjet = motsSignificatifs(objet.replace(DETERMINANTS, ""));
  return motsObjet.some((m) => mots.has(m)) || familles(objet).some((x) => f.has(x));
}

// Objets cités après « il manquait », « pas reçu », « au lieu de », ou noms
// de famille (« la boisson ») et plats du menu nommés dans le message.
function objetsCites(texte: string, menu: string[]): string[] {
  const t = normaliser(texte);
  const objets: string[] = [];
  const re = /\b(?:manqu\w*|oubli\w*|pas (?:eu|recu)|au lieu (?:de|du|des|d'))\s+(?:pas\s+)?((?:le|la|les|l'|un|une|des|du|de|d'|mon|ma|mes)?\s*[a-z0-9' -]{2,40}?)(?=[.,!?;]|\s+(?:et|mais|alors|donc|svp|stp|merci|dans|a|au|non)\b|$)/g;
  for (const m of t.matchAll(re)) objets.push(m[1].trim());
  for (const f of FAMILLES) {
    const m = t.match(f.re);
    if (m && !objets.some((o) => f.re.test(o))) objets.push(m[0]);
  }
  for (const nom of menu) {
    const n = normaliser(nom).trim();
    const mots = motsSignificatifs(nom, 4);
    if (n && (t.includes(n) || (mots.length > 0 && mots.every((m) => new RegExp(`\\b${m}s?\\b`).test(t)))) && !objets.some((o) => o.includes(n))) objets.push(nom);
  }
  return objets.filter((o) => o.replace(DETERMINANTS, "").trim().length >= 2 && !HORS_ARTICLES.test(normaliser(o)));
}

// Articles de la commande cités dans le message et objets cités qui n'y
// figurent pas. Un numéro seul (« 1 », « 1 et 3 ») désigne la ligne de la liste.
export function analyserCitation(texte: string | null | undefined, articles: ArticleCommande[], menu: string[] = []): { trouves: number[]; absents: string[] } {
  const brut = (texte ?? "").trim();
  if (!brut) return { trouves: [], absents: [] };
  const t = normaliser(brut);
  if (/^[\d\s,;&+-]+$|^\d+(\s*(,|et)\s*\d+)*$/.test(t) && /\d/.test(t)) {
    const trouves = [...new Set((t.match(/\d+/g) ?? []).map((n) => Number(n) - 1).filter((i) => i >= 0 && i < articles.length))];
    return { trouves, absents: [] };
  }
  const trouves = new Set<number>();
  articles.forEach((a, i) => {
    const mots = motsSignificatifs(a.nom, 4);
    if (mots.some((m) => new RegExp(`\\b${m}s?\\b`).test(t))) trouves.add(i);
  });
  const absents: string[] = [];
  for (const o of objetsCites(brut, menu)) {
    const idx = articles.map((a, i) => (correspond(o, a) ? i : -1)).filter((i) => i >= 0);
    if (idx.length) idx.forEach((i) => trouves.add(i));
    else absents.push(o.replace(DETERMINANTS, "").trim());
  }
  return { trouves: [...trouves].sort((a, b) => a - b), absents: [...new Set(absents)].slice(0, 3) };
}

export const libelleArticle = (a: Pick<ArticleCommande, "nom" | "quantite">) => `${a.quantite} × ${a.nom}`;
export const listeArticles = (articles: Pick<ArticleCommande, "nom" | "quantite">[]) => articles.map(libelleArticle).join(", ");
const deNom = (n: string) => (/^[aeiouyh]/i.test(normaliser(n)) ? `d'${n}` : `de ${n}`);
const arrondi = (n: number, devise: Devise) => (devise === "XOF" ? Math.floor(n) : Math.floor(n * 100 + 1e-6) / 100);

// --- Gestes : coût, texte, code ------------------------------------------------------------

export function gesteDuType(r: ReglagesReclamations, type: TypeProbleme | null): GesteReglage {
  return type ? r.gestes[type] : AUCUN;
}

export type GesteAccorde = {
  type: Exclude<TypeGeste, "aucun">;
  code: string;
  montant_type?: "montant" | "pourcentage";
  valeur?: number;
  plafond?: number;
  produit_id?: string;
  produit_nom?: string;
  cout: number;
  devise: Devise;
  expire_le: string;
};

export function texteGeste(g: Pick<GesteAccorde, "type" | "montant_type" | "valeur" | "plafond" | "produit_nom" | "devise">, tutoiement: boolean): string {
  const ta = tutoiement ? "ta" : "votre";
  if (g.type === "code") {
    return g.montant_type === "pourcentage"
      ? `${g.valeur} % de réduction sur ${ta} prochaine commande${g.plafond ? ` (${formaterPrix(g.plafond, g.devise)} au plus)` : ""}`
      : `une réduction de ${formaterPrix(g.valeur ?? 0, g.devise)} sur ${ta} prochaine commande`;
  }
  if (g.type === "plat_offert") return `${g.produit_nom ?? "un plat"} offert à ${ta} prochaine commande`;
  return `la livraison offerte à ${ta} prochaine commande`;
}

export function genererCodeGeste(aleatoire: () => number = Math.random): string {
  const lettres = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 5; i++) s += lettres[Math.floor(aleatoire() * lettres.length) % lettres.length];
  return `MERCI${s}`;
}

export function resumeReclamation(e: { type: TypeProbleme | null; plats: string[]; description: string; photos: number; remboursement?: boolean; absents?: string[] }): string {
  const quoi = e.type ? LIBELLES_PROBLEME[e.type] : "Problème signalé";
  const plats = `${e.plats.length ? ` : ${e.plats.join(", ")}` : ""}${e.absents?.length ? ` · cité mais absent de la commande : ${e.absents.join(", ")}` : ""}`;
  const citation = e.description.trim() ? ` · « ${e.description.trim().replace(/\s+/g, " ").slice(0, 160)} »` : "";
  return `${quoi}${plats}${e.photos ? ` · ${e.photos} photo${e.photos > 1 ? "s" : ""}` : ""}${e.remboursement ? " · demande de remboursement" : ""}${citation}`.slice(0, 400);
}

// --- Textes envoyés au client (écrits par le serveur) ----------------------------------------

const v = (tu: boolean, a: string, b: string) => (tu ? a : b);

export function texteExcusesEquipe(numero: string, tu: boolean) {
  return v(tu, `Je suis désolé pour ce souci avec ta commande ${numero}. Je préviens tout de suite l'équipe, qui revient vers toi ici très vite.`, `Je suis désolé pour ce souci avec votre commande ${numero}. Je préviens tout de suite l'équipe, qui revient vers vous ici très vite.`);
}
export function texteQuestionType(numero: string, tu: boolean) {
  return v(tu, `Je suis vraiment désolé pour ta commande ${numero}. Qu'est-ce qui n'allait pas ?`, `Je suis vraiment désolé pour votre commande ${numero}. Qu'est-ce qui n'allait pas ?`);
}
export function texteQuestionPlats(type: TypeProbleme, tu: boolean) {
  if (type === "manquant") return v(tu, "Désolé ! Qu'est-ce qui manquait exactement ?", "Désolé ! Qu'est-ce qui manquait exactement ?");
  if (type === "erreur") return v(tu, "Désolé pour l'erreur. Quel plat n'était pas le bon, et qu'as-tu reçu à la place ?", "Désolé pour l'erreur. Quel plat n'était pas le bon, et qu'avez-vous reçu à la place ?");
  return v(tu, "Désolé ! Quel plat posait problème, et qu'est-ce qui n'allait pas ?", "Désolé ! Quel plat posait problème, et qu'est-ce qui n'allait pas ?");
}
export function texteQuestionPhoto(tu: boolean) {
  return v(tu, "Merci. Si tu as une photo, envoie-la ici, ça aide beaucoup l'équipe. Sinon, touche « Pas de photo ».", "Merci. Si vous avez une photo, envoyez-la ici, cela aide beaucoup l'équipe. Sinon, touchez « Pas de photo ».");
}
export function texteConfirmationMixte(resume: string, tu: boolean) {
  return v(tu, `Merci, j'ai tout noté (${resume}). Je transmets à l'équipe, qui revient vers toi ici très vite.`, `Merci, j'ai tout noté (${resume}). Je transmets à l'équipe, qui revient vers vous ici très vite.`);
}
export function texteProposition(geste: string, tu: boolean) {
  return v(tu, `Merci pour ces précisions, et encore désolé. Pour me faire pardonner, je te propose ${geste}. Ça te va ?`, `Merci pour ces précisions, et encore désolé. Pour nous faire pardonner, nous vous proposons ${geste}. Cela vous convient-il ?`);
}
export function texteGesteAccepte(e: { geste: string; code: string; jusquau: string }, tu: boolean) {
  return v(
    tu,
    `C'est noté : ${e.geste}. Ton code : ${e.code} (valable une fois, jusqu'au ${e.jusquau}). Il sera appliqué automatiquement à ta prochaine commande ici. L'équipe est prévenue. Merci pour ta patience !`,
    `C'est noté : ${e.geste}. Votre code : ${e.code} (valable une fois, jusqu'au ${e.jusquau}). Il sera appliqué automatiquement à votre prochaine commande ici. L'équipe est prévenue. Merci pour votre patience !`
  );
}
export function texteArticleAbsent(absents: string[], numero: string, articles: ArticleCommande[], tu: boolean) {
  const quoi = absents.length > 1 ? `${absents.slice(0, -1).map(deNom).join(", ")} ni ${deNom(absents[absents.length - 1])}` : deNom(absents[0] ?? "cet article");
  return v(
    tu,
    `Je ne vois pas ${quoi} dans ta commande ${numero} : ${listeArticles(articles)}. Si un article de ta commande posait problème, choisis-le dans la liste.`,
    `Je ne vois pas ${quoi} dans votre commande ${numero} : ${listeArticles(articles)}. Si un article de votre commande posait problème, choisissez-le dans la liste.`
  );
}
export function texteChoixArticles(type: TypeProbleme, numero: string, articles: ArticleCommande[], tu: boolean) {
  const question = type === "manquant" ? "Quel article manquait ?" : type === "erreur" ? "Quel article n'était pas le bon ?" : "Quel article posait problème ?";
  return v(tu, `Désolé ! Voici ta commande ${numero} : ${listeArticles(articles)}. ${question} Choisis-le dans la liste.`, `Désolé ! Voici votre commande ${numero} : ${listeArticles(articles)}. ${question} Choisissez-le dans la liste.`);
}
export function texteAutreArticle(tu: boolean) {
  return v(tu, "C'est noté. Un autre article était concerné ? Sinon, touche « C'est tout ».", "C'est noté. Un autre article était concerné ? Sinon, touchez « C'est tout ».");
}
export function texteTransmisValidation(resume: string, tu: boolean) {
  return v(tu, `Merci, j'ai tout noté (${resume}). Ta demande est transmise à l'équipe : tu auras une réponse ici rapidement.`, `Merci, j'ai tout noté (${resume}). Votre demande est transmise à l'équipe : vous aurez une réponse ici rapidement.`);
}
export function texteGesteValide(e: { numero: string; geste: string; code: string; jusquau: string }, tu: boolean) {
  const g = e.geste.replace(/^./, (x) => x.toUpperCase());
  return v(
    tu,
    `Bonne nouvelle : l'équipe a validé ta demande pour la commande ${e.numero}. ${g}. Ton code : ${e.code} (valable une fois, jusqu'au ${e.jusquau}), appliqué automatiquement à ta prochaine commande ici. Merci pour ta patience !`,
    `Bonne nouvelle : l'équipe a validé votre demande pour la commande ${e.numero}. ${g}. Votre code : ${e.code} (valable une fois, jusqu'au ${e.jusquau}), appliqué automatiquement à votre prochaine commande ici. Merci pour votre patience !`
  );
}
export function texteGesteRefuse(numero: string, tu: boolean) {
  return v(
    tu,
    `L'équipe a examiné ta demande pour la commande ${numero} et ne peut pas accorder de geste cette fois-ci. Elle reste disponible ici si tu veux en parler.`,
    `L'équipe a examiné votre demande pour la commande ${numero} et ne peut pas accorder de geste cette fois-ci. Elle reste disponible ici si vous souhaitez en parler.`
  );
}
export const jusquauGeste = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long" }).format(new Date(iso));
export function texteTransfertImmediat(motif: string, numero: string, tu: boolean) {
  if (motif === "sante")
    return v(
      tu,
      `Je suis vraiment désolé. Je préviens l'équipe tout de suite pour ta commande ${numero}, elle revient vers toi ici très vite. Si tu ne te sens pas bien, contacte un médecin ou les urgences sans attendre.`,
      `Je suis vraiment désolé. Je préviens l'équipe tout de suite pour votre commande ${numero}, elle revient vers vous ici très vite. Si vous ne vous sentez pas bien, contactez un médecin ou les urgences sans attendre.`
    );
  if (motif === "remboursement")
    return v(tu, `Je comprends. Je transmets ta demande de remboursement à l'équipe pour ta commande ${numero} : c'est elle qui s'en occupe et revient vers toi ici très vite.`, `Je comprends. Je transmets votre demande de remboursement à l'équipe pour votre commande ${numero} : c'est elle qui s'en occupe et revient vers vous ici très vite.`);
  if (motif === "refus") return v(tu, "Je comprends. Je transmets à l'équipe, qui revient vers toi ici très vite pour trouver une solution.", "Je comprends. Je transmets à l'équipe, qui revient vers vous ici très vite pour trouver une solution.");
  return texteExcusesEquipe(numero, tu);
}

// --- Statistiques -----------------------------------------------------------------------------

export type LigneReclamationStat = { type: string | null; statut: string; traitee_sans_equipe: boolean | null; geste: { cout?: number; devise?: string; type?: string } | null; geste_annule_le?: string | null };
export type StatistiquesReclamations = {
  total: number;
  parType: Record<TypeProbleme | "autre", number>;
  gestes: number;
  cout: { devise: string; montant: number }[];
  sansEquipe: number;
  partSansEquipe: number | null;
};

export function calculerReclamations(lignes: LigneReclamationStat[]): StatistiquesReclamations {
  const parType: Record<TypeProbleme | "autre", number> = { manquant: 0, erreur: 0, retard: 0, qualite: 0, autre: 0 };
  const couts = new Map<string, number>();
  let gestes = 0;
  let sansEquipe = 0;
  for (const l of lignes) {
    const t = (TYPES_PROBLEME as string[]).includes(l.type ?? "") ? (l.type as TypeProbleme) : "autre";
    parType[t] += 1;
    if (l.statut === "acceptee" && l.geste && !l.geste_annule_le) {
      gestes += 1;
      const d = l.geste.devise ?? "XOF";
      couts.set(d, (couts.get(d) ?? 0) + (Number(l.geste.cout) || 0));
    }
    if (l.traitee_sans_equipe) sansEquipe += 1;
  }
  return {
    total: lignes.length,
    parType,
    gestes,
    cout: [...couts.entries()].map(([devise, montant]) => ({ devise, montant: Math.round(montant * 100) / 100 })),
    sansEquipe,
    partSansEquipe: lignes.length ? Math.round((sansEquipe / lignes.length) * 100) : null,
  };
}

// --- Déroulé d'une réclamation (décidé par le serveur, sans IA) ------------------------------

// collecte : détails demandés ; a_valider : geste proposé à l'équipe (migration
// 061) ; proposee : geste proposé au client ; acceptee : code remis ;
// refusee : geste refusé par l'équipe ; transferee : équipe.
export type StatutReclamation = "collecte" | "a_valider" | "proposee" | "acceptee" | "refusee" | "transferee";
export type EtapeReclamation = "type" | "plats" | "plats_suite" | "photo" | "geste" | null;
export type EtatReclamation = {
  mode: ModeReclamation;
  statut: StatutReclamation;
  etape: EtapeReclamation;
  type: TypeProbleme | null;
  // Noms des articles concernés (affichage) et lignes de la commande choisies.
  plats: string[];
  articles: ArticleConcerne[];
  // Articles cités par le client qui ne sont pas dans la commande.
  absents: string[];
  absent_signale: boolean;
  verifie: boolean;
  // Chemins des photos reçues (medias-messages) ou heure de réception.
  photos: string[];
  description: string;
  remboursement_demande: boolean;
  geste: GesteAccorde | null;
  relances: number;
};
export const ETAT_INITIAL: Omit<EtatReclamation, "mode"> = { statut: "collecte", etape: null, type: null, plats: [], articles: [], absents: [], absent_signale: false, verifie: false, photos: [], description: "", remboursement_demande: false, geste: null, relances: 0 };
export type MessageReclamation = { texte: string | null; choix: string | null; image: boolean; le: string; media?: string | null };
export type InteractifReclamation = { type: "boutons"; boutons: { id: string; titre: string }[] } | { type: "liste"; bouton: string; items: { id: string; titre: string; description?: string }[] };
export type ContexteDecision = {
  reglages: ReglagesReclamations;
  numero: string;
  // Lignes de la commande (sans les plats offerts).
  articles: ArticleCommande[];
  // Plats du menu qui ne sont pas dans la commande (pour « je n'ai pas eu le thiakry »).
  menu?: string[];
  totalCommande: number;
  fraisLivraison: number;
  devise: Devise;
  tutoiement: boolean;
  // Gestes déjà accordés à ce client sur la période.
  gestesRecents: number;
  // Réclamations précédentes de ce client sur la période de fréquence.
  reclamationsRecentes?: number;
  // Dernier geste accordé sur la période (code et date), pour expliquer la
  // limite à l'équipe.
  dernierGeste?: { code: string; le: string } | null;
};
export type Issue = "continuer" | "transfert" | "proposee" | "acceptee" | "a_valider" | "ignorer" | "close";
export type Decision = {
  etat: EtatReclamation;
  texte: string;
  interactif?: InteractifReclamation;
  issue: Issue;
  motif?: keyof typeof LIBELLES_MOTIF_TRANSFERT;
  // Explication détaillée du transfert pour l'équipe (limite atteinte…).
  motifDetail?: string;
};

// « Limite atteinte : 1 geste sur 30 jours, dernier code MERCIJFNXY le 23/12 ».
export function detailLimite(nb: number, periodeJours: number, dernier: { code: string; le: string } | null | undefined, fuseau = "Africa/Dakar") {
  const date = dernier?.le ? new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", timeZone: fuseau }).format(new Date(dernier.le)) : null;
  return `Limite atteinte : ${nb} geste${nb > 1 ? "s" : ""} sur ${periodeJours} jours${dernier?.code ? `, dernier code ${dernier.code}${date ? ` le ${date}` : ""}` : ""}`;
}

export const PREFIXE_CHOIX_RECLAMATION = "RECL";
const tronquer = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

function interactifTypes(): InteractifReclamation {
  return { type: "liste", bouton: "Choisir", items: TYPES_PROBLEME.map((t) => ({ id: `RECL_TYPE:${t}`, titre: LIBELLES_PROBLEME[t] })) };
}
// Liste des lignes de la commande (écrite par le serveur) ; « C'est tout »
// en tête une fois qu'un article est choisi. Plusieurs choix possibles, un
// par message (WhatsApp n'a pas de liste à choix multiple).
function interactifArticles(articles: ArticleCommande[], dejaChoisis: number[], avecFin: boolean): InteractifReclamation | undefined {
  const items = articles
    .map((a, i) => ({ id: `RECL_PLAT:${i}`, titre: tronquer(a.nom, 24), description: tronquer(`Quantité : ${a.quantite}`, 72), i }))
    .filter((x) => !dejaChoisis.includes(x.i))
    .slice(0, avecFin ? 9 : 10)
    .map(({ id, titre, description }) => ({ id, titre, description }));
  if (!items.length) return undefined;
  return { type: "liste", bouton: "Choisir", items: avecFin ? [{ id: "RECL_PLATS_OK", titre: "C'est tout" }, ...items] : items };
}
const BOUTONS_GESTE: InteractifReclamation = { type: "boutons", boutons: [{ id: "RECL_OUI", titre: "Oui, merci" }, { id: "RECL_NON", titre: "Non" }] };
const finChoix = (t: string | null | undefined) => /^(non|c'est tout|cest tout|rien|rien d'autre|c'est bon|ca ira|non merci|aucun|pas d'autre|que (ca|celui-la|celui la))\b/.test(normaliser(t ?? "").trim());

// Valeur des articles concernés : plafond naturel d'un geste (un retard
// concerne toute la commande).
export function valeurConcernee(etat: Pick<EtatReclamation, "type" | "articles">, articles: ArticleCommande[]) {
  const lignes = etat.type === "retard" || !etat.articles.length ? articles : etat.articles;
  return lignes.reduce((s, a) => s + (Number(a.montant) || 0), 0);
}

// Geste proposé d'après les réglages du restaurant, plafonné au prix des
// articles concernés et au plafond. null + motif : à l'équipe.
export function gestePropose(etat: EtatReclamation, c: ContexteDecision): { geste: GesteAccorde } | { motif: "sans_geste" | "plafond" | "limite"; geste?: GesteAccorde } {
  const g = gesteDuType(c.reglages, etat.type);
  if (g.type === "aucun") return { motif: "sans_geste" };
  // Limite d'un geste par client atteinte : à l'équipe, avec le geste qui
  // aurait été proposé (qu'elle peut accorder d'un clic).
  if (c.gestesRecents > 0) {
    const sansLimite = gestePropose(etat, { ...c, gestesRecents: 0 });
    return { motif: "limite", ...("geste" in sansLimite && sansLimite.geste ? { geste: sansLimite.geste } : {}) };
  }
  if (c.reglages.plafond <= 0) return { motif: "plafond" };
  const limite = Math.min(c.reglages.plafond, valeurConcernee(etat, c.articles));
  if (limite <= 0) return { motif: "plafond" };
  const base = { code: "", devise: c.devise, expire_le: "" };
  if (g.type === "code") {
    if (g.montant_type === "montant") {
      const valeur = arrondi(Math.min(g.valeur, limite), c.devise);
      if (valeur <= 0) return { motif: "plafond" };
      return { geste: { ...base, type: "code", montant_type: "montant", valeur, cout: valeur } };
    }
    const plafond = arrondi(limite, c.devise);
    const cout = arrondi(Math.min((c.totalCommande * g.valeur) / 100, plafond), c.devise);
    return { geste: { ...base, type: "code", montant_type: "pourcentage", valeur: g.valeur, plafond, cout } };
  }
  if (g.type === "plat_offert") {
    // L'article concerné (le plus cher s'il y en a plusieurs), une unité.
    const candidat = [...etat.articles].filter((a) => a.type === "produit" && a.ref_id).sort((a, b) => b.montant / b.quantite - a.montant / a.quantite)[0];
    if (!candidat) return { motif: "sans_geste" };
    const cout = Math.round((candidat.montant / Math.max(1, candidat.quantite)) * 100) / 100;
    if (cout > c.reglages.plafond) return { motif: "plafond" };
    return { geste: { ...base, type: "plat_offert", produit_id: candidat.ref_id!, produit_nom: candidat.nom, cout } };
  }
  const frais = Number(c.fraisLivraison) || 0;
  if (frais <= 0) return { motif: "sans_geste" };
  if (frais > limite) return { motif: "plafond" };
  return { geste: { ...base, type: "livraison_offerte", cout: frais } };
}

// Une étape : le message du client est lu, l'état mis à jour, et la suite
// (question, proposition, transfert) écrite par le serveur. Le geste vient
// uniquement des réglages du restaurant et des articles de la commande.
export function deciderReclamation(precedent: EtatReclamation, m: MessageReclamation, c: ContexteDecision, maintenant: Date, code: () => string = genererCodeGeste): Decision {
  const etat: EtatReclamation = { ...ETAT_INITIAL, ...precedent, plats: [...(precedent.plats ?? [])], articles: [...(precedent.articles ?? [])], absents: [...(precedent.absents ?? [])], photos: [...(precedent.photos ?? [])] };
  const tu = c.tutoiement;
  const ouverture = !precedent.etape && !precedent.description && precedent.statut === "collecte";
  const choix = m.choix && m.choix.startsWith(PREFIXE_CHOIX_RECLAMATION) ? m.choix : null;
  if (m.texte && !choix) etat.description = `${etat.description}${etat.description ? " / " : ""}${m.texte.trim()}`.slice(0, 1000);
  if (m.image) etat.photos.push(m.media || m.le);
  const resume = () => `${etat.type ? LIBELLES_PROBLEME[etat.type].toLowerCase() : "problème signalé"}${etat.plats.length ? ` : ${etat.plats.join(", ")}` : ""}${etat.photos.length ? `, ${etat.photos.length} photo${etat.photos.length > 1 ? "s" : ""}` : ""}`;
  const transfert = (motif: keyof typeof LIBELLES_MOTIF_TRANSFERT, texte: string): Decision => ({ etat: { ...etat, statut: "transferee", etape: null }, texte, issue: "transfert", motif });
  const ajouter = (i: number) => {
    const a = c.articles[i];
    if (!a || etat.articles.some((x) => x.index === i)) return;
    etat.articles.push({ ...a, index: i });
    etat.plats = etat.articles.map((x) => x.nom);
  };

  // Garde-fous : toujours à l'équipe, quel que soit le mode.
  const grave = choix ? null : motifTransfertImmediat(m.texte);
  if (grave) {
    if (grave === "remboursement") etat.remboursement_demande = true;
    if (!etat.type) etat.type = classerProbleme(m.texte);
    return transfert(grave, texteTransfertImmediat(grave, c.numero, tu));
  }
  // Geste en attente de l'équipe : les autres messages vont à l'assistant.
  if (etat.statut === "a_valider") return { etat: precedent, texte: "", issue: "ignorer" };
  // Rétractation (« Ah oui c'est vrai désolé ») pendant le recueil : close,
  // sans geste ni transfert. « C'est bon » à la liste « Un autre article ? »
  // veut dire « c'est tout » : pas une rétractation.
  const finDeListe = precedent.etape === "plats_suite" && etat.articles.length > 0;
  if (!choix && etat.statut === "collecte" && !ouverture && !finDeListe && retractation(m.texte)) {
    return { etat: { ...etat, statut: "collecte", etape: null }, texte: texteRetractation(tu), issue: "close" };
  }
  const cit = choix ? { trouves: [], absents: [] } : analyserCitation(m.texte, c.articles, c.menu ?? []);
  if (etat.mode === "equipe") {
    etat.type = etat.type ?? classerProbleme(m.texte);
    cit.trouves.forEach(ajouter);
    etat.absents = [...new Set([...etat.absents, ...cit.absents])];
    if (!etat.plats.length) etat.plats = cit.absents;
    return transfert("mode_equipe", texteExcusesEquipe(c.numero, tu));
  }
  // Réclamations fréquentes de ce client : l'équipe, avec l'historique.
  if (ouverture && (c.reclamationsRecentes ?? 0) >= c.reglages.frequence_max) {
    etat.type = classerProbleme(m.texte);
    return transfert("frequence", texteExcusesEquipe(c.numero, tu));
  }

  // Réponse à la proposition de geste (validation par l'équipe désactivée).
  if (etat.statut === "proposee") {
    if (choix === "RECL_NON" || (!choix && refuseGeste(m.texte))) return transfert("refus", texteTransfertImmediat("refus", c.numero, tu));
    if (choix === "RECL_OUI" || (!choix && accepteGeste(m.texte))) {
      if (!etat.geste) return transfert("incompris", texteExcusesEquipe(c.numero, tu));
      const expire = new Date(maintenant.getTime() + c.reglages.validite_jours * 86_400_000);
      const geste: GesteAccorde = { ...etat.geste, code: code(), expire_le: expire.toISOString() };
      return {
        etat: { ...etat, statut: "acceptee", etape: null, geste },
        texte: texteGesteAccepte({ geste: texteGeste(geste, tu), code: geste.code, jusquau: jusquauGeste(geste.expire_le) }, tu),
        issue: "acceptee",
      };
    }
    if (etat.relances >= 1) return transfert("incompris", texteTransfertImmediat("refus", c.numero, tu));
    return { etat: { ...etat, relances: etat.relances + 1 }, texte: tu ? "Tu acceptes ce geste ? Réponds « Oui » ou « Non »." : "Acceptez-vous ce geste ? Répondez « Oui » ou « Non ».", interactif: BOUTONS_GESTE, issue: "continuer" };
  }

  // 1. Type de problème.
  const etapeAvant = etat.etape;
  if (choix?.startsWith("RECL_TYPE:")) {
    const t = choix.slice("RECL_TYPE:".length) as TypeProbleme;
    if (TYPES_PROBLEME.includes(t)) etat.type = t;
  } else if (!etat.type) etat.type = classerProbleme(m.texte);
  if (!etat.type) {
    etat.absents = [...new Set([...etat.absents, ...cit.absents])];
    if (etapeAvant === "type" && etat.relances >= 1) return transfert("incompris", texteConfirmationMixte(resume(), tu));
    return { etat: { ...etat, etape: "type", relances: etapeAvant === "type" ? etat.relances + 1 : 0 }, texte: texteQuestionType(c.numero, tu), interactif: interactifTypes(), issue: "continuer" };
  }

  // 2. Vérification des articles d'après la commande (sauf retard).
  if (etat.type !== "retard" && !etat.verifie) {
    const choisis = () => etat.articles.map((a) => a.index);
    const demanderSuite = (): Decision | null => {
      const liste = interactifArticles(c.articles, choisis(), true);
      if (!liste || liste.type !== "liste" || liste.items.length <= 1) return null;
      return { etat: { ...etat, etape: "plats_suite", relances: 0 }, texte: texteAutreArticle(tu), interactif: liste, issue: "continuer" };
    };
    if (choix?.startsWith("RECL_PLAT:")) {
      ajouter(Number(choix.slice("RECL_PLAT:".length)));
      const suite = etat.articles.length ? demanderSuite() : null;
      if (suite) return suite;
      etat.verifie = etat.articles.length > 0;
    } else if (choix === "RECL_PLATS_OK" && etat.articles.length) {
      etat.verifie = true;
    } else if (!choix && (etapeAvant === "plats" || etapeAvant === "plats_suite") && cit.trouves.length) {
      cit.trouves.forEach(ajouter);
      etat.absents = [...new Set([...etat.absents, ...cit.absents])];
      etat.verifie = true;
    } else if (!choix && etapeAvant === "plats_suite" && etat.articles.length && finChoix(m.texte)) {
      etat.verifie = true;
    } else if (!choix && cit.absents.length && !cit.trouves.length) {
      // Article cité absent de la commande : signalé poliment, aucun geste ;
      // s'il insiste, l'équipe.
      etat.absents = [...new Set([...etat.absents, ...cit.absents])];
      if (etat.absent_signale) return transfert("article_absent", texteConfirmationMixte(resume(), tu));
      return {
        etat: { ...etat, etape: "plats", absent_signale: true, relances: 0 },
        texte: texteArticleAbsent(cit.absents, c.numero, c.articles, tu),
        interactif: interactifArticles(c.articles, choisis(), false),
        issue: "continuer",
      };
    } else if (etapeAvant === "plats" || etapeAvant === "plats_suite") {
      // Réponse qui ne désigne aucun article de la commande.
      if (etat.absent_signale) return transfert("article_absent", texteConfirmationMixte(resume(), tu));
      if (etat.relances >= 1 || choix) return transfert("incompris", texteConfirmationMixte(resume(), tu));
      return {
        etat: { ...etat, relances: etat.relances + 1 },
        texte: tu ? `Choisis dans la liste l'article concerné de ta commande ${c.numero} : ${listeArticles(c.articles)}.` : `Choisissez dans la liste l'article concerné de votre commande ${c.numero} : ${listeArticles(c.articles)}.`,
        interactif: interactifArticles(c.articles, choisis(), etapeAvant === "plats_suite" && etat.articles.length > 0),
        issue: "continuer",
      };
    }
    if (!etat.verifie) {
      if (!c.articles.length) return transfert("incompris", texteConfirmationMixte(resume(), tu));
      etat.absents = [...new Set([...etat.absents, ...cit.absents])];
      return { etat: { ...etat, etape: "plats", relances: 0 }, texte: texteChoixArticles(etat.type, c.numero, c.articles, tu), interactif: interactifArticles(c.articles, choisis(), false), issue: "continuer" };
    }
  }

  // 3. Photo obligatoire pour la qualité et une erreur de commande.
  if ((etat.type === "qualite" || etat.type === "erreur") && !etat.photos.length) {
    const refusePhoto = choix === "RECL_PHOTO_NON" || (!choix && etapeAvant === "photo" && (sansPhoto(m.texte) || etat.relances >= 1));
    if (refusePhoto) {
      if (etat.mode === "mixte") return transfert("mode_mixte", texteConfirmationMixte(`${resume()}, sans photo`, tu));
      return transfert("sans_photo", texteConfirmationMixte(`${resume()}, sans photo`, tu));
    }
    return {
      etat: { ...etat, etape: "photo", relances: etapeAvant === "photo" ? etat.relances + 1 : 0 },
      texte: texteQuestionPhoto(tu),
      interactif: { type: "boutons", boutons: [{ id: "RECL_PHOTO_NON", titre: "Pas de photo" }] },
      issue: "continuer",
    };
  }

  // 4. Détails complets.
  if (etat.mode === "mixte") return transfert("mode_mixte", texteConfirmationMixte(resume(), tu));
  const propose = gestePropose(etat, c);
  if ("motif" in propose) {
    if (propose.motif === "limite") {
      return {
        etat: { ...etat, statut: "transferee", etape: null, geste: propose.geste ?? null },
        texte: texteConfirmationMixte(resume(), tu),
        issue: "transfert",
        motif: "limite",
        motifDetail: detailLimite(c.gestesRecents, c.reglages.periode_jours, c.dernierGeste),
      };
    }
    return transfert(propose.motif, texteConfirmationMixte(resume(), tu));
  }
  if (c.reglages.valider_gestes) {
    return { etat: { ...etat, statut: "a_valider", etape: "geste", geste: propose.geste, relances: 0 }, texte: texteTransmisValidation(resume(), tu), issue: "a_valider" };
  }
  return {
    etat: { ...etat, statut: "proposee", etape: "geste", geste: propose.geste, relances: 0 },
    texte: texteProposition(texteGeste(propose.geste, tu), tu),
    interactif: BOUTONS_GESTE,
    issue: "proposee",
  };
}

// Geste validé par l'équipe : code personnel et date de fin.
export function accorderGeste(geste: GesteAccorde, validiteJours: number, maintenant: Date, code: () => string = genererCodeGeste): GesteAccorde {
  return { ...geste, code: code(), expire_le: new Date(maintenant.getTime() + validiteJours * 86_400_000).toISOString() };
}
