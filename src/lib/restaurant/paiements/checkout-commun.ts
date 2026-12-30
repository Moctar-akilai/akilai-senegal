// ============================================================================
// Page de paiement AkilAI (migration 075) — sans dépendance serveur.
// Lien envoyé au client : https://checkout.akilai.fr/<code> (euro) ou
// https://checkout.akilai.sn/<code> (franc CFA), réécrit vers /c/<code> par
// next.config.ts. Tant que ces domaines ne sont pas déclarés dans les
// variables CHECKOUT_URL_EUR / CHECKOUT_URL_XOF, le lien reste sur
// l'application (APP_URL/c/<code>).
// ============================================================================

import { formaterPrix } from "../menu-commun";
import { compteDeCleStripe, erreurClePubliable } from "./paiements-commun";
import { adresseComplete, numeroCourt, type ArticlePanier, type AdresseLivraison } from "../commandes-commun";

export const LONGUEUR_CODE = 12;
export const CODE_PAIEMENT = /^[A-Za-z0-9]{12}$/;
export const HOTES_CHECKOUT = ["checkout.akilai.fr", "checkout.akilai.sn"] as const;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

// Code court non devinable : 12 caractères tirés par rejet (pas de biais),
// 62^12 ≈ 3,2 × 10^21 possibilités.
export function codeDepuisOctets(octets: Uint8Array): string {
  let code = "";
  for (const o of octets) {
    if (o >= 248) continue; // 248 = 4 × 62 : rejet pour une loi uniforme
    code += ALPHABET[o % 62];
    if (code.length === LONGUEUR_CODE) break;
  }
  return code;
}

export function genererCodePaiement(aleatoire: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  let code = "";
  while (code.length < LONGUEUR_CODE) code = (code + codeDepuisOctets(aleatoire(32))).slice(0, LONGUEUR_CODE);
  return code;
}

type Env = Record<string, string | undefined>;
const sansBarre = (u: string) => u.replace(/\/+$/, "");

// Base des liens de paiement selon la devise de l'établissement.
export function baseCheckout(devise: string, urlApp: string, env: Env = process.env): string {
  const brut = (devise === "EUR" ? env.CHECKOUT_URL_EUR : env.CHECKOUT_URL_XOF)?.trim();
  if (brut && /^https:\/\/[a-z0-9.-]+$/i.test(sansBarre(brut))) return sansBarre(brut);
  return `${sansBarre(urlApp)}/c`;
}

export const urlCheckout = (code: string, devise: string, urlApp: string, env: Env = process.env) => `${baseCheckout(devise, urlApp, env)}/${code}`;

// Domaines sur lesquels la page s'affiche (enregistrés chez Stripe pour
// Apple Pay et Google Pay).
export function domainesCheckout(urlApp: string, env: Env = process.env): string[] {
  const hotes = ["EUR", "XOF"].map((d) => new URL(baseCheckout(d, urlApp, env)).hostname);
  return [...new Set(hotes)];
}

export { compteDeCleStripe, erreurClePubliable };

// --- États de la page -----------------------------------------------------------

export type EtatCheckout = "introuvable" | "payee" | "annulee" | "expiree" | "a_payer";

export function etatCheckout(
  p: { statut: string; expire_le: string | null } | null,
  c: { statut: string; paiement_statut: string | null } | null,
  maintenant: Date
): EtatCheckout {
  if (!p || !c) return "introuvable";
  if (p.statut === "payee" || c.paiement_statut === "payee" || c.paiement_statut === "remboursee" || c.paiement_statut === "a_rembourser") {
    return c.statut === "refusee" || c.statut === "annulee" ? "annulee" : "payee";
  }
  if (c.statut === "refusee" || c.statut === "annulee" || p.statut === "annulee") return "annulee";
  if (p.statut === "expiree" || p.statut === "echouee" || (p.expire_le && Date.parse(p.expire_le) <= maintenant.getTime())) return "expiree";
  if (p.statut !== "en_attente") return "expiree";
  return "a_payer";
}

// --- Récapitulatif affiché ------------------------------------------------------

export type LigneRecap = { libelle: string; detail: string | null; montant: string };
export type RecapCheckout = {
  numero: string;
  lignes: LigneRecap[];
  frais: { libelle: string; montant: string }[];
  total: string;
  mode: string;
  adresse: string | null;
};

