import { randomBytes } from "node:crypto";
import { MESSAGE_DOUBLE_COURSE_CAISSE } from "../commandes-commun";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { urlApplication } from "@/lib/url-application";
import { normaliserTelephone } from "@/lib/crm/import";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { exigerEtablissement } from "../menu";
import { creerWebhookStuart, demanderJetonStuart, ErreurStuart, supprimerWebhookStuart, tarifStuart, type DependancesStuart } from "./api";
import { apercuIdentifiant, ENTETE_WEBHOOK_STUART, SUJETS_WEBHOOK_STUART, validerIdentifiantsStuart } from "./stuart-commun";

// ============================================================================
// Compte Stuart d'un établissement (migration 049) : connexion vérifiée par
// l'obtention d'un jeton (client_credentials, portée api) puis une demande
// de tarif, identifiants chiffrés (AES-256-GCM) dans restaurant_stuart,
// table sans accès client. Le jeton (1 mois) est gardé chiffré et réutilisé
// jusqu'à une heure de son expiration. AkilAI crée l'abonnement webhook v3
// avec une clé secrète générée (chiffrée), que Stuart renvoie dans l'en-tête
// X-Akilai-Webhook-Key. Rien n'est renvoyé au navigateur ni journalisé.
// ============================================================================

export class ErreurCompteStuart extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurCompteStuart";
  }
}

export type CompteStuartPublic = {
  client_id_apercu: string | null;
  telephone_retrait: string;
  mode_test: boolean;
  webhook_configure: boolean;
  webhook_erreur: string | null;
  statut: "connecte" | "erreur";
  derniere_erreur: string | null;
  verifie_le: string | null;
  dernier_webhook_le: string | null;
};

export type CompteStuart = {
  id: string;
  gestionnaire_id: string;
  etablissement_id: string;
  telephone_retrait: string;
  mode_test: boolean;
  statut: "connecte" | "erreur";
  notifications: boolean;
  identifiants: { client_id: string; client_secret: string };
  webhook_id: string | null;
  webhook_cle: string | null;
  jeton: string | null;
  jeton_expire_le: string | null;
  jeton_demande_le: string | null;
};

export const urlWebhookStuart = (etablissementId: string) => `${urlApplication()}/api/restaurant/livraison/stuart/${etablissementId}`;

const COLONNES =
  "id, gestionnaire_id, etablissement_id, identifiants_chiffres, client_id_apercu, mode_test, jeton_chiffre, jeton_expire_le, jeton_demande_le, telephone_retrait, webhook_id, webhook_cle_chiffree, webhook_erreur, statut, derniere_erreur, verifie_le, dernier_webhook_le";

function publier(l: Record<string, unknown>): CompteStuartPublic {
  return {
    client_id_apercu: (l.client_id_apercu as string | null) ?? null,
    telephone_retrait: l.telephone_retrait as string,
    mode_test: l.mode_test === true,
    webhook_configure: !!l.webhook_id && !!l.webhook_cle_chiffree,
    webhook_erreur: (l.webhook_erreur as string | null) ?? null,
    statut: l.statut === "erreur" ? "erreur" : "connecte",
    derniere_erreur: (l.derniere_erreur as string | null) ?? null,
    verifie_le: (l.verifie_le as string | null) ?? null,
    dernier_webhook_le: (l.dernier_webhook_le as string | null) ?? null,
  };
}

export async function comptesStuart(supabase: SupabaseClient, gestionnaireId: string): Promise<Record<string, CompteStuartPublic>> {
  const { data } = await supabase.from("restaurant_stuart").select(COLONNES).eq("gestionnaire_id", gestionnaireId).limit(50);
  const r: Record<string, CompteStuartPublic> = {};
  for (const l of (data ?? []) as Record<string, unknown>[]) r[l.etablissement_id as string] = publier(l);
  return r;
}

const dechiffrer = (v: unknown) => {
  if (typeof v !== "string" || !v) return null;
  try {
    return dechiffrerCleApi(v);
  } catch {
    return null;
  }
};

