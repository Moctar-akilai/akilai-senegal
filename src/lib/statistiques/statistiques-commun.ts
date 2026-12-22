// ============================================================================
// Statistiques (refonte, étape 7) : périodes, comparaison, libellés et export
// CSV, sans dépendance serveur (utilisé par la page et par les tests). Les
// chiffres viennent de la fonction SQL statistiques_tableau (migration 042) :
// rien n'est estimé ni inventé ici.
// ============================================================================

import { localVersUtc, utcVersLocal, FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";

export const PERIODES = ["7j", "30j", "mois", "mois_precedent"] as const;
export type Periode = (typeof PERIODES)[number];

export const LIBELLE_PERIODE: Record<Periode, string> = {
  "7j": "7 derniers jours",
  "30j": "30 derniers jours",
  mois: "Mois en cours",
  mois_precedent: "Mois précédent",
};

export const LIBELLE_PERIODE_COURT: Record<Periode, string> = {
  "7j": "7 jours",
  "30j": "30 jours",
  mois: "Mois en cours",
  mois_precedent: "Mois précédent",
};

export function lirePeriode(v: unknown): Periode {
  return typeof v === "string" && (PERIODES as readonly string[]).includes(v) ? (v as Periode) : "30j";
}

export type Intervalle = { debut: Date; fin: Date };
export type Periodes = { courante: Intervalle; precedente: Intervalle; jours: string[] };

function jourIso(annee: number, mois: number, jour: number) {
  const d = new Date(Date.UTC(annee, mois - 1, jour));
  return d.toISOString().slice(0, 10);
}

function minuitLocal(dateIso: string, fuseau: string) {
  return localVersUtc(dateIso, "00:00", fuseau) as Date;
}

// Bornes de la période choisie et de la période précédente de même durée,
// calculées dans le fuseau de l'entreprise. `jours` : dates locales de la
// période courante (axe du graphique). Les jours glissants finissent
// maintenant ; le mois en cours est comparé au début du mois précédent sur
// le même nombre de jours.
export function calculerPeriodes(periode: Periode, maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT): Periodes {
  const local = utcVersLocal(maintenant, fuseau);
  const [a, m, j] = local.date.split("-").map(Number);
  let courante: Intervalle;
  let precedente: Intervalle;
  if (periode === "7j" || periode === "30j") {
    const n = periode === "7j" ? 7 : 30;
    // Fenêtre de n jours locaux, aujourd'hui compris.
    const debut = minuitLocal(jourIso(a, m, j - (n - 1)), fuseau);
    courante = { debut, fin: maintenant };
    precedente = { debut: minuitLocal(jourIso(a, m, j - (2 * n - 1)), fuseau), fin: debut };
  } else if (periode === "mois") {
    const debut = minuitLocal(jourIso(a, m, 1), fuseau);
    const debutPrecedent = minuitLocal(jourIso(a, m - 1, 1), fuseau);
    // Même durée écoulée, plafonnée à la fin du mois précédent.
    const finPrecedente = new Date(Math.min(debutPrecedent.getTime() + (maintenant.getTime() - debut.getTime()), debut.getTime()));
    courante = { debut, fin: maintenant };
    precedente = { debut: debutPrecedent, fin: finPrecedente };
  } else {
    const debut = minuitLocal(jourIso(a, m - 1, 1), fuseau);
    const fin = minuitLocal(jourIso(a, m, 1), fuseau);
    courante = { debut, fin };
    precedente = { debut: minuitLocal(jourIso(a, m - 2, 1), fuseau), fin: debut };
  }
  const jours: string[] = [];
  const premier = utcVersLocal(courante.debut, fuseau).date;
  const dernier = utcVersLocal(new Date(courante.fin.getTime() - 1), fuseau).date;
  const [pa, pm, pj] = premier.split("-").map(Number);
  for (let i = 0; i < 40; i++) {
    const d = jourIso(pa, pm, pj + i);
    if (d > dernier) break;
    jours.push(d);
  }
  return { courante, precedente, jours };
}

// Résultat de statistiques_tableau (migration 042).
export type StatistiquesBrutes = {
  messages: {
    conversations: number;
    recus: number;
    reponsesIa: number;
    reponsesEquipe: number;
    conversationsRecues: number;
    conversationsIaSeule: number;
    transferts: number;
    delaiMoyenSecondes: number | null;
    delaisMesures: number;
    parCanal: Record<string, number>;
    parJour: Record<string, number>;
  };
  rendezVous: { prisAssistant: number; crees: number; deplaces: number; annules: number };
  campagnes: { envoyes: number; distribues: number; lus: number; reponses: number; echecs: number; credits: number; couts: Record<string, number> };
  publications: {
    parReseau: Record<string, number>;
    avecStatistiques: number;
    vues: number | null;
    reactions: number | null;
    commentaires: number | null;
    partages: number | null;
    meilleures: MeilleurePublication[];
  };
  credits: Record<string, number>;
};

export type MeilleurePublication = {
  publicationId: string;
  reseau: string;
  titre: string | null;
  publieLe: string;
  lien: string | null;
  vues: number | null;
  reactions: number | null;
  commentaires: number | null;
  partages: number | null;
};

// Variation entre deux valeurs : null si la comparaison n'a pas de sens
// (période précédente vide, valeur absente).
export type Variation = { sens: "hausse" | "baisse" | "stable"; pourcentage: number } | null;

export function variation(actuelle: number | null | undefined, precedente: number | null | undefined): Variation {
  if (actuelle === null || actuelle === undefined || precedente === null || precedente === undefined) return null;
  if (precedente === 0) return null;
  const p = Math.round(((actuelle - precedente) / precedente) * 100);
  return { sens: p > 0 ? "hausse" : p < 0 ? "baisse" : "stable", pourcentage: Math.abs(p) };
}

// Part en pourcentage, null si le dénominateur est nul.
export function part(numerateur: number, denominateur: number): number | null {
  return denominateur > 0 ? Math.round((numerateur / denominateur) * 100) : null;
}

export function libelleDelai(secondes: number | null | undefined): string | null {
  if (secondes === null || secondes === undefined) return null;
  if (secondes < 60) return `${Math.max(1, Math.round(secondes))} s`;
  const minutes = Math.round(secondes / 60);
  if (minutes < 60) return `${minutes} min`;
  const heures = Math.floor(minutes / 60);
  const reste = minutes % 60;
  return reste ? `${heures} h ${String(reste).padStart(2, "0")}` : `${heures} h`;
}

export function nombre(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : new Intl.NumberFormat("fr-FR").format(n);
}

export const LIBELLE_CANAL_STAT: Record<string, string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram",
  facebook: "Commentaires Facebook",
};

