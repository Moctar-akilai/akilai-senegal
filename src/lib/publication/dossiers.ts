import type { SupabaseClient } from "@supabase/supabase-js";
import { cheminDossier, LIMITES_DOSSIERS, validerNomDossier, type DossierMedia } from "./dossiers-commun";
import { dossierDuCompte, ErreurMedia } from "./medias";

// ============================================================================
// Dossiers de la médiathèque côté serveur (migration 070) : création,
// renommage, suppression d'un dossier vide, déplacement de médias. Toujours
// filtré par gestionnaire_id.
// ============================================================================

export async function lireDossiers(supabase: SupabaseClient, gestionnaireId: string): Promise<DossierMedia[]> {
  const { data } = await supabase.from("medias_dossiers").select("id, nom, parent_id").eq("gestionnaire_id", gestionnaireId).limit(LIMITES_DOSSIERS.nombre + 50);
  return ((data ?? []) as { id: string; nom: string; parent_id: string | null }[]).map((d) => ({ id: d.id, nom: d.nom, parentId: d.parent_id }));
}

function nomDejaPris(e: { code?: string } | null) {
  return e?.code === "23505";
}

export async function creerDossier(supabase: SupabaseClient, gestionnaireId: string, entree: { nom: unknown; parentId?: unknown }) {
  const v = validerNomDossier(entree.nom);
  if (!v.ok) throw new ErreurMedia(v.erreur);
  const parentId = await dossierDuCompte(supabase, gestionnaireId, entree.parentId);
  const dossiers = await lireDossiers(supabase, gestionnaireId);
  if (dossiers.length >= LIMITES_DOSSIERS.nombre) throw new ErreurMedia(`${LIMITES_DOSSIERS.nombre} dossiers au plus.`, 409);
  if (parentId && cheminDossier(dossiers, parentId).length >= LIMITES_DOSSIERS.profondeur) throw new ErreurMedia(`${LIMITES_DOSSIERS.profondeur} niveaux de dossiers au plus.`, 409);
  const { data, error } = await supabase.from("medias_dossiers").insert({ gestionnaire_id: gestionnaireId, parent_id: parentId, nom: v.nom }).select("id").single();
  if (nomDejaPris(error)) throw new ErreurMedia("Un dossier porte déjà ce nom ici.", 409);
  if (error || !data) throw new ErreurMedia("Création du dossier impossible.", 500);
  return { id: (data as { id: string }).id };
}

export async function renommerDossier(supabase: SupabaseClient, gestionnaireId: string, entree: { id: unknown; nom: unknown }) {
  const id = await dossierDuCompte(supabase, gestionnaireId, entree.id);
  if (!id) throw new ErreurMedia("Dossier introuvable.", 404);
  const v = validerNomDossier(entree.nom);
  if (!v.ok) throw new ErreurMedia(v.erreur);
  const { error } = await supabase.from("medias_dossiers").update({ nom: v.nom, updated_at: new Date().toISOString() }).eq("id", id).eq("gestionnaire_id", gestionnaireId);
  if (nomDejaPris(error)) throw new ErreurMedia("Un dossier porte déjà ce nom ici.", 409);
  if (error) throw new ErreurMedia("Renommage impossible.", 500);
}

// Seulement un dossier vide (ni sous-dossier, ni média).
export async function supprimerDossier(supabase: SupabaseClient, gestionnaireId: string, idBrut: unknown) {
  const id = await dossierDuCompte(supabase, gestionnaireId, idBrut);
  if (!id) throw new ErreurMedia("Dossier introuvable.", 404);
  const [{ count: enfants }, { count: medias }] = await Promise.all([
    supabase.from("medias_dossiers").select("id", { count: "exact", head: true }).eq("gestionnaire_id", gestionnaireId).eq("parent_id", id),
    supabase.from("medias_publication").select("id", { count: "exact", head: true }).eq("gestionnaire_id", gestionnaireId).eq("dossier_id", id),
  ]);
  if ((enfants ?? 0) > 0 || (medias ?? 0) > 0) throw new ErreurMedia("Ce dossier n'est pas vide : déplacez ou supprimez d'abord son contenu.", 409);
  const { error } = await supabase.from("medias_dossiers").delete().eq("id", id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurMedia("Ce dossier n'est pas vide : déplacez ou supprimez d'abord son contenu.", 409);
}

export async function deplacerMedias(supabase: SupabaseClient, gestionnaireId: string, entree: { ids: unknown; dossierId: unknown }) {
  if (!Array.isArray(entree.ids) || entree.ids.length === 0) throw new ErreurMedia("Choisissez au moins un fichier.");
  if (entree.ids.length > LIMITES_DOSSIERS.deplacement) throw new ErreurMedia(`${LIMITES_DOSSIERS.deplacement} fichiers au plus à la fois.`);
  const ids = [...new Set(entree.ids.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x)))];
  if (ids.length === 0) throw new ErreurMedia("Fichiers invalides.");
  const dossierId = await dossierDuCompte(supabase, gestionnaireId, entree.dossierId);
  const { data, error } = await supabase
    .from("medias_publication")
    .update({ dossier_id: dossierId, updated_at: new Date().toISOString() })
    .eq("gestionnaire_id", gestionnaireId)
    .in("id", ids)
    .select("id");
  if (error) throw new ErreurMedia("Déplacement impossible.", 500);
  return { deplaces: (data ?? []).length };
}
