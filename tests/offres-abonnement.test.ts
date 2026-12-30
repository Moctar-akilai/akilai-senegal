import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { formaterPrix, mensuelEnXof, mrrXof, prixCommande, prixMensuel, validerOffre, XOF_PAR_EUR, type Offre } from "@/lib/abonnements/offres-commun";
import { regleTvaApplicable, validerEmetteur, validerRegleTva, type RegleTva } from "@/lib/abonnements/fiscalite-commun";

const OFFRES: Offre[] = [
  { code: "Essentiel", nom: "Essentiel", famille: "assistant", description: null, prix_mensuel_xof: 15000, prix_mensuel_eur: null, prix_commande_xof: 0, prix_commande_eur: 0, actif: true, ordre: 10 },
  { code: "Croissance", nom: "Croissance", famille: "assistant", description: null, prix_mensuel_xof: 20000, prix_mensuel_eur: null, prix_commande_xof: 0, prix_commande_eur: 0, actif: true, ordre: 20 },
  { code: "Pro", nom: "Pro", famille: "assistant", description: null, prix_mensuel_xof: 30000, prix_mensuel_eur: null, prix_commande_xof: 0, prix_commande_eur: 0, actif: true, ordre: 30 },
  { code: "Restaurant", nom: "Restaurant", famille: "restaurant", description: null, prix_mensuel_xof: 25000, prix_mensuel_eur: 49.99, prix_commande_xof: 300, prix_commande_eur: 0.83, actif: true, ordre: 40 },
];

describe("formules d'abonnement", () => {
  it("MRR inchangé pour les comptes actuels (F CFA) : même résultat que l'ancienne grille codée en dur", () => {
    const comptes = [{ plan: "Essentiel" }, { plan: "Essentiel" }, { plan: "Croissance" }, { plan: "Pro" }, { plan: "Inconnu" }];
    const ancienneGrille: Record<string, number> = { Essentiel: 15000, Croissance: 20000, Pro: 30000 };
    expect(mrrXof(comptes, OFFRES)).toBe(comptes.reduce((t, c) => t + (ancienneGrille[c.plan] ?? 0), 0));
  });

  it("compte facturé en euros : prix en euros converti en F CFA pour le MRR ; formule sans prix en euros → prix F CFA", () => {
    expect(mensuelEnXof(OFFRES[3], "EUR")).toBeCloseTo(49.99 * XOF_PAR_EUR, 6);
    expect(mensuelEnXof(OFFRES[0], "EUR")).toBe(15000);
    expect(mrrXof([{ plan: "Restaurant", devise_facturation: "EUR" }, { plan: "Restaurant", devise_facturation: "XOF" }], OFFRES)).toBe(Math.round(49.99 * XOF_PAR_EUR + 25000));
  });

  it("prix par devise et affichage HT", () => {
    expect(prixMensuel(OFFRES[3], "EUR")).toBe(49.99);
    expect(prixCommande(OFFRES[3], "XOF")).toBe(300);
    expect(prixMensuel(OFFRES[1], "EUR")).toBeNull();
    expect(formaterPrix(49.99, "EUR")).toMatch(/^49,99\s€ HT$/);
    expect(formaterPrix(25000, "XOF")).toMatch(/^25\s000 F CFA HT$/);
  });

  it("validation d'une formule du backoffice", () => {
    expect(validerOffre({ code: "Restaurant", nom: "Restaurant", famille: "restaurant", prix_mensuel_eur: "49,99", prix_mensuel_xof: "25 000", prix_commande_eur: "0,83", prix_commande_xof: "300" })).toMatchObject({
      ok: { prix_mensuel_eur: 49.99, prix_mensuel_xof: 25000, prix_commande_eur: 0.83, prix_commande_xof: 300 },
    });
    expect(validerOffre({ code: "X1", nom: "Sans prix", famille: "assistant" })).toHaveProperty("erreur");
    expect(validerOffre({ code: "Pro", nom: "Pro", famille: "autre", prix_mensuel_xof: 1 })).toHaveProperty("erreur");
    expect(validerOffre({ code: "Pro", nom: "Pro", famille: "assistant", prix_mensuel_xof: "-3" })).toHaveProperty("erreur");
  });
});

