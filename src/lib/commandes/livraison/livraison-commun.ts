// ============================================================================
// AkilAI Connect : cadre commun des prestataires de livraison (migration 049).
// Logique sans dépendance serveur, partagée par l'écran (navigateur), le
// serveur et les outils de l'assistant. Chaque prestataire (Uber Direct,
// Stuart) traduit ses statuts vers les statuts communs ci-dessous ; les
// cartes de commande, les messages au client, les alertes et le mode manuel
// ne connaissent que ces statuts.
// ============================================================================

export type Prestataire = "uber_direct" | "stuart";
export const PRESTATAIRES: Prestataire[] = ["uber_direct", "stuart"];
export const NOMS_PRESTATAIRES: Record<Prestataire, string> = { uber_direct: "Uber Direct", stuart: "Stuart" };
// Nom court dans les messages au client et les libellés (« un livreur Uber »).
export const NOMS_COURTS: Record<Prestataire, string> = { uber_direct: "Uber", stuart: "Stuart" };
// Préfixe des clés de suivi_client (« uber_suivi », « stuart_assigne »…).
export const PREFIXES_SUIVI: Record<Prestataire, string> = { uber_direct: "uber", stuart: "stuart" };

export const estPrestataire = (v: unknown): v is Prestataire => v === "uber_direct" || v === "stuart";

// --- Réglages ---------------------------------------------------------------------------

// Quand les deux prestataires sont connectés : celui de l'expédition choisie
// en priorité, ou le moins cher (devis demandés aux deux au récapitulatif).
export type ChoixPrestataire = "priorite" | "moins_cher";
export type TailleColis = "xsmall" | "small" | "medium" | "large" | "xlarge";
export const TAILLES_COLIS: TailleColis[] = ["xsmall", "small", "medium", "large", "xlarge"];
export const LIBELLES_TAILLES: Record<TailleColis, string> = {
  xsmall: "Très petit (une boisson, un dessert)",
  small: "Petit (sac de repas habituel)",
  medium: "Moyen (plusieurs sacs)",
  large: "Grand (commande de groupe)",
  xlarge: "Très grand (traiteur)",
};

// Ordre d'essai des prestataires connectés : l'expédition choisie d'abord,
// puis l'autre (bascule).
export function ordrePrestataires(expedition: string, connectes: Prestataire[]): Prestataire[] {
  const premier = estPrestataire(expedition) ? expedition : "uber_direct";
  return [premier, ...PRESTATAIRES.filter((p) => p !== premier)].filter((p) => connectes.includes(p));
}

// --- Statuts communs ----------------------------------------------------------------------

export type StatutCourseActive = "recherche" | "vers_restaurant" | "recuperee" | "vers_client" | "livree" | "annulee" | "retournee";
export type StatutLivraison = StatutCourseActive | "a_creer" | "creation" | "erreur" | "echec";
export const STATUTS_COURSE: StatutCourseActive[] = ["recherche", "vers_restaurant", "recuperee", "vers_client", "livree", "annulee", "retournee"];
export const STATUTS_EN_COURS: StatutLivraison[] = ["recherche", "vers_restaurant", "recuperee", "vers_client"];
export const STATUTS_FINAUX: StatutLivraison[] = ["livree", "annulee", "retournee"];
// Une annulation n'est possible qu'avant la récupération de la commande.
export const STATUTS_ANNULABLES: StatutLivraison[] = ["recherche", "vers_restaurant"];

export function libelleStatutLivraison(s: StatutLivraison, p: Prestataire) {
  const n = NOMS_COURTS[p];
  const libelles: Record<StatutLivraison, string> = {
    a_creer: `Course ${n} à commander`,
    creation: `Commande de la course ${n}…`,
    erreur: `Course ${n} : nouvel essai en cours`,
    echec: `Course ${n} impossible`,
    recherche: `${n} cherche un livreur`,
    vers_restaurant: "Livreur en route vers le restaurant",
    recuperee: "Commande récupérée par le livreur",
    vers_client: "Livreur en route vers le client",
    livree: "Livrée",
    annulee: `Course ${n} annulée`,
    retournee: "Commande rapportée au restaurant",
  };
  return libelles[s];
}

const RANG: Record<StatutCourseActive, number> = { recherche: 0, vers_restaurant: 1, recuperee: 2, vers_client: 3, livree: 4, annulee: 4, retournee: 5 };

// Un webhook peut arriver en retard ou en double : on ne revient jamais à une
// étape antérieure (sauf « retournee » après « annulee », qui suit un retour).
export function avanceStatutLivraison(actuel: StatutLivraison | null, nouveau: StatutCourseActive) {
  if (!actuel || !(STATUTS_COURSE as string[]).includes(actuel)) return true;
  if (actuel === nouveau) return false;
  if (actuel === "livree" || actuel === "retournee") return false;
  return RANG[nouveau] >= RANG[actuel as StatutCourseActive];
}

