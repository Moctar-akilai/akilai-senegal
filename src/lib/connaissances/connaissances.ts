import OpenAI from "openai";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { debiterCredits, lireTarifs, rembourserCredits, tarifPour } from "@/lib/credits/credits";
import {
  adresseSiteValide,
  decouperTexte,
  LIMITES_CONNAISSANCES,
  liensInternes,
  nettoyerTexte,
  texteDepuisHtml,
  tranchesIndexation,
  TYPES_DOCUMENT,
  TYPES_PHOTO,
  validerEtiquettes,
  type TypeSource,
} from "./connaissances-commun";

// ============================================================================
// Base de connaissances (migration 043), côté serveur : import (URL d'envoi
// signée), extraction du texte (PDF, DOCX, TXT, pages d'un site), découpage,
// embeddings OpenAI (text-embedding-3-small, 1536 dimensions) rangés dans
// connaissances_morceaux, recherche par la fonction rechercher_connaissances
// (filtrée par compte, service_role seulement). Tout passe par le bucket
// privé « connaissances » ({gestionnaire}/…) : aucun accès client direct.
// ============================================================================

export const BUCKET_CONNAISSANCES = "connaissances";
export const MODELE_EMBEDDING = "text-embedding-3-small";
export const ACTION_INDEXATION = "ia_indexation";
export const ACTION_RECHERCHE = "ia_recherche";

export class ErreurConnaissances extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurConnaissances";
  }
}

let client: OpenAI | null = null;
// Instancié au premier appel seulement (jamais au chargement du module).
function openai() {
  if (!client) client = new OpenAI();
  return client;
}

export type CalculEmbeddings = (textes: string[]) => Promise<number[][]>;

export const calculerEmbeddings: CalculEmbeddings = async (textes) => {
  const resultats: number[][] = [];
  for (let i = 0; i < textes.length; i += 96) {
    const lot = textes.slice(i, i + 96);
    const reponse = await openai().embeddings.create({ model: MODELE_EMBEDDING, input: lot });
    for (const d of reponse.data.sort((a, b) => a.index - b.index)) resultats.push(d.embedding);
  }
  return resultats;
};

function vecteur(v: number[]) {
  return `[${v.join(",")}]`;
}

// --- Limites -------------------------------------------------------------------

export type Utilisation = { documents: number; photos: number; caracteres: number };

export async function lireUtilisation(supabase: SupabaseClient, gestionnaireId: string): Promise<Utilisation> {
  const { data } = await supabase
    .from("connaissances_sources")
    .select("type, nb_caracteres, statut")
    .eq("gestionnaire_id", gestionnaireId)
    .limit(500);
  const lignes = (data as { type: TypeSource; nb_caracteres: number; statut: string }[] | null) ?? [];
  return {
    documents: lignes.filter((l) => l.type !== "photo").length,
    photos: lignes.filter((l) => l.type === "photo").length,
    caracteres: lignes.reduce((t, l) => t + (l.type === "photo" ? 0 : Number(l.nb_caracteres) || 0), 0),
  };
}

function lireTitre(v: unknown, defaut: string) {
  const t = typeof v === "string" ? v.trim() : "";
  return (t || defaut).slice(0, 120);
}

function nomPropre(v: unknown) {
  return typeof v === "string" ? v.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200) : null;
}

// --- Import de fichier -----------------------------------------------------------

