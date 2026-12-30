import { utcVersLocal, FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { estFuseauIana } from "@/lib/fuseaux-iana";
import { etatOuverture, fermetureDuJour, JOURS, type Fermeture, type Horaires } from "@/lib/horaires/horaires-commun";
import { decouperCsv } from "@/lib/crm/import";

// ============================================================================
// Module Restaurant, étape R1-a : le menu (migration 044). Logique sans
// dépendance serveur, partagée par l'écran (navigateur) et le serveur :
// libellés, validations, prix, disponibilité à un instant, menu compact pour
// l'assistant (R1-b), import/export CSV et aperçu WhatsApp.
//
// AkilAI Restaurants prend et transmet les commandes : ce n'est pas une caisse
// (ni stocks, ni recettes, ni encaissement).
// ============================================================================

export type Service = "journee" | "midi" | "soir";
export type StatutVente = "en_vente" | "rupture" | "masque";
export type Devise = "XOF" | "EUR";
export type Mention = "vegetarien" | "vegan" | "halal" | "epice" | "nouveau";
export type Allergene =
  | "gluten" | "crustaces" | "oeufs" | "poissons" | "arachides" | "soja" | "lait"
  | "fruits_a_coque" | "celeri" | "moutarde" | "sesame" | "sulfites" | "lupin" | "mollusques";

// ref : code de référence de la caisse (importé de HubRise, ou saisi dans
// AkilAI pour un menu géré dans AkilAI), renvoyé dans les commandes.
export type OptionMenu = { id: string; nom: string; prix: number; rupture: boolean; ref?: string | null };
export type GroupeOptions = {
  id: string;
  nom: string;
  choix: "unique" | "multiple";
  obligatoire: boolean;
  minimum: number;
  maximum: number;
  options: OptionMenu[];
  position: number;
  // Liste d'options importée de la caisse (HubRise).
  caisse?: boolean;
};
export type Categorie = { id: string; nom: string; description: string | null; position: number };
export type Produit = {
  id: string;
  categorie_id: string;
  nom: string;
  description: string | null;
  photo_chemin: string | null;
  prix: number;
  taux_tva: number | null;
  position: number;
  mentions: Mention[];
  allergenes: Allergene[];
  service: Service;
  jours: number[];
  statut: StatutVente;
  groupes_options: string[];
  suggestions: string[];
  // Champs fournis par la caisse (HubRise) : non modifiables dans AkilAI.
  geres_par_caisse?: string[];
  // Référence caisse saisie dans AkilAI (menu géré dans AkilAI), facultative.
  ref_caisse?: string | null;
};
export type ChoixEtape = { produit_id: string; supplement: number };
export type EtapeFormule = { id: string; nom: string; quantite: number; produits: ChoixEtape[] };
export type Formule = {
  id: string;
  nom: string;
  description: string | null;
  photo_chemin: string | null;
  prix: number;
  taux_tva: number | null;
  etapes: EtapeFormule[];
  service: Service;
  jours: number[];
  statut: StatutVente;
  position: number;
  ref_caisse?: string | null;
};
export type PlageService = { debut: string; fin: string } | null;
export type HorairesCommande = Record<string, { midi: PlageService; soir: PlageService }>;
export type Etablissement = {
  id: string;
  nom: string;
  adresse_id: string | null;
  devise: Devise;
  horaires_mode: "ouverture" | "specifiques";
  horaires_commande: HorairesCommande;
  debut_service_soir: string;
  // Fuseau IANA de l'établissement (migration 066) : toutes ses heures.
  fuseau_horaire: string;
  position: number;
  // Établissement de démonstration (migration 081) : commandes à toute
  // heure (ni horaires, ni fermetures, ni pause ; service midi/soir d'après
  // l'heure). Réglé seulement par le backoffice.
  demonstration?: boolean;
};

// --- Libellés --------------------------------------------------------------------

export const ALLERGENES: { code: Allergene; libelle: string }[] = [
  { code: "gluten", libelle: "Gluten" },
  { code: "crustaces", libelle: "Crustacés" },
  { code: "oeufs", libelle: "Œufs" },
  { code: "poissons", libelle: "Poissons" },
  { code: "arachides", libelle: "Arachides" },
  { code: "soja", libelle: "Soja" },
  { code: "lait", libelle: "Lait" },
  { code: "fruits_a_coque", libelle: "Fruits à coque" },
  { code: "celeri", libelle: "Céleri" },
  { code: "moutarde", libelle: "Moutarde" },
  { code: "sesame", libelle: "Graines de sésame" },
  { code: "sulfites", libelle: "Sulfites" },
  { code: "lupin", libelle: "Lupin" },
  { code: "mollusques", libelle: "Mollusques" },
];

export const MENTIONS: { code: Mention; libelle: string }[] = [
  { code: "vegetarien", libelle: "Végétarien" },
  { code: "vegan", libelle: "Végan" },
  { code: "halal", libelle: "Halal" },
  { code: "epice", libelle: "Épicé" },
  { code: "nouveau", libelle: "Nouveau" },
];

export const SERVICES: { code: Service; libelle: string }[] = [
  { code: "journee", libelle: "Toute la journée" },
  { code: "midi", libelle: "Midi" },
  { code: "soir", libelle: "Soir" },
];

export const STATUTS_VENTE: { code: StatutVente; libelle: string; ton: "succes" | "attention" | "neutre" }[] = [
  { code: "en_vente", libelle: "En vente", ton: "succes" },
  { code: "rupture", libelle: "Rupture", ton: "attention" },
  { code: "masque", libelle: "Masqué", ton: "neutre" },
];

export const TAUX_TVA = [5.5, 10, 20] as const;
export const DEVISES: { code: Devise; libelle: string }[] = [
  { code: "XOF", libelle: "Franc CFA (XOF)" },
  { code: "EUR", libelle: "Euro (EUR)" },
];

export const LIMITES_MENU = {
  etablissements: 10,
  categories: 40,
  produits: 500,
  groupes: 60,
  optionsParGroupe: 30,
  formules: 40,
  etapes: 8,
  photosParEnvoi: 30,
  octetsPhoto: 10 * 1024 * 1024,
  // Import par l'IA : 10 photos ou un PDF de 10 pages au plus.
  fichiersImport: 10,
  pagesImport: 10,
  octetsImport: 10 * 1024 * 1024,
};

export const libelleAllergene = (c: string) => ALLERGENES.find((a) => a.code === c)?.libelle ?? c;
export const libelleMention = (c: string) => MENTIONS.find((m) => m.code === c)?.libelle ?? c;
export const libelleService = (c: string) => SERVICES.find((s) => s.code === c)?.libelle ?? c;
export const libelleStatut = (c: string) => STATUTS_VENTE.find((s) => s.code === c)?.libelle ?? c;

export function devisePourFuseau(fuseau: string | null | undefined): Devise {
  return fuseau === "Europe/Paris" ? "EUR" : "XOF";
}

// « 2 500 F CFA », « 12,50 € ».
export function formaterPrix(montant: number, devise: Devise) {
  if (devise === "XOF") return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.round(montant))} F CFA`;
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(montant);
}

// Saisie libre (« 2 500 », « 12,5 », « 12.50 € ») → nombre, arrondi à la
// devise (XOF sans centimes). null si illisible.
export function lirePrix(v: unknown, devise: Devise): number | null {
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string") {
    const nettoye = v.replace(/[\s\u00a0\u202f]/g, "").replace(/(fcfa|cfa|xof|f|eur|€)$/i, "").replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(nettoye)) return null;
    n = Number(nettoye);
  } else return null;
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return null;
  return devise === "XOF" ? Math.round(n) : Math.round(n * 100) / 100;
}

// --- Validations (serveur ET écran) ---------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEURE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const estUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const estService = (v: unknown): v is Service => v === "journee" || v === "midi" || v === "soir";
const estStatut = (v: unknown): v is StatutVente => v === "en_vente" || v === "rupture" || v === "masque";
export const estStatutVente = estStatut;

function texte(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}
function texteLong(v: unknown, max: number): string | null {
  const t = typeof v === "string" ? v.trim().slice(0, max) : "";
  return t || null;
}
function jours(v: unknown): number[] | null {
  if (v === undefined) return [1, 2, 3, 4, 5, 6, 7];
  if (!Array.isArray(v)) return null;
  const j = [...new Set(v.map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= 7).sort();
  return j.length ? j : null;
}
function tva(v: unknown): number | null | "invalide" {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
  return (TAUX_TVA as readonly number[]).includes(n) ? n : "invalide";
}
function idsUniques(v: unknown, max: number): string[] {
  return Array.isArray(v) ? [...new Set(v.filter(estUuid))].slice(0, max) : [];
}

export type ProduitSaisi = Omit<Produit, "id" | "position" | "photo_chemin">;

// Référence caisse facultative : texte court sans caractère de contrôle.
export function lireRefCaisse(v: unknown): string | null | "invalide" {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return "invalide";
  const t = v.trim();
  if (!t) return null;
  if (t.length > 100 || /[\u0000-\u001f\u007f]/.test(t)) return "invalide";
  return t;
}

export function validerProduit(v: unknown, devise: Devise): ProduitSaisi | string {
  if (!v || typeof v !== "object") return "Plat invalide.";
  const p = v as Record<string, unknown>;
  const nom = texte(p.nom, 80);
  if (!nom) return "Donnez un nom au plat.";
  if (!estUuid(p.categorie_id)) return "Choisissez une catégorie.";
  const prix = lirePrix(p.prix, devise);
  if (prix === null) return `Prix de « ${nom} » invalide.`;
  const taux = tva(p.taux_tva);
  if (taux === "invalide") return "Taux de TVA : 5,5 %, 10 % ou 20 %.";
  const j = jours(p.jours);
  if (!j) return "Choisissez au moins un jour.";
  const service = p.service === undefined ? "journee" : p.service;
  if (!estService(service)) return "Service invalide.";
  const statut = p.statut === undefined ? "en_vente" : p.statut;
  if (!estStatut(statut)) return "Statut invalide.";
  const mentions = Array.isArray(p.mentions) ? MENTIONS.map((m) => m.code).filter((c) => (p.mentions as unknown[]).includes(c)) : [];
  const allergenes = Array.isArray(p.allergenes) ? ALLERGENES.map((a) => a.code).filter((c) => (p.allergenes as unknown[]).includes(c)) : [];
  const ref = lireRefCaisse(p.ref_caisse);
  if (ref === "invalide") return `Référence caisse de « ${nom} » invalide (100 caractères au plus).`;
  return {
    ...(p.ref_caisse !== undefined ? { ref_caisse: ref } : {}),
    categorie_id: p.categorie_id,
    nom,
    description: texteLong(p.description, 500),
    prix,
    taux_tva: taux,
    mentions,
    allergenes,
    service,
    jours: j,
    statut,
    groupes_options: idsUniques(p.groupes_options, 10),
    suggestions: idsUniques(p.suggestions, 6),
  };
}

export type GroupeSaisi = Omit<GroupeOptions, "id" | "position">;

export function validerGroupe(v: unknown, devise: Devise): GroupeSaisi | string {
  if (!v || typeof v !== "object") return "Groupe d'options invalide.";
  const g = v as Record<string, unknown>;
  const nom = texte(g.nom, 60);
  if (!nom) return "Donnez un nom au groupe (par exemple « Cuisson »).";
  const choix = g.choix === "multiple" ? "multiple" : "unique";
  if (!Array.isArray(g.options) || g.options.length === 0) return `Ajoutez au moins une option dans « ${nom} ».`;
  if (g.options.length > LIMITES_MENU.optionsParGroupe) return `${LIMITES_MENU.optionsParGroupe} options au plus par groupe.`;
  const options: OptionMenu[] = [];
  for (const brute of g.options) {
    const o = (brute ?? {}) as Record<string, unknown>;
    const nomOption = texte(o.nom, 60);
    if (!nomOption) return `Une option de « ${nom} » n'a pas de nom.`;
    const prix = o.prix === undefined || o.prix === "" || o.prix === null ? 0 : lirePrix(o.prix, devise);
    if (prix === null) return `Prix de l'option « ${nomOption} » invalide.`;
    const ref = lireRefCaisse(o.ref);
    if (ref === "invalide") return `Référence caisse de l'option « ${nomOption} » invalide (100 caractères au plus).`;
    options.push({ id: estUuid(o.id) ? o.id : crypto.randomUUID(), nom: nomOption, prix, rupture: o.rupture === true, ...(ref ? { ref } : {}) });
  }
  const obligatoire = g.obligatoire === true;
  let minimum = Number.isInteger(Number(g.minimum)) ? Number(g.minimum) : 0;
  let maximum = Number.isInteger(Number(g.maximum)) ? Number(g.maximum) : 1;
  if (choix === "unique") {
    minimum = obligatoire ? 1 : 0;
    maximum = 1;
  } else {
    if (obligatoire && minimum < 1) minimum = 1;
    if (!obligatoire) minimum = 0;
    maximum = Math.max(1, Math.min(maximum, options.length, 20));
    if (minimum > maximum) return `« ${nom} » : le minimum dépasse le maximum.`;
  }
  return { nom, choix, obligatoire, minimum, maximum, options };
}

