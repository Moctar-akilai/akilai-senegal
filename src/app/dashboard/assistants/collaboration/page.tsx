import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, EnTetePage, PageVide } from "@/components/ui";
import { canalJoignable, lienRecommandation, statistiquesRecommandations, type CompteCollaboration } from "@/lib/assistant/collaboration-commun";
import { libelleMetier } from "@/lib/metiers/metiers";
import { FormulaireCollaboration } from "./FormulaireCollaboration";

// Assistants → Collaboration (migration 069) : option du compte, assistants
// qui se recommandent entre eux, phrase « ce qu'il gère », lien utilisé et
// statistiques des 30 derniers jours.
export default async function CollaborationPage() {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const depuis = new Date(new Date().getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const [{ data: parametres }, { data: assistants }, { data: comptes }, { data: recos }] = await Promise.all([
    supabase.from("parametres_compte").select("collaboration_assistants").eq("gestionnaire_id", user.id).maybeSingle(),
    supabase
      .from("automatisations")
      .select("id, nom, metier_code, statut, collaboration_active, collaboration_description")
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: true }),
    supabase.from("channel_accounts").select("id, automatisation_id, canal, statut, numero_e164, page_id, ig_username, numero_interne").eq("gestionnaire_id", user.id).eq("statut", "en_ligne"),
    supabase.from("recommandations_assistants").select("nom_source, ouverte_le").eq("gestionnaire_id", user.id).gte("created_at", depuis).limit(5000),
  ]);
  const liste = (assistants ?? []).map((a) => {
    const canal = canalJoignable(a.id, (comptes ?? []) as CompteCollaboration[]);
    return {
      id: a.id,
      nom: a.nom,
      metier: a.metier_code ? libelleMetier(a.metier_code) : null,
      actif: a.statut === "actif",
      participe: a.collaboration_active !== false,
      description: a.collaboration_description ?? "",
      canal: canal?.canal ?? null,
      exemple: canal ? lienRecommandation(canal, "{assistant}", "…") : null,
    };
  });
  return (
    <div className="space-y-6 pb-8">
      <EnTetePage
        titre="Collaboration entre assistants"
        description="Quand une demande relève d'un autre métier de votre entreprise, l'assistant le dit en une phrase et donne le lien direct vers l'assistant concerné. Aucun message n'est envoyé en premier par un autre numéro."
        actions={
          // Retour gardé pour les comptes d'examen (sans onglets).
          user.compteExamen ? (
            <BoutonLien href="/dashboard/assistants" variante="secondaire">
              Retour aux assistants
            </BoutonLien>
          ) : undefined
        }
      />
      {liste.length < 2 && (
        <PageVide
          titre="Il faut au moins deux assistants"
          aide="La collaboration permet à un assistant de recommander un autre assistant de votre entreprise. Créez un deuxième assistant pour l'utiliser."
          action={<BoutonLien href="/dashboard/assistants/nouveau">Nouvel assistant</BoutonLien>}
        />
      )}
      {liste.length >= 2 && <FormulaireCollaboration
        actifInitial={(parametres as { collaboration_assistants?: boolean } | null)?.collaboration_assistants === true}
        assistants={liste}
        statistiques={statistiquesRecommandations((recos ?? []) as { nom_source: string; ouverte_le: string | null }[])}
      />}
    </div>
  );
}
