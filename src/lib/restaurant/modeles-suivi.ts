// ============================================================================
// Modèles WhatsApp de suivi de commande au ton de l'établissement
// (suivi_*_tu / suivi_*_vous), créés dans le sous-compte Twilio du numéro de
// l'établissement et soumis à Meta automatiquement : à l'enregistrement des
// réglages et par la reprise (une fois par modèle : un modèle refusé ou en
// erreur n'est jamais recréé tout seul). Les modèles plus anciens de la
// bibliothèque restent en repli tant qu'ils ne sont pas approuvés.
// ============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { creerEtSoumettreModele, ErreurModele, type DependancesContent } from "@/lib/whatsapp/modeles";
import { variablesDuCorps } from "@/lib/whatsapp/modeles-commun";
import { lireExperience } from "./experience-commun";
import { CLES_MODELES_SUIVI, CORPS_MODELES_SUIVI, nomModeleSuivi, type CleModeleSuivi } from "./suivi-messages-commun";

export function definitionModeleSuivi(cle: CleModeleSuivi, tutoiement: boolean) {
  const m = CORPS_MODELES_SUIVI[cle];
  const corps = tutoiement ? m.tu : m.vous;
  return {
    nom: nomModeleSuivi(cle, tutoiement),
    langue: "fr",
    categorie: "utilitaire",
    corps,
    variables: variablesDuCorps(corps).map((n) => ({ nom: n, exemple: m.exemples[n] ?? "" })),
    entete: null,
    pied: null,
    boutons: [],
  };
}

export async function assurerModelesSuivi(
  supabase: SupabaseClient,
  entree: { gestionnaireId: string; channelAccountId: string; tutoiement: boolean },
  deps: DependancesContent = {}
): Promise<{ crees: number }> {
  const noms = CLES_MODELES_SUIVI.map((c) => nomModeleSuivi(c, entree.tutoiement));
  const { data } = await supabase
    .from("modeles_whatsapp")
    .select("nom")
    .eq("gestionnaire_id", entree.gestionnaireId)
    .eq("channel_account_id", entree.channelAccountId)
    .in("nom", noms);
  const existants = new Set(((data ?? []) as { nom: string }[]).map((m) => m.nom));
  let crees = 0;
  for (const cle of CLES_MODELES_SUIVI) {
    if (existants.has(nomModeleSuivi(cle, entree.tutoiement))) continue;
    try {
      await creerEtSoumettreModele(supabase, { gestionnaireId: entree.gestionnaireId, channelAccountId: entree.channelAccountId, definition: definitionModeleSuivi(cle, entree.tutoiement), origine: "depart" }, deps);
      crees++;
    } catch (erreur) {
      // Numéro déconnecté, nom déjà pris : on s'arrête, nouvel essai au
      // prochain passage.
      if (!(erreur instanceof ErreurModele)) console.error("[restaurant] Modèle de suivi non créé", { cle, erreur: (erreur as Error)?.name });
      break;
    }
  }
  return { crees };
}

// Tous les établissements qui prennent des commandes sur un numéro WhatsApp.
export async function assurerModelesSuiviTous(supabase: SupabaseClient, deps: DependancesContent = {}) {
  const { data } = await supabase
    .from("restaurant_etablissements")
    .select("gestionnaire_id, channel_account_id, experience")
    .eq("commandes_actives", true)
    .not("channel_account_id", "is", null)
    .limit(50);
  let crees = 0;
  const vus = new Set<string>();
  for (const e of (data ?? []) as { gestionnaire_id: string; channel_account_id: string; experience: unknown }[]) {
    const tutoiement = lireExperience(e.experience).ton !== "vouvoiement";
    const cle = `${e.channel_account_id}:${tutoiement}`;
    if (vus.has(cle)) continue;
    vus.add(cle);
    crees += (await assurerModelesSuivi(supabase, { gestionnaireId: e.gestionnaire_id, channelAccountId: e.channel_account_id, tutoiement }, deps)).crees;
  }
  return { crees };
}