// --- Course renvoyée par un prestataire ---------------------------------------------------

// Livreur : nom (tel que donné par le prestataire) et véhicule seulement,
// jamais le téléphone ni la position.
export type LivreurCourse = { nom: string | null; vehicule: string | null; note: number | null };

export type EtatCourse = {
  id: string | null;
  job_id?: string | null;
  statut: StatutCourseActive | null;
  suivi_url?: string | null;
  frais?: number | null;
  devise?: string | null;
  mode_test?: boolean | null;
  livreur?: LivreurCourse | null;
  retrait_eta?: string | null;
  arrivee_eta?: string | null;
  // Raison donnée par le prestataire (annulation, retour), en clair.
  raison?: string | null;
  // Aucun livreur trouvé (Uber : annulée par Uber avant la récupération ;
  // Stuart : no_supply, job_expired, job expiré).
  sans_livreur?: boolean;
  // Annulée par le prestataire (et pas par le restaurant via AkilAI).
  annulee_par_prestataire?: boolean;
};

// --- Erreurs ------------------------------------------------------------------------------

// Erreur d'un prestataire, traduite pour l'équipe. « definitif » : inutile de
// réessayer chez le même prestataire ; « livraisonImpossible » : adresse ou
// secteur refusé ; « sansLivreur » : aucun livreur disponible.
export class ErreurLivraison extends Error {
  status: number | null;
  code: string | null;
  definitif: boolean;
  livraisonImpossible: boolean;
  sansLivreur: boolean;
  constructor(message: string, o: { status?: number | null; code?: string | null; definitif?: boolean; livraisonImpossible?: boolean; sansLivreur?: boolean } = {}) {
    super(message);
    this.name = "ErreurLivraison";
    this.status = o.status ?? null;
    this.code = o.code ?? null;
    this.definitif = o.definitif ?? true;
    this.livraisonImpossible = o.livraisonImpossible ?? false;
    this.sansLivreur = o.sansLivreur ?? false;
  }
}

// --- Montants -----------------------------------------------------------------------------

export type DeviseLivraison = "XOF" | "EUR";
export const arrondiDevise = (n: number, devise: DeviseLivraison) => (devise === "XOF" ? Math.round(n) : Math.round(n * 100) / 100);

// Devis d'un prestataire (avant ajustement du restaurant).
export type DevisPrestataire = { reference: string | null; tarif: number; devise: string; expire_le: string; livraison_eta: string | null };

// Devis comparé (mode « le moins cher »), gardé avec le devis retenu.
export type DevisCompare = { prestataire: Prestataire; tarif: number | null; devise: string | null; erreur: string | null };

// Écart à la charge du restaurant quand la course est passée chez l'autre
// prestataire : coût réel − coût prévu (devis du premier). Jamais facturé au
// client.
export function ecartBascule(c: { livraison_bascule_de?: string | null; livraison_frais?: number | null; livraison_frais_prevus?: number | null }) {
  if (!c.livraison_bascule_de || c.livraison_frais == null || c.livraison_frais_prevus == null) return null;
  const e = Math.round((Number(c.livraison_frais) - Number(c.livraison_frais_prevus)) * 100) / 100;
  return e > 0 ? e : 0;
}

// Délais des nouveaux essais de création (1, 2 puis 5 min), puis bascule
// vers l'autre prestataire ou mode manuel.
export const ESSAIS_COURSE_MINUTES = [1, 2, 5];

// Masque d'un identifiant collé (aperçu affiché dans Réglages).
export const apercuIdentifiant = (id: string) => (id.length <= 8 ? "••••" : `${id.slice(0, 4)}••••${id.slice(-4)}`);

// Adresse en texte libre (même forme pour le devis et la course).
export type AdresseCourse = { texte: string | null; quartier: string | null; code_postal: string | null; latitude: number | null; longitude: number | null };
export function adresseTexteCourse(a: AdresseCourse) {
  const ville = (a as { ville?: string | null }).ville ?? null;
  const cpVille = [a.code_postal && !(a.texte ?? "").includes(a.code_postal) ? a.code_postal : null, ville && !(a.texte ?? "").toLowerCase().includes(ville.toLowerCase()) ? ville : null].filter(Boolean).join(" ");
  const parts = [a.texte, cpVille || null, a.quartier && !(a.texte ?? "").toLowerCase().includes(a.quartier.toLowerCase()) ? a.quartier : null];
  return parts.filter(Boolean).join(", ").slice(0, 400);
}

export type Retrait = { nom: string; adresse: string; latitude: number | null; longitude: number | null; telephone: string };
export type ArticleCourse = { nom: string; quantite: number; prix_unitaire: number; options: { nom: string }[]; choix: { nom: string }[] };
export const tronquer = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1)}…`);
export const nomArticleCourse = (a: ArticleCourse) => [a.nom, ...a.choix.map((x) => x.nom), ...a.options.map((o) => o.nom)].join(" · ");
