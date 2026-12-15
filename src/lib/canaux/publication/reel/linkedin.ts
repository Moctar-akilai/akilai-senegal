import { texteFinal } from "@/lib/publication/regles";
import { entetesLinkedIn } from "@/lib/publication/comptes/fournisseurs";
import { appelJson, ErreurApi, requeteParDefaut } from "@/lib/publication/comptes/http";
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
  fichiersDeLaVersion,
  LecteurMorceaux,
  lireEnvoi,
  majEnvoi,
  refus,
  resteDuTemps,
  resultatErreur,
  telechargerEntier,
  type FichierMedia,
} from "./commun";
import { traduireErreurLinkedIn } from "./erreurs";

// ============================================================================
// Connecteur LinkedIn réel (Posts API, Images API, Videos API).
// Page entreprise : app « AkilAI » (Community Management API) ; profil :
// app « AkilAI Profil » (Share on LinkedIn). L'auteur est l'URN du compte
// (urn:li:organization:… ou urn:li:person:…).
//
// Vidéo : envoyée À L'AVANCE (30 min, voir avance.ts) par parties
// (initializeUpload → PUT de chaque partie, ETag gardé → finalizeUpload),
// réparties sur plusieurs passages ; LinkedIn la traite ; la publication
// n'est créée qu'à l'heure prévue. Photos : envoyées au moment de publier.
// Statistiques : publications de page seulement (LinkedIn ne donne pas
// celles d'un profil).
// ============================================================================

const API = "https://api.linkedin.com/rest";
const LIBELLE = "LinkedIn";

// « little text » de LinkedIn : caractères réservés échappés ; hashtags
// convertis en {hashtag|\#|mot} pour rester cliquables.
export function texteLinkedIn(texte: string, hashtags: string[]): string {
  const final = texteFinal(texte, hashtags);
  const echapper = (s: string) => s.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);
  const morceaux: string[] = [];
  let dernier = 0;
  for (const m of final.matchAll(/(^|[^\p{L}\p{N}_])#([\p{L}\p{N}_]+)/gu)) {
    const debut = m.index! + m[1].length;
    morceaux.push(echapper(final.slice(dernier, debut)));
    morceaux.push(`{hashtag|\\#|${echapper(m[2])}}`);
    dernier = debut + 1 + m[2].length;
  }
  morceaux.push(echapper(final.slice(dernier)));
  return morceaux.join("");
}

type EtatVideo = { jetonEnvoi: string; parties: { url: string; debut: number; fin: number }[]; etags: string[] };

function urnEncode(urn: string) {
  return encodeURIComponent(urn);
}

async function envoyerImage(ctx: ContexteConnecteur, jeton: string, auteur: string, fichier: FichierMedia, version: VersionAPublier): Promise<string> {
  const envoi = await lireEnvoi<Record<string, never>>(ctx.supabase, version.id, fichier.mediaId);
  if (envoi?.statut === "pret" && envoi.identifiantExterne) return envoi.identifiantExterne;
  const requete = ctx.requete ?? requeteParDefaut;
  const { corps } = await appelJson<{ value?: { uploadUrl?: string; image?: string } }>(
    "linkedin",
    `${API}/images?action=initializeUpload`,
    { method: "POST", headers: { ...entetesLinkedIn(jeton), "Content-Type": "application/json" }, body: JSON.stringify({ initializeUploadRequest: { owner: auteur } }) },
    requete
  );
  if (!corps.value?.uploadUrl || !corps.value.image) throw new ErreurApi("linkedin", 502, "sans_adresse", null);
  const octets = await telechargerEntier(ctx.supabase, fichier.chemin);
  const reponse = await requete(corps.value.uploadUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/octet-stream" },
    body: new Uint8Array(octets),
  });
  if (!reponse.ok) throw new ErreurApi("linkedin", reponse.status, "envoi_image", null);
  if (envoi) await majEnvoi(ctx.supabase, envoi, { statut: "pret", identifiantExterne: corps.value.image });
  else {
    const cree = await creerEnvoi(ctx.supabase, version, "linkedin", fichier.mediaId, octets.length, {}, corps.value.image);
    await majEnvoi(ctx.supabase, cree, { statut: "pret", octetsEnvoyes: octets.length });
  }
  return corps.value.image;
}

