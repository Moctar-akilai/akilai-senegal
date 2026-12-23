import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { construireMenuDisponible, etatCommande, type DonneesMenu, type Etablissement, type Produit } from "@/lib/restaurant/menu-commun";
import { panierVide, REGLAGES_DEFAUT } from "@/lib/restaurant/commandes-commun";
import { executerOutilRestaurant, piecesRestaurantVides, type ContexteRestaurant } from "@/lib/assistant/outils-restaurant";
import { evaluerCreneaux, type EtablissementCommande } from "@/lib/restaurant/commandes";
import { ErreurUber } from "@/lib/restaurant/uber/api";
import type { devisPourPanier } from "@/lib/restaurant/livraison/courses";

// Tarif Uber au récapitulatif (migration 048) : devis demandé pour l'adresse
// du client, frais affichés (avec la marge du restaurant), paiement à la
// livraison retiré ; adresse non livrable → l'assistant propose le retrait.

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T = new Date("2026-12-22T11:30:00Z");
const etab: Etablissement = { id: E, nom: "Chez Awa — Bastille", adresse_id: null, devise: "EUR", horaires_mode: "ouverture", horaires_commande: {}, debut_service_soir: "16:00", fuseau_horaire: "Europe/Paris", position: 0 };
const cat = (i: number) => `c${i}c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1`;
let n = 0;
const P = (c: number, nom: string, prix: number): Produit => ({ id: `00000000-0000-4000-8000-0000000000${String(++n).padStart(2, "0")}`, categorie_id: cat(c), nom, description: null, photo_chemin: null, prix, taux_tva: null, position: n, mentions: [], allergenes: [], service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", groupes_options: [], suggestions: [] });
const produits = [P(0, "Poulet yassa", 14.5), P(1, "Bissap maison", 3.5)];
const d: DonneesMenu = { etablissement: etab, categories: ["Plats", "Boissons"].map((nom, i) => ({ id: cat(i), nom, description: null, position: i })), produits, groupes: [], formules: [] };

function contexte(): ContexteRestaurant {
  const e: EtablissementCommande = {
    ...etab,
    reglages: {
      ...REGLAGES_DEFAUT,
      commandes_actives: true,
      modes: ["a_emporter", "livraison"],
      paiement: { ...REGLAGES_DEFAUT.paiement, sur_place: true, a_la_livraison: true, lien_actif: true, lien_texte: "Lydia au 06 00 00 00 00" },
      livraison: { ...REGLAGES_DEFAUT.livraison, zones: [], minimum: 15, seuil_gratuit: 60, delai_minutes: 30, expedition: "uber_direct", frais_mode: "uber", uber_ajustement: { mode: "prise_en_charge", pourcentage: 0, fixe: 2 } },
    },
  } as EtablissementCommande;
  const creneaux = { fuseau: "Europe/Paris", horaires: null, fermetures: [], comptes: new Map<string, number>() };
  return {
    gestionnaireId: G,
    conversationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    canal: "whatsapp",
    contactId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    contact: { nom: "Awa", telephone: "+33600000001" },
    dernierEntrantLe: T.toISOString(),
    etablissement: e,
    creneaux,
    evaluation: evaluerCreneaux(e, creneaux, T, null),
    menu: construireMenuDisponible(d, etatCommande(etab, null, [], T, "Europe/Paris")),
    instantMenu: T,
    panier: panierVide(E),
    tables: [],
    tableDetectee: null,
    origine: null,
    adresseRestaurant: null,
    positionClient: null,
    interactifs: true,
  } as ContexteRestaurant;
}

async function scenario(devis: typeof devisPourPanier, adresse: string) {
  const b = new BaseMemoire();
  const ctx = contexte();
  const sorties: Record<string, { r: Record<string, unknown>; recap: string | null }> = {};
  const appel = async (cle: string, nom: string, args: Record<string, unknown>) => {
    const pieces = piecesRestaurantVides();
    const r = JSON.parse(await executerOutilRestaurant(nom, JSON.stringify(args), { supabase: b.client(), ctx, pieces, maintenant: T, deps: { devisLivraison: devis } }));
    sorties[cle] = { r, recap: pieces.recap };
    return r;
  };
  const ref = (nom: string) => ctx.menu.categories.flatMap((c) => c.produits).find((p) => p.nom === nom)!.ref;
  await appel("ajout", "gerer_panier", { action: "ajouter", ref: ref("Poulet yassa"), quantite: 2 });
  await appel("ajout2", "gerer_panier", { action: "ajouter", ref: ref("Bissap maison"), quantite: 2 });
  await appel("preciser", "gerer_panier", { action: "preciser", mode: "livraison", adresse, code_postal: "75011", creneau: "asap", nom_client: "Awa" });
  await appel("vente", "proposer_vente_additionnelle", {});
  await appel("recap", "gerer_panier", { action: "recapitulatif" });
  return { sorties, ctx };
}

describe("Assistant : tarif Uber au récapitulatif", () => {
  it("devis demandé avec l'adresse du client, frais annoncés avec la prise en charge du restaurant", async () => {
    const demandes: Parameters<typeof devisPourPanier>[1][] = [];
    const devis: typeof devisPourPanier = async (_s, entree) => {
      demandes.push(entree);
      return { quote_id: "dqt_1", tarif: 6.49, frais_client: 4.49, devise: "EUR", expire_le: new Date(T.getTime() + 15 * 60_000).toISOString(), adresse: "12 rue de la Roquette, 75011", livraison_eta: new Date(T.getTime() + 40 * 60_000).toISOString(), demande_le: T.toISOString() };
    };
    const { sorties, ctx } = await scenario(devis, "12 rue de la Roquette");
    expect(demandes).toHaveLength(1);
    expect(demandes[0]).toMatchObject({ telephone: "+33600000001", sousTotal: 36, adresse: { texte: "12 rue de la Roquette", code_postal: "75011" } });
    expect(sorties.preciser.r.succes).toBe(true);
    // Paiement à la livraison retiré (le livreur Uber n'encaisse rien).
    expect(JSON.stringify(sorties.preciser.r)).not.toMatch(/"livraison","lien"|paiements_possibles":\["sur_place","livraison"/);
    expect(sorties.recap.r.succes).toBe(true);
    expect(sorties.recap.recap).toMatch(/4,49/);
    expect(sorties.recap.recap).toMatch(/40,49/);
    expect(ctx.panier.livraison_devis?.quote_id).toBe("dqt_1");
    if (process.env.SORTIE_CONV_UBER) writeFileSync(process.env.SORTIE_CONV_UBER, JSON.stringify({ ok: sorties }, null, 1));
  });

  it("adresse non livrable : pas de récapitulatif, l'assistant propose le retrait", async () => {
    const devis: typeof devisPourPanier = async () => {
      throw new ErreurUber("address_undeliverable", 400);
    };
    const { sorties, ctx } = await scenario(devis, "Route de la plage");
    expect(sorties.recap.r.succes).toBe(false);
    expect(String(sorties.recap.r.erreur)).toMatch(/pas possible à cette adresse/);
    expect(String(sorties.recap.r.erreur)).toMatch(/venir chercher sa commande/);
    expect(sorties.recap.recap).toBeNull();
    expect(ctx.panier.livraison_devis ?? null).toBeNull();
    if (process.env.SORTIE_CONV_UBER) writeFileSync(process.env.SORTIE_CONV_UBER + ".ko.json", JSON.stringify(sorties, null, 1));
  });
});
