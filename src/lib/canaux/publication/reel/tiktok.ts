import { longueur, texteFinal } from "@/lib/publication/regles";
import { lireInfosCreateurTiktok } from "@/lib/publication/comptes/fournisseurs";
import { appelJson, ErreurApi, requeteParDefaut } from "@/lib/publication/comptes/http";
import { tiktokAudite } from "@/lib/publication/comptes/limites";
import { capacitesPublication } from "../capacites";
import type { ConnecteurPublication, ContexteConnecteur, MediaPublication, ResultatPublication, VersionAPublier } from "../types";
import {
  compteDeLaVersion,
  compterPassage,
  continuer,
  creerEnvoi,
  decouper,
  ErreurMediaManquant,
  estResultat,
  exigerContexte,
  fichiersDeLaVersion,
  LecteurMorceaux,
  lireEnvoi,
  majEnvoi,
  MO,
  refus,
  resteDuTemps,
  resultatErreur,
  supprimerEnvoi,
  urlMediaTemporaire,
  type FichierMedia,
} from "./commun";
import { traduireErreurTiktok, traduireRaisonTiktok } from "./erreurs";

// ============================================================================
// Connecteur TikTok réel (Content Posting API).
//
// Deux modes (options.mode_tiktok) :
// - « brouillon » (par défaut, seule voie complète sans audit) : la vidéo ou
//   les photos arrivent dans la boîte de réception de l'app TikTok ; la
//   personne les finalise et publie depuis l'app ; la version attend la
//   confirmation (suivi par le planificateur).
// - « direct » : publication directe avec les choix faits dans l'éditeur
//   (règles d'interface TikTok : confidentialité choisie sans valeur par
//   défaut, interactions, contenu commercial). Sans audit : « Moi
//   uniquement » seulement, et compte privé.
//
// Vidéo : FILE_UPLOAD par morceaux (10 Mo, le dernier absorbe le reste ; un
// seul morceau sous 5 Mo), répartis sur plusieurs passages ; l'adresse
// d'envoi vaut 1 h. Photos : PULL_FROM_URL depuis
// https://app.akilai.sn/api/publication/media/… (préfixe vérifié chez TikTok).
// ============================================================================

const API = "https://open.tiktokapis.com/v2";
const LIBELLE = "TikTok";
export const MORCEAU_TIKTOK = 10 * MO;
const VALIDITE_ADRESSE_MS = 55 * 60 * 1000;

export function morceauxTiktok(taille: number) {
  if (taille < 5 * MO) return { tailleMorceau: taille, nombre: 1 };
  const nombre = Math.max(1, Math.floor(taille / MORCEAU_TIKTOK));
  return { tailleMorceau: MORCEAU_TIKTOK, nombre };
}

type EtatVideo = { adresse: string; tailleMorceau: number; nombre: number; envoyes: number };

function entetes(jeton: string) {
  return { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json; charset=UTF-8" };
}

function estDirect(version: VersionAPublier) {
  return version.options.mode_tiktok === "direct";
}

function infosPublication(version: VersionAPublier) {
  const o = version.options;
  return {
    privacy_level: String(o.confidentialite),
    disable_comment: o.autoriser_commentaires !== true,
    disable_duet: o.autoriser_duo !== true,
    disable_stitch: o.autoriser_stitch !== true,
    brand_content_toggle: o.contenu_commercial === true && o.contenu_de_marque === true,
    brand_organic_toggle: o.contenu_commercial === true && o.marque_propre === true,
  };
}

// Règles vérifiées juste avant une publication directe (creator_info relu).
async function verifierDirect(ctx: ContexteConnecteur, jeton: string, version: VersionAPublier, fichiers: FichierMedia[], medias: MediaPublication[]): Promise<ResultatPublication | null> {
  const infos = await lireInfosCreateurTiktok(jeton, ctx.requete);
  const confidentialite = String(version.options.confidentialite ?? "");
  if (!tiktokAudite() && confidentialite !== "SELF_ONLY") {
    return refus("tiktok_non_audite", "Tant que l'audit TikTok n'est pas validé, la publication directe n'est possible qu'en « Moi uniquement ». Choisissez cette option ou le mode brouillon.");
  }
  if (infos.confidentialites.length > 0 && !infos.confidentialites.includes(confidentialite)) {
    return refus("tiktok_confidentialite", "La confidentialité choisie n'est plus proposée par TikTok pour ce compte : modifiez la publication.");
  }
  const video = fichiers.find((f) => f.type === "video");
  const duree = video ? medias.find((m) => m.id === video.mediaId)?.dureeSecondes : null;
  if (duree && infos.dureeMaxSecondes && duree > infos.dureeMaxSecondes) {
    return refus("tiktok_duree", `Vidéo trop longue pour ce compte TikTok (${infos.dureeMaxSecondes} s au plus).`);
  }
  return null;
}

async function suivreStatut(ctx: ContexteConnecteur, jeton: string, publishId: string) {
  const { corps } = await appelJson<{ data?: { status?: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] } }>(
    "tiktok",
    `${API}/post/publish/status/fetch/`,
    { method: "POST", headers: entetes(jeton), body: JSON.stringify({ publish_id: publishId }) },
    ctx.requete
  );
  return corps.data ?? {};
}

