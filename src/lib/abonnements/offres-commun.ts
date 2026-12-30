// ============================================================================
// Formules d'abonnement (facturation, étape 2, migration 078) — sans
// dépendance serveur. Prix HT réglés dans le backoffice (offres_abonnement) ;
// aucun prix dans le code.
// ============================================================================

import { estMetierCommande, type MetierCommande } from "@/lib/commandes/metiers-commun";

export type DeviseFacturation = "XOF" | "EUR";
export const DEVISES_FACTURATION: DeviseFacturation[] = ["XOF", "EUR"];
export type FamilleOffre = "assistant" | MetierCommande;

export type Offre = {
  code: string;
  nom: string;
  famille: FamilleOffre;
  description: string | null;
  prix_mensuel_xof: number | null;
  prix_mensuel_eur: number | null;
  prix_commande_xof: number;
  prix_commande_eur: number;
  actif: boolean;
  ordre: number;
};

// Parité fixe du franc CFA (UEMOA) avec l'euro.
export const XOF_PAR_EUR = 655.957;

export const LIBELLE_FAMILLE: Record<FamilleOffre, string> = { assistant: "Assistant WhatsApp", restaurant: "Module Restaurant", commerce: "Module Commerce" };

// Métier dont les commandes sont facturées par la formule (null : formule sans
// part par commande). Une commande n'est jamais facturée au prix d'un autre métier.
export const metierFacture = (o: Pick<Offre, "famille"> | null | undefined): MetierCommande | null => (o && estMetierCommande(o.famille) ? o.famille : null);

export function prixMensuel(o: Offre, devise: DeviseFacturation): number | null {
  return devise === "EUR" ? o.prix_mensuel_eur : o.prix_mensuel_xof;
}

export function prixCommande(o: Offre, devise: DeviseFacturation): number {
  return devise === "EUR" ? o.prix_commande_eur : o.prix_commande_xof;
}

export const offreProposee = (o: Offre, devise: DeviseFacturation) => prixMensuel(o, devise) !== null;

// Part fixe mensuelle d'un compte ramenée en F CFA (MRR du backoffice, en
// F CFA comme avant). Formule non proposée dans la devise du compte : prix de
// l'autre devise converti (affiché comme tel plutôt que compté à 0).
export function mensuelEnXof(o: Offre | undefined, devise: DeviseFacturation): number {
  if (!o) return 0;
  const p = prixMensuel(o, devise);
  if (p !== null) return devise === "EUR" ? p * XOF_PAR_EUR : p;
  if (o.prix_mensuel_xof !== null) return o.prix_mensuel_xof;
  return (o.prix_mensuel_eur ?? 0) * XOF_PAR_EUR;
}

export function mrrXof(comptes: { plan: string; devise_facturation?: string | null }[], offres: Offre[]): number {
  const parCode = new Map(offres.map((o) => [o.code, o]));
  return Math.round(comptes.reduce((t, c) => t + mensuelEnXof(parCode.get(c.plan), c.devise_facturation === "EUR" ? "EUR" : "XOF"), 0));
}

// Un compte a une formule principale (parametres_compte.plan) et, au plus, une
// formule par autre métier facturé à la commande (migration 084).
export type FormuleEnPlus = { gestionnaire_id: string; offre_code: string; famille: string; ajoutee_le: string };

// Raison de refus d'une formule en plus, ou null.
export function refusFormuleEnPlus(offre: Offre | undefined, principale: Offre | undefined, devise: DeviseFacturation, dejaPresente: string | null): string | null {
  if (!offre) return "Formule introuvable.";
  if (!metierFacture(offre)) return "Seule une formule Restaurant ou Commerce peut s'ajouter à la formule principale.";
  if (principale && principale.famille === offre.famille) return "Ce métier est déjà couvert par la formule principale.";
  if (!offre.actif && dejaPresente !== offre.code) return "Formule désactivée : activez-la dans Formules et prix.";
  if (prixMensuel(offre, devise) === null) return `Cette formule n'a pas de prix en ${devise === "EUR" ? "euros" : "F CFA"}.`;
  return null;
}

export function formaterPrix(v: number | null, devise: DeviseFacturation): string {
  if (v === null) return "—";
  return devise === "EUR"
    ? `${v.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € HT`
    : `${Math.round(v).toLocaleString("fr-FR")} F CFA HT`;
}

// Validation d'une formule envoyée par le backoffice.
export function validerOffre(v: Record<string, unknown>): { ok: Offre } | { erreur: string } {
  const texte = (k: string) => (typeof v[k] === "string" ? (v[k] as string).trim() : "");
  const prix = (k: string, max: number, decimales: number): number | null | "invalide" => {
    const brut = v[k];
    if (brut === null || brut === undefined || (typeof brut === "string" && !brut.trim())) return null;
    const n = typeof brut === "number" ? brut : Number(String(brut).replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n > max) return "invalide";
    const f = 10 ** decimales;
    return Math.round(n * f) / f;
  };
  const code = texte("code");
  if (!/^[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9 _-]{1,39}$/.test(code)) return { erreur: "Code invalide (2 à 40 lettres, chiffres, espaces, tirets)." };
  const nom = texte("nom");
  if (nom.length < 2 || nom.length > 60) return { erreur: "Nom invalide (2 à 60 caractères)." };
  const famille = estMetierCommande(v.famille) || v.famille === "assistant" ? v.famille : null;
  if (!famille) return { erreur: "Famille invalide." };
  const description = texte("description");
  if (description.length > 300) return { erreur: "Description trop longue (300 caractères)." };
  const mXof = prix("prix_mensuel_xof", 100_000_000, 0);
  const mEur = prix("prix_mensuel_eur", 1_000_000, 2);
  const cXof = prix("prix_commande_xof", 1_000_000, 0);
  const cEur = prix("prix_commande_eur", 10_000, 2);
  if ([mXof, mEur, cXof, cEur].includes("invalide")) return { erreur: "Prix invalide." };
  if (mXof === null && mEur === null) return { erreur: "Indiquez au moins un prix mensuel (F CFA ou euros)." };
  const ordre = Number(v.ordre ?? 0);
  return {
    ok: {
      code,
      nom,
      famille,
      description: description || null,
      prix_mensuel_xof: mXof as number | null,
      prix_mensuel_eur: mEur as number | null,
      prix_commande_xof: (cXof as number | null) ?? 0,
      prix_commande_eur: (cEur as number | null) ?? 0,
      actif: v.actif !== false,
      ordre: Number.isInteger(ordre) && Math.abs(ordre) < 10_000 ? ordre : 0,
    },
  };
}