export const LIBELLE_RESEAU_STAT: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  tiktok: "TikTok",
  youtube: "YouTube",
};

export const LIBELLE_MODULE_STAT: Record<string, string> = {
  whatsapp_modele: "Messages avec modèle (boîte de réception)",
  campagne: "Campagnes",
  rappel_rendez_vous: "Rappels de rendez-vous",
  ia: "Assistant IA (audiences)",
  manuel: "Ajustements manuels",
  autre: "Autres",
};

// Série quotidienne complète (jours sans message à 0) pour le graphique.
export function serieQuotidienne(jours: string[], parJour: Record<string, number>) {
  return jours.map((jour) => ({ jour, valeur: Number(parJour[jour] ?? 0) }));
}

export function aDesDonnees(valeurs: (number | null | undefined)[]) {
  return valeurs.some((v) => typeof v === "number" && v > 0);
}

// ---------------------------------------------------------------------------
// Export CSV par section : séparateur « ; » et BOM pour Excel, cellules
// neutralisées contre l'injection de formules (comme l'export des contacts).
// ---------------------------------------------------------------------------

export type LigneCsv = (string | number | null | undefined)[];

function cellule(v: string | number | null | undefined) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(entete: string[], lignes: LigneCsv[]) {
  return "\uFEFF" + [entete, ...lignes].map((l) => l.map(cellule).join(";")).join("\r\n") + "\r\n";
}

export type SectionStat = "messages" | "rendez-vous" | "campagnes" | "publications" | "credits";

