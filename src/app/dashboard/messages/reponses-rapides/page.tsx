import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import type { ReponseRapide } from "@/lib/boite/reponses-rapides-commun";
import { GestionReponsesRapides } from "./GestionReponsesRapides";

// Boîte de réception → Gérer les réponses rapides : textes enregistrés, insérés dans la boîte
// de réception en tapant « / » ou par le bouton éclair.
export default async function ReponsesRapidesPage() {
  const user = await getGestionnaireActuel();
  if (user.parcoursExamen) redirect("/dashboard/publication");
  const { data } = await createServiceClient()
    .from("reponses_rapides")
    .select("id, raccourci, contenu")
    .eq("gestionnaire_id", user.id)
    .order("raccourci");
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/dashboard/messages" className="mb-3 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-bleu-texte hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Boîte de réception
      </Link>
      <EnTetePage
        titre="Réponses rapides"
        description="Enregistrez les textes que votre équipe envoie souvent. Dans la boîte de réception, tapez « / » suivi du raccourci (ou utilisez le bouton éclair) pour les insérer, puis relisez avant d'envoyer."
      />
      <GestionReponsesRapides reponses={(data ?? []) as ReponseRapide[]} />
    </div>
  );
}
