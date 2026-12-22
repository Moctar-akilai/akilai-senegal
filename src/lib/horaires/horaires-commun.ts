import { FUSEAU_PAR_DEFAUT, utcVersLocal } from "@/lib/fuseau";

// ============================================================================
// Horaires d'ouverture de l'entreprise (migration 043) : plages par jour
// (1 = lundi … 7 = dimanche), jours fériés et fermetures exceptionnelles,
// toujours lus dans le fuseau de l'entreprise. Module sans dépendance
// serveur : utilisé par l'écran des horaires ET par l'assistant.
// ============================================================================

export type Plage = { debut: string; fin: string };
export type PlagesSemaine = Record<string, Plage[]>;
export type ModeHorsHoraires = "assistant" | "message";
export type Fermeture = { id?: string; type: "ferie" | "exceptionnelle"; date_debut: string; date_fin: string; motif: string | null };

export type Horaires = {
  actif: boolean;
  plages: PlagesSemaine;
  mode_hors_horaires: ModeHorsHoraires;
  message_hors_horaires: string | null;
};

export const JOURS: { valeur: number; label: string; abrege: string }[] = [
  { valeur: 1, label: "Lundi", abrege: "Lun" },
  { valeur: 2, label: "Mardi", abrege: "Mar" },
  { valeur: 3, label: "Mercredi", abrege: "Mer" },
  { valeur: 4, label: "Jeudi", abrege: "Jeu" },
  { valeur: 5, label: "Vendredi", abrege: "Ven" },
  { valeur: 6, label: "Samedi", abrege: "Sam" },
  { valeur: 7, label: "Dimanche", abrege: "Dim" },
];

export const MESSAGE_HORS_HORAIRES_DEFAUT =
  "Merci pour votre message. Nous sommes actuellement fermés : notre équipe vous répondra dès notre réouverture.";

export const MAX_PLAGES_PAR_JOUR = 3;
export const MAX_FERMETURES = 60;
export const MAX_MESSAGE = 600;

export const HORAIRES_PAR_DEFAUT: Horaires = {
  actif: false,
  plages: Object.fromEntries(JOURS.map((j) => [String(j.valeur), j.valeur <= 5 ? [{ debut: "08:00", fin: "18:00" }] : j.valeur === 6 ? [{ debut: "09:00", fin: "13:00" }] : []])),
  mode_hors_horaires: "message",
  message_hors_horaires: null,
};

const HEURE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function minutes(heure: string) {
  const [h, m] = heure.split(":").map(Number);
  return h * 60 + m;
}

// Validation (serveur) des plages : heures HH:MM, fin après début (« 24:00 »
// s'écrit « 23:59 »), plages d'un même jour sans chevauchement.
export function validerPlages(v: unknown): PlagesSemaine | string {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "Horaires invalides.";
  const resultat: PlagesSemaine = {};
  for (const j of JOURS) {
    const brut = (v as Record<string, unknown>)[String(j.valeur)] ?? [];
    if (!Array.isArray(brut) || brut.length > MAX_PLAGES_PAR_JOUR) return `${j.label} : ${MAX_PLAGES_PAR_JOUR} plages au plus.`;
    const plages: Plage[] = [];
    for (const p of brut) {
      const debut = (p as Plage | null)?.debut;
      const fin = (p as Plage | null)?.fin;
      if (typeof debut !== "string" || typeof fin !== "string" || !HEURE.test(debut) || !HEURE.test(fin)) return `${j.label} : heure invalide.`;
      if (minutes(fin) <= minutes(debut)) return `${j.label} : l'heure de fin doit suivre l'heure de début.`;
      plages.push({ debut, fin });
    }
    plages.sort((a, b) => minutes(a.debut) - minutes(b.debut));
    for (let i = 1; i < plages.length; i++) {
      if (minutes(plages[i].debut) < minutes(plages[i - 1].fin)) return `${j.label} : les plages se chevauchent.`;
    }
    resultat[String(j.valeur)] = plages;
  }
  return resultat;
}

export function validerFermeture(v: unknown): Fermeture | string {
  if (!v || typeof v !== "object") return "Fermeture invalide.";
  const f = v as Record<string, unknown>;
  const type = f.type === "ferie" ? "ferie" : "exceptionnelle";
  const debut = typeof f.date_debut === "string" ? f.date_debut : "";
  const fin = typeof f.date_fin === "string" && f.date_fin ? f.date_fin : debut;
  if (!DATE.test(debut) || !DATE.test(fin)) return "Choisissez les dates de fermeture.";
  if (fin < debut) return "La date de fin doit suivre la date de début.";
  const duree = (Date.parse(fin) - Date.parse(debut)) / 86400000;
  if (!(duree <= 366)) return "Une fermeture dure un an au plus.";
  const motif = typeof f.motif === "string" ? f.motif.trim().slice(0, 120) || null : null;
  return { type, date_debut: debut, date_fin: fin, motif };
}