export type FormuleSaisie = Omit<Formule, "id" | "position" | "photo_chemin">;

export function validerFormule(v: unknown, devise: Devise): FormuleSaisie | string {
  if (!v || typeof v !== "object") return "Formule invalide.";
  const f = v as Record<string, unknown>;
  const nom = texte(f.nom, 80);
  if (!nom) return "Donnez un nom à la formule.";
  const prix = lirePrix(f.prix, devise);
  if (prix === null) return "Prix de la formule invalide.";
  const taux = tva(f.taux_tva);
  if (taux === "invalide") return "Taux de TVA : 5,5 %, 10 % ou 20 %.";
  if (!Array.isArray(f.etapes) || f.etapes.length === 0) return "Ajoutez au moins une étape (par exemple « 1 plat parmi… »).";
  if (f.etapes.length > LIMITES_MENU.etapes) return `${LIMITES_MENU.etapes} étapes au plus.`;
  const etapes: EtapeFormule[] = [];
  for (const brute of f.etapes) {
    const e = (brute ?? {}) as Record<string, unknown>;
    const nomEtape = texte(e.nom, 60);
    if (!nomEtape) return "Chaque étape a besoin d'un nom (par exemple « Plat »).";
    const quantite = Number(e.quantite ?? 1);
    if (!Number.isInteger(quantite) || quantite < 1 || quantite > 5) return `« ${nomEtape} » : quantité de 1 à 5.`;
    const vus = new Set<string>();
    const produits: ChoixEtape[] = [];
    for (const c of Array.isArray(e.produits) ? e.produits : []) {
      const choix = (c ?? {}) as Record<string, unknown>;
      if (!estUuid(choix.produit_id) || vus.has(choix.produit_id)) continue;
      vus.add(choix.produit_id);
      const supplement = choix.supplement === undefined || choix.supplement === "" || choix.supplement === null ? 0 : lirePrix(choix.supplement, devise);
      if (supplement === null) return `« ${nomEtape} » : supplément invalide.`;
      produits.push({ produit_id: choix.produit_id, supplement });
    }
    if (produits.length < quantite) return `« ${nomEtape} » : choisissez au moins ${quantite} plat${quantite > 1 ? "s" : ""}.`;
    etapes.push({ id: estUuid(e.id) ? e.id : crypto.randomUUID(), nom: nomEtape, quantite, produits: produits.slice(0, 60) });
  }
  const j = jours(f.jours);
  if (!j) return "Choisissez au moins un jour.";
  const service = f.service === undefined ? "journee" : f.service;
  if (!estService(service)) return "Service invalide.";
  const statut = f.statut === undefined ? "en_vente" : f.statut;
  if (!estStatut(statut)) return "Statut invalide.";
  const ref = lireRefCaisse(f.ref_caisse);
  if (ref === "invalide") return "Référence caisse de la formule invalide (100 caractères au plus).";
  return { nom, description: texteLong(f.description, 500), prix, taux_tva: taux, etapes, service, jours: j, statut, ...(f.ref_caisse !== undefined ? { ref_caisse: ref } : {}) };
}

