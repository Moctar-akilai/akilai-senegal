import { libelleMetier } from "@/lib/metiers/metiers";
import { History, UsersRound } from "lucide-react";
import { BoutonLien, Carte, EnTeteCarte, EnTetePage, PageVide } from "@/components/ui";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { createServiceClient } from "@/lib/supabase/service";
import { formaterDateHeure } from "@/lib/fuseau";
import { lireFuseau } from "@/lib/campagnes/campagnes";

// Paramètres → Équipe : emplacement de la gestion des membres (rôles prévus
// à une phase suivante) et journal d'activité du compte (migration 064 :
// actions sensibles, sans les données des éléments concernés).
const LIBELLES_ACTION: Record<string, string> = {
  "contact.supprimer": "Contact supprimé",
  "secteur.changer": "Secteur d'activité changé par AkilAI",
  "secteur.changer_modele_propose": "Secteur d'activité changé par AkilAI (nouveau modèle proposé aux assistants)",
  "restaurant.demonstration_activee": "Établissement mis en démonstration (backoffice)",
  "restaurant.demonstration_desactivee": "Démonstration désactivée pour un établissement (backoffice)",
};
// Actions suivies d'un code de métier (« metier.ajouter:restauration »).
function libelleAction(action: string) {
  if (LIBELLES_ACTION[action]) return LIBELLES_ACTION[action];
  const [base, code] = action.split(":");
  const metier = code ? libelleMetier(code) : "";
  if (base === "secteur.changer") return `Secteur d'activité changé par AkilAI : ${metier}`;
  if (base === "metier.ajouter") return `Métier ouvert par AkilAI : ${metier}`;
  if (base === "metier.retirer") return `Métier retiré par AkilAI : ${metier}`;
  if (base === "assistant.changer_metier") return `Métier d'un assistant changé par AkilAI : ${metier}`;
  if (base === "abonnement.ajouter_formule") return `Formule ajoutée par AkilAI : ${code ?? ""}`;
  if (base === "abonnement.retirer_formule") return `Formule retirée par AkilAI : ${code ?? ""}`;
  if (base === "abonnement.changer_offre") return `Formule d'abonnement changée par AkilAI : ${code ?? ""}${action.split(":")[2] === "EUR" ? " (euros)" : action.split(":")[2] === "XOF" ? " (F CFA)" : ""}`;
  return action;
}
const LIBELLES_ROLE: Record<string, string> = { proprietaire: "propriétaire du compte", administrateur: "administrateur" };

export default async function EquipePage() {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const [{ data }, fuseau] = await Promise.all([
    supabase.from("journal_activite").select("id, utilisateur_id, role, action, cible_id, created_at").eq("gestionnaire_id", user.id).order("created_at", { ascending: false }).limit(50),
    lireFuseau(supabase, user.id),
  ]);
  const journal = (data ?? []) as { id: string; utilisateur_id: string; role: string; action: string; cible_id: string | null; created_at: string }[];
  return (
    <div className="space-y-6">
      <EnTetePage titre="Équipe" description="Les personnes de votre entreprise qui répondent à vos clients et gèrent vos publications." />
      <PageVide
        icone={<UsersRound className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />}
        titre="L'ajout de membres arrive bientôt"
        aide="Pour l'instant, un seul accès par compte. Les numéros de votre équipe prévenus quand l'assistant transfère une conversation se règlent dans les réglages de l'assistant."
        action={<BoutonLien href="/dashboard/assistants">Ouvrir les assistants</BoutonLien>}
      />
      <Carte>
        <EnTeteCarte titre="Journal d'activité" description="Actions sensibles faites sur le compte : qui, quand et sur quel élément. Les données supprimées n'y figurent pas." />
        {journal.length === 0 ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-texte-secondaire">
            <History className="h-4 w-4" aria-hidden="true" />
            Aucune action pour l&apos;instant.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-bordure text-sm">
            {journal.map((l) => (
              <li key={l.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-encre">
                  {libelleAction(l.action)}
                  {l.cible_id && <span className="ml-2 font-mono text-xs text-texte-secondaire">{l.cible_id.slice(0, 8)}</span>}
                </span>
                <span className="text-xs text-texte-secondaire">
                  {formaterDateHeure(l.created_at, fuseau)} · {l.utilisateur_id === user.utilisateurId ? "vous" : "autre accès"} ({LIBELLES_ROLE[l.role] ?? l.role})
                </span>
              </li>
            ))}
          </ul>
        )}
      </Carte>
    </div>
  );
}
