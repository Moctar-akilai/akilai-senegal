// ============================================================================
// AkilAI Connect, étape 2 : Uber Direct (migration 048). Logique sans
// dépendance serveur, partagée par l'écran (navigateur), le serveur et les
// outils de l'assistant.
//
// Fondé uniquement sur la documentation officielle d'Uber Direct
// (developer.uber.com/docs/deliveries) :
//   - authentification : POST https://auth.uber.com/oauth/v2/token,
//     client_credentials, portée eats.deliveries ; jeton valable 30 jours
//     (expires_in 2592000), à garder et réutiliser (100 demandes par heure
//     au plus) ;
//   - devis : POST /v1/customers/{customer_id}/delivery_quotes (adresses de
//     retrait et de livraison, coordonnées conseillées) → id « dqt_… »
//     valable 15 minutes, fee en centimes (1/100 de l'unité), currency ;
//   - course : POST /v1/customers/{customer_id}/deliveries (noms, adresses,
//     téléphones au format ^\+[0-9]+$, manifest_items, quote_id,
//     idempotency_key valable 60 min, test_specifications pour le livreur
//     robot de l'environnement de test) ;
//   - annulation : POST …/deliveries/{id}/cancel (cancelation_reason),
//     refusée avec « noncancelable_delivery » quand ce n'est plus possible ;
//   - statuts : pending, pickup, pickup_complete, dropoff, delivered,
//     canceled, returned ; webhooks event.delivery_status signés
//     (x-uber-signature / x-postmates-signature = HMAC-SHA256 hexadécimal du
//     corps brut avec la clé de signature du webhook).
// La même forme d'adresse (texte libre) est envoyée au devis et à la course,
// comme le recommande la FAQ.
// ============================================================================

export type Devise = "XOF" | "EUR";

// --- Réglages (dans restaurant_etablissements.livraison) ----------------------

export type FraisMode = "zones" | "uber";
export type AjustementUber = { mode: "identique" | "marge" | "prise_en_charge"; pourcentage: number; fixe: number };
export type CreationCourse = "prete" | "avance";

export const AJUSTEMENT_DEFAUT: AjustementUber = { mode: "identique", pourcentage: 0, fixe: 0 };
export const AVANCES_MINUTES = [5, 10, 15, 20, 30, 45] as const;
export const AVANCE_DEFAUT = 10;

export const LIBELLES_AJUSTEMENT: Record<AjustementUber["mode"], string> = {
  identique: "Le client paie le tarif Uber",
  marge: "Ajouter une marge",
  prise_en_charge: "Prendre en charge une partie",
};

// --- Montants -------------------------------------------------------------------------

const arrondi = (n: number, devise: Devise) => (devise === "XOF" ? Math.round(n) : Math.round(n * 100) / 100);

// fee des réponses Uber : centimes (1/100 de l'unité de la devise).
export function montantDepuisCentimes(fee: number, devise: Devise) {
  return arrondi(fee / 100, devise);
}
export function centimes(montant: number) {
  return Math.round(montant * 100);
}

// Frais affichés au client à partir du tarif Uber et du réglage du restaurant.
export function fraisClientUber(tarif: number, a: AjustementUber, devise: Devise) {
  const p = Math.max(0, Math.min(a.mode === "marge" ? 300 : 100, a.pourcentage || 0));
  const fixe = Math.max(0, a.fixe || 0);
  if (a.mode === "marge") return arrondi(tarif * (1 + p / 100) + fixe, devise);
  if (a.mode === "prise_en_charge") return Math.max(0, arrondi(tarif - (tarif * p) / 100 - fixe, devise));
  return arrondi(tarif, devise);
}

