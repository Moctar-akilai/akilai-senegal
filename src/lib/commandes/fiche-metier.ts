import type { MetierCommande } from "./metiers-commun";
import { dureeCourte } from "@/lib/commerce/commande-commun";
import type { TypeMotifRefus } from "@/lib/restaurant/commandes-commun";

// ============================================================================
// Fiche métier (sans dépendance serveur) : ce qui change d'un module à
// l'autre dans les écrans communs des commandes (src/components/commandes).
// Le Restaurant est la référence : ses écrans et ses textes ne changent pas.
// Un nouveau module qui prend des commandes ajoute sa fiche ici.
// ============================================================================

export type FicheMetier = {
  code: MetierCommande;
  // Pages du module et préfixe de ses actions (« restaurant.commande.… »).
  chemin: string;
  lieu: string;
  modes: { sur_place: string; a_emporter: string; livraison: string };
  videActif: string;
  videInactif: string;
  pause: string;
  // Annonce au client à l'acceptation : temps de préparation (une heure est
  // calculée) ou délai écrit librement.
  acceptation: "preparation" | "delai";
  refus: { motifs: Partial<Record<TypeMotifRefus, string>>; produit: string; description: string };
  // Répétition du son tant qu'une commande attend (ms), normale puis proche
  // du refus automatique.
  son: { normal: number; urgent: number };
  duree: (minutes: number) => string;
};

export const FICHES_METIER: Record<MetierCommande, FicheMetier> = {
  restaurant: {
    code: "restaurant",
    chemin: "/dashboard/restaurant",
    lieu: "Établissement",
    modes: { sur_place: "Sur place", a_emporter: "À emporter", livraison: "Livraison" },
    videActif: "Les commandes prises par votre assistant sur WhatsApp, Messenger et Instagram arrivent ici en direct. Activez le son pour être prévenu.",
    videInactif: "La prise de commande par l'assistant n'est pas encore activée pour cet établissement.",
    pause: "Pendant la pause, l'assistant ne prend plus de commande immédiate : il propose au client le prochain créneau disponible. Les commandes déjà reçues restent à traiter.",
    acceptation: "preparation",
    refus: { motifs: {}, produit: "Produit en rupture", description: "Le client reçoit un message adapté au motif (modifiable dans Réglages → Expérience). Le texte d'un autre motif reste interne." },
    son: { normal: 5_000, urgent: 2_000 },
    duree: (m) => `${m} min`,
  },
  commerce: {
    code: "commerce",
    chemin: "/dashboard/commerce",
    lieu: "Boutique",
    modes: { sur_place: "En boutique", a_emporter: "Retrait", livraison: "Livraison" },
    videActif: "Les commandes prises par votre assistant sur WhatsApp arrivent ici en direct. Activez le son pour être prévenu.",
    videInactif: "La prise de commande par l'assistant n'est pas encore activée pour cette boutique.",
    pause: "Pendant la pause, l'assistant montre toujours vos articles et répond aux questions, mais ne prend plus de commande : il dit au client quand revenir. Les commandes déjà reçues restent à traiter.",
    acceptation: "delai",
    refus: { motifs: { rupture: "Article indisponible", fermeture: "Boutique fermée" }, produit: "Article indisponible", description: "Le client reçoit un message adapté au motif et les articles redeviennent disponibles à la vente. Le texte d'un autre motif reste interne." },
    // Délai d'acceptation en heures : rappel sonore plus espacé.
    son: { normal: 60_000, urgent: 15_000 },
    duree: dureeCourte,
  },
};
