import { MESSAGE_DOUBLE_COURSE_CAISSE } from "../commandes-commun";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { urlApplication } from "@/lib/url-application";
import { normaliserTelephone } from "@/lib/crm/import";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { exigerEtablissement } from "../menu";
import { demanderJeton, devisUber, ErreurUber, type DependancesUber } from "./api";
import { apercuIdentifiant, validerIdentifiantsForme } from "./uber-commun";

// ============================================================================
// Compte Uber Direct d'un établissement (migration 048) : connexion vérifiée
// par l'obtention d'un jeton (client_credentials, eats.deliveries), puis
// identifiants chiffrés (AES-256-GCM) dans restaurant_uber_direct, table
// sans accès client. Le jeton (30 jours) est gardé chiffré jusqu'à son
// expiration et réutilisé, comme l'exige la doc (100 demandes par heure au
// plus). Rien n'est renvoyé au navigateur ni journalisé.
// ============================================================================

export class ErreurCompteUber extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurCompteUber";
  }
}

export type CompteUberPublic = {
  customer_apercu: string;
  client_id_apercu: string | null;
  telephone_retrait: string;
  mode_test: boolean;
  signature_configuree: boolean;
  statut: "connecte" | "erreur";
  derniere_erreur: string | null;
  verifie_le: string | null;
  dernier_webhook_le: string | null;
};

export type Identifiants = { client_id: string; client_secret: string; signing_key: string | null };
export type CompteUber = {
  id: string;
  gestionnaire_id: string;
  etablissement_id: string;
  customer_id: string;
  telephone_retrait: string;
  mode_test: boolean;
  statut: "connecte" | "erreur";
  signature: boolean;
  // Cadre commun (migration 049) : webhooks signés configurés.
  notifications: boolean;
  identifiants: Identifiants;
  jeton: string | null;
  jeton_expire_le: string | null;
  jeton_demande_le: string | null;
};

export const urlWebhookUber = (etablissementId: string) => `${urlApplication()}/api/restaurant/livraison/uber/${etablissementId}`;

const COLONNES = "id, gestionnaire_id, etablissement_id, customer_id, identifiants_chiffres, client_id_apercu, signature_configuree, jeton_chiffre, jeton_expire_le, jeton_demande_le, telephone_retrait, mode_test, statut, derniere_erreur, verifie_le, dernier_webhook_le";

function publier(l: Record<string, unknown>): CompteUberPublic {
  return {
    customer_apercu: apercuIdentifiant(String(l.customer_id)),
    client_id_apercu: (l.client_id_apercu as string | null) ?? null,
    telephone_retrait: l.telephone_retrait as string,
    mode_test: l.mode_test === true,
    signature_configuree: l.signature_configuree === true,
    statut: l.statut === "erreur" ? "erreur" : "connecte",
    derniere_erreur: (l.derniere_erreur as string | null) ?? null,
    verifie_le: (l.verifie_le as string | null) ?? null,
    dernier_webhook_le: (l.dernier_webhook_le as string | null) ?? null,
  };
}

export async function comptesUber(supabase: SupabaseClient, gestionnaireId: string): Promise<Record<string, CompteUberPublic>> {
  const { data } = await supabase.from("restaurant_uber_direct").select(COLONNES).eq("gestionnaire_id", gestionnaireId).limit(50);
  const r: Record<string, CompteUberPublic> = {};
  for (const l of (data ?? []) as Record<string, unknown>[]) r[l.etablissement_id as string] = publier(l);
  return r;
}

function avecIdentifiants(l: Record<string, unknown>): CompteUber | null {
  try {
    const identifiants = JSON.parse(dechiffrerCleApi(l.identifiants_chiffres as string)) as Identifiants;
    let jeton: string | null = null;
    if (typeof l.jeton_chiffre === "string" && l.jeton_chiffre) {
      try {
        jeton = dechiffrerCleApi(l.jeton_chiffre);
      } catch {
        jeton = null;
      }
    }
    return {
      id: l.id as string,
      gestionnaire_id: l.gestionnaire_id as string,
      etablissement_id: l.etablissement_id as string,
      customer_id: l.customer_id as string,
      telephone_retrait: l.telephone_retrait as string,
      mode_test: l.mode_test === true,
      statut: l.statut === "erreur" ? "erreur" : "connecte",
      signature: l.signature_configuree === true,
      notifications: l.signature_configuree === true,
      identifiants,
      jeton,
      jeton_expire_le: (l.jeton_expire_le as string | null) ?? null,
      jeton_demande_le: (l.jeton_demande_le as string | null) ?? null,
    };
  } catch {
    console.error("[uber-direct] Identifiants illisibles", { compte: l.id });
    return null;
  }
}

