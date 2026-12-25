import type { SupabaseClient } from "@supabase/supabase-js";
import { localVersUtc, estFuseau, FUSEAU_PAR_DEFAUT, formaterDateHeure } from "@/lib/fuseau";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { connecteurPublication, connecteurReelDisponible, MESSAGE_CONNECTEUR_INDISPONIBLE } from "@/lib/canaux/publication";
import { capacitesPublication } from "@/lib/canaux/publication/capacites";
import { RESEAUX, type ChoixMedia, type FormatMedia, type FormatPublication, type MediaPublication, type Reseau, type StatutPublication } from "@/lib/canaux/publication/types";
import { lireReglagesPublication, type ReglagesPublication } from "./modules";
import { ecartsCreateurTiktok, LIBELLE_RESEAU, normaliserHashtag, verifierVersion, type ResultatVerification } from "./regles";
import { lireCreateurTiktok, messageErreurCreateurTiktok, type LecteurCreateurTiktok } from "./tiktok-direct";
import { mediasPourVerification } from "./medias";
import { debutTraitement } from "./avance";
import { abandonnerEnvoisAnticipes } from "@/lib/canaux/publication/reel/anticipes";
import { lienYoutubeStudio, MESSAGE_ENVOI_YOUTUBE_EN_COURS, MESSAGE_YOUTUBE_ENVOYEE } from "./verrou-youtube";
import { refusDeplacement } from "./interface-commun";
import { tiktokAudite, MESSAGE_TIKTOK_NON_AUDITE } from "./comptes/limites";

// ============================================================================
// Publications (module 2) : enregistrement, vérifications avant planification
// et circuit de validation.
//
// Circuit (règle de conformité du cahier des charges) :
//   brouillon → « Envoyer à valider » → a_valider → Valider → planifie
//                                                 → Refuser (commentaire) → brouillon
// Si le compte a désactivé la validation (parametres_compte.validation_publication),
// « Planifier » passe directement de brouillon à planifie. Chaque étape est
// inscrite dans publication_validations et notifiée dans le dashboard.
//
// Rôles (phase 7, pas encore codés) : aujourd'hui le titulaire du compte peut
// tout faire ; peutValider() est le seul point à adapter.
// ============================================================================

export class ErreurPublication extends Error {
  constructor(message: string, public statut = 400, public details?: unknown) {
    super(message);
    this.name = "ErreurPublication";
  }
}

export const COLONNES_PUBLICATION =
  "id, gestionnaire_id, titre, texte_commun, theme, statut, prevue_le, fuseau_horaire, auteur_id, validation_requise, validation_demandee_le, validee_par, validee_le, refus_commentaire, annulee_le, publiee_le, created_at, updated_at";
export const COLONNES_VERSION =
  "id, publication_id, gestionnaire_id, reseau, format, channel_account_id, texte, hashtags, medias, options, statut, lien_publie, identifiant_externe, erreur, code_erreur, tentatives, prochain_essai_le, reserve_le, publie_le, attente_confirmation_le, simulation, simulation_echec, suivi_reseau, created_at, updated_at";

export type Publication = {
  id: string;
  gestionnaire_id: string;
  titre: string | null;
  texte_commun: string;
  theme: string | null;
  statut: StatutPublication;
  prevue_le: string | null;
  fuseau_horaire: string;
  auteur_id: string | null;
  validation_requise: boolean;
  validation_demandee_le: string | null;
  validee_par: string | null;
  validee_le: string | null;
  refus_commentaire: string | null;
  annulee_le: string | null;
  publiee_le: string | null;
  created_at: string;
  updated_at: string;
};

export type Version = {
  id: string;
  publication_id: string;
  gestionnaire_id: string;
  reseau: Reseau;
  format: FormatPublication;
  channel_account_id: string | null;
  texte: string;
  hashtags: string[];
  medias: ChoixMedia[];
  options: Record<string, unknown>;
  statut: StatutPublication;
  lien_publie: string | null;
  identifiant_externe: string | null;
  erreur: string | null;
  code_erreur: string | null;
  tentatives: number;
  prochain_essai_le: string | null;
  reserve_le: string | null;
  publie_le: string | null;
  attente_confirmation_le: string | null;
  simulation: boolean;
  simulation_echec: boolean;
  // Dernier état relu chez le réseau (TikTok : status / fail_reason).
  suivi_reseau?: SuiviReseau | null;
};

export type SuiviReseau = { statut: string | null; raison: string | null; releve_le: string; identifiant?: string; octets_telecharges?: number | null };

export type Acteur = { id: string };

export type DependancesPublication = {
  maintenant?: () => Date;
  // Abandon des envois faits à l'avance (YouTube programmé, vidéo LinkedIn).
  abandonnerEnvois?: (supabase: SupabaseClient, gestionnaireId: string, versionIds: string[]) => Promise<void>;
  // Lecture de creator_info (publication directe TikTok).
  lireCreateurTiktok?: LecteurCreateurTiktok;
};

async function abandonnerEnvois(supabase: SupabaseClient, gestionnaireId: string, versionIds: string[], deps: DependancesPublication) {
  if (versionIds.length === 0) return;
  try {
    await (deps.abandonnerEnvois ?? abandonnerEnvoisAnticipes)(supabase, gestionnaireId, versionIds);
  } catch (e) {
    console.error("[publication] Abandon des envois anticipés impossible", { erreur: (e as Error)?.name });
  }
}

// --- Verrou YouTube (voir verrou-youtube.ts) ------------------------------------------

// Identifiant de la vidéo déjà chez YouTube pour ces versions (envoi terminé
// ou version publiée), sinon null.
export async function videoYoutubeEnvoyee(
  supabase: SupabaseClient,
  gestionnaireId: string,
  versions: Pick<Version, "id" | "reseau" | "identifiant_externe">[]
): Promise<string | null> {
  const youtube = versions.filter((v) => v.reseau === "youtube");
  if (youtube.length === 0) return null;
  const publiee = youtube.find((v) => v.identifiant_externe);
  if (publiee) return publiee.identifiant_externe;
  const { data } = await supabase
    .from("envois_media")
    .select("identifiant_externe")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("reseau", "youtube")
    .in("version_id", youtube.map((v) => v.id))
    .not("identifiant_externe", "is", null)
    .limit(1);
  return ((data ?? []) as { identifiant_externe: string | null }[])[0]?.identifiant_externe ?? null;
}

