import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { estGoogleCalendarConnecte } from "@/lib/integrations/statut";
import { estCodeMetier, metiersOuverts } from "@/lib/metiers/metiers";
import { BoutonLien, EnTetePage, PageVide } from "@/components/ui";
import { NouvelAssistantMetier } from "./NouvelAssistantMetier";

// Création d'un assistant dans un métier ouvert sur le compte (migration
// 069 : métier principal = secteur, ou métier ajouté par AkilAI) ; le
// métier est ensuite verrouillé pour cet assistant.
export default async function NouvelAssistantPage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const [{ count }, { data: parametres }, { data: profil }, agenda] = await Promise.all([
    supabase.from("automatisations").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id),
    supabase.from("parametres_compte").select("limite_assistants, modules_actifs").eq("gestionnaire_id", user.id).maybeSingle(),
    supabase.from("profils_entreprise").select("secteur_code, langues, metiers_supplementaires").eq("gestionnaire_id", user.id).maybeSingle(),
    estGoogleCalendarConnecte(supabase, user.id),
  ]);
  const limite = parametres?.limite_assistants ?? 1;

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/dashboard/assistants" className="text-sm text-texte-secondaire hover:text-encre">
        ← Assistants
      </Link>
      <div className="mt-3">
        <EnTetePage
          titre="Nouvel assistant"
          description="Selon le métier choisi, les consignes, les questions fréquentes et les sujets à transférer sont préparés pour vous. Relisez-les, complétez les passages entre crochets, puis enregistrez."
        />
      </div>
      {(count ?? 0) >= limite ? (
        <PageVide
          titre="Limite d'assistants atteinte"
          aide="Contactez le support pour en débloquer davantage, ou appliquez un modèle de métier à un assistant existant."
          action={<BoutonLien href="/dashboard/assistants">Voir mes assistants</BoutonLien>}
        />
      ) : (
        <NouvelAssistantMetier
          ouverts={metiersOuverts(profil?.secteur_code, profil?.metiers_supplementaires)}
          secteurChoisi={estCodeMetier(profil?.secteur_code)}
          modules={(parametres?.modules_actifs as string[] | null) ?? []}
          langues={(profil?.langues as string[] | null) ?? []}
          agendaConnecte={agenda}
        />
      )}
    </div>
  );
}
