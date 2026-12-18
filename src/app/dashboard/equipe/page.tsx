import { UsersRound } from "lucide-react";
import { BoutonLien, EnTetePage, PageVide } from "@/components/ui";

// Paramètres → Équipe : emplacement de la gestion des membres (rôles prévus
// à une phase suivante). Les numéros de l'équipe prévenus lors d'un
// transfert se règlent déjà dans les réglages de l'assistant.
export default function EquipePage() {
  return (
    <div>
      <EnTetePage titre="Équipe" description="Les personnes de votre entreprise qui répondent à vos clients et gèrent vos publications." />
      <PageVide
        icone={<UsersRound className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />}
        titre="L'ajout de membres arrive bientôt"
        aide="Pour l'instant, un seul accès par compte. Les numéros de votre équipe prévenus quand l'assistant transfère une conversation se règlent dans les réglages de l'assistant."
        action={<BoutonLien href="/dashboard/assistants">Ouvrir les assistants</BoutonLien>}
      />
    </div>
  );
}
