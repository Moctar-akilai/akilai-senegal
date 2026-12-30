// ============================================================================
// Factures d'abonnement, relances et restriction (migration 079) — sans
// dépendance serveur.
// Facture du 1er du mois : abonnement du mois + commandes facturables du
// mois écoulé (formules Restaurant). Aucune valeur fiscale ici : la règle de
// TVA vient du backoffice (regles_tva).
// ============================================================================

import { localVersUtc, utcVersLocal } from "@/lib/fuseau";
import { formaterPrix, metierFacture, prixCommande, prixMensuel, type DeviseFacturation, type Offre } from "./offres-commun";
import { regleTvaApplicable, type Emetteur, type RegleTva, type TypeClient } from "./fiscalite-commun";

export type LigneFacture = { libelle: string; quantite: number; prix_unitaire: number; montant: number };

export type ClientFacture = {
  nom: string;
  adresse: string | null;
  pays: string | null;
  email: string | null;
  type_client: TypeClient | null;
  numero_tva: string | null;
};

export type ContenuFacture = {
  devise: DeviseFacturation;
  offre_code: string | null;
  // Toutes les formules facturées (principale comprise).
  offres_codes: string[];
  lignes: LigneFacture[];
  total_ht: number;
  montant_tva: number;
  total_ttc: number;
  regle_tva: RegleTva | null;
  motifs: string[];
};

// --- Périodes (mois dans le fuseau du compte) --------------------------------

const deux = (n: number) => String(n).padStart(2, "0");

// « 2027-01-01 » : premier jour du mois en cours dans le fuseau.
export function periodeCourante(maintenant: Date, fuseau: string): string {
  const { date } = utcVersLocal(maintenant, fuseau);
  return `${date.slice(0, 7)}-01`;
}

export function decalerPeriode(periode: string, mois: number): string {
  const [a, m] = periode.split("-").map(Number);
  const total = a * 12 + (m - 1) + mois;
  return `${Math.floor(total / 12)}-${deux((total % 12) + 1)}-01`;
}

// Début et fin (exclue) du mois en instants UTC.
export function bornesMois(periode: string, fuseau: string): { debut: Date; fin: Date } {
  const debut = localVersUtc(periode, "00:00", fuseau);
  const fin = localVersUtc(decalerPeriode(periode, 1), "00:00", fuseau);
  if (!debut || !fin) throw new Error("Période invalide");
  return { debut, fin };
}

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
export function libelleMois(periode: string): string {
  const [a, m] = periode.split("-").map(Number);
  return `${MOIS[m - 1]} ${a}`;
}

// Prorata du premier mois : la facturation du compte est activée pendant le
// mois facturé (après le 1er) → abonnement compté des jours restants
// (jour d'activation compris). null = mois plein.
export type Prorata = { du: number; au: number; fraction: number };
export function prorataPremierMois(periode: string, activationLe: string | null, fuseau: string): Prorata | null {
  if (!activationLe) return null;
  const { date } = utcVersLocal(new Date(activationLe), fuseau);
  if (date.slice(0, 7) !== periode.slice(0, 7)) return null;
  const jour = Number(date.slice(8, 10));
  if (jour <= 1) return null;
  const [a, m] = periode.split("-").map(Number);
  const jours = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { du: jour, au: jours, fraction: (jours - jour + 1) / jours };
}

// Début du comptage des commandes : jamais avant l'activation de la
// facturation du compte.
export function debutCommandes(debut: Date, activationLe: string | null): Date {
  if (!activationLe) return debut;
  const a = new Date(activationLe);
  return a > debut ? a : debut;
}

// --- Montants --------------------------------------------------------------------

export const decimalesDevise = (d: DeviseFacturation) => (d === "EUR" ? 2 : 0);
export function arrondir(v: number, d: DeviseFacturation): number {
  const f = 10 ** decimalesDevise(d);
  return Math.round((v + Number.EPSILON) * f) / f;
}

export function formaterMontant(v: number, d: DeviseFacturation): string {
  return formaterPrix(v, d).replace(/ HT$/, "");
}

// --- Contenu d'une facture ---------------------------------------------------

