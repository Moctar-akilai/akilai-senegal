// ============================================================================
// Changements demandés en écriture libre pendant une commande de boutique
// (« Non en livraison au 56 rue … », « plutôt en retrait », « change la taille
// en M », « 2 finalement », « retire le sac ») — sans dépendance serveur.
// Ces fonctions lisent la demande ; le serveur vérifie et applique.
// ============================================================================
import type { ArticlePanier } from "@/lib/restaurant/commandes-commun";
import { normaliser } from "@/lib/restaurant/commandes-commun";
import type { Produit } from "./catalogue-commun";
import { valeursCitees } from "./commande-commun";

const VOIE = "rue|avenue|av|boulevard|bd|blvd|chemin|all[ée]e|impasse|place|route|quai|cours|square|r[ée]sidence|lotissement|villa|cit[ée]|passage|sentier|voie|street|road|quartier|immeuble|b[âa]timent";
const DEBUT_ADRESSE = new RegExp(`(?<![\\p{L}\\d])(?:\\d{1,4}\\s*(?:bis|ter|quater)?\\s*,?\\s*)?(?:${VOIE})(?![\\p{L}])\\.?\\s+\\S.*$`, "iu");
const APRES_LIVRAISON = /(?<![\p{L}\d])livr\p{L}*(?:[\s-]+(?:moi|la|le|les|plut[oô]t|finalement|stp|svp))*\s*(?:à|a|au|aux|sur|dans|chez|:|,)\s+(\S.*)$/iu;
const POLITESSE = /[\s,.!?]*(?<![\p{L}\d])(?:stp|svp|s['’ ]?il (?:te|vous) pla[iî]t|merci(?: beaucoup| bien)?|please|plut[oô]t|finalement)[\s.!?]*$/iu;

// Adresse écrite dans une phrase : « Non en livraison au 56 rue alsace
// lorraine stp » → « 56 rue alsace lorraine ». null : aucune adresse.
export function adresseEcrite(t: string): string | null {
  let x = t.replace(/\s+/g, " ").trim();
  while (POLITESSE.test(x)) x = x.replace(POLITESSE, "");
  x = x.replace(/[\s.!?,]+$/, "");
  const rue = DEBUT_ADRESSE.exec(x)?.[0] ?? null;
  const apres = APRES_LIVRAISON.exec(x)?.[1] ?? null;
  if (apres && !(rue && /^(chez|ma|mon|mes|notre|la maison|domicile|l|le bureau|moi)\b/.test(normaliser(apres)))) {
    const n = normaliser(apres);
    // « à domicile », « à cette adresse », « à partir de… », « à 14 h » : pas une adresse.
    if (!/^(moi|la maison|domicile|mon|ma|mes|cette|la meme|l adresse|une autre|partir|demain|ce soir|combien|quel\w*|la place|\d{1,2} ?h|\d{1,3}$)/.test(n) && n.length >= 3) return apres;
  }
  // Un mot de voie sans numéro n'est une adresse que si le client parle de livraison.
  return rue && (/\d/.test(rue) || /\blivr/.test(normaliser(x))) ? rue : null;
}

export const adresseHabituelleCitee = (t: string) => /\b(meme adresse|cette adresse|chez moi|a la maison|a domicile|comme d hab\w*|comme la derniere fois|adresse habituelle)\b/.test(normaliser(t));

const LIVRAISON = /\b(livraison|livrer|livrez|me livre\w*|domicile|delivery)\b|(?<!\b(?:le|un|ce|mon|du) )\blivre (moi|la|le|les|a|au|chez)\b|\b(amen|apport|envoi|envoy|expedi)\w* .*\b(chez moi|maison|adresse)\b/;
const RETRAIT =
  /\b(en retrait|au retrait|le retrait|a emporter|retrait (en|a la|sur) \w+|retirer (en|a la|au) \w+|en boutique|en magasin|a la boutique|au magasin)\b|^((non|plutot|finalement|en fait|ok|oui) )*retrait\b|\bje (passe|passerai|viens|viendrai|vais passer|vais venir|prefere passer|prefere venir) ((la|le|les|l|ma commande|mes articles) ?)?(chercher|recuperer|prendre)\b|\b(venir|passer) ((la|le|les) )?(chercher|recuperer|prendre)\b|\bje (la|le|les) recuper\w*|\bje (me deplace|passerai|viendrai)\b/;

// Mode voulu par le client ; null s'il n'en parle pas ou pose une question.
export function modeEcrit(t: string): "livraison" | "a_emporter" | null {
  // « plutôt que la livraison », « au lieu du retrait » : ce qu'il ne veut plus.
  const n = normaliser(t).replace(/\b(plutot que|plutot qu|au lieu|a la place d)\b.*$/, "").trim();
  if (n.split(" ").length > 20 || /\b(combien|quand|quel\w*|delai\w*|prix|cout\w*|comment|pourquoi|est ce que)\b/.test(n)) return null;
  if (/\b(pas|sans|plus|annule\w*|enleve\w*)( (de|la|en|d|une|besoin|besoin de|me))* (livr\w+)/.test(n)) return "a_emporter";
  if (/\bpas( (de|le|en|a|au))* (retrait|emporter|boutique|magasin)\b/.test(n) || /\bje( ne)? (peux|veux|pourrai) pas (venir|passer|me deplacer)\b/.test(n)) return "livraison";
  if (t.includes("?") && !/\b(change\w*|mets|mettre|passe[rz]?)\b/.test(n)) return null;
  const l = LIVRAISON.test(n);
  const r = RETRAIT.test(n);
  return l === r ? null : l ? "livraison" : "a_emporter";
}

export const parlePaiement = (t: string) => !t.includes("?") && /\b(pay\w*|paie\w*|regl\w*|especes|cash|liquide|carte|cb)\b/.test(normaliser(t));
export const demandeAutreAdresse = (t: string) => /\b(chang\w*|modifi\w*|corrig\w*|mauvaise|autre|pas la bonne)\b.*\badresse\b|\badresse\b.*\b(fausse|pas bonne|pas la bonne)\b/.test(normaliser(t));

// Le client change ce qui est déjà là (et n'ajoute pas un article).
export const veutChanger = (t: string) => /\b(chang\w*|modifi\w*|remplac\w*|corrig\w*|plutot|finalement|en fait|au lieu|prefer\w*|tromp\w*|erreur)\b/.test(normaliser(t));
export const veutAjouter = (t: string) => /\b(aussi|ajout\w*|rajout\w*|en plus|encore)\b|\bune? autre (?!taille|couleur|pointure)/.test(normaliser(t));
export const veutRetirer = (t: string) => {
  const n = normaliser(t);
  return /\b(retir\w*|enlev\w*|supprim\w*|sans)\b/.test(n) && !/\bpas\b/.test(n);
};

const PETITS_NOMBRES: Record<string, number> = { "un seul": 1, "une seule": 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };
export function quantiteEcrite(t: string): number | null {
  const n = normaliser(t);
  if (/\b\d+ ?(h|heures?|euros?|e|f|cfa|fcfa|jours?|min\w*|ans?)\b/.test(n) || t.includes("%")) return null;
  const trouves = [...(n.match(/\b\d+\b/g) ?? []).map(Number), ...Object.entries(PETITS_NOMBRES).filter(([m]) => new RegExp(`\\b${m}\\b`).test(n)).map(([, v]) => v)];
  return trouves.length === 1 && trouves[0] >= 1 && trouves[0] <= 20 ? trouves[0] : null;
}

// Articles du panier nommés dans le message (« le manteau ») : les mieux reconnus.
export function articlesNommes<T extends Pick<ArticlePanier, "nom">>(articles: T[], t: string): T[] {
  const singulier = (m: string) => (m.length > 3 ? m.replace(/[sx]$/, "") : m);
  const mots = new Set(normaliser(t).split(" ").map(singulier));
  const notes = articles.map((a) => normaliser(a.nom).split(" ").filter((m) => m.length >= 3 && mots.has(singulier(m))).length);
  const max = Math.max(0, ...notes);
  return max ? articles.filter((_, i) => notes[i] === max) : [];
}

// Rang des valeurs de l'article dans les caractéristiques du produit.
export const choixDeArticle = (p: Produit, a: Pick<ArticlePanier, "options">) => p.axes.map((x, i) => x.valeurs.findIndex((v) => normaliser(v) === normaliser(a.options[i]?.nom ?? "")));

// Nouvelles valeurs demandées pour un article ; les valeurs actuelles citées
// (« M au lieu de S ») ne comptent pas. null : rien de nouveau.
export function nouveauChoix(p: Produit, actuel: number[], t: string): number[] | null {
  const masque = { ...p, axes: p.axes.map((a, k) => ({ ...a, valeurs: a.valeurs.map((v, i) => (i === actuel[k] ? "" : v)) })) };
  const citees = valeursCitees(masque, t);
  return citees.some((c) => c !== null) ? citees.map((c, k) => c ?? actuel[k]) : null;
}

export const axeNomme = (p: Produit, t: string) => p.axes.findIndex((a) => ` ${normaliser(t)} `.includes(` ${normaliser(a.nom)} `));
// « change la taille en XXL » → « XXL » (valeur que l'article n'a pas).
export const valeurDemandee = (t: string) => /(?<![\p{L}])(?:en|pour du|pour de la|pour un)\s+([\p{L}\d][\p{L}\d/-]{0,14})(?:\s+(?:stp|svp|merci|plut[oô]t))*[\s.!?]*$/iu.exec(t)?.[1] ?? null;