async function exigerVideoYoutubeNonEnvoyee(
  supabase: SupabaseClient,
  gestionnaireId: string,
  versions: Pick<Version, "id" | "reseau" | "identifiant_externe" | "statut">[]
) {
  const videoId = await videoYoutubeEnvoyee(supabase, gestionnaireId, versions);
  if (videoId) throw new ErreurPublication(MESSAGE_YOUTUBE_ENVOYEE, 409, { youtube_studio: lienYoutubeStudio(videoId) });
  if (versions.some((v) => v.reseau === "youtube" && v.statut === "en_cours")) throw new ErreurPublication(MESSAGE_ENVOI_YOUTUBE_EN_COURS, 409);
}

// Publication « en cours » (envoi anticipé commencé) dont aucune version n'est
// en train d'être traitée, publiée ou en attente de confirmation : rien n'est
// encore parti, elle peut être modifiée, déplacée ou annulée.
const STATUTS_VERSION_REPRENABLES: StatutPublication[] = ["brouillon", "a_valider", "planifie", "echec", "annule"];
export function enCoursReprenable(publication: Pick<Publication, "statut">, versions: Pick<Version, "statut">[]) {
  return publication.statut === "en_cours" && versions.every((v) => STATUTS_VERSION_REPRENABLES.includes(v.statut));
}

// Heure du premier passage du planificateur pour chaque version (envoi à
// l'avance pour YouTube et les vidéos LinkedIn).
async function premiersPassages(supabase: SupabaseClient, gestionnaireId: string, versions: Pick<Version, "id" | "reseau" | "options" | "medias">[], prevueLe: string, maintenant: number, simulation: boolean) {
  const ids = [...new Set(versions.flatMap((v) => v.medias.map((m) => m.media_id)))];
  const medias = ids.length > 0 ? await mediasPourVerification(supabase, gestionnaireId, ids) : new Map<string, MediaPublication>();
  return versions.map((v) => ({
    id: v.id,
    debut: debutTraitement(
      {
        reseau: v.reseau,
        options: v.options,
        contientVideo: v.medias.some((m) => medias.get(m.media_id)?.type === "video"),
        tailleVideo: Math.max(0, ...v.medias.map((m) => medias.get(m.media_id)).filter((m) => m?.type === "video").map((m) => m?.tailleOctets ?? 0)) || null,
      },
      prevueLe,
      maintenant,
      simulation
    ),
  }));
}

async function appliquerPremiersPassages(supabase: SupabaseClient, publication: Publication, deps: DependancesPublication, simulation: boolean) {
  if (!publication.prevue_le) return;
  const { data } = await supabase.from("publication_versions").select("id, reseau, options, medias").eq("publication_id", publication.id).eq("gestionnaire_id", publication.gestionnaire_id).eq("statut", "planifie");
  const versions = (data ?? []) as Pick<Version, "id" | "reseau" | "options" | "medias">[];
  const passages = await premiersPassages(supabase, publication.gestionnaire_id, versions, publication.prevue_le, maintenantDe(deps).getTime(), simulation);
  for (const p of passages) {
    if (p.debut === publication.prevue_le) continue;
    await supabase.from("publication_versions").update({ prochain_essai_le: p.debut }).eq("id", p.id).eq("gestionnaire_id", publication.gestionnaire_id).eq("statut", "planifie");
  }
}

const maintenantDe = (deps: DependancesPublication) => (deps.maintenant ?? (() => new Date()))();

// Rôles de la phase 7 : un responsable validera. Pour l'instant, le titulaire.
export function peutValider(acteur: Acteur, publication: Pick<Publication, "gestionnaire_id">) {
  return acteur.id === publication.gestionnaire_id;
}

export function titrePublication(p: Pick<Publication, "titre" | "texte_commun">) {
  const t = p.titre?.trim() || p.texte_commun.trim().split("\n")[0] || "Publication sans titre";
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}

// Statut d'ensemble d'une publication d'après ses versions.
export function statutDEnsemble(statuts: StatutPublication[], courant: StatutPublication): StatutPublication {
  if (statuts.length === 0) return courant;
  if (statuts.every((s) => s === "annule")) return "annule";
  if (statuts.includes("en_cours")) return "en_cours";
  if (statuts.includes("planifie")) return "planifie";
  if (statuts.includes("attente_confirmation")) return "attente_confirmation";
  if (statuts.includes("echec")) return "echec";
  if (statuts.every((s) => s === "publie" || s === "annule")) return "publie";
  return courant;
}

async function notifier(
  supabase: SupabaseClient,
  gestionnaireId: string,
  type: string,
  titre: string,
  message: string,
  publicationId: string
) {
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: gestionnaireId,
    type,
    titre: titre.slice(0, 200),
    message: message.slice(0, 500),
    lien: `/dashboard/publication/${publicationId}`,
  });
  if (error) console.error("[publication] Notification impossible", { type, code: error.code });
}
export { notifier as notifierPublication };

async function historiser(
  supabase: SupabaseClient,
  publication: Pick<Publication, "id" | "gestionnaire_id">,
  action: string,
  auteurId: string | null,
  commentaire?: string | null
) {
  await supabase.from("publication_validations").insert({
    publication_id: publication.id,
    gestionnaire_id: publication.gestionnaire_id,
    action,
    auteur_id: auteurId,
    commentaire: commentaire?.slice(0, 1000) || null,
  });
}
export { historiser as historiserPublication };

export async function lirePublication(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new ErreurPublication("Publication introuvable.", 404);
  const { data } = await supabase.from("publications").select(COLONNES_PUBLICATION).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurPublication("Publication introuvable.", 404);
  const { data: versions } = await supabase
    .from("publication_versions")
    .select(COLONNES_VERSION)
    .eq("publication_id", id)
    .eq("gestionnaire_id", gestionnaireId);
  return { publication: data as Publication, versions: ((versions ?? []) as Version[]).sort((a, b) => RESEAUX.indexOf(a.reseau) - RESEAUX.indexOf(b.reseau)) };
}

