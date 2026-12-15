import type { SupabaseClient } from "@supabase/supabase-js";
import { supprimerVideoYoutube } from "./youtube";

// ============================================================================
// Envois faits à l'avance (YouTube avec publishAt, vidéo LinkedIn) à abandonner
// quand la publication est annulée, modifiée (retour en brouillon) ou que sa
// date change : la vidéo YouTube programmée est supprimée (sinon YouTube la
// publierait quand même), les envois sont oubliés et seront refaits.
// ============================================================================

export async function abandonnerEnvoisAnticipes(supabase: SupabaseClient, gestionnaireId: string, versionIds: string[]) {
  if (versionIds.length === 0) return;
  const { data } = await supabase
    .from("envois_media")
    .select("id, version_id, reseau, statut, identifiant_externe")
    .eq("gestionnaire_id", gestionnaireId)
    .in("version_id", versionIds);
  const envois = (data ?? []) as { id: string; version_id: string; reseau: string; statut: string; identifiant_externe: string | null }[];
  if (envois.length === 0) return;
  const youtube = envois.filter((e) => e.reseau === "youtube" && e.identifiant_externe && e.statut !== "en_cours");
  if (youtube.length > 0) {
    const { data: versions } = await supabase
      .from("publication_versions")
      .select("id, channel_account_id")
      .eq("gestionnaire_id", gestionnaireId)
      .in("id", youtube.map((e) => e.version_id));
    const comptes = new Map(((versions ?? []) as { id: string; channel_account_id: string | null }[]).map((v) => [v.id, v.channel_account_id]));
    const ctx = { supabase, prevueLe: null, finPassage: Date.now() + 20_000, maintenant: () => Date.now() };
    for (const e of youtube) {
      const compte = comptes.get(e.version_id);
      if (!compte) continue;
      try {
        const ok = await supprimerVideoYoutube(ctx, gestionnaireId, compte, e.identifiant_externe!);
        if (!ok) console.warn("[publication] YouTube : suppression de la vidéo anticipée impossible", { version: e.version_id });
      } catch {
        console.warn("[publication] YouTube : suppression de la vidéo anticipée impossible", { version: e.version_id });
      }
    }
  }
  await supabase.from("envois_media").delete().eq("gestionnaire_id", gestionnaireId).in("version_id", versionIds);
}
