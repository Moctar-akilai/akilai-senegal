import { ChevronLeft } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, EnTetePage } from "@/components/ui";
import { chargerBoutique } from "../../donnees";
import { ImportCatalogue } from "./ImportCatalogue";

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  const user = await getGestionnaireActuel();
  const { boutiques, courante } = await chargerBoutique(createServiceClient(), user.id, e);
  return (
    <div key={courante.id} className="mx-auto max-w-4xl">
      <BoutonLien href={`/dashboard/commerce/catalogue?e=${courante.id}`} variante="discret" taille="petit" className="mb-4" icone={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}>
        Catalogue
      </BoutonLien>
      <EnTetePage titre="Importer un catalogue" description={`Fichier Excel (.xlsx) ou CSV${boutiques.length > 1 ? `, pour ${courante.nom}` : ""}. Rien n'est enregistré avant votre validation.`} />
      <ImportCatalogue boutiqueId={courante.id} devise={courante.devise} />
    </div>
  );
}