// Raisons d'un brouillon : la facture n'est numérotée que sans aucune.
export const MOTIF_FACTURATION_INACTIVE = "Facturation non activée pour ce compte (fiche client)";
export const MOTIF_TEST = "Brouillon de TEST : jamais émis";

export function motifsEmetteur(e: Emetteur | null): string[] {
  if (!e) return ["Émetteur des factures non renseigné"];
  const m: string[] = [];
  if (!e.raison_sociale.trim()) m.push("Raison sociale de l'émetteur manquante");
  if (!e.adresse.trim()) m.push("Adresse de l'émetteur manquante");
  if (!e.identifiants.length) m.push("Identifiants légaux de l'émetteur manquants (NINEA, RCCM…)");
  for (const i of e.identifiants) if (!i.valeur.trim()) m.push(`${i.libelle || "Identifiant"} de l'émetteur non renseigné`);
  return m;
}

// Formule d'un métier en plus de la formule principale (migration 084).
// `rattrapage` : jours du mois précédent, quand elle a été ajoutée après
// l'émission de la facture de ce mois-là.
export type FormuleSupplementaire = {
  offre: Offre;
  prorata: Prorata | null;
  rattrapage: { periode: string; prorata: Prorata | null } | null;
  commandes: { etablissement: string; nombre: number }[];
};

export function construireFacture(entree: {
  offre: Offre | null;
  devise: DeviseFacturation;
  periode: string;
  commandes: { etablissement: string; nombre: number }[];
  regles: RegleTva[];
  emetteur: Emetteur | null;
  client: ClientFacture;
  facturationActive: boolean;
  prorata?: Prorata | null;
  supplementaires?: FormuleSupplementaire[];
  test?: boolean;
}): ContenuFacture {
  const { offre, devise, periode } = entree;
  const motifs: string[] = [];
  const lignes: LigneFacture[] = [];
  if (!offre) motifs.push("Formule du compte introuvable");
  // Abonnement d'une formule pour un mois (plein, ou au prorata).
  const abonnement = (o: Offre, mois: string, p: Prorata | null | undefined) => {
    const mensuel = prixMensuel(o, devise);
    if (mensuel === null) {
      const motif = `La formule ${o.nom} n'a pas de prix en ${devise === "EUR" ? "euros" : "F CFA"}`;
      if (!motifs.includes(motif)) motifs.push(motif);
    } else if (p && p.fraction < 1) {
      const montant = arrondir(mensuel * p.fraction, devise);
      lignes.push({ libelle: `Abonnement ${o.nom} du ${p.du} au ${p.au} ${libelleMois(mois)} (prorata)`, quantite: 1, prix_unitaire: montant, montant });
    } else {
      lignes.push({ libelle: `Abonnement ${o.nom} – ${libelleMois(mois)}`, quantite: 1, prix_unitaire: mensuel, montant: arrondir(mensuel, devise) });
    }
  };
  // Commandes du mois écoulé, au prix de la formule de leur métier.
  const partCommandes = (o: Offre, commandes: { etablissement: string; nombre: number }[]) => {
    const parCommande = metierFacture(o) ? prixCommande(o, devise) : 0;
    if (parCommande <= 0) return;
    const mois = libelleMois(decalerPeriode(periode, -1));
    for (const c of commandes.filter((x) => x.nombre > 0)) {
      lignes.push({ libelle: `Commandes prises via AkilAI – ${c.etablissement} – ${mois}`, quantite: c.nombre, prix_unitaire: parCommande, montant: arrondir(c.nombre * parCommande, devise) });
    }
  };
  if (offre) {
    abonnement(offre, periode, entree.prorata);
    partCommandes(offre, entree.commandes);
  }
  const supplementaires = entree.supplementaires ?? [];
  for (const s of supplementaires) {
    if (s.rattrapage) abonnement(s.offre, s.rattrapage.periode, s.rattrapage.prorata);
    abonnement(s.offre, periode, s.prorata);
    partCommandes(s.offre, s.commandes);
  }
  const total_ht = arrondir(lignes.reduce((t, l) => t + l.montant, 0), devise);

  motifs.push(...motifsEmetteur(entree.emetteur));
  if (!entree.client.adresse?.trim()) motifs.push("Adresse de facturation du client manquante (fiche client)");
  if (!entree.client.pays) motifs.push("Pays du client inconnu (profil de l'entreprise)");
  const regle = regleTvaApplicable(entree.regles, entree.client.pays, entree.client.type_client, entree.client.numero_tva);
  if (!regle) motifs.push("Aucune règle de TVA ne s'applique à ce client (Mentions légales et TVA)");
  if (!entree.facturationActive) motifs.push(MOTIF_FACTURATION_INACTIVE);
  if (entree.test) motifs.unshift(MOTIF_TEST);

  const montant_tva = regle ? arrondir((total_ht * regle.taux) / 100, devise) : 0;
  const offres_codes = [offre, ...supplementaires.map((s) => s.offre)].flatMap((o) => (o ? [o.code] : []));
  return { devise, offre_code: offre?.code ?? null, offres_codes, lignes, total_ht, montant_tva, total_ttc: arrondir(total_ht + montant_tva, devise), regle_tva: regle, motifs };
}