function avecIdentifiants(l: Record<string, unknown>): CompteStuart | null {
  try {
    const identifiants = JSON.parse(dechiffrerCleApi(l.identifiants_chiffres as string)) as CompteStuart["identifiants"];
    const webhook_cle = dechiffrer(l.webhook_cle_chiffree);
    return {
      id: l.id as string,
      gestionnaire_id: l.gestionnaire_id as string,
      etablissement_id: l.etablissement_id as string,
      telephone_retrait: l.telephone_retrait as string,
      mode_test: l.mode_test === true,
      statut: l.statut === "erreur" ? "erreur" : "connecte",
      notifications: !!l.webhook_id && !!webhook_cle,
      identifiants,
      webhook_id: (l.webhook_id as string | null) ?? null,
      webhook_cle,
      jeton: dechiffrer(l.jeton_chiffre),
      jeton_expire_le: (l.jeton_expire_le as string | null) ?? null,
      jeton_demande_le: (l.jeton_demande_le as string | null) ?? null,
    };
  } catch {
    console.error("[stuart] Identifiants illisibles", { compte: l.id });
    return null;
  }
}

export async function compteStuart(supabase: SupabaseClient, etablissementId: string, gestionnaireId?: string): Promise<CompteStuart | null> {
  let q = supabase.from("restaurant_stuart").select(COLONNES).eq("etablissement_id", etablissementId);
  if (gestionnaireId) q = q.eq("gestionnaire_id", gestionnaireId);
  const { data } = await q.maybeSingle();
  return data ? avecIdentifiants(data as Record<string, unknown>) : null;
}

