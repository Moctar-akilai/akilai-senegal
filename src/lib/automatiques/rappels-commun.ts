// ============================================================================
// Messages automatiques programmés (migration 031) : types, libellés et
// calculs sans dépendance serveur, utilisables dans les composants client.
//
// Structure générique : un déclencheur (début d'un rendez-vous), un délai
// (la veille à une heure donnée, ou N minutes avant), un modèle WhatsApp et
// une condition (réservée). Un seul type pour l'instant : le rappel de
// rendez-vous.
// ============================================================================

import { variablesDuCorps } from "@/lib/whatsapp/modeles-commun";
import { formaterDateHeure, localVersUtc, utcVersLocal, veilleLocale } from "@/lib/fuseau";

export type DelaiRappel = { mode: "veille"; heure: string } | { mode: "avant"; minutes: number };

export const DELAI_PAR_DEFAUT: DelaiRappel = { mode: "veille", heure: "18:00" };

// Choix proposés à l'écran.
export const CHOIX_DELAI: { valeur: string; libelle: string; delai: DelaiRappel }[] = [
  { valeur: "veille-18", libelle: "La veille à 18 h", delai: { mode: "veille", heure: "18:00" } },
  { valeur: "veille-12", libelle: "La veille à 12 h", delai: { mode: "veille", heure: "12:00" } },
  { valeur: "avant-120", libelle: "2 heures avant", delai: { mode: "avant", minutes: 120 } },
  { valeur: "avant-60", libelle: "1 heure avant", delai: { mode: "avant", minutes: 60 } },
  { valeur: "avant-1440", libelle: "24 heures avant", delai: { mode: "avant", minutes: 1440 } },
];

export function valeurDuDelai(d: DelaiRappel) {
  return d.mode === "veille" ? `veille-${Number(d.heure.slice(0, 2))}` : `avant-${d.minutes}`;
}

export function libelleDelai(d: DelaiRappel) {
  const choix = CHOIX_DELAI.find((c) => c.valeur === valeurDuDelai(d));
  if (choix) return choix.libelle;
  return d.mode === "veille" ? `La veille à ${d.heure}` : `${d.minutes} minutes avant`;
}

export function validerDelai(entree: unknown): DelaiRappel {
  const e = (entree && typeof entree === "object" ? entree : {}) as Record<string, unknown>;
  if (e.mode === "veille" && typeof e.heure === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(e.heure)) {
    return { mode: "veille", heure: e.heure };
  }
  if (e.mode === "avant" && typeof e.minutes === "number" && Number.isInteger(e.minutes) && e.minutes >= 15 && e.minutes <= 2880) {
    return { mode: "avant", minutes: e.minutes };
  }
  throw new Error("Moment du rappel invalide.");
}

// Heure d'envoi du rappel pour un rendez-vous, dans le fuseau de l'entreprise.
export function heureDuRappel(debut: Date, delai: DelaiRappel, fuseau: string): Date | null {
  if (delai.mode === "avant") return new Date(debut.getTime() - delai.minutes * 60_000);
  return localVersUtc(veilleLocale(debut, fuseau), delai.heure, fuseau);
}

// Variables : champs du contact ou du rendez-vous.
export const CHAMPS_RAPPEL = ["prenom", "nom", "date_rdv", "heure_rdv", "date_heure_rdv", "titre_rdv", "texte"] as const;
export type ChampRappel = (typeof CHAMPS_RAPPEL)[number];

export const LIBELLE_CHAMP_RAPPEL: Record<ChampRappel, string> = {
  prenom: "Prénom du contact",
  nom: "Nom complet du contact",
  date_rdv: "Date du rendez-vous (ex. mercredi 24 décembre)",
  heure_rdv: "Heure du rendez-vous (ex. 09:30)",
  date_heure_rdv: "Date et heure du rendez-vous",
  titre_rdv: "Objet du rendez-vous",
  texte: "Texte identique pour tous",
};