function minutes(h: string) {
  const [a, b] = h.split(":").map(Number);
  return a * 60 + b;
}

export function validerHorairesCommande(v: unknown): HorairesCommande | string {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "Horaires de commande invalides.";
  const r: HorairesCommande = {};
  for (const j of JOURS) {
    const jour = ((v as Record<string, unknown>)[String(j.valeur)] ?? {}) as Record<string, unknown>;
    const lire = (service: "midi" | "soir"): PlageService | string => {
      const p = jour[service] as Record<string, unknown> | null | undefined;
      if (!p) return null;
      if (typeof p.debut !== "string" || typeof p.fin !== "string" || !HEURE.test(p.debut) || !HEURE.test(p.fin)) return `${j.label} : heures au format HH:MM.`;
      if (minutes(p.fin) <= minutes(p.debut)) return `${j.label} (${service}) : la fin doit être après le début.`;
      return { debut: p.debut, fin: p.fin };
    };
    const midi = lire("midi");
    const soir = lire("soir");
    if (typeof midi === "string") return midi;
    if (typeof soir === "string") return soir;
    if (midi && soir && minutes(soir.debut) < minutes(midi.fin)) return `${j.label} : le service du soir commence avant la fin du midi.`;
    r[String(j.valeur)] = { midi, soir };
  }
  return r;
}

