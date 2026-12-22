import type { SupabaseClient } from "@supabase/supabase-js";
import type { Periodes } from "@/lib/statistiques/statistiques-commun";
import { calculerStatistiquesRestaurant, COLONNES_STAT, type LigneStat, type StatistiquesRestaurant } from "./statistiques-restaurant";

// Statistiques du module Restaurant (R1-c) : commandes de la période et de la
// période précédente, filtrées par compte (gestionnaire_id de la session).
export async function lireStatistiquesRestaurant(
  supabase: SupabaseClient,
  gestionnaireId: string,
  periodes: Pick<Periodes, "courante" | "precedente">,
  fuseau: string,
  etablissementId?: string
): Promise<{ actuelles: StatistiquesRestaurant; precedentes: StatistiquesRestaurant }> {
  let q = supabase
    .from("restaurant_commandes")
    .select(COLONNES_STAT)
    .eq("gestionnaire_id", gestionnaireId)
    .gte("created_at", periodes.precedente.debut.toISOString())
    .lt("created_at", periodes.courante.fin.toISOString())
    .order("created_at", { ascending: true })
    .limit(10_000);
  if (etablissementId) q = q.eq("etablissement_id", etablissementId);
  const { data, error } = await q;
  if (error) console.error("[statistiques] Commandes du restaurant illisibles", { code: error.code });
  const lignes = ((data ?? []) as Record<string, unknown>[]).map((l) => ({ ...(l as unknown as LigneStat), total: Number(l.total) }));
  return {
    actuelles: calculerStatistiquesRestaurant(lignes, periodes.courante.debut, periodes.courante.fin, fuseau),
    precedentes: calculerStatistiquesRestaurant(lignes, periodes.precedente.debut, periodes.precedente.fin, fuseau),
  };
}
