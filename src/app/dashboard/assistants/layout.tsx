import type { ReactNode } from "react";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { OngletsAssistants } from "./OngletsAssistants";

// Onglets des sections ; jamais pour un compte d'examen (ancien affichage).
export default async function AssistantsLayout({ children }: { children: ReactNode }) {
  const user = await getGestionnaireActuel();
  if (user.compteExamen) return <>{children}</>;
  return (
    <>
      <OngletsAssistants />
      {children}
    </>
  );
}
