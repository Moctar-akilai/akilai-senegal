import type { ReactNode } from "react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { etablissementsCommande } from "@/lib/restaurant/commandes";
import { exigerModuleRestaurant } from "./donnees";
import { BarrePause } from "@/components/commandes/BarrePause";

// Rubrique Restaurant : 404 si le module n'est pas actif ; bouton « Pause des
// commandes » visible sur toutes ses pages.
export default async function RestaurantLayout({ children }: { children: ReactNode }) {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  await exigerModuleRestaurant(supabase, user.id);
  const [etablissements, fuseau] = await Promise.all([etablissementsCommande(supabase, user.id), lireFuseau(supabase, user.id)]);
  return (
    <>
      <BarrePause
        fuseau={fuseau}
        etablissements={etablissements.map((e) => ({ id: e.id, nom: e.nom, fuseau: e.fuseau_horaire, actives: e.reglages.commandes_actives && e.reglages.modes.length > 0, pauseJusqua: e.reglages.pause_jusqu_au }))}
      />
      {children}
    </>
  );
}
