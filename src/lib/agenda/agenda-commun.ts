// ============================================================================
// Agenda (refonte, étape 7) : types, libellés et calculs de dates de l'agenda,
// sans dépendance serveur. Les jours et les heures sont lus dans le fuseau de
// l'entreprise (parametres_compte.fuseau_horaire), jamais dans celui du
// navigateur.
// ============================================================================

import { localVersUtc, utcVersLocal, FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";

export type OrigineRendezVous = "assistant" | "akilai" | "google";
export type StatutRendezVous = "confirme" | "deplace" | "annule";

export const LIBELLE_ORIGINE: Record<OrigineRendezVous, string> = {
  assistant: "Pris par l'assistant",
  akilai: "Créé dans AkilAI",
  google: "Google Agenda",
};

export const LIBELLE_ORIGINE_COURT: Record<OrigineRendezVous, string> = {
  assistant: "Assistant",
  akilai: "AkilAI",
  google: "Google",
};

export const LIBELLE_STATUT_RDV: Record<StatutRendezVous, string> = {
  confirme: "Confirmé",
  deplace: "Déplacé",
  annule: "Annulé",
};

export const TON_STATUT_RDV: Record<StatutRendezVous, "succes" | "attention" | "neutre"> = {
  confirme: "succes",
  deplace: "attention",
  annule: "neutre",
};

export const LIBELLE_STATUT_RAPPEL: Record<string, string> = {
  prevu: "Prévu",
  envoi: "Envoi en cours",
  envoye: "Envoyé",
  annule: "Annulé",
  echec: "Échec",
  ignore: "Non envoyé",
};

export type RappelAgenda = { statut: string; prevuLe: string; envoyeLe: string | null; motif: string | null };

// Événement affiché dans l'agenda : un événement Google, complété par la
// ligne rendez_vous d'AkilAI quand il y en a une (origine, statut, contact,
// rappels). Un rendez-vous annulé n'est plus dans Google : il vient de la
// table seule, en lecture.
export type EvenementAgenda = {
  id: string;
  titre: string;
  debut: string; // ISO (ou AAAA-MM-JJ pour une journée entière)
  fin: string;
  description?: string | null;
  lieu?: string | null;
  origine?: OrigineRendezVous;
  statut?: StatutRendezVous;
  nbDeplacements?: number;
  contact?: { id: string; nom: string | null; telephone: string | null } | null;
  conversationId?: string | null;
  rappels?: RappelAgenda[];
};

export type VueAgenda = "jour" | "semaine" | "mois" | "liste";
export const VUES_AGENDA: VueAgenda[] = ["jour", "semaine", "mois", "liste"];
export const LIBELLE_VUE_AGENDA: Record<VueAgenda, string> = { jour: "Jour", semaine: "Semaine", mois: "Mois", liste: "Liste" };

export function estJourneeEntiere(e: { debut: string }) {
  return !e.debut.includes("T");
}

// Jour local (AAAA-MM-JJ) d'un événement dans le fuseau de l'entreprise.
export function jourLocal(e: { debut: string }, fuseau: string = FUSEAU_PAR_DEFAUT) {
  return estJourneeEntiere(e) ? e.debut.slice(0, 10) : utcVersLocal(e.debut, fuseau).date;
}

export function heureLocale(iso: string, fuseau: string = FUSEAU_PAR_DEFAUT) {
  return utcVersLocal(iso, fuseau).heure;
}

export function decalerJour(jour: string, n: number) {
  const [a, m, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j + n)).toISOString().slice(0, 10);
}

// Lundi (AAAA-MM-JJ) de la semaine d'un jour.
export function lundiDe(jour: string) {
  const [a, m, j] = jour.split("-").map(Number);
  const js = new Date(Date.UTC(a, m - 1, j)).getUTCDay();
  return decalerJour(jour, js === 0 ? -6 : 1 - js);
}

