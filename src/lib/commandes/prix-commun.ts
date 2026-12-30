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

// Saisie libre (« 2 500 », « 12,5 », « 12.50 € ») → nombre, arrondi à la
// devise (XOF sans centimes). null si illisible.
export function lirePrix(v: unknown, devise: Devise): number | null {
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string") {
    const nettoye = v.replace(/[\s\u00a0\u202f]/g, "").replace(/(fcfa|cfa|xof|f|eur|€)$/i, "").replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(nettoye)) return null;
    n = Number(nettoye);
  } else return null;
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return null;
  return devise === "XOF" ? Math.round(n) : Math.round(n * 100) / 100;
}
