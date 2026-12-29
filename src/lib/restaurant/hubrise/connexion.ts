import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, cleMaitresse, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { urlRetourOAuth } from "@/lib/url-application";
import {
  enregistrerCallback,
  ErreurHubrise,
  identifiantsClient,
  lireLocation,
  revoquerJeton,
  supprimerCallback,
  type DependancesHubrise,
  type ReponseJeton,
} from "./api";
import { CHEMIN_RETOUR_HUBRISE, SCOPE_HUBRISE, URL_AUTORISATION_HUBRISE, type InfosLocationHubrise, type SourceMenu } from "./hubrise-commun";

// ============================================================================
// Connexion HubRise d'un établissement (migration 047). Flux OAuth « Web
// Application Workflow » : state signé lié à la session, à l'établissement et
// à un nonce gardé en cookie httpOnly ; échange du code côté serveur ; jeton
// chiffré (AES-256-GCM) avec les identifiants de compte, de point de vente,
// de catalogue et de liste clients. Le jeton n'est jamais renvoyé au
// navigateur ni journalisé.
// ============================================================================

export class ErreurConnexionHubrise extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ErreurConnexionHubrise";
    this.status = status;
  }
}

export const COOKIE_NONCE_HUBRISE = "akilai_hubrise_nonce";
export const CHEMIN_COOKIE_HUBRISE = "/api/auth/hubrise";
const DUREE_STATE_MS = 15 * 60_000;

export const nouveauNonceHubrise = () => randomBytes(16).toString("base64url");
const signer = (payload: string) => createHmac("sha256", cleMaitresse()).update(`hubrise:${payload}`).digest("base64url");
const egal = (a: string, b: string) => {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
};

export function signerStateHubrise(gestionnaireId: string, etablissementId: string, nonce: string, maintenant = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ g: gestionnaireId, e: etablissementId, n: nonce, exp: maintenant + DUREE_STATE_MS })).toString("base64url");
  return `${payload}.${signer(payload)}`;
}

// Établissement du state si celui-ci est intact, non expiré, lié au nonce du
// cookie et au gestionnaire de la session ; sinon null.
export function verifierStateHubrise(state: string | null, nonce: string | null | undefined, gestionnaireSession: string | null, maintenant = Date.now()): string | null {
  if (!state || !nonce || !gestionnaireSession) return null;
  const [payload, signature] = state.split(".");
  if (!payload || !signature || !egal(signer(payload), signature)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { g?: unknown; e?: unknown; n?: unknown; exp?: unknown };
    if (typeof p.g !== "string" || typeof p.e !== "string" || typeof p.n !== "string" || typeof p.exp !== "number") return null;
    if (p.exp < maintenant || !egal(p.n, nonce) || p.g !== gestionnaireSession) return null;
    return p.e;
  } catch {
    return null;
  }
}

export const urlRetourHubrise = (origine?: string) => urlRetourOAuth(CHEMIN_RETOUR_HUBRISE, origine);

export function urlAutorisationHubrise(state: string, e: { nom: string; devise: string; entreprise: string | null }, origine?: string) {
  const c = identifiantsClient();
  if (!c) throw new ErreurConnexionHubrise("La connexion HubRise n'est pas encore configurée.", 503);
  const u = new URL(URL_AUTORISATION_HUBRISE);
  u.searchParams.set("redirect_uri", urlRetourHubrise(origine));
  u.searchParams.set("client_id", c.id);
  u.searchParams.set("scope", SCOPE_HUBRISE);
  u.searchParams.set("country", e.devise === "EUR" ? "FR" : "SN");
  if (e.entreprise) u.searchParams.set("account_name", e.entreprise.slice(0, 80));
  u.searchParams.set("location_name", e.nom.slice(0, 80));
  u.searchParams.set("state", state);
  return u.toString();
}

// --- Lecture ------------------------------------------------------------------------

