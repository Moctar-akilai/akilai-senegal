import { ChartColumn } from "lucide-react";
import { BoutonLien, EnTetePage, PageVide } from "@/components/ui";

// Rubrique Statistiques : emplacement de la future page d'analyse. En
// attendant, l'aperçu chiffré reste sur l'Accueil.
export default function StatistiquesPage() {
  return (
    <div>
      <EnTetePage titre="Statistiques" description="Messages, conversations, campagnes et publications de votre entreprise, période par période." />
      <PageVide
        icone={<ChartColumn className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />}
        titre="Les statistiques détaillées arrivent bientôt"
        aide="En attendant, l'Accueil montre l'activité de vos assistants et de vos conversations. Chaque campagne a aussi ses propres chiffres dans Campagnes."
        action={
          <>
            <BoutonLien href="/dashboard">Voir l&apos;aperçu de l&apos;Accueil</BoutonLien>
            <BoutonLien href="/dashboard/campagnes" variante="secondaire">
              Voir les campagnes
            </BoutonLien>
          </>
        }
      />
    </div>
  );
}
