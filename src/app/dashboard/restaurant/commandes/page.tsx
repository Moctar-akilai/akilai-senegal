import { ShoppingBag } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, EnTetePage, PageVide } from "@/components/ui";
import { exigerModuleRestaurant } from "../donnees";

// Restaurant → Commandes : vide tant que la prise de commande par
// l'assistant (étape R1-b) n'est pas ouverte.
export default async function CommandesPage() {
  const user = await getGestionnaireActuel();
  await exigerModuleRestaurant(createServiceClient(), user.id);
  return (
    <div className="mx-auto max-w-5xl">
      <EnTetePage titre="Commandes" description="Les commandes prises par votre assistant sur WhatsApp arriveront ici, prêtes à être préparées." />
      <PageVide
        icone={<ShoppingBag className="h-6 w-6" aria-hidden="true" />}
        titre="La prise de commande arrive bientôt"
        aide="Préparez dès maintenant votre menu, vos options et vos formules : l'assistant s'en servira pour prendre les commandes de vos clients et vous les transmettre. AkilAI ne remplace pas votre caisse : aucun encaissement ni stock n'est géré ici."
        action={<BoutonLien href="/dashboard/restaurant/menu">Compléter le menu</BoutonLien>}
      />
    </div>
  );
}
