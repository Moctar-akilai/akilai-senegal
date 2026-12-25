import { utcVersLocal } from "@/lib/fuseau";
import type { LigneCsv } from "@/lib/statistiques/statistiques-commun";
import { libelleMode, type ArticlePanier, type ModeCommande, type StatutCommande, type StatutPaiementCommande, type VenteCommande } from "./commandes-commun";
import type { Devise } from "./menu-commun";

// ============================================================================
// Module Restaurant, R1-c : statistiques des commandes, calculées à partir
// des vraies commandes de la période (aucune estimation). Sans dépendance
// serveur : la page les lit avec le client service puis appelle ces calculs.
//
//  * reçue = arrivée sur l'écran Commandes (recue_le) ; une commande dont le
//    paiement obligatoire n'est jamais arrivé est comptée « annulée » ;
//  * chiffre d'affaires = commandes acceptées (jusqu'à terminée), hors
//    refusées, annulées, à rembourser ou remboursées ;
//  * intervention humaine : message de l'équipe dans la conversation pendant
//    la commande (enregistrée à la création, inconnue avant R1-c).
// ============================================================================

export type LigneStat = {
  created_at: string;
  recue_le: string | null;
  acceptee_le: string | null;
  statut: StatutCommande;
  mode: ModeCommande;
  devise: Devise;
  total: number;
  articles: ArticlePanier[];
  paiement_mode: string;
  paiement_statut: StatutPaiementCommande;
  motif_refus: string | null;
  refus_automatique: boolean;
  motif_annulation: string | null;
  vente_additionnelle: VenteCommande | null;
  intervention_humaine: boolean | null;
};

export const COLONNES_STAT =
  "created_at, recue_le, acceptee_le, statut, mode, devise, total, articles, paiement_mode, paiement_statut, motif_refus, refus_automatique, motif_annulation, vente_additionnelle, intervention_humaine";

export type StatistiquesRestaurant = {
  recues: number;
  parJour: Record<string, number>;
  parMode: Record<string, number>;
  validees: number;
  chiffreAffaires: Partial<Record<Devise, number>>;
  panierMoyen: Partial<Record<Devise, number>>;
  enLigne: { nombre: number; montant: Partial<Record<Devise, number>> };
  produits: { nom: string; quantite: number; montant: number; devise: Devise }[];
  heures: number[];
  // Ventes additionnelles proposées après le récapitulatif (ventes) et
  // groupe « Un petit extra ? » vu dans le menu WhatsApp (ventesMenu).
  ventes: { proposees: number; acceptees: number; montant: Partial<Record<Devise, number>> };
  ventesMenu: { proposees: number; acceptees: number; montant: Partial<Record<Devise, number>> };
  sansIntervention: { connues: number; sans: number };
  refusees: number;
  annulees: number;
  motifs: { motif: string; nombre: number }[];
  delaiAcceptationSecondes: number | null;
};

const VALIDES: StatutCommande[] = ["acceptee", "en_preparation", "prete", "en_livraison", "terminee"];

const ajouter = (m: Partial<Record<Devise, number>>, d: Devise, v: number) => {
  m[d] = Math.round(((m[d] ?? 0) + v) * 100) / 100;
};

