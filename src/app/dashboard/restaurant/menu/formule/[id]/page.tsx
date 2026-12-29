import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { chargerEtablissement, chargerMenu } from "../../../donnees";
import { FicheFormule } from "./FicheFormule";

// Fiche d'une formule (ou nouvelle formule : /formule/nouvelle).
export default async function FormulePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string }> }) {
  const [{ id }, { e }] = await Promise.all([params, searchParams]);
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { courant } = await chargerEtablissement(supabase, user.id, e);
  const menu = await chargerMenu(supabase, user.id, courant);
  const formule = id === "nouvelle" ? null : menu.formules.find((f) => f.id === id);
  if (id !== "nouvelle" && !formule) notFound();
  return <FicheFormule key={courant.id} menu={menu} formule={formule ?? null} />;
}
