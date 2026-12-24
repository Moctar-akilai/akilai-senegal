import Link from "next/link";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { estGoogleCalendarConnecte } from "@/lib/integrations/statut";
import { AssistantConfigForm } from "./AssistantConfigForm";
import { NotificationEquipe, type NumeroEquipeVue } from "./NotificationEquipe";
import { lireModeleInterne } from "@/lib/whatsapp/modeles";
import { AppliquerModeleMetier } from "./AppliquerModeleMetier";
import { estCodeMetier, libelleMetier, lireQuestionsFrequentes, metiersOuverts, modeleMetier, tonMetierDepuis } from "@/lib/metiers/metiers";
import { Pastille } from "@/components/ui";

export default async function AssistantConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: automatisation }, googleCalendarConnecte, { data: numerosEquipe }, { modele: modeleAkilai }, { data: profil }, { data: parametresCompte }] = await Promise.all([
    supabase
      .from("automatisations")
      .select(
        "id, nom, langue, prompt, ton, numero_whatsapp, outil_faq_actif, outil_prise_rdv_actif, outil_transfert_humain_actif, outil_infos_pratiques_actif, outil_connaissances_actif, outil_photos_actif, outil_localisation_actif, outil_demandes_actif, sujets_sensibles, delai_reprise_ia_minutes, notifier_transfert_whatsapp, questions_frequentes, metier_code, metier_applique_le, metier_propose_le"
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
    supabase.from("profils_entreprise").select("secteur_code, langues, metiers_supplementaires").eq("gestionnaire_id", user.id).maybeSingle(),
    supabase.from("parametres_compte").select("modules_actifs").eq("gestionnaire_id", user.id).maybeSingle(),
  ]);

  if (!automatisation) notFound();

  const questions = lireQuestionsFrequentes(automatisation.questions_frequentes);
  // Métier : celui de l'assistant, fixé à sa création (migration 069). Un
  // assistant encore sans métier se voit proposer le métier principal.
  const metierAssistant = estCodeMetier(automatisation.metier_code) ? automatisation.metier_code : null;
  const metierPropose = metierAssistant ?? metiersOuverts(profil?.secteur_code, profil?.metiers_supplementaires)[0];
  // Nouveau modèle proposé par AkilAI après un changement du métier de cet
  // assistant, pas encore appliqué.
  const proposeLe = automatisation.metier_propose_le ?? null;
  const modelePropose = !!proposeLe && (!automatisation.metier_applique_le || automatisation.metier_applique_le < proposeLe);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/assistants" className="text-sm text-texte-secondaire hover:text-encre">
          ← Assistants
        </Link>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold text-encre">{automatisation.nom}</h1>
          {metierAssistant && (
            <p className="mt-1 flex items-center gap-2 text-sm text-texte-secondaire">
              Métier : <Pastille ton="neutre">{libelleMetier(metierAssistant)}</Pastille>
            </p>
          )}
        </div>
        <AppliquerModeleMetier
          assistantId={automatisation.id}
          etat={{
            prompt: automatisation.prompt ?? "",
            ton: automatisation.ton,
            questions_frequentes: questions,
            sujets_sensibles: automatisation.sujets_sensibles ?? [],
            outil_faq_actif: automatisation.outil_faq_actif,
            outil_infos_pratiques_actif: automatisation.outil_infos_pratiques_actif,
            outil_transfert_humain_actif: automatisation.outil_transfert_humain_actif,
            outil_prise_rdv_actif: automatisation.outil_prise_rdv_actif,
            outil_connaissances_actif: automatisation.outil_connaissances_actif,
            outil_photos_actif: automatisation.outil_photos_actif,
            outil_localisation_actif: automatisation.outil_localisation_actif,
            outil_demandes_actif: automatisation.outil_demandes_actif,
          }}
          metier={metierPropose}
          modules={(parametresCompte?.modules_actifs as string[] | null) ?? []}
          tonInitial={tonMetierDepuis(automatisation.ton)}
          langues={(profil?.langues as string[] | null) ?? []}
          agendaConnecte={googleCalendarConnecte}
        />
      </div>

      {modelePropose && (
        <div role="status" className="rounded-lg border border-bleu/30 bg-bleu-pale p-4 text-sm text-encre">
          <p className="font-medium">Nouveau modèle disponible pour le métier « {libelleMetier(metierPropose)} »</p>
          <p className="mt-1 text-texte-secondaire">
            AkilAI a changé le métier de cet assistant. Avec « Appliquer un modèle de métier », vous choisissez ce que vous reprenez du nouveau modèle : rien n&apos;est retiré et rien ne change sans votre confirmation.
          </p>
        </div>
      )}

      <AssistantConfigForm
        key={automatisation.metier_applique_le ?? "initial"}
        assistantId={automatisation.id}
        googleCalendarConnecte={googleCalendarConnecte}
        rendezVousConseille={modeleMetier(metierPropose).rendezVous}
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
          outil_connaissances_actif: automatisation.outil_connaissances_actif,
          outil_photos_actif: automatisation.outil_photos_actif,
          outil_localisation_actif: automatisation.outil_localisation_actif,
          outil_demandes_actif: automatisation.outil_demandes_actif,
          sujets_sensibles: automatisation.sujets_sensibles ?? [],
          questions_frequentes: questions,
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
