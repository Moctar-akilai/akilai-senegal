import type { SupabaseClient } from "@supabase/supabase-js";
import { enregistrerCallback, ErreurHubrise, lireLocation, type DependancesHubrise } from "./api";
import { connexionAvecJeton, ErreurConnexionHubrise, signalerEchecHubrise, type ConnexionAvecJeton } from "./connexion";
import { horairesCommandeDepuisHubrise, preparationDepuisHubrise, type InfosLocationHubrise } from "./hubrise-commun";

// ============================================================================
// Point de vente HubRise (migration 073) : horaires d'ouverture, temps de
// préparation et acceptation des commandes, lus par GET /location à la
// connexion, à chaque callback location.update et sur demande. Quand le
// restaurant choisit « suivre la caisse » (restaurant_hubrise.horaires_caisse),
// l'établissement prend les horaires de commande, le temps de préparation
// (base + supplément « busy ») et la pause (« paused ») de la caisse. AkilAI
// n'écrit jamais ces réglages chez HubRise : la caisse reste la référence.
// ============================================================================

// Pause sans heure de reprise dans la caisse : AkilAI met les commandes en
// pause pour 7 jours au plus, levée dès que la caisse reprend (callback).
export const PAUSE_CAISSE_MAX_MS = 7 * 24 * 3600_000;

export type ResultatLocation = { ok: true; infos: InfosLocationHubrise; applique: boolean; avertissements: string[] } | { ok: false; erreur: string };

export async function appliquerLocationEtablissement(
  supabase: SupabaseClient,
  cx: Pick<ConnexionAvecJeton, "id" | "gestionnaire_id" | "etablissement_id" | "pause_par_caisse">,
  infos: InfosLocationHubrise,
  maintenant = new Date()
): Promise<string[]> {
  const { data: etab } = await supabase
    .from("restaurant_etablissements")
    .select("debut_service_soir")
    .eq("id", cx.etablissement_id)
    .eq("gestionnaire_id", cx.gestionnaire_id)
    .maybeSingle();
  if (!etab) return [];
  const maj: Record<string, unknown> = {};
  const avertissements: string[] = [];
  if (infos.opening_hours) {
    const r = horairesCommandeDepuisHubrise(infos.opening_hours, infos.cutoff_time, (etab as { debut_service_soir?: string }).debut_service_soir ?? "16:00");
    maj.horaires_mode = "specifiques";
    maj.horaires_commande = r.horaires;
    avertissements.push(...r.avertissements);
  } else {
    avertissements.push("Horaires d'ouverture non renseignés dans HubRise : les horaires de commande d'AkilAI sont gardés.");
  }
  const preparation = preparationDepuisHubrise(infos);
  if (preparation != null) maj.preparation_minutes = preparation;
  let pauseParCaisse = cx.pause_par_caisse;
  if (infos.order_acceptance.mode === "paused") {
    const reprise = infos.order_acceptance.resume_at ? new Date(infos.order_acceptance.resume_at) : null;
    maj.pause_jusqu_au = (reprise && reprise > maintenant ? reprise : new Date(maintenant.getTime() + PAUSE_CAISSE_MAX_MS)).toISOString();
    pauseParCaisse = true;
  } else if (cx.pause_par_caisse) {
    maj.pause_jusqu_au = null;
    pauseParCaisse = false;
  }
  if (Object.keys(maj).length) await supabase.from("restaurant_etablissements").update(maj).eq("id", cx.etablissement_id).eq("gestionnaire_id", cx.gestionnaire_id);
  if (pauseParCaisse !== cx.pause_par_caisse) await supabase.from("restaurant_hubrise").update({ pause_par_caisse: pauseParCaisse }).eq("id", cx.id);
  return avertissements;
}

