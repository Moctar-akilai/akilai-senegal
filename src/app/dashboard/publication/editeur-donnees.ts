import type { SupabaseClient } from "@supabase/supabase-js";
import { estFuseau, LIBELLE_FUSEAU } from "@/lib/fuseau";

// Données communes aux deux pages de l'éditeur (nouvelle publication et
// publication existante) : comptes connectés et nom affiché dans l'aperçu.
// Jamais de jeton : seules les colonnes d'affichage sont lues.
export async function lireContexteEditeur(supabase: SupabaseClient, gestionnaireId: string) {
  const [{ data: comptes }, { data: profil }] = await Promise.all([
    supabase
      .from("channel_accounts")
      .select("id, canal, nom")
      .eq("gestionnaire_id", gestionnaireId)
      .in("canal", ["facebook", "instagram", "tiktok", "linkedin", "youtube"])
      .eq("statut", "en_ligne"),
    supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle(),
  ]);
  return {
    comptes: ((comptes ?? []) as { id: string; canal: string; nom: string | null }[]).map((c) => ({ id: c.id, canal: c.canal, nom: c.nom ?? c.canal })),
    nomEntreprise: (profil as { nom: string } | null)?.nom || "Votre entreprise",
  };
}

export function libelleFuseau(fuseau: string) {
  return estFuseau(fuseau) ? LIBELLE_FUSEAU[fuseau].split(" (")[0] : fuseau;
}