async function exigerModule(supabase: SupabaseClient, gestionnaireId: string): Promise<ReglagesPublication> {
  const reglages = await lireReglagesPublication(supabase, gestionnaireId);
  if (!reglages.moduleActif) throw new ErreurPublication("Le module de publication n'est pas activé pour votre compte.", 403);
  return reglages;
}

// ---------------------------------------------------------------------------
// Lecture et validation des entrées
// ---------------------------------------------------------------------------

const FORMATS_MEDIA: FormatMedia[] = ["4:5", "1:1", "9:16", "1.91:1", "original"];

function texte(v: unknown, max: number, champ: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new ErreurPublication(`${champ} invalide.`);
  if (v.length > max) throw new ErreurPublication(`${champ} : ${max} caractères au plus.`);
  return v;
}

function lireOptions(reseau: Reseau, v: unknown): Record<string, unknown> {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const garder: Record<string, unknown> = {};
  const bool = (k: string) => {
    if (typeof o[k] === "boolean") garder[k] = o[k];
  };
  const chaine = (k: string, max: number) => {
    if (typeof o[k] === "string" && o[k]) garder[k] = (o[k] as string).slice(0, max);
  };
  if (reseau === "tiktok") {
    chaine("confidentialite", 40);
    // Titre des photos (90 caractères) ; à défaut, la première ligne du texte.
    chaine("titre", 300);
    // Brouillon dans l'app TikTok (par défaut) ou publication directe.
    if (o.mode_tiktok === "direct" || o.mode_tiktok === "brouillon") garder.mode_tiktok = o.mode_tiktok;
    ["autoriser_commentaires", "autoriser_duo", "autoriser_stitch", "contenu_commercial", "marque_propre", "contenu_de_marque", "consentement_tiktok"].forEach(bool);
  }
  if (reseau === "youtube") {
    chaine("titre", 300);
    chaine("confidentialite", 20);
    chaine("miniature_id", 36);
    chaine("categorie", 10);
    bool("pour_enfants");
    if (Array.isArray(o.tags)) garder.tags = o.tags.filter((t): t is string => typeof t === "string").map((t) => t.trim().slice(0, 100)).filter(Boolean).slice(0, 50);
  }
  if (reseau === "facebook" || reseau === "linkedin") chaine("lien", 500);
  return garder;
}

export type VersionSaisie = {
  reseau: Reseau;
  format: FormatPublication;
  channel_account_id: string | null;
  texte: string;
  hashtags: string[];
  medias: ChoixMedia[];
  options: Record<string, unknown>;
  simulation_echec: boolean;
};

export function lireVersions(v: unknown): VersionSaisie[] {
  if (!Array.isArray(v) || v.length === 0) throw new ErreurPublication("Choisissez au moins un réseau.");
  const vus = new Set<Reseau>();
  return v.map((brut) => {
    const x = (brut ?? {}) as Record<string, unknown>;
    if (!RESEAUX.includes(x.reseau as Reseau)) throw new ErreurPublication("Réseau inconnu.");
    const reseau = x.reseau as Reseau;
    if (vus.has(reseau)) throw new ErreurPublication(`${LIBELLE_RESEAU[reseau]} est choisi deux fois.`);
    vus.add(reseau);
    const format = x.format as FormatPublication;
    if (!capacitesPublication(reseau).formats[format]) throw new ErreurPublication(`Format inconnu pour ${LIBELLE_RESEAU[reseau]}.`);
    const hashtags = Array.isArray(x.hashtags) ? x.hashtags : [];
    if (hashtags.length > 60) throw new ErreurPublication("Trop de hashtags.");
    const tags = [...new Set(hashtags.map((h) => (typeof h === "string" ? normaliserHashtag(h) : null)).filter((h): h is string => !!h))];
    const medias = Array.isArray(x.medias) ? x.medias : [];
    if (medias.length > 35) throw new ErreurPublication("Trop de médias.");
    const choix: ChoixMedia[] = medias.map((m) => {
      const c = (m ?? {}) as Record<string, unknown>;
      if (typeof c.media_id !== "string" || !/^[0-9a-f-]{36}$/i.test(c.media_id)) throw new ErreurPublication("Média invalide.");
      const format = FORMATS_MEDIA.includes(c.format as FormatMedia) ? (c.format as FormatMedia) : "original";
      return { media_id: c.media_id, format };
    });
    return {
      reseau,
      format,
      channel_account_id: typeof x.channel_account_id === "string" && x.channel_account_id ? x.channel_account_id : null,
      texte: texte(x.texte, 70000, `Texte ${LIBELLE_RESEAU[reseau]}`),
      hashtags: tags,
      medias: choix,
      options: lireOptions(reseau, x.options),
      simulation_echec: x.simulation_echec === true,
    };
  });
}

function lireDate(date: unknown, heure: unknown, fuseau: string): string | null {
  if (date === undefined || date === null || date === "") return null;
  if (typeof date !== "string" || typeof heure !== "string") throw new ErreurPublication("Date ou heure invalide.");
  const instant = localVersUtc(date, heure, fuseau);
  if (!instant) throw new ErreurPublication("Date ou heure invalide.");
  return instant.toISOString();
}

// Compte connecté cible : doit appartenir au gestionnaire et correspondre au réseau.
async function verifierComptes(supabase: SupabaseClient, gestionnaireId: string, versions: VersionSaisie[]) {
  const ids = versions.map((v) => v.channel_account_id).filter((x): x is string => !!x);
  if (ids.length === 0) return;
  const { data } = await supabase.from("channel_accounts").select("id, canal").eq("gestionnaire_id", gestionnaireId).in("id", ids);
  const comptes = new Map(((data ?? []) as { id: string; canal: string }[]).map((c) => [c.id, c.canal]));
  for (const v of versions) {
    if (!v.channel_account_id) continue;
    if (comptes.get(v.channel_account_id) !== v.reseau) throw new ErreurPublication(`Compte ${LIBELLE_RESEAU[v.reseau]} introuvable.`);
  }
}

// ---------------------------------------------------------------------------
// Enregistrement (création ou modification)
// ---------------------------------------------------------------------------

const MODIFIABLES: StatutPublication[] = ["brouillon", "a_valider", "planifie", "echec"];

