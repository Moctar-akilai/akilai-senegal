// ============================================================================
// AkilAI Connect, étape 3 : Stuart (migration 049). Logique sans dépendance
// serveur, partagée par l'écran (navigateur), le serveur et les tests.
//
// Fondé uniquement sur la documentation officielle de l'API Stuart
// (api-docs.stuart.com, « Stuart On-demand API » 3.0.1, fichier OpenAPI) :
//   - environnements : test https://api.sandbox.stuart.com (livreurs
//     simulés), production https://api.stuart.com ; identifiants séparés ;
//   - authentification : POST /oauth/token (x-www-form-urlencoded,
//     client_id, client_secret, grant_type client_credentials, scope api) ;
//     jeton valable 1 mois (expires_in), à garder et réutiliser ; 401 →
//     nouveau jeton puis un seul nouvel essai ;
//   - tarif : POST /v2/jobs/pricing (même corps que la création) →
//     amount, amount_with_tax, currency (unités de la devise) ; ne réserve
//     rien ;
//   - création : POST /v2/jobs (job.pickups[1], job.dropoffs[] avec
//     package_type, client_reference stable et unique — 10 caractères
//     lisibles conseillés —, pickup_at ≥ 3 min dans le futur) → job.id,
//     deliveries[].id, tracking_url (lien du client), pricing ; délai
//     dépassé = résultat ambigu : rechercher la référence (GET
//     /v2/jobs?client_reference=) avant de recréer ;
//   - lecture : GET /v2/jobs/{id} (rapprochement, pas de suivi en boucle) ;
//   - annulation : POST /v2/deliveries/{id}/cancel (public_reason_key,
//     comment) → 204 ; refusée (CANCELLATION_ERROR) après la récupération ;
//   - webhooks v3 : abonnement POST /v2/webhooks (url, version v3, topics,
//     enabled, authentication_header commençant par « X- »,
//     authentication_key) ; Stuart envoie la clé dans cet en-tête à chaque
//     notification ; dédoublonnage par event_id ; details.package.id =
//     identifiant de la livraison.
// ============================================================================

import { apercuIdentifiant, tronquer, nomArticleCourse, adresseTexteCourse, type AdresseCourse, type ArticleCourse, type Retrait, type StatutCourseActive, type TailleColis } from "../livraison/livraison-commun";

export const URL_STUART_TEST = "https://api.sandbox.stuart.com";
export const URL_STUART_PRODUCTION = "https://api.stuart.com";
export const urlStuart = (modeTest: boolean) => (modeTest ? URL_STUART_TEST : URL_STUART_PRODUCTION);
export const PORTEE_STUART = "api";
// En-tête d'authentification des webhooks (doc : nom commençant par « X- »).
export const ENTETE_WEBHOOK_STUART = "X-Akilai-Webhook-Key";
// Sujets v3 du cycle de vie d'un colis (courier_moving = position du
// livreur, package_split = nouveau colis : non utilisés).
export const SUJETS_WEBHOOK_STUART = [
  "package_created",
  "courier_assigned",
  "courier_arriving",
  "courier_waiting",
  "package_delivering",
  "package_delivered",
  "package_canceled",
  "package_returning",
  "package_returned",
  "courier_reassigning",
] as const;

// --- Identifiants ---------------------------------------------------------------------

export type IdentifiantsStuartSaisis = { client_id: string; client_secret: string; telephone: string; mode_test: boolean };

export function validerIdentifiantsStuart(v: Record<string, unknown>, normaliserTelephone: (t: string) => string | null): IdentifiantsStuartSaisis | string {
  const t = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const client_id = t(v.client_id, 200);
  const client_secret = t(v.client_secret, 400);
  if (!/^[A-Za-z0-9_.-]{8,200}$/.test(client_id)) return "Client ID invalide : copiez-le depuis la page API du tableau de bord Stuart.";
  if (client_secret.length < 8 || /\s/.test(client_secret)) return "Client Secret invalide : copiez-le en entier, sans espace.";
  const telephone = typeof v.telephone === "string" ? normaliserTelephone(v.telephone) : null;
  if (!telephone) return "Téléphone de l'établissement invalide (format international, ex. +33 1 23 45 67 89) : le livreur l'appelle s'il ne trouve pas le restaurant.";
  return { client_id, client_secret, telephone, mode_test: v.mode_test !== false };
}