export async function preparerImportConnaissance(
  supabase: SupabaseClient,
  gestionnaireId: string,
  demande: Record<string, unknown>
) {
  const type = demande.type === "photo" ? "photo" : "document";
  const typeMime = typeof demande.typeMime === "string" ? demande.typeMime : "";
  const taille = Number(demande.taille);
  const utilisation = await lireUtilisation(supabase, gestionnaireId);
  const etiquettes = validerEtiquettes(demande.etiquettes);
  if (!etiquettes) throw new ErreurConnaissances("Étiquettes : 10 au plus.");

  let extension: string;
  let description: string | null = null;
  if (type === "photo") {
    if (!TYPES_PHOTO[typeMime]) throw new ErreurConnaissances("Photo JPEG, PNG ou WebP seulement.");
    if (!(taille > 0 && taille <= LIMITES_CONNAISSANCES.octetsPhoto)) throw new ErreurConnaissances("Photo trop lourde : 5 Mo au plus.");
    if (utilisation.photos >= LIMITES_CONNAISSANCES.photos) throw new ErreurConnaissances(`Limite atteinte : ${LIMITES_CONNAISSANCES.photos} photos au plus.`);
    description = typeof demande.description === "string" ? demande.description.trim().slice(0, 1000) : "";
    if (!description) throw new ErreurConnaissances("La description de la photo est obligatoire : l'assistant s'en sert pour choisir la bonne photo.");
    if (typeof demande.titre !== "string" || !demande.titre.trim()) throw new ErreurConnaissances("Le titre de la photo est obligatoire.");
    extension = TYPES_PHOTO[typeMime].extension;
  } else {
    if (!TYPES_DOCUMENT[typeMime]) throw new ErreurConnaissances("Document PDF, DOCX ou TXT seulement.");
    if (!(taille > 0 && taille <= LIMITES_CONNAISSANCES.octetsDocument)) throw new ErreurConnaissances("Document trop lourd : 10 Mo au plus.");
    if (utilisation.documents >= LIMITES_CONNAISSANCES.documents) throw new ErreurConnaissances(`Limite atteinte : ${LIMITES_CONNAISSANCES.documents} documents et sites au plus.`);
    if (utilisation.caracteres >= LIMITES_CONNAISSANCES.caracteresTotal) throw new ErreurConnaissances("La base de connaissances est pleine : supprimez un document avant d'en ajouter un autre.");
    extension = TYPES_DOCUMENT[typeMime].extension;
  }

  const id = randomUUID();
  const chemin = `${gestionnaireId}/originaux/${id}.${extension}`;
  const { data, error } = await supabase.storage.from(BUCKET_CONNAISSANCES).createSignedUploadUrl(chemin);
  if (error || !data) throw new ErreurConnaissances("Préparation de l'envoi impossible.", 500);
  const nomFichier = nomPropre(demande.nomFichier);
  const { error: errInsert } = await supabase.from("connaissances_sources").insert({
    id,
    gestionnaire_id: gestionnaireId,
    type,
    titre: lireTitre(demande.titre, nomFichier?.replace(/\.[a-z0-9]+$/i, "") || "Document"),
    description,
    etiquettes,
    chemin,
    nom_fichier: nomFichier,
    type_mime: typeMime,
    taille_octets: Math.round(taille),
    statut: "en_attente",
  });
  if (errInsert) {
    console.error("[connaissances] Source non créée", { code: errInsert.code });
    throw new ErreurConnaissances("Préparation de l'envoi impossible.", 500);
  }
  return { id, bucket: BUCKET_CONNAISSANCES, chemin: data.path, jeton: data.token };
}

type Source = {
  id: string;
  gestionnaire_id: string;
  type: TypeSource;
  titre: string;
  chemin: string | null;
  type_mime: string | null;
  url_source: string | null;
  statut: string;
};

async function lireSource(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<Source> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw new ErreurConnaissances("Requête invalide.");
  const { data } = await supabase
    .from("connaissances_sources")
    .select("id, gestionnaire_id, type, titre, chemin, type_mime, url_source, statut")
    .eq("id", id)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (!data) throw new ErreurConnaissances("Élément introuvable.", 404);
  return data as Source;
}

async function marquer(supabase: SupabaseClient, id: string, maj: Record<string, unknown>) {
  await supabase.from("connaissances_sources").update({ ...maj, updated_at: new Date().toISOString() }).eq("id", id);
}

