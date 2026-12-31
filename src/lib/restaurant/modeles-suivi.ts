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
import { MODELES_BOUTIQUE, MODELES_COMMUNS_BOUTIQUE, nomModeleBoutique, type CleModeleBoutique } from "@/lib/commerce/commande-commun";
import { lireFidelisation, modeleAvis, type DefinitionFidelisation } from "./fidelisation-commun";

type DefinitionCree = ReturnType<typeof definitionModeleSuivi>;

// Définition d'un modèle de fidélisation (avis Google, relance) pour l'API.
export function definitionFidelisation(d: DefinitionFidelisation) {
  return {
    nom: d.nom,
    langue: "fr",
    categorie: d.categorie,
    corps: d.corps,
    variables: variablesDuCorps(d.corps).map((n) => ({ nom: n, exemple: d.exemples[n] ?? "" })),
    entete: null,
    pied: null,
    boutons: d.boutons,
  };
}

// Crée et soumet les modèles absents de ce numéro (jamais deux fois : un
// modèle refusé ou en erreur reste tel quel). S'arrête à la première erreur.
export async function assurerModeles(
  supabase: SupabaseClient,
  entree: { gestionnaireId: string; channelAccountId: string },
  definitions: (DefinitionCree | ReturnType<typeof definitionFidelisation>)[],
  deps: DependancesContent = {}
): Promise<{ crees: number }> {
  if (!definitions.length) return { crees: 0 };
  const { data } = await supabase
    .from("modeles_whatsapp")
    .select("nom")
    .eq("gestionnaire_id", entree.gestionnaireId)
    .eq("channel_account_id", entree.channelAccountId)
    .in("nom", definitions.map((d) => d.nom));
  const existants = new Set(((data ?? []) as { nom: string }[]).map((m) => m.nom));
  let crees = 0;
  for (const definition of definitions) {
    if (existants.has(definition.nom)) continue;
    try {
      await creerEtSoumettreModele(supabase, { gestionnaireId: entree.gestionnaireId, channelAccountId: entree.channelAccountId, definition, origine: "depart" }, deps);
      crees++;
    } catch (erreur) {
      if (!(erreur instanceof ErreurModele)) console.error("[restaurant] Modèle non créé", { modele: definition.nom, erreur: (erreur as Error)?.name });
      break;
    }
  }
  return { crees };
}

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
  entree: { gestionnaireId: string; channelAccountId: string; tutoiement: boolean; avis?: boolean },
  deps: DependancesContent = {}
): Promise<{ crees: number }> {
  const definitions = [
    ...CLES_MODELES_SUIVI.map((c) => definitionModeleSuivi(c, entree.tutoiement)),
    // R4 : demande d'avis Google, si elle est activée.
    ...(entree.avis ? [definitionFidelisation(modeleAvis(entree.tutoiement))] : []),
  ];
  return assurerModeles(supabase, entree, definitions, deps);
}

// Tous les établissements qui prennent des commandes sur un numéro WhatsApp.
export async function assurerModelesSuiviTous(supabase: SupabaseClient, deps: DependancesContent = {}) {
  const { data } = await supabase
    .from("restaurant_etablissements")
    .select("gestionnaire_id, channel_account_id, experience, fidelisation")
    .eq("metier", "restaurant")
    .eq("commandes_actives", true)
    .not("channel_account_id", "is", null)
    .limit(50);
  let crees = 0;
  const vus = new Set<string>();
  for (const e of (data ?? []) as { gestionnaire_id: string; channel_account_id: string; experience: unknown; fidelisation?: unknown }[]) {
    const tutoiement = lireExperience(e.experience).ton !== "vouvoiement";
    const cle = `${e.channel_account_id}:${tutoiement}:${lireFidelisation(e.fidelisation).avis.actif}`;
    if (vus.has(cle)) continue;
    vus.add(cle);
    crees += (await assurerModelesSuivi(supabase, { gestionnaireId: e.gestionnaire_id, channelAccountId: e.channel_account_id, tutoiement, avis: lireFidelisation(e.fidelisation).avis.actif }, deps)).crees;
  }
  return { crees };
}

// Boutiques (module Commerce) : modèles de suivi communs, et
// « boutique_commande_* » où le contenu diffère, pour les messages envoyés plus de 24 h après le dernier message du client.
export async function assurerModelesBoutique(supabase: SupabaseClient, entree: { gestionnaireId: string; channelAccountId: string }, deps: DependancesContent = {}) {
  const definitions = (Object.keys(MODELES_BOUTIQUE) as CleModeleBoutique[]).map((cle) => {
    const { corps, exemples } = MODELES_BOUTIQUE[cle];
    return { nom: nomModeleBoutique(cle), langue: "fr", categorie: "utilitaire", corps, variables: variablesDuCorps(corps).map((n) => ({ nom: n, exemple: exemples[n] ?? "" })), entete: null, pied: null, boutons: [] };
  });
  return assurerModeles(supabase, entree, [...MODELES_COMMUNS_BOUTIQUE.map((c) => definitionModeleSuivi(c, true)), ...definitions], deps);
}

export async function assurerModelesBoutiqueTous(supabase: SupabaseClient, deps: DependancesContent = {}) {
  const { data } = await supabase.from("restaurant_etablissements").select("gestionnaire_id, channel_account_id").eq("metier", "commerce").eq("commandes_actives", true).not("channel_account_id", "is", null).limit(50);
  let crees = 0;
  for (const [numero, g] of new Map(((data ?? []) as { gestionnaire_id: string; channel_account_id: string }[]).map((e) => [e.channel_account_id, e.gestionnaire_id]))) crees += (await assurerModelesBoutique(supabase, { gestionnaireId: g, channelAccountId: numero }, deps)).crees;
  return { crees };
}