export { apercuIdentifiant };

// Étapes du guide affiché dans Réglages → Livraison.
export const GUIDE_STUART = [
  "Pour tester : créez un compte sur dashboard.sandbox.stuart.com (environnement de test, livreurs simulés), ajoutez une carte de test dans Settings → Billing, puis demandez vos identifiants d'API dans Settings → API. Pour de vraies courses : mêmes étapes sur dashboard.stuart.com avec un vrai moyen de paiement (c'est ce compte que Stuart facture).",
  "Copiez le Client ID et le Client Secret de la page API, puis collez-les ci-dessous. Cochez « Identifiants de test » s'ils viennent de l'environnement de test.",
  "AkilAI vérifie les identifiants (jeton puis demande de tarif) et déclare lui-même chez Stuart l'adresse de notification ci-dessous : les statuts des courses arrivent alors en direct, avec une clé secrète vérifiée à chaque notification.",
  "Vérifiez que l'adresse de l'établissement (Paramètres → Profil de l'entreprise → Adresses) est complète : Stuart refuse les tarifs sans adresse précise.",
];

// --- Corps des requêtes ---------------------------------------------------------------

const coordonnees = (lat: number | null, lng: number | null) => (lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) ? { coordinates: { lat, long: lng } } : {});
const plusDeTroisMinutes = (pret: Date | null, maintenant: Date) => !!pret && pret.getTime() > maintenant.getTime() + 3 * 60_000 + 30_000;

// Tarif : adresses, taille du colis ; heure de retrait si elle est connue.
export function corpsTarifStuart(r: Retrait, livraison: AdresseCourse, entree: { taille: TailleColis; pretLe: Date | null; maintenant: Date }) {
  return {
    job: {
      ...(plusDeTroisMinutes(entree.pretLe, entree.maintenant) ? { pickup_at: entree.pretLe!.toISOString() } : {}),
      pickups: [{ address: r.adresse, ...coordonnees(r.latitude, r.longitude) }],
      dropoffs: [{ package_type: entree.taille, address: adresseTexteCourse(livraison), ...coordonnees(livraison.latitude, livraison.longitude) }],
    },
  };
}

// Référence de la course (vue par le livreur, demandée au retrait) : numéro
// de la commande + 4 caractères de son identifiant ; suffixe à chaque
// nouvelle course pour la même commande (une référence active est unique).
export function referenceStuart(numero: number, commandeId: string, creations: number) {
  return `${numero}-${commandeId.replace(/-/g, "").slice(0, 4)}${creations > 0 ? `-${creations + 1}` : ""}`;
}

// Nom du client en prénom / nom (la doc sépare les deux).
function decouperNom(nom: string | null) {
  const t = (nom ?? "").trim().replace(/\s+/g, " ");
  if (!t) return { firstname: "Client" };
  const i = t.indexOf(" ");
  return i < 0 ? { firstname: tronquer(t, 191) } : { firstname: tronquer(t.slice(0, i), 191), lastname: tronquer(t.slice(i + 1), 191) };
}

