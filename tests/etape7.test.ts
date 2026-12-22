import { describe, expect, it } from "vitest";
import {
  calculerPeriodes,
  csv,
  libelleDelai,
  lignesSection,
  lirePeriode,
  normaliser,
  part,
  serieQuotidienne,
  variation,
} from "@/lib/statistiques/statistiques-commun";
import {
  deplacerReference,
  dureeMinutes,
  jourLocal,
  joursDeLaVue,
  lundiDe,
  origineRendezVous,
  parJour,
  plageDeLaVue,
  statutRendezVous,
  titreVue,
} from "@/lib/agenda/agenda-commun";
import { arriveeRubrique, liensVisibles, navigationActive, RUBRIQUES_DASHBOARD, rubriquesVisibles } from "@/lib/dashboard/navigation";
import { CATEGORIES_INTEGRATIONS } from "@/lib/integrations/fournisseurs";

// Refonte, étape 7 : Statistiques, Agenda, Intégrations, Paramètres.

describe("statistiques : périodes", () => {
  const maintenant = new Date("2026-12-22T15:30:00Z");

  it("7 jours = aujourd'hui et les 6 jours précédents, comparés aux 7 d'avant", () => {
    const p = calculerPeriodes("7j", maintenant, "Africa/Dakar");
    expect(p.courante.debut.toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(p.courante.fin).toEqual(maintenant);
    expect(p.precedente.debut.toISOString()).toBe("2026-12-09T00:00:00.000Z");
    expect(p.precedente.fin.toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(p.jours).toHaveLength(7);
    expect(p.jours[0]).toBe("2026-12-16");
    expect(p.jours[6]).toBe("2026-12-22");
  });

  it("30 jours dans le fuseau de Paris (minuit local)", () => {
    const p = calculerPeriodes("30j", maintenant, "Europe/Paris");
    expect(p.courante.debut.toISOString()).toBe("2026-11-22T23:00:00.000Z");
    expect(p.jours).toHaveLength(30);
  });

  it("mois en cours comparé au même nombre de jours du mois précédent", () => {
    const p = calculerPeriodes("mois", maintenant, "Africa/Dakar");
    expect(p.courante.debut.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(p.precedente.debut.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(p.precedente.fin.toISOString()).toBe("2026-11-22T15:30:00.000Z");
    expect(p.jours).toHaveLength(22);
  });

  it("mois précédent complet, comparé au mois d'avant ; passage d'année", () => {
    const p = calculerPeriodes("mois_precedent", new Date("2027-01-10T10:00:00Z"), "Africa/Dakar");
    expect(p.courante.debut.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(p.courante.fin.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(p.precedente.debut.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(p.jours).toHaveLength(31);
  });

  it("période inconnue → 30 jours", () => {
    expect(lirePeriode("n'importe")).toBe("30j");
    expect(lirePeriode("mois")).toBe("mois");
  });
});

describe("statistiques : calculs et affichage", () => {
  it("variation : pas de comparaison sans base", () => {
    expect(variation(10, 0)).toBeNull();
    expect(variation(null, 5)).toBeNull();
    expect(variation(15, 10)).toEqual({ sens: "hausse", pourcentage: 50 });
    expect(variation(5, 10)).toEqual({ sens: "baisse", pourcentage: 50 });
    expect(variation(10, 10)).toEqual({ sens: "stable", pourcentage: 0 });
  });

  it("part et délai", () => {
    expect(part(1, 0)).toBeNull();
    expect(part(4, 9)).toBe(44);
    expect(libelleDelai(null)).toBeNull();
    expect(libelleDelai(7)).toBe("7 s");
    expect(libelleDelai(600)).toBe("10 min");
    expect(libelleDelai(3 * 3600 + 5 * 60)).toBe("3 h 05");
  });

  it("série quotidienne : jours sans message à 0, jamais inventés", () => {
    expect(serieQuotidienne(["2026-12-20", "2026-12-21"], { "2026-12-21": 4 })).toEqual([
      { jour: "2026-12-20", valeur: 0 },
      { jour: "2026-12-21", valeur: 4 },
    ]);
  });

  it("normaliser : un résultat vide ne fait pas planter la page", () => {
    const n = normaliser(null);
    expect(n.messages.recus).toBe(0);
    expect(n.messages.delaiMoyenSecondes).toBeNull();
    expect(n.publications.vues).toBeNull();
    expect(n.publications.meilleures).toEqual([]);
    expect(n.credits).toEqual({});
  });

  it("CSV : BOM, point-virgule, formules neutralisées", () => {
    const sortie = csv(["Indicateur", "Valeur"], [["=SOMME(A1)", 3], ["Texte; avec point-virgule", -2]]);
    expect(sortie.startsWith("\uFEFF")).toBe(true);
    expect(sortie).toContain("'=SOMME(A1);3");
    expect(sortie).toContain('"Texte; avec point-virgule";-2');
  });

  it("export d'une section : période et période précédente", () => {
    const a = normaliser({ messages: { recus: 83, parCanal: { whatsapp: 61 } }, credits: { campagne: 24 } });
    const b = normaliser({ messages: { recus: 40, parCanal: { instagram: 2 } } });
    const m = lignesSection("messages", a, b);
    expect(m.entete).toEqual(["Indicateur", "Période", "Période précédente"]);
    expect(m.lignes).toContainEqual(["Messages reçus", 83, 40]);
    expect(m.lignes).toContainEqual(["Messages reçus : WhatsApp", 61, 0]);
    expect(m.lignes).toContainEqual(["Messages reçus : Instagram", 0, 2]);
    expect(lignesSection("credits", a, null).lignes).toEqual([["Campagnes", 24, null]]);
  });
});

describe("agenda", () => {
  it("semaine du lundi au dimanche, mois sur 6 semaines", () => {
    expect(lundiDe("2026-12-27")).toBe("2026-12-21");
    expect(joursDeLaVue("semaine", "2026-12-23")).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
    const mois = joursDeLaVue("mois", "2026-12-15");
    expect(mois).toHaveLength(42);
    expect(mois[0]).toBe("2026-11-30");
    expect(joursDeLaVue("liste", "2026-12-22")).toHaveLength(30);
  });

  it("plage chargée dans le fuseau de l'entreprise", () => {
    const p = plageDeLaVue("jour", "2026-12-22", "Europe/Paris");
    expect(p.debut.toISOString()).toBe("2026-12-21T23:00:00.000Z");
    expect(p.fin.toISOString()).toBe("2026-12-22T23:00:00.000Z");
  });

  it("navigation et titres", () => {
    expect(deplacerReference("mois", "2026-12-31", 1)).toBe("2027-01-01");
    expect(deplacerReference("semaine", "2026-12-22", -1)).toBe("2026-12-15");
    expect(titreVue("mois", "2026-12-22")).toBe("décembre 2026");
  });

  it("jour local : un rendez-vous à 23 h 30 UTC tombe le lendemain à Paris", () => {
    const e = { id: "1", titre: "RDV", debut: "2026-12-22T23:30:00Z", fin: "2026-12-23T00:00:00Z" };
    expect(jourLocal(e, "Africa/Dakar")).toBe("2026-12-22");
    expect(jourLocal(e, "Europe/Paris")).toBe("2026-12-23");
    expect([...parJour([e], "Europe/Paris").keys()]).toEqual(["2026-12-23"]);
    expect(dureeMinutes(e)).toBe(30);
    expect(dureeMinutes({ debut: "2026-12-22", fin: "2026-12-23" })).toBeNull();
  });

  it("origine et statut d'après la ligne rendez_vous", () => {
    expect(origineRendezVous(null)).toBe("google");
    expect(origineRendezVous({ source: "assistant" })).toBe("assistant");
    expect(origineRendezVous({ source: "dashboard" })).toBe("akilai");
    expect(statutRendezVous({ statut: "prevu", nb_deplacements: 0 })).toBe("confirme");
    expect(statutRendezVous({ statut: "prevu", nb_deplacements: 2 })).toBe("deplace");
    expect(statutRendezVous({ statut: "annule", nb_deplacements: 1 })).toBe("annule");
  });
});

describe("paramètres et intégrations : chemins des examinateurs", () => {
  const parametres = RUBRIQUES_DASHBOARD.find((r) => r.id === "parametres")!;

  it("« Paramètres » s'ouvre toujours sur /dashboard/parametres (Canaux et réseaux)", () => {
    expect(parametres.label).toBe("Paramètres");
    expect(arriveeRubrique(parametres)).toBe("/dashboard/parametres");
    for (const parcours of [null, "linkedin"] as const) {
      const r = rubriquesVisibles(["publication"], parcours).find((x) => x.id === "parametres")!;
      expect(arriveeRubrique(r)).toBe("/dashboard/parametres");
    }
    expect(parametres.liens.map((l) => l.label)).toEqual([
      "Profil de l'entreprise",
      "Mon compte",
      "Canaux et réseaux",
      "Réponses rapides",
      "Équipe",
      "Crédits et facturation",
      "Notifications",
      "Support",
    ]);
  });

  it("parcours LinkedIn : Mon compte et Canaux et réseaux seulement", () => {
    const liens = liensVisibles(["publication"], "linkedin").map((l) => l.href);
    expect(liens).toContain("/dashboard/parametres");
    expect(liens).toContain("/dashboard/parametres/compte");
    expect(liens).not.toContain("/dashboard/parametres/notifications");
    expect(liens).not.toContain("/dashboard/credits");
  });

  it("onglet Factures rattaché à Crédits et facturation", () => {
    expect(navigationActive(RUBRIQUES_DASHBOARD, "/dashboard/factures", null).href).toBe("/dashboard/credits");
    expect(navigationActive(RUBRIQUES_DASHBOARD, "/dashboard/parametres/compte", null).href).toBe("/dashboard/parametres/compte");
    expect(navigationActive(RUBRIQUES_DASHBOARD, "/dashboard/parametres", new URLSearchParams("pub=connecte")).href).toBe("/dashboard/parametres");
  });

  it("Intégrations reste au premier niveau ; carte Google Agenda avec OAuth inchangé", () => {
    const integrations = RUBRIQUES_DASHBOARD.find((r) => r.id === "integrations")!;
    expect(integrations.label).toBe("Intégrations");
    expect(arriveeRubrique(integrations)).toBe("/dashboard/integrations");
    const google = CATEGORIES_INTEGRATIONS.flatMap((c) => c.fournisseurs).find((f) => f.id === "google_calendar")!;
    expect(google.nom).toBe("Google Agenda");
    expect(google.urlAutorisation).toBe("/api/integrations/google-calendar/autoriser");
    for (const f of CATEGORIES_INTEGRATIONS.flatMap((c) => c.fournisseurs)) {
      if (f.id !== "crm_akilai") expect(f.description.length).toBeGreaterThan(10);
    }
  });
});