export async function enregistrerPublication(
  supabase: SupabaseClient,
  acteur: Acteur,
  body: Record<string, unknown>,
  deps: DependancesPublication = {}
) {
  const gestionnaireId = acteur.id;
  const reglages = await exigerModule(supabase, gestionnaireId);
  const fuseau = await lireFuseau(supabase, gestionnaireId);
  const versions = lireVersions(body.versions);
  await verifierComptes(supabase, gestionnaireId, versions);
  const champs = {
    titre: texte(body.titre, 120, "Titre").trim() || null,
    texte_commun: texte(body.texteCommun, 70000, "Texte commun"),
    theme: texte(body.theme, 60, "Thème").trim() || null,
    prevue_le: lireDate(body.date, body.heure, fuseau),
    fuseau_horaire: estFuseau(fuseau) ? fuseau : FUSEAU_PAR_DEFAUT,
  };
  const maintenant = maintenantDe(deps).toISOString();

  let publication: Publication;
  if (body.id) {
    const lu = await lirePublication(supabase, gestionnaireId, body.id);
    publication = lu.publication;
    await exigerVideoYoutubeNonEnvoyee(supabase, gestionnaireId, lu.versions);
    if (!MODIFIABLES.includes(publication.statut) && !enCoursReprenable(publication, lu.versions)) {
      throw new ErreurPublication("Cette publication ne peut plus être modifiée (en cours, publiée ou annulée).", 409);
    }
    // Toute modification après la demande de validation repasse en brouillon.
    const retour = publication.statut !== "brouillon";
    const { error } = await supabase
      .from("publications")
      .update({
        ...champs,
        statut: "brouillon",
        validation_demandee_le: null,
        validee_par: null,
        validee_le: null,
        updated_at: maintenant,
      })
      .eq("id", publication.id)
      .eq("gestionnaire_id", gestionnaireId);
    if (error) throw new ErreurPublication("Enregistrement impossible.", 500);
    if (retour) await historiser(supabase, publication, "retour_brouillon", acteur.id, "Publication modifiée : nouvelle validation nécessaire.");
    await abandonnerEnvois(supabase, gestionnaireId, lu.versions.map((v) => v.id), deps);
    publication = { ...publication, ...champs, statut: "brouillon" };
    const garder = new Set(versions.map((v) => v.reseau));
    const supprimer = lu.versions.filter((v) => !garder.has(v.reseau)).map((v) => v.id);
    if (supprimer.length > 0) await supabase.from("publication_versions").delete().in("id", supprimer).eq("gestionnaire_id", gestionnaireId);
  } else {
    const { data, error } = await supabase
      .from("publications")
      .insert({ ...champs, gestionnaire_id: gestionnaireId, auteur_id: acteur.id, statut: "brouillon", validation_requise: reglages.validationRequise })
      .select(COLONNES_PUBLICATION)
      .single();
    if (error || !data) throw new ErreurPublication("Création impossible.", 500);
    publication = data as Publication;
  }

  for (const v of versions) {
    const ligne = {
      publication_id: publication.id,
      gestionnaire_id: gestionnaireId,
      reseau: v.reseau,
      format: v.format,
      channel_account_id: v.channel_account_id,
      texte: v.texte,
      hashtags: v.hashtags,
      medias: v.medias,
      options: v.options,
      // L'échec simulé n'a de sens qu'en simulation.
      simulation_echec: reglages.simulation && v.simulation_echec,
      statut: "brouillon",
      erreur: null,
      code_erreur: null,
      tentatives: 0,
      prochain_essai_le: null,
      updated_at: maintenant,
    };
    const { error } = await supabase.from("publication_versions").upsert(ligne, { onConflict: "publication_id,reseau" });
    if (error) throw new ErreurPublication("Enregistrement des versions impossible.", 500);
  }
  return { id: publication.id };
}

// ---------------------------------------------------------------------------
// Vérifications avant planification
// ---------------------------------------------------------------------------

export type Verification = {
  ok: boolean;
  erreurs: string[];
  versions: (ResultatVerification & { reseau: Reseau })[];
};

export async function verifierPublication(
  supabase: SupabaseClient,
  publication: Publication,
  versions: Version[],
  reglages: ReglagesPublication,
  deps: DependancesPublication = {},
  // « Publier maintenant » envoyé à valider : pas de date (publiée dès la validation).
  options: { immediat?: boolean } = {}
): Promise<Verification> {
  const erreurs: string[] = [];
  if (versions.length === 0) erreurs.push("Choisissez au moins un réseau.");
  if (options.immediat) {
    // Aucune date demandée.
  } else if (!publication.prevue_le) erreurs.push("Choisissez la date et l'heure de publication.");
  else if (new Date(publication.prevue_le).getTime() < maintenantDe(deps).getTime() - 60_000) {
    erreurs.push("La date de publication est passée : choisissez une date à venir.");
  }
  const ids = [...new Set(versions.flatMap((v) => v.medias.map((m) => m.media_id).concat(typeof v.options.miniature_id === "string" ? [v.options.miniature_id] : [])))];
  const medias = await mediasPourVerification(supabase, publication.gestionnaire_id, ids);
  const idsComptes = [...new Set(versions.map((v) => v.channel_account_id).filter((x): x is string => !!x))];
  const comptes = new Map<string, { canal: string; statut: string; nom: string | null }>();
  if (!reglages.simulation && idsComptes.length > 0) {
    const { data } = await supabase.from("channel_accounts").select("id, canal, statut, nom").eq("gestionnaire_id", publication.gestionnaire_id).in("id", idsComptes);
    for (const c of (data ?? []) as { id: string; canal: string; statut: string; nom: string | null }[]) comptes.set(c.id, c);
  }
  const resultats = versions.map((v) => {
    const r = verifierVersion(v, medias);
    if (!reglages.simulation && !connecteurReelDisponible(v.reseau)) r.erreurs.unshift(MESSAGE_CONNECTEUR_INDISPONIBLE(v.reseau));
    else if (!reglages.simulation) {
      const compte = v.channel_account_id ? comptes.get(v.channel_account_id) : undefined;
      if (!v.channel_account_id) r.erreurs.unshift(`Choisissez le compte ${capacitesPublication(v.reseau).libelle} sur lequel publier (connexion dans les Paramètres).`);
      else if (!compte || compte.canal !== v.reseau) r.erreurs.unshift(`Le compte ${capacitesPublication(v.reseau).libelle} choisi n'est plus connecté.`);
      else if (compte.statut !== "en_ligne") r.erreurs.unshift(`Le compte ${capacitesPublication(v.reseau).libelle} « ${compte.nom ?? ""} » doit être reconnecté dans les Paramètres.`);
    }
    return { reseau: v.reseau, ...r };
  });
  // Publication directe TikTok : réglages du compte relus chez TikTok
  // (creator_info) au moment de l'envoi ou de la validation.
  if (!reglages.simulation) {
    for (const r of resultats) {
      const v = versions.find((x) => x.reseau === r.reseau)!;
      if (v.reseau !== "tiktok" || v.options.mode_tiktok !== "direct" || r.erreurs.length > 0 || !v.channel_account_id) continue;
      if (!tiktokAudite() && v.options.confidentialite !== "SELF_ONLY") {
        r.erreurs.push(MESSAGE_TIKTOK_NON_AUDITE);
        continue;
      }
      try {
        const createur = await (deps.lireCreateurTiktok ?? lireCreateurTiktok)(supabase, publication.gestionnaire_id, v.channel_account_id);
        const video = v.medias.map((m) => medias.get(m.media_id)).find((m) => m?.type === "video");
        r.erreurs.push(...ecartsCreateurTiktok(v.options, createur, video?.dureeSecondes));
      } catch (e) {
        r.erreurs.push(messageErreurCreateurTiktok(e).message);
      }
    }
  }
  const ok = erreurs.length === 0 && resultats.every((r) => r.erreurs.length === 0);
  return { ok, erreurs, versions: resultats };
}