export function corpsCourseStuart(
  r: Retrait & { etablissement: string },
  livraison: AdresseCourse,
  c: { numero: string; reference: string; nomClient: string | null; telephoneClient: string; articles: ArticleCourse[]; remarque: string | null; pretLe: Date | null },
  options: { taille: TailleColis; maintenant: Date }
) {
  const contenu = c.articles.slice(0, 50).map((a) => `${Math.max(1, Math.round(a.quantite))} × ${nomArticleCourse(a)}`).join(", ");
  const instructions = [livraison.quartier ? `Quartier : ${livraison.quartier}` : null, c.remarque ? `Remarque : ${c.remarque}` : null].filter(Boolean).join(" · ");
  return {
    job: {
      ...(plusDeTroisMinutes(c.pretLe, options.maintenant) ? { pickup_at: c.pretLe!.toISOString() } : {}),
      assignment_code: tronquer(`${c.numero} ${r.etablissement}`, 191),
      pickups: [
        {
          address: r.adresse,
          ...coordonnees(r.latitude, r.longitude),
          comment: tronquer(`Commande ${c.numero} (référence ${c.reference}) — donnez ce numéro au comptoir.`, 1000),
          contact: { company: tronquer(r.etablissement, 191), firstname: tronquer(r.etablissement, 191), phone: r.telephone },
        },
      ],
      dropoffs: [
        {
          package_type: options.taille,
          package_description: tronquer(`Commande ${c.numero}${contenu ? ` : ${contenu}` : ""}`, 1000),
          client_reference: c.reference,
          address: adresseTexteCourse(livraison),
          ...coordonnees(livraison.latitude, livraison.longitude),
          ...(instructions ? { comment: tronquer(instructions, 1000) } : {}),
          contact: { ...decouperNom(c.nomClient), phone: c.telephoneClient },
        },
      ],
    },
  };
}

// --- Statuts --------------------------------------------------------------------------

// Statuts des livraisons (deliveries[].status) → statuts communs AkilAI.
const STATUTS_LIVRAISON: Record<string, StatutCourseActive> = {
  pending: "recherche",
  picking: "vers_restaurant",
  almost_picking: "vers_restaurant",
  waiting_at_pickup: "vers_restaurant",
  delivering: "vers_client",
  almost_delivering: "vers_client",
  waiting_at_dropoff: "vers_client",
  delivered: "livree",
  cancelled: "annulee",
  canceled: "annulee",
};
export const statutCommunStuart = (s: unknown): StatutCourseActive | null => STATUTS_LIVRAISON[String(s)] ?? null;

// Sujets des webhooks v3 → statuts communs (courier_reassigning : la
// livraison reste active, un nouveau livreur sera assigné).
export function statutDepuisSujet(sujet: string, tache: unknown): StatutCourseActive | null {
  switch (sujet) {
    case "package_created":
      return "recherche";
    case "courier_assigned":
      return "vers_restaurant";
    case "courier_arriving":
    case "courier_waiting":
      return tache === "dropoff" ? "vers_client" : "vers_restaurant";
    case "package_delivering":
      return "vers_client";
    case "package_delivered":
      return "livree";
    case "package_canceled":
      return "annulee";
    case "package_returning":
    case "package_returned":
      return "retournee";
    default:
      return null;
  }
}

// Raisons d'annulation sans livreur (doc « Cancellations »).
export const RAISONS_SANS_LIVREUR = new Set(["no_supply", "job_expired"]);

const RAISONS: Record<string, string> = {
  "end-customer_unreachable": "client injoignable",
  duplicate_package: "colis en double",
  customer_cancellation_requested: "annulation demandée",
  pu_closed: "restaurant fermé",
  address_error: "erreur d'adresse",
  no_supply: "aucun livreur disponible",
  wrong_package_size: "taille de colis incorrecte",
  incorrect_package: "colis incorrect",
  technical_issue: "problème technique",
  courier_issue: "problème de livreur",
  package_not_ready: "commande pas prête",
  package_damaged: "colis abîmé",
  other: "autre raison",
  job_expired: "aucun livreur trouvé à temps",
  cold_chain: "chaîne du froid",
  "end-customer_refused_package": "colis refusé par le client",
  "end-customer_underaged": "client mineur",
  cash_or_equipment_return: "retour d'espèces ou de matériel",
};
export const traduireRaisonStuart = (cle: unknown) => (typeof cle === "string" && cle ? (RAISONS[cle] ?? cle.slice(0, 80)) : null);

const VEHICULES: Record<string, string> = { walk: "à pied", bike: "vélo", motorbike: "moto", car: "voiture", cargobike: "vélo cargo", van: "camionnette", cargobikexl: "vélo cargo XL", motorbikexl: "moto XL" };
export const libelleTransportStuart = (t: unknown) => (typeof t === "string" && t ? (VEHICULES[t] ?? t.slice(0, 40)) : null);

// --- Erreurs --------------------------------------------------------------------------