function lienTiktok(username: unknown, postId: string, photo: boolean) {
  return typeof username === "string" && username ? `https://www.tiktok.com/@${username}/${photo ? "photo" : "video"}/${postId}` : null;
}

// Résultat d'après l'état chez TikTok.
function resultatStatut(
  statut: { status?: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] },
  publishId: string,
  username: unknown,
  photo: boolean,
  brouillon: boolean
): ResultatPublication {
  switch (statut.status) {
    case "PUBLISH_COMPLETE": {
      const postId = statut.publicaly_available_post_id?.[0];
      return postId
        ? { ok: true, identifiantExterne: String(postId), lien: lienTiktok(username, String(postId), photo) }
        : { ok: true, identifiantExterne: `publish:${publishId}`, lien: null };
    }
    case "SEND_TO_USER_INBOX":
      return brouillon ? { ok: true, identifiantExterne: `publish:${publishId}`, lien: null, attenteConfirmation: true } : continuer(20_000);
    case "FAILED": {
      const t = traduireRaisonTiktok(statut.fail_reason);
      return refus(t.code, t.message, t.definitif);
    }
    default:
      // PROCESSING_UPLOAD, PROCESSING_DOWNLOAD…
      return continuer(20_000);
  }
}

async function publierPhotos(ctx: ContexteConnecteur, jeton: string, version: VersionAPublier, fichiers: FichierMedia[]): Promise<string> {
  const final = texteFinal(version.texte, version.hashtags);
  const titre = [...(final.split("\n")[0] ?? "")].slice(0, 90).join("");
  const direct = estDirect(version);
  const { corps } = await appelJson<{ data?: { publish_id?: string } }>(
    "tiktok",
    `${API}/post/publish/content/init/`,
    {
      method: "POST",
      headers: entetes(jeton),
      body: JSON.stringify({
        post_info: direct
          ? {
              title: titre,
              description: [...final].slice(0, 4000).join(""),
              auto_add_music: true,
              privacy_level: infosPublication(version).privacy_level,
              disable_comment: infosPublication(version).disable_comment,
              brand_content_toggle: infosPublication(version).brand_content_toggle,
              brand_organic_toggle: infosPublication(version).brand_organic_toggle,
            }
          : { title: titre, description: [...final].slice(0, 4000).join("") },
        source_info: { source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: fichiers.map((f) => urlMediaTemporaire(f, ctx.maintenant())) },
        post_mode: direct ? "DIRECT_POST" : "MEDIA_UPLOAD",
        media_type: "PHOTO",
      }),
    },
    ctx.requete
  );
  if (!corps.data?.publish_id) throw new ErreurApi("tiktok", 502, "sans_identifiant", null);
  return corps.data.publish_id;
}

