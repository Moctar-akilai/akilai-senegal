import type { SupabaseClient } from "@supabase/supabase-js";
import { estFuseau, LIBELLE_FUSEAU } from "@/lib/fuseau";
import { urlsAvatars } from "@/lib/comptes/avatars-stockage";

// Données communes aux deux pages de l'éditeur (nouvelle publication et
// publication existante) : comptes connectés et nom affiché dans l'aperçu.
// Jamais de jeton : seules les colonnes d'affichage sont lues.
export async function lireContexteEditeur(supabase: SupabaseClient, gestionnaireId: string) {
  const [{ data: comptes }, { data: profil }] = await Promise.all([
    supabase
      .from("channel_accounts")
      .select("id, canal, nom, type_compte, avatar_chemin")
      .eq("gestionnaire_id", gestionnaireId)
      .in("canal", ["facebook", "instagram", "tiktok", "linkedin", "youtube"])
      .eq("statut", "en_ligne"),
    supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle(),
  ]);
  const lignes = (comptes ?? []) as { id: string; canal: string; nom: string | null; type_compte: string | null; avatar_chemin: string | null }[];
  // Avatar stocké chez nous (URL signée 1 h), jamais l'URL du réseau.
  const avatars = await urlsAvatars(supabase, lignes.map((c) => c.avatar_chemin));
  return {
    comptes: lignes.map((c) => ({
      id: c.id,
      canal: c.canal,
      avatarUrl: c.avatar_chemin ? (avatars.get(c.avatar_chemin) ?? null) : null,
      // LinkedIn : page entreprise ou profil personnel.
      nom: `${c.nom ?? c.canal}${c.canal === "linkedin" && c.type_compte ? (c.type_compte === "page" ? " (page)" : " (profil)") : ""}`,
    })),
    nomEntreprise: (profil as { nom: string } | null)?.nom || "Votre entreprise",
  };
}

export function libelleFuseau(fuseau: string) {
  return estFuseau(fuseau) ? LIBELLE_FUSEAU[fuseau].split(" (")[0] : fuseau;
}
