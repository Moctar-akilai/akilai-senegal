import { createServiceClient } from "@/lib/supabase/service";
import { MODULES } from "@/lib/publication/modules";
import { ModulesAdmin, type CompteModules } from "./ModulesAdmin";

// Backoffice : modules à la carte par compte, comptes de test et simulation
// des connecteurs de publication (jamais chez un client : réservée aux
// comptes admin et de test).
export default async function AdminPublicationPage() {
  const supabase = createServiceClient();
  const [{ data: profils }, { data: parametres }, { data: compteurs }, { data: entreprises }] = await Promise.all([
    supabase.from("profils").select("id, nom, est_admin, compte_test").order("est_admin", { ascending: false }).order("nom").limit(2000),
    supabase.from("parametres_compte").select("gestionnaire_id, modules_actifs, publication_simulation, validation_publication").limit(2000),
    supabase.from("publications").select("gestionnaire_id").gte("created_at", ilYaJours(30)).limit(10_000),
    // Module Restaurant proposé aux comptes du secteur « Restauration et traiteur ».
    supabase.from("profils_entreprise").select("gestionnaire_id, secteur_code").eq("secteur_code", "restauration").limit(2000),
  ]);
  const restauration = new Set(((entreprises ?? []) as { gestionnaire_id: string }[]).map((e) => e.gestionnaire_id));
  const parCompte = new Map(
    ((parametres ?? []) as { gestionnaire_id: string; modules_actifs: string[] | null; publication_simulation: boolean; validation_publication: boolean }[]).map((p) => [p.gestionnaire_id, p])
  );
  const nb = new Map<string, number>();
  for (const p of (compteurs ?? []) as { gestionnaire_id: string }[]) nb.set(p.gestionnaire_id, (nb.get(p.gestionnaire_id) ?? 0) + 1);

  const comptes: CompteModules[] = ((profils ?? []) as { id: string; nom: string; est_admin: boolean; compte_test: boolean }[]).map((p) => {
    const r = parCompte.get(p.id);
    return {
      id: p.id,
      nom: p.nom,
      estAdmin: p.est_admin,
      compteTest: p.compte_test,
      aParametres: !!r,
      modules: (r?.modules_actifs ?? []).filter((m) => (MODULES as readonly string[]).includes(m)),
      simulation: r?.publication_simulation ?? false,
      validation: r?.validation_publication ?? true,
      publications30j: nb.get(p.id) ?? 0,
      modulesProposes: restauration.has(p.id) ? ["restaurant"] : [],
    };
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">Modules et publication</h1>
        <p className="mt-1 max-w-3xl text-sm text-texte-secondaire">
          Activez les modules à la carte pour chaque compte. Un module inactif n&apos;apparaît pas dans son dashboard. Le module Restaurant est
          proposé (« proposé ») aux comptes dont le secteur est « Restauration et traiteur ». La simulation des réseaux sociaux
          (publication fictive, aucun appel aux plateformes) n&apos;est possible que sur les comptes admin et les comptes marqués « de test ».
        </p>
      </div>
      <ModulesAdmin comptes={comptes} />
    </div>
  );
}

// Hors du composant : la règle de pureté de React refuse Date.now() pendant le rendu.
function ilYaJours(jours: number) {
  return new Date(Date.now() - jours * 86_400_000).toISOString();
}