// Envoi de la vidéo par morceaux : renvoie le publish_id quand tout est
// envoyé, ou « continuer » si le budget du passage est épuisé.
async function avancerVideo(ctx: ContexteConnecteur, jeton: string, version: VersionAPublier, fichier: FichierMedia): Promise<{ publishId: string } | ResultatPublication> {
  const requete = ctx.requete ?? requeteParDefaut;
  if (!fichier.taille) return refus("taille_inconnue", "Taille de la vidéo inconnue : importez-la de nouveau.");
  let envoi = await lireEnvoi<EtatVideo>(ctx.supabase, version.id, fichier.mediaId);
  // Adresse d'envoi expirée (1 h) avant la fin : on recommence.
  if (envoi && envoi.statut === "en_cours" && ctx.maintenant() - new Date(envoi.creeLe).getTime() > VALIDITE_ADRESSE_MS) {
    await supprimerEnvoi(ctx.supabase, envoi.id);
    envoi = null;
  }
  if (envoi && envoi.statut !== "en_cours") return { publishId: envoi.identifiantExterne! };
  if (!envoi) {
    const { tailleMorceau, nombre } = morceauxTiktok(fichier.taille);
    const source = { source: "FILE_UPLOAD", video_size: fichier.taille, chunk_size: tailleMorceau, total_chunk_count: nombre };
    const direct = estDirect(version);
    const { corps } = await appelJson<{ data?: { publish_id?: string; upload_url?: string } }>(
      "tiktok",
      direct ? `${API}/post/publish/video/init/` : `${API}/post/publish/inbox/video/init/`,
      {
        method: "POST",
        headers: entetes(jeton),
        body: JSON.stringify(
          direct
            ? { post_info: { title: [...texteFinal(version.texte, version.hashtags)].slice(0, 2200).join(""), video_cover_timestamp_ms: 1000, ...infosPublication(version) }, source_info: source }
            : { source_info: source }
        ),
      },
      requete
    );
    if (!corps.data?.publish_id || !corps.data.upload_url) throw new ErreurApi("tiktok", 502, "sans_adresse", null);
    envoi = await creerEnvoi<EtatVideo>(ctx.supabase, version, "tiktok", fichier.mediaId, fichier.taille, { adresse: corps.data.upload_url, tailleMorceau, nombre, envoyes: 0 }, corps.data.publish_id);
  } else {
    await compterPassage(ctx.supabase, envoi);
  }

  const etat = envoi.etat;
  const parties = decouper(fichier.taille, etat.tailleMorceau, true).slice(0, etat.nombre);
  const lecteur = new LecteurMorceaux(ctx.supabase, fichier.chemin, requete);
  while (etat.envoyes < parties.length) {
    if (!resteDuTemps(ctx)) return continuer(5_000, null);
    const p = parties[etat.envoyes];
    const octets = await lecteur.lire(p.debut, p.fin);
    const reponse = await requete(etat.adresse, {
      method: "PUT",
      headers: { "Content-Type": fichier.typeMime === "video/quicktime" ? "video/quicktime" : "video/mp4", "Content-Range": `bytes ${p.debut}-${p.fin}/${fichier.taille}` },
      body: new Uint8Array(octets),
    });
    if (!(reponse.status === 201 || reponse.status === 206 || reponse.ok)) throw new ErreurApi("tiktok", reponse.status, "envoi_morceau", null);
    etat.envoyes += 1;
    await majEnvoi(ctx.supabase, envoi, { etat, octetsEnvoyes: p.fin + 1 });
  }
  await majEnvoi(ctx.supabase, envoi, { statut: "envoye" });
  return { publishId: envoi.identifiantExterne! };
}

