import type { SupabaseClient } from "@supabase/supabase-js";
import { PROFIL_VIDE, type ProfilEntreprise } from "./profil-commun";

// ============================================================================
// Profil de l'entreprise (table profils_entreprise, migration 038) : lecture
// et écritures côté serveur (service_role), toujours pour le compte de la
// session.
// ============================================================================

export type LigneProfilEntreprise = ProfilEntreprise & {
  questionnaire_rempli_le: string | null;
  questionnaire_passe_le: string | null;
  demarrage_masque_le: string | null;
  nom_entreprise?: string | null;
  demarrage_termine_vu_le: string | null;
};

const COLONNES =
  "secteur_code, secteur_libelle, taille, site_web, objectifs, langues, langue_autre, pays, questionnaire_rempli_le, questionnaire_passe_le, demarrage_masque_le, demarrage_termine_vu_le, nom_entreprise";

export async function lireProfilEntreprise(supabase: SupabaseClient, gestionnaireId: string): Promise<LigneProfilEntreprise | null> {
  const { data } = await supabase.from("profils_entreprise").select(COLONNES).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return (data as LigneProfilEntreprise | null) ?? null;
}

export function profilOuVide(ligne: LigneProfilEntreprise | null): ProfilEntreprise {
  if (!ligne) return PROFIL_VIDE;
  const { secteur_code, secteur_libelle, taille, site_web, objectifs, langues, langue_autre, pays } = ligne;
  return { secteur_code, secteur_libelle, taille, site_web, objectifs: objectifs ?? [], langues: langues ?? [], langue_autre, pays: pays ?? null };
}

// Le questionnaire d'accueil s'affiche une seule fois, à un compte client :
// jamais aux comptes admin ni aux comptes d'examen (parcours, ou lignes déjà
// marquées par la migration 038 pour meta-review et linkedin-review).
export async function questionnaireAAfficher(
  supabase: SupabaseClient,
  compte: { id: string; parcoursExamen: string | null }
): Promise<boolean> {
  if (compte.parcoursExamen) return false;
  const [{ data: profil }, ligne] = await Promise.all([
    supabase.from("profils").select("est_admin, compte_test").eq("id", compte.id).maybeSingle(),
    lireProfilEntreprise(supabase, compte.id),
  ]);
  if (profil?.est_admin || profil?.compte_test) return false;
  return !ligne?.questionnaire_rempli_le && !ligne?.questionnaire_passe_le;
}

// Écriture (insertion ou mise à jour de la ligne du compte).
export async function ecrireProfilEntreprise(supabase: SupabaseClient, gestionnaireId: string, valeurs: Record<string, unknown>) {
  const { error } = await supabase
    .from("profils_entreprise")
    .upsert({ gestionnaire_id: gestionnaireId, ...valeurs, updated_at: new Date().toISOString() }, { onConflict: "gestionnaire_id" });
  return error;
}