export const HORAIRES_COMMANDE_DEFAUT: HorairesCommande = Object.fromEntries(
  JOURS.map((j) => [String(j.valeur), { midi: { debut: "11:30", fin: "14:30" }, soir: j.valeur === 7 ? null : { debut: "18:30", fin: "22:30" } }])
);

export type EtablissementSaisi = Omit<Etablissement, "id" | "position" | "fuseau_horaire"> & { fuseau_horaire?: string };

export function validerEtablissement(v: unknown): EtablissementSaisi | string {
  if (!v || typeof v !== "object") return "Établissement invalide.";
  const e = v as Record<string, unknown>;
  const nom = texte(e.nom, 80);
  if (!nom) return "Donnez un nom à l'établissement.";
  const devise = e.devise === "EUR" ? "EUR" : e.devise === "XOF" || e.devise === undefined ? "XOF" : null;
  if (!devise) return "Devise : XOF ou EUR.";
  const mode = e.horaires_mode === "specifiques" ? "specifiques" : "ouverture";
  const horaires = e.horaires_commande === undefined ? {} : validerHorairesCommande(e.horaires_commande);
  if (typeof horaires === "string") return horaires;
  const soir = typeof e.debut_service_soir === "string" && HEURE.test(e.debut_service_soir) ? e.debut_service_soir : "16:00";
  const fuseau = e.fuseau_horaire === undefined || e.fuseau_horaire === null || e.fuseau_horaire === "" ? null : e.fuseau_horaire;
  if (fuseau !== null && !estFuseauIana(fuseau)) return "Fuseau horaire inconnu : choisissez-le dans la liste.";
  return {
    nom,
    adresse_id: estUuid(e.adresse_id) ? e.adresse_id : null,
    devise,
    horaires_mode: mode,
    horaires_commande: horaires,
    debut_service_soir: soir,
    ...(fuseau ? { fuseau_horaire: fuseau } : {}),
  } as EtablissementSaisi;
}

// --- Disponibilité à un instant ---------------------------------------------------