function exigerVerification(v: Verification) {
  if (v.ok) return;
  const messages = [...v.erreurs, ...v.versions.flatMap((x) => x.erreurs)];
  throw new ErreurPublication(messages[0] ?? "Publication incomplète.", 422, v);
}

async function changerStatut(
  supabase: SupabaseClient,
  publication: Publication,
  statut: StatutPublication,
  extra: Record<string, unknown>,
  versionsExtra: Record<string, unknown>,
  deps: DependancesPublication,
  depuis: StatutPublication[] = [publication.statut]
) {
  const maintenant = maintenantDe(deps).toISOString();
  const { data, error } = await supabase
    .from("publications")
    .update({ statut, ...extra, updated_at: maintenant })
    .eq("id", publication.id)
    .eq("gestionnaire_id", publication.gestionnaire_id)
    .in("statut", depuis)
    .select("id");
  if (error) throw new ErreurPublication("Mise à jour impossible.", 500);
  if (!data || data.length === 0) throw new ErreurPublication("La publication a changé entre-temps : rechargez la page.", 409);
  await supabase
    .from("publication_versions")
    .update({ statut, ...versionsExtra, updated_at: maintenant })
    .eq("publication_id", publication.id)
    .eq("gestionnaire_id", publication.gestionnaire_id)
    .in("statut", ["brouillon", "a_valider", "planifie", "echec"]);
}

async function planifier(
  supabase: SupabaseClient,
  publication: Publication,
  extra: Record<string, unknown>,
  deps: DependancesPublication,
  depuis: StatutPublication[]
) {
  await changerStatut(
    supabase,
    publication,
    "planifie",
    extra,
    { prochain_essai_le: publication.prevue_le, tentatives: 0, erreur: null, code_erreur: null, reserve_le: null },
    deps,
    depuis
  );
  const reglages = await lireReglagesPublication(supabase, publication.gestionnaire_id);
  await appliquerPremiersPassages(supabase, publication, deps, reglages.simulation);
}

// ---------------------------------------------------------------------------
// Circuit de validation
// ---------------------------------------------------------------------------

// « Envoyer à valider » (ou « Planifier » si la validation est désactivée).
// immediat : « Publier maintenant » avec validation obligatoire ; la date est
// effacée (prevue_le null) et la publication part dès sa validation.
export async function demanderValidation(supabase: SupabaseClient, acteur: Acteur, id: unknown, deps: DependancesPublication = {}, immediat = false) {
  const reglages = await exigerModule(supabase, acteur.id);
  if (immediat && !reglages.validationRequise) return publierMaintenant(supabase, acteur, id, deps);
  const { publication, versions } = await lirePublication(supabase, acteur.id, id);
  if (!["brouillon", "echec"].includes(publication.statut)) throw new ErreurPublication("Cette publication a déjà été envoyée.", 409);
  if (immediat) await exigerVideoYoutubeNonEnvoyee(supabase, acteur.id, versions);
  exigerVerification(await verifierPublication(supabase, publication, versions, reglages, deps, { immediat }));
  const maintenant = maintenantDe(deps).toISOString();
  const titre = titrePublication(publication);

  if (immediat) {
    await changerStatut(supabase, publication, "a_valider", { prevue_le: null, validation_requise: true, validation_demandee_le: maintenant, refus_commentaire: null }, {}, deps, ["brouillon", "echec"]);
    await historiser(supabase, publication, "demande", acteur.id, "À publier dès la validation.");
    await notifier(
      supabase,
      publication.gestionnaire_id,
      "publication_a_valider",
      `Publication à valider : ${titre}`,
      `${versions.map((v) => LIBELLE_RESEAU[v.reseau]).join(", ")} — publiée dès sa validation.`,
      publication.id
    );
    return { statut: "a_valider" as const };
  }

  if (!reglages.validationRequise) {
    await planifier(supabase, publication, { validation_requise: false, validee_par: acteur.id, validee_le: maintenant, refus_commentaire: null }, deps, ["brouillon", "echec"]);
    await historiser(supabase, publication, "planification", acteur.id, "Validation désactivée pour ce compte.");
    await notifier(supabase, publication.gestionnaire_id, "publication_validee", `Publication planifiée : ${titre}`, `Elle partira le ${formaterDateHeure(publication.prevue_le!, publication.fuseau_horaire)}.`, publication.id);
    return { statut: "planifie" as const };
  }

  await changerStatut(supabase, publication, "a_valider", { validation_requise: true, validation_demandee_le: maintenant, refus_commentaire: null }, {}, deps, ["brouillon", "echec"]);
  await historiser(supabase, publication, "demande", acteur.id);
  await notifier(
    supabase,
    publication.gestionnaire_id,
    "publication_a_valider",
    `Publication à valider : ${titre}`,
    `${versions.map((v) => LIBELLE_RESEAU[v.reseau]).join(", ")} — prévue le ${formaterDateHeure(publication.prevue_le!, publication.fuseau_horaire)}.`,
    publication.id
  );
  return { statut: "a_valider" as const };
}