export function premierDuMois(jour: string) {
  return `${jour.slice(0, 7)}-01`;
}

export function decalerMois(jour: string, n: number) {
  const [a, m] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 10);
}

// Jours affichés par une vue autour du jour de référence. La liste couvre
// 30 jours à partir du jour choisi.
export function joursDeLaVue(vue: VueAgenda, reference: string): string[] {
  if (vue === "jour") return [reference];
  if (vue === "semaine") {
    const l = lundiDe(reference);
    return Array.from({ length: 7 }, (_, i) => decalerJour(l, i));
  }
  if (vue === "mois") {
    const l = lundiDe(premierDuMois(reference));
    return Array.from({ length: 42 }, (_, i) => decalerJour(l, i));
  }
  return Array.from({ length: 30 }, (_, i) => decalerJour(reference, i));
}

// Période à charger (instants UTC) pour une vue.
export function plageDeLaVue(vue: VueAgenda, reference: string, fuseau: string = FUSEAU_PAR_DEFAUT): { debut: Date; fin: Date } {
  const jours = joursDeLaVue(vue, reference);
  return {
    debut: localVersUtc(jours[0], "00:00", fuseau) as Date,
    fin: localVersUtc(decalerJour(jours[jours.length - 1], 1), "00:00", fuseau) as Date,
  };
}

export function deplacerReference(vue: VueAgenda, reference: string, sens: 1 | -1) {
  if (vue === "jour") return decalerJour(reference, sens);
  if (vue === "semaine") return decalerJour(reference, 7 * sens);
  if (vue === "mois") return decalerMois(reference, sens);
  return decalerJour(reference, 30 * sens);
}

const formateur = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { ...options, timeZone: "UTC" });
const dateUtc = (jour: string) => {
  const [a, m, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j));
};

export function libelleJour(jour: string, options: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) {
  return formateur(options).format(dateUtc(jour));
}

export function titreVue(vue: VueAgenda, reference: string) {
  if (vue === "jour") return libelleJour(reference, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (vue === "mois") return libelleJour(reference, { month: "long", year: "numeric" });
  const jours = joursDeLaVue(vue, reference);
  const debut = libelleJour(jours[0], { day: "numeric", month: "short" });
  const fin = libelleJour(jours[jours.length - 1], { day: "numeric", month: "short", year: "numeric" });
  return `${debut} – ${fin}`;
}

// Regroupe les événements par jour local, triés par heure.
export function parJour(evenements: EvenementAgenda[], fuseau: string = FUSEAU_PAR_DEFAUT) {
  const groupes = new Map<string, EvenementAgenda[]>();
  for (const e of evenements) {
    const j = jourLocal(e, fuseau);
    groupes.set(j, [...(groupes.get(j) ?? []), e]);
  }
  for (const liste of groupes.values()) liste.sort((x, y) => x.debut.localeCompare(y.debut));
  return groupes;
}

export function dureeMinutes(e: { debut: string; fin: string }) {
  if (estJourneeEntiere(e) || !e.fin) return null;
  const d = Math.round((new Date(e.fin).getTime() - new Date(e.debut).getTime()) / 60000);
  return d > 0 ? d : null;
}

export function libelleDuree(minutes: number | null) {
  if (!minutes) return null;
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const r = minutes % 60;
  return r ? `${h} h ${String(r).padStart(2, "0")}` : `${h} h`;
}

// Statut affiché d'une ligne rendez_vous.
export function statutRendezVous(ligne: { statut: string; nb_deplacements?: number | null }): StatutRendezVous {
  if (ligne.statut === "annule") return "annule";
  return (ligne.nb_deplacements ?? 0) > 0 ? "deplace" : "confirme";
}

export function origineRendezVous(ligne: { source: string } | null | undefined): OrigineRendezVous {
  if (!ligne) return "google";
  return ligne.source === "assistant" ? "assistant" : "akilai";
}
