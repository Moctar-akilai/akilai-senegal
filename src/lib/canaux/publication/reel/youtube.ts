import { texteFinal } from "@/lib/publication/regles";
import { appelJson, codeErreur, ErreurApi, requeteParDefaut } from "@/lib/publication/comptes/http";
import { capacitesPublication } from "../capacites";
import type { ConnecteurPublication, ContexteConnecteur, MediaPublication, ResultatPublication, VersionAPublier } from "../types";
import {
  compteDeLaVersion,
  compterPassage,
  continuer,
  creerEnvoi,
  ErreurMediaManquant,
  estResultat,
  exigerContexte,
  fichierDuMedia,
  fichiersDeLaVersion,
  LecteurMorceaux,
  lireEnvoi,
  lireMedia,
  majEnvoi,
  MO,
  refus,
  resteDuTemps,
  resultatErreur,
  supprimerEnvoi,
  telechargerEntier,
  type EnvoiMedia,
  type FichierMedia,
} from "./commun";
import { traduireErreurMiniature, traduireErreurYoutube } from "./erreurs";
import { consommerQuota, COUT_YOUTUBE, delaiAvantNouveauQuotaMs, MESSAGE_QUOTA_YOUTUBE } from "./quotas";

// ============================================================================
// Connecteur YouTube réel (YouTube Data API v3, projet Google Cloud séparé
// « AkilAI YouTube »).
//
// Envoi À L'AVANCE (voir avance.ts) avec publication programmée native :
// vidéo « publique » prévue dans le futur → envoyée en privé avec publishAt,
// YouTube la publie lui-même à l'heure. Envoi « resumable » par morceaux de
// 8 Mio répartis sur plusieurs passages (l'adresse de session reste valable
// plusieurs jours) ; miniature ensuite (vidéo classique seulement). La
// version passe « publiée » à l'heure prévue.
//
// Quotas : 1 envoi de vidéo (compteur à part, 100 par jour par défaut),
// miniature 50 unités, statistiques 1 unité ; quota atteint → report au
// lendemain, sans échec.
// ============================================================================

const LIBELLE = "YouTube";
export const MORCEAU_YOUTUBE = 8 * MO;
// publishAt n'est utilisé que si l'heure prévue est assez loin.
const MARGE_PUBLISH_AT_MS = 5 * 60 * 1000;

type EtatVideo = { session: string; publishAt: string | null; miniature: "a_faire" | "faite" | "aucune"; avertissement: string | null };

export function metadonneesYoutube(version: Pick<VersionAPublier, "texte" | "hashtags" | "options">, prevueLe: string | null, maintenant: number) {
  const o = version.options;
  const confidentialite = typeof o.confidentialite === "string" && ["public", "unlisted", "private"].includes(o.confidentialite) ? o.confidentialite : "public";
  const prevue = prevueLe ? new Date(prevueLe).getTime() : 0;
  const programmee = confidentialite === "public" && prevue - maintenant > MARGE_PUBLISH_AT_MS;
  const tags = Array.isArray(o.tags) ? o.tags.filter((t): t is string => typeof t === "string").slice(0, 30) : undefined;
  return {
    snippet: {
      title: (typeof o.titre === "string" ? o.titre : "").trim().slice(0, 100),
      description: texteFinal(version.texte, version.hashtags),
      ...(tags && tags.length > 0 ? { tags } : {}),
      categoryId: "22",
    },
    status: {
      privacyStatus: programmee ? "private" : confidentialite,
      ...(programmee ? { publishAt: new Date(prevue).toISOString() } : {}),
      selfDeclaredMadeForKids: o.pour_enfants === true,
      embeddable: true,
    },
  };
}

// Lit l'état d'un envoi « resumable » : octets reçus, ou identifiant final.
async function etatSession(ctx: ContexteConnecteur, jeton: string, envoi: EnvoiMedia<EtatVideo>): Promise<{ recus: number } | { videoId: string } | "expiree"> {
  const requete = ctx.requete ?? requeteParDefaut;
  const reponse = await requete(envoi.etat.session, {
    method: "PUT",
    headers: { Authorization: `Bearer ${jeton}`, "Content-Range": `bytes */${envoi.taille}` },
  });
  return lireReponseEnvoi(reponse);
}

async function lireReponseEnvoi(reponse: Response): Promise<{ recus: number } | { videoId: string } | "expiree"> {
  if (reponse.status === 308) {
    const plage = reponse.headers.get("range");
    const m = plage?.match(/bytes=0-(\d+)/);
    return { recus: m ? Number(m[1]) + 1 : 0 };
  }
  if (reponse.status === 200 || reponse.status === 201) {
    const corps = (await reponse.json().catch(() => null)) as { id?: string } | null;
    if (!corps?.id) throw new ErreurApi("youtube", 502, "sans_identifiant", null);
    return { videoId: corps.id };
  }
  if (reponse.status === 404 || reponse.status === 410) return "expiree";
  const corps = await reponse.json().catch(() => null);
  const { code, detail } = codeErreur(corps);
  throw new ErreurApi("youtube", reponse.status, code, detail);
}