export async function compteUber(supabase: SupabaseClient, etablissementId: string, gestionnaireId?: string): Promise<CompteUber | null> {
  let q = supabase.from("restaurant_uber_direct").select(COLONNES).eq("etablissement_id", etablissementId);
  if (gestionnaireId) q = q.eq("gestionnaire_id", gestionnaireId);
  const { data } = await q.maybeSingle();
  return data ? avecIdentifiants(data as Record<string, unknown>) : null;
}

// Jeton valide (réutilisé jusqu'à une heure de son expiration). « forcer » :
// Uber a refusé le jeton gardé ; un nouveau n'est demandé qu'une fois par
// tranche de 5 minutes pour rester loin de la limite de 100 par heure.
export async function jetonUber(supabase: SupabaseClient, compte: CompteUber, deps: DependancesUber = {}, forcer = false): Promise<string> {
  const maintenant = deps.maintenant?.() ?? new Date();
  if (!forcer && compte.jeton && compte.jeton_expire_le && Date.parse(compte.jeton_expire_le) - maintenant.getTime() > 3_600_000) return compte.jeton;
  if (forcer && compte.jeton_demande_le && maintenant.getTime() - Date.parse(compte.jeton_demande_le) < 5 * 60_000) throw new ErreurUber("unauthorized", 401);
  const { jeton, expireDansSecondes } = await demanderJeton(compte.identifiants, deps);
  const expire = new Date(maintenant.getTime() + expireDansSecondes * 1000).toISOString();
  await supabase
    .from("restaurant_uber_direct")
    .update({ jeton_chiffre: chiffrerCleApi(jeton), jeton_expire_le: expire, jeton_demande_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", compte.id);
  compte.jeton = jeton;
  compte.jeton_expire_le = expire;
  compte.jeton_demande_le = maintenant.toISOString();
  return jeton;
}

// Appel avec le jeton gardé ; un refus 401 → un nouveau jeton, un essai.
// Refus persistant → compte « À vérifier » (message affiché dans Réglages).
export async function avecJetonUber<T>(supabase: SupabaseClient, compte: CompteUber, appel: (jeton: string) => Promise<T>, deps: DependancesUber = {}): Promise<T> {
  try {
    return await appel(await jetonUber(supabase, compte, deps));
  } catch (erreur) {
    if (!(erreur instanceof ErreurUber && erreur.status === 401)) throw erreur;
    try {
      return await appel(await jetonUber(supabase, compte, deps, true));
    } catch (encore) {
      if (encore instanceof ErreurUber && encore.status === 401) {
        await supabase.from("restaurant_uber_direct").update({ statut: "erreur", derniere_erreur: "Uber refuse les identifiants enregistrés.", updated_at: new Date().toISOString() }).eq("id", compte.id);
      }
      throw encore;
    }
  }
}

export async function connecterUber(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesUber = {}) {
  const etab = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  // Livraison gérée par la caisse (HubRise) : un prestataire connecté ici
  // pourrait commander une seconde course pour la même commande.
  const { data: reglage } = await supabase.from("restaurant_etablissements").select("livraison").eq("id", etab.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if ((reglage as { livraison?: { expedition?: unknown } | null } | null)?.livraison?.expedition === "caisse") throw new ErreurCompteUber(MESSAGE_DOUBLE_COURSE_CAISSE, 409);
  const saisie = validerIdentifiantsForme(body, normaliserTelephone);
  if (typeof saisie === "string") throw new ErreurCompteUber(saisie);
  const maintenant = deps.maintenant?.() ?? new Date();

  // 1. Vérification des identifiants par l'obtention d'un jeton.
  let jeton: { jeton: string; expireDansSecondes: number };
  try {
    jeton = await demanderJeton({ client_id: saisie.client_id, client_secret: saisie.client_secret }, deps);
  } catch (erreur) {
    throw new ErreurCompteUber(erreur instanceof ErreurUber ? erreur.message : "Vérification impossible.", 400);
  }

  // 2. Customer ID : un devis de l'établissement vers lui-même. Seuls les
  // refus liés au compte (401, 402, 403, 404) bloquent : une adresse jugée
  // non livrable prouve que le Customer ID est reconnu.
  const adresse = etab.adresse_id ? (await lireAdresses(supabase, gestionnaireId)).find((a) => a.id === etab.adresse_id) : null;
  if (adresse) {
    try {
      await devisUber(
        jeton.jeton,
        saisie.customer_id,
        {
          pickup_address: adresse.adresse,
          dropoff_address: adresse.adresse,
          ...(adresse.latitude != null && adresse.longitude != null ? { pickup_latitude: adresse.latitude, pickup_longitude: adresse.longitude, dropoff_latitude: adresse.latitude, dropoff_longitude: adresse.longitude } : {}),
        },
        deps
      );
    } catch (erreur) {
      if (erreur instanceof ErreurUber && erreur.status != null && [401, 402, 403, 404].includes(erreur.status)) {
        throw new ErreurCompteUber(erreur.status === 404 ? "Uber ne reconnaît pas ce Customer ID : copiez-le à nouveau depuis l'onglet Developer." : erreur.message, 400);
      }
    }
  }

  const ligne = {
    gestionnaire_id: gestionnaireId,
    etablissement_id: etab.id,
    customer_id: saisie.customer_id,
    identifiants_chiffres: chiffrerCleApi(JSON.stringify({ client_id: saisie.client_id, client_secret: saisie.client_secret, signing_key: saisie.signing_key })),
    client_id_apercu: apercuIdentifiant(saisie.client_id),
    signature_configuree: !!saisie.signing_key,
    jeton_chiffre: chiffrerCleApi(jeton.jeton),
    jeton_expire_le: new Date(maintenant.getTime() + jeton.expireDansSecondes * 1000).toISOString(),
    jeton_demande_le: maintenant.toISOString(),
    telephone_retrait: saisie.telephone,
    mode_test: saisie.mode_test,
    statut: "connecte",
    derniere_erreur: null,
    verifie_le: maintenant.toISOString(),
    updated_at: maintenant.toISOString(),
  };
  const { error } = await supabase.from("restaurant_uber_direct").upsert(ligne, { onConflict: "etablissement_id" });
  if (error) {
    console.error("[uber-direct] Enregistrement du compte impossible", { etablissement: etab.id, code: error.code });
    throw new ErreurCompteUber("Enregistrement impossible.", 500);
  }
  console.info("[uber-direct] Compte connecté", { etablissement: etab.id, test: saisie.mode_test });
  return { mode_test: saisie.mode_test, signature: !!saisie.signing_key };
}

// Clé de signature du webhook (créé chez Uber après la connexion) et
// téléphone de retrait, modifiables sans recoller les identifiants.
export async function modifierUber(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const etab = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  const compte = await compteUber(supabase, etab.id, gestionnaireId);
  if (!compte) throw new ErreurCompteUber("Uber Direct n'est pas connecté pour cet établissement.", 404);
  const maj: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.signing_key === "string") {
    const cle = body.signing_key.trim();
    if (cle.length < 8 || cle.length > 400 || /\s/.test(cle)) throw new ErreurCompteUber("Clé de signature du webhook invalide : copiez-la en entier, sans espace.");
    maj.identifiants_chiffres = chiffrerCleApi(JSON.stringify({ ...compte.identifiants, signing_key: cle }));
    maj.signature_configuree = true;
  }
  if (typeof body.telephone === "string") {
    const tel = normaliserTelephone(body.telephone);
    if (!tel) throw new ErreurCompteUber("Téléphone de l'établissement invalide (format international).");
    maj.telephone_retrait = tel;
  }
  if (typeof body.mode_test === "boolean") maj.mode_test = body.mode_test;
  const { error } = await supabase.from("restaurant_uber_direct").update(maj).eq("id", compte.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCompteUber("Enregistrement impossible.", 500);
}

// Déconnexion : identifiants et jeton effacés (la doc ne prévoit pas de
// révocation d'un jeton client_credentials). Les courses en cours restent
// suivies chez Uber ; l'expédition passe à Stuart s'il est connecté, sinon
// repasse en « prestataire » (manuel).
export async function deconnecterUber(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const etab = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  const { error } = await supabase.from("restaurant_uber_direct").delete().eq("etablissement_id", etab.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCompteUber("Déconnexion impossible.", 500);
  const { data } = await supabase.from("restaurant_etablissements").select("livraison").eq("id", etab.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const livraison = ((data as { livraison: Record<string, unknown> | null } | null)?.livraison ?? {}) as Record<string, unknown>;
  if (livraison.expedition === "uber_direct") {
    const { data: stuart } = await supabase.from("restaurant_stuart").select("id").eq("etablissement_id", etab.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    await supabase
      .from("restaurant_etablissements")
      .update({ livraison: stuart ? { ...livraison, expedition: "stuart" } : { ...livraison, expedition: "prestataire", prestataire: "Uber Direct", frais_mode: "zones" }, updated_at: new Date().toISOString() })
      .eq("id", etab.id)
      .eq("gestionnaire_id", gestionnaireId);
  }
  console.info("[uber-direct] Compte déconnecté", { etablissement: etab.id });
}
