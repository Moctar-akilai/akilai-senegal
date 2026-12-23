// ============================================================================
// AkilAI Connect, étape 1 : HubRise (migration 047). Logique sans dépendance
// serveur : adresses de l'API, portée OAuth, montants, correspondance des
// statuts, lecture du catalogue HubRise en « plan » pour les tables du menu,
// et corps d'une commande au format HubRise.
//
// Référence : documentation officielle HubRise (https://www.hubrise.com/developers),
// pages Authentication, General Concepts, Orders, Catalogs, Inventories,
// Callbacks, Conventions.
// ============================================================================

import type { Allergene, Devise } from "../menu-commun";
import type { ArticlePanier, Commande, ModeCommande, StatutCommande } from "../commandes-commun";
import type { LivreurCourse, StatutCourseActive } from "../livraison/livraison-commun";

export const URL_AUTORISATION_HUBRISE = "https://manager.hubrise.com/oauth2/v1/authorize";
export const URL_JETON_HUBRISE = "https://manager.hubrise.com/oauth2/v1/token";
export const URL_REVOCATION_HUBRISE = "https://manager.hubrise.com/oauth2/v1/revoke";
export const URL_API_HUBRISE = "https://api.hubrise.com/v1";
export const CHEMIN_RETOUR_HUBRISE = "/api/auth/hubrise/callback";
export const CHEMIN_CALLBACK_HUBRISE = "/api/hubrise/callback";

// Permissions demandées (niveau point de vente) : celles recommandées par
// l'Integration Guide de HubRise pour une solution de commande en ligne
// (écrire les commandes et les clients, lire le catalogue), plus
// inventory.read. Justification (examen HubRise, voir
// docs/hubrise-examen.md) : afficher la disponibilité des produits pour ne
// jamais vendre sur WhatsApp un article en rupture dans la caisse.
export const SCOPE_HUBRISE = "location[orders.write,customer_list.write,catalog.read,inventory.read]";
export const JUSTIFICATION_INVENTAIRE =
  "inventory.read : afficher la disponibilité des produits pour ne jamais vendre sur WhatsApp un article en rupture dans la caisse.";

// Événements du callback actif (un seul par connexion) : mises à jour des
// commandes (« order »: ["update"], conseil du guide) et, si le restaurant a
// choisi l'import automatique, mises à jour du catalogue. L'inventaire
// (ruptures) est toujours suivi : il ne modifie que la disponibilité.
export function evenementsCallbackHubrise(importAuto: boolean): Record<string, string[]> {
  const base: Record<string, string[]> = { order: ["update"], inventory: ["update", "patch"] };
  return importAuto ? { ...base, catalog: ["update"] } : base;
}

// Limites d'appels de HubRise (par connexion) : 500/min, 2 500/h, 10 000/jour,
// et 10/min pour les requêtes lourdes (GET /catalogs/:id…). AkilAI relit un
// catalogue au plus une fois par minute et s'arrête après un 429.
export const LIMITES_HUBRISE = { parMinute: 500, parHeure: 2500, parJour: 10_000, lourdesParMinute: 10 };
export const INTERVALLE_MIN_CATALOGUE_MS = 60_000;
export const PAUSE_APRES_429_MS = 60_000;
// Alerte quand une commande reste au statut « new » chez HubRise (guide :
// « typically five minutes within business hours »).
export const DELAI_ALERTE_NEW_MS = 5 * 60_000;
// Taille maximale d'une image échangée avec HubRise (guide : 1 Mo).
export const TAILLE_MAX_IMAGE_HUBRISE = 1024 * 1024;

export const INTERVALLE_SYNCHRO_MS = 15 * 60_000;
// Nouvel essai d'envoi d'une commande : après 1, 2 puis 5 minutes ; ensuite
// alerte au restaurant et commande traitée depuis l'écran Commandes.
export const DELAIS_ESSAIS_MS = [60_000, 2 * 60_000, 5 * 60_000];
export const MAX_ESSAIS_ENVOI = DELAIS_ESSAIS_MS.length + 1;
export const CHANNEL_HUBRISE = "AkilAI";

export type SourceMenu = "akilai" | "hubrise";
export const SOURCES_MENU: { code: SourceMenu; libelle: string; description: string }[] = [
  { code: "akilai", libelle: "AkilAI", description: "Vous gérez vos plats, prix et options dans AkilAI." },
  { code: "hubrise", libelle: "Caisse via HubRise", description: "Le menu est importé de votre caisse, automatiquement ou à la demande." },
];

export const CHAMPS_GERES = ["nom", "prix", "categorie", "options", "tva", "description", "allergenes"] as const;
export type ChampGere = (typeof CHAMPS_GERES)[number];
export const MENTION_CAISSE = "Géré par votre caisse";