export type ConnexionPublique = {
  etablissement_id: string;
  account_id: string;
  account_name: string | null;
  location_id: string;
  location_name: string | null;
  catalog_id: string | null;
  catalog_name: string | null;
  customer_list_id: string | null;
  customer_list_name: string | null;
  statut: "connecte" | "a_reconnecter";
  echec_le: string | null;
  derniere_erreur: string | null;
  callback_actif: boolean;
  envoyer_commandes: boolean;
  synchro_statut: "ok" | "erreur" | null;
  synchro_erreur: string | null;
  synchro_resume: { categories?: number; produits?: number; groupes?: number; avertissements?: string[] };
  derniere_synchro_le: string | null;
  import_auto: boolean;
  limite_jusqu_au: string | null;
  clients_erreur: string | null;
  // Point de vente HubRise (migration 073).
  horaires_caisse: boolean;
  location_infos: InfosLocationHubrise | null;
  location_lue_le: string | null;
  location_erreur: string | null;
  pause_par_caisse: boolean;
  created_at: string;
};

const COLONNES_PUBLIQUES =
  "etablissement_id, account_id, account_name, location_id, location_name, catalog_id, catalog_name, customer_list_id, customer_list_name, statut, echec_le, derniere_erreur, callback_actif, envoyer_commandes, synchro_statut, synchro_erreur, synchro_resume, derniere_synchro_le, import_auto, limite_jusqu_au, clients_erreur, horaires_caisse, location_infos, location_lue_le, location_erreur, pause_par_caisse, created_at";

export async function connexionsHubrise(supabase: SupabaseClient, gestionnaireId: string): Promise<Record<string, ConnexionPublique>> {
  const { data } = await supabase.from("restaurant_hubrise").select(COLONNES_PUBLIQUES).eq("gestionnaire_id", gestionnaireId).limit(20);
  return Object.fromEntries(((data ?? []) as ConnexionPublique[]).map((c) => [c.etablissement_id, c]));
}

export type ConnexionAvecJeton = ConnexionPublique & {
  id: string;
  gestionnaire_id: string;
  jeton: string;
  devise: string | null;
  fuseau: string | null;
  catalogue_empreinte: string | null;
  inventaire_empreinte: string | null;
  charge_livraison_ref: string | null;
  charge_livraison_nom: string | null;
  charge_service_ref: string | null;
  charge_service_nom: string | null;
};

export async function connexionAvecJeton(supabase: SupabaseClient, filtre: { etablissementId?: string; locationId?: string; gestionnaireId?: string }): Promise<ConnexionAvecJeton | null> {
  let q = supabase
    .from("restaurant_hubrise")
    .select(`id, gestionnaire_id, jeton_chiffre, devise, fuseau, catalogue_empreinte, inventaire_empreinte, charge_livraison_ref, charge_livraison_nom, charge_service_ref, charge_service_nom, ${COLONNES_PUBLIQUES}`);
  if (filtre.etablissementId) q = q.eq("etablissement_id", filtre.etablissementId);
  if (filtre.locationId) q = q.eq("location_id", filtre.locationId);
  if (filtre.gestionnaireId) q = q.eq("gestionnaire_id", filtre.gestionnaireId);
  const { data } = await q.limit(1).maybeSingle();
  if (!data) return null;
  const l = data as Record<string, unknown>;
  try {
    const { jeton_chiffre, ...reste } = l;
    return { ...(reste as unknown as ConnexionAvecJeton), jeton: dechiffrerCleApi(jeton_chiffre as string) };
  } catch {
    console.error("[hubrise] Jeton illisible", { etablissement: l.etablissement_id });
    return null;
  }
}

// --- Erreurs de connexion (doc HubRise « Token Invalidity ») --------------------

