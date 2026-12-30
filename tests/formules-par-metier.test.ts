import { describe, expect, it } from "vitest";
import { emettreFacture, preparerBrouillon } from "@/lib/abonnements/factures";
import { refusFormuleEnPlus, type Offre } from "@/lib/abonnements/offres-commun";
import { traiterActionOffres } from "@/lib/admin/actions-offres";
import { BaseMemoire, type Rpc } from "./base-memoire";

// Un compte avec deux métiers : une formule par métier, une seule facture.
const G = "00000000-0000-4000-8000-000000000001";
const offre = (code: string, famille: Offre["famille"], fixe: number, part: number): Offre => ({ code, nom: code, famille, description: null, prix_mensuel_xof: fixe, prix_mensuel_eur: null, prix_commande_xof: part, prix_commande_eur: 0, actif: true, ordre: 0 });

const facturables = (b: BaseMemoire, a: Record<string, unknown>) =>
  b.table("restaurant_commandes").filter((c) => c.gestionnaire_id === a.p_gestionnaire && (a.p_metier === null || c.metier === a.p_metier) && (c.acceptee_le as string) >= (a.p_debut as string) && (c.acceptee_le as string) < (a.p_fin as string) && !b.table("commandes_facturees").some((f) => f.commande_id === c.id));

function compte(o: { plan?: string; enPlus?: { code: string; famille: string; le: string }[]; activeLe?: string; active?: boolean } = {}) {
  const rpcs: Record<string, Rpc> = {
    commandes_facturables: (a, b) => ({ data: facturables(b, a).map((c) => ({ commande_id: c.id, etablissement_id: c.etablissement_id })), error: null }),
    figer_commandes_facturees: (a, b) => {
      for (const c of facturables(b, { ...a, p_gestionnaire: G })) b.inserer("commandes_facturees", { commande_id: c.id, facture_id: a.p_facture });
      const lignes = b.table("commandes_facturees").filter((f) => f.facture_id === a.p_facture).map((f) => b.table("restaurant_commandes").find((c) => c.id === f.commande_id)!).filter((c) => a.p_metier === null || c.metier === a.p_metier);
      return { data: lignes.map((c) => ({ etablissement_id: c.etablissement_id, nombre: 1 })), error: null };
    },
    emettre_facture_abonnement: (a, b) => {
      Object.assign(b.table("factures_abonnement").find((f) => f.id === a.p_facture)!, { statut: "emise", numero: "AK-2027-000001" });
      return { data: "AK-2027-000001", error: null };
    },
  };
  const base = new BaseMemoire({}, rpcs);
  for (const x of [offre("Restaurant", "restaurant", 25000, 300), offre("Commerce", "commerce", 31000, 200), offre("Pro", "assistant", 30000, 0)]) base.inserer("offres_abonnement", { ...x });
  base.inserer("profils", { id: G, nom: "Awa" });
  base.inserer("profils_entreprise", { gestionnaire_id: G, nom_entreprise: "Awa", pays: "SN" });
  base.inserer("parametres_compte", { gestionnaire_id: G, plan: o.plan ?? "Restaurant", devise_facturation: "XOF", fuseau_horaire: "Africa/Dakar", facturation_active: true, facturation_active_le: o.activeLe ?? "2026-06-01T00:00:00Z", type_client_facturation: "professionnel", adresse_facturation: "Dakar", restriction_abonnement: "aucune" });
  base.inserer("emetteur_facturation", { raison_sociale: "NEOSEN GROUP SAS", adresse: "Dakar", identifiants: [{ libelle: "NINEA", valeur: "1" }] });
  base.inserer("regles_tva", { pays: "SN", type_client: "professionnel", libelle: "Test", taux: 0, autoliquidation: false, exige_numero_tva: false, mention: "", actif: true });
  base.inserer("parametres_abonnements", { generation_auto: true, relances_actives: false, delai_paiement_jours: 0, prorata_premier_mois: true });
  for (const f of o.enPlus ?? []) base.inserer("formules_supplementaires", { gestionnaire_id: G, offre_code: f.code, famille: f.famille, ajoutee_le: f.le });
  const resto = base.inserer("restaurant_etablissements", { gestionnaire_id: G, nom: "Resto", metier: "restaurant" });
  const boutique = base.inserer("restaurant_etablissements", { gestionnaire_id: G, nom: "Boutique", metier: "commerce" });
  const commande = (metier: string, le: string) => base.inserer("restaurant_commandes", { gestionnaire_id: G, etablissement_id: metier === "commerce" ? boutique.id : resto.id, metier, acceptee_le: le });
  for (const j of ["03", "20"]) commande("restaurant", `2026-12-${j}T12:00:00.000Z`);
  for (const j of ["04", "18", "19"]) commande("commerce", `2026-12-${j}T12:00:00.000Z`);
  const client = base.client() as unknown as { auth: unknown };
  client.auth = { admin: { getUserById: async () => ({ data: { user: null } }) } };
  return { base, s: client as unknown as Parameters<typeof preparerBrouillon>[0] };
}
const lignes = (f: { lignes: { libelle: string; montant: number }[] } | null) => f!.lignes.map((l) => [l.libelle, l.montant]);
const ANCIENNE = { code: "Commerce", famille: "commerce", le: "2026-09-01T00:00:00Z" };