export function calculerStatistiquesRestaurant(lignes: LigneStat[], debut: Date, fin: Date, fuseau: string): StatistiquesRestaurant {
  const s: StatistiquesRestaurant = {
    recues: 0,
    parJour: {},
    parMode: {},
    validees: 0,
    chiffreAffaires: {},
    panierMoyen: {},
    enLigne: { nombre: 0, montant: {} },
    produits: [],
    heures: Array(24).fill(0),
    ventes: { proposees: 0, acceptees: 0, montant: {} },
    ventesMenu: { proposees: 0, acceptees: 0, montant: {} },
    sansIntervention: { connues: 0, sans: 0 },
    refusees: 0,
    annulees: 0,
    motifs: [],
    delaiAcceptationSecondes: null,
  };
  const produits = new Map<string, { nom: string; quantite: number; montant: number; devise: Devise }>();
  const motifs = new Map<string, number>();
  const nbParDevise: Partial<Record<Devise, number>> = {};
  let delaiTotal = 0;
  let delaiNb = 0;

  for (const c of lignes) {
    const t = Date.parse(c.created_at);
    if (!(t >= debut.getTime() && t < fin.getTime())) continue;
    if (c.statut === "attente_paiement") continue;
    const total = Number(c.total) || 0;
    if (c.statut === "annulee") {
      s.annulees++;
      const m = c.motif_annulation || "Sans motif";
      motifs.set(`Annulée : ${m}`, (motifs.get(`Annulée : ${m}`) ?? 0) + 1);
      if (!c.recue_le) continue;
    }
    const recue = c.recue_le ?? c.created_at;
    s.recues++;
    const local = utcVersLocal(recue, fuseau);
    s.parJour[local.date] = (s.parJour[local.date] ?? 0) + 1;
    s.heures[Number(local.heure.slice(0, 2))]++;
    s.parMode[c.mode] = (s.parMode[c.mode] ?? 0) + 1;

    if (c.statut === "refusee") {
      s.refusees++;
      const m = c.refus_automatique ? "Non acceptée à temps (refus automatique)" : c.motif_refus || "Sans motif";
      motifs.set(`Refusée : ${m}`, (motifs.get(`Refusée : ${m}`) ?? 0) + 1);
    }
    if (c.acceptee_le) {
      delaiTotal += Math.max(0, (Date.parse(c.acceptee_le) - Date.parse(recue)) / 1000);
      delaiNb++;
    }
    if (c.vente_additionnelle?.proposee) {
      s.ventes.proposees++;
      if (c.vente_additionnelle.acceptee) {
        s.ventes.acceptees++;
        ajouter(s.ventes.montant, c.devise, Number(c.vente_additionnelle.montant) || 0);
      }
    }
    const menu = c.vente_additionnelle?.menu;
    if (menu?.proposee) {
      s.ventesMenu.proposees++;
      if (menu.acceptee) {
        s.ventesMenu.acceptees++;
        ajouter(s.ventesMenu.montant, c.devise, Number(menu.montant) || 0);
      }
    }

    const valide = VALIDES.includes(c.statut) && (c.paiement_statut === "a_payer" || c.paiement_statut === "payee");
    if (!valide) continue;
    s.validees++;
    ajouter(s.chiffreAffaires, c.devise, total);
    nbParDevise[c.devise] = (nbParDevise[c.devise] ?? 0) + 1;
    if (c.paiement_mode === "en_ligne" && c.paiement_statut === "payee") {
      s.enLigne.nombre++;
      ajouter(s.enLigne.montant, c.devise, total);
    }
    if (c.intervention_humaine !== null && c.intervention_humaine !== undefined) {
      s.sansIntervention.connues++;
      if (!c.intervention_humaine) s.sansIntervention.sans++;
    }
    for (const a of c.articles ?? []) {
      const cle = `${c.devise}|${a.nom}`;
      const p = produits.get(cle) ?? { nom: a.nom, quantite: 0, montant: 0, devise: c.devise };
      p.quantite += Number(a.quantite) || 0;
      p.montant = Math.round((p.montant + (Number(a.prix_unitaire) || 0) * (Number(a.quantite) || 0)) * 100) / 100;
      produits.set(cle, p);
    }
  }
  for (const [d, n] of Object.entries(nbParDevise) as [Devise, number][]) {
    if (n > 0) s.panierMoyen[d] = Math.round(((s.chiffreAffaires[d] ?? 0) / n) * 100) / 100;
  }
  s.produits = [...produits.values()].sort((a, b) => b.quantite - a.quantite || b.montant - a.montant).slice(0, 10);
  s.motifs = [...motifs.entries()].map(([motif, nombre]) => ({ motif, nombre })).sort((a, b) => b.nombre - a.nombre);
  s.delaiAcceptationSecondes = delaiNb > 0 ? Math.round(delaiTotal / delaiNb) : null;
  return s;
}

