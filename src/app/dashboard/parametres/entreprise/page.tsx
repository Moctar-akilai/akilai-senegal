import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireProfilEntreprise, profilOuVide } from "@/lib/entreprise/profil";
import { Carte, EnTetePage } from "@/components/ui";
import { FormulaireProfil } from "./FormulaireProfil";
import { Adresses } from "./Adresses";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { lireIdentite } from "@/lib/entreprise/identite";
import { IdentiteEntreprise } from "./IdentiteEntreprise";

// Paramètres → Profil de l'entreprise : réponses du questionnaire d'accueil,
// modifiables à tout moment. Absent des parcours d'examen.
export default async function ProfilEntreprisePage() {
  const user = await getGestionnaireActuel();
  if (user.parcoursExamen) redirect("/dashboard/parametres");
  const supabase = createServiceClient();
  const [ligne, adresses, identite, { data: profil }] = await Promise.all([
    lireProfilEntreprise(supabase, user.id),
    lireAdresses(supabase, user.id),
    lireIdentite(supabase, user.id),
    supabase.from("profils").select("nom").eq("id", user.id).maybeSingle(),
  ]);
  const nomEntreprise = ligne?.nom_entreprise ?? "";
  return (
    <div className="mx-auto max-w-3xl">
      <EnTetePage
        titre="Profil de l'entreprise"
        description="Ces informations permettront de préparer votre assistant selon votre activité. Vous pouvez les modifier à tout moment."
      />
      <Carte className="mb-5">
        <IdentiteEntreprise nomInitial={nomEntreprise} nomParDefaut={profil?.nom?.trim() || "Mon entreprise"} logoUrl={identite.logoUrl} />
      </Carte>
      <Carte>
        <FormulaireProfil profil={profilOuVide(ligne)} mode="parametres" />
      </Carte>
      <Carte className="mt-5">
        <Adresses adresses={adresses} />
      </Carte>
    </div>
  );
}
