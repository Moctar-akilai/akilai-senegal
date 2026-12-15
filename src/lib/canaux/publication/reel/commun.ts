import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, cleMaitresse, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { BUCKET_MEDIAS_PUBLICATION, COLONNES_MEDIA, type Media } from "@/lib/publication/medias";
import { ErreurCompte, jetonValide, lireComptePublication, marquerCompteAReconnecter, type ComptePublication } from "@/lib/publication/comptes/comptes";
import type { ErreurTraduite } from "./erreurs";
import { delaiAvantNouveauQuotaMs } from "./quotas";
import type { Requete } from "@/lib/publication/comptes/http";
import { urlApplication } from "@/lib/assistant/notification-equipe";
import type { ChoixMedia, ContexteConnecteur, FormatImage, Reseau, ResultatPublication, VersionAPublier } from "../types";

// ============================================================================
// Outils communs des vrais connecteurs de publication (phase 2b).
//
// Envoi des vidéos par morceaux réparti sur plusieurs passages du
// planificateur (fonction Vercel limitée à 60 s) : l'état de chaque envoi est
// gardé dans envois_media (adresse d'envoi chiffrée, morceaux déjà envoyés),
// chaque passage lit les octets suivants dans Supabase Storage (requête
// « Range ») et les envoie, jusqu'à la fin de son budget de temps.
// ============================================================================

export const MO = 1024 * 1024;

// Marge gardée avant la fin du budget avant d'entamer un nouveau morceau.
export const MARGE_MORCEAU_MS = 12_000;

export function resteDuTemps(ctx: ContexteConnecteur, marge = MARGE_MORCEAU_MS) {
  return ctx.finPassage - (ctx.horloge ?? ctx.maintenant)() > marge;
}

export function continuer(reprendreDansMs: number, message: string | null = null): ResultatPublication {
  return { ok: "continuer", reprendreDansMs: Math.max(5_000, Math.round(reprendreDansMs)), message };
}

export function refus(code: string, message: string, definitif = true): ResultatPublication {
  return { ok: false, code, message, definitif };
}

// Résultat d'une erreur de plateforme traduite : compte marqué « à
// reconnecter » si l'autorisation n'est plus valable ; quota : report au
// lendemain.
export async function resultatErreur(ctx: ContexteConnecteur, compte: ComptePublication, t: ErreurTraduite): Promise<ResultatPublication> {
  if (t.reconnecter) await marquerCompteAReconnecter(ctx.supabase, compte, t.message);
  if (t.quota) return continuer(delaiAvantNouveauQuotaMs(new Date(ctx.maintenant())), t.message);
  return refus(t.code, t.message, t.definitif);
}

export function exigerContexte(ctx: ContexteConnecteur | undefined): ContexteConnecteur {
  if (!ctx) throw new Error("Contexte du connecteur manquant.");
  return ctx;
}

// --- Compte et jeton -------------------------------------------------------------

export type CompteEtJeton = { compte: ComptePublication; jeton: string };

// Compte choisi pour la version et jeton valide, ou refus traduit.
export async function compteDeLaVersion(
  ctx: ContexteConnecteur,
  version: Pick<VersionAPublier, "gestionnaireId" | "channelAccountId">,
  reseau: Reseau,
  libelle: string
): Promise<CompteEtJeton | ResultatPublication> {
  if (!version.channelAccountId) return refus("compte_manquant", `Choisissez le compte ${libelle} sur lequel publier.`);
  let compte: ComptePublication | null;
  try {
    compte = await lireComptePublication(ctx.supabase, version.gestionnaireId, version.channelAccountId);
  } catch {
    return refus("lecture_compte", "Lecture du compte impossible.", false);
  }
  if (!compte || compte.canal !== reseau) return refus("compte_introuvable", `Le compte ${libelle} choisi n'est plus connecté : choisissez-en un autre ou reconnectez-le dans les Paramètres.`);
  try {
    return { compte, jeton: await jetonValide(ctx.supabase, compte, { requete: ctx.requete, maintenant: ctx.maintenant }) };
  } catch (e) {
    if (e instanceof ErreurCompte) return refus(e.code === "a_reconnecter" ? "a_reconnecter" : "compte_indisponible", e.message, e.code === "a_reconnecter");
    return refus("compte_indisponible", `${libelle} ne répond pas pour le moment.`, false);
  }
}

export function estResultat(x: CompteEtJeton | ResultatPublication): x is ResultatPublication {
  return "ok" in x;
}

// --- Fichiers des médias ------------------------------------------------------------

export type FichierMedia = {
  mediaId: string;
  type: "image" | "video";
  chemin: string;
  typeMime: string;
  taille: number | null;
};