// Après l'envoi du fichier : photo → vérifiée et convertie en JPEG (envoyable
// sur WhatsApp, Messenger et Instagram) ; document → indexation lancée par
// l'appelant (after()).
export async function confirmerImportConnaissance(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const source = await lireSource(supabase, gestionnaireId, id);
  if (source.statut !== "en_attente" || !source.chemin) throw new ErreurConnaissances("Cet import est déjà traité.", 409);
  const { data: fichier, error } = await supabase.storage.from(BUCKET_CONNAISSANCES).download(source.chemin);
  if (error || !fichier) {
    await marquer(supabase, source.id, { statut: "erreur", erreur: "Fichier non reçu : recommencez l'import." });
    throw new ErreurConnaissances("Fichier non reçu : recommencez l'import.");
  }
  const contenu = Buffer.from(await fichier.arrayBuffer());
  if (source.type === "photo") {
    const sharp = (await import("sharp")).default;
    try {
      const image = sharp(contenu, { failOn: "error" }).rotate();
      const meta = await image.metadata();
      if (!meta.format || !["jpeg", "png", "webp"].includes(meta.format)) throw new Error("format");
      const jpeg = await image
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 85 })
        .toBuffer({ resolveWithObject: true });
      const cheminJpeg = `${gestionnaireId}/photos/${source.id}.jpg`;
      const { error: errUp } = await supabase.storage
        .from(BUCKET_CONNAISSANCES)
        .upload(cheminJpeg, jpeg.data, { contentType: "image/jpeg", upsert: true });
      if (errUp) throw new Error("stockage");
      if (cheminJpeg !== source.chemin) await supabase.storage.from(BUCKET_CONNAISSANCES).remove([source.chemin]);
      await marquer(supabase, source.id, {
        statut: "pret",
        chemin: cheminJpeg,
        type_mime: "image/jpeg",
        taille_octets: jpeg.data.length,
        largeur: jpeg.info.width,
        hauteur: jpeg.info.height,
        indexe_le: new Date().toISOString(),
        erreur: null,
      });
      return { type: "photo" as const, statut: "pret" as const };
    } catch {
      await supabase.storage.from(BUCKET_CONNAISSANCES).remove([source.chemin]);
      await marquer(supabase, source.id, { statut: "erreur", erreur: "Image illisible : choisissez une photo JPEG, PNG ou WebP." });
      throw new ErreurConnaissances("Image illisible : choisissez une photo JPEG, PNG ou WebP.");
    }
  }
  await marquer(supabase, source.id, { statut: "en_cours", erreur: null });
  return { type: "document" as const, statut: "en_cours" as const, contenu };
}

// --- Extraction du texte -----------------------------------------------------

export async function extraireTexte(contenu: Buffer, typeMime: string): Promise<string> {
  if (typeMime === "application/pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(contenu));
    const { text } = await extractText(pdf, { mergePages: true });
    return nettoyerTexte(text);
  }
  if (typeMime === TYPES_DOCUMENT_DOCX) {
    const mammoth = await import("mammoth");
    const { value } = await (mammoth.default ?? mammoth).extractRawText({ buffer: contenu });
    return nettoyerTexte(value);
  }
  return nettoyerTexte(new TextDecoder("utf-8").decode(contenu));
}
const TYPES_DOCUMENT_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// --- Lecture d'un site web ----------------------------------------------------------

// Refus des adresses internes (SSRF) : seules les adresses IP publiques sont lues.
export function ipPrivee(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")) return true;
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    return m ? ipPrivee(m[1]) : false;
  }
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

export type LecturePage = (url: URL) => Promise<{ html: string; url: URL } | null>;

const OCTETS_MAX_PAGE = 1_500_000;

export const lirePageWeb: LecturePage = async (depart) => {
  let url = depart;
  for (let saut = 0; saut < 4; saut++) {
    const adresses = await lookup(url.hostname, { all: true }).catch(() => []);
    if (adresses.length === 0 || adresses.some((a) => ipPrivee(a.address))) return null;
    const controle = new AbortController();
    const minuteur = setTimeout(() => controle.abort(), 10_000);
    try {
      const reponse = await fetch(url, {
        redirect: "manual",
        signal: controle.signal,
        headers: { "User-Agent": "AkilAI-Connaissances/1.0", Accept: "text/html" },
        cache: "no-store",
      });
      if (reponse.status >= 300 && reponse.status < 400) {
        const suivante = reponse.headers.get("location");
        const cible = suivante ? adresseSiteValide(new URL(suivante, url).toString()) : null;
        if (!cible) return null;
        url = cible;
        continue;
      }
      if (!reponse.ok || !(reponse.headers.get("content-type") ?? "").includes("text/html")) return null;
      const lecteur = reponse.body?.getReader();
      if (!lecteur) return null;
      const morceaux: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) break;
        total += value.length;
        if (total > OCTETS_MAX_PAGE) {
          await lecteur.cancel();
          break;
        }
        morceaux.push(value);
      }
      return { html: new TextDecoder("utf-8").decode(Buffer.concat(morceaux)), url };
    } catch {
      return null;
    } finally {
      clearTimeout(minuteur);
    }
  }
  return null;
};