async function publier(version: VersionAPublier, medias: MediaPublication[], contexte?: ContexteConnecteur): Promise<ResultatPublication> {
  const ctx = exigerContexte(contexte);
  const cj = await compteDeLaVersion(ctx, version, "tiktok", LIBELLE);
  if (estResultat(cj)) return cj;
  const { compte, jeton } = cj;
  try {
    let fichiers: FichierMedia[];
    try {
      fichiers = await fichiersDeLaVersion(ctx.supabase, version.gestionnaireId, version.medias);
    } catch (e) {
      if (e instanceof ErreurMediaManquant) return refus("media_manquant", e.message);
      throw e;
    }
    if (fichiers.length === 0) return refus("media_manquant", "Ajoutez une vidéo ou des photos.");
    const brouillon = !estDirect(version);
    const photo = version.format === "photo";
    const video = fichiers.find((f) => f.type === "video");

    // Déjà lancé à un passage précédent ? (envoi de la vidéo, ou de la 1re photo)
    const dejaLance = await lireEnvoi(ctx.supabase, version.id, (video ?? fichiers[0]).mediaId);
    if (!dejaLance && !brouillon) {
      const refusDirect = await verifierDirect(ctx, jeton, version, fichiers, medias);
      if (refusDirect) return refusDirect;
    }
    if (!brouillon && longueur(texteFinal(version.texte, version.hashtags)) > 2200) return refus("tiktok_texte", "Texte trop long pour TikTok (2 200 caractères au plus).");

    let publishId: string;
    if (photo) {
      // Photos : un seul lancement ; l'identifiant est gardé dans l'envoi de la 1re photo.
      const premier = await lireEnvoi(ctx.supabase, version.id, fichiers[0].mediaId);
      if (premier?.identifiantExterne) publishId = premier.identifiantExterne;
      else {
        publishId = await publierPhotos(ctx, jeton, version, fichiers);
        const e = await creerEnvoi(ctx.supabase, version, "tiktok", fichiers[0].mediaId, 1, {}, publishId);
        await majEnvoi(ctx.supabase, e, { statut: "envoye" });
      }
    } else {
      if (!video) return refus("media_manquant", "Ajoutez une vidéo.");
      const r = await avancerVideo(ctx, jeton, version, video);
      if (!("publishId" in r)) return r;
      publishId = r.publishId;
    }
    const statut = await suivreStatut(ctx, jeton, publishId);
    return resultatStatut(statut, publishId, compte.infos_compte?.username, photo, brouillon);
  } catch (e) {
    const t = traduireErreurTiktok(e);
    console.warn("[publication] TikTok : échec", { version: version.id, statut: e instanceof ErreurApi ? e.statut : undefined, code: t.code });
    return resultatErreur(ctx, compte, t);
  }
}

// Brouillon envoyé : la personne a-t-elle publié depuis l'app ?
async function verifierConfirmation(version: VersionAPublier & { identifiantExterne: string }, contexte?: ContexteConnecteur): Promise<ResultatPublication> {
  const ctx = exigerContexte(contexte);
  if (!version.identifiantExterne.startsWith("publish:")) return { ok: true, identifiantExterne: version.identifiantExterne, lien: null };
  const cj = await compteDeLaVersion(ctx, version, "tiktok", LIBELLE);
  if (estResultat(cj)) return cj;
  try {
    const publishId = version.identifiantExterne.slice("publish:".length);
    const statut = await suivreStatut(ctx, cj.jeton, publishId);
    if (statut.status === "SEND_TO_USER_INBOX" || !statut.status || statut.status.startsWith("PROCESSING")) {
      return continuer(15 * 60_000, "Pas encore publiée depuis l'application TikTok.");
    }
    return resultatStatut(statut, publishId, cj.compte.infos_compte?.username, version.format === "photo", true);
  } catch (e) {
    const t = traduireErreurTiktok(e);
    return resultatErreur(ctx, cj.compte, t);
  }
}

async function releverStatistiques(
  version: { identifiantExterne: string; gestionnaireId?: string; channelAccountId?: string | null },
  contexte?: ContexteConnecteur
) {
  const ctx = exigerContexte(contexte);
  // Sans identifiant public (« Moi uniquement »), pas de statistiques.
  if (!/^\d+$/.test(version.identifiantExterne) || !version.gestionnaireId || !version.channelAccountId) return null;
  const cj = await compteDeLaVersion(ctx, { gestionnaireId: version.gestionnaireId, channelAccountId: version.channelAccountId }, "tiktok", LIBELLE);
  if (estResultat(cj)) return null;
  const { corps } = await appelJson<{ data?: { videos?: { view_count?: number; like_count?: number; comment_count?: number; share_count?: number }[] } }>(
    "tiktok",
    `${API}/video/query/?fields=id,view_count,like_count,comment_count,share_count`,
    { method: "POST", headers: entetes(cj.jeton), body: JSON.stringify({ filters: { video_ids: [version.identifiantExterne] } }) },
    ctx.requete
  );
  const v = corps.data?.videos?.[0];
  if (!v) return null;
  return { portee: null, vues: v.view_count ?? null, reactions: v.like_count ?? null, commentaires: v.comment_count ?? null, partages: v.share_count ?? null };
}

export const connecteurTiktok: ConnecteurPublication = {
  reseau: "tiktok",
  simulation: false,
  capacites: capacitesPublication("tiktok"),
  publier,
  verifierConfirmation,
  releverStatistiques,
};
