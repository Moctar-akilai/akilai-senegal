// ============================================================================
// Socle commun aux métiers qui prennent des commandes (Restaurant, Commerce) :
// devise, prix affichés, textes coupés. Sans dépendance serveur.
// ============================================================================

export type Devise = "XOF" | "EUR";

// « 2 500 F CFA », « 12,50 € ».
export function formaterPrix(montant: number, devise: Devise) {
  if (devise === "XOF") return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.round(montant))} F CFA`;
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(montant);
}

export function couper(t: string, max: number) {
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}