async function demarrerEnvoi(ctx: ContexteConnecteur, jeton: string, version: VersionAPublier, fichier: FichierMedia): Promise<EnvoiMedia<EtatVideo> | ResultatPublication> {
  if (!(await consommerQuota(ctx.supabase, "envois_video", 1, new Date(ctx.maintenant())))) {
    return continuer(delaiAvantNouveauQuotaMs(new Date(ctx.maintenant())), MESSAGE_QUOTA_YOUTUBE);
  }
  const meta = metadonneesYoutube(version, ctx.prevueLe, ctx.maintenant());
  const { reponse } = await appelJson(
    "youtube",
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jeton}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(fichier.taille),
        "X-Upload-Content-Type": fichier.typeMime,
      },
      body: JSON.stringify(meta),
    },
    ctx.requete
  );
  const session = reponse.headers.get("location");
  if (!session) throw new ErreurApi("youtube", 502, "sans_session", null);
  const miniature = version.format === "video" && typeof version.options.miniature_id === "string" && version.options.miniature_id ? "a_faire" : "aucune";
  return creerEnvoi<EtatVideo>(ctx.supabase, version, "youtube", fichier.mediaId, fichier.taille!, { session, publishAt: meta.status.publishAt ?? null, miniature, avertissement: null }, null);
}