export async function fichiersDeLaVersion(supabase: SupabaseClient, gestionnaireId: string, choix: ChoixMedia[]): Promise<FichierMedia[]> {
  if (choix.length === 0) return [];
  const ids = [...new Set(choix.map((c) => c.media_id))];
  const { data } = await supabase.from("medias_publication").select(COLONNES_MEDIA).eq("gestionnaire_id", gestionnaireId).eq("statut", "pret").in("id", ids);
  const parId = new Map(((data ?? []) as Media[]).map((m) => [m.id, m]));
  return choix.map((c) => {
    const m = parId.get(c.media_id);
    if (!m) throw new ErreurMediaManquant();
    return fichierDuMedia(m, c.format);
  });
}

export class ErreurMediaManquant extends Error {
  constructor() {
    super("Un média choisi n'est plus dans la bibliothèque.");
    this.name = "ErreurMediaManquant";
  }
}

export function fichierDuMedia(m: Media, format: string): FichierMedia {
  if (m.type === "image" && format !== "original") {
    const f = m.formats?.[format as FormatImage];
    if (f) return { mediaId: m.id, type: "image", chemin: f.chemin, typeMime: "image/jpeg", taille: null };
  }
  return { mediaId: m.id, type: m.type, chemin: m.chemin, typeMime: m.type_mime, taille: m.taille_octets };
}

export async function lireMedia(supabase: SupabaseClient, gestionnaireId: string, id: string): Promise<Media | null> {
  const { data } = await supabase.from("medias_publication").select(COLONNES_MEDIA).eq("gestionnaire_id", gestionnaireId).eq("id", id).maybeSingle();
  return data as Media | null;
}

// Fichier entier (photos, miniatures : quelques Mo au plus).
export async function telechargerEntier(supabase: SupabaseClient, chemin: string): Promise<Buffer> {
  const { data, error } = await supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).download(chemin);
  if (error || !data) throw new Error("Lecture du média impossible.");
  return Buffer.from(await data.arrayBuffer());
}

// Lecture d'une plage d'octets [debut, fin] (incluse) dans Supabase Storage.
// Si le stockage ignore « Range » (réponse 200), le fichier entier est lu
// puis découpé (bibliothèque limitée à 50 Mo par fichier).
export class LecteurMorceaux {
  private url: string | null = null;
  private entier: Buffer | null = null;
  constructor(
    private supabase: SupabaseClient,
    private chemin: string,
    private requete: Requete = (u, i) => fetch(u, i)
  ) {}

  async lire(debut: number, fin: number): Promise<Buffer> {
    if (this.entier) return this.entier.subarray(debut, fin + 1);
    if (!this.url) {
      const { data, error } = await this.supabase.storage.from(BUCKET_MEDIAS_PUBLICATION).createSignedUrl(this.chemin, 15 * 60);
      if (error || !data?.signedUrl) throw new Error("Adresse du média impossible à créer.");
      this.url = data.signedUrl;
    }
    const reponse = await this.requete(this.url, { headers: { Range: `bytes=${debut}-${fin}` } });
    if (reponse.status === 206) return Buffer.from(await reponse.arrayBuffer());
    if (reponse.status === 200) {
      this.entier = Buffer.from(await reponse.arrayBuffer());
      return this.entier.subarray(debut, fin + 1);
    }
    throw new Error(`Lecture du média impossible (${reponse.status}).`);
  }
}

// --- État des envois par morceaux (envois_media) ----------------------------------

export type EnvoiMedia<E> = {
  id: string;
  statut: "en_cours" | "envoye" | "pret" | "echec";
  taille: number;
  octetsEnvoyes: number;
  etat: E;
  identifiantExterne: string | null;
  passages: number;
  creeLe: string;
};

type LigneEnvoi = {
  id: string;
  statut: EnvoiMedia<unknown>["statut"];
  taille_octets: number;
  octets_envoyes: number;
  etat_chiffre: string | null;
  identifiant_externe: string | null;
  passages: number;
  created_at: string;
};

export async function lireEnvoi<E>(supabase: SupabaseClient, versionId: string, mediaId: string): Promise<EnvoiMedia<E> | null> {
  const { data } = await supabase
    .from("envois_media")
    .select("id, statut, taille_octets, octets_envoyes, etat_chiffre, identifiant_externe, passages, created_at")
    .eq("version_id", versionId)
    .eq("media_id", mediaId)
    .maybeSingle();
  const l = data as LigneEnvoi | null;
  if (!l) return null;
  return {
    id: l.id,
    statut: l.statut,
    taille: Number(l.taille_octets),
    octetsEnvoyes: Number(l.octets_envoyes),
    etat: (l.etat_chiffre ? JSON.parse(dechiffrerCleApi(l.etat_chiffre)) : {}) as E,
    identifiantExterne: l.identifiant_externe,
    passages: l.passages,
    creeLe: l.created_at,
  };
}

