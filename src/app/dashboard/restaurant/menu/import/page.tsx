import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import { lireParametresCredits, lireTarifs, tarifPour } from "@/lib/credits/credits";
import { ACTION_IMPORT_MENU } from "@/lib/restaurant/menu";
import { normaliserBrouillon } from "@/lib/restaurant/menu-commun";
import { chargerEtablissement } from "../../donnees";
import { ImportMenu, type ImportVue } from "./ImportMenu";

// Import rapide d'un menu depuis une photo ou un PDF : l'IA prépare un
// brouillon, relu et corrigé avant validation. Rien n'est ajouté au menu
// sans validation.
export default async function ImportMenuPage({ searchParams }: { searchParams: Promise<{ e?: string; id?: string }> }) {
  const { e, id } = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { courant } = await chargerEtablissement(supabase, user.id, e);
  const [tarifs, parametres, { data: ligne }] = await Promise.all([
    lireTarifs(supabase, ACTION_IMPORT_MENU),
    lireParametresCredits(supabase),
    id && /^[0-9a-f-]{36}$/.test(id)
      ? supabase.from("restaurant_imports").select("id, statut, brouillon, erreur, nb_pages, etablissement_id").eq("id", id).eq("gestionnaire_id", user.id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const l = ligne as { id: string; statut: ImportVue["statut"]; brouillon: unknown; erreur: string | null; nb_pages: number | null; etablissement_id: string } | null;
  const importVue: ImportVue | null = l && l.etablissement_id === courant.id ? { id: l.id, statut: l.statut, erreur: l.erreur, nbPages: l.nb_pages, brouillon: l.brouillon ? normaliserBrouillon(l.brouillon, courant.devise) : null } : null;

  return (
    <div className="mx-auto max-w-5xl">
      <EnTetePage
        titre="Importer un menu"
        description="Prenez en photo votre menu (ou importez-le en PDF). L'IA prépare un brouillon : vous vérifiez chaque plat et chaque prix avant de valider."
      />
      <ImportMenu etablissement={courant} importVue={importVue} creditsParPage={tarifPour(tarifs, null, "*")?.credits ?? 0} mode={parametres.mode} />
    </div>
  );
}
