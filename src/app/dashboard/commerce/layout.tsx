import type { ReactNode } from "react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { exigerModuleCommerce } from "./donnees";

// Rubrique Commerce : 404 si le module n'est pas actif pour le compte.
export default async function CommerceLayout({ children }: { children: ReactNode }) {
  const user = await getGestionnaireActuel();
  await exigerModuleCommerce(createServiceClient(), user.id);
  return <>{children}</>;
}
