import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { modulesActifs } from "@/lib/publication/modules";
import { boutiqueParDefaut } from "@/lib/commerce/catalogue";

export async function exigerModuleCommerce(supabase: SupabaseClient, gestionnaireId: string) {
  if (!(await modulesActifs(supabase, gestionnaireId)).includes("commerce")) notFound();
}

// Boutique choisie (?e=), sinon la première, créée à la première visite.
export async function chargerBoutique(supabase: SupabaseClient, gestionnaireId: string, e: string | undefined) {
  await exigerModuleCommerce(supabase, gestionnaireId);
  const boutiques = await boutiqueParDefaut(supabase, gestionnaireId);
  const courante = boutiques.find((b) => b.id === e) ?? boutiques[0];
  if (!courante) notFound();
  return { boutiques, courante, suffixe: boutiques.length > 1 ? `&e=${courante.id}` : "" };
}