// Page d'accueil puis pages principales (liens internes les plus courts).
export async function lireSite(depart: URL, lire: LecturePage = lirePageWeb, maxPages: number = LIMITES_CONNAISSANCES.pagesSite) {
  const accueil = await lire(depart);
  if (!accueil) throw new ErreurConnaissances("Ce site ne répond pas ou refuse la lecture. Vérifiez l'adresse.");
  const base = accueil.url;
  const pages: { url: string; titre: string | null; texte: string }[] = [];
  const premiere = texteDepuisHtml(accueil.html);
  if (premiere.texte.length > 80) pages.push({ url: base.toString(), titre: premiere.titre, texte: premiere.texte });
  const vues = new Set([base.toString()]);
  for (const lien of liensInternes(accueil.html, base)) {
    if (pages.length >= maxPages) break;
    if (vues.has(lien)) continue;
    vues.add(lien);
    const page = await lire(new URL(lien));
    if (!page || page.url.hostname !== base.hostname) continue;
    const { titre, texte } = texteDepuisHtml(page.html);
    if (texte.length > 80) pages.push({ url: page.url.toString(), titre, texte });
  }
  if (pages.length === 0) throw new ErreurConnaissances("Aucun texte lisible sur ce site (site entièrement en images ou en JavaScript ?).");
  return { titre: premiere.titre, pages };
}

export async function ajouterSite(supabase: SupabaseClient, gestionnaireId: string, demande: Record<string, unknown>) {
  const url = adresseSiteValide(typeof demande.url === "string" ? demande.url : "");
  if (!url) throw new ErreurConnaissances("Adresse de site invalide (exemple : https://www.votre-entreprise.sn).");
  const utilisation = await lireUtilisation(supabase, gestionnaireId);
  if (utilisation.documents >= LIMITES_CONNAISSANCES.documents) throw new ErreurConnaissances(`Limite atteinte : ${LIMITES_CONNAISSANCES.documents} documents et sites au plus.`);
  if (utilisation.caracteres >= LIMITES_CONNAISSANCES.caracteresTotal) throw new ErreurConnaissances("La base de connaissances est pleine : supprimez un document avant d'en ajouter un autre.");
  const etiquettes = validerEtiquettes(demande.etiquettes);
  if (!etiquettes) throw new ErreurConnaissances("Étiquettes : 10 au plus.");
  const id = randomUUID();
  const { error } = await supabase.from("connaissances_sources").insert({
    id,
    gestionnaire_id: gestionnaireId,
    type: "site",
    titre: lireTitre(demande.titre, url.hostname.replace(/^www\./, "")),
    etiquettes,
    url_source: url.toString(),
    statut: "en_cours",
  });
  if (error) throw new ErreurConnaissances("Ajout du site impossible.", 500);
  return { id, url };
}

// --- Indexation ---------------------------------------------------------------

export type DependancesIndexation = { embeddings?: CalculEmbeddings; lire?: LecturePage };

