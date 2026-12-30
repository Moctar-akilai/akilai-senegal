import type { SupabaseClient } from "@supabase/supabase-js";
import type { Periodes } from "@/lib/statistiques/statistiques-commun";
import { calculerFidelisation, type AvisStat, type LigneFidelite, type StatistiquesFidelisation } from "./fidelisation-commun";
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
    .select(`${COLONNES_STAT}, demonstration`)
    .eq("metier", "restaurant")
    .eq("gestionnaire_id", gestionnaireId)
    .gte("created_at", periodes.precedente.debut.toISOString())
    .lt("created_at", periodes.courante.fin.toISOString())
    .order("created_at", { ascending: true })
    .limit(10_000);
  if (etablissementId) q = q.eq("etablissement_id", etablissementId);
  const { data, error } = await q;
  if (error) console.error("[statistiques] Commandes du restaurant illisibles", { code: error.code });
  // Commandes du restaurant de démonstration (migration 081) : hors statistiques.
  const lignes = ((data ?? []) as Record<string, unknown>[]).filter((l) => l.demonstration !== true).map((l) => ({ ...(l as unknown as LigneStat), total: Number(l.total) }));
  return {
    actuelles: calculerStatistiquesRestaurant(lignes, periodes.courante.debut, periodes.courante.fin, fuseau),
    precedentes: calculerStatistiquesRestaurant(lignes, periodes.precedente.debut, periodes.precedente.fin, fuseau),
  };
}

// R4 : statistiques de fidélisation de la période (clients qui reviennent,
// commandes issues d'une relance, codes utilisés, avis demandés et clics).
// L'historique antérieur des clients sert à savoir s'ils reviennent.
export async function lireStatistiquesFidelisation(
  supabase: SupabaseClient,
  gestionnaireId: string,
  periode: { debut: Date; fin: Date },
  etablissementId?: string
): Promise<StatistiquesFidelisation> {
  let q = supabase
    .from("restaurant_commandes")
    .select("contact_id, etablissement_id, statut, total, created_at, campagne_id, remises, demonstration")
    .eq("metier", "restaurant")
    .eq("gestionnaire_id", gestionnaireId)
    .lt("created_at", periode.fin.toISOString())
    .order("created_at", { ascending: false })
    .limit(20_000);
  let a = supabase
    .from("restaurant_avis")
    .select("statut, envoye_le, clic_le, created_at")
    .eq("gestionnaire_id", gestionnaireId)
    .gte("created_at", periode.debut.toISOString())
    .lt("created_at", periode.fin.toISOString())
    .limit(10_000);
  if (etablissementId) {
    q = q.eq("etablissement_id", etablissementId);
    a = a.eq("etablissement_id", etablissementId);
  }
  const [{ data: commandes, error }, { data: avis }] = await Promise.all([q, a]);
  if (error) console.error("[statistiques] Fidélisation illisible", { code: error.code });
  const lignes = ((commandes ?? []) as (LigneFidelite & { demonstration?: boolean })[]).filter((l) => l.demonstration !== true).map((l) => ({ ...l, total: Number(l.total) }));
  return calculerFidelisation(lignes, (avis ?? []) as AvisStat[], periode.debut, periode.fin);
}
