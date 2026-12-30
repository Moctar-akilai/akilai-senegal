// Crédits : types et petites fonctions sans dépendance serveur (utilisables
// dans les composants client).

export type ModeCredits = "mesure" | "actif";
export type ModuleCredits = "whatsapp_modele" | "campagne" | "rappel_rendez_vous" | "manuel" | "autre" | "ia" | "restaurant" | "commerce";

export const LIBELLE_MODULE: Record<ModuleCredits, string> = {
  whatsapp_modele: "Modèle WhatsApp (boîte de réception)",
  campagne: "Campagne WhatsApp",
  rappel_rendez_vous: "Rappel de rendez-vous",
  manuel: "Ajustement manuel",
  autre: "Autre",
  ia: "Assistance IA (audience décrite)",
  restaurant: "Suivi des commandes (restaurant)",
  commerce: "Suivi des commandes (boutique)",
};

export const LIBELLE_MOUVEMENT: Record<"credit" | "debit" | "remboursement", string> = {
  credit: "Crédit",
  debit: "Débit",
  remboursement: "Remboursement",
};

// Indicatifs reconnus pour les tarifs ; les autres pays prennent le tarif
// « autres pays » (*).
const INDICATIFS: [string, string][] = [
  ["+221", "SN"],
  ["+33", "FR"],
];

export function paysDuNumero(telephone: string | null | undefined): string {
  if (!telephone) return "*";
  const t = telephone.replace(/^whatsapp:/, "").trim();
  for (const [indicatif, pays] of INDICATIFS) if (t.startsWith(indicatif)) return pays;
  return "*";
}

export function libelleCredits(n: number) {
  const v = Math.round(n * 1000) / 1000;
  return `${v.toLocaleString("fr-FR", { maximumFractionDigits: 3 })} crédit${Math.abs(v) >= 2 ? "s" : ""}`;
}

export function libelleMontant(montant: number | null | undefined, devise = "USD") {
  if (montant === null || montant === undefined) return "—";
  return `${montant.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${devise === "USD" ? "$" : devise}`;
}
