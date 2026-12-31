// ============================================================================
// Mots propres à chaque métier dans le parcours de commande WhatsApp (sans
// dépendance serveur). Les étapes et les messages sont écrits une seule fois,
// pour tous les métiers ; un nouveau métier ajoute seulement sa ligne ici.
// ============================================================================

import type { MetierCommande } from "./metiers-commun";

export type MotsMetier = {
  // Bouton et ligne du récapitulatif pour le retrait.
  retrait: string;
  // « Je ne livre pas encore… tu peux venir la chercher à … ».
  lieu: string;
  // Bouton qui ouvre les articles.
  voir: string;
  // « Ajouter un plat », « ajouter ou retirer un plat ».
  article: string;
  // Ce que « Modifier » permet, après « Tu peux ajouter ou retirer un … ».
  changer: string;
  // « Si tout est correct, je … ».
  lance: string;
  // « ta commande #012 est … » une fois confirmée ou payée.
  transmise: string;
  // Commande pas encore payée.
  rienParti: string;
  // Commande reçue, pas encore acceptée.
  confirme: string;
  bonChoix: string;
  finLivraison: string;
  finMerci: string;
  // Refus : quand réessayer, et « je n'ai plus de … » (null : moment du jour).
  reessayer: string;
  momentRupture: string | null;
};

export const MOTS_METIER: Record<MetierCommande, MotsMetier> = {
  restaurant: {
    retrait: "À emporter",
    lieu: "mon restaurant",
    voir: "Voir le menu",
    article: "un plat",
    changer: "changer le mode, l'adresse ou l'heure",
    lance: "la lance en cuisine",
    transmise: "transmise en cuisine 👨‍🍳",
    rienParti: "rien n'est parti en cuisine",
    confirme: "je la confirme dans un instant",
    bonChoix: "Très bon choix ! 😋",
    finLivraison: "Bon appétit ! 😋",
    finMerci: "Avec plaisir, bon appétit ! 😋",
    reessayer: "d'ici une trentaine de minutes",
    momentRupture: null,
  },
  commerce: {
    retrait: "Retrait en boutique",
    lieu: "ma boutique",
    voir: "Voir les articles",
    article: "un article",
    changer: "changer la taille, la couleur, la quantité, l'adresse ou le paiement",
    lance: "la prépare",
    transmise: "bien enregistrée 🛍️ Je te confirme tout ça ici.",
    rienParti: "je ne l'ai pas encore préparée",
    confirme: "je te confirme tout ça ici",
    bonChoix: "Très bon choix ! 😊",
    finLivraison: "À bientôt ! 😊",
    finMerci: "Avec plaisir, à bientôt ! 😊",
    reessayer: "un peu plus tard",
    momentRupture: "en ce moment",
  },
};

export const motsMetier = (metier: string | null | undefined): MotsMetier => (metier === "commerce" ? MOTS_METIER.commerce : MOTS_METIER.restaurant);
