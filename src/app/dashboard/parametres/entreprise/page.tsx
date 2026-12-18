import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireProfilEntreprise, profilOuVide } from "@/lib/entreprise/profil";
import { Carte, EnTetePage } from "@/components/ui";
import { FormulaireProfil } from "./FormulaireProfil";

// Paramètres → Profil de l'entreprise : réponses du questionnaire d'accueil,
// modifiables à tout moment. Absent des parcours d'examen.
export default async function ProfilEntreprisePage() {
  const user = await getGestionnaireActuel();
  if (user.parcoursExamen) redirect("/dashboard/parametres");
  const ligne = await lireProfilEntreprise(createServiceClient(), user.id);
  return (
    <div className="mx-auto max-w-3xl">
      <EnTetePage
        titre="Profil de l'entreprise"
        description="Ces informations permettront de préparer votre assistant selon votre activité. Vous pouvez les modifier à tout moment."
      />
      <Carte>
        <FormulaireProfil profil={profilOuVide(ligne)} mode="parametres" />
      </Carte>
    </div>
  );
}