export async function validerPublication(
  supabase: SupabaseClient,
  acteur: Acteur,
  id: unknown,
  commentaire: unknown,
  deps: DependancesPublication = {}
) {
  const reglages = await exigerModule(supabase, acteur.id);
  const { publication, versions } = await lirePublication(supabase, acteur.id, id);
  if (!peutValider(acteur, publication)) throw new ErreurPublication("Vous n'êtes pas autorisé à valider cette publication.", 403);
  if (publication.statut !== "a_valider") throw new ErreurPublication("Cette publication n'attend pas de validation.", 409);
  const maintenant = maintenantDe(deps).toISOString();
  // Sans date : envoyée avec « Publier maintenant », elle part dès la validation.
  const immediat = !publication.prevue_le;
  if (immediat) await exigerVideoYoutubeNonEnvoyee(supabase, acteur.id, versions);
  const aPlanifier = immediat ? { ...publication, prevue_le: maintenant } : publication;
  exigerVerification(await verifierPublication(supabase, aPlanifier, versions, reglages, deps));
  await planifier(supabase, aPlanifier, { ...(immediat ? { prevue_le: maintenant } : {}), validee_par: acteur.id, validee_le: maintenant, refus_commentaire: null }, deps, ["a_valider"]);
  const note = typeof commentaire === "string" ? commentaire.trim().slice(0, 1000) : "";
  await historiser(supabase, publication, "validation", acteur.id, note || null);
  await notifier(
    supabase,
    publication.gestionnaire_id,
    "publication_validee",
    `Publication validée : ${titrePublication(publication)}`,
    immediat ? "Elle part maintenant sur les réseaux choisis." : `Elle partira le ${formaterDateHeure(publication.prevue_le!, publication.fuseau_horaire)}.`,
    publication.id
  );
  return { statut: "planifie" as const, immediat };
}

export async function refuserPublication(
  supabase: SupabaseClient,
  acteur: Acteur,
  id: unknown,
  commentaire: unknown,
  deps: DependancesPublication = {}
) {
  await exigerModule(supabase, acteur.id);
  const { publication } = await lirePublication(supabase, acteur.id, id);
  if (!peutValider(acteur, publication)) throw new ErreurPublication("Vous n'êtes pas autorisé à refuser cette publication.", 403);
  if (publication.statut !== "a_valider") throw new ErreurPublication("Cette publication n'attend pas de validation.", 409);
  const note = typeof commentaire === "string" ? commentaire.trim().slice(0, 1000) : "";
  if (!note) throw new ErreurPublication("Expliquez en quelques mots ce qui doit être changé.");
  await changerStatut(supabase, publication, "brouillon", { refus_commentaire: note, validation_demandee_le: null }, {}, deps, ["a_valider"]);
  await historiser(supabase, publication, "refus", acteur.id, note);
  await notifier(supabase, publication.gestionnaire_id, "publication_refusee", `Publication refusée : ${titrePublication(publication)}`, note, publication.id);
  return { statut: "brouillon" as const };
}

// Glisser-déposer dans le calendrier. Une publication déjà validée garde sa
// validation, mais le changement doit être confirmé et il est historisé.
export async function changerDate(
  supabase: SupabaseClient,
  acteur: Acteur,
  body: Record<string, unknown>,
  deps: DependancesPublication = {}
) {
  await exigerModule(supabase, acteur.id);
  const { publication, versions } = await lirePublication(supabase, acteur.id, body.id);
  await exigerVideoYoutubeNonEnvoyee(supabase, acteur.id, versions);
  const reprenable = enCoursReprenable(publication, versions);
  const refus = refusDeplacement({ statut: publication.statut, reprenable });
  if (refus) throw new ErreurPublication(refus, 409);
  // Déjà validée : planifiée, ou envoi anticipé commencé sans rien de parti.
  const dejaValidee = publication.statut === "planifie" || reprenable;
  const prevue = lireDate(body.date, body.heure, publication.fuseau_horaire);
  if (!prevue) throw new ErreurPublication("Choisissez une date.");
  if (new Date(prevue).getTime() < maintenantDe(deps).getTime()) throw new ErreurPublication("Choisissez une date à venir.");
  if (dejaValidee && body.confirme !== true) {
    throw new ErreurPublication("Cette publication est déjà validée : confirmez le changement de date.", 409, { confirmation: true });
  }
  const maintenant = maintenantDe(deps).toISOString();
  const { error } = await supabase
    .from("publications")
    .update({ prevue_le: prevue, ...(reprenable ? { statut: "planifie" } : {}), updated_at: maintenant })
    .eq("id", publication.id)
    .eq("gestionnaire_id", acteur.id)
    .eq("statut", publication.statut);
  if (error) throw new ErreurPublication("Mise à jour impossible.", 500);
  if (dejaValidee) {
    const { data: planifiees } = await supabase
      .from("publication_versions")
      .update({ prochain_essai_le: prevue, updated_at: maintenant })
      .eq("publication_id", publication.id)
      .eq("gestionnaire_id", acteur.id)
      .eq("statut", "planifie")
      .select("id");
    // Vidéo déjà envoyée à l'avance pour l'ancienne date : refaite pour la nouvelle.
    await abandonnerEnvois(supabase, acteur.id, ((planifiees ?? []) as { id: string }[]).map((v) => v.id), deps);
    const reglages = await lireReglagesPublication(supabase, acteur.id);
    await appliquerPremiersPassages(supabase, { ...publication, prevue_le: prevue }, deps, reglages.simulation);
  }
  const avant = publication.prevue_le ? formaterDateHeure(publication.prevue_le, publication.fuseau_horaire) : "sans date";
  await historiser(supabase, publication, "changement_date", acteur.id, `${avant} → ${formaterDateHeure(prevue, publication.fuseau_horaire)}`);
  return { prevue_le: prevue };
}