// Extraction, découpage, embeddings et enregistrement des passages. Les
// crédits sont débités avant l'appel à OpenAI (tranche de 20 000 caractères)
// et rendus en cas d'échec. Une erreur passe la source en « erreur » avec
// un message clair.
export async function indexerSource(
  supabase: SupabaseClient,
  gestionnaireId: string,
  sourceId: string,
  entree: { contenu?: Buffer } = {},
  deps: DependancesIndexation = {}
) {
  let source: Source;
  try {
    source = await lireSource(supabase, gestionnaireId, sourceId);
  } catch {
    return;
  }
  let debite = false;
  try {
    let passages: { contenu: string; url_page: string | null }[] = [];
    let caracteres = 0;
    if (source.type === "site") {
      const site = await lireSite(new URL(source.url_source ?? ""), deps.lire);
      let restant = LIMITES_CONNAISSANCES.caracteresDocument;
      for (const page of site.pages) {
        const texte = page.texte.slice(0, restant);
        restant -= texte.length;
        caracteres += texte.length;
        const entete = page.titre ? `${page.titre}\n` : "";
        passages.push(...decouperTexte(texte).map((c) => ({ contenu: `${entete}${c}`.slice(0, 4000), url_page: page.url })));
        if (restant <= 0) break;
      }
      await marquer(supabase, source.id, { pages: site.pages.map((p) => ({ url: p.url, titre: p.titre })) });
    } else {
      let contenu = entree.contenu;
      if (!contenu) {
        const { data } = await supabase.storage.from(BUCKET_CONNAISSANCES).download(source.chemin ?? "");
        if (!data) throw new ErreurConnaissances("Fichier introuvable : recommencez l'import.");
        contenu = Buffer.from(await data.arrayBuffer());
      }
      let texte: string;
      try {
        texte = await extraireTexte(contenu, source.type_mime ?? "text/plain");
      } catch {
        throw new ErreurConnaissances("Document illisible (fichier protégé ou abîmé ?).");
      }
      if (texte.length < 20) throw new ErreurConnaissances("Aucun texte trouvé dans ce document (document scanné en image ?).");
      if (texte.length > LIMITES_CONNAISSANCES.caracteresDocument) {
        throw new ErreurConnaissances(`Document trop long : ${Math.round(texte.length / 1000)} 000 caractères, ${LIMITES_CONNAISSANCES.caracteresDocument / 1000} 000 au plus. Découpez-le.`);
      }
      caracteres = texte.length;
      passages = decouperTexte(texte).map((c) => ({ contenu: c, url_page: null }));
    }
    const utilisation = await lireUtilisation(supabase, gestionnaireId);
    if (utilisation.caracteres + caracteres > LIMITES_CONNAISSANCES.caracteresTotal) {
      throw new ErreurConnaissances("La base de connaissances serait trop grande : supprimez un document avant d'ajouter celui-ci.");
    }
    if (passages.length === 0) throw new ErreurConnaissances("Aucun texte à indexer.");

    const tarif = tarifPour(await lireTarifs(supabase, ACTION_INDEXATION), null, "*");
    const montant = tarif ? Math.round(Number(tarif.credits) * tranchesIndexation(caracteres) * 100) / 100 : 0;
    const debit = await debiterCredits(supabase, {
      gestionnaireId,
      montant,
      motif: `Indexation : ${source.titre}`.slice(0, 300),
      module: "ia",
      action: ACTION_INDEXATION,
      referenceType: ACTION_INDEXATION,
      referenceId: source.id,
    });
    if (!debit.autorise) throw new ErreurConnaissances(debit.message ?? "Solde de crédits insuffisant.");
    debite = montant > 0;

    const vecteurs = await (deps.embeddings ?? calculerEmbeddings)(passages.map((p) => p.contenu));
    await supabase.from("connaissances_morceaux").delete().eq("source_id", source.id).eq("gestionnaire_id", gestionnaireId);
    for (let i = 0; i < passages.length; i += 100) {
      const { error } = await supabase.from("connaissances_morceaux").insert(
        passages.slice(i, i + 100).map((p, j) => ({
          source_id: source.id,
          gestionnaire_id: gestionnaireId,
          position: i + j,
          contenu: p.contenu,
          url_page: p.url_page,
          embedding: vecteur(vecteurs[i + j]),
        }))
      );
      if (error) throw new Error(`insertion ${error.code}`);
    }
    await marquer(supabase, source.id, {
      statut: "pret",
      erreur: null,
      nb_caracteres: caracteres,
      nb_morceaux: passages.length,
      credits: montant,
      indexe_le: new Date().toISOString(),
    });
    console.info("[connaissances] Source indexée", { source: source.id, morceaux: passages.length });
  } catch (erreur) {
    const message = erreur instanceof ErreurConnaissances ? erreur.message : "Indexation impossible pour le moment. Supprimez puis réessayez.";
    if (!(erreur instanceof ErreurConnaissances)) console.error("[connaissances] Indexation en échec", { source: source.id, erreur: (erreur as Error)?.message?.slice(0, 120) });
    await supabase.from("connaissances_morceaux").delete().eq("source_id", source.id).eq("gestionnaire_id", gestionnaireId);
    if (debite) {
      await rembourserCredits(supabase, { gestionnaireId, referenceType: ACTION_INDEXATION, referenceId: source.id, motif: "Indexation en échec : crédits rendus" });
    }
    await marquer(supabase, source.id, { statut: "erreur", erreur: message.slice(0, 500), nb_morceaux: 0 });
  }
}

// --- Suppression -----------------------------------------------------------------

