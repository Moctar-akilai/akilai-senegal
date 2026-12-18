import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Envois faits à l'avance (YouTube avec publishAt, vidéo LinkedIn) à abandonner
// quand la publication est annulée, modifiée (retour en brouillon) ou que sa
// date change : les envois sont oubliés et seront refaits. Une vidéo YouTube
// dont l'envoi est terminé n'arrive jamais ici : la publication est alors
// verrouillée (publications.ts, verrou-youtube.ts), AkilAI n'ayant pas
// l'autorisation de supprimer une vidéo YouTube. Une session d'envoi YouTube
// inachevée ne crée aucune vidéo : l'oublier suffit.
// ============================================================================

export async function abandonnerEnvoisAnticipes(supabase: SupabaseClient, gestionnaireId: string, versionIds: string[]) {
  if (versionIds.length === 0) return;
  await supabase.from("envois_media").delete().eq("gestionnaire_id", gestionnaireId).in("version_id", versionIds);
}
