import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FormatImage, MediaPublication } from "@/lib/canaux/publication/types";
import { LISTE_FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import { lireReglagesPublication } from "./modules";
import { lireInfosVideo, typeReel } from "./video";

// ============================================================================
// Bibliothèque de médias de publication (migration 033).
//
// Import en deux temps, comme les pièces jointes de la boîte de réception
// (limite de corps des fonctions Vercel) :
//   1. media.preparerImport : ligne « en_attente » + URL d'envoi signée dans
//      medias-publication/{gestionnaire}/originaux/ ;
//   2. media.finaliserImport : le serveur relit le fichier, vérifie sa
//      signature réelle et sa taille, puis décline les photos aux 4 formats
//      (./declinaison.ts) ou lit la durée et les dimensions des vidéos
//      (./video.ts, vidéo conservée telle quelle).
// ============================================================================

export const BUCKET_MEDIAS_PUBLICATION = "medias-publication";
const MO = 1024 * 1024;
export const TAILLE_MAX_IMAGE = 20 * MO;
export const TAILLE_MAX_VIDEO = 50 * MO;
export const TYPES_IMAGE = ["image/jpeg", "image/png", "image/webp"];
export const TYPES_VIDEO = ["video/mp4", "video/quicktime"];
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};
export const MAX_ETIQUETTES = 20;

export class ErreurMedia extends Error {
  constructor(message: string, public statut = 400) {
    super(message);
    this.name = "ErreurMedia";
  }
}

export const COLONNES_MEDIA =
  "id, gestionnaire_id, type, statut, erreur, chemin, nom_fichier, type_mime, taille_octets, largeur, hauteur, duree_secondes, formats, etiquettes, origine, created_at, dossier_id";

export type FormatStocke = { chemin: string; largeur: number; hauteur: number; mode: "recadrage" | "fond_flou" };

export type Media = {
  id: string;
  gestionnaire_id: string;
  type: "image" | "video";
  statut: "en_attente" | "pret" | "erreur";
  erreur: string | null;
  chemin: string;
  nom_fichier: string | null;
  type_mime: string;
  taille_octets: number | null;
  largeur: number | null;
  hauteur: number | null;
  duree_secondes: number | null;
  formats: Partial<Record<FormatImage, FormatStocke>>;
  etiquettes: string[];
  origine: "importe" | "ia";
  created_at: string;
  dossier_id?: string | null;
};

export function versMediaPublication(m: Media): MediaPublication {
  return {
    id: m.id,
    type: m.type,
    typeMime: m.type_mime,
    tailleOctets: m.taille_octets,
    largeur: m.largeur,
    hauteur: m.hauteur,
    dureeSecondes: m.duree_secondes === null ? null : Number(m.duree_secondes),
    formats: LISTE_FORMATS_IMAGE.filter((f) => !!m.formats?.[f]),
  };
}

export async function mediasPourVerification(supabase: SupabaseClient, gestionnaireId: string, ids: string[]) {
  const carte = new Map<string, MediaPublication>();
  if (ids.length === 0) return carte;
  const { data } = await supabase.from("medias_publication").select(COLONNES_MEDIA).eq("gestionnaire_id", gestionnaireId).eq("statut", "pret").in("id", ids);
  for (const m of (data ?? []) as Media[]) carte.set(m.id, versMediaPublication(m));
  return carte;
}

export function normaliserEtiquettes(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const liste = v
    .filter((e): e is string => typeof e === "string")
    .map((e) => e.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 30))
    .filter(Boolean);
  return [...new Set(liste)].slice(0, MAX_ETIQUETTES);
}

function nomPropre(nom: unknown) {
  const t = typeof nom === "string" ? nom.trim() : "";
  return t.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120) || null;
}

async function exigerModule(supabase: SupabaseClient, gestionnaireId: string) {
  const r = await lireReglagesPublication(supabase, gestionnaireId);
  if (!r.moduleActif) throw new ErreurMedia("Le module de publication n'est pas activé pour votre compte.", 403);
}