// Lignes d'un avoir : celles de la facture, en négatif.
export function lignesAvoir(lignes: LigneFacture[]): LigneFacture[] {
  return lignes.map((l) => ({ ...l, quantite: -l.quantite, montant: -l.montant }));
}

// Une facture peut être émise par l'administrateur si seul l'interrupteur du
// compte manque (émission manuelle) ; automatiquement seulement sans motif.
export function emissionPossible(motifs: string[], manuelle: boolean): boolean {
  return motifs.every((m) => manuelle && m === MOTIF_FACTURATION_INACTIVE);
}

// --- Relances et restriction -------------------------------------------------

export type Restriction = "aucune" | "bandeau" | "publications" | "commandes";
const ORDRE: Restriction[] = ["aucune", "bandeau", "publications", "commandes"];
export const rangRestriction = (r: string) => Math.max(0, ORDRE.indexOf(r as Restriction));
export const plusForte = (a: Restriction, b: Restriction): Restriction => (rangRestriction(a) >= rangRestriction(b) ? a : b);

export const ETAPES_RELANCE = [
  { code: "j0", jours: 0 },
  { code: "j3", jours: 3 },
  { code: "j7", jours: 7 },
  { code: "j10", jours: 10 },
  { code: "j15", jours: 15 },
  { code: "j30", jours: 30 },
] as const;
export type EtapeRelance = (typeof ETAPES_RELANCE)[number]["code"];
export const JOURS_ALERTE_SUSPENSION = 27;

export function joursRetard(echeance: string | Date, maintenant: Date): number {
  const e = typeof echeance === "string" ? new Date(echeance) : echeance;
  return Math.floor((maintenant.getTime() - e.getTime()) / 86_400_000);
}

export type FactureSuivie = {
  statut: string;
  type: string;
  echeance_le: string | null;
  relances: Record<string, string>;
  alerte_suspension_le: string | null;
  suspension_suspendue_le: string | null;
};

const impayee = (f: FactureSuivie) => f.type === "facture" && f.statut === "emise" && !!f.echeance_le;

// Niveau imposé par une facture impayée : J+10 bandeau, J+15 campagnes et
// publications bloquées, J+30 prise de commande suspendue (sauf si la
// suspension a été suspendue par AkilAI).
export function restrictionFacture(f: FactureSuivie, maintenant: Date): Restriction {
  if (!impayee(f)) return "aucune";
  const j = joursRetard(f.echeance_le!, maintenant);
  if (j >= 30 && !f.suspension_suspendue_le) return "commandes";
  if (j >= 15) return "publications";
  if (j >= 10) return "bandeau";
  return "aucune";
}

export function restrictionCompte(factures: FactureSuivie[], maintenant: Date, relancesActives: boolean): Restriction {
  if (!relancesActives) return "aucune";
  return factures.reduce<Restriction>((r, f) => plusForte(r, restrictionFacture(f, maintenant)), "aucune");
}