function jourIso(date: string) {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export type EtatCommande = {
  ouvert: boolean;
  service: "midi" | "soir" | null;
  date: string;
  heure: string;
  jour: number;
  raison: string | null;
};

// Prend-on des commandes maintenant, et pour quel service ? Mode
// « ouverture » : horaires d'ouverture de l'entreprise (désactivés = à toute
// heure), service du soir à partir de debut_service_soir ; mode
// « spécifiques » : plages midi/soir de l'établissement. Les jours fériés et
// fermetures exceptionnelles de l'entreprise s'appliquent dans les deux cas.
export function etatCommande(
  etablissement: Pick<Etablissement, "horaires_mode" | "horaires_commande" | "debut_service_soir"> & { demonstration?: boolean },
  horaires: Horaires | null,
  fermetures: Fermeture[],
  instant: Date,
  fuseau: string = FUSEAU_PAR_DEFAUT
): EtatCommande {
  const local = utcVersLocal(instant, fuseau);
  const jour = jourIso(local.date);
  const m = minutes(local.heure);
  const base = { date: local.date, heure: local.heure, jour };
  // Démonstration : ouvert 24 h/24, service d'après l'heure.
  if (etablissement.demonstration) return { ...base, ouvert: true, service: m >= minutes(etablissement.debut_service_soir) ? "soir" : "midi", raison: null };
  const fermeture = fermetureDuJour(local.date, fermetures);
  if (fermeture) return { ...base, ouvert: false, service: null, raison: fermeture.motif || (fermeture.type === "ferie" ? "Jour férié" : "Fermeture exceptionnelle") };
  if (etablissement.horaires_mode === "specifiques") {
    const plages = etablissement.horaires_commande[String(jour)];
    for (const service of ["midi", "soir"] as const) {
      const p = plages?.[service];
      if (p && m >= minutes(p.debut) && m < minutes(p.fin)) return { ...base, ouvert: true, service, raison: null };
    }
    return { ...base, ouvert: false, service: null, raison: "En dehors des horaires de commande" };
  }
  const etat = etatOuverture(horaires, fermetures, instant, fuseau);
  if (!etat.ouvert) return { ...base, ouvert: false, service: null, raison: "En dehors des horaires d'ouverture" };
  return { ...base, ouvert: true, service: m >= minutes(etablissement.debut_service_soir) ? "soir" : "midi", raison: null };
}

function proposeA(item: { statut: StatutVente; jours: number[]; service: Service }, jour: number, service: "midi" | "soir" | null) {
  return item.statut === "en_vente" && item.jours.includes(jour) && (item.service === "journee" || item.service === service);
}

// Options encore disponibles d'un groupe ; null si le groupe obligatoire ne
// peut plus être rempli (le plat n'est alors pas proposé).
function groupeDisponible(g: GroupeOptions) {
  const options = g.options.filter((o) => !o.rupture);
  if (g.obligatoire && options.length < Math.max(1, g.minimum)) return null;
  if (options.length === 0) return undefined;
  return { ...g, options, maximum: Math.min(g.maximum, options.length) };
}

export type DonneesMenu = {
  etablissement: Etablissement;
  categories: Categorie[];
  produits: Produit[];
  groupes: GroupeOptions[];
  formules: Formule[];
  // « hubrise » : menu importé de la caisse (champs gérés verrouillés).
  source?: "akilai" | "hubrise";
};

export type MenuCompact = {
  etablissement: string;
  devise: Devise;
  date: string;
  heure: string;
  ouvert: boolean;
  service: "midi" | "soir" | null;
  raison: string | null;
  categories: {
    nom: string;
    produits: {
      ref: string;
      id: string;
      nom: string;
      prix: number;
      description?: string;
      mentions?: string[];
      allergenes?: string[];
      options?: { nom: string; choix: "unique" | "multiple"; obligatoire: boolean; min: number; max: number; options: { nom: string; prix: number }[] }[];
      suggestions?: string[];
    }[];
  }[];
  formules: { ref: string; id: string; nom: string; prix: number; etapes: { nom: string; quantite: number; choix: { ref: string; supplement: number }[] }[] }[];
  // Plats en rupture aujourd'hui (pour répondre « plus disponible »).
  ruptures: string[];
  // Catégories qui ont des plats mais aucun proposé maintenant (service,
  // jour, ruptures) : affichées « Indisponible pour le moment » dans le menu WhatsApp.
  categories_indisponibles?: string[];
};

// Menu proposé à un instant donné, sous une forme compacte utilisable par
// l'assistant (R1-b, pas encore branché) : seuls les plats en vente ce jour et
// pour ce service, options en rupture retirées, groupes obligatoires
// impossibles → plat retiré, formules dont une étape n'a plus assez de choix
// retirées. Références courtes (P1, F1…) pour les échanges avec l'IA.
export function construireMenuDisponible(donnees: DonneesMenu, etat: EtatCommande): MenuCompact {
  const groupes = new Map(donnees.groupes.map((g) => [g.id, g]));
  const categories = [...donnees.categories].sort((a, b) => a.position - b.position);
  const refs = new Map<string, string>();
  const sortie: MenuCompact["categories"] = [];
  const ruptures: string[] = [];
  const indisponibles: string[] = [];
  let n = 0;
  for (const c of categories) {
    const produits: MenuCompact["categories"][number]["produits"] = [];
    for (const p of donnees.produits.filter((x) => x.categorie_id === c.id).sort((a, b) => a.position - b.position)) {
      if (p.statut === "rupture" && p.jours.includes(etat.jour)) ruptures.push(p.nom);
      if (!proposeA(p, etat.jour, etat.service)) continue;
      const options: NonNullable<MenuCompact["categories"][number]["produits"][number]["options"]> = [];
      let impossible = false;
      for (const id of p.groupes_options) {
        const g = groupes.get(id);
        if (!g) continue;
        const dispo = groupeDisponible(g);
        if (dispo === null) {
          impossible = true;
          break;
        }
        if (dispo) options.push({ nom: dispo.nom, choix: dispo.choix, obligatoire: dispo.obligatoire, min: dispo.minimum, max: dispo.maximum, options: dispo.options.map((o) => ({ nom: o.nom, prix: o.prix })) });
      }
      if (impossible) continue;
      const ref = `P${++n}`;
      refs.set(p.id, ref);
      produits.push({
        ref,
        id: p.id,
        nom: p.nom,
        prix: p.prix,
        ...(p.description ? { description: p.description } : {}),
        ...(p.mentions.length ? { mentions: p.mentions.map(libelleMention) } : {}),
        ...(p.allergenes.length ? { allergenes: p.allergenes.map(libelleAllergene) } : {}),
        ...(options.length ? { options } : {}),
        ...(p.suggestions.length ? { suggestions: p.suggestions } : {}),
      });
    }
    if (produits.length) sortie.push({ nom: c.nom, produits });
    else if (donnees.produits.some((x) => x.categorie_id === c.id && x.statut !== "masque")) indisponibles.push(c.nom);
  }
  // Suggestions : seulement vers des plats proposés à ce moment.
  for (const c of sortie)
    for (const p of c.produits) {
      if (!p.suggestions) continue;
      const s = p.suggestions.map((id) => refs.get(id)).filter((r): r is string => !!r);
      if (s.length) p.suggestions = s;
      else delete p.suggestions;
    }
  const formules: MenuCompact["formules"] = [];
  let f = 0;
  for (const formule of [...donnees.formules].sort((a, b) => a.position - b.position)) {
    if (!proposeA(formule, etat.jour, etat.service)) continue;
    const etapes = formule.etapes.map((e) => ({
      nom: e.nom,
      quantite: e.quantite,
      choix: e.produits.filter((c) => refs.has(c.produit_id)).map((c) => ({ ref: refs.get(c.produit_id) as string, supplement: c.supplement })),
    }));
    if (etapes.some((e) => e.choix.length < e.quantite)) continue;
    formules.push({ ref: `F${++f}`, id: formule.id, nom: formule.nom, prix: formule.prix, etapes });
  }
  return {
    etablissement: donnees.etablissement.nom,
    devise: donnees.etablissement.devise,
    date: etat.date,
    heure: etat.heure,
    ouvert: etat.ouvert,
    service: etat.service,
    raison: etat.raison,
    categories: sortie,
    formules,
    ruptures: [...new Set(ruptures)],
    ...(indisponibles.length ? { categories_indisponibles: indisponibles } : {}),
  };
}

// Texte compact du menu pour le prompt de l'assistant (R1-b).
export function texteMenuCompact(menu: MenuCompact): string {
  const prix = (v: number) => formaterPrix(v, menu.devise);
  const lignes = [
    `Menu de ${menu.etablissement} — ${menu.date} ${menu.heure} — ${menu.ouvert ? `commandes ouvertes (service du ${menu.service})` : `commandes fermées${menu.raison ? ` : ${menu.raison}` : ""}`}`,
  ];
  for (const c of menu.categories) {
    lignes.push(`## ${c.nom}`);
    for (const p of c.produits) {
      const details = [p.description, p.mentions?.join(", "), p.allergenes ? `allergènes : ${p.allergenes.join(", ")}` : null].filter(Boolean).join(" · ");
      lignes.push(`${p.ref} ${p.nom} — ${prix(p.prix)}${details ? ` (${details})` : ""}`);
      for (const g of p.options ?? [])
        lignes.push(`   ${g.nom} [${g.obligatoire ? "obligatoire" : "facultatif"}, ${g.choix === "unique" ? "1 choix" : `${g.min} à ${g.max} choix`}] : ${g.options.map((o) => (o.prix ? `${o.nom} +${prix(o.prix)}` : o.nom)).join(", ")}`);
      if (p.suggestions) lignes.push(`   à proposer avec : ${p.suggestions.join(", ")}`);
    }
  }
  if (menu.formules.length) {
    lignes.push("## Formules");
    for (const f of menu.formules)
      lignes.push(`${f.ref} ${f.nom} — ${prix(f.prix)} : ${f.etapes.map((e) => `${e.quantite} ${e.nom.toLowerCase()} parmi ${e.choix.map((c) => (c.supplement ? `${c.ref} (+${prix(c.supplement)})` : c.ref)).join(", ")}`).join(" ; ")}`);
  }
  if (menu.ruptures.length) lignes.push(`Plus disponible aujourd'hui : ${menu.ruptures.join(", ")}`);
  return lignes.join("\n");
}

// --- Aperçu WhatsApp ------------------------------------------------------------

// Message liste WhatsApp : titre de ligne 24 caractères, description 72,
// 10 lignes au plus par message.
export const LIMITES_LISTE_WHATSAPP = { titre: 24, description: 72, lignes: 10 };

export function couper(t: string, max: number) {
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

export function lignesListeCategories(categories: Categorie[], produits: Produit[]) {
  return [...categories]
    .sort((a, b) => a.position - b.position)
    .map((c) => ({ id: c.id, titre: couper(c.nom, LIMITES_LISTE_WHATSAPP.titre), nb: produits.filter((p) => p.categorie_id === c.id && p.statut === "en_vente").length }))
    .filter((c) => c.nb > 0)
    .slice(0, LIMITES_LISTE_WHATSAPP.lignes);
}

export function lignesListeProduits(categorieId: string, produits: Produit[], devise: Devise) {
  return produits
    .filter((p) => p.categorie_id === categorieId && p.statut === "en_vente")
    .sort((a, b) => a.position - b.position)
    .slice(0, LIMITES_LISTE_WHATSAPP.lignes)
    .map((p) => ({ id: p.id, titre: couper(p.nom, LIMITES_LISTE_WHATSAPP.titre), description: couper([formaterPrix(p.prix, devise), p.description].filter(Boolean).join(" · "), LIMITES_LISTE_WHATSAPP.description) }));
}

// Légende de la fiche produit envoyée avec la photo.
export function legendeProduit(p: Produit, devise: Devise, groupes: GroupeOptions[]) {
  const lignes = [`*${p.nom}* — ${formaterPrix(p.prix, devise)}`];
  if (p.description) lignes.push(p.description);
  if (p.mentions.length) lignes.push(p.mentions.map(libelleMention).join(" · "));
  const g = p.groupes_options.map((id) => groupes.find((x) => x.id === id)).filter((x): x is GroupeOptions => !!x);
  for (const groupe of g)
    lignes.push(`${groupe.nom} : ${groupe.options.filter((o) => !o.rupture).map((o) => (o.prix ? `${o.nom} (+${formaterPrix(o.prix, devise)})` : o.nom)).join(", ")}`);
  if (p.allergenes.length) lignes.push(`Allergènes : ${p.allergenes.map(libelleAllergene).join(", ")}`);
  return lignes.join("\n");
}

// --- CSV ------------------------------------------------------------------------

export const COLONNES_CSV = ["categorie", "nom", "description", "prix", "tva", "service", "jours", "mentions", "allergenes", "statut"] as const;

function cellule(v: string | number | null | undefined) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function versCsv(lignes: (string | number | null)[][]) {
  return "\uFEFF" + [[...COLONNES_CSV], ...lignes].map((l) => l.map(cellule).join(";")).join("\r\n") + "\r\n";
}

const ABREGES = JOURS.map((j) => j.abrege.toLowerCase());

function texteJours(j: number[]) {
  return j.length === 7 ? "tous" : j.map((n) => ABREGES[n - 1]).join(",");
}

export function csvMenu(categories: Categorie[], produits: Produit[], devise: Devise) {
  const parId = new Map(categories.map((c) => [c.id, c]));
  const lignes = [...produits]
    .sort((a, b) => (parId.get(a.categorie_id)?.position ?? 0) - (parId.get(b.categorie_id)?.position ?? 0) || a.position - b.position)
    .map((p) => [
      parId.get(p.categorie_id)?.nom ?? "",
      p.nom,
      p.description,
      devise === "XOF" ? String(Math.round(p.prix)) : p.prix.toFixed(2).replace(".", ","),
      p.taux_tva === null ? "" : String(p.taux_tva).replace(".", ","),
      p.service,
      texteJours(p.jours),
      p.mentions.join("|"),
      p.allergenes.join("|"),
      p.statut,
    ]);
  return versCsv(lignes);
}

export function modeleCsvMenu(devise: Devise) {
  const prix = (x: number, e: string) => (devise === "XOF" ? String(x) : e);
  return versCsv([
    ["Entrées", "Pastels au thon", "6 pièces, sauce tomate pimentée", prix(2500, "6,50"), "", "journee", "tous", "", "gluten|poissons", "en_vente"],
    ["Plats", "Thiéboudienne", "Riz au poisson et légumes", prix(4500, "14,00"), devise === "EUR" ? "10" : "", "midi", "lun,mar,mer,jeu,ven", "nouveau", "poissons", "en_vente"],
    ["Boissons", "Bissap", "Jus d'hibiscus maison, 33 cl", prix(1000, "3,50"), devise === "EUR" ? "5,5" : "", "journee", "tous", "vegan", "", "en_vente"],
  ]);
}

export type LigneCsvMenu = Omit<ProduitSaisi, "categorie_id" | "groupes_options" | "suggestions"> & { categorie: string };

function cleCsv(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function listeCodes<T extends string>(v: string | undefined, liste: { code: T; libelle: string }[]): T[] {
  if (!v) return [];
  const r: T[] = [];
  for (const brut of v.split(/[|,]/)) {
    const k = cleCsv(brut);
    const trouve = liste.find((x) => x.code === k || cleCsv(x.libelle) === k || (k === "graines_de_sesame" && x.code === "sesame") || (k === "oeufs" && x.code === "oeufs"));
    if (trouve && !r.includes(trouve.code)) r.push(trouve.code);
  }
  return r;
}

function lireJoursCsv(v: string | undefined): number[] | null {
  const t = cleCsv(v ?? "");
  if (!t || t === "tous" || t === "tous_les_jours") return [1, 2, 3, 4, 5, 6, 7];
  const j: number[] = [];
  for (const m of t.split("_")) {
    const i = ABREGES.findIndex((a) => m.startsWith(a));
    if (i >= 0 && !j.includes(i + 1)) j.push(i + 1);
  }
  return j.length ? j.sort() : null;
}

function lireServiceCsv(v: string | undefined): Service {
  const t = cleCsv(v ?? "");
  if (t === "midi" || t === "dejeuner") return "midi";
  if (t === "soir" || t === "diner") return "soir";
  return "journee";
}

function lireStatutCsv(v: string | undefined): StatutVente {
  const t = cleCsv(v ?? "");
  if (t === "rupture") return "rupture";
  if (t === "masque" || t === "cache") return "masque";
  return "en_vente";
}

export const MAX_LIGNES_CSV = 500;

export function analyserCsvMenu(texteCsv: string, devise: Devise): { lignes: LigneCsvMenu[]; erreurs: string[] } {
  const { entete, lignes } = decouperCsv(texteCsv);
  const index = new Map(entete.map((c, i) => [cleCsv(c), i] as const));
  const col = (nom: string, valeurs: string[]) => {
    const i = index.get(nom);
    return i === undefined ? undefined : valeurs[i]?.trim();
  };
  if (!index.has("nom") || !index.has("prix") || !index.has("categorie")) {
    return { lignes: [], erreurs: ["Colonnes obligatoires : categorie, nom, prix. Téléchargez le modèle pour voir le format attendu."] };
  }
  if (lignes.length === 0) return { lignes: [], erreurs: ["Le fichier ne contient aucun plat."] };
  if (lignes.length > MAX_LIGNES_CSV) return { lignes: [], erreurs: [`${MAX_LIGNES_CSV} plats au plus par import.`] };
  const sortie: LigneCsvMenu[] = [];
  const erreurs: string[] = [];
  lignes.forEach((v, i) => {
    const ligne = i + 2;
    const nom = texte(col("nom", v), 80);
    const categorie = texte(col("categorie", v), 60);
    if (!nom || !categorie) {
      if (erreurs.length < 20) erreurs.push(`Ligne ${ligne} : nom ou catégorie manquant.`);
      return;
    }
    const prix = lirePrix(col("prix", v) ?? "", devise);
    if (prix === null) {
      if (erreurs.length < 20) erreurs.push(`Ligne ${ligne} : prix illisible pour « ${nom} ».`);
      return;
    }
    const taux = tva(col("tva", v)?.replace("%", "").trim());
    const joursLus = lireJoursCsv(col("jours", v));
    sortie.push({
      categorie,
      nom,
      description: texteLong(col("description", v), 500),
      prix,
      taux_tva: taux === "invalide" ? null : taux,
      service: lireServiceCsv(col("service", v)),
      jours: joursLus ?? [1, 2, 3, 4, 5, 6, 7],
      mentions: listeCodes(col("mentions", v), MENTIONS),
      allergenes: listeCodes(col("allergenes", v), ALLERGENES),
      statut: lireStatutCsv(col("statut", v)),
    });
  });
  return { lignes: sortie, erreurs };
}

// --- Brouillon d'import (IA) ------------------------------------------------------

export type ProduitBrouillon = { nom: string; description: string | null; prix: number | null; options: string[]; inclure: boolean };
export type BrouillonMenu = {
  categories: { nom: string; produits: ProduitBrouillon[] }[];
  groupes: { nom: string; choix: "unique" | "multiple"; options: { nom: string; prix: number }[]; inclure: boolean }[];
  remarques: string[];
};

// Normalise un brouillon (réponse de l'IA ou version corrigée par le client) :
// longueurs, nombres, limites. Ne jette jamais : ce qui est illisible est
// laissé de côté.
export function normaliserBrouillon(v: unknown, devise: Devise): BrouillonMenu {
  const b = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const categories: BrouillonMenu["categories"] = [];
  let total = 0;
  for (const brute of Array.isArray(b.categories) ? b.categories.slice(0, LIMITES_MENU.categories) : []) {
    const c = (brute ?? {}) as Record<string, unknown>;
    const nom = texte(c.nom, 60) || "Sans catégorie";
    const produits: ProduitBrouillon[] = [];
    for (const bp of Array.isArray(c.produits) ? c.produits : []) {
      if (total >= LIMITES_MENU.produits) break;
      const p = (bp ?? {}) as Record<string, unknown>;
      const nomP = texte(p.nom, 80);
      if (!nomP) continue;
      total++;
      produits.push({
        nom: nomP,
        description: texteLong(p.description, 500),
        prix: p.prix === null || p.prix === undefined || p.prix === "" ? null : lirePrix(p.prix, devise),
        options: Array.isArray(p.options) ? p.options.map((o) => texte(o, 60)).filter(Boolean).slice(0, 10) : [],
        inclure: p.inclure !== false,
      });
    }
    if (produits.length) categories.push({ nom, produits });
  }
  const groupes: BrouillonMenu["groupes"] = [];
  for (const brute of Array.isArray(b.groupes) ? b.groupes.slice(0, 20) : []) {
    const g = (brute ?? {}) as Record<string, unknown>;
    const nom = texte(g.nom, 60);
    const options = (Array.isArray(g.options) ? g.options : [])
      .map((o) => {
        const x = (o ?? {}) as Record<string, unknown>;
        return { nom: texte(x.nom, 60), prix: lirePrix(x.prix ?? 0, devise) ?? 0 };
      })
      .filter((o) => o.nom)
      .slice(0, LIMITES_MENU.optionsParGroupe);
    if (nom && options.length) groupes.push({ nom, choix: g.choix === "multiple" ? "multiple" : "unique", options, inclure: g.inclure !== false });
  }
  const remarques = Array.isArray(b.remarques) ? b.remarques.map((r) => texte(r, 200)).filter(Boolean).slice(0, 10) : [];
  return { categories, groupes, remarques };
}

// Plats retenus mais encore sans prix : la validation est refusée tant
// qu'il en reste (rien n'est publié sans prix vérifié).
export function produitsSansPrix(b: BrouillonMenu) {
  return b.categories.flatMap((c) => c.produits.filter((p) => p.inclure && p.prix === null).map((p) => p.nom));
}

export function resumeBrouillon(b: BrouillonMenu) {
  const produits = b.categories.reduce((t, c) => t + c.produits.filter((p) => p.inclure).length, 0);
  return { categories: b.categories.filter((c) => c.produits.some((p) => p.inclure)).length, produits, groupes: b.groupes.filter((g) => g.inclure).length };
}

// Coût de l'import en crédits : par photo ou page de PDF lue.
export function pagesFacturees(nbPages: number) {
  return Math.max(1, Math.min(nbPages, LIMITES_MENU.pagesImport * 2));
}

// Plat du menu compact.
export type ProduitCompact = MenuCompact["categories"][number]["produits"][number];

// Options d'un plat ajouté d'un appui : groupe obligatoire à une seule
// option → cette option ; groupe obligatoire à plusieurs options (taille,
// cuisson, glaçons) → question au client, un groupe par message, sauf choix
// déjà fait ; groupes facultatifs : rien (jamais choisi à la place du client).
export function optionsParBouton(p: ProduitCompact, choisis: number[]): { options: { groupe: string; nom: string; prix: number }[] } | { question: { groupe: string; options: { nom: string; prix: number }[] } } {
  const options: { groupe: string; nom: string; prix: number }[] = [];
  let i = 0;
  for (const g of p.options ?? []) {
    if (!g.obligatoire || !g.options.length) continue;
    if (g.options.length === 1) {
      options.push({ groupe: g.nom, nom: g.options[0].nom, prix: g.options[0].prix });
      continue;
    }
    const c = choisis[i++];
    if (c === undefined || !g.options[c]) return { question: { groupe: g.nom, options: g.options } };
    options.push({ groupe: g.nom, nom: g.options[c].nom, prix: g.options[c].prix });
  }
  return { options };
}

// Le plat demande-t-il une question avant d'être ajouté d'un appui ?
export const demandeQuestionOption = (p: ProduitCompact) => "question" in optionsParBouton(p, []);

