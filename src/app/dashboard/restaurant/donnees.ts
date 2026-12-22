import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { modulesActifs } from "@/lib/publication/modules";
import { etablissementParDefaut, lireMenu, urlsPhotos } from "@/lib/restaurant/menu";
import type { DonneesMenu, Etablissement } from "@/lib/restaurant/menu-commun";

// Pages du module Restaurant : 404 si le module n'est pas actif pour le compte.
export async function exigerModuleRestaurant(supabase: SupabaseClient, gestionnaireId: string) {
  if (!(await modulesActifs(supabase, gestionnaireId)).includes("restaurant")) notFound();
}

// Établissement choisi (?e=), sinon le premier ; le premier établissement
// est créé à la première visite.
export async function chargerEtablissement(supabase: SupabaseClient, gestionnaireId: string, e: string | undefined) {
  await exigerModuleRestaurant(supabase, gestionnaireId);
  const etablissements = await etablissementParDefaut(supabase, gestionnaireId);
  const courant: Etablissement | undefined = etablissements.find((x) => x.id === e) ?? etablissements[0];
  if (!courant) notFound();
  return { etablissements, courant };
}

export type MenuClient = DonneesMenu & { photos: Record<string, string> };

// Menu + URL signées (1 h) des photos : le navigateur ne reçoit jamais de
// chemin à ouvrir lui-même.
export async function chargerMenu(supabase: SupabaseClient, gestionnaireId: string, etablissement: Etablissement): Promise<MenuClient> {
  const menu = await lireMenu(supabase, gestionnaireId, etablissement);
  const photos = await urlsPhotos(supabase, [...menu.produits.map((p) => p.photo_chemin), ...menu.formules.map((f) => f.photo_chemin)]);
  return { ...menu, photos };
}
