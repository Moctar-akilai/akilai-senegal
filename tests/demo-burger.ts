import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BaseMemoire } from "./base-memoire";

// Données du restaurant de démonstration « AkilAI Burger », lues dans
// supabase/demo/akilai-burger-menu.json (même source que le SQL de la base) :
// mêmes identifiants que akilai_burger_donnees.sql (md5 formaté en uuid).

type Option = { nom: string; prix: number; ref: string; rupture?: boolean };
type Groupe = { cle: string; nom: string; choix: string; obligatoire: boolean; minimum: number; maximum: number; options: Option[] };
type ProduitJson = { cle: string; categorie: string; nom: string; description: string; prix: number; allergenes?: string[]; mentions?: string[]; groupes?: string[]; suggestions?: string[]; statut?: string; service?: string; ref: string };
type FormuleJson = { cle: string; nom: string; description: string; prix: number; ref: string; etapes: { nom: string; quantite: number; produits: [string, number][] }[] };
type EtabJson = { cle: string; nom: string; adresse: string; latitude: number; longitude: number; zones: { nom: string; rayon_km: number; frais: number }[] };
export type MenuDemo = { groupes: Groupe[]; categories: { cle: string; nom: string; description?: string }[]; produits: ProduitJson[]; formules: FormuleJson[]; etablissements: EtabJson[] };

export const MENU_DEMO: MenuDemo = JSON.parse(readFileSync(join(__dirname, "..", "supabase", "demo", "akilai-burger-menu.json"), "utf8"));

export const G = "26e63c82-5b7b-427d-99d2-c1ee71656dd1";
export const NUMERO_DEMO = "45f4ec7e-10e7-4e68-aa8b-ce45c4987cd9";