export async function annulerPublication(supabase: SupabaseClient, acteur: Acteur, id: unknown, deps: DependancesPublication = {}) {
  await exigerModule(supabase, acteur.id);
  const { publication, versions } = await lirePublication(supabase, acteur.id, id);
  // Vidéo déjà chez YouTube : à annuler dans YouTube Studio. Avant l'envoi : libre.
  await exigerVideoYoutubeNonEnvoyee(supabase, acteur.id, versions);
  if (!["brouillon", "a_valider", "planifie", "echec", "attente_confirmation"].includes(publication.statut) && !enCoursReprenable(publication, versions)) {
    throw new ErreurPublication("Cette publication ne peut plus être annulée.", 409);
  }
  const maintenant = maintenantDe(deps).toISOString();
  const { data: annulees } = await supabase
    .from("publication_versions")
    .update({ statut: "annule", updated_at: maintenant })
    .eq("publication_id", publication.id)
    .eq("gestionnaire_id", acteur.id)
    .in("statut", ["brouillon", "a_valider", "planifie", "echec", "attente_confirmation"])
    .select("id");
  await abandonnerEnvois(supabase, acteur.id, ((annulees ?? []) as { id: string }[]).map((v) => v.id), deps);
  const { data: restantes } = await supabase.from("publication_versions").select("statut").eq("publication_id", publication.id);
  const statut = statutDEnsemble(((restantes ?? []) as { statut: StatutPublication }[]).map((v) => v.statut), "annule");
  await supabase
    .from("publications")
    .update({ statut: statut === "publie" ? "publie" : "annule", annulee_le: maintenant, updated_at: maintenant })
    .eq("id", publication.id)
    .eq("gestionnaire_id", acteur.id);
  await historiser(supabase, publication, "annulation", acteur.id);
  return { statut: "annule" as const };
}

export async function supprimerPublication(supabase: SupabaseClient, acteur: Acteur, id: unknown) {
  await exigerModule(supabase, acteur.id);
  const { publication } = await lirePublication(supabase, acteur.id, id);
  if (!["brouillon", "annule"].includes(publication.statut)) throw new ErreurPublication("Seul un brouillon ou une publication annulée peut être supprimé.", 409);
  await supabase.from("publications").delete().eq("id", publication.id).eq("gestionnaire_id", acteur.id);
}

// Relance des versions en échec d'une publication déjà validée.
export async function reessayerPublication(supabase: SupabaseClient, acteur: Acteur, id: unknown, deps: DependancesPublication = {}) {
  const reglages = await exigerModule(supabase, acteur.id);
  const { publication, versions } = await lirePublication(supabase, acteur.id, id);
  if (publication.statut !== "echec") throw new ErreurPublication("Aucun échec à relancer.", 409);
  if (!publication.validee_le) throw new ErreurPublication("Cette publication doit d'abord être validée.", 409);
  const enEchec = versions.filter((v) => v.statut === "echec");
  const verification = await verifierPublication(supabase, { ...publication, prevue_le: maintenantDe(deps).toISOString() }, enEchec, reglages, deps);
  exigerVerification(verification);
  const maintenant = maintenantDe(deps).toISOString();
  await supabase
    .from("publication_versions")
    .update({ statut: "planifie", tentatives: 0, prochain_essai_le: maintenant, erreur: null, code_erreur: null, reserve_le: null, updated_at: maintenant })
    .eq("publication_id", publication.id)
    .eq("gestionnaire_id", acteur.id)
    .eq("statut", "echec");
  await supabase.from("publications").update({ statut: "planifie", updated_at: maintenant }).eq("id", publication.id).eq("gestionnaire_id", acteur.id);
  await historiser(supabase, publication, "planification", acteur.id, "Nouvelle tentative après un échec.");
  return { statut: "planifie" as const };
}

// TikTok a refusé une publication directe faute d'audit « Direct Post »
// (ou elle a été arrêtée avant l'envoi pour la même raison) : la version
// TikTok passe en mode brouillon (envoi dans la boîte de réception de
// l'application TikTok, sans contrainte de visibilité) puis est relancée.
export async function renvoyerTiktokEnBrouillon(supabase: SupabaseClient, acteur: Acteur, id: unknown, deps: DependancesPublication = {}) {
  const { publication, versions } = await lirePublication(supabase, acteur.id, id);
  const v = versions.find((x) => x.reseau === "tiktok");
  if (publication.statut !== "echec" || !v || v.statut !== "echec") throw new ErreurPublication("Aucun échec TikTok à renvoyer.", 409);
  if (v.options.mode_tiktok !== "direct") throw new ErreurPublication("Cette publication TikTok est déjà en mode brouillon : utilisez « Réessayer ».", 409);
  const maintenant = maintenantDe(deps).toISOString();
  const { data, error } = await supabase
    .from("publication_versions")
    .update({ options: { ...v.options, mode_tiktok: "brouillon" }, updated_at: maintenant })
    .eq("id", v.id)
    .eq("gestionnaire_id", acteur.id)
    .eq("statut", "echec")
    .select("id");
  if (error) throw new ErreurPublication("Mise à jour impossible.", 500);
  if (!data || data.length === 0) throw new ErreurPublication("La publication a changé entre-temps : rechargez la page.", 409);
  await historiser(supabase, publication, "modification", acteur.id, "TikTok : renvoyée en brouillon dans l'application TikTok après le refus de la publication directe.");
  return reessayerPublication(supabase, acteur, publication.id, deps);
}

