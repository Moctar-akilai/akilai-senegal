import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireProfilEntreprise, profilOuVide, questionnaireAAfficher } from "@/lib/entreprise/profil";
import { Carte } from "@/components/ui";
import { FormulaireProfil } from "../parametres/entreprise/FormulaireProfil";

// Questionnaire d'accueil (première connexion d'un compte client). Jamais
// proposé aux comptes admin, de test ou d'examen, ni une seconde fois.
export default async function BienvenuePage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  if (!(await questionnaireAAfficher(supabase, user))) redirect("/dashboard");
  const [ligne, { data: profil }] = await Promise.all([lireProfilEntreprise(supabase, user.id), supabase.from("profils").select("telephone").eq("id", user.id).maybeSingle()]);
  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6">
        <h1 className="font-display text-2xl font-semibold text-encre">Bienvenue sur Akilai</h1>
        <p className="mt-1 text-sm text-texte-secondaire">Deux écrans rapides (votre pays et votre fuseau horaire compris), puis vous découvrez votre espace. Tout reste modifiable dans Paramètres.</p>
      </div>
      <Carte>
        <FormulaireProfil profil={profilOuVide(ligne)} mode="accueil" telephone={(profil as { telephone?: string | null } | null)?.telephone ?? null} />
      </Carte>
    </div>
  );
}