// Vidéo : un pas de plus à chaque passage. Renvoie l'URN quand LinkedIn l'a
// traitée, ou un résultat « continuer » / refus.
async function avancerVideo(ctx: ContexteConnecteur, jeton: string, auteur: string, fichier: FichierMedia, version: VersionAPublier): Promise<string | ResultatPublication> {
  const requete = ctx.requete ?? requeteParDefaut;
  if (!fichier.taille) return refus("taille_inconnue", "Taille de la vidéo inconnue : importez-la de nouveau.");
  let envoi = await lireEnvoi<EtatVideo>(ctx.supabase, version.id, fichier.mediaId);
  if (envoi?.statut === "echec") return refus("linkedin_video", "LinkedIn n'a pas pu traiter la vidéo.");
  if (!envoi) {
    const { corps } = await appelJson<{ value?: { video?: string; uploadToken?: string; uploadInstructions?: { uploadUrl: string; firstByte: number; lastByte: number }[] } }>(
      "linkedin",
      `${API}/videos?action=initializeUpload`,
      {
        method: "POST",
        headers: { ...entetesLinkedIn(jeton), "Content-Type": "application/json" },
        body: JSON.stringify({ initializeUploadRequest: { owner: auteur, fileSizeBytes: fichier.taille, uploadCaptions: false, uploadThumbnail: false } }),
      },
      requete
    );
    const v = corps.value;
    if (!v?.video || !v.uploadInstructions?.length) throw new ErreurApi("linkedin", 502, "sans_adresse", null);
    envoi = await creerEnvoi<EtatVideo>(
      ctx.supabase,
      version,
      "linkedin",
      fichier.mediaId,
      fichier.taille,
      { jetonEnvoi: v.uploadToken ?? "", parties: v.uploadInstructions.map((p) => ({ url: p.uploadUrl, debut: p.firstByte, fin: p.lastByte })), etags: [] },
      v.video
    );
  } else {
    await compterPassage(ctx.supabase, envoi);
  }
  const urn = envoi.identifiantExterne!;

  if (envoi.statut === "en_cours") {
    const lecteur = new LecteurMorceaux(ctx.supabase, fichier.chemin, requete);
    const etat = envoi.etat;
    while (etat.etags.length < etat.parties.length) {
      if (!resteDuTemps(ctx)) {
        return continuer(5_000, null);
      }
      const partie = etat.parties[etat.etags.length];
      const octets = await lecteur.lire(partie.debut, partie.fin);
      const reponse = await requete(partie.url, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array(octets) });
      if (!reponse.ok) throw new ErreurApi("linkedin", reponse.status, "envoi_partie", null);
      const etag = reponse.headers.get("etag");
      if (!etag) throw new ErreurApi("linkedin", 502, "sans_etag", null);
      etat.etags.push(etag);
      await majEnvoi(ctx.supabase, envoi, { etat, octetsEnvoyes: partie.fin + 1 });
    }
    await appelJson(
      "linkedin",
      `${API}/videos?action=finalizeUpload`,
      {
        method: "POST",
        headers: { ...entetesLinkedIn(jeton), "Content-Type": "application/json" },
        body: JSON.stringify({ finalizeUploadRequest: { video: urn, uploadToken: etat.jetonEnvoi, uploadedPartIds: etat.etags } }),
      },
      requete
    );
    await majEnvoi(ctx.supabase, envoi, { statut: "envoye" });
  }

  if (envoi.statut === "envoye") {
    const { corps } = await appelJson<{ status?: string }>("linkedin", `${API}/videos/${urnEncode(urn)}`, { headers: entetesLinkedIn(jeton) }, requete);
    if (corps.status === "PROCESSING_FAILED") {
      await majEnvoi(ctx.supabase, envoi, { statut: "echec", erreur: "PROCESSING_FAILED" });
      return refus("linkedin_video", "LinkedIn n'a pas pu traiter la vidéo (format ou encodage non accepté).");
    }
    if (corps.status !== "AVAILABLE") return continuer(30_000, null);
    await majEnvoi(ctx.supabase, envoi, { statut: "pret" });
  }
  return urn;
}

