import { lireExperience, EXPERIENCE_DEFAUT, type ReglagesExperience, type Remise } from "./experience-commun";
import { MOTS_METIER, type MotsMetier } from "@/lib/commandes/mots-metier";
import { nomModeleSuivi, texteMessageSuivi, type CleModeleSuivi, type MessagesSuiviPerso, type TypeMessageSuivi } from "./suivi-messages-commun";
import { utcVersLocal, FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { normaliserTelephone } from "@/lib/crm/import";
import { couper, formaterPrix, lirePrix, optionsParBouton, type Devise, type MenuCompact } from "./menu-commun";
import { DELAI_LIEN_DEFAUT, DELAIS_LIEN, DELAIS_RAPPEL_PAIEMENT, FOURNISSEURS_PAIEMENT, RAPPEL_PAIEMENT_DEFAUT, type ChoixEnLigne, type Fournisseur } from "./paiements/paiements-commun";
import { AJUSTEMENT_DEFAUT, AVANCE_DEFAUT, AVANCES_MINUTES, validerAjustement, type AjustementUber, type CreationCourse, type FraisMode } from "./uber/uber-commun";
import { TAILLES_COLIS, type ChoixPrestataire, type DevisCompare, type LivreurCourse, type Prestataire, type StatutLivraison, type TailleColis } from "./livraison/livraison-commun";
import type { RefusGeocodage } from "./geocodage";
import { type MetierCommande } from "@/lib/commandes/metiers-commun";

// ============================================================================
// Module Restaurant, étape R1-b : commande conversationnelle et réception des
// commandes (migration 045). Logique sans dépendance serveur, partagée par
// l'écran (navigateur), le serveur et les outils de l'assistant : réglages
// (modes, retrait, cadence, livraison, paiement), panier, prix, zones de
// livraison, créneaux, vente additionnelle, récapitulatif, statuts.
//
// AkilAI prend et transmet les commandes : ce n'est pas une caisse. Le
// paiement est noté et confirmé à la main (« Payée »), ou en ligne sur le
// compte du restaurant (R1-c, paiements/).
// ============================================================================

export type ModeCommande = "sur_place" | "a_emporter" | "livraison";
export type ModePaiement = "sur_place" | "livraison" | "lien" | "en_ligne";
export type StatutCommande = "attente_paiement" | "nouvelle" | "acceptee" | "en_preparation" | "prete" | "en_livraison" | "terminee" | "refusee" | "annulee";
export type StatutPaiementCommande = "a_payer" | "payee" | "a_rembourser" | "remboursee";
export type TypeZone = "rayon" | "quartiers" | "codes_postaux";

export type ZoneLivraison = { id: string; nom: string; type: TypeZone; rayon_km: number | null; valeurs: string[]; frais: number };
export type Livreur = { id: string; nom: string; telephone: string; accord_le: string | null };
export type ReglagesLivraison = {
  zones: ZoneLivraison[];
  minimum: number;
  seuil_gratuit: number | null;
  delai_minutes: number;
  expedition: Expedition;
  livreurs: Livreur[];
  prestataire: string | null;
  // Prestataires de livraison (Uber Direct, migration 048 ; Stuart et cadre
  // commun, migration 049) : frais par zone ou tarif du prestataire (devis au
  // récapitulatif, ajusté par le restaurant), moment de création de la
  // course. Les clés uber_* gardent leur nom et valent pour les deux.
  frais_mode: FraisMode;
  uber_ajustement: AjustementUber;
  uber_creation: CreationCourse;
  uber_avance_minutes: number;
  // Les deux prestataires connectés : celui de l'expédition en priorité, ou
  // le moins cher (devis demandés aux deux au récapitulatif).
  choix_prestataire: ChoixPrestataire;
  // Taille du colis transmise à Stuart.
  stuart_colis: TailleColis;
};
// « caisse » : la livraison est gérée par la caisse de l'établissement via
// HubRise (migration 050) ; AkilAI ne commande aucune course, il transmet
// l'adresse, les frais et les instructions dans la commande et suit les
// statuts de livraison qui remontent par HubRise.
export type Expedition = "livreurs" | "prestataire" | "uber_direct" | "stuart" | "caisse";
const lireExpedition = (v: unknown): Expedition => (v === "prestataire" || v === "uber_direct" || v === "stuart" || v === "caisse" ? v : "livreurs");
export const parCaisse = (l: Pick<ReglagesLivraison, "expedition">) => l.expedition === "caisse";
// Expédition par un prestataire connecté (Uber Direct ou Stuart).
export const parPrestataire = (l: Pick<ReglagesLivraison, "expedition">) => l.expedition === "uber_direct" || l.expedition === "stuart";
// Frais au tarif du prestataire : actif seulement avec l'expédition par un
// prestataire connecté.
export const fraisAuTarifPrestataire = (l: Pick<ReglagesLivraison, "expedition" | "frais_mode">) => parPrestataire(l) && l.frais_mode === "uber";
// Caisse (HubRise) et prestataire connecté dans AkilAI en même temps : deux
// livreurs pourraient être commandés pour la même commande.
export function messageDoubleCourse(prestataire: string) {
  return `Risque de double course : ${prestataire} est connecté à cet établissement dans AkilAI. Si votre caisse gère aussi les livraisons via HubRise, deux livreurs pourraient être commandés et facturés pour la même commande. Déconnectez ${prestataire} dans AkilAI, ou choisissez un autre mode d'expédition.`;
}
export const MESSAGE_DOUBLE_COURSE_CAISSE =
  "Risque de double course : les livraisons de cet établissement sont gérées par votre caisse (HubRise). Connecter aussi un prestataire dans AkilAI pourrait faire commander deux livreurs pour la même commande. Choisissez d'abord un autre mode d'expédition.";
export const MESSAGE_CAISSE_NON_CONNECTEE = "Connectez d'abord HubRise (Réglages → Connexions) et activez l'envoi des commandes à la caisse.";

export type ReglagesPaiement = {
  sur_place: boolean;
  a_la_livraison: boolean;
  lien_actif: boolean;
  lien_texte: string | null;
  // R1-c : paiement en ligne par mode (compte du restaurant connecté).
  en_ligne: Record<ModeCommande, ChoixEnLigne>;
  delai_lien_minutes: number;
  // Relance du lien non payé (minutes après la validation), une seule fois.
  rappel_minutes: number;
  // Exception temporaire (établissement de démonstration en France) :
  // paiement à la livraison gardé tant qu'aucun paiement en ligne n'est
  // connecté ; retirée toute seule à la connexion d'un compte de paiement.
  exception_livraison?: boolean;
  // Stripe : moyens activés dans le tableau de bord Stripe (Bancontact,
  // EPS…) en plus de la carte ; faux par défaut = carte, Apple Pay et
  // Google Pay seulement.
  stripe_tous_moyens?: boolean;
  // Devise de l'établissement (lue avec la ligne, jamais enregistrée ici) :
  // règles par pays (EUR = France, XOF = Sénégal).
  devise?: string | null;
};

export type ReglagesCommande = {
  commandes_actives: boolean;
  modes: ModeCommande[];
  preparation_minutes: number;
  intervalle_retrait_minutes: 15 | 30 | 60;
  delai_acceptation_minutes: number;
  // Commandes payées en ligne acceptées tout de suite (migration 076).
  acceptation_auto_payees: boolean;
  cadence_max_par_creneau: number | null;
  pause_jusqu_au: string | null;
  livraison: ReglagesLivraison;
  paiement: ReglagesPaiement;
  paiement_connecte: Fournisseur | null;
  channel_account_id: string | null;
  // R1-d : ton, frais de service, offres.
  experience: ReglagesExperience;
};

export const COLONNES_REGLAGES =
  "commandes_actives, modes, preparation_minutes, intervalle_retrait_minutes, delai_acceptation_minutes, acceptation_auto_payees, cadence_max_par_creneau, pause_jusqu_au, livraison, paiement, paiement_connecte, channel_account_id, experience";

export const MODES: { code: ModeCommande; libelle: string }[] = [
  { code: "sur_place", libelle: "Sur place" },
  { code: "a_emporter", libelle: "À emporter" },
  { code: "livraison", libelle: "Livraison" },
];
export const libelleMode = (m: string) => MODES.find((x) => x.code === m)?.libelle ?? m;

export const PAIEMENTS: { code: ModePaiement; libelle: string }[] = [
  { code: "sur_place", libelle: "Sur place" },
  { code: "livraison", libelle: "À la livraison" },
  { code: "lien", libelle: "Lien ou numéro de paiement" },
  { code: "en_ligne", libelle: "Paiement en ligne" },
];
export const libellePaiement = (p: string) => PAIEMENTS.find((x) => x.code === p)?.libelle ?? p;

export const STATUTS_COMMANDE: { code: StatutCommande; libelle: string; ton: "bleu" | "attention" | "succes" | "neutre" | "erreur" }[] = [
  { code: "attente_paiement", libelle: "En attente de paiement", ton: "neutre" },
  { code: "nouvelle", libelle: "Nouvelle", ton: "attention" },
  { code: "acceptee", libelle: "Acceptée", ton: "bleu" },
  { code: "en_preparation", libelle: "En préparation", ton: "bleu" },
  { code: "prete", libelle: "Prête", ton: "succes" },
  { code: "en_livraison", libelle: "En livraison", ton: "succes" },
  { code: "terminee", libelle: "Terminée", ton: "neutre" },
  { code: "refusee", libelle: "Refusée", ton: "erreur" },
  { code: "annulee", libelle: "Annulée", ton: "erreur" },
];

export const STATUTS_PAIEMENT: { code: StatutPaiementCommande; libelle: string; ton: "attention" | "succes" | "neutre" | "erreur" }[] = [
  { code: "a_payer", libelle: "À payer", ton: "neutre" },
  { code: "payee", libelle: "Payée", ton: "succes" },
  { code: "a_rembourser", libelle: "À rembourser", ton: "attention" },
  { code: "remboursee", libelle: "Remboursée", ton: "neutre" },
];
export const libelleStatutCommande = (s: string) => STATUTS_COMMANDE.find((x) => x.code === s)?.libelle ?? s;

// Colonnes de l'écran Commandes (cuisine).
export const COLONNES_CUISINE: { id: string; titre: string; statuts: StatutCommande[] }[] = [
  { id: "nouvelles", titre: "Nouvelles", statuts: ["nouvelle"] },
  { id: "preparation", titre: "En préparation", statuts: ["acceptee", "en_preparation"] },
  { id: "pretes", titre: "Prêtes / En livraison", statuts: ["prete", "en_livraison"] },
  { id: "terminees", titre: "Terminées", statuts: ["terminee"] },
];

// Transitions permises depuis l'écran (le refus et l'acceptation ont leurs
// propres actions).
export const TRANSITIONS: Record<StatutCommande, StatutCommande[]> = {
  attente_paiement: [],
  nouvelle: [],
  acceptee: ["en_preparation", "prete", "terminee"],
  en_preparation: ["prete", "terminee"],
  prete: ["en_livraison", "terminee"],
  en_livraison: ["terminee"],
  terminee: [],
  refusee: [],
  annulee: [],
};

export const DUREES_PAUSE: { minutes: number | null; libelle: string }[] = [
  { minutes: 15, libelle: "15 minutes" },
  { minutes: 30, libelle: "30 minutes" },
  { minutes: 60, libelle: "1 heure" },
  { minutes: 120, libelle: "2 heures" },
  { minutes: null, libelle: "Jusqu'à la reprise manuelle" },
];
// « Jusqu'à la reprise manuelle » : une date lointaine (le bouton Reprendre la lève).
export const PAUSE_MANUELLE_JOURS = 30;
// Pause de plus d'une journée : la reprise n'a pas d'heure connue. Aucune
// commande n'est préparée d'avance (elle était promise « pour jeu. 28 »).
export const estPauseSansReprise = (fin: Date | null | undefined, maintenant: Date) => !!fin && fin.getTime() - maintenant.getTime() > 24 * 3600_000;


export const LIMITES_COMMANDE = {
  tables: 200,
  zones: 20,
  valeursParZone: 100,
  livreurs: 20,
  articles: 30,
  quantite: 20,
  remarque: 200,
};

export const SEUIL_RAPPEL_PANIER_MS = 60 * 60_000;
export const EXPIRATION_PANIER_MS = 2 * 3600_000;
export const PAS_CRENEAU_MINUTES = 15;

export const REGLAGES_DEFAUT: ReglagesCommande = {
  commandes_actives: false,
  modes: [],
  preparation_minutes: 20,
  intervalle_retrait_minutes: 15,
  delai_acceptation_minutes: 10,
  acceptation_auto_payees: false,
  cadence_max_par_creneau: null,
  pause_jusqu_au: null,
  livraison: { zones: [], minimum: 0, seuil_gratuit: null, delai_minutes: 30, expedition: "livreurs", livreurs: [], prestataire: null, frais_mode: "zones", uber_ajustement: { ...AJUSTEMENT_DEFAUT }, uber_creation: "prete", uber_avance_minutes: AVANCE_DEFAUT, choix_prestataire: "priorite", stuart_colis: "small" },
  paiement: { sur_place: true, a_la_livraison: true, lien_actif: false, lien_texte: null, en_ligne: { sur_place: "non", a_emporter: "non", livraison: "non" }, delai_lien_minutes: DELAI_LIEN_DEFAUT, rappel_minutes: RAPPEL_PAIEMENT_DEFAUT },
  paiement_connecte: null,
  channel_account_id: null,
  experience: EXPERIENCE_DEFAUT,
};

// --- Lecture et validation des réglages ----------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const estUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
function texte(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}
function entier(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
const objet = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const idCourt = () => Math.random().toString(36).slice(2, 10);

export function lireReglagesLivraison(v: unknown): ReglagesLivraison {
  const o = objet(v);
  const d = REGLAGES_DEFAUT.livraison;
  return {
    zones: Array.isArray(o.zones) ? (o.zones as ZoneLivraison[]) : [],
    minimum: typeof o.minimum === "number" ? o.minimum : 0,
    seuil_gratuit: typeof o.seuil_gratuit === "number" ? o.seuil_gratuit : null,
    delai_minutes: typeof o.delai_minutes === "number" ? o.delai_minutes : d.delai_minutes,
    expedition: lireExpedition(o.expedition),
    livreurs: Array.isArray(o.livreurs) ? (o.livreurs as Livreur[]) : [],
    prestataire: typeof o.prestataire === "string" && o.prestataire ? o.prestataire : null,
    frais_mode: o.frais_mode === "uber" ? "uber" : "zones",
    uber_ajustement: lireAjustement(o.uber_ajustement),
    uber_creation: o.uber_creation === "avance" ? "avance" : "prete",
    uber_avance_minutes: (AVANCES_MINUTES as readonly number[]).includes(Number(o.uber_avance_minutes)) ? Number(o.uber_avance_minutes) : AVANCE_DEFAUT,
    choix_prestataire: o.choix_prestataire === "moins_cher" ? "moins_cher" : "priorite",
    stuart_colis: TAILLES_COLIS.find((t) => t === o.stuart_colis) ?? "small",
  };
}

function lireAjustement(v: unknown): AjustementUber {
  const o = objet(v);
  if (o.mode !== "marge" && o.mode !== "prise_en_charge") return { ...AJUSTEMENT_DEFAUT };
  return { mode: o.mode, pourcentage: typeof o.pourcentage === "number" ? o.pourcentage : 0, fixe: typeof o.fixe === "number" ? o.fixe : 0 };
}

// Règles de paiement par pays (devise de l'établissement) :
// - France (EUR) : la livraison se paie en ligne avant l'envoi de la
//   commande ; le paiement à la livraison n'est pas proposé par défaut
//   (activable avec un avertissement) ; retrait et sur place : en ligne et/ou
//   sur place au choix du restaurant.
// - Sénégal (XOF) : paiement à la livraison (espèces, Wave, Orange Money au
//   livreur) proposé, en plus du paiement en ligne si un fournisseur est
//   connecté.
export const paiementFrance = (devise: string | null | undefined) => devise === "EUR";
export function enLigneParDefaut(devise: string | null | undefined): Record<ModeCommande, ChoixEnLigne> {
  return paiementFrance(devise) ? { livraison: "obligatoire", a_emporter: "choix", sur_place: "choix" } : { livraison: "choix", a_emporter: "choix", sur_place: "choix" };
}
export const AVERTISSEMENT_LIVRAISON_FRANCE =
  "En France, le paiement à la livraison est déconseillé : le livreur n'encaisse généralement rien, et une commande non payée peut ne jamais être réglée. Préférez le paiement en ligne avant l'envoi de la commande.";
export const MESSAGE_LIVRAISON_SANS_PAIEMENT =
  "La livraison n'est pas proposée à vos clients : en France, elle se paie en ligne avant l'envoi de la commande, et aucun compte de paiement n'est connecté. Connectez Stripe (ou un autre fournisseur) ci-dessous pour la proposer.";

export function lireReglagesPaiement(v: unknown, devise: string | null = null, connecte = false): ReglagesPaiement {
  const o = objet(v);
  const d = REGLAGES_DEFAUT.paiement;
  const france = paiementFrance(devise);
  return {
    sur_place: typeof o.sur_place === "boolean" ? o.sur_place : d.sur_place,
    a_la_livraison: typeof o.a_la_livraison === "boolean" ? o.a_la_livraison : france ? false : d.a_la_livraison,
    lien_actif: o.lien_actif === true,
    lien_texte: typeof o.lien_texte === "string" && o.lien_texte ? o.lien_texte : null,
    // Paiement en ligne jamais réglé : valeurs par défaut du pays dès qu'un
    // compte est connecté.
    en_ligne: o.en_ligne === undefined && connecte ? enLigneParDefaut(devise) : lireEnLigne(o.en_ligne),
    exception_livraison: o.exception_livraison === true,
    stripe_tous_moyens: o.stripe_tous_moyens === true,
    devise,
    delai_lien_minutes: DELAIS_LIEN.includes(Number(o.delai_lien_minutes)) ? Number(o.delai_lien_minutes) : DELAI_LIEN_DEFAUT,
    rappel_minutes: DELAIS_RAPPEL_PAIEMENT.includes(Number(o.rappel_minutes)) ? Number(o.rappel_minutes) : RAPPEL_PAIEMENT_DEFAUT,
  };
}

function lireEnLigne(v: unknown): Record<ModeCommande, ChoixEnLigne> {
  const o = objet(v);
  const lire = (x: unknown): ChoixEnLigne => (x === "obligatoire" || x === "choix" ? x : "non");
  return { sur_place: lire(o.sur_place), a_emporter: lire(o.a_emporter), livraison: lire(o.livraison) };
}

// Ligne de restaurant_etablissements → réglages typés.
export function lireReglages(ligne: Record<string, unknown>): ReglagesCommande {
  const modes = Array.isArray(ligne.modes) ? (ligne.modes as string[]).filter((m): m is ModeCommande => MODES.some((x) => x.code === m)) : [];
  const intervalle = ligne.intervalle_retrait_minutes;
  return {
    commandes_actives: ligne.commandes_actives === true,
    modes,
    preparation_minutes: typeof ligne.preparation_minutes === "number" ? ligne.preparation_minutes : REGLAGES_DEFAUT.preparation_minutes,
    intervalle_retrait_minutes: intervalle === 30 || intervalle === 60 ? intervalle : 15,
    delai_acceptation_minutes: typeof ligne.delai_acceptation_minutes === "number" ? ligne.delai_acceptation_minutes : REGLAGES_DEFAUT.delai_acceptation_minutes,
    acceptation_auto_payees: ligne.acceptation_auto_payees === true,
    cadence_max_par_creneau: typeof ligne.cadence_max_par_creneau === "number" ? ligne.cadence_max_par_creneau : null,
    pause_jusqu_au: typeof ligne.pause_jusqu_au === "string" ? ligne.pause_jusqu_au : null,
    livraison: lireReglagesLivraison(ligne.livraison),
    paiement: lireReglagesPaiement(ligne.paiement, typeof ligne.devise === "string" ? ligne.devise : null, FOURNISSEURS_PAIEMENT.includes(ligne.paiement_connecte as Fournisseur)),
    paiement_connecte: FOURNISSEURS_PAIEMENT.includes(ligne.paiement_connecte as Fournisseur) ? (ligne.paiement_connecte as Fournisseur) : null,
    channel_account_id: typeof ligne.channel_account_id === "string" ? ligne.channel_account_id : null,
    experience: lireExperience(ligne.experience),
  };
}

export type SaisieReglagesCommande = Omit<ReglagesCommande, "pause_jusqu_au" | "livraison" | "paiement" | "paiement_connecte" | "experience">;

export function validerReglagesCommande(v: unknown): SaisieReglagesCommande | string {
  const o = objet(v);
  const modes = Array.isArray(o.modes) ? [...new Set(o.modes)].filter((m): m is ModeCommande => MODES.some((x) => x.code === m)) : [];
  const preparation = entier(o.preparation_minutes, 0, 240);
  if (preparation === null) return "Temps de préparation invalide (0 à 240 minutes).";
  const intervalle = Number(o.intervalle_retrait_minutes);
  if (![15, 30, 60].includes(intervalle)) return "Intervalle des créneaux de retrait invalide.";
  const delai = entier(o.delai_acceptation_minutes, 2, 60);
  if (delai === null) return "Délai d'acceptation invalide (2 à 60 minutes).";
  const cadence = o.cadence_max_par_creneau === null || o.cadence_max_par_creneau === "" || o.cadence_max_par_creneau === undefined ? null : entier(o.cadence_max_par_creneau, 1, 200);
  if (cadence === null && o.cadence_max_par_creneau !== null && o.cadence_max_par_creneau !== "" && o.cadence_max_par_creneau !== undefined) {
    return "Nombre maximum de commandes par créneau invalide (1 à 200).";
  }
  const actives = o.commandes_actives === true;
  if (actives && modes.length === 0) return "Choisissez au moins un mode de commande pour que l'assistant prenne les commandes.";
  const compte = o.channel_account_id === null || o.channel_account_id === "" || o.channel_account_id === undefined ? null : o.channel_account_id;
  if (compte !== null && !estUuid(compte)) return "Numéro WhatsApp invalide.";
  if (actives && compte === null) return MESSAGE_NUMERO_REQUIS;
  return {
    commandes_actives: actives,
    modes,
    preparation_minutes: preparation,
    intervalle_retrait_minutes: intervalle as 15 | 30 | 60,
    delai_acceptation_minutes: delai,
    acceptation_auto_payees: o.acceptation_auto_payees === true,
    cadence_max_par_creneau: cadence,
    channel_account_id: compte,
  };
}

// La prise de commande se fait sur un numéro WhatsApp choisi : sans lui,
// aucun assistant ne reçoit les outils de commande.
export const MESSAGE_NUMERO_REQUIS = "Choisissez le numéro WhatsApp sur lequel l'assistant prend les commandes de cet établissement.";

export function validerLivraison(v: unknown, devise: Devise): ReglagesLivraison | string {
  const o = objet(v);
  if (!Array.isArray(o.zones ?? [])) return "Zones invalides.";
  const zonesBrutes = (o.zones as unknown[] | undefined) ?? [];
  if (zonesBrutes.length > LIMITES_COMMANDE.zones) return `${LIMITES_COMMANDE.zones} zones au plus.`;
  const zones: ZoneLivraison[] = [];
  for (const brute of zonesBrutes) {
    const z = objet(brute);
    const nom = texte(z.nom, 60);
    if (!nom) return "Donnez un nom à chaque zone.";
    const type = z.type === "rayon" || z.type === "quartiers" || z.type === "codes_postaux" ? z.type : null;
    if (!type) return `Type de zone invalide (${nom}).`;
    const frais = lirePrix(z.frais ?? 0, devise);
    if (frais === null) return `Frais de livraison invalides (${nom}).`;
    let rayon: number | null = null;
    let valeurs: string[] = [];
    if (type === "rayon") {
      const r = typeof z.rayon_km === "string" ? Number(z.rayon_km.replace(",", ".")) : Number(z.rayon_km);
      if (!Number.isFinite(r) || r <= 0 || r > 100) return `Rayon invalide (${nom}) : entre 0,1 et 100 km.`;
      rayon = Math.round(r * 10) / 10;
    } else {
      const liste = Array.isArray(z.valeurs) ? z.valeurs : typeof z.valeurs === "string" ? z.valeurs.split(/[,;\n]/) : [];
      valeurs = [...new Set(liste.map((x) => texte(x, 60)).filter(Boolean))].slice(0, LIMITES_COMMANDE.valeursParZone);
      if (type === "codes_postaux" && valeurs.some((c) => !/^[0-9A-Za-z -]{2,10}$/.test(c))) return `Code postal invalide (${nom}).`;
      if (valeurs.length === 0) return `Indiquez au moins un ${type === "quartiers" ? "quartier" : "code postal"} pour la zone ${nom}.`;
    }
    zones.push({ id: typeof z.id === "string" && /^[a-z0-9]{4,12}$/.test(z.id) ? z.id : idCourt(), nom, type, rayon_km: rayon, valeurs, frais });
  }
  const minimum = lirePrix(o.minimum === "" || o.minimum === undefined || o.minimum === null ? 0 : o.minimum, devise);
  if (minimum === null) return "Minimum de commande invalide.";
  const seuil = o.seuil_gratuit === "" || o.seuil_gratuit === undefined || o.seuil_gratuit === null ? null : lirePrix(o.seuil_gratuit, devise);
  if (seuil === null && !(o.seuil_gratuit === "" || o.seuil_gratuit === undefined || o.seuil_gratuit === null)) return "Seuil de livraison offerte invalide.";
  const delai = entier(o.delai_minutes ?? 30, 0, 240);
  if (delai === null) return "Délai de livraison invalide (0 à 240 minutes).";
  const expedition = lireExpedition(o.expedition);
  const fraisMode: FraisMode = o.frais_mode === "uber" ? "uber" : "zones";
  if (fraisMode === "uber" && !parPrestataire({ expedition })) return "Le tarif du prestataire demande l'expédition des courses par Uber Direct ou Stuart.";
  if (o.stuart_colis !== undefined && !TAILLES_COLIS.some((t) => t === o.stuart_colis)) return "Taille de colis invalide.";
  const ajustement = validerAjustement(o.uber_ajustement, (x) => lirePrix(x, devise));
  if (typeof ajustement === "string") return ajustement;
  const avance = entier(o.uber_avance_minutes ?? AVANCE_DEFAUT, 0, 120);
  if (avance === null || !(AVANCES_MINUTES as readonly number[]).includes(avance)) return "Avance de création de la course invalide.";
  const livreursBruts = Array.isArray(o.livreurs) ? o.livreurs : [];
  if (livreursBruts.length > LIMITES_COMMANDE.livreurs) return `${LIMITES_COMMANDE.livreurs} livreurs au plus.`;
  const livreurs: Livreur[] = [];
  for (const brut of livreursBruts) {
    const l = objet(brut);
    const nom = texte(l.nom, 60);
    const telephone = typeof l.telephone === "string" ? normaliserTelephone(l.telephone) : null;
    if (!nom) return "Donnez un nom à chaque livreur.";
    if (!telephone) return `Numéro WhatsApp invalide pour ${nom} (format international, ex. +221 77 000 00 00).`;
    if (livreurs.some((x) => x.telephone === telephone)) return `Le numéro de ${nom} est déjà dans la liste.`;
    const accord = l.accord === true || (typeof l.accord_le === "string" && l.accord_le) ? (typeof l.accord_le === "string" && l.accord_le ? l.accord_le : new Date().toISOString()) : null;
    livreurs.push({ id: typeof l.id === "string" && /^[a-z0-9]{4,12}$/.test(l.id) ? l.id : idCourt(), nom, telephone, accord_le: accord });
  }
  return {
    zones,
    minimum,
    seuil_gratuit: seuil,
    delai_minutes: delai,
    expedition,
    livreurs,
    prestataire: texte(o.prestataire, 60) || null,
    frais_mode: fraisMode,
    uber_ajustement: ajustement,
    uber_creation: o.uber_creation === "avance" ? "avance" : "prete",
    uber_avance_minutes: avance,
    choix_prestataire: o.choix_prestataire === "moins_cher" ? "moins_cher" : "priorite",
    stuart_colis: TAILLES_COLIS.find((t) => t === o.stuart_colis) ?? "small",
  };
}

export function validerPaiement(v: unknown): ReglagesPaiement | string {
  const o = objet(v);
  const lienTexte = texte(o.lien_texte, 200) || null;
  const delai = Number(o.delai_lien_minutes ?? DELAI_LIEN_DEFAUT);
  if (!DELAIS_LIEN.includes(delai)) return "Délai de validité du lien invalide.";
  const rappel = Number(o.rappel_minutes ?? RAPPEL_PAIEMENT_DEFAUT);
  if (!DELAIS_RAPPEL_PAIEMENT.includes(rappel)) return "Délai de relance du paiement invalide.";
  if (rappel >= delai) return "La relance du paiement doit partir avant l'expiration du lien : choisissez un délai de relance plus court.";
  const p: ReglagesPaiement = {
    sur_place: o.sur_place === true,
    a_la_livraison: o.a_la_livraison === true,
    lien_actif: o.lien_actif === true,
    lien_texte: lienTexte,
    en_ligne: lireEnLigne(o.en_ligne),
    delai_lien_minutes: delai,
    rappel_minutes: rappel,
    exception_livraison: o.exception_livraison === true && o.a_la_livraison === true,
    stripe_tous_moyens: o.stripe_tous_moyens === true,
  };
  if (p.lien_actif && !p.lien_texte) return "Indiquez le lien ou le numéro de paiement (par exemple « Wave au 77 000 00 00 »).";
  const enLigne = Object.values(p.en_ligne).some((c) => c !== "non");
  if (!p.sur_place && !p.a_la_livraison && !p.lien_actif && !enLigne) return "Choisissez au moins un moyen de paiement.";
  return p;
}

export function validerNomTable(v: unknown): string | null {
  const t = texte(v, 30);
  return t || null;
}

// Paiements possibles pour un mode.
// Paiement en ligne (R1-c) : seulement si un compte est connecté ;
// « obligatoire » ne laisse que le paiement en ligne pour ce mode.
// Prestataire de livraison (Uber Direct, Stuart) : le livreur n'encaisse
// rien, le paiement « à la livraison » n'est pas proposé.
export function paiementsPossibles(mode: ModeCommande | null, p: ReglagesPaiement, connecte = false, livraisonPrestataire = false): ModePaiement[] {
  const enLigne = connecte && mode ? p.en_ligne[mode] : "non";
  if (enLigne === "obligatoire") return ["en_ligne"];
  const liste: ModePaiement[] = [];
  if (p.sur_place && mode !== "livraison") liste.push("sur_place");
  if (p.a_la_livraison && mode === "livraison" && !livraisonPrestataire) liste.push("livraison");
  if (p.lien_actif && p.lien_texte) liste.push("lien");
  if (enLigne === "choix") liste.push("en_ligne");
  return liste;
}

// Modes proposés au client : la livraison est retirée quand aucun moyen de
// paiement ne lui est possible (France sans paiement en ligne connecté ni
// paiement à la livraison).
export function modesProposes(r: Pick<ReglagesCommande, "modes" | "paiement" | "paiement_connecte" | "livraison">): ModeCommande[] {
  return r.modes.filter((m) => m !== "livraison" || paiementsPossibles("livraison", r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison)).length > 0);
}
export const livraisonSansPaiement = (r: Pick<ReglagesCommande, "modes" | "paiement" | "paiement_connecte" | "livraison">) => r.modes.includes("livraison") && !modesProposes(r).includes("livraison");

export const paiementEnLigneObligatoire = (mode: ModeCommande | null, p: ReglagesPaiement, connecte: boolean) => connecte && !!mode && p.en_ligne[mode] === "obligatoire";

// Vente additionnelle proposée (gardée au panier) et résultat enregistré sur
// la commande pour les statistiques.
export type VenteDetail = { type: string; ref_id: string | null; sous_total_avant: number; articles_avant: string[]; menu_vu?: boolean };
// proposee : proposition faite après le récapitulatif ; menu : groupe « Un
// petit extra ? » vu dans le menu WhatsApp (articles ajoutés depuis ce
// groupe marqués vente: "menu").
export type VenteMenu = { proposee: boolean; acceptee: boolean; montant: number };
export type VenteCommande = { type: string; proposee: boolean; acceptee: boolean; montant: number; menu?: VenteMenu };

export function venteMenu(articles: ArticlePanier[], vue: boolean): VenteMenu | null {
  const extras = articles.filter((a) => a.vente === "menu");
  if (!extras.length && !vue) return null;
  const montant = Math.round(extras.reduce((s, a) => s + a.prix_unitaire * a.quantite, 0) * 100) / 100;
  return { proposee: true, acceptee: extras.length > 0, montant };
}

export function resultatVente(detail: VenteDetail | null | undefined, articles: ArticlePanier[], mode: ModeCommande | null, seuil: number | null, menuVu = false): VenteCommande | null {
  const menu = venteMenu(articles, menuVu);
  const recap = resultatVenteRecap(detail, articles.filter((a) => a.vente !== "menu"), mode, seuil);
  if (!menu) return recap;
  return recap ? { ...recap, menu } : { type: "aucune", proposee: false, acceptee: false, montant: 0, menu };
}

function resultatVenteRecap(detail: VenteDetail | null | undefined, articles: ArticlePanier[], mode: ModeCommande | null, seuil: number | null): VenteCommande | null {
  if (!detail || detail.type === "aucune" || detail.type === "menu") return null;
  const st = sousTotal(articles);
  const nouveaux = articles.filter((a) => !detail.articles_avant.includes(a.id));
  let acceptee = false;
  if (detail.type === "suggestion" || detail.type === "boisson_dessert") acceptee = nouveaux.some((a) => a.ref_id === detail.ref_id || a.choix.some((c) => c.produit_id === detail.ref_id));
  else if (detail.type === "formule") acceptee = nouveaux.some((a) => a.type === "formule" && a.ref_id === detail.ref_id);
  else if (detail.type === "livraison_offerte") acceptee = mode === "livraison" && seuil != null && detail.sous_total_avant < seuil && st >= seuil;
  const montant = acceptee ? Math.max(0, Math.round((st - detail.sous_total_avant) * 100) / 100) : 0;
  return { type: detail.type, proposee: true, acceptee, montant };
}

// --- Panier --------------------------------------------------------------------

export type OptionChoisie = { groupe: string; nom: string; prix: number };
export type ChoixFormule = { etape: string; produit_id: string; nom: string; supplement: number };
export type ArticlePanier = {
  id: string;
  type: "produit" | "formule";
  ref_id: string;
  nom: string;
  quantite: number;
  prix_unitaire: number;
  options: OptionChoisie[];
  choix: ChoixFormule[];
  remarque: string | null;
  // Ajouté depuis le groupe « Un petit extra ? » du menu WhatsApp.
  vente?: "menu";
};
export type AdresseLivraison = {
  texte: string | null;
  quartier: string | null;
  code_postal: string | null;
  // Ville (saisie ou lue par le géocodage) : affichée dans le récapitulatif.
  ville?: string | null;
  // R1-d : adresse trouvée par le géocodage, à confirmer par le client
  // (carte de localisation) avant le calcul des frais.
  adresse_geocodee?: string | null;
  confirmee?: boolean | null;
  // Adresse écrite que le géocodage n'a pas su placer (rue différente de
  // celle écrite, résultat peu sûr) : la ville ou le code postal sont
  // demandés, jamais une autre rue acceptée à la place.
  introuvable?: RefusGeocodage | null;
  // Ville ou code postal ajoutés après « Je ne trouve pas… ».
  completee?: boolean;
  // Rue écrite sans ville ni code postal trouvée près de plusieurs
  // établissements du numéro : villes proposées en boutons (« Dans quelle ville ? »).
  villes_possibles?: string[] | null;
  latitude: number | null;
  longitude: number | null;
  zone: string | null;
};
export type Panier = {
  id?: string;
  etablissement_id: string;
  articles: ArticlePanier[];
  mode: ModeCommande | null;
  table_nom: string | null;
  creneau: string | null;
  adresse: AdresseLivraison | null;
  paiement: ModePaiement | null;
  nom_client: string | null;
  remarque: string | null;
  vente_additionnelle: string | null;
  vente_detail?: VenteDetail | null;
  recap_empreinte: string | null;
  recap_le: string | null;
  // Prestataire de livraison : devis du récapitulatif, téléphone du client
  // (hors WhatsApp).
  livraison_devis?: DevisPanier | null;
  telephone_client?: string | null;
  // R1-d : établissement choisi par le client (plusieurs établissements sur
  // le même numéro), code promo saisi.
  etablissement_choisi?: boolean;
  code_promo?: string | null;
  // Étape posée par le serveur (adresse, mode, paiement…) : le message libre
  // suivant est traité pour cette étape (migration 054).
  etape_attendue?: string | null;
  etape_posee_le?: string | null;
  // Mémoire client (migration 057) : prénom demandé une seule fois,
  // adresse habituelle refusée pour cette commande (« Autre adresse »).
  nom_demande_le?: string | null;
  adresse_habituelle_refusee?: boolean;
  // « Valider la commande » touché (migration 076) : empreinte des articles
  // à ce moment ; la commande part sans seconde confirmation tant qu'ils
  // n'ont pas changé.
  validation_demandee?: string | null;
  // Commande ni payée ni acceptée que ce panier complète (migration 088).
  commande_reprise_id?: string | null;
};

// Devis retenu au récapitulatif. quote_id : identifiant du devis chez Uber
// (Stuart n'en donne pas : null). compares : devis demandés aux deux
// prestataires (mode « le moins cher » ou repli).
export type DevisPanier = {
  prestataire?: Prestataire;
  quote_id: string | null;
  tarif: number;
  frais_client: number;
  devise: string;
  expire_le: string;
  adresse: string;
  livraison_eta: string | null;
  demande_le: string;
  compares?: DevisCompare[];
};

export function panierVide(etablissementId: string): Panier {
  return { etablissement_id: etablissementId, articles: [], mode: null, table_nom: null, creneau: null, adresse: null, paiement: null, nom_client: null, remarque: null, vente_additionnelle: null, recap_empreinte: null, recap_le: null };
}

export const sousTotal = (articles: ArticlePanier[]) => arrondir(articles.reduce((s, a) => s + a.prix_unitaire * a.quantite, 0));
const arrondir = (n: number) => Math.round(n * 100) / 100;

// Comparaison sans accents ni casse.
export function normaliser(t: string) {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Deux lignes identiques (même plat ou formule, mêmes options, choix et
// remarque) : regroupées en une seule avec la somme des quantités.
export function memeArticle(a: ArticlePanier, b: ArticlePanier) {
  const cle = (x: ArticlePanier) =>
    JSON.stringify([x.type, x.ref_id, x.options.map((o) => o.nom).sort(), x.choix.map((c) => `${c.etape ?? ""}:${c.produit_id}`).sort(), (x.remarque ?? "").trim().toLowerCase()]);
  return cle(a) === cle(b);
}

export function regrouperArticles(articles: ArticlePanier[]): ArticlePanier[] {
  const sortie: ArticlePanier[] = [];
  for (const a of articles) {
    const meme = sortie.find((x) => memeArticle(x, a) && x.prix_unitaire === a.prix_unitaire);
    if (meme) meme.quantite = Math.min(LIMITES_COMMANDE.quantite, meme.quantite + a.quantite);
    else sortie.push({ ...a });
  }
  return sortie;
}

// Ajoute un article au panier : une ligne identique voit sa quantité augmenter
// (jamais deux lignes « 1 × Burger Royal »).
export function ajouterArticle(articles: ArticlePanier[], a: ArticlePanier): ArticlePanier {
  const meme = articles.find((x) => memeArticle(x, a) && x.prix_unitaire === a.prix_unitaire);
  if (meme) {
    meme.quantite = Math.min(LIMITES_COMMANDE.quantite, meme.quantite + a.quantite);
    return meme;
  }
  articles.push(a);
  return a;
}

// « 6 rue de la pomme 31000 Toulouse » → adresse, code postal et ville.
export function separerAdresse(texte: string): { texte: string; code_postal: string | null; ville: string | null } {
  const t = texte.replace(/\s+/g, " ").trim();
  const m = /^(.*?)[,\s]+(\d{5})(?:[,\s]+([A-Za-zÀ-ÿ'’ -]{2,50}?))?[\s,.]*$/.exec(t);
  if (!m || !m[1].trim()) return { texte: t, code_postal: null, ville: null };
  return { texte: m[1].replace(/[,\s]+$/, "").trim(), code_postal: m[2], ville: m[3]?.trim() || null };
}

// Adresse complète affichée : rue, code postal et ville, quartier.
export function adresseComplete(a: Pick<AdresseLivraison, "texte" | "quartier" | "code_postal"> & { ville?: string | null } | null | undefined) {
  if (!a) return "";
  const base = (a.texte ?? "").trim();
  const n = normaliser(base);
  const cpVille = [a.code_postal && !n.includes(normaliser(a.code_postal)) ? a.code_postal : null, a.ville && !n.includes(normaliser(a.ville)) ? a.ville : null].filter(Boolean).join(" ");
  const quartier = a.quartier && !n.includes(normaliser(a.quartier)) ? a.quartier : null;
  return [base || null, cpVille || null, quartier].filter(Boolean).join(", ");
}

// Empreinte du contenu du panier (récapitulatif validé = même empreinte).
export function empreintePanier(p: Panier): string {
  const base = JSON.stringify([p.articles.map((a) => [a.ref_id, a.quantite, a.options.map((o) => o.nom), a.choix.map((c) => c.produit_id), a.remarque]), p.mode, p.table_nom, p.creneau, p.adresse?.texte, p.adresse?.zone, p.paiement, p.remarque]);
  let h = 0x811c9dc5;
  for (let i = 0; i < base.length; i++) {
    h ^= base.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// --- Zones de livraison --------------------------------------------------------

export function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.latitude - a.latitude);
  const dLon = r(b.longitude - a.longitude);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export type ResultatZone = { zone: ZoneLivraison } | { erreur: "position_requise" | "hors_zone" | "aucune_zone" };

// Première zone qui couvre l'adresse. Zone « rayon » : il faut la position
// partagée par le client (WhatsApp) et celle de l'établissement.
export function zonePour(
  adresse: AdresseLivraison,
  zones: ZoneLivraison[],
  origine: { latitude: number; longitude: number } | null
): ResultatZone {
  if (zones.length === 0) return { erreur: "aucune_zone" };
  const texteAdresse = normaliser([adresse.texte, adresse.quartier].filter(Boolean).join(" "));
  const codeSaisi = adresse.code_postal?.replace(/\s/g, "") ?? texteAdresse.match(/\b\d{5}\b/)?.[0] ?? null;
  let positionManquante = false;
  for (const zone of zones) {
    if (zone.type === "quartiers") {
      const quartier = adresse.quartier ? normaliser(adresse.quartier) : null;
      if (zone.valeurs.some((v) => { const n = normaliser(v); return n && (quartier === n || ` ${texteAdresse} `.includes(` ${n} `)); })) return { zone };
    } else if (zone.type === "codes_postaux") {
      if (codeSaisi && zone.valeurs.some((v) => v.replace(/\s/g, "").toLowerCase() === codeSaisi.toLowerCase())) return { zone };
    } else if (zone.rayon_km) {
      if (adresse.latitude == null || adresse.longitude == null || !origine) {
        positionManquante = true;
        continue;
      }
      if (distanceKm(origine, { latitude: adresse.latitude, longitude: adresse.longitude }) <= zone.rayon_km) return { zone };
    }
  }
  return { erreur: positionManquante ? "position_requise" : "hors_zone" };
}

export function fraisLivraison(zone: ZoneLivraison | null, sousTotalPanier: number, livraison: ReglagesLivraison) {
  if (!zone) return 0;
  if (livraison.seuil_gratuit != null && sousTotalPanier >= livraison.seuil_gratuit) return 0;
  return zone.frais;
}

// --- Créneaux ------------------------------------------------------------------

export function debutCreneau(instant: Date, pasMinutes = PAS_CRENEAU_MINUTES) {
  const pas = pasMinutes * 60_000;
  return new Date(Math.floor(instant.getTime() / pas) * pas);
}
export function arrondiSuperieur(instant: Date, pasMinutes: number) {
  const pas = pasMinutes * 60_000;
  return new Date(Math.ceil(instant.getTime() / pas) * pas);
}
export const cleCreneau = (instant: Date) => debutCreneau(instant).toISOString();

// Premier instant (pas de 15 min) où l'on peut servir une commande : à partir
// de `debut`, commandes ouvertes (ouvertA) et créneau non plein (pleinA).
export function prochainCreneau(debut: Date, ouvertA: (d: Date) => boolean, pleinA: (d: Date) => boolean, pasMinutes = PAS_CRENEAU_MINUTES, maxJours = 7): Date | null {
  let d = arrondiSuperieur(debut, pasMinutes);
  const fin = debut.getTime() + maxJours * 86_400_000;
  while (d.getTime() <= fin) {
    if (ouvertA(d) && !pleinA(d)) return d;
    d = new Date(d.getTime() + pasMinutes * 60_000);
  }
  return null;
}

// Délai minimal avant de pouvoir servir : préparation (+ trajet en livraison).
// Fourchette d'attente annoncée au client (« 25–40 min », « entre 15:47 et
// 16:02 ») : le délai minimal puis une marge selon sa longueur.
export function ecartFourchette(minutes: number) {
  return minutes <= 30 ? 15 : minutes <= 60 ? 20 : 30;
}

export function delaiMinimalMinutes(mode: ModeCommande | null, reglages: Pick<ReglagesCommande, "preparation_minutes" | "livraison">) {
  if (mode === "livraison") return reglages.preparation_minutes + reglages.livraison.delai_minutes;
  if (mode === "a_emporter") return reglages.preparation_minutes;
  return 0;
}

// « 12:45 » aujourd'hui, « demain 12:45 », « lun. 12:45 ».
export function libelleCreneau(instant: Date | string, maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT) {
  const l = utcVersLocal(instant, fuseau);
  const auj = utcVersLocal(maintenant, fuseau).date;
  const demain = utcVersLocal(new Date(maintenant.getTime() + 86_400_000), fuseau).date;
  if (l.date === auj) return l.heure;
  if (l.date === demain) return `demain ${l.heure}`;
  const jour = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${l.date}T12:00:00Z`));
  return `${jour} ${l.heure}`;
}

// Heure annoncée au client dans les messages de suivi (test réel du 23/12 à
// 22:51) : « 23:30 » le jour même ; le lendemain dans le fuseau de
// l'établissement seulement : « 00:10 cette nuit » (avant 6 h, moins de 8 h
// plus tard) ou « 12:30 demain » ; au-delà, « lun. 12:45 ».
export function libelleHeureSuivi(instant: Date | string, maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT) {
  const d = typeof instant === "string" ? new Date(instant) : instant;
  const l = utcVersLocal(d, fuseau);
  const auj = utcVersLocal(maintenant, fuseau).date;
  if (l.date === auj) return l.heure;
  // Lendemain du jour local (calcul sur la date seule, sans dépendre de l'heure).
  const demain = new Date(Date.parse(`${auj}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  if (l.date === demain) {
    const heures = Number(l.heure.slice(0, 2));
    if (heures < 6 && d.getTime() - maintenant.getTime() < 8 * 3600_000) return `${l.heure} cette nuit`;
    return `${l.heure} demain`;
  }
  const jour = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${l.date}T12:00:00Z`));
  return `${jour} ${l.heure}`;
}

// --- Messages d'une table (QR code) -----------------------------------------

export function messageTable(table: string, etablissement: string) {
  return `Bonjour, je suis à la table ${table} (${etablissement})`;
}

// Lien WhatsApp du QR code d'une table (message pré-rempli).
export function lienWhatsAppTable(numeroE164: string, table: string, etablissement: string) {
  return `https://wa.me/${numeroE164.replace(/\D/g, "")}?text=${encodeURIComponent(messageTable(table, etablissement))}`;
}

// Le message vient-il d'un QR code de table ? Renvoie le nom de la table
// connue qui correspond (« table 12 », « Table Terrasse 3 »).
export function tableDepuisMessage(texteMessage: string | null | undefined, tables: string[]): string | null {
  if (!texteMessage) return null;
  const t = normaliser(texteMessage);
  const m = t.match(/\btable\s+(?:n\s*o?\s+)?(.+)$/);
  if (!m) return null;
  const suite = ` ${m[1]} `;
  // Le nom le plus long d'abord (« Terrasse 12 » avant « 1 »).
  const triees = [...tables].sort((a, b) => b.length - a.length);
  return triees.find((nom) => { const n = normaliser(nom); return n && suite.startsWith(` ${n} `); }) ?? null;
}

// --- Vente additionnelle --------------------------------------------------------

export type PropositionVente =
  | { type: "suggestion"; ref: string; nom: string; prix: number; texte: string }
  | { type: "formule"; ref: string; nom: string; economie: number; texte: string; lignes: number[] }
  | { type: "livraison_offerte"; manque: number; texte: string }
  | { type: "boisson_dessert"; ref: string; nom: string; prix: number; texte: string }
  | { type: "aucune"; texte: string };

type ProduitMenu = MenuCompact["categories"][number]["produits"][number];

// Une seule proposition par commande, dans cet ordre : suggestion d'un plat
// du panier, passage en formule moins chère, seuil de livraison offerte,
// boisson ou dessert.
// Boisson ou dessert d'après le nom du plat, sinon de sa catégorie.
const MOTS_BOISSON = /\b(boissons?|drinks?|jus|sodas?|coca|cola|pepsi|fanta|sprite|orangina|oasis|ice tea|cafe|expresso|espresso|cappuccino|latte|eau|evian|vittel|perrier|badoit|cristaline|limonade|sirop|smoothie|milkshake|biere|bieres|vin|vins|cidre|bissap|gingembre|bouye|tamarin|redbull|red bull|schweppes|lait|chocolat chaud)\b/;
const MOTS_DESSERT = /\b(desserts?|sucres?|patisseries?|glaces?|sorbets?|tiramisu|cookies?|brownies?|muffins?|crepes?|gaufres?|gateaux?|gateau|tartes?|tartelettes?|fondant|moelleux|mousse|cheesecake|donuts?|beignets?|flan|panna cotta|creme brulee|macarons?|fruits?|salade de fruits|thiakry|thiacry|riz au lait|yaourt|compote|dessert)\b/;
export function natureVente(nom: string, categorie: string): "boisson" | "dessert" | null {
  // Nom du plat : seulement son premier mot (« Coca-cola 33 cl », « Tiramisu
  // maison », « Eau minérale »), pour ne pas prendre « Coq au vin » pour une
  // boisson ni « Burger aux fruits de mer » pour un dessert.
  const n = normaliser(nom).split(/[\s-]+/).slice(0, 2).join(" ");
  const premier = n.split(" ")[0] ?? "";
  if (MOTS_DESSERT.test(premier) || /^(salade de fruits|panna cotta|creme brulee|riz au)/.test(n)) return "dessert";
  if (MOTS_BOISSON.test(premier) || /^(ice tea|red bull|chocolat chaud)/.test(n)) return "boisson";
  const c = normaliser(categorie);
  if (MOTS_DESSERT.test(c)) return "dessert";
  if (MOTS_BOISSON.test(c)) return "boisson";
  return null;
}

// D'où viendra la proposition après le récapitulatif (affiché dans les
// réglages) : suggestions des plats, suggestion générale, boisson ou dessert
// reconnu automatiquement, ou rien (vente additionnelle inactive).
export function sourceVenteApres(produits: { nom: string; categorie: string; suggestions: number }[], suggestionGenerale: string | null, formules: number): "suggestions" | "generale" | "auto" | "aucune" {
  if (suggestionGenerale) return "generale";
  if (produits.some((p) => p.suggestions > 0)) return "suggestions";
  if (formules > 0 || produits.some((p) => natureVente(p.nom, p.categorie))) return "auto";
  return "aucune";
}

export function propositionVente(
  menu: MenuCompact,
  panier: Panier,
  livraison: ReglagesLivraison,
  // Suggestion générale du restaurant (après le récapitulatif), id du plat.
  suggestionGenerale: string | null = null
): PropositionVente {
  const prix = (v: number) => formaterPrix(v, menu.devise);
  const produits = new Map<string, ProduitMenu>();
  const parId = new Map<string, ProduitMenu>();
  const categorieDe = new Map<string, string>();
  for (const c of menu.categories)
    for (const p of c.produits) {
      produits.set(p.ref, p);
      parId.set(p.id, p);
      categorieDe.set(p.id, c.nom);
    }
  const dansPanier = new Set(panier.articles.flatMap((a) => (a.type === "produit" ? [a.ref_id] : a.choix.map((c) => c.produit_id))));

  // 1. Suggestions des plats du panier.
  for (const a of panier.articles) {
    if (a.type !== "produit") continue;
    const p = parId.get(a.ref_id);
    for (const ref of p?.suggestions ?? []) {
      const s = produits.get(ref);
      if (s && !dansPanier.has(s.id)) return { type: "suggestion", ref: s.ref, nom: s.nom, prix: s.prix, texte: `Proposer ${s.nom} (${s.ref}, ${prix(s.prix)}) qui accompagne bien ${a.nom}.` };
    }
  }
  // 1 bis. Suggestion générale choisie par le restaurant.
  const generale = suggestionGenerale ? parId.get(suggestionGenerale) : null;
  if (generale && !dansPanier.has(generale.id) && !(generale.options ?? []).some((o) => o.obligatoire)) {
    return { type: "suggestion", ref: generale.ref, nom: generale.nom, prix: generale.prix, texte: `Proposer ${generale.nom} (${generale.ref}, ${prix(generale.prix)}).` };
  }

  // 2. Formule moins chère que les plats choisis séparément.
  const lignesProduits = panier.articles.map((a, i) => ({ a, i })).filter((x) => x.a.type === "produit");
  for (const f of menu.formules) {
    const utilises = new Set<number>();
    let supplements = 0;
    let complete = true;
    for (const etape of f.etapes) {
      let pris = 0;
      for (const { a, i } of lignesProduits) {
        if (pris >= etape.quantite) break;
        if (utilises.has(i)) continue;
        const ref = parId.get(a.ref_id)?.ref;
        const c = etape.choix.find((x) => x.ref === ref);
        if (!c) continue;
        utilises.add(i);
        supplements += c.supplement;
        pris++;
      }
      if (pris < etape.quantite) {
        complete = false;
        break;
      }
    }
    if (!complete || utilises.size === 0) continue;
    const separe = [...utilises].reduce((s, i) => s + (panier.articles[i].prix_unitaire - panier.articles[i].options.reduce((o, x) => o + x.prix, 0)), 0);
    const enFormule = f.prix + supplements;
    if (enFormule < separe) {
      const lignes = [...utilises].map((i) => i + 1);
      return { type: "formule", ref: f.ref, nom: f.nom, economie: arrondir(separe - enFormule), lignes, texte: `Proposer de passer les lignes ${lignes.join(", ")} en formule ${f.nom} (${f.ref}) : le client économise ${prix(separe - enFormule)}.` };
    }
  }

  // 3. Livraison offerte à partir d'un montant.
  const st = sousTotal(panier.articles);
  if (panier.mode === "livraison" && livraison.seuil_gratuit != null && st < livraison.seuil_gratuit) {
    const manque = arrondir(livraison.seuil_gratuit - st);
    return { type: "livraison_offerte", manque, texte: `Dire au client qu'il ne manque que ${prix(manque)} pour que la livraison soit offerte.` };
  }

  // 4. Boisson ou dessert si le panier n'en a pas : reconnus d'après le nom
  // de la catégorie OU du plat (menu d'une seule catégorie « Burger » avec
  // un Coca et un Tiramisu : test réel du 25/12, commande #010).
  const nature = (p: ProduitMenu) => natureVente(p.nom, categorieDe.get(p.id) ?? "");
  const tous = menu.categories.flatMap((c) => c.produits);
  const presents = new Set(tous.filter((p) => dansPanier.has(p.id)).map(nature));
  for (const voulu of ["boisson", "dessert"] as const) {
    if (presents.has(voulu)) continue;
    const p = tous.find((x) => !dansPanier.has(x.id) && nature(x) === voulu && !(x.options ?? []).some((o) => o.obligatoire));
    if (p) return { type: "boisson_dessert", ref: p.ref, nom: p.nom, prix: p.prix, texte: `Proposer ${voulu === "boisson" ? "une boisson" : "un dessert"}, par exemple ${p.nom} (${p.ref}, ${prix(p.prix)}).` };
  }
  return { type: "aucune", texte: "Aucune proposition : passer au récapitulatif." };
}

// --- Récapitulatif -------------------------------------------------------------

export type Langue = "fr" | "en";
const PAIEMENTS_EN: Record<ModePaiement, string> = { sur_place: "On site", livraison: "Cash on delivery", lien: "Payment link or number", en_ligne: "Online payment (link sent after confirmation)" };

export function ligneArticle(a: ArticlePanier, devise: Devise) {
  const details = [
    ...a.options.map((o) => (o.prix ? `${o.nom} (+${formaterPrix(o.prix, devise)})` : o.nom)),
    ...a.choix.map((c) => (c.supplement ? `${c.nom} (+${formaterPrix(c.supplement, devise)})` : c.nom)),
  ];
  return `${a.quantite} × ${a.nom}${details.length ? ` — ${details.join(", ")}` : ""} : ${formaterPrix(a.prix_unitaire * a.quantite, devise)}${a.remarque ? `\n   Remarque : ${a.remarque}` : ""}`;
}

// Récapitulatif écrit par le restaurant à la première personne (parcours du
// 25/12 à 16:03) : plats, mode et adresse, délai (« Livraison offerte,
// compte 50 à 70 min », « Prête dans 20 min »), paiement, total ; le nom de
// l'établissement seulement s'il y en a plusieurs sur le numéro, le
// téléphone seulement s'il a été écrit (hors WhatsApp). Une vente
// additionnelle éventuelle est intégrée au même message, juste avant la
// question de confirmation.
export function texteRecapitulatif(
  p: Panier,
  entree: {
    devise: Devise;
    frais: number;
    zoneOfferte: boolean;
    creneau: Date | null;
    // Dès que possible : heure estimée (préparation + trajet).
    estimation?: Date | null;
    estimationFin?: Date | null;
    // Délai annoncé en minutes (dès que possible, établissement ouvert).
    delaiMinutes?: { min: number; max: number } | null;
    // Économies réalisées (remises + valeur du produit offert).
    economie?: number;
    paiementTexte: string | null;
    maintenant: Date;
    fuseau: string;
    langue?: Langue;
    // Seulement quand plusieurs établissements partagent le numéro.
    etablissementNom?: string | null;
    // Adresse du restaurant pour le retrait.
    adresseRetrait?: string | null;
    // Seulement s'il a été écrit par le client (hors WhatsApp).
    telephone?: string | null;
    // Nom affiché seulement s'il diffère de celui de la fiche.
    afficherNom?: boolean;
    fraisService?: number;
    remises?: Remise[];
    produitOffert?: { nom: string } | null;
    tutoiement?: boolean;
    // Vente additionnelle intégrée (« Une boisson avec ça ? Coca-cola (2,50 €) »).
    vente?: string | null;
    // Mots du métier, et délai annoncé en texte libre (boutique) à la place
    // d'une heure.
    mots?: MotsMetier;
    delaiTexte?: string | null;
  }
) {
  const l = entree.langue ?? "fr";
  const en = l === "en";
  const tu = !en && !!entree.tutoiement;
  const T = (formeTu: string, formeVous: string, formeEn: string) => (en ? formeEn : tu ? formeTu : formeVous);
  const prix = (v: number) => formaterPrix(v, entree.devise);
  const h = (d: Date) => libelleCreneau(d, entree.maintenant, entree.fuseau);
  const st = sousTotal(p.articles);
  const frais = p.mode === "livraison" ? entree.frais : 0;
  const service = entree.fraisService ?? 0;
  const remises = (entree.remises ?? []).filter((r) => r.montant > 0);
  const remise = remises.reduce((x, r) => x + r.montant, 0);
  const lignes = [`*${T("Ta commande", "Votre commande", "Your order")}*${entree.etablissementNom ? ` · ${entree.etablissementNom}` : ""}`];
  lignes.push(...regrouperArticles(p.articles).map((a) => ligneArticle(a, entree.devise)));
  if (entree.produitOffert) lignes.push(`1 × ${entree.produitOffert.nom} (${en ? "free" : "offert"})`);
  if (p.remarque) lignes.push(`${en ? "Note" : "Remarque"} : ${p.remarque}`);
  lignes.push("");
  // Quand : délai en minutes, heure choisie ou première heure possible.
  const quand = (estLivraison: boolean) => {
    if (entree.creneau) return `${en ? "at" : estLivraison ? "pour" : "à"} ${h(entree.creneau)}`;
    if (entree.delaiMinutes) {
      const { min, max } = entree.delaiMinutes;
      return estLivraison ? (en ? `allow ${min} to ${max} min` : `compte ${min} à ${max} min`) : `${en ? "in" : "dans"} ${min} min`;
    }
    if (entree.estimation) return `${en ? "around" : "vers"} ${h(entree.estimation)}`;
    return en ? "as soon as possible" : "dès que possible";
  };
  if (p.mode === "livraison") {
    if (p.adresse?.texte) {
      const adr = adresseComplete(p.adresse);
      lignes.push(`📍 ${en ? `Delivery to ${adr}` : `Livraison ${/^\d/.test(adr) ? "au" : "à"} ${adr}`}`);
    }
    const tarif = frais > 0 ? `${en ? "Delivery" : "Livraison"} ${prix(frais)}` : en ? "Free delivery" : "Livraison offerte";
    lignes.push(`🕒 ${tarif}${entree.delaiTexte === undefined ? `, ${quand(true)}` : entree.delaiTexte ? `, délai : ${entree.delaiTexte}` : ""}`);
  } else if (p.mode === "a_emporter") {
    lignes.push(`🛍️ ${en ? "Takeaway" : (entree.mots ?? MOTS_METIER.restaurant).retrait}${entree.adresseRetrait ? ` ${en ? "at" : "au"} ${entree.adresseRetrait}` : ""}`);
    if (entree.delaiTexte === undefined) lignes.push(`🕒 ${en ? "Ready" : "Prête"} ${quand(false)}`);
    else if (entree.delaiTexte) lignes.push(`🕒 Délai : ${entree.delaiTexte}`);
  } else if (p.mode === "sur_place") {
    lignes.push(`🍽️ ${en ? "Dine in" : "Sur place"}${p.table_nom ? `, table ${p.table_nom}` : ""}`);
    lignes.push(`🕒 ${en ? "Served" : "Servie"} ${quand(false)}`);
  }
  if (service > 0) lignes.push(`${en ? "Service fee" : "Frais de service"} : ${prix(service)}`);
  for (const r of remises) lignes.push(`${en ? "Discount" : "Remise"} ${r.libelle} : -${prix(r.montant)}`);
  if (p.paiement) {
    const fr: Record<ModePaiement, string> = {
      sur_place: p.mode === "a_emporter" ? "Paiement au retrait" : "Paiement sur place",
      livraison: "Paiement à la livraison",
      lien: `Paiement par lien ou numéro${entree.paiementTexte ? ` (${entree.paiementTexte})` : ""}`,
      en_ligne: "Paiement en ligne",
    };
    lignes.push(`💳 ${en ? PAIEMENTS_EN[p.paiement] : fr[p.paiement]}`);
  }
  if (entree.afficherNom && p.nom_client) lignes.push(`👤 ${p.nom_client}`);
  if (p.mode === "livraison" && entree.telephone) lignes.push(`📞 ${entree.telephone}`);
  const economie = (entree.economie ?? 0) > 0 ? ` (${T(`tu économises ${prix(entree.economie!)}`, `vous économisez ${prix(entree.economie!)}`, `you save ${prix(entree.economie!)}`)})` : "";
  lignes.push(`*Total : ${prix(Math.max(0, st + frais + service - remise))}*${economie}`);
  lignes.push("");
  if (entree.vente) lignes.push(entree.vente);
  lignes.push(T("Je lance ta commande ? Pour modifier, écris-moi (même en vocal).", "Je lance votre commande ? Pour modifier, écrivez-moi (même en vocal).", "Shall I place your order? To change anything, just write to me (voice messages work too)."));
  return lignes.join("\n");
}

// --- Commandes -----------------------------------------------------------------

export type Commande = {
  id: string;
  // Établissement de démonstration (migration 081) : étapes simulées, aucun
  // appel externe réel, exclue de la facturation et des statistiques.
  demonstration?: boolean;
  // Restaurant ou boutique (module Commerce), figé à la création.
  metier?: MetierCommande;
  // Boutique : délai annoncé au client à l'acceptation (« 24 à 48 h »).
  delai_annonce?: string | null;
  etablissement_id: string;
  numero: number;
  conversation_id: string | null;
  contact_id: string | null;
  canal: string;
  statut: StatutCommande;
  mode: ModeCommande;
  table_nom: string | null;
  creneau: string | null;
  adresse: (AdresseLivraison & { lien_maps?: string | null }) | null;
  articles: ArticlePanier[];
  remarque: string | null;
  nom_client: string | null;
  telephone_client: string | null;
  devise: Devise;
  sous_total: number;
  frais_livraison: number;
  // R1-d : frais de service et remises (bienvenue, code promo, produit offert).
  frais_service?: number;
  remise?: number;
  remises?: Remise[] | null;
  total: number;
  paiement_mode: ModePaiement;
  paiement_statut: StatutPaiementCommande;
  paiement_fournisseur: Fournisseur | null;
  paiement_moyen: string | null;
  paiement_reference: string | null;
  paiement_lien_tableau: string | null;
  paiement_mode_test: boolean;
  rembourse_le: string | null;
  annulee_le: string | null;
  motif_annulation: string | null;
  recue_le: string | null;
  vente_additionnelle: VenteCommande | null;
  intervention_humaine: boolean | null;
  temps_estime_minutes: number | null;
  pret_estime_le: string | null;
  motif_refus: string | null;
  motif_refus_type?: TypeMotifRefus | null;
  motif_refus_produit?: string | null;
  remboursement?: { automatique: boolean; le: string; reference?: string | null; erreur?: string } | null;
  refus_automatique: boolean;
  acceptee_le: string | null;
  prete_le: string | null;
  en_livraison_le: string | null;
  terminee_le: string | null;
  refusee_le: string | null;
  payee_le: string | null;
  course_commandee_le: string | null;
  livreurs_prevenus_le: string | null;
  suivi_client: Record<string, { le: string; moyen: "session" | "modele" | "aucun"; erreur?: string | null }>;
  // Caisse via HubRise (migration 047) : null si l'établissement n'est pas connecté.
  hubrise_statut: "a_envoyer" | "envoyee" | "erreur" | "echec" | "rejetee" | null;
  hubrise_order_id: string | null;
  hubrise_tentatives: number;
  hubrise_erreur: string | null;
  hubrise_statut_caisse: string | null;
  hubrise_envoyee_le: string | null;
  hubrise_relais_erreur: string | null;
  // Heure définitive donnée par la caisse (confirmed_time de HubRise,
  // migration 073) : retrait, service ou livraison selon le mode.
  heure_confirmee_caisse?: string | null;
  // Modifications faites dans la caisse (articles, total, note du restaurant).
  caisse_modifications?: import("./hubrise/hubrise-commun").ModificationsCaisse | null;
  // Course chez un prestataire (Uber Direct, Stuart ; migration 049) : null
  // sans prestataire.
  // « caisse » : livraison gérée par la caisse via HubRise (migration 050).
  livraison_prestataire: Prestataire | "caisse" | null;
  // Transporteur annoncé par la caisse (champ carrier de HubRise).
  livraison_transporteur?: string | null;
  // Livreur saisi par le restaurant (livraison faite par l'établissement).
  livreur_nom?: string | null;
  livreur_telephone?: string | null;
  // R4 : réclamation signalée par l'équipe (aucune demande d'avis ensuite).
  reclamation_le?: string | null;
  // Migration 060 : résumé de la réclamation et geste accordé par l'assistant.
  reclamation_resume?: string | null;
  reclamation_geste?: string | null;
  // Migration 059 : allergies ou contraintes signalées après la commande.
  alertes_allergie?: { texte: string; le: string; plats: string[]; caisse: "incluse" | "deja_transmise" | null }[] | null;
  allergie_signalee_le?: string | null;
  livraison_statut: StatutLivraison | null;
  livraison_id: string | null;
  livraison_job_id: string | null;
  livraison_reference: string | null;
  livraison_suivi_url: string | null;
  livraison_frais: number | null;
  livraison_frais_prevus: number | null;
  livraison_devis_compares?: DevisCompare[] | null;
  livraison_devise: string | null;
  livraison_mode_test: boolean | null;
  livraison_livreur: LivreurCourse | null;
  livraison_retrait_eta: string | null;
  livraison_arrivee_eta: string | null;
  livraison_creation_prevue_le: string | null;
  livraison_erreur: string | null;
  livraison_tentatives: number;
  livraison_creations: number;
  livraison_bascule_de: Prestataire | null;
  livraison_bascule_le: string | null;
  created_at: string;
};

export const COLONNES_COMMANDE =
  "id, etablissement_id, numero, conversation_id, contact_id, canal, statut, mode, table_nom, creneau, adresse, articles, remarque, nom_client, telephone_client, devise, sous_total, frais_livraison, frais_service, remise, remises, total, paiement_mode, paiement_statut, paiement_fournisseur, paiement_moyen, paiement_reference, paiement_lien_tableau, paiement_mode_test, rembourse_le, annulee_le, motif_annulation, recue_le, vente_additionnelle, intervention_humaine, temps_estime_minutes, pret_estime_le, motif_refus, motif_refus_type, motif_refus_produit, remboursement, refus_automatique, acceptee_le, prete_le, en_livraison_le, terminee_le, refusee_le, payee_le, course_commandee_le, livreurs_prevenus_le, suivi_client, hubrise_statut, hubrise_order_id, hubrise_tentatives, hubrise_erreur, hubrise_statut_caisse, hubrise_envoyee_le, hubrise_relais_erreur, heure_confirmee_caisse, caisse_modifications, livraison_prestataire, livraison_statut, livraison_id, livraison_job_id, livraison_reference, livraison_suivi_url, livraison_frais, livraison_frais_prevus, livraison_devis_compares, livraison_devise, livraison_mode_test, livraison_livreur, livraison_retrait_eta, livraison_arrivee_eta, livraison_creation_prevue_le, livraison_erreur, livraison_tentatives, livraison_creations, livraison_bascule_de, livraison_bascule_le, livraison_transporteur, livreur_nom, livreur_telephone, reclamation_le, reclamation_resume, reclamation_geste, alertes_allergie, allergie_signalee_le, demonstration, metier, delai_annonce, created_at";

// --- Motif de refus (migration 074) ----------------------------------------------
// Le type choisit le message envoyé au client ; le texte du motif reste
// interne (écran Commandes), il n'est jamais recopié tel quel au client.

export type TypeMotifRefus = "affluence" | "rupture" | "fermeture" | "libre";
export const TYPES_MOTIF_REFUS: { code: TypeMotifRefus; libelle: string }[] = [
  { code: "affluence", libelle: "Trop de commandes" },
  { code: "rupture", libelle: "Produit en rupture" },
  { code: "fermeture", libelle: "Fermé" },
  { code: "libre", libelle: "Autre motif" },
];
export const estTypeMotifRefus = (v: unknown): v is TypeMotifRefus => TYPES_MOTIF_REFUS.some((t) => t.code === v);

export type DetailsStatutCaisse = { confirmedTime: Date | null; motif: string | null; motifType?: TypeMotifRefus | null; motifProduit?: string | null };

const sansAccents = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Type d'un motif écrit librement (note du restaurant dans la caisse, ancien
// motif saisi) : rupture seulement si un plat de la commande est nommé.
export function classerMotifRefus(texte: string | null | undefined, articles: Pick<ArticlePanier, "nom">[] = []): { type: TypeMotifRefus; produit: string | null } {
  const t = sansAccents(texte ?? "");
  if (!t.trim()) return { type: "libre", produit: null };
  if (/(trop de commandes|affluence|rush|deborde|surcharge|beaucoup de monde|plein)/.test(t)) return { type: "affluence", produit: null };
  if (/(ferme|fermeture|hors horaires|horaires|plus ouvert)/.test(t)) return { type: "fermeture", produit: null };
  if (/(rupture|plus de |epuise|indisponible|manque|n'avons plus|n'ai plus)/.test(t)) {
    const plat = articles.find((a) => a.nom && t.includes(sansAccents(a.nom)));
    if (plat) return { type: "rupture", produit: plat.nom };
  }
  return { type: "libre", produit: null };
}

// Annulation reçue de la caisse (« cancelled ») : HubRise n'a pas de champ de
// motif ; la note du restaurant (seller_notes) sert s'il en a écrit une.
export function motifDepuisCaisse(notes: unknown, articles: Pick<ArticlePanier, "nom">[] = []): { motif: string; type: TypeMotifRefus; produit: string | null } {
  const texte = typeof notes === "string" ? notes.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  const { type, produit } = classerMotifRefus(texte, articles);
  return { motif: texte || "Annulée dans la caisse", type, produit };
}

// Écran Commandes du métier de la commande (notifications, liens envoyés à l'équipe).
export const cheminCommandes = (metier: string | null | undefined, etablissementId: string) => `/dashboard/${metier === "commerce" ? "commerce" : "restaurant"}/commandes?e=${etablissementId}`;

export const numeroCourt = (n: number) => `#${String(n).padStart(3, "0")}`;

export function lienMaps(adresse: (Pick<AdresseLivraison, "texte" | "quartier" | "latitude" | "longitude"> & { code_postal?: string | null; ville?: string | null }) | null) {
  if (!adresse) return null;
  if (adresse.latitude != null && adresse.longitude != null) return `https://www.google.com/maps/search/?api=1&query=${adresse.latitude},${adresse.longitude}`;
  const q = adresseComplete({ texte: adresse.texte, quartier: adresse.quartier, code_postal: adresse.code_postal ?? null, ville: adresse.ville ?? null });
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
}

export function montantAEncaisser(c: Pick<Commande, "paiement_mode" | "paiement_statut" | "total"> & { mode?: ModeCommande }) {
  const aEncaisser = c.paiement_mode === "livraison" || (c.paiement_mode === "en_ligne" && c.mode === "livraison");
  return aEncaisser && c.paiement_statut === "a_payer" ? c.total : 0;
}

// Texte complet de la course (prestataire externe, à copier).
export function texteCourse(c: Commande, etablissement: { nom: string; adresse: string | null }) {
  const lignes = [
    `Course — commande ${numeroCourt(c.numero)} (${etablissement.nom})`,
    `Retrait : ${etablissement.adresse ?? etablissement.nom}`,
    `Livraison : ${adresseComplete(c.adresse) || "—"}`,
  ];
  const lien = c.adresse?.lien_maps ?? lienMaps(c.adresse);
  if (lien) lignes.push(`Itinéraire : ${lien}`);
  lignes.push(`Client : ${[c.nom_client, c.telephone_client].filter(Boolean).join(", ") || "non renseigné"}`);
  const encaisser = montantAEncaisser(c);
  lignes.push(encaisser > 0 ? `À encaisser : ${formaterPrix(encaisser, c.devise)}` : "Déjà payée : rien à encaisser");
  return lignes.join("\n");
}

// Messages de suivi au client (dans la fenêtre de 24 h) : première personne,
// ton de l'établissement, textes personnalisables (suivi-messages-commun.ts).
export type TypeSuiviCommande = TypeMessageSuivi;

type CommandeSuivi = Pick<Commande, "numero" | "mode" | "pret_estime_le" | "temps_estime_minutes" | "motif_refus"> & Partial<Pick<Commande, "motif_refus_type" | "motif_refus_produit" | "remboursement" | "refus_automatique">> & {
  paiement_statut?: StatutPaiementCommande;
  livraison_suivi_url?: string | null;
  uber_tracking_url?: string | null;
  livraison_arrivee_eta?: string | null;
  livraison_livreur?: { nom: string | null } | null;
  livreur_nom?: string | null;
  livreur_telephone?: string | null;
  motif_annulation?: string | null;
  heure_confirmee_caisse?: string | null;
  delai_annonce?: string | null;
};

export type OptionsSuivi = { mots?: MotsMetier; tutoiement?: boolean; perso?: MessagesSuiviPerso | null; delaiLivraisonMinutes?: number | null };

// Heure annoncée au client : à l'acceptation, heure où la commande sera
// prête (retrait), servie (sur place) ou livrée (préparation + trajet, ou
// arrivée estimée par le prestataire) ; en route, arrivée estimée.
export function instantSuivi(type: TypeSuiviCommande, c: CommandeSuivi, maintenant: Date, delaiLivraisonMinutes: number | null | undefined): Date | null {
  const eta = c.livraison_arrivee_eta ? new Date(c.livraison_arrivee_eta) : null;
  const delai = (delaiLivraisonMinutes ?? 0) * 60_000;
  // Heure définitive de la caisse (HubRise confirmed_time) : déjà l'heure de
  // retrait, de service ou de livraison, sans trajet à ajouter.
  const confirmee = c.heure_confirmee_caisse ? new Date(c.heure_confirmee_caisse) : null;
  if ((type === "acceptee" || type === "heure_modifiee") && confirmee && !Number.isNaN(confirmee.getTime())) return confirmee;
  if (type === "heure_modifiee") return instantSuivi("acceptee", { ...c, heure_confirmee_caisse: null }, maintenant, delaiLivraisonMinutes);
  if (type === "acceptee") {
    if (c.mode !== "livraison") return c.pret_estime_le ? new Date(c.pret_estime_le) : null;
    if (eta && eta.getTime() > maintenant.getTime()) return eta;
    return c.pret_estime_le ? new Date(new Date(c.pret_estime_le).getTime() + delai) : null;
  }
  if (type === "en_livraison" && c.mode === "livraison") {
    if (eta && eta.getTime() > maintenant.getTime()) return eta;
    if (confirmee && confirmee.getTime() > maintenant.getTime()) return confirmee;
    return delai > 0 ? new Date(maintenant.getTime() + delai) : null;
  }
  return null;
}

// Livreur à nommer au client : saisi par le restaurant (prénom et/ou numéro),
// sinon prénom donné par le prestataire (jamais son téléphone).
export function livreurPourClient(c: CommandeSuivi): string | null {
  const manuel = [c.livreur_nom?.trim(), c.livreur_telephone?.trim()].filter(Boolean);
  if (manuel.length) return manuel.length === 2 ? `${manuel[0]} (${manuel[1]})` : manuel[0]!;
  return c.livraison_livreur?.nom?.trim() || null;
}

// Moment de la journée pour le refus « rupture » (« je n'ai plus de … ce soir »).
export function momentJournee(instant: Date, fuseau: string = FUSEAU_PAR_DEFAUT): string {
  const h = Number(utcVersLocal(instant, fuseau).heure.slice(0, 2));
  return h >= 17 || h < 4 ? "ce soir" : h >= 11 ? "ce midi" : "aujourd'hui";
}

// Refus « fermé » : phrase de la prochaine ouverture (« Je rouvre à 11:30
// demain. »), null si elle est inconnue.
export function phraseReouverture(ouverture: Date | null, maintenant: Date, fuseau: string = FUSEAU_PAR_DEFAUT): string | null {
  return ouverture ? `Je rouvre à ${libelleHeureSuivi(ouverture, maintenant, fuseau)}.` : null;
}

// Données du refus fournies par l'envoi (prénom vérifié, réouverture).
export type DonneesRefusSuivi = { prenom?: string | null; horaires?: string | null };

export function messageSuivi(type: TypeSuiviCommande, c: CommandeSuivi, _etablissement: string, maintenant: Date, fuseau: string, opts: OptionsSuivi & DonneesRefusSuivi = {}) {
  const instant = instantSuivi(type, c, maintenant, opts.delaiLivraisonMinutes);
  return texteMessageSuivi(
    type,
    {
      numero: numeroCourt(c.numero),
      mode: c.mode,
      heure: instant ? libelleHeureSuivi(instant, maintenant, fuseau) : null,
      motif: type === "annulee" ? c.motif_annulation ?? null : c.motif_refus,
      livreur: livreurPourClient(c),
      // Lien de suivi du prestataire (uber_tracking_url : ancien nom, gardé).
      lienSuivi: c.livraison_suivi_url ?? c.uber_tracking_url ?? null,
      rembourse: c.paiement_statut === "a_rembourser" || (c.paiement_statut === "remboursee" && !!c.remboursement?.automatique),
      prenom: opts.prenom ?? null,
      motifType: c.refus_automatique ? "delai" : (c.motif_refus_type ?? null),
      produit: c.motif_refus_produit ?? null,
      horaires: opts.horaires ?? null,
      moment: momentJournee(maintenant, fuseau),
      delaiAnnonce: c.delai_annonce ?? null,
    },
    { tutoiement: opts.tutoiement !== false, perso: opts.perso, mots: opts.mots }
  );
}

// Noms des modèles utilitaires utilisés hors de la fenêtre de 24 h, par type
// de suivi, par ordre de préférence : variante au ton de l'établissement
// (suivi_*_tu / suivi_*_vous, soumise automatiquement), puis modèles plus
// anciens de la bibliothèque Restauration en repli.
export const MODELES_SUIVI: Record<TypeSuiviCommande, string[]> = {
  envoyee: [],
  acceptee: ["commande_acceptee"],
  prete: ["commande_prete", "commande_prete_restaurant"],
  en_livraison: ["commande_en_livraison"],
  livree: ["livraison_effectuee"],
  refusee: [],
  annulee: [],
  reception: [],
  relance_paiement: [],
  // Heure changée par la caisse : dans la fenêtre de 24 h seulement.
  heure_modifiee: [],
  // Rappel de panier : aucun modèle soumis automatiquement (Meta le classe
  // en marketing) ; un modèle utilitaire approuvé « rappel_panier » créé par
  // l'entreprise sert s'il existe. En pratique le rappel part 1 h après le
  // dernier message du client, donc toujours dans la fenêtre de 24 h.
  rappel_panier: ["rappel_panier"],
};

const CLE_MODELE: Partial<Record<TypeSuiviCommande, CleModeleSuivi>> = { acceptee: "acceptee", prete: "prete", en_livraison: "en_livraison", livree: "livree", refusee: "refusee", relance_paiement: "relance_paiement" };

// Modèles possibles pour un suivi : en livraison avec un lien de suivi du
// prestataire (Uber Direct, Stuart), les modèles avec le lien en variable
// d'abord.
export function modelesPourSuivi(type: TypeSuiviCommande, c: { livraison_suivi_url?: string | null; paiement_statut?: string | null }, tutoiement = true): string[] {
  const cle = CLE_MODELE[type];
  if (!cle) return [];
  // Refus d'une commande payée en ligne : le modèle qui annonce le
  // remboursement d'abord, le refus simple en repli.
  if (type === "refusee" && (c.paiement_statut === "a_rembourser" || c.paiement_statut === "remboursee")) return [nomModeleSuivi("refusee_rembourse", tutoiement), nomModeleSuivi(cle, tutoiement), ...MODELES_SUIVI[type]];
  const lien = type === "en_livraison" && !!c.livraison_suivi_url && /^https:\/\//.test(c.livraison_suivi_url);
  return [...(lien ? [nomModeleSuivi("en_route", tutoiement), "livraison_en_route"] : []), nomModeleSuivi(cle, tutoiement), ...MODELES_SUIVI[type]];
}

// Résumé court des articles (notification de l'équipe).
export function resumeArticles(articles: ArticlePanier[], max = 80) {
  return couper(articles.map((a) => `${a.quantite} ${a.nom}`).join(", "), max);
}

// Ajout d'un plat à une commande déjà transmise (vente additionnelle touchée
// après « Je confirme », test réel du 25/12 à 16:03) : seulement tant que le
// restaurant ne l'a pas acceptée, sans paiement en ligne (le montant du lien
// est fixé) et pas encore partie à la caisse HubRise (non modifiable par
// l'API) ; sinon une nouvelle commande est proposée.
export function ajoutCommandePossible(c: { statut?: string | null; paiement_mode?: string | null; paiement_statut?: string | null; hubrise_statut?: string | null }): boolean {
  return c.statut === "nouvelle" && c.paiement_mode !== "en_ligne" && c.paiement_statut !== "payee" && c.hubrise_statut !== "envoyee";
}

// Bouton d'un message déjà dépassé (récapitulatif confirmé, proposition faite
// avant la confirmation…) : ne relance jamais un parcours.
export const CHOIX_PARCOURS = /^(?:VALIDER|VENTE_NON|CONFIRMER|MODIFIER|ADRESSE_(?:OK|KO|HABITUELLE|AUTRE)|(?:MODE|PAIEMENT):[a-z_]+|(?:AJOUTER|VENTE):[PF]\d+(?:x\d+)?(?:~\d+(?:\.\d+)*)?)$/i;

// Plat ajouté d'un appui (groupe obligatoire à une seule option pris d'office) ;
// null s'il faut demander une option au client ou s'il est indisponible. Écran « Un petit extra ? »
// du menu WhatsApp.
export function articleParDefaut(menu: MenuCompact, ref: string): ArticlePanier | null {
  const p = menu.categories.flatMap((c) => c.produits).find((x) => x.ref.toUpperCase() === ref.trim().toUpperCase());
  if (!p) return null;
  const o = optionsParBouton(p, []);
  if ("question" in o) return null;
  return { id: idCourt(), type: "produit", ref_id: p.id, nom: p.nom, quantite: 1, prix_unitaire: p.prix + o.options.reduce((s, x) => s + x.prix, 0), options: o.options, choix: [], remarque: null };
}