// Codes d'erreur de la doc (422 et autres) traduits pour l'équipe.
type ErreurConnue = { texte: string; definitif: boolean; livraisonImpossible?: boolean; sansLivreur?: boolean };
const ERREURS: Record<string, ErreurConnue> = {
  ADDRESS_INVALID: { texte: "Stuart ne livre pas à cette adresse (hors de sa zone).", definitif: true, livraisonImpossible: true },
  CANT_GEOCODE_ADDRESS: { texte: "Stuart ne trouve pas l'adresse de livraison.", definitif: true, livraisonImpossible: true },
  OUT_OF_RANGE: { texte: "Adresse hors de la zone couverte par Stuart.", definitif: true, livraisonImpossible: true },
  JOB_DISTANCE_NOT_ALLOWED: { texte: "Distance trop grande pour une course Stuart.", definitif: true, livraisonImpossible: true },
  LOCATION_TEMPORARILY_UNAVAILABLE: { texte: "Stuart ne livre pas ce secteur pour le moment (forte demande ou zone indisponible).", definitif: false, livraisonImpossible: true, sansLivreur: true },
  INVALID_COORDINATES: { texte: "Coordonnées de l'adresse refusées par Stuart.", definitif: true },
  PHONE_INVALID: { texte: "Numéro de téléphone refusé par Stuart.", definitif: true },
  EMAIL_INVALID: { texte: "Adresse e-mail refusée par Stuart.", definitif: true },
  RECORD_INVALID: { texte: "Stuart a refusé les informations de la course.", definitif: true },
  UNSUPPORTED_JOB_STACKING: { texte: "Colis trop volumineux pour Stuart.", definitif: true },
  JOB_INVALID_DUPLICATED_ORDER_ID: { texte: "Cette course existe déjà chez Stuart.", definitif: true },
  QUOTED_PRICE_EXCEEDED: { texte: "Le prix Stuart dépasse le tarif convenu avec Stuart.", definitif: true },
  CREDIT_CARD_NOT_FOUND: { texte: "Aucune carte de paiement sur votre compte Stuart (Settings → Billing).", definitif: true },
  PAYMENT_DECLINED: { texte: "Paiement refusé par Stuart : vérifiez la carte de votre compte Stuart.", definitif: true },
  CARD_EXPIRED: { texte: "La carte de votre compte Stuart a expiré.", definitif: true },
  CARD_NOT_ACTIVATED: { texte: "La carte de votre compte Stuart n'est pas activée.", definitif: true },
  CARD_ABOUT_TO_EXPIRE: { texte: "La carte de votre compte Stuart arrive à expiration : mettez-la à jour.", definitif: true },
  EXTERNAL_ACQUIRER_ERROR: { texte: "Le paiement Stuart a échoué : nouvel essai dans un instant.", definitif: false },
  CANCELLATION_ERROR: { texte: "Stuart n'accepte plus l'annulation de cette course (commande déjà récupérée).", definitif: true },
  invalid_client: { texte: "Stuart refuse ce Client ID ou ce Client Secret : copiez-les à nouveau (et vérifiez l'environnement de test ou de production).", definitif: true },
  invalid_grant: { texte: "Stuart refuse ces identifiants.", definitif: true },
  invalid_scope: { texte: "Ces identifiants n'ont pas accès à l'API Stuart.", definitif: true },
};

export function traduireErreurStuart(code: string | null, statusHttp: number | null): ErreurConnue {
  const connue = code ? ERREURS[code] : undefined;
  if (connue) return connue;
  if (statusHttp === 401) return { texte: "Stuart refuse les identifiants : reconnectez Stuart.", definitif: true };
  if (statusHttp === 403) return { texte: "Opération non autorisée par Stuart pour ce compte.", definitif: true };
  if (statusHttp === 404) return { texte: "Course introuvable chez Stuart.", definitif: true };
  if (statusHttp === 429) return { texte: "Trop de demandes envoyées à Stuart : nouvel essai dans un instant.", definitif: false };
  if (statusHttp == null || statusHttp >= 500 || statusHttp === 408) return { texte: "Stuart ne répond pas : nouvel essai dans un instant.", definitif: false };
  return { texte: "Stuart a refusé la demande.", definitif: true };
}
