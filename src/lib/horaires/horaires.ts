import type { SupabaseClient } from "@supabase/supabase-js";
import { lireHoraires, type Fermeture, type Horaires } from "./horaires-commun";

// Lecture côté serveur des horaires et des fermetures à venir d'un compte.
export async function lireHorairesEntreprise(
  supabase: SupabaseClient,
  gestionnaireId: string,
  depuis: string = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
): Promise<{ horaires: Horaires | null; fermetures: Fermeture[] }> {
  const [{ data: ligne, error }, { data: fermetures, error: erreurFermetures }] = await Promise.all([
    supabase
      .from("horaires_entreprise")
      .select("actif, plages, mode_hors_horaires, message_hors_horaires")
      .eq("gestionnaire_id", gestionnaireId)
      .maybeSingle(),
    supabase
      .from("fermetures_entreprise")
      .select("id, type, date_debut, date_fin, motif")
      .eq("gestionnaire_id", gestionnaireId)
      .gte("date_fin", depuis)
      .order("date_debut", { ascending: true })
      .limit(100),
  ]);
  if (error) console.error("[horaires] Horaires illisibles : l'assistant répond sans contrôle horaire", { code: error.code });
  if (erreurFermetures) console.error("[horaires] Fermetures illisibles", { code: erreurFermetures.code });
  return {
    horaires: error ? null : lireHoraires(ligne as Record<string, unknown> | null),
    fermetures: (fermetures as Fermeture[] | null) ?? [],
  };
}
