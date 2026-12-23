// ============================================================================
// Allergie ou contrainte alimentaire signalée par le client alors qu'une de
// ses commandes est en cours (test réel du 23/12, 19:36, commande #004 :
// « je suis allergique aux arachides » juste après la confirmation, rien
// sur la commande, cuisine non prévenue). Sans dépendance serveur.
//  * détection dans le message (allergie, intolérance, « sans gluten »,
//    « je ne mange pas de porc », végétarien…) ;
//  * correspondance avec les 14 allergènes du menu (données des plats
//    seulement : jamais de garantie d'absence de traces) ;
//  * textes au client et à l'équipe.
// ============================================================================

import { allergiesDepuisMessage, normaliserMemoire } from "@/lib/contacts/memoire-commun";
import { ALLERGENES, type Allergene } from "./menu-commun";
import type { StatutCommande } from "./commandes-commun";

export type ContrainteAlimentaire = { texte: string; type: "allergie" | "contrainte" };

// Commandes « en cours » pour l'alerte : de l'attente du paiement à la
// livraison (une commande terminée, refusée ou annulée n'est plus concernée).
export const STATUTS_ALERTE_ALLERGIE: StatutCommande[] = ["attente_paiement", "nouvelle", "acceptee", "en_preparation", "prete", "en_livraison"];
export const FENETRE_ALERTE_ALLERGIE_MS = 12 * 3600_000;

const ALIMENTS = "gluten|bl[ée]|lactose|lait|produits laitiers|arachides?|cacahu[eè]tes?|noix|noisettes?|amandes?|fruits [àa] coques?|porc|viande|poissons?|fruits de mer|crustac[ée]s|crevettes?|mollusques?|[oœ]ufs?|s[ée]same|soja|moutarde|c[ée]leri|sulfites?|lupin|alcool|piment";

export function contraintesDepuisMessage(texte: string | null | undefined): ContrainteAlimentaire[] {
  if (!texte) return [];
  const res: ContrainteAlimentaire[] = allergiesDepuisMessage(texte).map((t) => ({ texte: t, type: "allergie" as const }));
  const ajouter = (t: string) => {
    const v = t.replace(/\s+/g, " ").trim().toLowerCase();
    if (v.length >= 2 && !res.some((r) => normaliserMemoire(r.texte) === normaliserMemoire(v))) res.push({ texte: v, type: "contrainte" });
  };
  for (const m of texte.matchAll(new RegExp(`\\bsans\\s+(${ALIMENTS})\\b`, "gi"))) ajouter(`sans ${m[1]}`);
  for (const m of texte.matchAll(new RegExp(`\\b(?:je ne (?:mange|peux pas manger|supporte|bois) pas|pas de|no)\\s+(?:de |d['’]|du |la |le |les )?(${ALIMENTS})\\b`, "gi"))) ajouter(`sans ${m[1]}`);
  for (const m of texte.matchAll(/\bje suis\s+(v[ée]g[ée]tarien(?:ne)?|v[ée]gan[e]?|v[ée]g[ée]talien(?:ne)?|c(?:œ|oe|e)liaque)\b/gi)) ajouter(m[1]);
  return res;
}

// Contraintes à signaler aux commandes déjà passées : toujours les
// allergies ; une simple contrainte (« sans gluten ») seulement si le
// message ne passe pas une nouvelle commande.
export function contraintesPourCommandesEnCours(cs: ContrainteAlimentaire[], texte: string | null | undefined): ContrainteAlimentaire[] {
  const nouvelleCommande = /\b(je (?:veux|voudrais|prends|vais prendre)|ajoute[rz]?|rajoute[rz]?|commander|une?|deux|trois|\d+\s*x?)\b/i.test(texte ?? "");
  return cs.filter((c) => c.type === "allergie" || !nouvelleCommande);
}