export function recapCheckout(
  c: {
    numero: number;
    articles: ArticlePanier[];
    devise: "EUR" | "XOF";
    sous_total: number;
    frais_livraison: number;
    frais_service: number | null;
    remise: number | null;
    total: number;
    mode: string;
    table_nom: string | null;
    adresse: AdresseLivraison | null;
    commerce?: boolean;
  },
  tu: boolean
): RecapCheckout {
  const prix = (m: number) => formaterPrix(m, c.devise);
  const lignes = (c.articles ?? []).map((a) => {
    const details = [
      ...(a.options ?? []).map((o) => (o.prix ? `${o.nom} (+${prix(o.prix)})` : o.nom)),
      ...(a.choix ?? []).map((x) => (x.supplement ? `${x.nom} (+${prix(x.supplement)})` : x.nom)),
    ];
    return {
      libelle: `${a.quantite} × ${a.nom}`,
      detail: [details.join(", "), a.remarque ? `Remarque : ${a.remarque}` : ""].filter(Boolean).join(" · ") || null,
      montant: a.prix_unitaire === 0 ? "Offert" : prix(a.prix_unitaire * a.quantite),
    };
  });
  const frais: RecapCheckout["frais"] = [{ libelle: "Sous-total", montant: prix(c.sous_total) }];
  if (c.mode === "livraison") frais.push({ libelle: "Livraison", montant: c.frais_livraison > 0 ? prix(c.frais_livraison) : "Offerte" });
  if ((c.frais_service ?? 0) > 0) frais.push({ libelle: "Frais de service", montant: prix(c.frais_service ?? 0) });
  if ((c.remise ?? 0) > 0) frais.push({ libelle: "Remise", montant: `− ${prix(c.remise ?? 0)}` });
  const mode =
    c.mode === "livraison" ? "Livraison" : c.commerce ? "Retrait en boutique" : c.mode === "sur_place" ? (c.table_nom ? `Sur place · ${c.table_nom}` : "Sur place") : tu ? "À emporter (tu passes la récupérer)" : "À emporter (vous passez la récupérer)";
  return {
    numero: numeroCourt(c.numero),
    lignes,
    frais,
    total: prix(c.total),
    mode,
    adresse: c.mode === "livraison" ? adresseComplete(c.adresse) || c.adresse?.texte || null : null,
  };
}

// Lien « Revenir sur WhatsApp » vers le numéro du restaurant.
export function lienRetourWhatsapp(numero: string | null | undefined): string | null {
  const chiffres = (numero ?? "").replace(/\D/g, "");
  return chiffres.length >= 8 ? `https://wa.me/${chiffres}` : null;
}

export function textesCheckout(tu: boolean, commerce = false) {
  return {
    payee: "Merci, c'est payé ✓",
    payeeDetail: commerce ? "J'ai bien reçu ton paiement. Je te confirme ta commande sur WhatsApp." : tu ? "Ta commande part en cuisine. Je te confirme tout sur WhatsApp." : "Votre commande part en cuisine. Je vous confirme tout sur WhatsApp.",
    attente: "Paiement en cours de confirmation…",
    attenteLongue: tu ? "Je te confirme le paiement sur WhatsApp dans un instant." : "Je vous confirme le paiement sur WhatsApp dans un instant.",
    expiree: "Ce lien de paiement a expiré",
    expireeDetail: tu ? "Rien ne t'a été débité. Écris-moi sur WhatsApp pour commander à nouveau." : "Rien ne vous a été débité. Écrivez-moi sur WhatsApp pour commander à nouveau.",
    annulee: "Cette commande est annulée",
    annuleeDetail: tu ? "Écris-moi sur WhatsApp si tu as une question." : "Écrivez-moi sur WhatsApp si vous avez une question.",
    introuvable: "Lien de paiement introuvable",
    introuvableDetail: tu ? "Vérifie le lien reçu sur WhatsApp." : "Vérifiez le lien reçu sur WhatsApp.",
    retour: "Revenir sur WhatsApp",
    payer: "Payer",
    erreurFormulaire: tu ? "Le formulaire de paiement ne s'ouvre pas. Je t'ouvre la page sécurisée de paiement…" : "Le formulaire de paiement ne s'ouvre pas. Ouverture de la page sécurisée de paiement…",
  };
}
