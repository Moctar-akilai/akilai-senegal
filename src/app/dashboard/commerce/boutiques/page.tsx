import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { chargerBoutique } from "../donnees";
import { Boutiques } from "./Boutiques";

export default async function BoutiquesPage() {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const [{ boutiques }, adresses] = await Promise.all([chargerBoutique(supabase, user.id, undefined), lireAdresses(supabase, user.id)]);
  return (
    <div className="mx-auto max-w-4xl">
      <EnTetePage titre="Boutiques" description="Chaque boutique a son catalogue et son stock." />
      <Boutiques boutiques={boutiques} adresses={adresses.map((a) => ({ id: a.id, nom: a.nom, adresse: a.adresse, latitude: a.latitude ?? null, longitude: a.longitude ?? null }))} />
    </div>
  );
}