describe("une formule par métier, une seule facture", () => {
  it("abonnement de chaque formule et commandes de chaque métier au prix de sa formule", async () => {
    const { base, s } = compte({ enPlus: [ANCIENNE] });
    const f = await preparerBrouillon(s, G, "2027-01-01");
    expect(lignes(f)).toEqual([
      ["Abonnement Restaurant – janvier 2027", 25000],
      ["Commandes prises via AkilAI – Resto – décembre 2026", 600],
      ["Abonnement Commerce – janvier 2027", 31000],
      ["Commandes prises via AkilAI – Boutique – décembre 2026", 600],
    ]);
    expect(f!.total_ht).toBe(57200);
    const r = await emettreFacture(s, f!.id, { manuelle: false });
    expect(r).toMatchObject({ ok: true });
    // Mêmes lignes une fois les commandes figées, chacune une seule fois.
    expect(lignes(base.table("factures_abonnement")[0] as never)).toEqual(lignes(f));
    expect(base.table("factures_abonnement")).toHaveLength(1);
    expect(base.table("commandes_facturees")).toHaveLength(5);
    expect(base.table("factures_abonnement")[0].offres_codes).toEqual(["Restaurant", "Commerce"]);
  });

  it("une seule formule : facture inchangée, commandes de l'autre métier ni facturées ni figées", async () => {
    const { base, s } = compte();
    const f = await preparerBrouillon(s, G, "2027-01-01");
    expect(lignes(f).map(([l]) => l)).toEqual(["Abonnement Restaurant – janvier 2027", "Commandes prises via AkilAI – Resto – décembre 2026"]);
    await emettreFacture(s, f!.id, { manuelle: false });
    expect(base.table("commandes_facturees")).toHaveLength(2);
  });

  it("formule principale sans part par commande : les commandes de la boutique restent au prix Commerce", async () => {
    const { base, s } = compte({ plan: "Pro", enPlus: [ANCIENNE] });
    const f = await preparerBrouillon(s, G, "2027-01-01");
    await emettreFacture(s, f!.id, { manuelle: false });
    expect(lignes(base.table("factures_abonnement")[0] as never)).toEqual([["Abonnement Pro – janvier 2027", 30000], ["Abonnement Commerce – janvier 2027", 31000], ["Commandes prises via AkilAI – Boutique – décembre 2026", 600]]);
    expect(base.table("commandes_facturees")).toHaveLength(3);
  });

  it("ajoutée après la facture du mois : jours restants rattrapés le mois suivant, une seule fois", async () => {
    const { base, s } = compte({ enPlus: [{ ...ANCIENNE, le: "2026-12-17T09:00:00Z" }] });
    base.inserer("factures_abonnement", { gestionnaire_id: G, periode: "2026-12-01", type: "facture", statut: "payee", test: false, offres_codes: ["Restaurant"] });
    const janvier = await preparerBrouillon(s, G, "2027-01-01");
    expect(lignes(janvier).slice(2)).toEqual([
      ["Abonnement Commerce du 17 au 31 décembre 2026 (prorata)", 15000],
      ["Abonnement Commerce – janvier 2027", 31000],
      // Deux commandes depuis l'ajout ; celle du 4 est antérieure.
      ["Commandes prises via AkilAI – Boutique – décembre 2026", 400],
    ]);
    await emettreFacture(s, janvier!.id, { manuelle: false });
    const fevrier = await preparerBrouillon(s, G, "2027-02-01");
    expect(lignes(fevrier).map(([l]) => l)).toEqual(["Abonnement Restaurant – février 2027", "Abonnement Commerce – février 2027"]);
  });

  it("ajoutée pendant le mois d'un brouillon pas encore émis : prorata sur ce mois, sans rattrapage", async () => {
    const { s } = compte({ enPlus: [{ ...ANCIENNE, le: "2027-01-17T09:00:00Z" }] });
    expect(lignes(await preparerBrouillon(s, G, "2027-01-01")).slice(2)).toEqual([["Abonnement Commerce du 17 au 31 janvier 2027 (prorata)", 15000]]);
    // Facturation du compte activée plus tard que l'ajout : c'est elle qui compte.
    const plusTard = compte({ enPlus: [ANCIENNE], activeLe: "2027-01-17T09:00:00Z" });
    expect(lignes(await preparerBrouillon(plusTard.s, G, "2027-01-01")).map(([, m]) => m)).toEqual([12096.774193548386, 15000].map(Math.round));
  });

  it("formule en plus sans prix dans la devise : brouillon avec le motif, jamais émis", async () => {
    const { base, s } = compte({ enPlus: [ANCIENNE] });
    base.table("offres_abonnement").find((o) => o.code === "Commerce")!.prix_mensuel_xof = null;
    const f = await preparerBrouillon(s, G, "2027-01-01");
    expect(f!.motifs_brouillon).toContain("La formule Commerce n'a pas de prix en F CFA");
    expect(await emettreFacture(s, f!.id, { manuelle: true })).toMatchObject({ ok: false });
  });
});