// Lignes « indicateur ; période ; période précédente » d'une section.
export function lignesSection(section: SectionStat, a: StatistiquesBrutes, b: StatistiquesBrutes | null): { entete: string[]; lignes: LigneCsv[] } {
  const entete = ["Indicateur", "Période", "Période précédente"];
  const l = (libelle: string, f: (s: StatistiquesBrutes) => number | string | null | undefined): LigneCsv => [libelle, f(a), b ? f(b) : null];
  if (section === "messages") {
    const canaux = [...new Set([...Object.keys(a.messages.parCanal), ...Object.keys(b?.messages.parCanal ?? {})])];
    return {
      entete,
      lignes: [
        l("Conversations", (s) => s.messages.conversations),
        l("Messages reçus", (s) => s.messages.recus),
        l("Réponses de l'assistant", (s) => s.messages.reponsesIa),
        l("Réponses de l'équipe", (s) => s.messages.reponsesEquipe),
        l("Conversations traitées par l'assistant seul (%)", (s) => part(s.messages.conversationsIaSeule, s.messages.conversationsRecues)),
        l("Transferts à l'équipe", (s) => s.messages.transferts),
        l("Délai moyen de première réponse (secondes)", (s) => s.messages.delaiMoyenSecondes),
        ...canaux.map((c) => l(`Messages reçus : ${LIBELLE_CANAL_STAT[c] ?? c}`, (s) => s.messages.parCanal[c] ?? 0)),
      ],
    };
  }
  if (section === "rendez-vous") {
    return {
      entete,
      lignes: [
        l("Pris par l'assistant", (s) => s.rendezVous.prisAssistant),
        l("Créés dans AkilAI", (s) => s.rendezVous.crees),
        l("Déplacés", (s) => s.rendezVous.deplaces),
        l("Annulés", (s) => s.rendezVous.annules),
      ],
    };
  }
  if (section === "campagnes") {
    const devises = [...new Set([...Object.keys(a.campagnes.couts), ...Object.keys(b?.campagnes.couts ?? {})])];
    return {
      entete,
      lignes: [
        l("Envoyés", (s) => s.campagnes.envoyes),
        l("Distribués", (s) => s.campagnes.distribues),
        l("Lus", (s) => s.campagnes.lus),
        l("Réponses", (s) => s.campagnes.reponses),
        l("Échecs", (s) => s.campagnes.echecs),
        l("Crédits", (s) => s.campagnes.credits),
        ...devises.map((d) => l(`Coût facturé par Meta (${d})`, (s) => s.campagnes.couts[d] ?? 0)),
      ],
    };
  }
  if (section === "publications") {
    const reseaux = [...new Set([...Object.keys(a.publications.parReseau), ...Object.keys(b?.publications.parReseau ?? {})])];
    return {
      entete,
      lignes: [
        ...reseaux.map((r) => l(`Publiées sur ${LIBELLE_RESEAU_STAT[r] ?? r}`, (s) => s.publications.parReseau[r] ?? 0)),
        l("Vues", (s) => s.publications.vues),
        l("Réactions", (s) => s.publications.reactions),
        l("Commentaires", (s) => s.publications.commentaires),
        l("Partages", (s) => s.publications.partages),
      ],
    };
  }
  const modules = [...new Set([...Object.keys(a.credits), ...Object.keys(b?.credits ?? {})])];
  return { entete, lignes: modules.map((m) => l(LIBELLE_MODULE_STAT[m] ?? m, (s) => s.credits[m] ?? 0)) };
}

// Valeurs vides : la fonction SQL renvoie toujours chaque clé, mais un
// compte sans données ne doit jamais faire planter la page.
export function normaliser(brut: unknown): StatistiquesBrutes {
  const o = (brut ?? {}) as Partial<StatistiquesBrutes>;
  const n = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
  const nOuNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const m = o.messages ?? ({} as StatistiquesBrutes["messages"]);
  const r = o.rendezVous ?? ({} as StatistiquesBrutes["rendezVous"]);
  const c = o.campagnes ?? ({} as StatistiquesBrutes["campagnes"]);
  const p = o.publications ?? ({} as StatistiquesBrutes["publications"]);
  return {
    messages: {
      conversations: n(m.conversations),
      recus: n(m.recus),
      reponsesIa: n(m.reponsesIa),
      reponsesEquipe: n(m.reponsesEquipe),
      conversationsRecues: n(m.conversationsRecues),
      conversationsIaSeule: n(m.conversationsIaSeule),
      transferts: n(m.transferts),
      delaiMoyenSecondes: nOuNull(m.delaiMoyenSecondes),
      delaisMesures: n(m.delaisMesures),
      parCanal: m.parCanal ?? {},
      parJour: m.parJour ?? {},
    },
    rendezVous: { prisAssistant: n(r.prisAssistant), crees: n(r.crees), deplaces: n(r.deplaces), annules: n(r.annules) },
    campagnes: {
      envoyes: n(c.envoyes),
      distribues: n(c.distribues),
      lus: n(c.lus),
      reponses: n(c.reponses),
      echecs: n(c.echecs),
      credits: n(c.credits),
      couts: c.couts ?? {},
    },
    publications: {
      parReseau: p.parReseau ?? {},
      avecStatistiques: n(p.avecStatistiques),
      vues: nOuNull(p.vues),
      reactions: nOuNull(p.reactions),
      commentaires: nOuNull(p.commentaires),
      partages: nOuNull(p.partages),
      meilleures: Array.isArray(p.meilleures) ? p.meilleures : [],
    },
    credits: Object.fromEntries(Object.entries(o.credits ?? {}).map(([k, v]) => [k, n(v)])),
  };
}