export const deviseUnique = (s: StatistiquesRestaurant): Devise => ((Object.keys(s.chiffreAffaires)[0] as Devise | undefined) ?? "XOF");

export function partSansIntervention(s: StatistiquesRestaurant): number | null {
  return s.sansIntervention.connues > 0 ? Math.round((s.sansIntervention.sans / s.sansIntervention.connues) * 100) : null;
}

export function tauxVentes(s: StatistiquesRestaurant): number | null {
  return s.ventes.proposees > 0 ? Math.round((s.ventes.acceptees / s.ventes.proposees) * 100) : null;
}

export function aDesCommandes(s: StatistiquesRestaurant) {
  return s.recues > 0 || s.annulees > 0;
}

// Export CSV : indicateurs (période / précédente), puis produits et motifs.
export function lignesCsvRestaurant(a: StatistiquesRestaurant, b: StatistiquesRestaurant | null): { entete: string[]; lignes: LigneCsv[] } {
  const montants = (m: Partial<Record<Devise, number>>) =>
    Object.entries(m)
      .map(([d, v]) => `${v} ${d}`)
      .join(" + ") || "0";
  const l: LigneCsv[] = [
    ["Commandes reçues", a.recues, b?.recues],
    ...(["sur_place", "a_emporter", "livraison"] as const).map((m): LigneCsv => [`Commandes ${libelleMode(m).toLowerCase()}`, a.parMode[m] ?? 0, b ? b.parMode[m] ?? 0 : null]),
    ["Commandes acceptées", a.validees, b?.validees],
    ["Chiffre d'affaires passé par AkilAI", montants(a.chiffreAffaires), b ? montants(b.chiffreAffaires) : null],
    ["Panier moyen", montants(a.panierMoyen), b ? montants(b.panierMoyen) : null],
    ["Payées en ligne (nombre)", a.enLigne.nombre, b?.enLigne.nombre],
    ["Payées en ligne (montant)", montants(a.enLigne.montant), b ? montants(b.enLigne.montant) : null],
    ["Ventes additionnelles proposées (après le récapitulatif)", a.ventes.proposees, b?.ventes.proposees],
    ["Ventes additionnelles acceptées (après le récapitulatif)", a.ventes.acceptees, b?.ventes.acceptees],
    ["Montant des ventes additionnelles", montants(a.ventes.montant), b ? montants(b.ventes.montant) : null],
    ["Extras du menu proposés", a.ventesMenu.proposees, b?.ventesMenu.proposees],
    ["Extras du menu acceptés", a.ventesMenu.acceptees, b?.ventesMenu.acceptees],
    ["Montant des extras du menu", montants(a.ventesMenu.montant), b ? montants(b.ventesMenu.montant) : null],
    ["Part sans intervention humaine (%)", partSansIntervention(a), b ? partSansIntervention(b) : null],
    ["Commandes refusées", a.refusees, b?.refusees],
    ["Commandes annulées", a.annulees, b?.annulees],
    ["Délai moyen d'acceptation (secondes)", a.delaiAcceptationSecondes, b?.delaiAcceptationSecondes],
    [],
    ["Produit le plus vendu", "Quantité", "Montant"],
    ...a.produits.map((p): LigneCsv => [p.nom, p.quantite, `${p.montant} ${p.devise}`]),
    [],
    ["Motif de refus ou d'annulation", "Nombre", ""],
    ...a.motifs.map((m): LigneCsv => [m.motif, m.nombre, ""]),
    [],
    ["Heure", "Commandes reçues", ""],
    ...a.heures.map((n, h): LigneCsv => [`${String(h).padStart(2, "0")} h`, n, ""]),
  ];
  return { entete: ["Indicateur", "Période", "Période précédente"], lignes: l };
}