export async function creerEnvoi<E>(
  supabase: SupabaseClient,
  version: Pick<VersionAPublier, "id" | "gestionnaireId">,
  reseau: "linkedin" | "tiktok" | "youtube",
  mediaId: string,
  taille: number,
  etat: E,
  identifiantExterne: string | null
): Promise<EnvoiMedia<E>> {
  const { data, error } = await supabase
    .from("envois_media")
    .insert({
      version_id: version.id,
      gestionnaire_id: version.gestionnaireId,
      media_id: mediaId,
      reseau,
      statut: "en_cours",
      taille_octets: taille,
      octets_envoyes: 0,
      etat_chiffre: chiffrerCleApi(JSON.stringify(etat)),
      identifiant_externe: identifiantExterne,
      passages: 1,
    })
    .select("id, created_at")
    .single();
  if (error || !data) throw new Error("Enregistrement de l'envoi impossible.");
  const l = data as { id: string; created_at: string };
  return { id: l.id, statut: "en_cours", taille, octetsEnvoyes: 0, etat, identifiantExterne, passages: 1, creeLe: l.created_at };
}

export async function majEnvoi<E>(supabase: SupabaseClient, envoi: EnvoiMedia<E>, maj: Partial<Pick<EnvoiMedia<E>, "statut" | "octetsEnvoyes" | "etat" | "identifiantExterne">> & { erreur?: string | null }) {
  Object.assign(envoi, maj);
  const ligne: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (maj.statut) ligne.statut = maj.statut;
  if (maj.octetsEnvoyes !== undefined) ligne.octets_envoyes = maj.octetsEnvoyes;
  if (maj.etat !== undefined) ligne.etat_chiffre = chiffrerCleApi(JSON.stringify(maj.etat));
  if (maj.identifiantExterne !== undefined) ligne.identifiant_externe = maj.identifiantExterne;
  if (maj.erreur !== undefined) ligne.erreur = maj.erreur?.slice(0, 500) ?? null;
  const { error } = await supabase.from("envois_media").update(ligne).eq("id", envoi.id);
  if (error) throw new Error("Mise à jour de l'envoi impossible.");
}

export async function compterPassage(supabase: SupabaseClient, envoi: EnvoiMedia<unknown>) {
  envoi.passages += 1;
  await supabase.from("envois_media").update({ passages: envoi.passages, updated_at: new Date().toISOString() }).eq("id", envoi.id);
}

export async function supprimerEnvoi(supabase: SupabaseClient, envoiId: string) {
  await supabase.from("envois_media").delete().eq("id", envoiId);
}

// Découpe d'un fichier en morceaux de taille fixe (dernier morceau : le reste).
export function decouper(taille: number, morceau: number, dernierAbsorbe = false): { debut: number; fin: number }[] {
  if (taille <= 0) return [];
  const n = dernierAbsorbe ? Math.max(1, Math.floor(taille / morceau)) : Math.ceil(taille / morceau);
  const parts: { debut: number; fin: number }[] = [];
  for (let i = 0; i < n; i++) {
    const debut = i * morceau;
    const fin = i === n - 1 ? taille - 1 : debut + morceau - 1;
    parts.push({ debut, fin });
  }
  return parts;
}

// --- Adresse publique temporaire d'un média (TikTok PULL_FROM_URL) --------------

const DUREE_URL_MEDIA_MS = 60 * 60 * 1000;

function signerMedia(payload: string) {
  return createHmac("sha256", cleMaitresse()).update(`media-publication:${payload}`).digest("base64url");
}

// https://app.akilai.sn/api/publication/media/<jeton> : préfixe d'URL à
// vérifier chez TikTok (propriété du domaine). Valable 1 h.
export function urlMediaTemporaire(fichier: Pick<FichierMedia, "chemin" | "typeMime">, maintenant = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ c: fichier.chemin, t: fichier.typeMime, exp: maintenant + DUREE_URL_MEDIA_MS })).toString("base64url");
  return `${urlApplication()}/api/publication/media/${payload}.${signerMedia(payload)}`;
}

export function lireJetonMedia(jeton: string, maintenant = Date.now()): { chemin: string; typeMime: string } | null {
  const [payload, signature] = jeton.split(".");
  if (!payload || !signature) return null;
  const attendu = Buffer.from(signerMedia(payload));
  const fourni = Buffer.from(signature);
  if (attendu.length !== fourni.length || !timingSafeEqual(attendu, fourni)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { c?: unknown; t?: unknown; exp?: unknown };
    if (typeof p.c !== "string" || typeof p.t !== "string" || typeof p.exp !== "number" || p.exp < maintenant) return null;
    // Seuls les fichiers de la médiathèque : {gestionnaire}/originaux|formats/…
    if (!/^[0-9a-f-]{36}\/(originaux|formats)\/[\w./-]+$/.test(p.c) || p.c.includes("..")) return null;
    return { chemin: p.c, typeMime: p.t };
  } catch {
    return null;
  }
}