export function validerAjustement(v: unknown, lirePrix: (x: unknown) => number | null): AjustementUber | string {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const mode = o.mode === "marge" || o.mode === "prise_en_charge" ? o.mode : "identique";
  if (mode === "identique") return { ...AJUSTEMENT_DEFAUT };
  const brut = typeof o.pourcentage === "string" ? o.pourcentage.replace(",", ".").trim() : o.pourcentage;
  const pourcentage = brut === "" || brut === undefined || brut === null ? 0 : Number(brut);
  const max = mode === "marge" ? 300 : 100;
  if (!Number.isFinite(pourcentage) || pourcentage < 0 || pourcentage > max) return `Pourcentage invalide (0 à ${max} %).`;
  const fixe = o.fixe === "" || o.fixe === undefined || o.fixe === null ? 0 : lirePrix(o.fixe);
  if (fixe === null) return "Montant fixe invalide.";
  if (pourcentage === 0 && fixe === 0) return { ...AJUSTEMENT_DEFAUT };
  return { mode, pourcentage: Math.round(pourcentage * 10) / 10, fixe };
}

export function resumeAjustement(a: AjustementUber, formater: (n: number) => string) {
  if (a.mode === "identique") return "tarif Uber, sans changement";
  const parts = [a.pourcentage ? `${String(a.pourcentage).replace(".", ",")} %` : null, a.fixe ? formater(a.fixe) : null].filter(Boolean).join(" + ");
  return a.mode === "marge" ? `tarif Uber + ${parts}` : `tarif Uber − ${parts} pris en charge par le restaurant`;
}

// --- Identifiants ---------------------------------------------------------------------

const CUSTOMER_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|cus_[A-Za-z0-9_-]{4,76})$/i;

export type IdentifiantsSaisis = { customer_id: string; client_id: string; client_secret: string; signing_key: string | null; telephone: string; mode_test: boolean };

export function validerIdentifiantsForme(v: Record<string, unknown>, normaliserTelephone: (t: string) => string | null): IdentifiantsSaisis | string {
  const t = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const customer_id = t(v.customer_id, 80);
  const client_id = t(v.client_id, 200);
  const client_secret = t(v.client_secret, 400);
  const signing_key = t(v.signing_key, 400) || null;
  if (!CUSTOMER_ID.test(customer_id)) return "Customer ID invalide : copiez-le depuis l'onglet Developer de direct.uber.com (identifiant à 36 caractères ou commençant par cus_).";
  if (!/^[A-Za-z0-9_.-]{8,200}$/.test(client_id)) return "Client ID invalide : copiez-le depuis l'onglet Developer de direct.uber.com.";
  if (client_secret.length < 8 || /\s/.test(client_secret)) return "Client Secret invalide : copiez-le en entier, sans espace.";
  if (signing_key && (signing_key.length < 8 || /\s/.test(signing_key))) return "Clé de signature du webhook invalide : copiez-la en entier, sans espace.";
  const telephone = typeof v.telephone === "string" ? normaliserTelephone(v.telephone) : null;
  if (!telephone) return "Téléphone de l'établissement invalide (format international, ex. +33 1 23 45 67 89) : le livreur l'appelle s'il ne trouve pas le restaurant.";
  return { customer_id, client_id, client_secret, signing_key, telephone, mode_test: v.mode_test !== false };
}

export const apercuIdentifiant = (id: string) => (id.length <= 8 ? "••••" : `${id.slice(0, 4)}••••${id.slice(-4)}`);

// Étapes du guide affiché dans Réglages → Livraison.
export const GUIDE_UBER = [
  "Connectez-vous à direct.uber.com avec le compte Uber Direct de votre établissement (créez-le si besoin : la facturation des courses se fait sur ce compte).",
  "Ouvrez Developer (rubrique Management, menu de gauche). Le bandeau bleu en haut indique le mode test : ces identifiants créent des courses d'essai avec un livreur simulé. Pour de vraies courses, ajoutez votre moyen de paiement (Billing) et passez en production.",
  "Copiez le Customer ID, le Client ID et le Client Secret, puis collez-les ci-dessous.",
  "Toujours dans Developer, onglet Webhooks : « Create Webhook », collez l'adresse de notification ci-dessous et choisissez l'événement « Delivery Status ».",
  "Ouvrez le menu ⋮ du webhook → Edit, copiez la « Webhook Signing Key » et collez-la ci-dessous : elle permet de vérifier que les statuts viennent bien d'Uber.",
];

