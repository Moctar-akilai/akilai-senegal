import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { construireFacture, estimationProchaineFacture } from "@/lib/abonnements/factures-commun";
import { compterCommandesFacturables } from "@/lib/abonnements/factures";
import { metierFacture, validerOffre, type Offre } from "@/lib/abonnements/offres-commun";
import { estModule } from "@/lib/publication/modules";
import { etablissementsCommande, enregistrerReglagesCommande } from "@/lib/restaurant/commandes";
import { lireEtablissements } from "@/lib/restaurant/menu";
import { lireStatistiquesRestaurant } from "@/lib/restaurant/statistiques-serveur";
import { rubriquesVisibles } from "@/lib/dashboard/navigation";
import { MESSAGE_NUMERO_AUTRE_METIER } from "@/lib/commandes/metiers-commun";
import { BaseMemoire } from "./base-memoire";

const G = "11111111-1111-4111-8111-111111111111";
const offre = (famille: Offre["famille"]): Offre => ({ code: famille, nom: famille, famille, description: null, prix_mensuel_xof: 25000, prix_mensuel_eur: 49.99, prix_commande_xof: 300, prix_commande_eur: 0.83, actif: true, ordre: 1 });

// Même règle que la fonction SQL (migration 082), réduite au métier.
const rpcs = {
  commandes_facturables: (args: Record<string, unknown>, base: BaseMemoire) => ({
    data: base.table("restaurant_commandes").filter((c) => c.gestionnaire_id === args.p_gestionnaire && (args.p_metier === null || c.metier === args.p_metier)).map((c) => ({ commande_id: c.id, etablissement_id: c.etablissement_id })),
  }),
};

function deuxMetiers() {
  const base = new BaseMemoire({}, rpcs);
  const resto = base.inserer("restaurant_etablissements", { gestionnaire_id: G, nom: "Mon restaurant", position: 0 });
  const boutique = base.inserer("restaurant_etablissements", { gestionnaire_id: G, nom: "Ma boutique", position: 1, metier: "commerce" });
  const le = "2026-12-10T12:00:00.000Z";
  for (let i = 0; i < 2; i++) base.inserer("restaurant_commandes", { gestionnaire_id: G, etablissement_id: resto.id, statut: "terminee", total: 10, created_at: le });
  for (let i = 0; i < 5; i++) base.inserer("restaurant_commandes", { gestionnaire_id: G, etablissement_id: boutique.id, statut: "terminee", total: 100, created_at: le, metier: "commerce" });
  return base;
}

describe("facturation séparée par métier", () => {
  const debut = new Date("2026-12-01T00:00:00Z");
  const fin = new Date("2027-01-01T00:00:00Z");

  it("la formule Restaurant ne compte que les commandes du restaurant, la formule Commerce que celles de la boutique", async () => {
    const supabase = deuxMetiers().client();
    expect(await compterCommandesFacturables(supabase, G, debut, fin, metierFacture(offre("restaurant")))).toEqual([{ etablissement: "Mon restaurant", nombre: 2 }]);
    expect(await compterCommandesFacturables(supabase, G, debut, fin, metierFacture(offre("commerce")))).toEqual([{ etablissement: "Ma boutique", nombre: 5 }]);
  });

  it("part par commande : Restaurant et Commerce, jamais une formule Assistant", () => {
    expect(metierFacture(offre("assistant"))).toBeNull();
    expect(metierFacture(null)).toBeNull();
    const facture = (famille: Offre["famille"]) =>
      construireFacture({ offre: offre(famille), devise: "XOF", periode: "2027-01-01", commandes: [{ etablissement: "A", nombre: 3 }], regles: [], emetteur: null, client: { nom: "X", adresse: null, pays: null, email: null, type_client: null, numero_tva: null }, facturationActive: false }).total_ht;
    expect(facture("commerce")).toBe(25900);
    expect(facture("restaurant")).toBe(25900);
    expect(facture("assistant")).toBe(25000);
    expect(estimationProchaineFacture(offre("commerce"), "EUR", 10).commandes).toBe(8.3);
  });

  it("famille Commerce acceptée dans Formules et prix, famille inconnue refusée", () => {
    const v = { code: "Commerce", nom: "Commerce", prix_mensuel_eur: "49,99", prix_mensuel_xof: "25000", prix_commande_eur: "0,83", prix_commande_xof: "300" };
    expect(validerOffre({ ...v, famille: "commerce" })).toMatchObject({ ok: { famille: "commerce", prix_commande_xof: 300 } });
    expect(validerOffre({ ...v, famille: "hotel" })).toHaveProperty("erreur");
  });
});

describe("restaurant et boutique isolés", () => {
  it("les écrans et l'assistant du Restaurant ne voient jamais une boutique ni ses commandes", async () => {
    const supabase = deuxMetiers().client();
    expect((await lireEtablissements(supabase, G)).map((e) => e.nom)).toEqual(["Mon restaurant"]);
    expect((await etablissementsCommande(supabase, G)).map((e) => e.nom)).toEqual(["Mon restaurant"]);
    expect((await etablissementsCommande(supabase, G, "commerce")).map((e) => e.nom)).toEqual(["Ma boutique"]);
    const p = { courante: { debut: new Date("2026-12-08T00:00:00Z"), fin: new Date("2026-12-15T00:00:00Z") }, precedente: { debut: new Date("2026-12-01T00:00:00Z"), fin: new Date("2026-12-08T00:00:00Z") } };
    const s = await lireStatistiquesRestaurant(supabase, G, p as Parameters<typeof lireStatistiquesRestaurant>[2], "UTC");
    expect(JSON.stringify(s.actuelles)).not.toContain("500");
    expect(s.actuelles.recues).toBe(2);
  });

  it("numéro déjà pris par l'autre métier : message clair", async () => {
    const base = deuxMetiers();
    const client = base.client();
    const e = base.table("restaurant_etablissements")[0];
    e.id = "22222222-2222-4222-8222-222222222222";
    // Refus du déclencheur de la base.
    const de = client.from.bind(client);
    client.from = ((t: string) => {
      const q = de(t) as unknown as Record<string, unknown>;
      if (t === "restaurant_etablissements") q.update = () => ({ eq: () => ({ eq: async () => ({ error: { code: "23514" } }) }) });
      return q;
    }) as unknown as typeof client.from;
    await expect(
      enregistrerReglagesCommande(client, G, { etablissement_id: e.id, section: "commande", valeurs: { commandes_actives: false, modes: ["a_emporter"], preparation_minutes: 20, intervalle_retrait_minutes: 15, delai_acceptation_minutes: 10 } })
    ).rejects.toThrow(MESSAGE_NUMERO_AUTRE_METIER);
  });

  it("module Commerce reconnu : seule sa rubrique (C1) s'ajoute au menu", () => {
    expect(estModule("commerce")).toBe(true);
    expect(rubriquesVisibles(["commerce"], null).filter((r) => r.id !== "commerce")).toEqual(rubriquesVisibles([], null));
  });
});

describe("migration 082", () => {
  const sql = readFileSync("supabase/migration_082_socle_commerce.sql", "utf8");
  it("fonctions fermées au client et aucune donnée existante modifiée", () => {
    for (const f of ["restaurant_commandes_metier", "restaurant_etablissements_metier", "commandes_facturables", "figer_commandes_facturees"]) {
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${f}\\([^)]*\\) from public, anon, authenticated`));
    }
    expect(sql).not.toMatch(/^\s*(update|delete from) public\./m);
  });
});
