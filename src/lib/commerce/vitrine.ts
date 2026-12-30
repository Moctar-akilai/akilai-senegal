import type { SupabaseClient } from "@supabase/supabase-js";
import { BUCKET_COMMERCE, lireProduits } from "./catalogue";
import type { Produit } from "./catalogue-commun";

// Ce qu'un client peut acheter maintenant : produits en vente avec au moins
// une variante disponible (migration 085). Lecture seule.

export type RayonDisponible = { id: string | null; nom: string; nombre: number };

export async function rayonsDisponibles(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: string): Promise<RayonDisponible[]> {
  const { data, error } = await supabase.rpc("commerce_rayons_disponibles", { p_gestionnaire: gestionnaireId, p_etablissement: boutiqueId });
  if (error) throw new Error(`rayons ${error.code}`);
  return ((data ?? []) as { rayon_id: string | null; nom: string | null; nombre: number }[]).map((r) => ({ id: r.rayon_id, nom: r.nom ?? "Autres articles", nombre: Number(r.nombre) }));
}

export async function produitsDisponibles(
  supabase: SupabaseClient,
  gestionnaireId: string,
  boutiqueId: string,
  o: { mots?: string[]; rayon?: string | null; sansRayon?: boolean; limite: number; decalage?: number }
): Promise<{ produits: Produit[]; total: number }> {
  const { data, error } = await supabase.rpc("commerce_produits_disponibles", {
    p_gestionnaire: gestionnaireId,
    p_etablissement: boutiqueId,
    p_mots: o.mots ?? [],
    p_rayon: o.rayon ?? null,
    p_sans_rayon: o.sansRayon ?? false,
    p_limite: o.limite,
    p_decalage: o.decalage ?? 0,
  });
  if (error) throw new Error(`produits ${error.code}`);
  const lignes = (data ?? []) as { produit_id: string; total: number }[];
  return { produits: await lireProduits(supabase, gestionnaireId, lignes.map((l) => l.produit_id)), total: Number(lignes[0]?.total ?? 0) };
}

// Produits de CETTE boutique seulement.
export async function exigerProduits(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: string, ids: string[]): Promise<Produit[]> {
  const uuids = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (!uuids.length) return [];
  const { data } = await supabase.from("commerce_produits").select("id").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", boutiqueId).in("id", uuids);
  return lireProduits(supabase, gestionnaireId, ((data ?? []) as { id: string }[]).map((p) => p.id));
}

// Photo d'un produit envoyée au client : copie dans les médias de la
// conversation, adresse signée 1 h pour l'envoi.
export async function preparerPhotoBoutique(supabase: SupabaseClient, gestionnaireId: string, conversationId: string, chemin: string) {
  const ext = /\.(jpe?g|png|webp)$/i.exec(chemin)?.[1].toLowerCase() ?? "jpg";
  const cible = `${gestionnaireId}/sortants/${conversationId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET_COMMERCE).copy(chemin, cible, { destinationBucket: "medias-messages" });
  if (error) throw new Error(`copie ${error.message?.slice(0, 60)}`);
  const { data } = await supabase.storage.from("medias-messages").createSignedUrl(cible, 3600);
  if (!data?.signedUrl) throw new Error("url signée");
  return { chemin: cible, url: data.signedUrl, type: "image" as const, typeMime: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg", nomFichier: null };
}