async function envoyerMiniature(ctx: ContexteConnecteur, jeton: string, version: VersionAPublier, videoId: string): Promise<string | null> {
  const id = version.options.miniature_id as string;
  const media = await lireMedia(ctx.supabase, version.gestionnaireId, id);
  if (!media || media.type !== "image") return "Vidéo publiée sans la miniature choisie (photo introuvable).";
  if (!(await consommerQuota(ctx.supabase, "unites", COUT_YOUTUBE.miniature, new Date(ctx.maintenant())))) {
    return "Vidéo publiée sans la miniature : quota YouTube du jour atteint.";
  }
  const fichier = fichierDuMedia(media, media.formats?.["1.91:1"] ? "1.91:1" : "original");
  try {
    const octets = await telechargerEntier(ctx.supabase, fichier.chemin);
    await appelJson(
      "youtube",
      `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
      { method: "POST", headers: { Authorization: `Bearer ${jeton}`, "Content-Type": fichier.typeMime }, body: new Uint8Array(octets) },
      ctx.requete
    );
    return null;
  } catch (e) {
    console.warn("[publication] YouTube : miniature refusée", { version: version.id, statut: e instanceof ErreurApi ? e.statut : undefined });
    return traduireErreurMiniature(e);
  }
}

async function publier(version: VersionAPublier, _medias: MediaPublication[], contexte?: ContexteConnecteur): Promise<ResultatPublication> {
  const ctx = exigerContexte(contexte);
  const cj = await compteDeLaVersion(ctx, version, "youtube", LIBELLE);
  if (estResultat(cj)) return cj;
  const { compte, jeton } = cj;
  const requete = ctx.requete ?? requeteParDefaut;
  try {
    let fichiers: FichierMedia[];
    try {
      fichiers = await fichiersDeLaVersion(ctx.supabase, version.gestionnaireId, version.medias);
    } catch (e) {
      if (e instanceof ErreurMediaManquant) return refus("media_manquant", e.message);
      throw e;
    }
    const fichier = fichiers.find((f) => f.type === "video");
    if (!fichier) return refus("media_manquant", "Ajoutez une vidéo.");
    if (!fichier.taille) return refus("taille_inconnue", "Taille de la vidéo inconnue : importez-la de nouveau.");

    let envoi = await lireEnvoi<EtatVideo>(ctx.supabase, version.id, fichier.mediaId);
    if (!envoi) {
      const r = await demarrerEnvoi(ctx, jeton, version, fichier);
      if ("ok" in r) return r;
      envoi = r;
    } else {
      await compterPassage(ctx.supabase, envoi);
    }

    if (envoi.statut === "en_cours") {
      // Point de reprise : ce que YouTube a vraiment reçu.
      let etat = envoi.passages > 1 || envoi.octetsEnvoyes > 0 ? await etatSession(ctx, jeton, envoi) : { recus: 0 };
      const lecteur = new LecteurMorceaux(ctx.supabase, fichier.chemin, requete);
      while (etat !== "expiree" && "recus" in etat) {
        if (!resteDuTemps(ctx)) {
          await majEnvoi(ctx.supabase, envoi, { octetsEnvoyes: etat.recus });
          return continuer(5_000, null);
        }
        const debut = etat.recus;
        const fin = Math.min(envoi.taille, debut + MORCEAU_YOUTUBE) - 1;
        const octets = await lecteur.lire(debut, fin);
        const reponse = await requete(envoi.etat.session, {
          method: "PUT",
          headers: { Authorization: `Bearer ${jeton}`, "Content-Range": `bytes ${debut}-${fin}/${envoi.taille}` },
          body: new Uint8Array(octets),
        });
        etat = await lireReponseEnvoi(reponse);
        if (etat !== "expiree" && "recus" in etat) await majEnvoi(ctx.supabase, envoi, { octetsEnvoyes: etat.recus });
      }
      if (etat === "expiree") {
        // Session expirée : on recommence au passage suivant.
        await supprimerEnvoi(ctx.supabase, envoi.id);
        return continuer(5_000, null);
      }
      await majEnvoi(ctx.supabase, envoi, { statut: "envoye", identifiantExterne: etat.videoId, octetsEnvoyes: envoi.taille });
      console.info("[publication] YouTube : vidéo envoyée", { version: version.id, programmee: !!envoi.etat.publishAt });
    }

    const videoId = envoi.identifiantExterne!;
    if (envoi.etat.miniature === "a_faire") {
      const avertissement = await envoyerMiniature(ctx, jeton, version, videoId);
      await majEnvoi(ctx.supabase, envoi, { etat: { ...envoi.etat, miniature: "faite", avertissement } });
    }
    if (envoi.statut !== "pret") await majEnvoi(ctx.supabase, envoi, { statut: "pret" });

    // YouTube publie lui-même à l'heure prévue (publishAt) : la version passe
    // « publiée » à cette heure-là.
    const prevue = ctx.prevueLe ? new Date(ctx.prevueLe).getTime() : 0;
    if (prevue - ctx.maintenant() > 30_000) return continuer(prevue - ctx.maintenant(), null);

    const lien = version.format === "short" ? `https://www.youtube.com/shorts/${videoId}` : `https://www.youtube.com/watch?v=${videoId}`;
    return { ok: true, identifiantExterne: videoId, lien, ...(envoi.etat.avertissement ? { avertissement: envoi.etat.avertissement } : {}) };
  } catch (e) {
    const t = traduireErreurYoutube(e);
    console.warn("[publication] YouTube : échec", { version: version.id, statut: e instanceof ErreurApi ? e.statut : undefined, code: t.code });
    return resultatErreur(ctx, compte, t);
  }
}

async function releverStatistiques(
  version: { identifiantExterne: string; gestionnaireId?: string; channelAccountId?: string | null },
  contexte?: ContexteConnecteur
) {
  const ctx = exigerContexte(contexte);
  if (!version.gestionnaireId || !version.channelAccountId) return null;
  if (!(await consommerQuota(ctx.supabase, "unites", COUT_YOUTUBE.lecture, new Date(ctx.maintenant())))) return null;
  const cj = await compteDeLaVersion(ctx, { gestionnaireId: version.gestionnaireId, channelAccountId: version.channelAccountId }, "youtube", LIBELLE);
  if (estResultat(cj)) return null;
  const { corps } = await appelJson<{ items?: { statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }[] }>(
    "youtube",
    `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(version.identifiantExterne)}`,
    { headers: { Authorization: `Bearer ${cj.jeton}` } },
    ctx.requete
  );
  const s = corps.items?.[0]?.statistics;
  if (!s) return null;
  const n = (v: string | undefined) => (v === undefined ? null : Number(v));
  return { portee: null, vues: n(s.viewCount), reactions: n(s.likeCount), commentaires: n(s.commentCount), partages: null };
}

// Suppression d'une vidéo envoyée à l'avance (publication annulée, date
// changée, modifiée) : sinon YouTube la publierait quand même à l'heure.
export async function supprimerVideoYoutube(ctx: ContexteConnecteur, gestionnaireId: string, channelAccountId: string, videoId: string) {
  const cj = await compteDeLaVersion(ctx, { gestionnaireId, channelAccountId }, "youtube", LIBELLE);
  if (estResultat(cj)) return false;
  await consommerQuota(ctx.supabase, "unites", COUT_YOUTUBE.suppression, new Date(ctx.maintenant()));
  const requete = ctx.requete ?? requeteParDefaut;
  const reponse = await requete(`https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(videoId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${cj.jeton}` },
  });
  return reponse.status === 204 || reponse.status === 404;
}

export const connecteurYoutube: ConnecteurPublication = {
  reseau: "youtube",
  simulation: false,
  capacites: capacitesPublication("youtube"),
  publier,
  releverStatistiques,
};