// Jeton valide (réutilisé jusqu'à une heure de son expiration). « forcer » :
// Stuart a refusé le jeton gardé ; un nouveau au plus toutes les 5 minutes.
export async function jetonStuart(supabase: SupabaseClient, compte: CompteStuart, deps: DependancesStuart = {}, forcer = false): Promise<string> {
  const maintenant = deps.maintenant?.() ?? new Date();
  if (!forcer && compte.jeton && compte.jeton_expire_le && Date.parse(compte.jeton_expire_le) - maintenant.getTime() > 3_600_000) return compte.jeton;
  if (forcer && compte.jeton_demande_le && maintenant.getTime() - Date.parse(compte.jeton_demande_le) < 5 * 60_000) throw new ErreurStuart(null, 401);
  const { jeton, expireDansSecondes } = await demanderJetonStuart(compte.identifiants, compte.mode_test, deps);
  const expire = new Date(maintenant.getTime() + expireDansSecondes * 1000).toISOString();
  await supabase
    .from("restaurant_stuart")
    .update({ jeton_chiffre: chiffrerCleApi(jeton), jeton_expire_le: expire, jeton_demande_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", compte.id);
  compte.jeton = jeton;
  compte.jeton_expire_le = expire;
  compte.jeton_demande_le = maintenant.toISOString();
  return jeton;
}

// Appel avec le jeton gardé ; 401 → un nouveau jeton, un seul nouvel essai
// (doc). Refus persistant → compte « À vérifier ».
export async function avecJetonStuart<T>(supabase: SupabaseClient, compte: CompteStuart, appel: (jeton: string) => Promise<T>, deps: DependancesStuart = {}): Promise<T> {
  try {
    return await appel(await jetonStuart(supabase, compte, deps));
  } catch (erreur) {
    if (!(erreur instanceof ErreurStuart && erreur.status === 401)) throw erreur;
    try {
      return await appel(await jetonStuart(supabase, compte, deps, true));
    } catch (encore) {
      if (encore instanceof ErreurStuart && encore.status === 401) {
        await supabase.from("restaurant_stuart").update({ statut: "erreur", derniere_erreur: "Stuart refuse les identifiants enregistrés.", updated_at: new Date().toISOString() }).eq("id", compte.id);
      }
      throw encore;
    }
  }
}

// Abonnement webhook v3 (POST /v2/webhooks) : adresse de l'établissement,
// sujets du cycle de vie, clé secrète générée et envoyée par Stuart dans
// l'en-tête X-Akilai-Webhook-Key. Échec : le compte reste connecté, les
// statuts sont relus chaque minute et l'erreur est affichée.
type ResultatWebhook = { webhook_id: string | null; webhook_cle_chiffree: string | null; webhook_erreur: string | null };
async function declarerWebhook(jeton: string, modeTest: boolean, etablissementId: string, deps: DependancesStuart): Promise<ResultatWebhook> {
  const cle = randomBytes(32).toString("hex");
  try {
    const r = await creerWebhookStuart(
      jeton,
      modeTest,
      { url: urlWebhookStuart(etablissementId), version: "v3", topics: [...SUJETS_WEBHOOK_STUART], enabled: true, authentication_header: ENTETE_WEBHOOK_STUART, authentication_key: cle },
      deps
    );
    const id = r.id != null ? String(r.id).slice(0, 40) : null;
    if (!id) throw new ErreurStuart(null, 500);
    return { webhook_id: id, webhook_cle_chiffree: chiffrerCleApi(cle), webhook_erreur: null };
  } catch (erreur) {
    const code = erreur instanceof ErreurStuart ? erreur.code : null;
    console.error("[stuart] Abonnement webhook non créé", { etablissement: etablissementId, code, status: erreur instanceof ErreurStuart ? erreur.status : null });
    return {
      webhook_id: null,
      webhook_cle_chiffree: null,
      webhook_erreur:
        erreur instanceof ErreurStuart && erreur.status === 422
          ? "Stuart refuse de déclarer l'adresse de notification (6 abonnements au plus, adresse déjà déclarée ?). Les statuts sont relus chaque minute."
          : "Adresse de notification non déclarée chez Stuart : les statuts sont relus chaque minute. Réessayez plus tard.",
    };
  }
}

async function supprimerWebhook(compte: CompteStuart, deps: DependancesStuart, supabase: SupabaseClient) {
  if (!compte.webhook_id) return;
  try {
    await avecJetonStuart(supabase, compte, (jeton) => supprimerWebhookStuart(jeton, compte.mode_test, compte.webhook_id!, deps), deps);
  } catch (erreur) {
    console.error("[stuart] Abonnement webhook non supprimé", { compte: compte.id, status: erreur instanceof ErreurStuart ? erreur.status : null });
  }
}

export async function connecterStuart(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesStuart = {}) {
  const etab = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  // Livraison gérée par la caisse (HubRise) : un prestataire connecté ici
  // pourrait commander une seconde course pour la même commande.
  const { data: reglage } = await supabase.from("restaurant_etablissements").select("livraison").eq("id", etab.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if ((reglage as { livraison?: { expedition?: unknown } | null } | null)?.livraison?.expedition === "caisse") throw new ErreurCompteStuart(MESSAGE_DOUBLE_COURSE_CAISSE, 409);
  const saisie = validerIdentifiantsStuart(body, normaliserTelephone);
  if (typeof saisie === "string") throw new ErreurCompteStuart(saisie);
  const maintenant = deps.maintenant?.() ?? new Date();

  // 1. Vérification des identifiants par l'obtention d'un jeton dans
  // l'environnement déclaré (test ou production).
  let jeton: { jeton: string; expireDansSecondes: number };
  try {
    jeton = await demanderJetonStuart({ client_id: saisie.client_id, client_secret: saisie.client_secret }, saisie.mode_test, deps);
  } catch (erreur) {
    throw new ErreurCompteStuart(erreur instanceof ErreurStuart ? erreur.message : "Vérification impossible.", 400);
  }

  // 2. Demande de tarif test depuis l'adresse de l'établissement. Seuls les
  // refus liés au compte (401, 403) bloquent ; une adresse hors zone est
  // signalée sans bloquer.
  let avertissement: string | null = null;
  const adresse = etab.adresse_id ? (await lireAdresses(supabase, gestionnaireId)).find((a) => a.id === etab.adresse_id) : null;
  if (!adresse) avertissement = "Ajoutez l'adresse de l'établissement (Réglages → Établissements) : Stuart en a besoin pour les tarifs et les courses.";
  else {
    const point = { address: adresse.adresse, ...(adresse.latitude != null && adresse.longitude != null ? { coordinates: { lat: adresse.latitude, long: adresse.longitude } } : {}) };
    try {
      await tarifStuart(jeton.jeton, saisie.mode_test, { job: { pickups: [point], dropoffs: [{ ...point, package_type: "small" }] } }, deps);
    } catch (erreur) {
      if (erreur instanceof ErreurStuart && (erreur.status === 401 || erreur.status === 403)) throw new ErreurCompteStuart(erreur.message, 400);
      if (erreur instanceof ErreurStuart && erreur.livraisonImpossible) avertissement = `Tarif test refusé par Stuart : ${erreur.message.replace(/[.\s]+$/, "")}. Vérifiez que l'adresse de l'établissement est dans une zone desservie par Stuart.`;
    }
  }

  // 3. Ancien abonnement (reconnexion) supprimé, nouvel abonnement déclaré.
  const ancien = await compteStuart(supabase, etab.id, gestionnaireId);
  if (ancien) await supprimerWebhook(ancien, deps, supabase);
  const webhook = await declarerWebhook(jeton.jeton, saisie.mode_test, etab.id, deps);

  const ligne = {
    gestionnaire_id: gestionnaireId,
    etablissement_id: etab.id,
    identifiants_chiffres: chiffrerCleApi(JSON.stringify({ client_id: saisie.client_id, client_secret: saisie.client_secret })),
    client_id_apercu: apercuIdentifiant(saisie.client_id),
    mode_test: saisie.mode_test,
    jeton_chiffre: chiffrerCleApi(jeton.jeton),
    jeton_expire_le: new Date(maintenant.getTime() + jeton.expireDansSecondes * 1000).toISOString(),
    jeton_demande_le: maintenant.toISOString(),
    telephone_retrait: saisie.telephone,
    ...webhook,
    statut: "connecte",
    derniere_erreur: avertissement,
    verifie_le: maintenant.toISOString(),
    updated_at: maintenant.toISOString(),
  };
  const { error } = await supabase.from("restaurant_stuart").upsert(ligne, { onConflict: "etablissement_id" });
  if (error) {
    console.error("[stuart] Enregistrement du compte impossible", { etablissement: etab.id, code: error.code });
    throw new ErreurCompteStuart("Enregistrement impossible.", 500);
  }
  console.info("[stuart] Compte connecté", { etablissement: etab.id, test: saisie.mode_test, webhook: !!webhook.webhook_id });
  return { mode_test: saisie.mode_test, webhook: !!webhook.webhook_id, avertissement };
}

// Téléphone de retrait, ou nouvel essai de déclaration de l'adresse de
// notification, sans recoller les identifiants.
export async function modifierStuart(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesStuart = {}) {
  const etab = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  const compte = await compteStuart(supabase, etab.id, gestionnaireId);
  if (!compte) throw new ErreurCompteStuart("Stuart n'est pas connecté pour cet établissement.", 404);
  const maj: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.telephone === "string") {
    const tel = normaliserTelephone(body.telephone);
    if (!tel) throw new ErreurCompteStuart("Téléphone de l'établissement invalide (format international).");
    maj.telephone_retrait = tel;
  }
  if (body.declarer_webhook === true) {
    if (compte.webhook_id) await supprimerWebhook(compte, deps, supabase);
    const jeton = await avecJetonStuart(supabase, compte, async (j) => j, deps).catch((e) => {
      throw new ErreurCompteStuart(e instanceof ErreurStuart ? e.message : "Stuart est injoignable.", 502);
    });
    Object.assign(maj, await declarerWebhook(jeton, compte.mode_test, etab.id, deps));
  }
  const { error } = await supabase.from("restaurant_stuart").update(maj).eq("id", compte.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCompteStuart("Enregistrement impossible.", 500);
  return { webhook: body.declarer_webhook === true ? !!maj.webhook_id : undefined };
}

// Déconnexion : abonnement webhook supprimé chez Stuart, identifiants, jeton
// et clé effacés. Les courses en cours restent chez Stuart ; l'expédition
// passe à Uber Direct s'il est connecté, sinon repasse en « prestataire ».
export async function deconnecterStuart(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesStuart = {}) {
  const etab = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  const compte = await compteStuart(supabase, etab.id, gestionnaireId);
  if (compte) await supprimerWebhook(compte, deps, supabase);
  const { error } = await supabase.from("restaurant_stuart").delete().eq("etablissement_id", etab.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCompteStuart("Déconnexion impossible.", 500);
  const { data } = await supabase.from("restaurant_etablissements").select("livraison").eq("id", etab.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const livraison = ((data as { livraison: Record<string, unknown> | null } | null)?.livraison ?? {}) as Record<string, unknown>;
  if (livraison.expedition === "stuart") {
    const { data: uber } = await supabase.from("restaurant_uber_direct").select("id").eq("etablissement_id", etab.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    await supabase
      .from("restaurant_etablissements")
      .update({ livraison: uber ? { ...livraison, expedition: "uber_direct" } : { ...livraison, expedition: "prestataire", prestataire: "Stuart", frais_mode: "zones" }, updated_at: new Date().toISOString() })
      .eq("id", etab.id)
      .eq("gestionnaire_id", gestionnaireId);
  }
  console.info("[stuart] Compte déconnecté", { etablissement: etab.id });
}
