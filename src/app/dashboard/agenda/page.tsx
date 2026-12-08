import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { AgendaView } from "./AgendaView";

export default async function AgendaPage() {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const { data: integrations } = await supabase
    .from("integrations")
    .select("fournisseur, statut")
    .eq("gestionnaire_id", user.id)
    .in("fournisseur", ["google_calendar", "calendly"])
    .eq("statut", "connecte");

  const integrationConnectee = (integrations ?? []).length > 0;

  return <AgendaView integrationConnectee={integrationConnectee} />;
}
