// ============================================================================
// Métiers qui prennent des commandes (migration 082) — sans dépendance
// serveur. Chaque établissement (restaurant ou boutique) a un métier, fixé à
// la création ; ses commandes portent le même. Un numéro WhatsApp sert des
// restaurants ou des boutiques, jamais les deux (déclencheur en base).
// ============================================================================

export const METIERS_COMMANDE = ["restaurant", "commerce"] as const;
export type MetierCommande = (typeof METIERS_COMMANDE)[number];

export const LIBELLE_METIER_COMMANDE: Record<MetierCommande, string> = { restaurant: "Restaurant", commerce: "Commerce" };

export function estMetierCommande(v: unknown): v is MetierCommande {
  return typeof v === "string" && (METIERS_COMMANDE as readonly string[]).includes(v);
}

export const MESSAGE_NUMERO_AUTRE_METIER = "Ce numéro WhatsApp sert déjà une autre activité : choisissez un autre numéro.";