// Mots du client → allergènes du menu (règlement UE 1169/2011).
const SYNONYMES: [RegExp, Allergene][] = [
  [/gluten|bl[ée]|c(?:œ|oe|e)liaque|froment|seigle|orge|avoine/, "gluten"],
  [/crustac|crevette|crabe|homard|langouste/, "crustaces"],
  [/[oœ]uf/, "oeufs"],
  [/poisson|thon|saumon|anchois/, "poissons"],
  [/arachide|cacahu/, "arachides"],
  [/soja/, "soja"],
  [/lait|lactose|laitier|fromage|beurre|cr[eè]me/, "lait"],
  [/fruits? [àa] coque|noix|noisette|amande|cajou|pistache|p[ée]can|macadamia/, "fruits_a_coque"],
  [/c[ée]leri/, "celeri"],
  [/moutarde/, "moutarde"],
  [/s[ée]same/, "sesame"],
  [/sulfite/, "sulfites"],
  [/lupin/, "lupin"],
  [/mollusque|moule|hu[iî]tre|calamar|poulpe|seiche|escargot/, "mollusques"],
];

export function allergenesDepuisTexte(texte: string): Allergene[] {
  const t = texte.toLowerCase();
  return [...new Set(SYNONYMES.filter(([r]) => r.test(t)).map(([, a]) => a))];
}

export type ArticleAlerte = { nom: string; ref_id: string; type?: string; choix?: { produit_id: string; nom?: string }[] };

// Plats de la commande qui contiennent un allergène signalé, d'après leurs
// fiches (formules : plats choisis à chaque étape).
export function platsConcernes(articles: ArticleAlerte[], allergenesParProduit: Record<string, string[]>, allergenes: Allergene[]): string[] {
  if (!allergenes.length) return [];
  const noms = new Set<string>();
  const contient = (id: string) => (allergenesParProduit[id] ?? []).some((a) => (allergenes as string[]).includes(a));
  for (const a of articles) {
    if (a.type !== "formule" && contient(a.ref_id)) noms.add(a.nom);
    for (const c of a.choix ?? []) if (contient(c.produit_id)) noms.add(c.nom ?? a.nom);
  }
  return [...noms];
}

export const libellesAllergenes = (codes: Allergene[]) => codes.map((c) => ALLERGENES.find((a) => a.code === c)?.libelle.toLowerCase() ?? c);

// « arachides », « sans gluten » : texte court des contraintes.
export const texteContraintes = (cs: ContrainteAlimentaire[]) => cs.map((c) => c.texte).join(", ");

export type AlerteAllergie = { texte: string; le: string; plats: string[]; caisse: "incluse" | "deja_transmise" | null };

// Message au client (au ton de l'établissement). Jamais de garantie
// d'absence de traces ; plat concerné nommé d'après sa fiche.
export function texteAllergieClient(
  numeros: string[],
  contraintes: ContrainteAlimentaire[],
  plats: string[],
  tutoiement: boolean,
  langue: "fr" | "en" = "fr"
): string {
  const liste = numeros.join(", ");
  const allergie = contraintes.some((c) => c.type === "allergie");
  if (langue === "en") {
    const quoi = texteContraintes(contraintes);
    return [
      `I've warned the kitchen about your order ${liste}: ${quoi}.`,
      plats.length ? `Careful: according to our recipes, ${plats.join(", ")} ${plats.length > 1 ? "contain" : "contains"} it. The team will get back to you to adjust your order.` : "",
      allergie ? "We can't guarantee the total absence of traces." : "",
    ].filter(Boolean).join(" ");
  }
  const tu = tutoiement;
  const commande = numeros.length > 1 ? (tu ? "tes commandes" : "vos commandes") : tu ? "ta commande" : "votre commande";
  return [
    `J'ai prévenu la cuisine pour ${commande} ${liste} (${contraintes.map((c) => (c.type === "allergie" ? `allergie : ${c.texte}` : c.texte)).join(", ")}).`,
    plats.length
      ? `Attention : d'après nos fiches, ${plats.join(", ")} ${plats.length > 1 ? "en contiennent" : "en contient"}. L'équipe va ${tu ? "te" : "vous"} recontacter pour adapter ${tu ? "ta" : "votre"} commande.`
      : "",
    allergie ? "Nous ne pouvons pas garantir l'absence totale de traces." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

// Valeur de l'alerte pour l'équipe (WhatsApp et notification).
export function texteAllergieEquipe(contraintes: ContrainteAlimentaire[], plats: string[]): string {
  const quoi = texteContraintes(contraintes);
  return plats.length ? `${quoi} (${plats.join(", ")} en contient d'après sa fiche)` : quoi;
}
