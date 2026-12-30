import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  ACTIONS_BLOQUEES_RESTRICTION,
  alerteSuspensionDue,
  bornesMois,
  construireFacture,
  decalerPeriode,
  emissionPossible,
  estimationProchaineFacture,
  etapeDue,
  lignesAvoir,
  MESSAGE_COMMANDES_SUSPENDUES,
  MOTIF_FACTURATION_INACTIVE,
  MOTIF_TEST,
  debutCommandes,
  periodeCourante,
  prorataPremierMois,
  restrictionCompte,
  texteBandeau,
  texteRelance,
  type FactureSuivie,
} from "@/lib/abonnements/factures-commun";
import type { Offre } from "@/lib/abonnements/offres-commun";
import type { Emetteur, RegleTva } from "@/lib/abonnements/fiscalite-commun";
import { genererPdfFacture } from "@/lib/abonnements/pdf-facture";
import { rubriquesVisibles } from "@/lib/dashboard/navigation";

const RESTAURANT: Offre = { code: "Restaurant", nom: "Restaurant", famille: "restaurant", description: null, prix_mensuel_xof: 25000, prix_mensuel_eur: 49.99, prix_commande_xof: 300, prix_commande_eur: 0.83, actif: true, ordre: 40 };
const EMETTEUR_VIDE: Emetteur = { raison_sociale: "NEOSEN GROUP SAS", forme_juridique: "SAS", adresse: "Dakar", pays: "SN", identifiants: [{ libelle: "NINEA", valeur: "" }, { libelle: "RCCM", valeur: "" }], email: "", telephone: "", conditions_paiement: "", mentions_pied: "" };
const EMETTEUR: Emetteur = { ...EMETTEUR_VIDE, identifiants: [{ libelle: "NINEA", valeur: "123" }, { libelle: "RCCM", valeur: "SN-DKR-1" }] };
// Règle fictive pour le test : aucune valeur fiscale n'est fournie par le code.
const REGLE_TEST: RegleTva = { pays: "FR", type_client: "professionnel", libelle: "Règle de test", taux: 10, autoliquidation: false, exige_numero_tva: false, mention: "Mention de test", actif: true };
const CLIENT = { nom: "AkilAI Burger", adresse: "1 rue du Test, Toulouse", pays: "FR", email: null, type_client: "professionnel" as const, numero_tva: null };

