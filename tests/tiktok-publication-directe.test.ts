import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { ErreurApi } from "@/lib/publication/comptes/http";
import { demanderValidation, renvoyerTiktokEnBrouillon } from "@/lib/publication/publications";
import { MESSAGE_TIKTOK_NON_AUDITE } from "@/lib/publication/comptes/limites";
import { renvoiTiktokBrouillonPossible } from "@/lib/publication/interface-commun";
import { ecartsCreateurTiktok, verifierVersion, type VersionAVerifier } from "@/lib/publication/regles";
import { messageErreurCreateurTiktok } from "@/lib/publication/tiktok-direct";
import type { InfosCreateurTiktok } from "@/lib/publication/comptes/fournisseurs";

// ============================================================================
// Publication directe TikTok (règles d'interface de la Content Posting API) :
// réglages du compte (creator_info) relus quand la personne envoie la
// publication, blocage si TikTok indique que le compte ne peut pas publier,
// durée maximale, visibilité de la liste de TikTok, contenu commercial,
// titre des photos.
// ============================================================================

const G = "55555555-5555-4555-8555-555555555555";
const VIDEO = "abababab-abab-4bab-8bab-abababababab";
const T0 = new Date("2026-12-16T14:30:00Z");

const CREATEUR: InfosCreateurTiktok = {
  username: "entreprise",
  nickname: "Mon entreprise",
  avatarUrl: "https://exemple.invalid/avatar.jpg",
  confidentialites: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  commentairesDesactives: false,
  duoDesactive: false,
  stitchDesactive: false,
  dureeMaxSecondes: 60,
};

function preparer(options: Record<string, unknown>, dureeVideo = 30) {
  const base = new BaseMemoire();
  base.inserer("profils", { id: G, nom: "Entreprise test", est_admin: false, compte_test: false });
  base.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["publication"], validation_publication: true, publication_simulation: false });
  const compte = base.inserer("channel_accounts", { gestionnaire_id: G, canal: "tiktok", fournisseur: "tiktok", statut: "en_ligne", nom: "Mon TikTok" });
  base.inserer("medias_publication", {
    id: VIDEO,
    gestionnaire_id: G,
    type: "video",
    statut: "pret",
    chemin: `${G}/originaux/${VIDEO}.mp4`,
    type_mime: "video/mp4",
    taille_octets: 5_000_000,
    largeur: 1080,
    hauteur: 1920,
    duree_secondes: dureeVideo,
    formats: {},
  });
  const p = base.inserer("publications", { gestionnaire_id: G, titre: "Test", texte_commun: "", statut: "brouillon", prevue_le: new Date(T0.getTime() + 3600_000).toISOString(), fuseau_horaire: "Africa/Dakar" });
  base.inserer("publication_versions", {
    publication_id: p.id,
    gestionnaire_id: G,
    reseau: "tiktok",
    format: "video",
    channel_account_id: compte.id,
    texte: "Notre nouvelle offre",
    hashtags: [],
    medias: [{ media_id: VIDEO, format: "original" }],
    options: { mode_tiktok: "direct", confidentialite: "PUBLIC_TO_EVERYONE", consentement_tiktok: true, ...options },
    statut: "brouillon",
    tentatives: 0,
    simulation_echec: false,
  });
  return { base, supabase: base.client(), id: p.id as string };
}

const deps = (lire: () => Promise<InfosCreateurTiktok>) => ({ maintenant: () => T0, lireCreateurTiktok: lire, abandonnerEnvois: async () => {} });

