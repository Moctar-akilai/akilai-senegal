import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { chargerRappelsVue } from "@/lib/automatiques/rappels-vue";
import { AgendaView } from "./AgendaView";
import { RappelRendezVous } from "./RappelRendezVous";

export default async function AgendaPage() {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: integrations }, { data: contacts }, rappels] = await Promise.all([
    supabase
      .from("integrations")
      .select("fournisseur, statut")
      .eq("gestionnaire_id", user.id)
      .in("fournisseur", ["google_calendar", "calendly"])
      .eq("statut", "connecte"),
    supabase
      .from("contacts")
      .select("id, nom, telephone")
      .eq("gestionnaire_id", user.id)
      .not("telephone", "is", null)
      .order("derniere_interaction", { ascending: false, nullsFirst: false })
      .limit(1000),
    chargerRappelsVue(supabase, user.id),
  ]);

  const integrationConnectee = (integrations ?? []).length > 0;

  return (
    <div className="space-y-6">
      <AgendaView integrationConnectee={integrationConnectee} contacts={contacts ?? []} fuseau={rappels.fuseau} />
      <div id="rappels">
        <RappelRendezVous {...rappels} />
      </div>
    </div>
  );
}