// Dossier de la médiathèque appartenant au compte (null = racine).
export async function dossierDuCompte(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<string | null> {
  if (id === undefined || id === null || id === "") return null;
  if (typeof id !== "string") throw new ErreurMedia("Dossier invalide.");
  const { data } = await supabase.from("medias_dossiers").select("id").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurMedia("Dossier introuvable.", 404);
  return (data as { id: string }).id;
}

export async function preparerImport(
  supabase: SupabaseClient,
  gestionnaireId: string,
  demande: { typeMime: unknown; taille: unknown; nomFichier: unknown; etiquettes?: unknown; dossierId?: unknown }
) {
  await exigerModule(supabase, gestionnaireId);
  // Dossier choisi à l'import (migration 070) : revérifié côté serveur.
  const dossierId = await dossierDuCompte(supabase, gestionnaireId, demande.dossierId);
  const typeMime = typeof demande.typeMime === "string" ? demande.typeMime : "";
  const estImage = TYPES_IMAGE.includes(typeMime);
  if (!estImage && !TYPES_VIDEO.includes(typeMime)) {
    throw new ErreurMedia("Type de fichier non accepté : photo JPEG, PNG ou WebP, vidéo MP4 ou MOV.");
  }
  const max = estImage ? TAILLE_MAX_IMAGE : TAILLE_MAX_VIDEO;
  const taille = Number(demande.taille);
  if (!Number.isFinite(taille) || taille <= 0 || taille > max) {
    throw new ErreurMedia(`Fichier trop lourd : ${max / MO} Mo au plus pour ${estImage ? "une photo" : "une vidéo"}.`);
  }
  const id = randomUUID();
  const chemin = `${gestionnaireId}/originaux/${id}.${EXTENSIONS[typeMime]}`;
  const { data, error } = await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).createSignedUploadUrl(chemin);
  if (error || !data) throw new ErreurMedia("Préparation de l'envoi impossible.", 500);
  const { error: errInsert } = await supabase.from("medias_publication").insert({
    id,
    gestionnaire_id: gestionnaireId,
    type: estImage ? "image" : "video",
    statut: "en_attente",
    chemin,
    nom_fichier: nomPropre(demande.nomFichier),
    type_mime: typeMime,
    taille_octets: taille,
    etiquettes: normaliserEtiquettes(demande.etiquettes),
    origine: "importe",
    dossier_id: dossierId,
  });
  if (errInsert) throw new ErreurMedia("Préparation de l'envoi impossible.", 500);
  return { id, bucket: BUCKET_MEDIAS_PUBLICATION, chemin: data.path, jeton: data.token };
}

async function marquerErreur(supabase: SupabaseClient, media: Media, message: string): Promise<never> {
  await supabase.from("medias_publication").update({ statut: "erreur", erreur: message, updated_at: new Date().toISOString() }).eq("id", media.id);
  await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).remove([media.chemin]);
  throw new ErreurMedia(message);
}

export async function finaliserImport(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  await exigerModule(supabase, gestionnaireId);
  if (typeof id !== "string") throw new ErreurMedia("Média introuvable.", 404);
  const { data } = await supabase.from("medias_publication").select(COLONNES_MEDIA).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const media = data as Media | null;
  if (!media) throw new ErreurMedia("Média introuvable.", 404);
  if (media.statut === "pret") return media;

  const { data: fichier, error } = await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).download(media.chemin);
  if (error || !fichier) throw new ErreurMedia("Fichier introuvable : recommencez l'import.", 404);
  const donnees = Buffer.from(await fichier.arrayBuffer());
  const reel = typeReel(donnees);
  const max = media.type === "image" ? TAILLE_MAX_IMAGE : TAILLE_MAX_VIDEO;
  if (donnees.length > max) return marquerErreur(supabase, media, `Fichier trop lourd : ${max / MO} Mo au plus.`);
  if (!reel || (media.type === "image" ? !TYPES_IMAGE.includes(reel) : !TYPES_VIDEO.includes(reel))) {
    return marquerErreur(supabase, media, "Le contenu du fichier ne correspond pas à une photo JPEG, PNG, WebP ou à une vidéo MP4 / MOV.");
  }

  const maintenant = new Date().toISOString();
  if (media.type === "video") {
    const infos = lireInfosVideo(donnees);
    const misAJour = {
      statut: "pret",
      erreur: null,
      type_mime: reel,
      taille_octets: donnees.length,
      largeur: infos.largeur,
      hauteur: infos.hauteur,
      duree_secondes: infos.dureeSecondes,
      updated_at: maintenant,
    };
    await supabase.from("medias_publication").update(misAJour).eq("id", media.id).eq("gestionnaire_id", gestionnaireId);
    return { ...media, ...misAJour } as Media;
  }

  // Chargement paresseux : sharp n'est utile qu'ici.
  const { declinerTousLesFormats } = await import("./declinaison");
  let resultat;
  try {
    resultat = await declinerTousLesFormats(donnees);
  } catch {
    return marquerErreur(supabase, media, "Photo illisible ou endommagée.");
  }
  const formats: Partial<Record<FormatImage, FormatStocke>> = {};
  for (const f of resultat.formats) {
    const chemin = `${gestionnaireId}/formats/${media.id}/${f.format.replace(/[:.]/g, "x")}.jpg`;
    const { error: errEnvoi } = await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).upload(chemin, f.donnees, { contentType: "image/jpeg", upsert: true });
    if (errEnvoi) {
      console.error("[publication/medias] Envoi d'un format impossible", { media: media.id, format: f.format });
      continue;
    }
    formats[f.format] = { chemin, largeur: f.largeur, hauteur: f.hauteur, mode: f.mode };
  }
  if (Object.keys(formats).length === 0) return marquerErreur(supabase, media, "Préparation des formats impossible : réessayez.");
  const misAJour = {
    statut: "pret",
    erreur: null,
    type_mime: reel,
    taille_octets: donnees.length,
    largeur: resultat.largeur,
    hauteur: resultat.hauteur,
    formats,
    updated_at: maintenant,
  };
  await supabase.from("medias_publication").update(misAJour).eq("id", media.id).eq("gestionnaire_id", gestionnaireId);
  return { ...media, ...misAJour } as Media;
}