describe("publication directe TikTok : compte relu à l'envoi", () => {
  beforeEach(() => {
    process.env.TIKTOK_DIRECT_POST_AUDITE = "1";
  });
  afterEach(() => {
    delete process.env.TIKTOK_DIRECT_POST_AUDITE;
  });

  it("TikTok indique que le compte ne peut pas publier (quota) : envoi bloqué avec un message clair, rien ne change", async () => {
    const { base, supabase, id } = preparer({});
    await expect(
      demanderValidation(supabase, { id: G }, id, deps(async () => {
        throw new ErreurApi("tiktok", 200, "spam_risk_too_many_posts", null);
      }))
    ).rejects.toThrow(/ne peut pas publier pour le moment/);
    expect(base.table("publications")[0].statut).toBe("brouillon");
  });

  it("vidéo plus longue que max_video_post_duration_sec : envoi bloqué", async () => {
    const { supabase, id } = preparer({}, 90);
    await expect(demanderValidation(supabase, { id: G }, id, deps(async () => CREATEUR))).rejects.toThrow(/trop longue pour ce compte TikTok/);
  });

  it("visibilité absente de privacy_level_options : envoi bloqué", async () => {
    const { supabase, id } = preparer({ confidentialite: "FOLLOWER_OF_CREATOR" });
    await expect(demanderValidation(supabase, { id: G }, id, deps(async () => CREATEUR))).rejects.toThrow(/visibilité choisie n'est pas proposée/);
  });

  it("tout est conforme : la publication passe à valider", async () => {
    const { supabase, id } = preparer({});
    expect(await demanderValidation(supabase, { id: G }, id, deps(async () => CREATEUR))).toEqual({ statut: "a_valider" });
  });

  it("messages des erreurs de creator_info", () => {
    expect(messageErreurCreateurTiktok(new ErreurApi("tiktok", 200, "spam_risk_user_banned_from_posting", null))).toMatchObject({ statut: 409 });
    expect(messageErreurCreateurTiktok(new Error("x")).message).toMatch(/Réessayez/);
  });
});

describe("règles de l'éditeur (publication directe)", () => {
  const version = (options: Record<string, unknown>, format: "video" | "photo" = "video"): VersionAVerifier => ({
    reseau: "tiktok",
    format,
    texte: "Texte",
    hashtags: [],
    medias: [],
    options: { mode_tiktok: "direct", consentement_tiktok: true, ...options },
  });

  it("visibilité obligatoire, sans valeur par défaut", () => {
    expect(verifierVersion(version({}), new Map()).erreurs.join(" ")).toMatch(/qui peut voir/);
  });

  it("contenu commercial activé sans choix : bloqué ; contenu de marque en « Moi uniquement » : bloqué", () => {
    expect(verifierVersion(version({ confidentialite: "PUBLIC_TO_EVERYONE", contenu_commercial: true }), new Map()).erreurs.join(" ")).toMatch(/contenu commercial/);
    expect(verifierVersion(version({ confidentialite: "SELF_ONLY", contenu_commercial: true, contenu_de_marque: true }), new Map()).erreurs.join(" ")).toMatch(/Moi uniquement/);
  });

  it("titre des photos limité à 90 caractères", () => {
    expect(verifierVersion(version({ confidentialite: "SELF_ONLY", titre: "a".repeat(91) }, "photo"), new Map()).erreurs.join(" ")).toMatch(/titre trop long/);
  });

  it("écarts avec creator_info", () => {
    expect(ecartsCreateurTiktok({ confidentialite: "SELF_ONLY" }, CREATEUR, 30)).toEqual([]);
    expect(ecartsCreateurTiktok({ confidentialite: "SELF_ONLY" }, CREATEUR, 61)[0]).toMatch(/trop longue/);
  });
});

describe("TikTok sans audit « Direct Post » (TIKTOK_DIRECT_POST_AUDITE absente)", () => {
  it("publication directe publique : envoi bloqué avant TikTok, « Moi uniquement » accepté", async () => {
    delete process.env.TIKTOK_DIRECT_POST_AUDITE;
    const { supabase, id } = preparer({});
    await expect(demanderValidation(supabase, { id: G }, id, deps(async () => CREATEUR))).rejects.toThrow(MESSAGE_TIKTOK_NON_AUDITE);
    const prive = preparer({ confidentialite: "SELF_ONLY" });
    expect(await demanderValidation(prive.supabase, { id: G }, prive.id, deps(async () => CREATEUR))).toEqual({ statut: "a_valider" });
  });

  it("échec unaudited_client… : proposé puis renvoyé en brouillon, relancé une seule fois", async () => {
    delete process.env.TIKTOK_DIRECT_POST_AUDITE;
    const { base, supabase, id } = preparer({});
    const p = base.table("publications")[0];
    Object.assign(p, { statut: "echec", validee_le: T0.toISOString() });
    const v = base.table("publication_versions")[0];
    Object.assign(v, { statut: "echec", tentatives: 1, code_erreur: "tiktok_unaudited_client_can_only_post_to_private_accounts", erreur: "refus" });
    expect(renvoiTiktokBrouillonPossible(v as never)).toBe(true);
    expect(await renvoyerTiktokEnBrouillon(supabase, { id: G }, id, deps(async () => CREATEUR))).toEqual({ statut: "planifie" });
    expect((v.options as Record<string, unknown>).mode_tiktok).toBe("brouillon");
    expect(v.statut).toBe("planifie");
    expect(v.tentatives).toBe(0);
    expect(v.code_erreur).toBeNull();
    expect(renvoiTiktokBrouillonPossible(v as never)).toBe(false);
    await expect(renvoyerTiktokEnBrouillon(supabase, { id: G }, id, deps(async () => CREATEUR))).rejects.toThrow(/Aucun échec TikTok/);
  });
});