export type CorrespondanceRappel = { champ: ChampRappel; defaut: string; texte?: string };
export type CorrespondancesRappel = Record<string, CorrespondanceRappel>;

function nettoyer(v: string | null | undefined, max = 250) {
  return (v ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

export function correspondanceRappelParDefaut(nom: string): CorrespondanceRappel {
  if (/prenom|first/.test(nom)) return { champ: "prenom", defaut: "cher client" };
  if (/heure|time|hour/.test(nom)) return { champ: "heure_rdv", defaut: "" };
  if (/date|jour|day/.test(nom)) return { champ: "date_rdv", defaut: "" };
  if (/objet|titre|motif|service/.test(nom)) return { champ: "titre_rdv", defaut: "votre rendez-vous" };
  if (/^nom$|name/.test(nom)) return { champ: "nom", defaut: "cher client" };
  return { champ: "texte", defaut: "", texte: "" };
}

export function validerCorrespondancesRappel(corps: string, entree: unknown): CorrespondancesRappel {
  const brutes = (entree && typeof entree === "object" ? entree : {}) as Record<string, unknown>;
  const r: CorrespondancesRappel = {};
  for (const nom of variablesDuCorps(corps)) {
    const b = (brutes[nom] ?? {}) as { champ?: unknown; defaut?: unknown; texte?: unknown };
    const champ = (CHAMPS_RAPPEL as readonly string[]).includes(String(b.champ)) ? (b.champ as ChampRappel) : null;
    if (!champ) throw new Error(`Variable {{${nom}}} : choisissez la valeur à utiliser.`);
    const defaut = nettoyer(typeof b.defaut === "string" ? b.defaut : "", 100);
    const texte = nettoyer(typeof b.texte === "string" ? b.texte : "", 250);
    if (champ === "texte" && !texte) throw new Error(`Variable {{${nom}}} : saisissez le texte à envoyer.`);
    if ((champ === "prenom" || champ === "nom") && !defaut) throw new Error(`Variable {{${nom}}} : indiquez une valeur par défaut si le nom est vide.`);
    r[nom] = champ === "texte" ? { champ, defaut: texte, texte } : { champ, defaut };
  }
  return r;
}

export type DonneesRappel = { nom: string | null; debut: Date; titre: string | null; fuseau: string };

export function valeursRappel(corps: string, correspondances: CorrespondancesRappel, d: DonneesRappel): Record<string, string> | null {
  const valeurs: Record<string, string> = {};
  const local = utcVersLocal(d.debut, d.fuseau);
  const dateLongue = new Intl.DateTimeFormat("fr-FR", { timeZone: d.fuseau, weekday: "long", day: "numeric", month: "long" }).format(d.debut);
  for (const nom of variablesDuCorps(corps)) {
    const c = correspondances[nom] ?? correspondanceRappelParDefaut(nom);
    let v = "";
    if (c.champ === "prenom") v = nettoyer(d.nom).split(" ")[0] ?? "";
    else if (c.champ === "nom") v = nettoyer(d.nom);
    else if (c.champ === "date_rdv") v = dateLongue;
    else if (c.champ === "heure_rdv") v = local.heure;
    else if (c.champ === "date_heure_rdv") v = formaterDateHeure(d.debut, d.fuseau);
    else if (c.champ === "titre_rdv") v = nettoyer(d.titre);
    else v = nettoyer(c.texte);
    if (!v) v = nettoyer(c.defaut);
    if (!v) return null;
    valeurs[nom] = v;
  }
  return valeurs;
}

export type StatutEnvoiAuto = "prevu" | "envoi" | "envoye" | "annule" | "echec" | "ignore";

export const LIBELLE_STATUT_ENVOI_AUTO: Record<StatutEnvoiAuto, string> = {
  prevu: "Prévu",
  envoi: "En cours d'envoi",
  envoye: "Envoyé",
  annule: "Annulé",
  echec: "Échec",
  ignore: "Non envoyé",
};