// Étape de relance à envoyer maintenant (la plus récente non envoyée ; les
// étapes plus anciennes manquées ne sont pas rattrapées une à une).
export function etapeDue(f: FactureSuivie, maintenant: Date): EtapeRelance | null {
  if (!impayee(f)) return null;
  const j = joursRetard(f.echeance_le!, maintenant);
  const atteintes = ETAPES_RELANCE.filter((e) => j >= e.jours && !(e.code === "j30" && f.suspension_suspendue_le));
  const derniere = atteintes[atteintes.length - 1];
  if (!derniere || f.relances[derniere.code]) return null;
  return derniere.code;
}

// Alerte à l'administrateur 3 jours avant la suspension (J+27), une fois.
export function alerteSuspensionDue(f: FactureSuivie, maintenant: Date): boolean {
  if (!impayee(f) || f.alerte_suspension_le || f.suspension_suspendue_le) return false;
  const j = joursRetard(f.echeance_le!, maintenant);
  return j >= JOURS_ALERTE_SUSPENSION && j < 30;
}

// Textes des relances (dashboard et e-mail) : vocabulaire neutre, vouvoiement.
export function texteRelance(etape: EtapeRelance, numero: string, montant: string): { titre: string; message: string } {
  switch (etape) {
    case "j0":
      return { titre: `Facture ${numero} disponible`, message: `Votre facture ${numero} de ${montant} est disponible dans Paramètres → Abonnement.` };
    case "j3":
    case "j7":
      return { titre: `Rappel : facture ${numero} à régler`, message: `Votre facture ${numero} de ${montant} n'est pas encore réglée.` };
    case "j10":
      return { titre: `Facture ${numero} en retard`, message: `Votre facture ${numero} de ${montant} est en retard de paiement. Sans règlement, l'envoi de campagnes et de publications sera suspendu dans 5 jours.` };
    case "j15":
      return { titre: "Campagnes et publications suspendues", message: `Faute de règlement de la facture ${numero} (${montant}), les nouvelles campagnes et publications sont suspendues. Sans règlement, la prise de commande sera suspendue dans 15 jours.` };
    case "j30":
      return { titre: "Prise de commande suspendue", message: `Faute de règlement de la facture ${numero} (${montant}), la prise de nouvelles commandes par l'assistant est suspendue. Les commandes en cours, leur suivi et les remboursements continuent.` };
  }
}

export const MESSAGE_PUBLICATIONS_SUSPENDUES =
  "Les nouvelles campagnes et publications sont suspendues tant que votre facture en retard n'est pas réglée (Paramètres → Abonnement).";

// Actions refusées à partir de J+15 (nouvelles campagnes et publications) ;
// pause, reprise, annulation et modification restent possibles.
export const ACTIONS_BLOQUEES_RESTRICTION = new Set([
  "campagne.tester",
  "campagne.confirmer",
  "publication.envoyer",
  "publication.publierMaintenant",
  "publication.valider",
  "publication.reessayer",
]);

// Message fixe au client final quand la prise de commande est suspendue
// (première personne, sans tutoiement ni vouvoiement).
export const MESSAGE_COMMANDES_SUSPENDUES = "Désolé, je ne prends pas de commande par WhatsApp pour le moment 🙏";

export function texteBandeau(r: Restriction): string | null {
  switch (r) {
    case "bandeau":
      return "Une facture est en retard de paiement. Sans règlement, les nouvelles campagnes et publications seront suspendues.";
    case "publications":
      return "Une facture est en retard de paiement : les nouvelles campagnes et publications sont suspendues.";
    case "commandes":
      return "Une facture est en retard de paiement : les nouvelles campagnes et publications et la prise de commande par l'assistant sont suspendues.";
    default:
      return null;
  }
}

// --- Estimation du mois en cours (écran Abonnement) ---------------------------

export function estimationProchaineFacture(offre: Offre | null, devise: DeviseFacturation, commandes: number): { abonnement: number | null; commandes: number; total: number | null } {
  if (!offre) return { abonnement: null, commandes: 0, total: null };
  const m = prixMensuel(offre, devise);
  const c = metierFacture(offre) ? arrondir(commandes * prixCommande(offre, devise), devise) : 0;
  return { abonnement: m, commandes: c, total: m === null ? null : arrondir(m + c, devise) };
}

export const LIBELLE_STATUT_FACTURE: Record<string, string> = { brouillon: "Brouillon", emise: "À régler", payee: "Payée", annulee: "Annulée" };
