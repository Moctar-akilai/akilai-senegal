import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { lireHorairesEntreprise } from "@/lib/horaires/horaires";
import { resumeHoraires } from "@/lib/horaires/horaires-commun";
import { chargerEtablissement } from "../donnees";
import { ReglagesRestaurant } from "./ReglagesRestaurant";

// Restaurant → Réglages : établissements (adresse, devise) et horaires de
// commande par service.
export default async function ReglagesRestaurantPage() {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { etablissements } = await chargerEtablissement(supabase, user.id, undefined);
  const [adresses, { horaires }] = await Promise.all([lireAdresses(supabase, user.id), lireHorairesEntreprise(supabase, user.id)]);
  return (
    <div className="mx-auto max-w-5xl">
      <EnTetePage titre="Réglages du restaurant" description="Vos établissements, leur devise et les heures auxquelles l'assistant prendra les commandes." />
      <ReglagesRestaurant
        etablissements={etablissements}
        adresses={adresses.map((a) => ({ id: a.id, nom: a.nom, adresse: a.adresse }))}
        horairesOuverture={horaires?.actif ? resumeHoraires(horaires) : null}
      />
    </div>
  );
}
