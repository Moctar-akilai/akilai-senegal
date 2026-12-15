import { describe, expect, it } from "vitest";
import { bornesJourLocal, creneauxLibresProches, versISO } from "@/lib/assistant/outils-rendezvous";

// ============================================================================
// Outil de prise de rendez-vous de l'assistant : les dates et heures données
// par le client sont dans le fuseau de l'entreprise
// (parametres_compte.fuseau_horaire), plus en UTC.
// ============================================================================

describe("Rendez-vous de l'assistant : fuseau de l'entreprise", () => {
  it("Dakar : l'heure locale est l'heure UTC", () => {
    expect(versISO("2026-12-24", "18:00", "Africa/Dakar")).toBe("2026-12-24T18:00:00.000Z");
  });

  it("Paris en hiver : 10:00 locales = 09:00 UTC", () => {
    expect(versISO("2026-12-24", "10:00", "Europe/Paris")).toBe("2026-12-24T09:00:00.000Z");
  });

  it("Paris en été : 10:00 locales = 08:00 UTC", () => {
    expect(versISO("2026-07-14", "10:00", "Europe/Paris")).toBe("2026-07-14T08:00:00.000Z");
  });

  it("date ou heure invalide : null", () => {
    expect(versISO("2026-13-01", "10:00", "Europe/Paris")).toBeNull();
    expect(versISO("2026-12-24", "25:00", "Europe/Paris")).toBeNull();
  });

  it("bornes de la journée locale à Paris", () => {
    expect(bornesJourLocal("2026-12-24", "Europe/Paris")).toEqual({
      debut: "2026-12-23T23:00:00.000Z",
      fin: "2026-12-24T23:00:00.000Z",
    });
  });

  it("créneaux libres calculés en heure de Paris", () => {
    // Événement 09:00–10:00 UTC = 10:00–11:00 à Paris (hiver).
    const evenements = [
      { id: "e1", titre: "Occupé", description: null, debut: "2026-12-24T09:00:00Z", fin: "2026-12-24T10:00:00Z" },
    ] as unknown as Parameters<typeof creneauxLibresProches>[0];
    const creneaux = creneauxLibresProches(evenements, 60, 10 * 60, "Europe/Paris");
    expect(creneaux).not.toContain("10:00");
    expect(creneaux).toContain("09:00");
    expect(creneaux).toContain("11:00");
  });
});