export async function signalerEchecHubrise(supabase: SupabaseClient, cx: Pick<ConnexionAvecJeton, "id" | "gestionnaire_id" | "etablissement_id" | "statut">, erreur: unknown) {
  const message = erreur instanceof ErreurHubrise ? erreur.message : "HubRise est injoignable pour le moment.";
  const refuse = erreur instanceof ErreurHubrise && erreur.status === 401;
  const maintenant = new Date().toISOString();
  await supabase
    .from("restaurant_hubrise")
    .update({ derniere_erreur: message.slice(0, 300), ...(refuse ? { statut: "a_reconnecter", echec_le: maintenant } : {}), updated_at: maintenant })
    .eq("id", cx.id);
  if (refuse && cx.statut === "connecte") {
    await supabase.from("notifications").insert({
      gestionnaire_id: cx.gestionnaire_id,
      type: "caisse_erreur",
      titre: "HubRise refuse la connexion",
      message: "Les commandes ne partent plus vers votre caisse : reconnectez HubRise dans Restaurant → Réglages → Connexions. Elles restent sur l'écran Commandes.",
      lien: `/dashboard/restaurant/reglages?vue=connexions&e=${cx.etablissement_id}`,
    });
  }
}

export async function marquerHubriseFonctionnel(supabase: SupabaseClient, id: string) {
  await supabase.from("restaurant_hubrise").update({ echec_le: null, derniere_erreur: null }).eq("id", id).not("echec_le", "is", null);
}

// --- Connexion / déconnexion ------------------------------------------------------

export async function enregistrerConnexionHubrise(
  supabase: SupabaseClient,
  gestionnaireId: string,
  etablissementId: string,
  jeton: ReponseJeton,
  deps: DependancesHubrise = {}
): Promise<ConnexionPublique> {
  const revoquer = () => revoquerJeton(jeton.access_token, deps).catch(() => undefined);
  const { data: e } = await supabase.from("restaurant_etablissements").select("id, devise").eq("id", etablissementId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!e) {
    await revoquer();
    throw new ErreurConnexionHubrise("Établissement introuvable.", 404);
  }
  if (!jeton.location_id) {
    await revoquer();
    throw new ErreurConnexionHubrise("Choisissez un point de vente dans HubRise.");
  }
  // Un point de vente HubRise ne sert qu'un établissement AkilAI (les
  // callbacks sont rattachés par point de vente).
  const { data: autre } = await supabase.from("restaurant_hubrise").select("etablissement_id").eq("location_id", jeton.location_id).neq("etablissement_id", etablissementId).limit(1).maybeSingle();
  if (autre) {
    await revoquer();
    throw new ErreurConnexionHubrise("Ce point de vente HubRise est déjà connecté à un autre établissement.", 409);
  }
  let location;
  try {
    location = await lireLocation(jeton.access_token, deps);
  } catch (erreur) {
    await revoquer();
    throw new ErreurConnexionHubrise(erreur instanceof ErreurHubrise ? erreur.message : "HubRise est injoignable pour le moment.", 502);
  }
  const devise = (e as { devise: string }).devise;
  if (location.currency && location.currency !== devise) {
    await revoquer();
    throw new ErreurConnexionHubrise(`La devise du compte HubRise (${location.currency}) n'est pas celle de l'établissement (${devise}).`);
  }

  // Reconnexion : l'ancien jeton est révoqué s'il diffère.
  const ancienne = await connexionAvecJeton(supabase, { etablissementId, gestionnaireId });
  if (ancienne && ancienne.jeton !== jeton.access_token) await revoquerJeton(ancienne.jeton, deps).catch(() => undefined);
  const importAuto = ancienne?.import_auto ?? true;

  let callback = false;
  try {
    await enregistrerCallback(jeton.access_token, importAuto, deps);
    callback = true;
  } catch (erreur) {
    console.error("[hubrise] Callback non enregistré", { etablissement: etablissementId, status: erreur instanceof ErreurHubrise ? erreur.status : undefined });
  }

  const maintenant = new Date().toISOString();
  const ligne = {
    gestionnaire_id: gestionnaireId,
    etablissement_id: etablissementId,
    jeton_chiffre: chiffrerCleApi(jeton.access_token),
    account_id: jeton.account_id,
    account_name: jeton.account_name,
    location_id: jeton.location_id,
    location_name: jeton.location_name ?? location.name,
    catalog_id: jeton.catalog_id,
    catalog_name: jeton.catalog_name,
    customer_list_id: jeton.customer_list_id,
    customer_list_name: jeton.customer_list_name,
    devise: location.currency,
    fuseau: location.timezone,
    statut: "connecte",
    echec_le: null,
    derniere_erreur: null,
    callback_actif: callback,
    catalogue_empreinte: null,
    inventaire_empreinte: null,
    limite_jusqu_au: null,
    clients_erreur: null,
    location_infos: location.infos,
    location_lue_le: maintenant,
    location_erreur: null,
    prochaine_synchro_le: importAuto ? maintenant : null,
    updated_at: maintenant,
  };
  const { data, error } = await supabase.from("restaurant_hubrise").upsert(ligne, { onConflict: "etablissement_id" }).select(COLONNES_PUBLIQUES).single();
  if (error || !data) {
    await revoquer();
    throw new ErreurConnexionHubrise("Enregistrement de la connexion impossible.", 500);
  }
  console.info("[hubrise] Connexion enregistrée", { etablissement: etablissementId, callback });
  return data as ConnexionPublique;
}