// --- Adresses et corps des requêtes -----------------------------------------------

export type AdresseCourse = { texte: string | null; quartier: string | null; code_postal: string | null; latitude: number | null; longitude: number | null };

// Adresse en texte libre (même forme pour le devis et la course).
export function adresseLivraisonUber(a: AdresseCourse) {
  const parts = [a.texte, a.quartier && !(a.texte ?? "").toLowerCase().includes(a.quartier.toLowerCase()) ? a.quartier : null, a.code_postal && !(a.texte ?? "").includes(a.code_postal) ? a.code_postal : null];
  return parts.filter(Boolean).join(", ").slice(0, 400);
}

export type Retrait = { nom: string; adresse: string; latitude: number | null; longitude: number | null; telephone: string };

const coord = (prefixe: "pickup" | "dropoff", lat: number | null, lng: number | null) =>
  lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) ? { [`${prefixe}_latitude`]: lat, [`${prefixe}_longitude`]: lng } : {};

export function corpsDevis(r: Retrait, livraison: AdresseCourse, entree: { telephoneClient: string | null; totalCentimes: number; pretLe: Date | null; maintenant: Date }) {
  return {
    pickup_address: r.adresse,
    dropoff_address: adresseLivraisonUber(livraison),
    ...coord("pickup", r.latitude, r.longitude),
    ...coord("dropoff", livraison.latitude, livraison.longitude),
    pickup_phone_number: r.telephone,
    ...(entree.telephoneClient ? { dropoff_phone_number: entree.telephoneClient } : {}),
    manifest_total_value: entree.totalCentimes,
    ...(entree.pretLe && entree.pretLe.getTime() > entree.maintenant.getTime() + 60_000 ? { pickup_ready_dt: entree.pretLe.toISOString() } : {}),
  };
}

export type ArticleCourse = { nom: string; quantite: number; prix_unitaire: number; options: { nom: string }[]; choix: { nom: string }[] };

