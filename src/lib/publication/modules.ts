import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Modules à la carte (migration 033) : parametres_compte.modules_actifs, réglé
// depuis le backoffice. Un module inactif n'apparaît pas dans le dashboard et
// ses actions sont refusées côté serveur.
//
// Simulation des connecteurs de publication : réservée aux comptes admin et
// de test (profils.est_admin ou profils.compte_test) ET activée dans le
// backoffice (parametres_compte.publication_simulation). Les deux sont
// revérifiés à chaque publication : la simulation ne peut jamais être active
// chez un client.
// ============================================================================

export const MODULES = ["publication", "restaurant", "commerce"] as const;
export type Module = (typeof MODULES)[number];

export const LIBELLE_MODULE: Record<Module, string> = {
  publication: "Publication et calendrier",
  // Module Restaurant (migration 044) : menu, puis commandes en R1-b.
  restaurant: "Restaurant",
  // Module Commerce (migration 083) : catalogue et stock ; commandes à l'étape C2.
  commerce: "Commerce et e-commerce (catalogue et stock, commandes en préparation)",
};

export function estModule(v: unknown): v is Module {
  return typeof v === "string" && (MODULES as readonly string[]).includes(v);
}

export type ReglagesPublication = {
  modules: Module[];
  moduleActif: boolean;
  validationRequise: boolean;
  // Simulation demandée dans le backoffice.
  simulationDemandee: boolean;
  // Compte admin ou de test.
  simulationAutorisee: boolean;
  // Simulation réellement utilisée.
  simulation: boolean;
};

export async function lireReglagesPublication(supabase: SupabaseClient, gestionnaireId: string): Promise<ReglagesPublication> {
  const [{ data: parametres }, { data: profil }] = await Promise.all([
    supabase
      .from("parametres_compte")
      .select("modules_actifs, validation_publication, publication_simulation")
      .eq("gestionnaire_id", gestionnaireId)
      .maybeSingle(),
    supabase.from("profils").select("est_admin, compte_test").eq("id", gestionnaireId).maybeSingle(),
  ]);
  const p = (parametres ?? {}) as { modules_actifs?: string[] | null; validation_publication?: boolean | null; publication_simulation?: boolean | null };
  const pr = (profil ?? {}) as { est_admin?: boolean | null; compte_test?: boolean | null };
  const modules = (p.modules_actifs ?? []).filter(estModule);
  const simulationAutorisee = pr.est_admin === true || pr.compte_test === true;
  const simulationDemandee = p.publication_simulation === true;
  return {
    modules,
    moduleActif: modules.includes("publication"),
    validationRequise: p.validation_publication !== false,
    simulationDemandee,
    simulationAutorisee,
    simulation: simulationDemandee && simulationAutorisee,
  };
}

export async function modulesActifs(supabase: SupabaseClient, gestionnaireId: string): Promise<Module[]> {
  const { data } = await supabase.from("parametres_compte").select("modules_actifs").eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return (((data as { modules_actifs?: string[] | null } | null)?.modules_actifs) ?? []).filter(estModule);
}
