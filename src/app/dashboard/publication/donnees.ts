import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireReglagesPublication, type ReglagesPublication } from "@/lib/publication/modules";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { COLONNES_MEDIA, urlsCompletes, type Media } from "@/lib/publication/medias";
import { LISTE_FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import type { ChoixMedia, FormatImage, StatutPublication } from "@/lib/canaux/publication/types";
import { titrePublication } from "@/lib/publication/publications";
import type { UtilisationMedia } from "@/lib/publication/interface-commun";

// Données communes aux pages du module de publication. Module inactif : la
// page n'existe pas pour ce compte (404), comme si elle n'était pas là.
export async function exigerModulePage(supabase: SupabaseClient, gestionnaireId: string): Promise<ReglagesPublication & { fuseau: string }> {
  const [reglages, fuseau] = await Promise.all([lireReglagesPublication(supabase, gestionnaireId), lireFuseau(supabase, gestionnaireId)]);
  if (!reglages.moduleActif) notFound();
  return { ...reglages, fuseau };
}

// Média tel que le navigateur le reçoit (aucun chemin de stockage, seulement
// des URL signées d'une heure).
export type MediaClient = {
  id: string;
  type: "image" | "video";
  statut: "en_attente" | "pret" | "erreur";
  erreur: string | null;
  nomFichier: string | null;
  typeMime: string;
  tailleOctets: number | null;
  largeur: number | null;
  hauteur: number | null;
  dureeSecondes: number | null;
  formats: FormatImage[];
  modes: Partial<Record<FormatImage, "recadrage" | "fond_flou">>;
  etiquettes: string[];
  origine: "importe" | "ia";
  creeLe: string;
  urls: Partial<Record<FormatImage | "original", string>>;
  dossierId: string | null;
};

export async function lireMediatheque(supabase: SupabaseClient, gestionnaireId: string, limite = 300): Promise<MediaClient[]> {
  const { data } = await supabase
    .from("medias_publication")
    .select(COLONNES_MEDIA)
    .eq("gestionnaire_id", gestionnaireId)
    .neq("statut", "en_attente")
    .order("created_at", { ascending: false })
    .limit(limite);
  const medias = (data ?? []) as Media[];
  const urls = await urlsCompletes(supabase, medias.filter((m) => m.statut === "pret"));
  return medias.map((m) => ({
    id: m.id,
    type: m.type,
    statut: m.statut,
    erreur: m.erreur,
    nomFichier: m.nom_fichier,
    typeMime: m.type_mime,
    tailleOctets: m.taille_octets,
    largeur: m.largeur,
    hauteur: m.hauteur,
    dureeSecondes: m.duree_secondes === null ? null : Number(m.duree_secondes),
    formats: LISTE_FORMATS_IMAGE.filter((f) => !!m.formats?.[f]),
    modes: Object.fromEntries(LISTE_FORMATS_IMAGE.filter((f) => m.formats?.[f]).map((f) => [f, m.formats[f]!.mode])),
    etiquettes: m.etiquettes ?? [],
    origine: m.origine,
    creeLe: m.created_at,
    urls: urls[m.id] ?? {},
    dossierId: m.dossier_id ?? null,
  }));
}

// Publications qui utilisent chaque média (médias des versions et miniature
// YouTube), pour la fiche d'un média de la médiathèque.

export async function lireUtilisationsMedias(supabase: SupabaseClient, gestionnaireId: string): Promise<Record<string, UtilisationMedia[]>> {
  const { data: versions } = await supabase
    .from("publication_versions")
    .select("publication_id, medias, options, statut")
    .eq("gestionnaire_id", gestionnaireId)
    .order("created_at", { ascending: false })
    .limit(2000);
  const lignes = (versions ?? []) as { publication_id: string; medias: ChoixMedia[] | null; options: Record<string, unknown> | null; statut: StatutPublication }[];
  const ids = [...new Set(lignes.map((v) => v.publication_id))];
  if (ids.length === 0) return {};
  const { data: publications } = await supabase
    .from("publications")
    .select("id, titre, texte_commun, statut, prevue_le")
    .eq("gestionnaire_id", gestionnaireId)
    .in("id", ids);
  const parId = new Map(
    ((publications ?? []) as { id: string; titre: string | null; texte_commun: string; statut: StatutPublication; prevue_le: string | null }[]).map((p) => [p.id, p])
  );
  const resultat: Record<string, UtilisationMedia[]> = {};
  for (const v of lignes) {
    const p = parId.get(v.publication_id);
    if (!p) continue;
    const medias = (v.medias ?? []).map((m) => m.media_id);
    if (typeof v.options?.miniature_id === "string") medias.push(v.options.miniature_id);
    for (const id of medias) {
      const liste = (resultat[id] ??= []);
      if (!liste.some((u) => u.id === p.id)) liste.push({ id: p.id, titre: titrePublication(p), statut: p.statut, prevueLe: p.prevue_le });
    }
  }
  return resultat;
}