// --- Montants (« 8.90 EUR ») --------------------------------------------------

export function montantHubrise(montant: number, devise: string) {
  return `${(Math.round(montant * 100) / 100).toFixed(2)} ${devise}`;
}

export function lireMontant(v: unknown): { montant: number; devise: string } | null {
  if (typeof v !== "string") return null;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s+([A-Z]{3})\s*$/.exec(v);
  if (!m) return null;
  return { montant: Number(m[1]), devise: m[2] };
}

// --- Dates : heure locale de la caisse avec son décalage (ISO 8601) ----------

export function isoAvecDecalage(instant: Date, fuseau: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: fuseau, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset" })
      .formatToParts(instant)
      .map((p) => [p.type, p.value])
  ) as Record<string, string>;
  const decalage = (parts.timeZoneName ?? "GMT").replace("GMT", "") || "+00:00";
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${decalage.length === 3 ? `${decalage}:00` : decalage}`;
}

// --- Statuts --------------------------------------------------------------------

export type StatutCaisse =
  | "new" | "received" | "accepted" | "in_preparation" | "awaiting_shipment" | "awaiting_collection"
  | "in_delivery" | "completed" | "rejected" | "cancelled" | "delivery_failed";

// Statut AkilAI correspondant à un statut de la caisse. null : rien à changer
// (new / received / delivery_failed). « rejetee » : la caisse n'a pas pu
// prendre la commande (erreur technique) : elle reste à traiter sur l'écran
// Commandes, le client n'est pas refusé.
export function statutDepuisCaisse(s: unknown): StatutCommande | "rejetee" | null {
  switch (s) {
    case "accepted":
      return "acceptee";
    case "in_preparation":
      return "en_preparation";
    case "awaiting_collection":
    case "awaiting_shipment":
      return "prete";
    case "in_delivery":
      return "en_livraison";
    case "completed":
      return "terminee";
    case "cancelled":
      return "refusee";
    case "rejected":
      return "rejetee";
    default:
      return null;
  }
}

export const STATUT_VERS_CAISSE: Partial<Record<StatutCommande, StatutCaisse>> = {
  acceptee: "accepted",
  en_preparation: "in_preparation",
  prete: "awaiting_collection",
  en_livraison: "in_delivery",
  terminee: "completed",
  refusee: "cancelled",
  annulee: "cancelled",
};

export const LIBELLES_STATUT_CAISSE: Record<string, string> = {
  new: "Envoyée à la caisse",
  received: "Reçue par la caisse",
  accepted: "Acceptée dans la caisse",
  in_preparation: "En préparation (caisse)",
  awaiting_shipment: "Prête (caisse)",
  awaiting_collection: "Prête (caisse)",
  in_delivery: "En livraison (caisse)",
  completed: "Terminée (caisse)",
  rejected: "Refusée par la caisse (erreur)",
  cancelled: "Annulée dans la caisse",
  delivery_failed: "Livraison échouée (caisse)",
};

const RANG: Partial<Record<StatutCommande, number>> = { nouvelle: 0, acceptee: 1, en_preparation: 2, prete: 3, en_livraison: 4, terminee: 5 };

// Une commande n'avance que vers l'avant ; un refus est possible tant qu'elle
// n'est pas terminée.
export function changementPossible(actuel: StatutCommande, cible: StatutCommande) {
  if (actuel === cible) return false;
  if (cible === "refusee") return actuel === "nouvelle" || actuel === "acceptee" || actuel === "en_preparation" || actuel === "prete" || actuel === "en_livraison";
  const a = RANG[actuel];
  const c = RANG[cible];
  return a !== undefined && c !== undefined && c > a;
}

export const SERVICE_TYPE: Record<ModeCommande, "eat_in" | "collection" | "delivery"> = {
  sur_place: "eat_in",
  a_emporter: "collection",
  livraison: "delivery",
};

// --- Allergènes HubRise → 14 allergènes AkilAI --------------------------------

export function allergenesDepuisHubrise(liste: unknown): Allergene[] | null {
  if (!Array.isArray(liste)) return null; // non fourni par la caisse
  const sortie = new Set<Allergene>();
  for (const a of liste) {
    if (typeof a !== "string") continue;
    if (a.startsWith("gluten_")) sortie.add("gluten");
    else if (a.startsWith("nuts_")) sortie.add("fruits_a_coque");
    else {
      const m: Record<string, Allergene> = {
        celery: "celeri",
        crustaceans: "crustaces",
        eggs: "oeufs",
        fish: "poissons",
        lupin: "lupin",
        milk: "lait",
        molluscs: "mollusques",
        mustard: "moutarde",
        peanuts: "arachides",
        sesame_seeds: "sesame",
        soybeans: "soja",
        sulphur_dioxide_sulphites: "sulfites",
      };
      if (m[a]) sortie.add(m[a]);
    }
  }
  return [...sortie];
}

// --- Catalogue HubRise → plan du menu -----------------------------------------

type Brut = Record<string, unknown>;
const texte = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
const liste = (v: unknown): Brut[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Brut[]) : []);
const chaine = (v: unknown) => (typeof v === "string" && v ? v : null);

export type PlanCategorie = { cle: string; nom: string; description: string | null; position: number };
export type PlanOption = { id: string; ref: string | null; nom: string; prix: number; rupture: boolean };
export type PlanGroupe = { cle: string; nom: string; choix: "unique" | "multiple"; obligatoire: boolean; minimum: number; maximum: number; options: PlanOption[]; position: number };
export type PlanProduit = {
  cle: string;
  categorie_cle: string;
  nom: string;
  description: string | null;
  prix: number;
  taux_tva: number | null;
  allergenes: Allergene[] | null;
  produit_ref: string | null;
  produit_nom: string;
  sku_ref: string | null;
  sku_nom: string | null;
  groupes_cles: string[];
  masque: boolean;
  jours: number[] | null;
  rupture: boolean;
  position: number;
};
export type PlanCatalogue = {
  categories: PlanCategorie[];
  groupes: PlanGroupe[];
  produits: PlanProduit[];
  charge_livraison: { ref: string | null; nom: string } | null;
  charge_service: { ref: string | null; nom: string } | null;
  avertissements: string[];
};
export type EntreeInventaire = { sku_ref?: string | null; option_ref?: string | null; stock?: string | null; expires_at?: string | null };

export class ErreurCatalogue extends Error {}

// Ruptures de la caisse appliquées sans réimporter le catalogue (import
// manuel, ou menu géré dans AkilAI avec des références caisse). Une rupture
// manuelle d'AkilAI n'est jamais levée par la caisse.
export type ProduitRupture = { id: string; ref: string | null; statut: string; rupture_par_caisse: boolean };
export function changementsRuptures(produits: ProduitRupture[], inventaire: EntreeInventaire[], maintenant: Date) {
  const { skus } = enRupture(inventaire, maintenant);
  const sortie: { id: string; statut: "rupture" | "en_vente"; rupture_par_caisse: boolean }[] = [];
  for (const p of produits) {
    if (!p.ref) continue;
    const enRuptureCaisse = skus.has(p.ref);
    if (enRuptureCaisse && p.statut === "en_vente") sortie.push({ id: p.id, statut: "rupture", rupture_par_caisse: true });
    else if (!enRuptureCaisse && p.rupture_par_caisse && p.statut === "rupture") sortie.push({ id: p.id, statut: "en_vente", rupture_par_caisse: false });
  }
  return sortie;
}

export type OptionRupture = { id: string; ref?: string | null; rupture: boolean; rupture_manuelle?: boolean; rupture_caisse?: boolean };
// groupeCaisse : liste importée de la caisse, dont les ruptures (hors
// ruptures manuelles) viennent toutes de la caisse.
export function optionsAvecRuptures<T extends OptionRupture>(options: T[], inventaire: EntreeInventaire[], maintenant: Date, groupeCaisse = false): { options: T[]; change: boolean } {
  const { options: refs } = enRupture(inventaire, maintenant);
  let change = false;
  const sortie = options.map((o) => {
    if (!o.ref || o.rupture_manuelle) return o;
    const r = refs.has(o.ref);
    if (r && !o.rupture) {
      change = true;
      return { ...o, rupture: true, rupture_caisse: true };
    }
    if (!r && o.rupture && (o.rupture_caisse || groupeCaisse)) {
      change = true;
      return { ...o, rupture: false, rupture_caisse: false };
    }
    return o;
  });
  return { options: sortie, change };
}

const TVA_PERMISES = [0, 2.1, 5.5, 10, 20];
const LIMITES_PLAN = { categories: 40, produits: 500, groupes: 60, options: 30 };

export function enRupture(entrees: EntreeInventaire[], maintenant: Date) {
  const skus = new Set<string>();
  const options = new Set<string>();
  for (const e of entrees) {
    if (e.stock === null || e.stock === undefined || Number(e.stock) !== 0) continue;
    if (e.expires_at && new Date(e.expires_at).getTime() <= maintenant.getTime()) continue;
    if (e.sku_ref) skus.add(e.sku_ref);
    if (e.option_ref) options.add(e.option_ref);
  }
  return { skus, options };
}

function joursDepuisDow(dow: unknown): number[] | null {
  if (typeof dow !== "string" || dow.length !== 7) return null;
  const jours = [...dow].map((c, i) => (c === String(i + 1) ? i + 1 : 0)).filter(Boolean);
  return jours.length ? jours : null;
}

export function planDepuisCatalogue(catalogue: unknown, devise: Devise, inventaire: EntreeInventaire[] = [], maintenant = new Date()): PlanCatalogue {
  const data = ((catalogue as Brut | null)?.data ?? {}) as Brut;
  const avertissements: string[] = [];
  const { skus: skusRupture, options: optionsRupture } = enRupture(inventaire, maintenant);

  const prix = (v: unknown, quoi: string): number => {
    if (v === null || v === undefined) return 0;
    const m = lireMontant(v);
    if (!m) throw new ErreurCatalogue(`Prix illisible pour « ${quoi} ».`);
    if (m.devise !== devise) throw new ErreurCatalogue(`La devise du catalogue (${m.devise}) n'est pas celle de l'établissement (${devise}).`);
    return m.montant;
  };

  // Catégories (l'arbre HubRise est mis à plat, dans l'ordre reçu).
  const categoriesBrutes = liste(data.categories);
  const categories: PlanCategorie[] = [];
  const cleCategorie = new Map<string, string>(); // ref ou id → clé
  for (const c of categoriesBrutes) {
    const cle = chaine(c.ref) ?? chaine(c.id);
    const nom = texte(c.name, 60);
    if (!cle || !nom) continue;
    if (categories.length >= LIMITES_PLAN.categories) {
      avertissements.push(`Seules les ${LIMITES_PLAN.categories} premières catégories sont importées.`);
      break;
    }
    for (const k of [chaine(c.ref), chaine(c.id)]) if (k) cleCategorie.set(k, cle);
    categories.push({ cle, nom, description: texte(c.description, 300), position: categories.length });
  }

  // Listes d'options.
  const groupes: PlanGroupe[] = [];
  const cleGroupe = new Map<string, string>();
  for (const l of [...liste(data.option_lists), ...liste(data.options_lists)]) {
    const cle = chaine(l.ref) ?? chaine(l.id);
    const nom = texte(l.name, 60);
    if (!cle || !nom || cleGroupe.has(cle)) continue;
    if (groupes.length >= LIMITES_PLAN.groupes) {
      avertissements.push(`Seules les ${LIMITES_PLAN.groupes} premières listes d'options sont importées.`);
      break;
    }
    const optionsBrutes = liste(l.options).filter((o) => (o.restrictions as Brut | undefined)?.enabled !== false);
    if (optionsBrutes.length > LIMITES_PLAN.options) avertissements.push(`« ${nom} » : seules les ${LIMITES_PLAN.options} premières options sont importées.`);
    const options: PlanOption[] = optionsBrutes.slice(0, LIMITES_PLAN.options).flatMap((o, i) => {
      const n = texte(o.name, 60);
      if (!n) return [];
      const ref = chaine(o.ref);
      return [{ id: `hr-${ref ?? chaine(o.id) ?? i}`.slice(0, 60), ref, nom: n, prix: prix(o.price, n), rupture: !!ref && optionsRupture.has(ref) }];
    });
    if (options.length === 0) continue;
    const min = Math.max(0, Math.min(20, Number(l.min_selections) || 0));
    const maxBrut = l.max_selections === null || l.max_selections === undefined ? options.length : Number(l.max_selections) || options.length;
    const maximum = Math.max(1, Math.min(20, maxBrut, l.multiple_selection === true ? 20 : options.length));
    const minimum = Math.min(min, maximum);
    for (const k of [chaine(l.ref), chaine(l.id)]) if (k) cleGroupe.set(k, cle);
    groupes.push({ cle, nom, choix: maximum === 1 ? "unique" : "multiple", obligatoire: minimum >= 1, minimum, maximum, options, position: groupes.length });
  }

  // Produits : une ligne AkilAI par variante (sku) HubRise.
  const produits: PlanProduit[] = [];
  const positions = new Map<string, number>();
  for (const p of liste(data.products)) {
    const nomProduit = texte(p.name, 200);
    const categorie = cleCategorie.get(chaine(p.category_ref) ?? "") ?? cleCategorie.get(chaine(p.category_id) ?? "");
    if (!nomProduit || !categorie) continue;
    const skus = liste(p.skus);
    const nutrition = (p.nutrition ?? null) as Brut | null;
    const allergenes = allergenesDepuisHubrise(nutrition?.allergens);
    const tva = (() => {
      const t = (p.tax_rate ?? null) as Brut | null;
      const v = t ? Number(t.eat_in ?? t.collection ?? t.delivery) : NaN;
      return TVA_PERMISES.includes(v) ? v : null;
    })();
    for (const s of skus) {
      if (produits.length >= LIMITES_PLAN.produits) break;
      const skuNom = texte(s.name, 200);
      const skuRef = chaine(s.ref);
      const cle = `${chaine(p.ref) ?? chaine(p.id) ?? nomProduit}|${skuRef ?? chaine(s.id) ?? skuNom ?? "-"}`.slice(0, 300);
      if (produits.some((x) => x.cle === cle)) continue;
      const nom = (skus.length > 1 && skuNom ? `${nomProduit} (${skuNom})` : nomProduit).slice(0, 80);
      const restrictions = (s.restrictions ?? {}) as Brut;
      const refsListes = [...(Array.isArray(s.option_list_refs) ? s.option_list_refs : []), ...(Array.isArray(s.option_list_ids) ? s.option_list_ids : [])].filter((x): x is string => typeof x === "string");
      const groupesCles = [...new Set(refsListes.map((r) => cleGroupe.get(r)).filter((x): x is string => !!x))].slice(0, 10);
      const position = positions.get(categorie) ?? 0;
      positions.set(categorie, position + 1);
      produits.push({
        cle,
        categorie_cle: categorie,
        nom,
        description: texte(p.description, 500),
        prix: prix(s.price, nom),
        taux_tva: tva,
        allergenes,
        produit_ref: chaine(p.ref),
        produit_nom: nomProduit,
        sku_ref: skuRef,
        sku_nom: skuNom,
        groupes_cles: groupesCles,
        masque: restrictions.enabled === false || (Array.isArray(s.tags) && s.tags.includes("hidden")),
        jours: joursDepuisDow(restrictions.dow),
        rupture: !!skuRef && skusRupture.has(skuRef),
        position,
      });
    }
  }
  if (liste(data.products).reduce((n, p) => n + liste(p.skus).length, 0) > LIMITES_PLAN.produits) {
    avertissements.push(`Seuls les ${LIMITES_PLAN.produits} premiers plats sont importés.`);
  }
  if (liste(data.deals).length > 0) avertissements.push("Les formules (deals) de la caisse ne sont pas encore importées.");

  const livraison = liste(data.charges).find((c) => c.type === "delivery");
  const service = liste(data.charges).find((c) => c.type !== "delivery" && /service/i.test(String(c.name ?? "")));
  const sansRef = produits.filter((p) => !p.sku_ref).length;
  if (sansRef) avertissements.push(`${sansRef} plat${sansRef > 1 ? "s" : ""} sans code de référence (ref) dans la caisse : ajoutez-les dans votre caisse, beaucoup de caisses refusent les plats sans référence.`);
  return {
    categories,
    groupes,
    produits,
    charge_livraison: livraison ? { ref: chaine(livraison.ref), nom: texte(livraison.name, 120) ?? "Livraison" } : null,
    charge_service: service ? { ref: chaine(service.ref), nom: texte(service.name, 120) ?? "Frais de service" } : null,
    avertissements,
  };
}