const tronquer = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1)}…`);

export function corpsCourse(
  r: Retrait & { etablissement: string },
  livraison: AdresseCourse,
  c: { id: string; numero: string; nomClient: string | null; telephoneClient: string; articles: ArticleCourse[]; total: number; remarque: string | null; pretLe: Date | null },
  options: { quoteId: string | null; modeTest: boolean; maintenant: Date }
) {
  const instructions = [livraison.quartier ? `Quartier : ${livraison.quartier}` : null, c.remarque ? `Remarque : ${c.remarque}` : null].filter(Boolean).join(" · ");
  return {
    pickup_name: tronquer(r.etablissement, 100),
    pickup_business_name: tronquer(r.etablissement, 100),
    pickup_address: r.adresse,
    pickup_phone_number: r.telephone,
    ...coord("pickup", r.latitude, r.longitude),
    pickup_notes: tronquer(`Commande ${c.numero} — donnez ce numéro au comptoir.`, 280),
    dropoff_name: tronquer(c.nomClient?.trim() || "Client", 100),
    dropoff_address: adresseLivraisonUber(livraison),
    dropoff_phone_number: c.telephoneClient,
    ...coord("dropoff", livraison.latitude, livraison.longitude),
    ...(instructions ? { dropoff_notes: tronquer(instructions, 280) } : {}),
    manifest_reference: tronquer(`${c.numero} ${r.etablissement}`, 100),
    manifest_items: c.articles.slice(0, 50).map((a) => ({
      name: tronquer([a.nom, ...a.choix.map((x) => x.nom), ...a.options.map((o) => o.nom)].join(" · "), 200),
      quantity: Math.max(1, Math.min(99, Math.round(a.quantite))),
      size: "small",
      price: centimes(a.prix_unitaire),
    })),
    manifest_total_value: centimes(c.total),
    ...(options.quoteId ? { quote_id: options.quoteId } : {}),
    ...(c.pretLe && c.pretLe.getTime() > options.maintenant.getTime() + 60_000 ? { pickup_ready_dt: c.pretLe.toISOString() } : {}),
    external_id: c.id,
    idempotency_key: c.id,
    ...(options.modeTest ? { test_specifications: { robo_courier_specification: { mode: "auto" } } } : {}),
  };
}

// --- Statuts --------------------------------------------------------------------------

export type StatutUber = "pending" | "pickup" | "pickup_complete" | "dropoff" | "delivered" | "canceled" | "returned";
export type StatutCourse = StatutUber | "a_creer" | "creation" | "erreur" | "echec";
export const STATUTS_UBER: StatutUber[] = ["pending", "pickup", "pickup_complete", "dropoff", "delivered", "canceled", "returned"];
export const STATUTS_EN_COURS: StatutCourse[] = ["pending", "pickup", "pickup_complete", "dropoff"];
export const STATUTS_FINAUX: StatutCourse[] = ["delivered", "canceled", "returned"];
// Une annulation n'est possible qu'avant la récupération de la commande.
export const STATUTS_ANNULABLES: StatutCourse[] = ["pending", "pickup"];

export const LIBELLES_STATUT_UBER: Record<StatutCourse, string> = {
  a_creer: "Course Uber à commander",
  creation: "Commande de la course Uber…",
  erreur: "Course Uber : nouvel essai en cours",
  echec: "Course Uber impossible",
  pending: "Uber cherche un livreur",
  pickup: "Livreur en route vers le restaurant",
  pickup_complete: "Commande récupérée par le livreur",
  dropoff: "Livreur en route vers le client",
  delivered: "Livrée",
  canceled: "Course Uber annulée",
  returned: "Commande rapportée au restaurant",
};

const RANG: Record<StatutUber, number> = { pending: 0, pickup: 1, pickup_complete: 2, dropoff: 3, delivered: 4, canceled: 4, returned: 5 };

// Un webhook peut arriver en retard : on ne revient jamais à une étape
// antérieure (sauf « returned » après « canceled », qui suit un retour).
export function statutPlusRecent(actuel: StatutCourse | null, nouveau: StatutUber) {
  if (!actuel || !(STATUTS_UBER as string[]).includes(actuel)) return true;
  if (actuel === nouveau) return false;
  if (actuel === "delivered" || actuel === "returned") return false;
  return RANG[nouveau] >= RANG[actuel as StatutUber];
}

// Livreur : prénom + initiale et véhicule seulement (la doc indique que le
// numéro est masqué ; on ne le garde pas).
export type LivreurUber = { nom: string | null; vehicule: string | null; note: number | null };
export function livreurDepuis(courier: unknown): LivreurUber | null {
  if (!courier || typeof courier !== "object") return null;
  const c = courier as Record<string, unknown>;
  const nom = typeof c.name === "string" && c.name.trim() ? c.name.trim().slice(0, 60) : null;
  const vehicule = [c.vehicle_type, c.vehicle_make, c.vehicle_model, c.vehicle_color].filter((x): x is string => typeof x === "string" && !!x.trim()).join(" ").slice(0, 80) || null;
  const note = typeof c.rating === "number" && Number.isFinite(c.rating) ? Math.round(c.rating * 10) / 10 : null;
  if (!nom && !vehicule) return null;
  return { nom, vehicule, note };
}

const VEHICULES: Record<string, string> = { bicycle: "vélo", car: "voiture", van: "camionnette", truck: "camion", scooter: "scooter", motorcycle: "moto", walker: "à pied" };
export function libelleVehicule(v: string | null) {
  if (!v) return null;
  const [type, ...reste] = v.split(" ");
  return [VEHICULES[type.toLowerCase()] ?? type, ...reste].join(" ");
}

// --- Erreurs --------------------------------------------------------------------------

// Codes de la doc (Create Quote / Create Delivery / Cancel) traduits pour
// l'équipe ; « definitif » = inutile de réessayer automatiquement.
const ERREURS: Record<string, { texte: string; definitif: boolean; livraisonImpossible?: boolean }> = {
  address_undeliverable: { texte: "Uber ne livre pas à cette adresse.", definitif: true, livraisonImpossible: true },
  address_undeliverable_limited_couriers: { texte: "Tous les livreurs Uber sont occupés dans ce secteur pour l'instant.", definitif: true, livraisonImpossible: true },
  couriers_busy: { texte: "Tous les livreurs Uber sont occupés pour l'instant.", definitif: true, livraisonImpossible: true },
  robo_couriers_busy: { texte: "Le livreur de test d'Uber est occupé pour l'instant.", definitif: true, livraisonImpossible: true },
  unknown_location: { texte: "Uber ne reconnaît pas l'adresse de livraison.", definitif: true, livraisonImpossible: true },
  invalid_params: { texte: "Uber a refusé les informations de la course (adresse ou téléphone).", definitif: true },
  pickup_window_too_small: { texte: "Créneau de retrait trop court pour Uber.", definitif: true },
  pickup_ready_too_early: { texte: "Heure de retrait refusée par Uber (trop tôt).", definitif: true },
  pickup_ready_too_late: { texte: "Heure de retrait refusée par Uber (trop tard).", definitif: true },
  pickup_deadline_too_early: { texte: "Heure limite de retrait refusée par Uber.", definitif: true },
  dropoff_deadline_too_early: { texte: "Heure limite de livraison refusée par Uber.", definitif: true },
  dropoff_deadline_before_pickup_deadline: { texte: "Heures de livraison refusées par Uber.", definitif: true },
  dropoff_ready_after_pickup_deadline: { texte: "Heures de livraison refusées par Uber.", definitif: true },
  expired_quote: { texte: "Le devis Uber a expiré.", definitif: false },
  used_quote: { texte: "Le devis Uber a déjà servi.", definitif: false },
  duplicate_delivery: { texte: "Cette course existe déjà chez Uber.", definitif: true },
  missing_payment: { texte: "Aucun moyen de paiement sur votre compte Uber Direct (Billing).", definitif: true },
  not_allowed: { texte: "Opération non autorisée par Uber pour ce compte.", definitif: true },
  customer_suspended: { texte: "Votre compte Uber Direct est suspendu.", definitif: true },
  customer_blocked: { texte: "Votre compte Uber Direct est bloqué (formulaire fiscal ou vérification demandée par Uber).", definitif: true },
  customer_not_found: { texte: "Customer ID introuvable chez Uber.", definitif: true },
  customer_limited: { texte: "Trop de demandes envoyées à Uber : nouvel essai dans un instant.", definitif: false },
  unauthorized: { texte: "Uber refuse les identifiants : reconnectez Uber Direct.", definitif: true },
  noncancelable_delivery: { texte: "Uber n'accepte plus l'annulation de cette course (commande déjà récupérée).", definitif: true },
  delivery_not_found: { texte: "Course introuvable chez Uber.", definitif: true },
  request_timeout: { texte: "Uber ne répond pas : nouvel essai dans un instant.", definitif: false },
  internal_server_error: { texte: "Uber rencontre une erreur : nouvel essai dans un instant.", definitif: false },
  unknown_error: { texte: "Uber rencontre une erreur : nouvel essai dans un instant.", definitif: false },
  service_unavailable: { texte: "Uber est momentanément indisponible : nouvel essai dans un instant.", definitif: false },
};

export function traduireErreurUber(code: string | null, statusHttp: number | null) {
  const connue = code ? ERREURS[code] : undefined;
  if (connue) return connue;
  if (statusHttp === 401) return ERREURS.unauthorized;
  if (statusHttp === 402) return ERREURS.customer_suspended;
  if (statusHttp === 403) return ERREURS.customer_blocked;
  if (statusHttp === 404) return ERREURS.customer_not_found;
  if (statusHttp === 429) return ERREURS.customer_limited;
  if (statusHttp == null || statusHttp >= 500 || statusHttp === 408) return { texte: "Uber ne répond pas : nouvel essai dans un instant.", definitif: false };
  return { texte: "Uber a refusé la demande.", definitif: true };
}

// Délais des nouveaux essais de création (1, 2 puis 5 min), puis échec.
export const ESSAIS_COURSE_MINUTES = [1, 2, 5];