export async function synchroniserLocation(supabase: SupabaseClient, cx: ConnexionAvecJeton, deps: DependancesHubrise = {}, maintenant = new Date()): Promise<ResultatLocation> {
  let infos: InfosLocationHubrise;
  try {
    infos = (await lireLocation(cx.jeton, deps)).infos;
  } catch (erreur) {
    if (erreur instanceof ErreurHubrise && erreur.status === 401) await signalerEchecHubrise(supabase, cx, erreur);
    const message = erreur instanceof ErreurHubrise ? erreur.message : "HubRise est injoignable pour le moment.";
    await supabase.from("restaurant_hubrise").update({ location_erreur: message.slice(0, 300) }).eq("id", cx.id);
    console.error("[hubrise] Point de vente non lu", { etablissement: cx.etablissement_id, status: erreur instanceof ErreurHubrise ? erreur.status : undefined });
    return { ok: false, erreur: message };
  }
  await supabase.from("restaurant_hubrise").update({ location_infos: infos, location_lue_le: maintenant.toISOString(), location_erreur: null }).eq("id", cx.id);
  const avertissements = cx.horaires_caisse ? await appliquerLocationEtablissement(supabase, cx, infos, maintenant) : [];
  console.info("[hubrise] Point de vente lu", {
    etablissement: cx.etablissement_id,
    applique: cx.horaires_caisse,
    jours: infos.opening_hours ? Object.keys(infos.opening_hours).length : null,
    acceptation: infos.order_acceptance.mode,
  });
  return { ok: true, infos, applique: cx.horaires_caisse, avertissements };
}

// Choix du restaurant : horaires et temps de préparation de la caisse.
// Le callback est réenregistré (il suit location.update depuis la
// migration 073, les connexions plus anciennes ne le suivaient pas).
export async function changerHorairesCaisse(supabase: SupabaseClient, gestionnaireId: string, etablissementId: unknown, actif: unknown, deps: DependancesHubrise = {}): Promise<ResultatLocation> {
  if (typeof etablissementId !== "string" || typeof actif !== "boolean") throw new ErreurConnexionHubrise("Requête invalide.");
  const cx = await connexionAvecJeton(supabase, { etablissementId, gestionnaireId });
  if (!cx) throw new ErreurConnexionHubrise("Connectez d'abord HubRise.", 409);
  try {
    await enregistrerCallback(cx.jeton, cx.import_auto, deps);
  } catch (erreur) {
    console.error("[hubrise] Callback non mis à jour", { etablissement: etablissementId, status: erreur instanceof ErreurHubrise ? erreur.status : undefined });
  }
  await supabase.from("restaurant_hubrise").update({ horaires_caisse: actif, updated_at: new Date().toISOString() }).eq("id", cx.id);
  // Pause posée par la caisse : levée quand le restaurant reprend la main.
  if (!actif && cx.pause_par_caisse) {
    await supabase.from("restaurant_etablissements").update({ pause_jusqu_au: null }).eq("id", cx.etablissement_id).eq("gestionnaire_id", gestionnaireId);
    await supabase.from("restaurant_hubrise").update({ pause_par_caisse: false }).eq("id", cx.id);
  }
  return synchroniserLocation(supabase, { ...cx, horaires_caisse: actif, pause_par_caisse: actif ? cx.pause_par_caisse : false }, deps);
}

export async function relireLocation(supabase: SupabaseClient, gestionnaireId: string, etablissementId: unknown, deps: DependancesHubrise = {}): Promise<ResultatLocation> {
  if (typeof etablissementId !== "string") return { ok: false, erreur: "Établissement invalide." };
  const cx = await connexionAvecJeton(supabase, { etablissementId, gestionnaireId });
  if (!cx) return { ok: false, erreur: "Connectez d'abord HubRise." };
  // Connexion antérieure à la migration 073 : callback mis à jour au passage.
  await enregistrerCallback(cx.jeton, cx.import_auto, deps).catch(() => undefined);
  return synchroniserLocation(supabase, cx, deps);
}