// --- Livraison gérée par la caisse (migration 050) --------------------------------
// Champ delivery d'une commande HubRise (doc « Deliveries ») traduit vers les
// statuts communs d'AkilAI. Le téléphone et la position du livreur ne sont
// jamais gardés.

export type LivraisonCaisse = {
  statut: StatutCourseActive | null;
  statutHubrise: string | null;
  suivi_url: string | null;
  livreur: LivreurCourse | null;
  transporteur: string | null;
  retrait_eta: string | null;
  arrivee_eta: string | null;
  frais: number | null;
  devise: string | null;
};

export function statutLivraisonHubrise(s: unknown): StatutCourseActive | null {
  switch (s) {
    case "pending":
      return "recherche";
    case "pickup_enroute":
    case "pickup_approaching":
    case "pickup_waiting":
      return "vers_restaurant";
    case "dropoff_enroute":
    case "dropoff_approaching":
    case "dropoff_waiting":
      return "vers_client";
    case "delivered":
      return "livree";
    case "cancelled":
      return "annulee";
    default:
      return null;
  }
}

const dateIso = (v: unknown) => {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export function livraisonDepuisHubrise(delivery: unknown): LivraisonCaisse | null {
  if (!delivery || typeof delivery !== "object") return null;
  const d = delivery as Record<string, unknown>;
  const url = typeof d.tracking_url === "string" && /^https:\/\/\S+$/.test(d.tracking_url) && d.tracking_url.length <= 500 ? d.tracking_url : null;
  const nom = typeof d.driver_name === "string" && d.driver_name.trim() ? d.driver_name.trim().slice(0, 80) : null;
  const transporteur = typeof d.carrier === "string" && d.carrier.trim() ? d.carrier.trim().slice(0, 120) : null;
  const frais = lireMontant(d.fee);
  return {
    statut: statutLivraisonHubrise(d.status),
    statutHubrise: typeof d.status === "string" ? d.status : null,
    suivi_url: url,
    livreur: nom ? { nom, vehicule: null, note: null } : null,
    transporteur,
    retrait_eta: dateIso(d.estimated_pickup_at),
    arrivee_eta: dateIso(d.estimated_dropoff_at),
    frais: frais ? frais.montant : null,
    devise: frais && (frais.devise === "EUR" || frais.devise === "XOF") ? frais.devise : null,
  };
}

// --- Commande AkilAI → commande HubRise ----------------------------------------

export type CorrespondanceProduit = {
  produit_nom: string;
  sku_nom: string | null;
  sku_ref: string | null;
  // Groupe (nom affiché) → option (nom) → ref HubRise
  options: Record<string, Record<string, string | null>>;
};

export type EntreeCorpsCommande = {
  commande: Pick<
    Commande,
    "id" | "numero" | "mode" | "table_nom" | "creneau" | "adresse" | "articles" | "remarque" | "nom_client" | "telephone_client" | "devise" | "frais_livraison" | "frais_service" | "remises" | "total" | "paiement_mode" | "paiement_statut" | "paiement_fournisseur" | "paiement_moyen" | "paiement_reference" | "canal"
  >;
  correspondances: Record<string, CorrespondanceProduit>; // par ref_id (produit AkilAI)
  fuseau: string;
  maintenant: Date;
  chargeLivraison: { ref: string | null; nom: string } | null;
  chargeService?: { ref: string | null; nom: string } | null;
  // Client HubRise (liste de clients) créé ou mis à jour juste avant la
  // commande ; sans lui, commande « invité » (client décrit dans la commande).
  customerId?: string | null;
  // Mode d'expédition de l'établissement : « caisse » = la caisse organise la
  // livraison (migration 050) ; uber_direct / stuart = le livreur est déjà
  // commandé par AkilAI (la caisse ne doit pas en commander un second).
  expedition?: string;
};

const NOMS_EXPEDITION: Record<string, string> = { uber_direct: "Uber Direct", stuart: "Stuart" };

// Ligne des notes indiquant qui organise la course (évite une double course).
export function noteExpedition(expedition: string | undefined): string | null {
  if (expedition === "caisse") return "Livraison à organiser par votre caisse (aucun livreur commandé par AkilAI)";
  if (expedition && NOMS_EXPEDITION[expedition]) return `Livreur ${NOMS_EXPEDITION[expedition]} déjà commandé par AkilAI : ne pas commander de course`;
  return null;
}

const PAIEMENTS_LIBELLES: Record<string, string> = { sur_place: "à régler sur place", livraison: "à régler à la livraison", lien: "à régler par le lien du restaurant", en_ligne: "paiement en ligne" };

function separerNom(nom: string | null) {
  const n = (nom ?? "").trim();
  if (!n) return { first_name: undefined, last_name: undefined };
  const i = n.indexOf(" ");
  return i < 0 ? { first_name: n.slice(0, 60), last_name: undefined } : { first_name: n.slice(0, i).slice(0, 60), last_name: n.slice(i + 1).slice(0, 60) };
}

export function itemsHubrise(articles: ArticlePanier[], correspondances: Record<string, CorrespondanceProduit>, devise: string) {
  const items: Record<string, unknown>[] = [];
  for (const a of articles) {
    // Plat ou formule : correspondance par identifiant (référence de caisse).
    const corr = correspondances[a.ref_id];
    const prixOptions = a.options.reduce((s, o) => s + o.prix, 0);
    // Options identiques : un objet par sélection (conseil du guide HubRise).
    const options = a.options.map((o) => ({
      option_list_name: o.groupe,
      name: o.nom,
      ...(corr?.options[o.groupe]?.[o.nom] ? { ref: corr.options[o.groupe][o.nom] } : {}),
      price: montantHubrise(o.prix, devise),
      quantity: 1,
    }));
    if (a.type === "formule") {
      // Formule AkilAI (menu géré dans AkilAI) : une ligne au prix de la
      // formule, le détail des choix en options.
      for (const c of a.choix) {
        const ref = corr?.options[c.etape]?.[c.nom];
        options.push({ option_list_name: c.etape, name: c.nom, ...(ref ? { ref } : {}), price: montantHubrise(c.supplement, devise), quantity: 1 });
      }
    }
    items.push({
      private_ref: a.id,
      product_name: (corr?.produit_nom ?? a.nom).slice(0, 255),
      ...(corr?.sku_nom ? { sku_name: corr.sku_nom } : {}),
      ...(corr?.sku_ref ? { sku_ref: corr.sku_ref } : {}),
      price: montantHubrise(a.type === "formule" ? a.prix_unitaire - a.choix.reduce((s, c) => s + c.supplement, 0) : a.prix_unitaire - prixOptions, devise),
      quantity: String(a.quantite),
      ...(a.remarque ? { customer_notes: a.remarque.slice(0, 500) } : {}),
      ...(options.length ? { options } : {}),
    });
  }
  return items;
}

export function corpsCommandeHubrise(e: EntreeCorpsCommande): Record<string, unknown> {
  const c = e.commande;
  const creneau = c.creneau ? new Date(c.creneau) : null;
  const futur = creneau && creneau.getTime() > e.maintenant.getTime() ? creneau : null;
  const payee = c.paiement_statut === "payee";
  const livraison = c.mode === "livraison";
  const parCaisse = livraison && e.expedition === "caisse";
  const notes = [c.remarque, payee ? null : `Paiement : ${PAIEMENTS_LIBELLES[c.paiement_mode] ?? c.paiement_mode}`, livraison ? noteExpedition(e.expedition) : null].filter(Boolean).join(" — ");
  const corps: Record<string, unknown> = {
    private_ref: c.id,
    ref: String(c.numero),
    channel: CHANNEL_HUBRISE,
    status: "new",
    service_type: SERVICE_TYPE[c.mode],
    collection_code: String(c.numero).padStart(3, "0"),
    asap: !futur,
    ...(futur ? { expected_time: isoAvecDecalage(futur, e.fuseau) } : {}),
    ...(c.mode === "sur_place" && c.table_nom ? { table_name: c.table_nom } : {}),
    ...(notes ? { customer_notes: notes.slice(0, 1000) } : {}),
    items: itemsHubrise(c.articles, e.correspondances, c.devise),
  };
  // Frais de livraison facturés au client ; quand la caisse organise la
  // livraison, la ligne est aussi envoyée à 0 (livraison offerte) pour que
  // la caisse voie le tarif appliqué.
  if (livraison && (c.frais_livraison > 0 || parCaisse)) {
    const nomCharge = c.frais_livraison > 0 ? (e.chargeLivraison?.nom ?? "Livraison") : "Livraison offerte";
    corps.charges = [{ name: nomCharge, ...(e.chargeLivraison?.ref ? { ref: e.chargeLivraison.ref } : {}), price: montantHubrise(c.frais_livraison, c.devise) }];
  }
  // R1-d : frais de service en charge, remises en « discounts » (price_off).
  if ((c.frais_service ?? 0) > 0) {
    corps.charges = [
      ...((corps.charges as unknown[]) ?? []),
      { name: e.chargeService?.nom ?? "Frais de service", ...(e.chargeService?.ref ? { ref: e.chargeService.ref } : {}), price: montantHubrise(c.frais_service ?? 0, c.devise) },
    ];
  }
  const remisesHubrise = (c.remises ?? []).filter((r) => r.montant > 0);
  if (remisesHubrise.length) corps.discounts = remisesHubrise.map((r) => ({ name: r.libelle.slice(0, 100), price_off: montantHubrise(r.montant, c.devise) }));
  // Toujours au moins un paiement (Integration Guide) : en ligne une fois
  // confirmé, sinon le moyen prévu (sur place, à la livraison, lien).
  corps.payments = [paiementHubrise(c)];
  const client = clientHubrise(c, parCaisse);
  // Client de la liste de clients (créé ou mis à jour juste avant), ou client
  // « invité » décrit dans la commande : les deux ne se combinent pas.
  if (e.customerId) corps.customer_id = e.customerId;
  else if (Object.keys(client).length) corps.customer = client;
  return corps;
}

const NOMS_PAIEMENT: Record<string, string> = { sur_place: "À régler sur place", livraison: "À régler à la livraison", lien: "Lien de paiement du restaurant" };

export function paiementHubrise(c: Pick<Commande, "paiement_mode" | "paiement_statut" | "paiement_moyen" | "paiement_fournisseur" | "paiement_reference" | "total" | "devise">) {
  if (c.paiement_statut === "payee" && c.paiement_mode === "en_ligne") {
    return {
      name: `En ligne${c.paiement_moyen ? ` (${c.paiement_moyen})` : ""}`.slice(0, 120),
      ref: `AKILAI_${(c.paiement_fournisseur ?? "EN_LIGNE").toUpperCase()}`,
      amount: montantHubrise(c.total, c.devise),
      ...(c.paiement_reference ? { info: { reference: c.paiement_reference, ...(c.paiement_fournisseur ? { prestataire: c.paiement_fournisseur } : {}) } } : {}),
    };
  }
  const nom = NOMS_PAIEMENT[c.paiement_mode] ?? "À régler";
  return { name: c.paiement_statut === "payee" ? `${nom} (réglé)` : nom, ref: `AKILAI_${(c.paiement_mode || "A_REGLER").toUpperCase()}`, amount: montantHubrise(c.total, c.devise) };
}

// Coordonnées du client au format HubRise (commande invité ou fiche client).
export function clientHubrise(c: Pick<Commande, "nom_client" | "telephone_client" | "mode" | "adresse" | "remarque">, parCaisse: boolean): Record<string, unknown> {
  const nom = separerNom(c.nom_client);
  const client: Record<string, unknown> = {};
  if (nom.first_name) client.first_name = nom.first_name;
  if (nom.last_name) client.last_name = nom.last_name;
  if (c.telephone_client) client.phone = c.telephone_client;
  if (c.mode === "livraison" && c.adresse) {
    if (c.adresse.texte) client.address_1 = c.adresse.texte.slice(0, 255);
    if (c.adresse.quartier) client.address_2 = c.adresse.quartier.slice(0, 255);
    if (c.adresse.code_postal) client.postal_code = c.adresse.code_postal;
    if (c.adresse.ville) client.city = c.adresse.ville.slice(0, 255);
    if (c.adresse.latitude != null && c.adresse.longitude != null) {
      client.latitude = String(c.adresse.latitude);
      client.longitude = String(c.adresse.longitude);
    }
  }
  // Instructions pour le livreur de la caisse (champ delivery_notes du client
  // HubRise) : remarque du client et zone de livraison.
  if (parCaisse) {
    const instructions = [c.remarque, c.adresse?.zone ? `Zone : ${c.adresse.zone}` : null].filter(Boolean).join(" — ");
    if (instructions) client.delivery_notes = instructions.slice(0, 500);
  }
  return client;
}

// Message d'erreur HubRise lisible (sans donnée du client).
export function messageErreurHubrise(status: number, corps: unknown): string {
  const b = (corps ?? {}) as { message?: unknown; errors?: { field?: unknown; message?: unknown }[] };
  if (status === 401) return "HubRise refuse la connexion : reconnectez HubRise.";
  if (status === 429) return "Trop de requêtes vers HubRise pour le moment.";
  if (status === 422 && Array.isArray(b.errors) && b.errors.length) {
    return `HubRise a refusé la commande : ${b.errors.slice(0, 3).map((e) => `${String(e.field ?? "")} ${String(e.message ?? "")}`.trim()).join(" ; ")}`.slice(0, 300);
  }
  if (typeof b.message === "string") return `HubRise : ${b.message}`.slice(0, 300);
  return status >= 500 ? "HubRise est momentanément indisponible." : `HubRise a répondu ${status}.`;
}

// Éléments d'un menu géré dans AkilAI sans « Référence caisse » (plats,
// options, formules) : listés sur l'écran Connexions, car beaucoup de caisses
// refusent un produit sans référence. Les éléments masqués sont ignorés.
export type ElementSansRef = { type: "plat" | "option" | "formule"; nom: string; detail?: string };
export function elementsSansReference(
  produits: { nom: string; statut: string; ref_caisse: string | null; hubrise_sku_ref?: string | null; groupes_options: string[] | null }[],
  groupes: { id: string; nom: string; options: { nom: string; ref?: string | null }[] }[],
  formules: { nom: string; statut: string; ref_caisse: string | null }[]
): ElementSansRef[] {
  const visibles = produits.filter((p) => p.statut !== "masque");
  const utilises = new Set(visibles.flatMap((p) => p.groupes_options ?? []));
  const sortie: ElementSansRef[] = [];
  for (const p of visibles) if (!p.ref_caisse && !p.hubrise_sku_ref) sortie.push({ type: "plat", nom: p.nom });
  for (const g of groupes) {
    if (!utilises.has(g.id)) continue;
    for (const o of g.options ?? []) if (!o.ref) sortie.push({ type: "option", nom: o.nom, detail: g.nom });
  }
  for (const f of formules) if (f.statut !== "masque" && !f.ref_caisse) sortie.push({ type: "formule", nom: f.nom });
  return sortie;
}
