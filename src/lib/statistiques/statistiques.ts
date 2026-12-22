import type { SupabaseClient } from "@supabase/supabase-js";
import { calculerPeriodes, normaliser, type Periode, type Periodes, type StatistiquesBrutes } from "./statistiques-commun";

// ============================================================================
// Statistiques (refonte, étape 7) : appelle statistiques_tableau (migration
// 042, security definer réservée à service_role) pour la période choisie et
// la période précédente. Le gestionnaire vient toujours de la session
// (getGestionnaireActuel) : jamais d'une valeur envoyée par le navigateur.
// ============================================================================

export type ResultatStatistiques = { periodes: Periodes; actuelles: StatistiquesBrutes; precedentes: StatistiquesBrutes | null };

async function appeler(supabase: SupabaseClient, gestionnaireId: string, debut: Date, fin: Date, fuseau: string) {
  const { data, error } = await supabase.rpc("statistiques_tableau", {
    p_gestionnaire: gestionnaireId,
    p_debut: debut.toISOString(),
    p_fin: fin.toISOString(),
    p_fuseau: fuseau,
  });
  if (error) throw error;
  return normaliser(data);
}

export async function lireStatistiques(
  supabase: SupabaseClient,
  gestionnaireId: string,
  periode: Periode,
  fuseau: string,
  maintenant: Date = new Date()
): Promise<ResultatStatistiques> {
  const periodes = calculerPeriodes(periode, maintenant, fuseau);
  const [actuelles, precedentes] = await Promise.all([
    appeler(supabase, gestionnaireId, periodes.courante.debut, periodes.courante.fin, fuseau),
    // La comparaison est facultative : son échec ne bloque pas la page.
    appeler(supabase, gestionnaireId, periodes.precedente.debut, periodes.precedente.fin, fuseau).catch((erreur) => {
      console.error("[statistiques] Période précédente illisible", erreur);
      return null;
    }),
  ]);
  return { periodes, actuelles, precedentes };
}

// Crédits consommés par type sur les 30 derniers jours (page Crédits et
// facturation) : même calcul que la page Statistiques.
export async function lireConsommationCredits30Jours(supabase: SupabaseClient, gestionnaireId: string, fuseau: string): Promise<Record<string, number>> {
  const fin = new Date();
  const debut = new Date(fin.getTime() - 30 * 24 * 3600 * 1000);
  try {
    return (await appeler(supabase, gestionnaireId, debut, fin, fuseau)).credits;
  } catch (erreur) {
    console.error("[credits] Consommation illisible", erreur);
    return {};
  }
}
