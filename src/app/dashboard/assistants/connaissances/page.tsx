import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import { lireParametresCredits, lireTarifs, tarifPour } from "@/lib/credits/credits";
import { BUCKET_CONNAISSANCES } from "@/lib/connaissances/connaissances";
import { BaseConnaissances, type SourceVue } from "./BaseConnaissances";

// Assistant IA → Base de connaissances : documents, sites web et photos que
// l'assistant consulte (et envoie) pendant les conversations.
export default async function ConnaissancesPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const { vue } = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const [{ data: sources }, { data: assistants }, tIndexation, tRecherche, parametres] = await Promise.all([
    supabase
      .from("connaissances_sources")
      .select("id, type, titre, description, etiquettes, chemin, nom_fichier, type_mime, taille_octets, url_source, pages, statut, erreur, nb_caracteres, nb_morceaux, credits, created_at")
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("automatisations").select("id, nom, outil_connaissances_actif, outil_photos_actif").eq("gestionnaire_id", user.id),
    lireTarifs(supabase, "ia_indexation"),
    lireTarifs(supabase, "ia_recherche"),
    lireParametresCredits(supabase),
  ]);
  const lignes = (sources ?? []) as (SourceVue & { chemin: string | null })[];
  const photos = lignes.filter((s) => s.type === "photo" && s.statut === "pret" && s.chemin);
  const signees = photos.length
    ? (await supabase.storage.from(BUCKET_CONNAISSANCES).createSignedUrls(photos.map((p) => p.chemin as string), 3600)).data ?? []
    : [];
  const vignettes = Object.fromEntries(photos.map((p, i) => [p.id, signees[i]?.signedUrl ?? null]));
  const liste = (assistants ?? []) as { id: string; nom: string; outil_connaissances_actif: boolean; outil_photos_actif: boolean }[];

  return (
    <div className="mx-auto max-w-5xl">
      <EnTetePage
        titre="Base de connaissances"
        description="Vos documents, votre site et vos photos. L'assistant y cherche les passages utiles avant de répondre, et ne va jamais au-delà de ce qu'il y trouve."
      />
      <BaseConnaissances
        vue={vue === "photos" ? "photos" : "documents"}
        sources={lignes.map((s) => ({ ...s, chemin: undefined, vignette: vignettes[s.id] ?? null }))}
        assistantsConnaissances={liste.filter((a) => a.outil_connaissances_actif).map((a) => a.nom)}
        assistantsPhotos={liste.filter((a) => a.outil_photos_actif).map((a) => a.nom)}
        nbAssistants={liste.length}
        tarifs={{
          indexation: Number(tarifPour(tIndexation, null, "*")?.credits ?? 0),
          recherche: Number(tarifPour(tRecherche, null, "*")?.credits ?? 0),
        }}
        modeCredits={parametres.mode}
      />
    </div>
  );
}