describe("backoffice", () => {
  const agir = async (s: Parameters<typeof preparerBrouillon>[0], action: string, corps: object) => (await traiterActionOffres(action, { gestionnaireId: G, ...corps }, "admin", s)).json() as Promise<{ ok: boolean; error?: string }>;
  it("ajoute, refuse un doublon de métier, retire, avec journal", async () => {
    const { base, s } = compte();
    expect(await agir(s, "client.ajouterFormule", { offreCode: "Pro" })).toMatchObject({ ok: false });
    expect(await agir(s, "client.ajouterFormule", { offreCode: "Restaurant" })).toMatchObject({ ok: false });
    expect(await agir(s, "client.ajouterFormule", { offreCode: "Commerce" })).toMatchObject({ ok: true });
    expect(await agir(s, "client.ajouterFormule", { offreCode: "Commerce" })).toMatchObject({ ok: false });
    expect(await agir(s, "client.changerOffre", { plan: "Commerce", devise: "XOF" })).toMatchObject({ ok: false });
    expect(await agir(s, "offre.supprimer", { code: "Commerce" })).toMatchObject({ ok: false });
    expect(await agir(s, "client.retirerFormule", { offreCode: "Commerce" })).toMatchObject({ ok: true });
    expect(base.table("formules_supplementaires")).toHaveLength(0);
    expect(base.table("journal_activite").map((j) => j.action)).toEqual(["abonnement.ajouter_formule:Commerce", "abonnement.retirer_formule:Commerce"]);
  });
  it("formule désactivée ou sans prix : refusée", () => {
    const c = offre("Commerce", "commerce", 1, 1);
    expect(refusFormuleEnPlus({ ...c, actif: false }, undefined, "XOF", null)).toContain("désactivée");
    expect(refusFormuleEnPlus(c, undefined, "EUR", null)).toContain("euros");
    expect(refusFormuleEnPlus(c, offre("Pro", "assistant", 1, 0), "XOF", null)).toBeNull();
  });
});
