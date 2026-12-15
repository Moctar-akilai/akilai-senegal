import { FUSEAU_PAR_DEFAUT, localVersUtc, utcVersLocal } from "@/lib/fuseau";
import type { EvenementGoogle } from "@/lib/integrations/google-calendar";

// Calculs de créneaux communs à l'assistant (outils-rendezvous.ts) et à
// l'agenda du dashboard. Les dates et heures saisies sont dans le fuseau de
// l'entreprise (parametres_compte.fuseau_horaire) : on les convertit en
// instant UTC. Null si la date ou l'heure est invalide.
export function versISO(date: string, heure: string, fuseau: string = FUSEAU_PAR_DEFAUT): string | null {
  const hhmm = normaliserHeure(heure);
  const instant = hhmm ? localVersUtc(date.trim(), hhmm, fuseau) : null;
  return instant ? instant.toISOString() : null;
}

// « 9:00 », « 9h », « 09h30 », « 15:00:00 » → « HH:MM » ; null sinon.
export function normaliserHeure(heure: string): string | null {
  const m = /^\s*(\d{1,2})\s*(?:[:h]\s*(\d{2})?)?(?::\d{2})?\s*$/i.exec(heure);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

// Bornes UTC d'une journée locale de l'entreprise.
export function bornesJourLocal(date: string, fuseau: string = FUSEAU_PAR_DEFAUT): { debut: string; fin: string } | null {
  const debut = localVersUtc(date, "00:00", fuseau);
  const lendemain = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1))
        .toISOString()
        .slice(0, 10)
    : null;
  const fin = lendemain ? localVersUtc(lendemain, "00:00", fuseau) : null;
  if (!debut || !fin) return null;
  return { debut: debut.toISOString(), fin: fin.toISOString() };
}

export function minutesDepuisMinuit(heureHHMM: string): number {
  const [h, m] = heureHHMM.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatMinutesEnHeure(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Cherche, dans les événements déjà connus du jour, des créneaux libres de
// la durée demandée entre 08h et 19h, triés par proximité avec l'heure
// initialement souhaitée (les 3 plus proches).
export function creneauxLibresProches(
  evenementsJour: EvenementGoogle[],
  dureeMinutes: number,
  heureSouhaiteeMinutes: number,
  fuseau: string = FUSEAU_PAR_DEFAUT
): string[] {
  const OUVERTURE = 8 * 60;
  const FERMETURE = 19 * 60;
  // Heures des événements ramenées dans le fuseau de l'entreprise (Google
  // renvoie l'heure avec le décalage de l'agenda, pas forcément le nôtre).
  const occupes = evenementsJour
    .filter((e) => e.debut.includes("T")) // ignore les événements "journée entière"
    .map((e): [number, number] => [
      minutesDepuisMinuit(utcVersLocal(e.debut, fuseau).heure),
      minutesDepuisMinuit(utcVersLocal(e.fin, fuseau).heure) || 24 * 60,
    ]);

  const libres: number[] = [];
  for (let debut = OUVERTURE; debut + dureeMinutes <= FERMETURE; debut += 30) {
    const fin = debut + dureeMinutes;
    if (!occupes.some(([od, of_]) => debut < of_ && fin > od)) libres.push(debut);
  }

  return libres
    .sort((a, b) => Math.abs(a - heureSouhaiteeMinutes) - Math.abs(b - heureSouhaiteeMinutes))
    .slice(0, 3)
    .sort((a, b) => a - b)
    .map(formatMinutesEnHeure);
}

// Le créneau [debut, fin[ chevauche-t-il un des événements (hors celui qu'on
// déplace) ?
export function chevauche(evenements: EvenementGoogle[], debutISO: string, finISO: string, ignorerId?: string): boolean {
  const debut = new Date(debutISO).getTime();
  const fin = new Date(finISO).getTime();
  return evenements.some(
    (e) => e.id !== ignorerId && e.debut.includes("T") && debut < new Date(e.fin).getTime() && fin > new Date(e.debut).getTime()
  );
}