async function publier(version: VersionAPublier, _medias: MediaPublication[], contexte?: ContexteConnecteur): Promise<ResultatPublication> {
  const ctx = exigerContexte(contexte);
  const cj = await compteDeLaVersion(ctx, version, "linkedin", LIBELLE);
  if (estResultat(cj)) return cj;
  const { compte, jeton } = cj;
  const auteur = compte.compte_externe_id;
  const requete = ctx.requete ?? requeteParDefaut;

  try {
    let fichiers: FichierMedia[];
    try {
      fichiers = await fichiersDeLaVersion(ctx.supabase, version.gestionnaireId, version.medias);
    } catch (e) {
      if (e instanceof ErreurMediaManquant) return refus("media_manquant", e.message);
      throw e;
    }

    let contenu: Record<string, unknown> | undefined;
    const video = fichiers.find((f) => f.type === "video");
    if (video) {
      const r = await avancerVideo(ctx, jeton, auteur, video, version);
      if (typeof r !== "string") return r;
      contenu = { media: { id: r } };
    }

    // Attente de l'heure prévue (vidéo envoyée à l'avance).
    const prevue = ctx.prevueLe ? new Date(ctx.prevueLe).getTime() : 0;
    if (prevue - ctx.maintenant() > 30_000) return continuer(prevue - ctx.maintenant(), null);

    if (!video && fichiers.length > 0) {
      const urns: string[] = [];
      for (const f of fichiers) urns.push(await envoyerImage(ctx, jeton, auteur, f, version));
      contenu = urns.length === 1 ? { media: { id: urns[0] } } : { multiImage: { images: urns.map((id) => ({ id })) } };
    }

    const corps = {
      author: auteur,
      commentary: texteLinkedIn(version.texte, version.hashtags),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
      ...(contenu ? { content: contenu } : {}),
    };
    let reponse: Response;
    try {
      reponse = (await appelJson("linkedin", `${API}/posts`, { method: "POST", headers: { ...entetesLinkedIn(jeton), "Content-Type": "application/json" }, body: JSON.stringify(corps) }, requete)).reponse;
    } catch (e) {
      // Réponse perdue après l'envoi : la publication a pu être créée.
      if (e instanceof ErreurApi && e.statut === 0) {
        return refus("linkedin_incertain", "LinkedIn n'a pas répondu : vérifiez sur LinkedIn si la publication est partie avant de la relancer.");
      }
      throw e;
    }
    const urnPost = reponse.headers.get("x-restli-id") ?? reponse.headers.get("x-linkedin-id");
    if (!urnPost) return refus("linkedin_incertain", "LinkedIn n'a pas renvoyé l'identifiant de la publication : vérifiez sur LinkedIn.");
    return { ok: true, identifiantExterne: urnPost, lien: `https://www.linkedin.com/feed/update/${urnPost}/` };
  } catch (e) {
    const t = traduireErreurLinkedIn(e);
    console.warn("[publication] LinkedIn : échec", { version: version.id, statut: e instanceof ErreurApi ? e.statut : undefined, code: t.code });
    return resultatErreur(ctx, compte, t);
  }
}

async function releverStatistiques(
  version: { identifiantExterne: string; gestionnaireId?: string; channelAccountId?: string | null },
  contexte?: ContexteConnecteur
) {
  const ctx = exigerContexte(contexte);
  if (!version.gestionnaireId || !version.channelAccountId) return null;
  const cj = await compteDeLaVersion(ctx, { gestionnaireId: version.gestionnaireId, channelAccountId: version.channelAccountId }, "linkedin", LIBELLE);
  if (estResultat(cj) || cj.compte.type_compte !== "page") return null;
  const cle = version.identifiantExterne.startsWith("urn:li:ugcPost:") ? "ugcPosts" : "shares";
  const url = `${API}/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${urnEncode(cj.compte.compte_externe_id)}&${cle}=List(${urnEncode(version.identifiantExterne)})`;
  const { corps } = await appelJson<{ elements?: { totalShareStatistics?: Record<string, number> }[] }>("linkedin", url, { headers: entetesLinkedIn(cj.jeton) }, ctx.requete);
  const s = corps.elements?.[0]?.totalShareStatistics;
  if (!s) return null;
  return {
    portee: s.uniqueImpressionsCount ?? null,
    vues: s.impressionCount ?? null,
    reactions: s.likeCount ?? null,
    commentaires: s.commentCount ?? null,
    partages: s.shareCount ?? null,
  };
}

export const connecteurLinkedIn: ConnecteurPublication = {
  reseau: "linkedin",
  simulation: false,
  capacites: capacitesPublication("linkedin"),
  publier,
  releverStatistiques,
};
