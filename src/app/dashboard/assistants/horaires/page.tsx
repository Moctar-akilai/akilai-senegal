import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { LIBELLE_FUSEAU, estFuseau } from "@/lib/fuseau";
import { lireHorairesEntreprise } from "@/lib/horaires/horaires";
import { HORAIRES_PAR_DEFAUT } from "@/lib/horaires/horaires-commun";
import { FormulaireHoraires } from "./FormulaireHoraires";

// Assistant IA → Horaires : horaires d'ouverture de l'entreprise, jours
// fériés et fermetures, message hors horaires (tous les assistants).
export default async function HorairesPage() {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const [fuseau, { horaires, fermetures }] = await Promise.all([lireFuseau(supabase, user.id), lireHorairesEntreprise(supabase, user.id, "2000-01-01")]);
  return (
    <div className="mx-auto max-w-3xl">
      <EnTetePage
        titre="Horaires d'ouverture"
        description="Les horaires de votre entreprise, pour tous vos assistants et tous vos canaux. En dehors, l'assistant envoie votre message automatique ou continue de répondre, selon votre choix."
      />
      <FormulaireHoraires
        initial={horaires ?? HORAIRES_PAR_DEFAUT}
        fermetures={fermetures}
        fuseau={estFuseau(fuseau) ? LIBELLE_FUSEAU[fuseau] : fuseau}
      />
    </div>
  );
}