export async function deconnecterHubrise(supabase: SupabaseClient, gestionnaireId: string, etablissementId: unknown, deps: DependancesHubrise = {}) {
  if (typeof etablissementId !== "string") throw new ErreurConnexionHubrise("Établissement invalide.");
  const cx = await connexionAvecJeton(supabase, { etablissementId, gestionnaireId });
  if (cx) {
    await supprimerCallback(cx.jeton, deps).catch(() => undefined);
    await revoquerJeton(cx.jeton, deps).catch(() => undefined);
  }
  await supabase.from("restaurant_hubrise").delete().eq("etablissement_id", etablissementId).eq("gestionnaire_id", gestionnaireId);
  // Le menu redevient géré dans AkilAI (plats importés gardés et modifiables).
  await supabase.from("restaurant_etablissements").update({ menu_source: "akilai", updated_at: new Date().toISOString() }).eq("id", etablissementId).eq("gestionnaire_id", gestionnaireId);
  await supabase.from("restaurant_produits").update({ geres_par_caisse: [], rupture_par_caisse: false }).eq("etablissement_id", etablissementId).eq("gestionnaire_id", gestionnaireId);
  // Livraison gérée par la caisse : l'établissement repasse en course
  // organisée par l'équipe (infos à copier sur la carte de la commande).
  const { data: etab } = await supabase.from("restaurant_etablissements").select("livraison").eq("id", etablissementId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const livraison = (etab as { livraison?: Record<string, unknown> | null } | null)?.livraison;
  if (livraison?.expedition === "caisse") {
    await supabase
      .from("restaurant_etablissements")
      .update({ livraison: { ...livraison, expedition: "prestataire", frais_mode: "zones" }, updated_at: new Date().toISOString() })
      .eq("id", etablissementId)
      .eq("gestionnaire_id", gestionnaireId);
  }
  console.info("[hubrise] Connexion supprimée", { etablissement: etablissementId });
}

export async function changerSourceMenu(supabase: SupabaseClient, gestionnaireId: string, etablissementId: unknown, source: unknown): Promise<SourceMenu> {
  if (typeof etablissementId !== "string" || (source !== "akilai" && source !== "hubrise")) throw new ErreurConnexionHubrise("Requête invalide.");
  if (source === "hubrise") {
    const { data } = await supabase.from("restaurant_hubrise").select("statut, catalog_id").eq("etablissement_id", etablissementId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    if (!data) throw new ErreurConnexionHubrise("Connectez d'abord HubRise.", 409);
    if (!(data as { catalog_id: string | null }).catalog_id) throw new ErreurConnexionHubrise("Aucun catalogue n'a été choisi dans HubRise : reconnectez HubRise et choisissez le catalogue de votre caisse.", 409);
    await supabase.from("restaurant_hubrise").update({ prochaine_synchro_le: new Date().toISOString(), catalogue_empreinte: null }).eq("etablissement_id", etablissementId);
  }
  if (source === "akilai") {
    // Retour au menu géré dans AkilAI : plats gardés, plus aucun champ verrouillé.
    await supabase.from("restaurant_produits").update({ geres_par_caisse: [], rupture_par_caisse: false }).eq("etablissement_id", etablissementId).eq("gestionnaire_id", gestionnaireId);
  }
  const { data, error } = await supabase
    .from("restaurant_etablissements")
    .update({ menu_source: source, updated_at: new Date().toISOString() })
    .eq("id", etablissementId)
    .eq("gestionnaire_id", gestionnaireId)
    .select("id");
  if (error) throw new ErreurConnexionHubrise("Enregistrement impossible.", 500);
  if (!data?.length) throw new ErreurConnexionHubrise("Établissement introuvable.", 404);
  return source;
}

export async function changerEnvoiCommandes(supabase: SupabaseClient, gestionnaireId: string, etablissementId: unknown, actif: unknown) {
  if (typeof etablissementId !== "string" || typeof actif !== "boolean") throw new ErreurConnexionHubrise("Requête invalide.");
  if (!actif) {
    const { data: etab } = await supabase.from("restaurant_etablissements").select("livraison").eq("id", etablissementId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    if ((etab as { livraison?: { expedition?: unknown } | null } | null)?.livraison?.expedition === "caisse") {
      throw new ErreurConnexionHubrise("Les livraisons de cet établissement sont gérées par votre caisse : choisissez d'abord un autre mode d'expédition (Réglages → Livraison).", 409);
    }
  }
  const { data } = await supabase
    .from("restaurant_hubrise")
    .update({ envoyer_commandes: actif, updated_at: new Date().toISOString() })
    .eq("etablissement_id", etablissementId)
    .eq("gestionnaire_id", gestionnaireId)
    .select("id");
  if (!data?.length) throw new ErreurConnexionHubrise("Connectez d'abord HubRise.", 409);
}

// Import du catalogue : automatique (callback catalog.update + relecture
// régulière) ou manuel (bouton « Synchroniser maintenant » seulement), au
// choix du restaurant. Le callback est réenregistré avec les bons événements.
export async function changerImportCatalogue(supabase: SupabaseClient, gestionnaireId: string, etablissementId: unknown, auto: unknown, deps: DependancesHubrise = {}) {
  if (typeof etablissementId !== "string" || typeof auto !== "boolean") throw new ErreurConnexionHubrise("Requête invalide.");
  const cx = await connexionAvecJeton(supabase, { etablissementId, gestionnaireId });
  if (!cx) throw new ErreurConnexionHubrise("Connectez d'abord HubRise.", 409);
  let callback = cx.callback_actif;
  try {
    await enregistrerCallback(cx.jeton, auto, deps);
    callback = true;
  } catch (erreur) {
    console.error("[hubrise] Callback non mis à jour", { etablissement: etablissementId, status: erreur instanceof ErreurHubrise ? erreur.status : undefined });
    if (erreur instanceof ErreurHubrise && erreur.status === 401) await signalerEchecHubrise(supabase, cx, erreur);
    throw new ErreurConnexionHubrise(erreur instanceof ErreurHubrise ? erreur.message : "HubRise est injoignable pour le moment.", 502);
  }
  await supabase
    .from("restaurant_hubrise")
    .update({ import_auto: auto, callback_actif: callback, prochaine_synchro_le: auto ? new Date().toISOString() : null, updated_at: new Date().toISOString() })
    .eq("id", cx.id);
  return auto;
}

// Après un 429 : plus aucun appel non urgent avant la fin de la pause.
export async function noterLimiteHubrise(supabase: SupabaseClient, id: string, erreur: unknown, maintenant = new Date()) {
  if (!(erreur instanceof ErreurHubrise) || erreur.status !== 429) return false;
  const fin = new Date(maintenant.getTime() + (erreur.reessayerApresMs ?? 60_000)).toISOString();
  await supabase.from("restaurant_hubrise").update({ limite_jusqu_au: fin }).eq("id", id);
  console.warn("[hubrise] Limite d'appels atteinte (429)", { connexion: id, jusqu_au: fin });
  return true;
}

export const enPauseLimite = (cx: Pick<ConnexionPublique, "limite_jusqu_au">, maintenant = new Date()) => !!cx.limite_jusqu_au && Date.parse(cx.limite_jusqu_au) > maintenant.getTime();
