import type { ReactNode } from "react";
import { BarrePause } from "@/components/commandes/BarrePause";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { etablissementsCommande } from "@/lib/restaurant/commandes";
import { exigerModuleCommerce } from "./donnees";

// Rubrique Commerce : 404 si le module n'est pas actif pour le compte ;
// barre « Pause des commandes » sur toutes ses pages.
export default async function CommerceLayout({ children }: { children: ReactNode }) {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  await exigerModuleCommerce(supabase, user.id);
  const [boutiques, fuseau] = await Promise.all([etablissementsCommande(supabase, user.id, "commerce"), lireFuseau(supabase, user.id)]);
  return (
    <>
      <BarrePause
        metier="commerce"
        fuseau={fuseau}
        etablissements={boutiques.map((e) => ({ id: e.id, nom: e.nom, fuseau: e.fuseau_horaire, actives: e.reglages.commandes_actives && e.reglages.modes.length > 0, pauseJusqua: e.reglages.pause_jusqu_au }))}
      />
      {children}
    </>
  );
}
