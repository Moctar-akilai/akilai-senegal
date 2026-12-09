import Link from "next/link";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { estGoogleCalendarConnecte } from "@/lib/integrations/statut";
import { AssistantConfigForm } from "./AssistantConfigForm";
import { NotificationEquipe, type NumeroEquipeVue } from "./NotificationEquipe";
import { lireModeleInterne } from "@/lib/whatsapp/modeles";

export default async function AssistantConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: automatisation }, googleCalendarConnecte, { data: numerosEquipe }, { modele: modeleAkilai }] = await Promise.all([
    supabase
      .from("automatisations")
      .select(
        "id, nom, langue, prompt, ton, numero_whatsapp, outil_faq_actif, outil_prise_rdv_actif, outil_transfert_humain_actif, outil_infos_pratiques_actif, sujets_sensibles, delai_reprise_ia_minutes, notifier_transfert_whatsapp"
      )
      .eq("id", id)
      .eq("gestionnaire_id", user.id)
      .maybeSingle(),
    estGoogleCalendarConnecte(supabase, user.id),
    supabase
      .from("numeros_equipe_notification")
      .select("id, telephone, nom, consentement_le, dernier_test_le, derniere_erreur")
      .eq("automatisation_id", id)
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: true }),
    lireModeleInterne(supabase),
  ]);

  if (!automatisation) notFound();

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/assistants" className="text-sm text-texte-secondaire hover:text-encre">
          ← Assistants
        </Link>
      </div>

      <h1 className="font-display text-2xl font-semibold text-encre">{automatisation.nom}</h1>

      <AssistantConfigForm
        assistantId={automatisation.id}
        googleCalendarConnecte={googleCalendarConnecte}
        parametresInitiaux={{
          nom: automatisation.nom,
          langue: automatisation.langue,
          prompt: automatisation.prompt,
          ton: automatisation.ton as "professionnel" | "amical" | "decontracte",
          numeroWhatsapp: automatisation.numero_whatsapp,
          outil_faq_actif: automatisation.outil_faq_actif,
          outil_prise_rdv_actif: automatisation.outil_prise_rdv_actif,
          outil_transfert_humain_actif: automatisation.outil_transfert_humain_actif,
          outil_infos_pratiques_actif: automatisation.outil_infos_pratiques_actif,
          sujets_sensibles: automatisation.sujets_sensibles ?? [],
          delai_reprise_ia_minutes: automatisation.delai_reprise_ia_minutes ?? 120,
        }}
      />

      <NotificationEquipe
        assistantId={automatisation.id}
        actifInitial={automatisation.notifier_transfert_whatsapp === true}
        modeleAkilaiApprouve={modeleAkilai?.statut === "approuve"}
        numeros={(numerosEquipe ?? []).map(
          (n): NumeroEquipeVue => ({
            id: n.id,
            telephone: n.telephone,
            nom: n.nom,
            consentementLe: n.consentement_le,
            dernierTestLe: n.dernier_test_le,
            derniereErreur: n.derniere_erreur,
          })
        )}
      />
    </div>
  );
}