describe("règles de TVA (aucune valeur fiscale dans le code)", () => {
  const r = (pays: string, type_client: RegleTva["type_client"], libelle: string, extra: Partial<RegleTva> = {}): RegleTva => ({ pays, type_client, libelle, taux: 0, autoliquidation: false, exige_numero_tva: false, mention: "", actif: true, ...extra });
  const regles = [
    r("SN", "*", "Sénégal"),
    r("UE", "professionnel", "UE pro autoliquidation", { autoliquidation: true, exige_numero_tva: true, mention: "Autoliquidation" }),
    r("UE", "*", "UE défaut"),
    r("*", "*", "Défaut"),
  ];

  it("la règle la plus précise l'emporte", () => {
    expect(regleTvaApplicable(regles, "SN", "professionnel", null)?.libelle).toBe("Sénégal");
    expect(regleTvaApplicable(regles, "FR", "professionnel", "FR12345678901")?.libelle).toBe("UE pro autoliquidation");
    expect(regleTvaApplicable(regles, "FR", "professionnel", null)?.libelle).toBe("UE défaut");
    expect(regleTvaApplicable(regles, "FR", "particulier", null)?.libelle).toBe("UE défaut");
    expect(regleTvaApplicable(regles, "CI", null, null)?.libelle).toBe("Défaut");
    expect(regleTvaApplicable([], "SN", "professionnel", null)).toBeNull();
  });

  it("validation : autoliquidation à 0 % avec mention, pays codé", () => {
    expect(validerRegleTva({ pays: "ue", type_client: "professionnel", libelle: "x", taux: "0", autoliquidation: true, mention: "Autoliquidation" })).toMatchObject({ ok: { pays: "UE" } });
    expect(validerRegleTva({ pays: "UE", type_client: "professionnel", libelle: "x", taux: "5", autoliquidation: true, mention: "m" })).toHaveProperty("erreur");
    expect(validerRegleTva({ pays: "UE", type_client: "professionnel", libelle: "x", taux: "0", autoliquidation: true })).toHaveProperty("erreur");
    expect(validerRegleTva({ pays: "France", type_client: "*", libelle: "x", taux: "0" })).toHaveProperty("erreur");
  });

  it("émetteur : identifiants libres (NINEA, RCCM), lignes vides ignorées", () => {
    const v = validerEmetteur({ raison_sociale: "NEOSEN GROUP SAS", pays: "sn", identifiants: [{ libelle: "NINEA", valeur: "" }, { libelle: "", valeur: "" }] });
    expect(v).toMatchObject({ ok: { pays: "SN", identifiants: [{ libelle: "NINEA", valeur: "" }] } });
    expect(validerEmetteur({ raison_sociale: "", pays: "SN" })).toHaveProperty("erreur");
  });

  it("migration 078 : tables du backoffice fermées aux clients, plan relié aux formules, sans taux de TVA", () => {
    const sql = readFileSync("supabase/migration_078_offres_abonnement.sql", "utf8");
    for (const t of ["offres_abonnement", "emetteur_facturation", "regles_tva"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security`);
      expect(sql).toContain(`revoke all on public.${t} from anon, authenticated`);
    }
    expect(sql).toMatch(/foreign key \(plan\) references public\.offres_abonnement \(code\)/);
    expect(sql).not.toMatch(/insert into public\.regles_tva/);
  });

  it("plus aucun prix de formule codé en dur dans le code", () => {
    const fichiers = ["src/app/admin/page.tsx", "src/app/admin/crm/page.tsx", "src/app/admin/facturation/page.tsx", "src/app/admin/clients/page.tsx"];
    for (const f of fichiers) expect(readFileSync(f, "utf8")).not.toMatch(/PRIX_PLANS|15000|20000|30000/);
  });
});