// md5(texte)::uuid de Postgres.
export function md5uuid(texte: string): string {
  const h = createHash("md5").update(texte).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export const idEtablissement = (cle: string) => md5uuid(`akilai-burger:${G}:${cle}`);
const idDe = (eid: string, type: string, cle: string) => md5uuid(`akilai-burger:${eid}:${type}:${cle}`);
export const idProduit = (cle: string, etab = "toulouse") => idDe(idEtablissement(etab), "produit", cle);

// Remplit une base en mémoire comme le SQL de démonstration.
export function remplirDemo(b: BaseMemoire, opts: { photos?: boolean; paiement?: Record<string, unknown>; paiementConnecte?: string | null; accueil?: boolean; etablissements?: string[] } = {}) {
  if (!b.table("parametres_compte").length) b.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["restaurant"], fuseau_horaire: "Europe/Paris" });
  const m = MENU_DEMO;
  for (const [i, e] of m.etablissements.entries()) {
    if (opts.etablissements && !opts.etablissements.includes(e.cle)) continue;
    const eid = idEtablissement(e.cle);
    const aid = md5uuid(`akilai-burger:${G}:${e.cle}:adresse`);
    b.inserer("adresses_entreprise", { id: aid, gestionnaire_id: G, nom: e.nom, adresse: e.adresse, lien_maps: "https://www.google.com/maps/search/?api=1&query=x", latitude: e.latitude, longitude: e.longitude, position: 10 + i, contenus_localisation: {} });
    b.inserer("restaurant_etablissements", {
      id: eid,
      gestionnaire_id: G,
      nom: e.nom,
      adresse_id: aid,
      devise: "EUR",
      fuseau_horaire: "Europe/Paris",
      horaires_mode: "ouverture",
      horaires_commande: {},
      debut_service_soir: "18:00",
      position: 1 + i,
      commandes_actives: true,
      modes: ["livraison", "a_emporter", "sur_place"],
      preparation_minutes: 15,
      intervalle_retrait_minutes: 15,
      delai_acceptation_minutes: 10,
      cadence_max_par_creneau: null,
      pause_jusqu_au: null,
      livraison: {
        zones: e.zones.map((z, k) => ({ id: `${e.cle.slice(0, 4)}z${k + 1}`, nom: z.nom, type: "rayon", rayon_km: z.rayon_km, valeurs: [], frais: z.frais })),
        minimum: 10,
        seuil_gratuit: 30,
        delai_minutes: 25,
        expedition: "livreurs",
        livreurs: [],
        prestataire: null,
        frais_mode: "zones",
        choix_prestataire: "priorite",
        stuart_colis: "small",
      },
      paiement: opts.paiement ?? { sur_place: true, a_la_livraison: false, lien_actif: false, lien_texte: null, delai_lien_minutes: 30, rappel_minutes: 10 },
      paiement_connecte: opts.paiementConnecte ?? null,
      channel_account_id: NUMERO_DEMO,
      menu_source: "akilai",
      experience: {
        ton: "tutoiement",
        ventes: { mode: "les_deux", suggestion_generale: null },
        offres: { codes: [], bienvenue: { actif: true, type: "pourcentage", valeur: 10, minimum: 15 }, produit_offert: { actif: false, seuil: 0, produit_id: null } },
        frais_service: { livraison: null, sur_place: null, a_emporter: null },
        messages: {},
        accueil: { actif: opts.accueil ?? true, texte: null },
      },
    });
    for (const [n, g] of m.groupes.entries())
      b.inserer("restaurant_groupes_options", {
        id: idDe(eid, "groupe", g.cle),
        gestionnaire_id: G,
        etablissement_id: eid,
        nom: g.nom,
        choix: g.choix,
        obligatoire: g.obligatoire,
        minimum: g.minimum,
        maximum: g.maximum,
        options: g.options.map((o, k) => ({ id: `${g.cle.slice(0, 3)}${k + 1}`, nom: o.nom, prix: o.prix, rupture: o.rupture === true, ref: o.ref })),
        position: n,
        hubrise_cle: null,
      });
    for (const [n, c] of m.categories.entries()) b.inserer("restaurant_categories", { id: idDe(eid, "categorie", c.cle), gestionnaire_id: G, etablissement_id: eid, nom: c.nom, description: c.description ?? null, position: n });
    for (const [n, p] of m.produits.entries())
      b.inserer("restaurant_produits", {
        id: idDe(eid, "produit", p.cle),
        gestionnaire_id: G,
        etablissement_id: eid,
        categorie_id: idDe(eid, "categorie", p.categorie),
        nom: p.nom,
        description: p.description,
        photo_chemin: opts.photos ? `${G}/produits/${p.cle}.jpg` : null,
        prix: p.prix,
        taux_tva: 10,
        position: n,
        mentions: p.mentions ?? [],
        allergenes: p.allergenes ?? [],
        service: p.service ?? "journee",
        jours: [1, 2, 3, 4, 5, 6, 7],
        statut: p.statut ?? "en_vente",
        groupes_options: (p.groupes ?? []).map((k) => idDe(eid, "groupe", k)),
        suggestions: (p.suggestions ?? []).map((k) => idDe(eid, "produit", k)),
        ref_caisse: p.ref,
      });
    for (const [n, f] of m.formules.entries())
      b.inserer("restaurant_formules", {
        id: idDe(eid, "formule", f.cle),
        gestionnaire_id: G,
        etablissement_id: eid,
        nom: f.nom,
        description: f.description,
        photo_chemin: opts.photos ? `${G}/produits/${f.cle}.jpg` : null,
        prix: f.prix,
        taux_tva: 10,
        etapes: f.etapes.map((s, k) => ({ id: `e${k + 1}`, nom: s.nom, quantite: s.quantite, produits: s.produits.map(([cle, supplement]) => ({ produit_id: idDe(eid, "produit", cle), supplement })) })),
        service: "journee",
        jours: [1, 2, 3, 4, 5, 6, 7],
        statut: "en_vente",
        position: n,
        ref_caisse: f.ref,
      });
  }
  return b;
}
