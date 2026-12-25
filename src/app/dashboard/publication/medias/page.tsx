import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, EnTetePage } from "@/components/ui";
import { CalendarDays } from "lucide-react";
import { exigerModulePage, lireMediatheque, lireUtilisationsMedias } from "../donnees";
import { Mediatheque } from "./Mediatheque";
import { lireDossiers } from "@/lib/publication/dossiers";

// Médiathèque du module de publication.
export default async function MediathequePage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  await exigerModulePage(supabase, user.id);
  // Dossiers (migration 070) : pas pour les comptes d'examen (mêmes écrans).
  const avecDossiers = !user.compteExamen;
  const [medias, utilisations, dossiers] = await Promise.all([
    lireMediatheque(supabase, user.id),
    lireUtilisationsMedias(supabase, user.id),
    avecDossiers ? lireDossiers(supabase, user.id) : Promise.resolve([]),
  ]);

  return (
    <div>
      <EnTetePage
        titre="Médiathèque"
        description="Les vraies photos et vidéos de votre entreprise, rangées par étiquettes pour les retrouver vite dans vos publications."
        actions={
          <BoutonLien href="/dashboard/publication" variante="secondaire" icone={<CalendarDays className="h-4 w-4" aria-hidden="true" />}>
            Calendrier
          </BoutonLien>
        }
      />
      <Mediatheque medias={medias} utilisations={utilisations} dossiers={dossiers} avecDossiers={avecDossiers} />
    </div>
  );
}