describe("facture du mois", () => {
  it("abonnement du mois + commandes du mois écoulé, une ligne par établissement, TVA de la règle", () => {
    const f = construireFacture({
      offre: RESTAURANT,
      devise: "EUR",
      periode: "2027-01-01",
      commandes: [
        { etablissement: "Toulouse Capitole", nombre: 12 },
        { etablissement: "Paris Barbès", nombre: 5 },
      ],
      regles: [REGLE_TEST],
      emetteur: EMETTEUR,
      client: CLIENT,
      facturationActive: true,
    });
    expect(f.lignes.map((l) => l.libelle)).toEqual([
      "Abonnement Restaurant – janvier 2027",
      "Commandes prises via AkilAI – Toulouse Capitole – décembre 2026",
      "Commandes prises via AkilAI – Paris Barbès – décembre 2026",
    ]);
    expect(f.total_ht).toBeCloseTo(49.99 + 17 * 0.83, 2);
    expect(f.montant_tva).toBeCloseTo(Math.round((49.99 + 14.11) * 10) / 100, 2);
    expect(f.total_ttc).toBeCloseTo(f.total_ht + f.montant_tva, 2);
    expect(f.motifs).toEqual([]);
    expect(emissionPossible(f.motifs, false)).toBe(true);
  });

  it("F CFA : montants entiers", () => {
    const f = construireFacture({ offre: RESTAURANT, devise: "XOF", periode: "2027-01-01", commandes: [{ etablissement: "Dakar", nombre: 7 }], regles: [{ ...REGLE_TEST, pays: "SN", taux: 18 }], emetteur: EMETTEUR, client: { ...CLIENT, pays: "SN" }, facturationActive: true });
    expect(f.total_ht).toBe(25000 + 2100);
    expect(f.montant_tva).toBe(Math.round(27100 * 0.18));
  });

  it("mentions et TVA non remplies : brouillon (motifs listés), jamais bloqué", () => {
    const f = construireFacture({ offre: RESTAURANT, devise: "EUR", periode: "2027-01-01", commandes: [], regles: [], emetteur: EMETTEUR_VIDE, client: { ...CLIENT, adresse: null }, facturationActive: false });
    expect(f.lignes).toHaveLength(1);
    expect(f.motifs).toEqual(
      expect.arrayContaining([
        "NINEA de l'émetteur non renseigné",
        "RCCM de l'émetteur non renseigné",
        "Adresse de facturation du client manquante (fiche client)",
        "Aucune règle de TVA ne s'applique à ce client (Mentions légales et TVA)",
        MOTIF_FACTURATION_INACTIVE,
      ])
    );
    expect(emissionPossible(f.motifs, true)).toBe(false);
    expect(emissionPossible([MOTIF_FACTURATION_INACTIVE], true)).toBe(true);
    expect(emissionPossible([MOTIF_FACTURATION_INACTIVE], false)).toBe(false);
  });

  it("formule sans prix dans la devise : brouillon", () => {
    const essentiel: Offre = { ...RESTAURANT, code: "Essentiel", nom: "Essentiel", famille: "assistant", prix_mensuel_eur: null, prix_commande_eur: 0 };
    const f = construireFacture({ offre: essentiel, devise: "EUR", periode: "2027-01-01", commandes: [{ etablissement: "x", nombre: 3 }], regles: [REGLE_TEST], emetteur: EMETTEUR, client: CLIENT, facturationActive: true });
    expect(f.lignes).toHaveLength(0);
    expect(f.motifs).toContain("La formule Essentiel n'a pas de prix en euros");
  });

  it("avoir : mêmes lignes en négatif", () => {
    expect(lignesAvoir([{ libelle: "a", quantite: 2, prix_unitaire: 1, montant: 2 }])).toEqual([{ libelle: "a", quantite: -2, prix_unitaire: 1, montant: -2 }]);
  });

  it("mois dans le fuseau du compte (Paris : le 1er janvier à 00:30 est déjà en janvier)", () => {
    expect(periodeCourante(new Date("2026-12-31T23:30:00Z"), "Europe/Paris")).toBe("2027-01-01");
    expect(periodeCourante(new Date("2026-12-31T23:30:00Z"), "Africa/Dakar")).toBe("2026-12-01");
    expect(decalerPeriode("2027-01-01", -1)).toBe("2026-12-01");
    const { debut, fin } = bornesMois("2026-12-01", "Europe/Paris");
    expect(debut.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(fin.toISOString()).toBe("2026-12-31T23:00:00.000Z");
  });

  it("estimation de la prochaine facture", () => {
    expect(estimationProchaineFacture(RESTAURANT, "EUR", 10)).toEqual({ abonnement: 49.99, commandes: 8.3, total: 58.29 });
  });
});

describe("prorata du premier mois et brouillon de test", () => {
  it("activation le 25 janvier (Paris) : abonnement du 25 au 31 janvier au prorata, puis mois plein", () => {
    const p = prorataPremierMois("2027-01-01", "2027-01-25T09:00:00Z", "Europe/Paris");
    expect(p).toEqual({ du: 25, au: 31, fraction: 7 / 31 });
    const f = construireFacture({ offre: RESTAURANT, devise: "EUR", periode: "2027-01-01", commandes: [], regles: [REGLE_TEST], emetteur: EMETTEUR, client: CLIENT, facturationActive: true, prorata: p });
    expect(f.lignes[0].libelle).toBe("Abonnement Restaurant du 25 au 31 janvier 2027 (prorata)");
    expect(f.lignes[0].montant).toBe(Math.round(49.99 * 7 / 31 * 100) / 100);
    expect(prorataPremierMois("2027-02-01", "2027-01-25T09:00:00Z", "Europe/Paris")).toBeNull();
    expect(prorataPremierMois("2027-01-01", "2027-01-01T08:00:00Z", "Europe/Paris")).toBeNull();
    expect(prorataPremierMois("2027-01-01", null, "Europe/Paris")).toBeNull();
    // Activée le 31 décembre à 23 h 30 UTC = 1er janvier à Paris : mois plein.
    expect(prorataPremierMois("2027-01-01", "2026-12-31T23:30:00Z", "Europe/Paris")).toBeNull();
  });

  it("F CFA : prorata arrondi au franc ; commandes comptées depuis l'activation", () => {
    const f = construireFacture({ offre: RESTAURANT, devise: "XOF", periode: "2027-01-01", commandes: [], regles: [{ ...REGLE_TEST, pays: "SN" }], emetteur: EMETTEUR, client: { ...CLIENT, pays: "SN" }, facturationActive: true, prorata: prorataPremierMois("2027-01-01", "2027-01-25T09:00:00Z", "Africa/Dakar") });
    expect(f.lignes[0].montant).toBe(Math.round(25000 * 7 / 31));
    const debut = new Date("2026-12-01T00:00:00Z");
    expect(debutCommandes(debut, "2026-12-10T00:00:00Z").toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(debutCommandes(debut, "2026-11-10T00:00:00Z")).toBe(debut);
  });

  it("brouillon de test : marqué TEST, jamais émissible, jamais visible par le client", () => {
    const f = construireFacture({ offre: RESTAURANT, devise: "EUR", periode: "2027-01-01", commandes: [], regles: [REGLE_TEST], emetteur: EMETTEUR, client: CLIENT, facturationActive: true, test: true });
    expect(f.motifs[0]).toBe(MOTIF_TEST);
    expect(emissionPossible(f.motifs, true)).toBe(false);
    const sql = readFileSync("supabase/migration_080_factures_test_prorata.sql", "utf8");
    expect(sql).toMatch(/statut = 'brouillon' and not test for update/);
    expect(sql).toMatch(/statut <> 'brouillon' and not test\)/);
    expect(sql).toMatch(/prorata_premier_mois boolean not null default true/);
  });
});

describe("relances et restriction progressive", () => {
  const base = (jours: number, extra: Partial<FactureSuivie> = {}): FactureSuivie => ({
    statut: "emise",
    type: "facture",
    echeance_le: new Date(Date.UTC(2027, 0, 1) - jours * 86_400_000).toISOString(),
    relances: { j0: "x" },
    alerte_suspension_le: null,
    suspension_suspendue_le: null,
    ...extra,
  });
  const maintenant = new Date(Date.UTC(2027, 0, 1, 12));

  it("J0, J+3, J+7, J+10, J+15, J+30 dans l'ordre, une fois chacune", () => {
    expect(etapeDue(base(0), maintenant)).toBeNull();
    expect(etapeDue(base(3), maintenant)).toBe("j3");
    expect(etapeDue(base(5, { relances: { j0: "x", j3: "x" } }), maintenant)).toBeNull();
    expect(etapeDue(base(7, { relances: { j0: "x", j3: "x" } }), maintenant)).toBe("j7");
    expect(etapeDue(base(10), maintenant)).toBe("j10");
    expect(etapeDue(base(15), maintenant)).toBe("j15");
    expect(etapeDue(base(30), maintenant)).toBe("j30");
    expect(etapeDue(base(31, { statut: "payee" }), maintenant)).toBeNull();
  });

  it("niveaux : bandeau J+10, campagnes et publications J+15, commandes J+30 ; rien si les relances sont désactivées", () => {
    expect(restrictionCompte([base(9)], maintenant, true)).toBe("aucune");
    expect(restrictionCompte([base(10)], maintenant, true)).toBe("bandeau");
    expect(restrictionCompte([base(15)], maintenant, true)).toBe("publications");
    expect(restrictionCompte([base(30)], maintenant, true)).toBe("commandes");
    expect(restrictionCompte([base(45)], maintenant, false)).toBe("aucune");
    expect(restrictionCompte([base(30, { statut: "payee" })], maintenant, true)).toBe("aucune");
  });

  it("« Suspendre la suspension » : pas de coupure des commandes ni de relance J+30, J+15 maintenu", () => {
    const f = base(40, { suspension_suspendue_le: "x", relances: { j0: "x", j15: "x" } });
    expect(restrictionCompte([f], maintenant, true)).toBe("publications");
    expect(etapeDue(f, maintenant)).toBeNull();
  });

  it("alerte à l'administrateur 3 jours avant la suspension, une fois", () => {
    expect(alerteSuspensionDue(base(26), maintenant)).toBe(false);
    expect(alerteSuspensionDue(base(27), maintenant)).toBe(true);
    expect(alerteSuspensionDue(base(28, { alerte_suspension_le: "x" }), maintenant)).toBe(false);
    expect(alerteSuspensionDue(base(28, { suspension_suspendue_le: "x" }), maintenant)).toBe(false);
  });

  it("textes : vocabulaire neutre ; message au client final à la première personne, sans tutoiement ni vouvoiement", () => {
    for (const e of ["j0", "j3", "j7", "j10", "j15", "j30"] as const) {
      const t = texteRelance(e, "AK-2027-000001", "58,29 €");
      expect(`${t.titre} ${t.message}`).not.toMatch(/commerçant/i);
    }
    expect(texteRelance("j30", "AK-2027-000001", "1 €").message).toMatch(/commandes en cours, leur suivi et les remboursements continuent/);
    expect(MESSAGE_COMMANDES_SUSPENDUES).toMatch(/^Désolé, je /);
    expect(MESSAGE_COMMANDES_SUSPENDUES).not.toMatch(/\b(vous|votre|tu|ton|ta)\b/i);
    expect(texteBandeau("aucune")).toBeNull();
  });

  it("J+15 : seules les nouvelles campagnes et publications sont refusées", () => {
    expect(ACTIONS_BLOQUEES_RESTRICTION.has("campagne.confirmer")).toBe(true);
    expect(ACTIONS_BLOQUEES_RESTRICTION.has("publication.publierMaintenant")).toBe(true);
    for (const a of ["campagne.pause", "campagne.annuler", "publication.annuler", "restaurant.commande.accepter", "restaurant.commande.remboursee"]) expect(ACTIONS_BLOQUEES_RESTRICTION.has(a)).toBe(false);
  });
});

describe("PDF et écrans", () => {
  it("PDF d'une facture et d'un brouillon (caractères hors jeu remplacés)", async () => {
    const donnees = {
      type: "facture" as const,
      numero: "AK-2027-000001",
      periode: "2027-01-01",
      devise: "EUR" as const,
      lignes: [{ libelle: "Abonnement Restaurant – janvier 2027 🍔", quantite: 1, prix_unitaire: 49.99, montant: 49.99 }],
      total_ht: 49.99,
      montant_tva: 0,
      total_ttc: 49.99,
      regle_tva: REGLE_TEST,
      emetteur: EMETTEUR,
      client: CLIENT,
      emise_le: "2027-01-01T00:07:00Z",
      echeance_le: "2027-01-01T00:07:00Z",
    };
    const pdf = await genererPdfFacture(donnees, { brouillon: false });
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    const brouillon = await genererPdfFacture({ ...donnees, numero: null }, { brouillon: true });
    expect(brouillon.length).toBeGreaterThan(500);
  });

  it("« Abonnement » dans Paramètres, jamais pour les comptes d'examen", () => {
    const liens = (ancien: boolean, parcours: "linkedin" | null = null) => rubriquesVisibles([], parcours, ancien).flatMap((r) => r.liens.map((l) => l.href));
    expect(liens(false)).toContain("/dashboard/parametres/abonnement");
    expect(liens(true)).not.toContain("/dashboard/parametres/abonnement");
    expect(liens(false, "linkedin")).not.toContain("/dashboard/parametres/abonnement");
    expect(liens(false)).toContain("/dashboard/parametres");
  });

  it("migration 079 : numérotation continue en base, facture émise définitive, brouillons invisibles au client", () => {
    const sql = readFileSync("supabase/migration_079_factures_abonnement.sql", "utf8");
    expect(sql).toMatch(/'AK-' \|\| v_annee \|\| '-' \|\| lpad\(v_n::text, 6, '0'\)/);
    expect(sql).toMatch(/Une facture émise est définitive : faites un avoir/);
    expect(sql).toMatch(/using \(gestionnaire_id = auth\.uid\(\) and statut <> 'brouillon'\)/);
    expect(sql).toMatch(/relances_actives boolean not null default false/);
    expect(sql).toMatch(/facturation_active boolean not null default false/);
    for (const f of ["emettre_facture_abonnement", "commandes_facturables", "figer_commandes_facturees", "comptes_a_facturer"]) expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${f}\\([^)]*\\) from public, anon, authenticated`));
    expect(sql).not.toMatch(/insert into public\.regles_tva/);
  });
});