// « Publier maintenant » : sans validation obligatoire, un brouillon (ou un
// échec) est vérifié puis planifié à l'instant ; une publication déjà validée
// et programmée voit son heure avancée à maintenant (même verrou YouTube que
// le changement de date). Le planificateur l'envoie à son prochain passage.
export async function publierMaintenant(supabase: SupabaseClient, acteur: Acteur, id: unknown, deps: DependancesPublication = {}) {
  const reglages = await exigerModule(supabase, acteur.id);
  const { publication, versions } = await lirePublication(supabase, acteur.id, id);
  await exigerVideoYoutubeNonEnvoyee(supabase, acteur.id, versions);
  const maintenant = maintenantDe(deps).toISOString();
  const titre = titrePublication(publication);

  if (publication.statut === "brouillon" || publication.statut === "echec") {
    if (reglages.validationRequise) throw new ErreurPublication("Cette publication doit d'abord être validée : envoyez-la à valider.", 409);
    const aPublier = { ...publication, prevue_le: maintenant };
    exigerVerification(await verifierPublication(supabase, aPublier, versions, reglages, deps));
    const { error } = await supabase
      .from("publications")
      .update({ prevue_le: maintenant, updated_at: maintenant })
      .eq("id", publication.id)
      .eq("gestionnaire_id", acteur.id)
      .eq("statut", publication.statut);
    if (error) throw new ErreurPublication("Mise à jour impossible.", 500);
    await planifier(supabase, aPublier, { validation_requise: false, validee_par: acteur.id, validee_le: maintenant, refus_commentaire: null }, deps, ["brouillon", "echec"]);
    await historiser(supabase, publication, "planification", acteur.id, "Publication immédiate demandée.");
    await notifier(supabase, publication.gestionnaire_id, "publication_validee", `Publication lancée : ${titre}`, "Elle part maintenant sur les réseaux choisis.", publication.id);
    return { statut: "planifie" as const };
  }

  if (publication.statut === "planifie") {
    const { data, error } = await supabase
      .from("publications")
      .update({ prevue_le: maintenant, updated_at: maintenant })
      .eq("id", publication.id)
      .eq("gestionnaire_id", acteur.id)
      .eq("statut", "planifie")
      .select("id");
    if (error) throw new ErreurPublication("Mise à jour impossible.", 500);
    if (!data || data.length === 0) throw new ErreurPublication("La publication a changé entre-temps : rechargez la page.", 409);
    const { data: planifiees } = await supabase
      .from("publication_versions")
      .update({ prochain_essai_le: maintenant, updated_at: maintenant })
      .eq("publication_id", publication.id)
      .eq("gestionnaire_id", acteur.id)
      .eq("statut", "planifie")
      .select("id");
    await abandonnerEnvois(supabase, acteur.id, ((planifiees ?? []) as { id: string }[]).map((v) => v.id), deps);
    const avant = publication.prevue_le ? formaterDateHeure(publication.prevue_le, publication.fuseau_horaire) : "sans date";
    await historiser(supabase, publication, "changement_date", acteur.id, `${avant} → maintenant (publication immédiate)`);
    return { statut: "planifie" as const };
  }

  if (publication.statut === "a_valider") throw new ErreurPublication("Cette publication attend sa validation : validez-la d'abord.", 409);
  throw new ErreurPublication(refusDeplacement({ statut: publication.statut, reprenable: enCoursReprenable(publication, versions) }) ?? "Cette publication ne peut pas être publiée maintenant.", 409);
}

// TikTok : l'entreprise a confirmé la publication dans l'application.
export async function confirmerPublication(supabase: SupabaseClient, acteur: Acteur, versionId: unknown, deps: DependancesPublication = {}) {
  const reglages = await exigerModule(supabase, acteur.id);
  if (typeof versionId !== "string") throw new ErreurPublication("Version introuvable.", 404);
  const { data } = await supabase.from("publication_versions").select(COLONNES_VERSION).eq("id", versionId).eq("gestionnaire_id", acteur.id).maybeSingle();
  const version = data as Version | null;
  if (!version) throw new ErreurPublication("Version introuvable.", 404);
  if (version.statut !== "attente_confirmation" || !version.identifiant_externe) throw new ErreurPublication("Cette version n'attend pas de confirmation.", 409);
  const connecteur = connecteurPublication(version.reseau, { simulation: version.simulation && reglages.simulation });
  if (!connecteur.verifierConfirmation) throw new ErreurPublication("Confirmation impossible pour ce réseau.", 409);
  const resultat = await connecteur.verifierConfirmation({
    id: version.id,
    publicationId: version.publication_id,
    gestionnaireId: version.gestionnaire_id,
    reseau: version.reseau,
    format: version.format,
    channelAccountId: version.channel_account_id,
    texte: version.texte,
    hashtags: version.hashtags,
    medias: version.medias,
    options: version.options,
    identifiantExterne: version.identifiant_externe,
  }, { supabase, prevueLe: null, finPassage: Date.now() + 20_000, maintenant: () => maintenantDe(deps).getTime() });
  if (resultat.ok === "continuer") throw new ErreurPublication(`${LIBELLE_RESEAU[version.reseau]} n'indique pas encore la publication : publiez-la depuis l'application, puis réessayez dans quelques minutes.`, 409);
  if (!resultat.ok) throw new ErreurPublication(`${LIBELLE_RESEAU[version.reseau]} n'a pas encore reçu votre confirmation : ${resultat.message}`, 409);
  const maintenant = maintenantDe(deps).toISOString();
  await supabase
    .from("publication_versions")
    .update({ statut: "publie", lien_publie: resultat.lien, identifiant_externe: resultat.identifiantExterne, publie_le: maintenant, updated_at: maintenant })
    .eq("id", version.id)
    .eq("gestionnaire_id", acteur.id);
  const { publication } = await lirePublication(supabase, acteur.id, version.publication_id);
  await historiser(supabase, publication, "confirmation", acteur.id, `${LIBELLE_RESEAU[version.reseau]} confirmé dans l'application.`);
  await recalculerStatut(supabase, publication.id, deps);
  return { statut: "publie" as const };
}

// Met à jour le statut d'ensemble après un changement de version ; notifie
// quand toute la publication est publiée.
export async function recalculerStatut(supabase: SupabaseClient, publicationId: string, deps: DependancesPublication = {}) {
  const { data: p } = await supabase.from("publications").select(COLONNES_PUBLICATION).eq("id", publicationId).maybeSingle();
  if (!p) return null;
  const publication = p as Publication;
  const { data: v } = await supabase.from("publication_versions").select("statut").eq("publication_id", publicationId);
  const statut = statutDEnsemble(((v ?? []) as { statut: StatutPublication }[]).map((x) => x.statut), publication.statut);
  if (statut === publication.statut) return statut;
  const maintenant = maintenantDe(deps).toISOString();
  await supabase
    .from("publications")
    .update({ statut, ...(statut === "publie" ? { publiee_le: maintenant } : {}), updated_at: maintenant })
    .eq("id", publicationId);
  if (statut === "publie") {
    await notifier(supabase, publication.gestionnaire_id, "publication_publiee", `Publication en ligne : ${titrePublication(publication)}`, "Toutes les versions sont publiées.", publicationId);
  }
  return statut;
}

export type { MediaPublication };