// Jour ISO (1 = lundi) d'une date « AAAA-MM-JJ ».
function jourIso(date: string) {
  const j = new Date(`${date}T12:00:00Z`).getUTCDay();
  return j === 0 ? 7 : j;
}

function decalerDate(date: string, jours: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + jours);
  return d.toISOString().slice(0, 10);
}

export function fermetureDuJour(date: string, fermetures: Fermeture[]) {
  return fermetures.find((f) => f.date_debut <= date && date <= f.date_fin) ?? null;
}

export type EtatOuverture = {
  ouvert: boolean;
  // Raison de la fermeture : hors plage, jour férié ou fermeture exceptionnelle.
  fermeture: Fermeture | null;
  // Prochaine ouverture (dans les 14 jours), en heure locale.
  prochaine: { date: string; heure: string } | null;
};

// Ouvert ou fermé maintenant, dans le fuseau de l'entreprise. Horaires
// désactivés : toujours ouvert (l'assistant répond à toute heure).
export function etatOuverture(horaires: Horaires | null, fermetures: Fermeture[], maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT): EtatOuverture {
  if (!horaires || !horaires.actif) return { ouvert: true, fermeture: null, prochaine: null };
  const local = utcVersLocal(maintenant, fuseau);
  const fermeture = fermetureDuJour(local.date, fermetures);
  const m = minutes(local.heure);
  const plagesDuJour = horaires.plages[String(jourIso(local.date))] ?? [];
  const ouvert = !fermeture && plagesDuJour.some((p) => m >= minutes(p.debut) && m < minutes(p.fin));
  return { ouvert, fermeture, prochaine: ouvert ? null : prochaineOuverture(horaires, fermetures, local.date, m) };
}

function prochaineOuverture(horaires: Horaires, fermetures: Fermeture[], date: string, minutesActuelles: number) {
  for (let i = 0; i < 14; i++) {
    const jour = decalerDate(date, i);
    if (fermetureDuJour(jour, fermetures)) continue;
    const plages = horaires.plages[String(jourIso(jour))] ?? [];
    const plage = plages.find((p) => i > 0 || minutes(p.debut) > minutesActuelles);
    if (plage) return { date: jour, heure: plage.debut };
  }
  return null;
}

// « demain à 08:00 », « lundi 5 janvier à 09:00 ».
export function libelleProchaineOuverture(prochaine: { date: string; heure: string } | null, maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT) {
  if (!prochaine) return null;
  const aujourdhui = utcVersLocal(maintenant, fuseau).date;
  const heure = prochaine.heure.replace(":", " h ").replace(/ h 00$/, " h");
  if (prochaine.date === aujourdhui) return `aujourd'hui à ${heure}`;
  if (prochaine.date === decalerDate(aujourdhui, 1)) return `demain à ${heure}`;
  const jour = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${prochaine.date}T12:00:00Z`));
  return `${jour} à ${heure}`;
}

// Résumé des horaires pour l'assistant et l'écran (« Lundi : 08:00 – 18:00 »).
export function resumeHoraires(horaires: Horaires): string[] {
  return JOURS.map((j) => {
    const plages = horaires.plages[String(j.valeur)] ?? [];
    return `${j.label} : ${plages.length ? plages.map((p) => `${p.debut} – ${p.fin}`).join(", ") : "fermé"}`;
  });
}

// Phrase ajoutée au transfert quand l'entreprise est fermée.
export function phraseTransfertFerme(prochaine: string | null) {
  return prochaine
    ? `Nous sommes fermés en ce moment : l'équipe vous répondra à la réouverture, ${prochaine}.`
    : "Nous sommes fermés en ce moment : l'équipe vous répondra dès la réouverture.";
}

export function lireHoraires(ligne: Record<string, unknown> | null | undefined): Horaires | null {
  if (!ligne) return null;
  const plages = validerPlages(ligne.plages);
  return {
    actif: ligne.actif === true,
    plages: typeof plages === "string" ? HORAIRES_PAR_DEFAUT.plages : plages,
    mode_hors_horaires: ligne.mode_hors_horaires === "assistant" ? "assistant" : "message",
    message_hors_horaires: typeof ligne.message_hors_horaires === "string" && ligne.message_hors_horaires.trim() ? ligne.message_hors_horaires : null,
  };
}