export async function modifierEtiquettes(supabase: SupabaseClient, gestionnaireId: string, id: unknown, etiquettes: unknown) {
  await exigerModule(supabase, gestionnaireId);
  if (typeof id !== "string") throw new ErreurMedia("Média introuvable.", 404);
  const liste = normaliserEtiquettes(etiquettes);
  const { data, error } = await supabase
    .from("medias_publication")
    .update({ etiquettes: liste, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("gestionnaire_id", gestionnaireId)
    .select("id");
  if (error) throw new ErreurMedia("Enregistrement impossible.", 500);
  if (!data || data.length === 0) throw new ErreurMedia("Média introuvable.", 404);
  return liste;
}

export async function supprimerMedia(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  await exigerModule(supabase, gestionnaireId);
  if (typeof id !== "string") throw new ErreurMedia("Média introuvable.", 404);
  const { data } = await supabase.from("medias_publication").select(COLONNES_MEDIA).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const media = data as Media | null;
  if (!media) throw new ErreurMedia("Média introuvable.", 404);
  // Refus si une publication à venir l'utilise.
  const { data: versions } = await supabase
    .from("publication_versions")
    .select("id, medias, options")
    .eq("gestionnaire_id", gestionnaireId)
    .in("statut", ["brouillon", "a_valider", "planifie", "en_cours", "attente_confirmation"]);
  const utilise = ((versions ?? []) as { medias: { media_id: string }[]; options: Record<string, unknown> }[]).some(
    (v) => v.medias.some((m) => m.media_id === id) || v.options?.miniature_id === id
  );
  if (utilise) throw new ErreurMedia("Ce média est utilisé par une publication à venir : retirez-le d'abord de la publication.", 409);
  // + la copie JPEG envoyée à TikTok pour une photo PNG (si elle existe).
  const chemins = [media.chemin, ...Object.values(media.formats ?? {}).map((f) => f!.chemin), `${gestionnaireId}/formats/${id}/tiktok.jpg`];
  await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).remove(chemins);
  await supabase.from("medias_publication").delete().eq("id", id).eq("gestionnaire_id", gestionnaireId);
}

// URL signées (1 h) des aperçus : le format demandé s'il existe, sinon
// l'original.
export async function urlsApercu(
  supabase: SupabaseClient,
  medias: Pick<Media, "id" | "chemin" | "formats" | "type">[],
  format: FormatImage | "original" = "1:1"
): Promise<Record<string, string>> {
  const chemins = medias.map((m) => (m.type === "image" && format !== "original" && m.formats?.[format] ? m.formats[format]!.chemin : m.chemin));
  if (chemins.length === 0) return {};
  const { data } = await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).createSignedUrls(chemins, 60 * 60);
  const urls: Record<string, string> = {};
  (data ?? []).forEach((d, i) => {
    if (d.signedUrl) urls[medias[i].id] = d.signedUrl;
  });
  return urls;
}

// Toutes les URL utiles à l'éditeur : original et formats de chaque média.
export async function urlsCompletes(supabase: SupabaseClient, medias: Media[]): Promise<Record<string, Partial<Record<FormatImage | "original", string>>>> {
  const entrees: { id: string; cle: FormatImage | "original"; chemin: string }[] = [];
  for (const m of medias) {
    entrees.push({ id: m.id, cle: "original", chemin: m.chemin });
    for (const f of LISTE_FORMATS_IMAGE) if (m.formats?.[f]) entrees.push({ id: m.id, cle: f, chemin: m.formats[f]!.chemin });
  }
  if (entrees.length === 0) return {};
  const { data } = await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).createSignedUrls(entrees.map((e) => e.chemin), 60 * 60);
  const urls: Record<string, Partial<Record<FormatImage | "original", string>>> = {};
  (data ?? []).forEach((d, i) => {
    if (!d.signedUrl) return;
    const e = entrees[i];
    (urls[e.id] ??= {})[e.cle] = d.signedUrl;
  });
  return urls;
}