// Désindexation immédiate (passages supprimés en cascade) et fichier effacé.
export async function supprimerSource(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const source = await lireSource(supabase, gestionnaireId, id);
  await supabase.from("connaissances_morceaux").delete().eq("source_id", source.id).eq("gestionnaire_id", gestionnaireId);
  const { error } = await supabase.from("connaissances_sources").delete().eq("id", source.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurConnaissances("Suppression impossible pour le moment.", 500);
  if (source.chemin) await supabase.storage.from(BUCKET_CONNAISSANCES).remove([source.chemin]);
}

export async function modifierSource(supabase: SupabaseClient, gestionnaireId: string, demande: Record<string, unknown>) {
  const source = await lireSource(supabase, gestionnaireId, demande.id);
  const titre = typeof demande.titre === "string" ? demande.titre.trim() : "";
  if (!titre || titre.length > 120) throw new ErreurConnaissances("Titre obligatoire (120 caractères au plus).");
  const etiquettes = validerEtiquettes(demande.etiquettes);
  if (!etiquettes) throw new ErreurConnaissances("Étiquettes : 10 au plus.");
  const maj: Record<string, unknown> = { titre, etiquettes };
  if (source.type === "photo") {
    const description = typeof demande.description === "string" ? demande.description.trim() : "";
    if (!description || description.length > 1000) throw new ErreurConnaissances("La description de la photo est obligatoire (1000 caractères au plus).");
    maj.description = description;
  }
  await marquer(supabase, source.id, maj);
}

// --- Aperçu -----------------------------------------------------------------------

export async function apercuSource(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const source = await lireSource(supabase, gestionnaireId, id);
  let url: string | null = null;
  if (source.chemin && source.statut !== "en_attente") {
    const { data } = await supabase.storage.from(BUCKET_CONNAISSANCES).createSignedUrl(source.chemin, 3600);
    url = data?.signedUrl ?? null;
  }
  let texte = "";
  if (source.type !== "photo") {
    const { data } = await supabase
      .from("connaissances_morceaux")
      .select("contenu, url_page")
      .eq("source_id", source.id)
      .eq("gestionnaire_id", gestionnaireId)
      .order("position", { ascending: true })
      .limit(4);
    texte = ((data as { contenu: string }[] | null) ?? []).map((m) => m.contenu).join("\n\n").slice(0, 4000);
  }
  return { url, texte };
}

// --- Recherche ------------------------------------------------------------------------

export type Passage = { source_id: string; titre: string; url_page: string | null; contenu: string; similarite: number };

export type DependancesRecherche = { embeddings?: CalculEmbeddings };

// Passages les plus proches d'une question. Coût : tarif ia_recherche par
// question (mode mesure : jamais bloquant). Aucune base → aucun appel.
export async function rechercherConnaissances(
  supabase: SupabaseClient,
  gestionnaireId: string,
  question: string,
  deps: DependancesRecherche = {}
): Promise<{ passages: Passage[]; credits: number }> {
  const q = question.trim().slice(0, 1000);
  if (!q) return { passages: [], credits: 0 };
  const { count } = await supabase
    .from("connaissances_sources")
    .select("id", { count: "exact", head: true })
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", "pret")
    .neq("type", "photo");
  if (!count) return { passages: [], credits: 0 };

  const tarif = tarifPour(await lireTarifs(supabase, ACTION_RECHERCHE), null, "*");
  const montant = tarif ? Number(tarif.credits) : 0;
  const reference = randomUUID();
  const debit = await debiterCredits(supabase, {
    gestionnaireId,
    montant,
    motif: "Recherche dans la base de connaissances",
    module: "ia",
    action: ACTION_RECHERCHE,
    referenceType: ACTION_RECHERCHE,
    referenceId: reference,
  });
  if (!debit.autorise) throw new ErreurConnaissances(debit.message ?? "Solde de crédits insuffisant.", 402);
  try {
    const [embedding] = await (deps.embeddings ?? calculerEmbeddings)([q]);
    const { data, error } = await supabase.rpc("rechercher_connaissances", {
      p_gestionnaire: gestionnaireId,
      p_embedding: vecteur(embedding),
      p_nombre: 5,
      p_seuil: 0.3,
    });
    if (error) throw new Error(error.code ?? "rpc");
    return { passages: ((data as Passage[] | null) ?? []).map((p) => ({ ...p, similarite: Number(p.similarite) })), credits: montant };
  } catch (erreur) {
    console.error("[connaissances] Recherche impossible", { erreur: (erreur as Error)?.message?.slice(0, 80) });
    await rembourserCredits(supabase, { gestionnaireId, referenceType: ACTION_RECHERCHE, referenceId: reference, motif: "Recherche en échec : crédits rendus" });
    throw new ErreurConnaissances("La recherche n'est pas disponible pour le moment.", 502);
  }
}

// --- Photos -------------------------------------------------------------------------

export type PhotoCatalogue = { id: string; titre: string; description: string; etiquettes: string[]; chemin: string };

export async function lirePhotosPretes(supabase: SupabaseClient, gestionnaireId: string): Promise<PhotoCatalogue[]> {
  const { data } = await supabase
    .from("connaissances_sources")
    .select("id, titre, description, etiquettes, chemin")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("type", "photo")
    .eq("statut", "pret")
    .order("created_at", { ascending: true })
    .limit(LIMITES_CONNAISSANCES.photos);
  return ((data as PhotoCatalogue[] | null) ?? []).filter((p) => p.chemin);
}

// Copie de la photo dans les médias de la conversation (l'historique reste
// lisible même si la photo est supprimée ensuite) puis URL signée 1 h pour
// le fournisseur (Twilio ou Meta).
export async function preparerPhotoPourEnvoi(supabase: SupabaseClient, gestionnaireId: string, conversationId: string, photo: PhotoCatalogue) {
  const chemin = `${gestionnaireId}/sortants/${conversationId}/${randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(BUCKET_CONNAISSANCES).copy(photo.chemin, chemin, { destinationBucket: "medias-messages" });
  if (error) throw new Error(`copie ${error.message?.slice(0, 60)}`);
  const { data } = await supabase.storage.from("medias-messages").createSignedUrl(chemin, 3600);
  if (!data?.signedUrl) throw new Error("url signée");
  return { chemin, url: data.signedUrl, type: "image" as const, typeMime: "image/jpeg", nomFichier: `${photo.titre.slice(0, 60)}.jpg` };
}

// --- « Tester une question » ----------------------------------------------------

export const CONSIGNE_REPONSE_FONDEE =
  "Tu es l'assistant d'une entreprise. Réponds à la question du contact UNIQUEMENT avec les passages fournis (extraits de la base de connaissances de l'entreprise). N'invente ni prix, ni chiffre, ni condition. Si les passages ne répondent pas, dis simplement que tu n'as pas cette information et propose de transmettre la question à l'équipe. Réponse courte, adaptée à une messagerie, dans la langue de la question.";

export type RepondreAvecPassages = (question: string, passages: Passage[]) => Promise<string>;

const repondreOpenAi: RepondreAvecPassages = async (question, passages) => {
  const contexte = passages.length
    ? passages.map((p, i) => `[${i + 1}] ${p.titre}\n${p.contenu}`).join("\n\n")
    : "(aucun passage trouvé)";
  const r = await openai().chat.completions.create({
    model: "gpt-4o",
    temperature: 0.2,
    max_tokens: 400,
    messages: [
      { role: "system", content: CONSIGNE_REPONSE_FONDEE },
      { role: "user", content: `Passages :\n${contexte}\n\nQuestion du contact : ${question}` },
    ],
  });
  return r.choices[0]?.message?.content?.trim() ?? "";
};

// Test depuis le dashboard : mêmes passages et même règle que l'assistant.
export async function testerQuestion(
  supabase: SupabaseClient,
  gestionnaireId: string,
  question: unknown,
  deps: DependancesRecherche & { repondre?: RepondreAvecPassages } = {}
) {
  const q = typeof question === "string" ? question.trim() : "";
  if (q.length < 3) throw new ErreurConnaissances("Écrivez une question.");
  if (q.length > 500) throw new ErreurConnaissances("Question : 500 caractères au plus.");
  const { passages, credits } = await rechercherConnaissances(supabase, gestionnaireId, q, deps);
  let reponse: string;
  try {
    reponse = await (deps.repondre ?? repondreOpenAi)(q, passages);
  } catch {
    throw new ErreurConnaissances("Le service d'IA ne répond pas pour le moment. Réessayez dans un instant.", 502);
  }
  return {
    reponse,
    passages: passages.map((p) => ({ titre: p.titre, url_page: p.url_page, contenu: p.contenu.slice(0, 1200), similarite: Math.round(p.similarite * 100) })),
    credits,
  };
}
