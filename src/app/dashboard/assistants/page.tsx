import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien } from "@/components/ui";
import { AssistantsListe } from "./AssistantsListe";
import { traduire } from "@/lib/i18n/langue";

export default async function AssistantsPage() {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: automatisations }, { data: parametresCompte }] = await Promise.all([
    supabase
      .from("automatisations")
      .select("id, nom, numero_whatsapp, statut")
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("parametres_compte")
      .select("limite_assistants")
      .eq("gestionnaire_id", user.id)
      .maybeSingle(),
  ]);

  const t = (x: string) => traduire(user.langue, x);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-encre">{t("Assistants WhatsApp")}</h1>
        {/* Collaboration (migration 069) : onglet de la rubrique ; bouton gardé
            pour l'ancien affichage des comptes d'examen. */}
        {user.compteExamen && (automatisations ?? []).length >= 2 && (
          <BoutonLien href="/dashboard/assistants/collaboration" variante="secondaire" taille="petit">
            {t("Collaboration")}
          </BoutonLien>
        )}
      </div>

      <AssistantsListe
        assistants={(automatisations ?? []).map((a) => ({
          id: a.id,
          nom: a.nom,
          numeroWhatsapp: a.numero_whatsapp,
          statut: a.statut as "actif" | "inactif" | "erreur",
        }))}
        limiteAssistants={parametresCompte?.limite_assistants ?? 1}
        avecInterrupteur={!user.compteExamen}
      />
    </div>
  );
}
