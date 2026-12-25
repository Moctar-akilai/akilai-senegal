import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { ACCUEIL_PARCOURS } from "@/lib/auth/parcours-examen";
import { questionnaireAAfficher } from "@/lib/entreprise/profil";
import { AccueilClassique } from "./AccueilClassique";
import { AccueilMetiers } from "./AccueilMetiers";

// Accueil du dashboard : blocs adaptés aux métiers ouverts et aux modules
// actifs (AccueilMetiers) ; les comptes d'examen gardent l'accueil d'avant.
export default async function AccueilPage() {
  const user = await getGestionnaireActuel();
  if (user.parcoursExamen) redirect(ACCUEIL_PARCOURS[user.parcoursExamen]);
  if (await questionnaireAAfficher(createServiceClient(), user)) redirect("/dashboard/bienvenue");
  return user.compteExamen ? <AccueilClassique user={user} /> : <AccueilMetiers user={user} />;
}
