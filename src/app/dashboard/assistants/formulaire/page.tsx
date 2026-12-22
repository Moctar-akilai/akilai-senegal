import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import { lireFormulaireDemande } from "@/lib/demandes/demandes";
import { formulaireDepuisMetier } from "@/lib/demandes/demandes-commun";
import { lireTarifs, tarifPour } from "@/lib/credits/credits";
import { ConstructeurFormulaire } from "./ConstructeurFormulaire";

// Assistant IA → Formulaire de demande : champs que l'assistant recueille
// avant d'enregistrer une demande (écran Demandes).
export default async function FormulairePage() {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const [formulaire, { data: profil }, { data: assistants }, tarifs] = await Promise.all([
    lireFormulaireDemande(supabase, user.id),
    supabase.from("profils_entreprise").select("secteur_code").eq("gestionnaire_id", user.id).maybeSingle(),
    supabase.from("automatisations").select("nom, outil_demandes_actif").eq("gestionnaire_id", user.id),
    lireTarifs(supabase, "ia_description_photo"),
  ]);
  const metier = (profil?.secteur_code as string | null) ?? null;
  return (
    <div className="mx-auto max-w-3xl">
      <EnTetePage
        titre="Formulaire de demande"
        description="Les informations que l'assistant recueille au fil de la conversation (sans questionnaire robotique). Il récapitule, demande confirmation, puis enregistre la demande dans l'écran Demandes et prévient votre équipe."
      />
      <ConstructeurFormulaire
        initial={formulaire ?? formulaireDepuisMetier(metier)}
        existe={!!formulaire}
        metier={metier}
        assistantsActifs={((assistants ?? []) as { nom: string; outil_demandes_actif: boolean }[]).filter((a) => a.outil_demandes_actif).map((a) => a.nom)}
        tarifPhoto={Number(tarifPour(tarifs, null, "*")?.credits ?? 0)}
      />
    </div>
  );
}
