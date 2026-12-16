import type { SupabaseClient } from "@supabase/supabase-js";

// Emplacement des avatars des comptes connectés (bucket privé, 128 × 128
// WEBP) : module sans dépendance, partagé par les connexions et avatars.ts.
export const BUCKET_AVATARS = "avatars-comptes";
// Les URL signées servies au navigateur valent 1 h (pages rendues à chaque visite).
const VALIDITE_URL_S = 3600;

export function cheminAvatar(gestionnaireId: string, compteId: string) {
  return `${gestionnaireId}/${compteId}.webp`;
}

// Déconnexion : l'avatar stocké est effacé (au mieux).
export async function effacerAvatar(supabase: SupabaseClient, gestionnaireId: string, compteId: string) {
  try {
    await supabase.storage.from(BUCKET_AVATARS).remove([cheminAvatar(gestionnaireId, compteId)]);
  } catch {
    // Fichier absent ou stockage injoignable : sans conséquence.
  }
}

// URL signées (1 h) des avatars stockés, par chemin. Les chemins viennent
// des lignes du gestionnaire courant, lues avec son filtre.
export async function urlsAvatars(supabase: SupabaseClient, chemins: (string | null | undefined)[]): Promise<Map<string, string>> {
  const liste = [...new Set(chemins.filter((c): c is string => !!c))];
  const carte = new Map<string, string>();
  if (liste.length === 0) return carte;
  try {
    const { data } = await supabase.storage.from(BUCKET_AVATARS).createSignedUrls(liste, VALIDITE_URL_S);
    for (const d of data ?? []) if (d.path && d.signedUrl) carte.set(d.path, d.signedUrl);
  } catch {
    // Stockage injoignable : les initiales s'affichent à la place.
  }
  return carte;
}
