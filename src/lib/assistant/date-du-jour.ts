import { FUSEAU_PAR_DEFAUT, utcVersLocal } from "@/lib/fuseau";

// ============================================================================
// Date et heure actuelles données à l'assistant à chaque génération, dans le
// fuseau de l'entreprise (parametres_compte.fuseau_horaire), avec des
// repères pour les 14 prochains jours : le modèle n'a aucune notion fiable
// de la date du jour (il répondait « demain mardi 10 octobre » un 15
// décembre). Les dates relatives (demain, mardi prochain…) se résolvent à
// partir de ces repères. Valable pour tous les canaux.
// ============================================================================

export type JourDeReference = { iso: string; libelle: string };

const FORMAT_JOUR = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });

// AAAA-MM-JJ décalée de n jours (calcul sur la date seule, sans fuseau).
function decaler(iso: string, n: number) {
  const [a, m, j] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j + n)).toISOString().slice(0, 10);
}

// « mardi 16 décembre 2026 » pour AAAA-MM-JJ.
export function libelleJour(iso: string) {
  const [a, m, j] = iso.split("-").map(Number);
  return FORMAT_JOUR.format(new Date(Date.UTC(a, m - 1, j)));
}

// Aujourd'hui puis les n − 1 jours suivants, dans le fuseau de l'entreprise.
export function joursDeReference(maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT, n = 14): JourDeReference[] {
  const aujourdhui = utcVersLocal(maintenant, fuseau).date;
  return Array.from({ length: n }, (_, i) => {
    const iso = decaler(aujourdhui, i);
    return { iso, libelle: libelleJour(iso) };
  });
}

// « Nous sommes le mardi 15 décembre 2026, il est 14 h 05 (fuseau Africa/Dakar). »
export function phraseDateActuelle(maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT) {
  const local = utcVersLocal(maintenant, fuseau);
  const [h, m] = local.heure.split(":");
  return `Nous sommes le ${libelleJour(local.date)}, il est ${Number(h)} h ${m} (fuseau ${fuseau}).`;
}

export function contexteDateActuelle(maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT) {
  const jours = joursDeReference(maintenant, fuseau);
  const reperes = jours.map((j, i) => `- ${i === 0 ? "aujourd'hui : " : i === 1 ? "demain : " : i === 2 ? "après-demain : " : ""}${j.libelle} = ${j.iso}`);
  return [
    `Date et heure actuelles : ${phraseDateActuelle(maintenant, fuseau)} Toutes les heures que tu donnes ou reçois sont dans ce fuseau.`,
    "Calcule TOUJOURS les dates relatives (aujourd'hui, demain, après-demain, lundi, mardi prochain, la semaine prochaine, ce week-end…) à partir de cette date, avec ces repères :",
    ...reperes,
    "« Mardi prochain » (ou tout autre jour) désigne le prochain jour de ce nom après aujourd'hui. Ne propose ni n'accepte jamais une date ou une heure déjà passée. Si la date voulue par le client est ambiguë, demande-lui de préciser. Quand tu annonces une date au client, donne le jour de la semaine, le jour et le mois tels qu'ils figurent dans ces repères.",
  ].join("\n");
}
