import { empreinteAppTiktok } from "@/lib/publication/comptes/comptes";
import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BaseMemoire, type Rpc } from "./base-memoire";
import { chiffrerCleApi, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import {
  ErreurCompte,
  jetonValide,
  lireComptePublication,
  signerState,
  surveillerComptesPublication,
  verifierState,
  type ComptePublication,
} from "@/lib/publication/comptes/comptes";
import { ErreurApi } from "@/lib/publication/comptes/http";
import {
  traduireErreurLinkedIn,
  traduireErreurMiniature,
  traduireErreurTiktok,
  traduireErreurYoutube,
  traduireRaisonTiktok,
} from "@/lib/canaux/publication/reel/erreurs";
import { decouper, lireJetonMedia, MO, resultatErreur, urlMediaTemporaire } from "@/lib/canaux/publication/reel/commun";
import { morceauxTiktok } from "@/lib/canaux/publication/reel/tiktok";
import { texteLinkedIn } from "@/lib/canaux/publication/reel/linkedin";
import { metadonneesYoutube, MORCEAU_YOUTUBE } from "@/lib/canaux/publication/reel/youtube";
import { consommerQuota, delaiAvantNouveauQuotaMs, jourQuota, MESSAGE_QUOTA_YOUTUBE } from "@/lib/canaux/publication/reel/quotas";
import { avanceYoutubeMs, debutTraitement } from "@/lib/publication/avance";
import { traiterPublications } from "@/lib/publication/planificateur";

// ============================================================================
// Phase 2b : vrais connecteurs LinkedIn, TikTok, YouTube. Renouvellement des
// jetons (et passage « à reconnecter »), erreurs des plateformes traduites,
// envoi par morceaux réparti sur plusieurs passages du planificateur, quotas
// YouTube. Réseau simulé par une fonction `requete` ; base en mémoire.
// ============================================================================

const G = "33333333-3333-4333-8333-333333333333";
const VID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const T0 = new Date("2026-12-15T10:00:00Z").getTime();

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.GOOGLE_YOUTUBE_CLIENT_ID = "client-youtube";
  process.env.GOOGLE_YOUTUBE_CLIENT_SECRET = "secret-youtube";
  process.env.TIKTOK_CLIENT_KEY = "cle-tiktok";
  process.env.TIKTOK_CLIENT_SECRET = "secret-tiktok";
  process.env.APP_URL = "https://app.akilai.sn";
});

// --- Outils -------------------------------------------------------------------

type Appel = { url: string; init?: RequestInit };

function json(corps: unknown, statut = 200, entetes: Record<string, string> = {}) {
  return new Response(JSON.stringify(corps), { status: statut, headers: { "Content-Type": "application/json", ...entetes } });
}

// Quota en mémoire (consommer_quota_api, migration 034).
function rpcQuota(): Rpc {
  const compteurs = new Map<string, number>();
  return (args) => {
    const cle = `${args.p_fournisseur}:${args.p_jour}:${args.p_compteur}`;
    const actuel = compteurs.get(cle) ?? 0;
    const q = Number(args.p_quantite);
    if (actuel + q > Number(args.p_limite)) return { data: false };
    compteurs.set(cle, actuel + q);
    return { data: true };
  };
}

function creerBase(quota: Rpc = rpcQuota()) {
  const base = new BaseMemoire({ envois_media: [{ colonnes: ["version_id", "media_id"] }] }, { consommer_quota_api: quota });
  base.inserer("profils", { id: G, nom: "Entreprise test", est_admin: false, compte_test: false });
  base.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["publication"], validation_publication: true, publication_simulation: false });
  return base;
}

function ajouterCompte(base: BaseMemoire, extra: Record<string, unknown> = {}) {
  return base.inserer("channel_accounts", {
    gestionnaire_id: G,
    canal: "youtube",
    fournisseur: "google",
    statut: "en_ligne",
    nom: "Ma chaîne",
    compte_externe_id: "UC123",
    type_compte: "chaine",
    infos_compte: { app: "youtube" },
    jeton_chiffre: chiffrerCleApi("acces-1"),
    jeton_expire_le: new Date(T0 + 3600_000).toISOString(),
    refresh_jeton_chiffre: chiffrerCleApi("refresh-1"),
    refresh_expire_le: null,
    alerte_expiration_le: null,
    ...extra,
  });
}

async function compte(supabase: SupabaseClient, id: string) {
  return (await lireComptePublication(supabase, G, id)) as ComptePublication;
}

// --- Renouvellement des jetons -------------------------------------------------

describe("renouvellement des jetons", () => {
  it("garde un jeton encore valable sans appeler le réseau", async () => {
    const base = creerBase();
    const supabase = base.client();
    const c = ajouterCompte(base);
    const appels: Appel[] = [];
    const jeton = await jetonValide(supabase, await compte(supabase, c.id as string), {
      maintenant: () => T0,
      requete: async (url, init) => (appels.push({ url, init }), json({})),
    });
    expect(jeton).toBe("acces-1");
    expect(appels).toHaveLength(0);
  });

  it("renouvelle un jeton qui expire dans moins de 5 min et le garde chiffré", async () => {
    const base = creerBase();
    const supabase = base.client();
    const c = ajouterCompte(base, { jeton_expire_le: new Date(T0 + 2 * 60_000).toISOString() });
    const appels: Appel[] = [];
    const jeton = await jetonValide(supabase, await compte(supabase, c.id as string), {
      maintenant: () => T0,
      requete: async (url, init) => {
        appels.push({ url, init });
        return json({ access_token: "acces-2", expires_in: 3599, scope: "https://www.googleapis.com/auth/youtube.upload", token_type: "Bearer" });
      },
    });
    expect(jeton).toBe("acces-2");
    expect(appels[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(String(appels[0].init?.body)).toContain("grant_type=refresh_token");
    const ligne = base.table("channel_accounts")[0];
    expect(ligne.jeton_chiffre).not.toContain("acces-2");
    expect(dechiffrerCleApi(ligne.jeton_chiffre as string)).toBe("acces-2");
    // Google ne renvoie pas de nouveau jeton de renouvellement : l'ancien reste.
    expect(dechiffrerCleApi(ligne.refresh_jeton_chiffre as string)).toBe("refresh-1");
    expect(new Date(ligne.jeton_expire_le as string).getTime()).toBe(T0 + 3599_000);
  });

  it("renouvellement refusé (invalid_grant) : compte « à reconnecter » et notification", async () => {
    const base = creerBase();
    const supabase = base.client();
    const c = ajouterCompte(base, { jeton_expire_le: new Date(T0 - 60_000).toISOString() });
    await expect(
      jetonValide(supabase, await compte(supabase, c.id as string), {
        maintenant: () => T0,
        requete: async () => json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400),
      })
    ).rejects.toMatchObject({ code: "a_reconnecter" });
    expect(base.table("channel_accounts")[0].statut).toBe("a_reconnecter");
    // Autorisation Google refusée : jetons chiffrés effacés.
    expect(base.table("channel_accounts")[0]).toMatchObject({ jeton_chiffre: null, refresh_jeton_chiffre: null, jeton_expire_le: null, refresh_expire_le: null });
    const notif = base.table("notifications");
    expect(notif).toHaveLength(1);
    expect(notif[0].type).toBe("compte_publication_a_reconnecter");
    expect(notif[0].lien).toBe("/dashboard/parametres#publication");
    // Jamais de jeton dans la notification.
    expect(JSON.stringify(notif[0])).not.toContain("refresh-1");
  });

  it("réseau injoignable pendant le renouvellement : erreur temporaire, compte inchangé", async () => {
    const base = creerBase();
    const supabase = base.client();
    const c = ajouterCompte(base, { jeton_expire_le: new Date(T0 + 60_000).toISOString() });
    const erreur = await jetonValide(supabase, await compte(supabase, c.id as string), {
      maintenant: () => T0,
      requete: async () => json({ error: "backend_error" }, 503),
    }).catch((e) => e);
    expect(erreur).toBeInstanceOf(ErreurCompte);
    expect(erreur.code).toBe("temporaire");
    expect(base.table("channel_accounts")[0].statut).toBe("en_ligne");
    expect(base.table("notifications")).toHaveLength(0);
  });

  it("compte sans jeton de renouvellement et expiré : à reconnecter", async () => {
    const base = creerBase();
    const supabase = base.client();
    const c = ajouterCompte(base, { refresh_jeton_chiffre: null, jeton_expire_le: new Date(T0 - 1000).toISOString() });
    await expect(jetonValide(supabase, await compte(supabase, c.id as string), { maintenant: () => T0 })).rejects.toMatchObject({ code: "a_reconnecter" });
    expect(base.table("channel_accounts")[0].statut).toBe("a_reconnecter");
  });

  it("surveillance : renouvelle avant expiration, signale les autorisations expirées, prévient une seule fois avant l'échéance", async () => {
    const base = creerBase();
    const supabase = base.client();
    const aRenouveler = ajouterCompte(base, { jeton_expire_le: new Date(T0 + 10 * 60_000).toISOString() });
    const expire = ajouterCompte(base, {
      canal: "linkedin",
      fournisseur: "linkedin",
      compte_externe_id: "urn:li:organization:1",
      type_compte: "page",
      infos_compte: { app: "linkedin" },
      refresh_jeton_chiffre: null,
      jeton_expire_le: new Date(T0 - 60_000).toISOString(),
    });
    const bientot = ajouterCompte(base, {
      canal: "tiktok",
      fournisseur: "tiktok",
      compte_externe_id: "open-id",
      type_compte: "compte",
      infos_compte: { app: "tiktok", cle_app: empreinteAppTiktok("cle-tiktok") },
      jeton_expire_le: new Date(T0 + 2 * 24 * 3600_000).toISOString(),
      refresh_expire_le: new Date(T0 + 3 * 24 * 3600_000).toISOString(),
    });
    const requete = async (url: string) => {
      expect(url).toBe("https://oauth2.googleapis.com/token");
      return json({ access_token: "acces-renouvele", expires_in: 3600 });
    };
    const bilan = await surveillerComptesPublication(supabase, { maintenant: () => T0, requete });
    expect(bilan).toEqual({ renouveles: 1, a_reconnecter: 1, alertes: 1 });
    const parId = (id: unknown) => base.table("channel_accounts").find((l) => l.id === id)!;
    expect(dechiffrerCleApi(parId(aRenouveler.id).jeton_chiffre as string)).toBe("acces-renouvele");
    expect(parId(expire.id).statut).toBe("a_reconnecter");
    expect(parId(bientot.id).alerte_expiration_le).not.toBeNull();
    // Deuxième passage : pas de nouvelle alerte.
    const bilan2 = await surveillerComptesPublication(supabase, { maintenant: () => T0 + 60_000, requete });
    expect(bilan2.alertes).toBe(0);
    expect(base.table("notifications").filter((n) => String(n.titre).includes("bientôt expirée"))).toHaveLength(1);
  });
});

// --- State OAuth ---------------------------------------------------------------

describe("state OAuth lié à la session", () => {
  it("accepte le state intact du bon fournisseur, refuse toute variation", () => {
    const state = signerState("youtube", G, "nonce-1", T0);
    expect(verifierState("youtube", state, "nonce-1", G, T0 + 1000)).toBe(G);
    expect(verifierState("tiktok", state, "nonce-1", G, T0 + 1000)).toBeNull();
    expect(verifierState("youtube", state, "autre-nonce", G, T0 + 1000)).toBeNull();
    expect(verifierState("youtube", state, "nonce-1", "44444444-4444-4444-8444-444444444444", T0 + 1000)).toBeNull();
    expect(verifierState("youtube", state, "nonce-1", G, T0 + 11 * 60_000)).toBeNull();
    const [payload, signature] = state.split(".");
    expect(verifierState("youtube", `${payload}x.${signature}`, "nonce-1", G, T0)).toBeNull();
  });
});

// --- Erreurs traduites ----------------------------------------------------------

describe("erreurs des plateformes traduites", () => {
  it("TikTok", () => {
    expect(traduireErreurTiktok(new ErreurApi("tiktok", 401, "access_token_invalid", null))).toMatchObject({ code: "a_reconnecter", reconnecter: true, definitif: true });
    expect(traduireErreurTiktok(new ErreurApi("tiktok", 403, "scope_not_authorized", null)).message).toContain("autorisation");
    const audit = traduireErreurTiktok(new ErreurApi("tiktok", 403, "unaudited_client_can_only_post_to_private_accounts", null));
    expect(audit.definitif).toBe(true);
    expect(audit.message).toContain("brouillon");
    expect(traduireErreurTiktok(new ErreurApi("tiktok", 429, "rate_limit_exceeded", null)).definitif).toBe(false);
    expect(traduireErreurTiktok(new ErreurApi("tiktok", 500, "internal", null)).definitif).toBe(false);
    expect(traduireErreurTiktok(new Error("réseau"))).toMatchObject({ code: "indisponible", definitif: false });
    expect(traduireRaisonTiktok("spam_risk_too_many_pending_share").message).toContain("5 par 24 h");
    expect(traduireRaisonTiktok("video_pull_failed").definitif).toBe(false);
    expect(traduireRaisonTiktok("auth_removed").reconnecter).toBe(true);
    expect(traduireRaisonTiktok("code_inconnu")).toMatchObject({ code: "tiktok_code_inconnu", definitif: true });
    expect(traduireRaisonTiktok("code_inconnu").message).toContain("code_inconnu");
    expect(traduireRaisonTiktok(null)).toMatchObject({ code: "tiktok_refus", definitif: true });
  });

  it("LinkedIn", () => {
    expect(traduireErreurLinkedIn(new ErreurApi("linkedin", 401, null, null))).toMatchObject({ reconnecter: true });
    expect(traduireErreurLinkedIn(new ErreurApi("linkedin", 403, null, null)).message).toContain("administrateur");
    expect(traduireErreurLinkedIn(new ErreurApi("linkedin", 422, null, "Content is a duplicate of urn:li:share:1")).code).toBe("linkedin_doublon");
    expect(traduireErreurLinkedIn(new ErreurApi("linkedin", 400, null, "bad"))).toMatchObject({ code: "linkedin_contenu", definitif: true });
    expect(traduireErreurLinkedIn(new ErreurApi("linkedin", 429, null, null)).definitif).toBe(false);
    expect(traduireErreurLinkedIn(new ErreurApi("linkedin", 502, null, null)).definitif).toBe(false);
  });

  it("YouTube", () => {
    expect(traduireErreurYoutube(new ErreurApi("youtube", 403, "quotaExceeded", null))).toMatchObject({ quota: true, definitif: false });
    expect(traduireErreurYoutube(new ErreurApi("youtube", 400, "uploadLimitExceeded", null)).quota).toBe(true);
    expect(traduireErreurYoutube(new ErreurApi("youtube", 401, null, null)).reconnecter).toBe(true);
    expect(traduireErreurYoutube(new ErreurApi("youtube", 400, "invalidTitle", null)).message).toContain("titre");
    expect(traduireErreurYoutube(new ErreurApi("youtube", 401, "youtubeSignupRequired", null)).code).toBe("a_reconnecter");
    expect(traduireErreurYoutube(new ErreurApi("youtube", 403, "youtubeSignupRequired", null)).code).toBe("youtube_sans_chaine");
    expect(traduireErreurYoutube(new ErreurApi("youtube", 503, null, null)).definitif).toBe(false);
    expect(traduireErreurMiniature(new ErreurApi("youtube", 403, "forbidden", null))).toContain("validée par téléphone");
  });

  it("aucun message ne contient de vocabulaire interdit ni de détail technique brut", () => {
    const messages = [
      traduireErreurTiktok(new ErreurApi("tiktok", 400, "invalid_params", "détail brut")).message,
      traduireErreurLinkedIn(new ErreurApi("linkedin", 400, null, "détail brut")).message,
      traduireErreurYoutube(new ErreurApi("youtube", 400, null, "détail brut")).message,
    ];
    for (const m of messages) {
      expect(m).not.toMatch(/commerçant/i);
      expect(m).not.toContain("détail brut");
    }
  });
});

// --- Envoi par morceaux -----------------------------------------------------------

describe("découpe en morceaux", () => {
  it("découpe simple : dernier morceau plus petit", () => {
    expect(decouper(20, 8)).toEqual([
      { debut: 0, fin: 7 },
      { debut: 8, fin: 15 },
      { debut: 16, fin: 19 },
    ]);
    expect(decouper(0, 8)).toEqual([]);
  });

  it("découpe TikTok : morceaux de 10 Mo, le dernier absorbe le reste, un seul morceau sous 5 Mo", () => {
    expect(morceauxTiktok(4 * MO)).toEqual({ tailleMorceau: 4 * MO, nombre: 1 });
    expect(morceauxTiktok(25 * MO)).toEqual({ tailleMorceau: 10 * MO, nombre: 2 });
    expect(morceauxTiktok(9 * MO)).toEqual({ tailleMorceau: 10 * MO, nombre: 1 });
    const parts = decouper(25 * MO, 10 * MO, true);
    expect(parts).toHaveLength(2);
    expect(parts[1]).toEqual({ debut: 10 * MO, fin: 25 * MO - 1 });
  });
});

// --- Quotas YouTube ----------------------------------------------------------------

describe("quotas YouTube", () => {
  it("journée de quota à l'heure du Pacifique et délai jusqu'au lendemain", () => {
    // 07:30 UTC le 15 = 23:30 le 14 à Los Angeles (UTC-8 en décembre).
    const d = new Date("2026-12-15T07:30:00Z");
    expect(jourQuota(d)).toBe("2026-12-14");
    expect(delaiAvantNouveauQuotaMs(d)).toBe(30 * 60_000 + 5 * 60_000);
    expect(jourQuota(new Date("2026-12-15T08:30:00Z"))).toBe("2026-12-15");
  });

  it("100 envois de vidéos par jour, compteur partagé", async () => {
    const base = creerBase();
    const supabase = base.client();
    const d = new Date(T0);
    for (let i = 0; i < 100; i++) expect(await consommerQuota(supabase, "envois_video", 1, d)).toBe(true);
    expect(await consommerQuota(supabase, "envois_video", 1, d)).toBe(false);
    // Le lendemain (heure du Pacifique), le compteur repart.
    expect(await consommerQuota(supabase, "envois_video", 1, new Date(T0 + 24 * 3600_000))).toBe(true);
    // Les unités ont leur propre compteur.
    expect(await consommerQuota(supabase, "unites", 50, d)).toBe(true);
  });

  it("quota refusé par Google : report au lendemain, sans échec", async () => {
    const base = creerBase();
    const supabase = base.client();
    const c = ajouterCompte(base);
    const ctx = { supabase, prevueLe: null, finPassage: T0 + 40_000, maintenant: () => T0 };
    const r = await resultatErreur(ctx, await compte(supabase, c.id as string), traduireErreurYoutube(new ErreurApi("youtube", 403, "quotaExceeded", null)));
    expect(r.ok).toBe("continuer");
    if (r.ok === "continuer") {
      expect(r.reprendreDansMs).toBe(delaiAvantNouveauQuotaMs(new Date(T0)));
      expect(r.message).toContain("Quota YouTube");
    }
    expect(base.table("channel_accounts")[0].statut).toBe("en_ligne");
  });
});

// --- Outils divers ------------------------------------------------------------------

describe("textes, adresses et heures de début", () => {
  it("texte LinkedIn : caractères réservés échappés, hashtags cliquables", () => {
    expect(texteLinkedIn("Promo (−20 %) chez nous", ["noel"])).toBe("Promo \\(−20 %\\) chez nous\n\n{hashtag|\\#|noel}");
    expect(texteLinkedIn("Voir #offre_du_jour !", [])).toBe("Voir {hashtag|\\#|offre\\_du\\_jour} !");
  });

  it("adresse temporaire d'un média : signée, limitée à la médiathèque, valable 1 h", () => {
    const url = urlMediaTemporaire({ chemin: `${G}/originaux/${VID}.jpg`, typeMime: "image/jpeg" }, T0);
    expect(url.startsWith("https://app.akilai.sn/api/publication/media/")).toBe(true);
    const jeton = url.split("/").pop()!;
    expect(lireJetonMedia(jeton, T0 + 1000)).toEqual({ chemin: `${G}/originaux/${VID}.jpg`, typeMime: "image/jpeg" });
    expect(lireJetonMedia(jeton, T0 + 61 * 60_000)).toBeNull();
    expect(lireJetonMedia(jeton.slice(0, -2) + "xx", T0)).toBeNull();
    const ailleurs = urlMediaTemporaire({ chemin: `${G}/../autre/fichier.jpg`, typeMime: "image/jpeg" }, T0).split("/").pop()!;
    expect(lireJetonMedia(ailleurs, T0)).toBeNull();
  });

  it("début du traitement : YouTube public au plus tard selon la taille, LinkedIn vidéo 30 min, TikTok à l'heure", () => {
    const prevue = new Date(T0 + 24 * 3600_000).toISOString();
    const t = (v: Parameters<typeof debutTraitement>[0], sim = false) => new Date(debutTraitement(v, prevue, T0, sim)).getTime();
    // 10 min de marge + 1 min par tranche de 20 Mio ; taille inconnue = 50 Mio ; plafond 60 min.
    expect(avanceYoutubeMs(5 * 1024 * 1024)).toBe(11 * 60_000);
    expect(avanceYoutubeMs(50 * 1024 * 1024)).toBe(13 * 60_000);
    expect(avanceYoutubeMs(null)).toBe(13 * 60_000);
    expect(avanceYoutubeMs(5 * 1024 * 1024 * 1024)).toBe(60 * 60_000);
    expect(t({ reseau: "youtube", options: {}, contientVideo: true, tailleVideo: 30 * 1024 * 1024 })).toBe(Date.parse(prevue) - 12 * 60_000);
    expect(t({ reseau: "youtube", options: {}, contientVideo: true })).toBe(Date.parse(prevue) - 13 * 60_000);
    expect(t({ reseau: "youtube", options: { confidentialite: "unlisted" }, contientVideo: true })).toBe(Date.parse(prevue));
    expect(t({ reseau: "linkedin", options: {}, contientVideo: true })).toBe(Date.parse(prevue) - 30 * 60_000);
    expect(t({ reseau: "linkedin", options: {}, contientVideo: false })).toBe(Date.parse(prevue));
    expect(t({ reseau: "tiktok", options: {}, contientVideo: true })).toBe(Date.parse(prevue));
    expect(t({ reseau: "youtube", options: {}, contientVideo: true }, true)).toBe(Date.parse(prevue));
    // Jamais dans le passé.
    const proche = new Date(T0 + 10 * 60_000).toISOString();
    expect(debutTraitement({ reseau: "youtube", options: {}, contientVideo: true }, proche, T0)).toBe(new Date(T0).toISOString());
  });

  it("métadonnées YouTube : publication programmée native (privée + publishAt) seulement si public et assez loin", () => {
    const version = { texte: "Notre atelier", hashtags: ["artisanat"], options: { titre: "Visite", confidentialite: "public" } };
    const loin = metadonneesYoutube(version, new Date(T0 + 3600_000).toISOString(), T0);
    expect(loin.status).toMatchObject({ privacyStatus: "private", publishAt: new Date(T0 + 3600_000).toISOString() });
    expect(loin.snippet.title).toBe("Visite");
    const proche = metadonneesYoutube(version, new Date(T0 + 60_000).toISOString(), T0);
    expect(proche.status.privacyStatus).toBe("public");
    expect("publishAt" in proche.status).toBe(false);
    const nonRepertoriee = metadonneesYoutube({ ...version, options: { ...version.options, confidentialite: "unlisted" } }, new Date(T0 + 3600_000).toISOString(), T0);
    expect(nonRepertoriee.status.privacyStatus).toBe("unlisted");
  });
});

// --- YouTube de bout en bout : envoi réparti sur plusieurs passages ----------------

function faussesApis(taille: number, horloge: { t: number }, options: { pasDeRange?: boolean } = {}) {
  const fichier = Buffer.alloc(taille, 7);
  const recu: Buffer[] = [];
  const appels: Appel[] = [];
  let recus = 0;
  const requete = async (url: string, init: RequestInit = {}) => {
    appels.push({ url, init });
    const entetes = (init.headers ?? {}) as Record<string, string>;
    // Stockage Supabase (URL signée), lecture par plage.
    if (url.startsWith("https://stockage.test/")) {
      const m = /bytes=(\d+)-(\d+)/.exec(entetes.Range ?? "");
      if (options.pasDeRange || !m) return new Response(new Uint8Array(fichier), { status: 200 });
      return new Response(new Uint8Array(fichier.subarray(Number(m[1]), Number(m[2]) + 1)), { status: 206 });
    }
    if (url.startsWith("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable")) {
      expect(entetes.Authorization).toBe("Bearer acces-1");
      return new Response(null, { status: 200, headers: { Location: "https://www.googleapis.com/upload/session/abc" } });
    }
    if (url === "https://www.googleapis.com/upload/session/abc") {
      const plage = entetes["Content-Range"];
      const etat = () =>
        recus === 0 ? new Response(null, { status: 308 }) : new Response(null, { status: 308, headers: { Range: `bytes=0-${recus - 1}` } });
      if (plage.startsWith("bytes */")) return etat();
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(plage)!;
      expect(Number(m[1])).toBe(recus);
      const corps = Buffer.from(init.body as Uint8Array);
      expect(corps.length).toBe(Number(m[2]) - Number(m[1]) + 1);
      recu.push(corps);
      recus = Number(m[2]) + 1;
      // Chaque morceau prend 10 s.
      horloge.t += 10_000;
      if (recus === taille) return json({ id: "video-123" }, 200);
      return etat();
    }
    throw new Error(`Appel inattendu : ${url}`);
  };
  return { requete, appels, recu: () => Buffer.concat(recu), recus: () => recus };
}

function avecStockage(supabase: SupabaseClient) {
  const s = supabase as unknown as Record<string, unknown>;
  s.storage = { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://stockage.test/video.mp4?token=x" }, error: null }) }) };
  return supabase;
}

function preparerVersionYoutube(base: BaseMemoire, taille: number, prevueLe: string, prochainEssai: string) {
  const c = ajouterCompte(base, { jeton_expire_le: new Date(T0 + 30 * 24 * 3600_000).toISOString() });
  base.inserer("medias_publication", {
    id: VID,
    gestionnaire_id: G,
    type: "video",
    statut: "pret",
    chemin: `${G}/originaux/${VID}.mp4`,
    type_mime: "video/mp4",
    taille_octets: taille,
    largeur: 1920,
    hauteur: 1080,
    duree_secondes: 60,
    formats: {},
  });
  const p = base.inserer("publications", { gestionnaire_id: G, titre: "Visite de l'atelier", statut: "planifie", prevue_le: prevueLe });
  const v = base.inserer("publication_versions", {
    publication_id: p.id,
    gestionnaire_id: G,
    reseau: "youtube",
    format: "video",
    channel_account_id: c.id,
    texte: "Visite de notre atelier",
    hashtags: [],
    medias: [{ media_id: VID, format: "original" }],
    options: { titre: "Visite de l'atelier", confidentialite: "public" },
    statut: "planifie",
    prochain_essai_le: prochainEssai,
    tentatives: 0,
    simulation_echec: false,
  });
  return { p, v };
}

describe("YouTube : envoi par morceaux sur plusieurs passages du planificateur", () => {
  it("reprend là où YouTube s'est arrêté, programme la vidéo (publishAt) puis la marque publiée à l'heure prévue", async () => {
    const base = creerBase();
    const supabase = avecStockage(base.client());
    const taille = 3 * MORCEAU_YOUTUBE + 1000;
    const prevue = new Date(T0 + 90 * 60_000).toISOString();
    const { v } = preparerVersionYoutube(base, taille, prevue, new Date(T0).toISOString());
    const horloge = { t: 1_000_000 };
    const apis = faussesApis(taille, horloge);
    const deps = { requete: apis.requete, horloge: () => horloge.t };
    const version = () => base.table("publication_versions").find((l) => l.id === v.id)!;

    // Passage 1 : budget de 40 s, 10 s par morceau, marge de 12 s → 3 morceaux.
    let maintenant = T0;
    let bilan = await traiterPublications(supabase, { ...deps, maintenant: () => new Date(maintenant) });
    expect(bilan.en_cours).toBe(1);
    expect(apis.recus()).toBe(3 * MORCEAU_YOUTUBE);
    expect(version().statut).toBe("planifie");
    expect(version().tentatives).toBe(0);
    expect(version().code_erreur).toBeNull();
    const envoi = base.table("envois_media")[0];
    expect(Number(envoi.octets_envoyes)).toBe(3 * MORCEAU_YOUTUBE);
    // L'adresse de session est chiffrée en base.
    expect(String(envoi.etat_chiffre)).not.toContain("upload/session");
    // Métadonnées : privée + publishAt (publication programmée native).
    const init = apis.appels.find((a) => a.url.includes("uploadType=resumable"))!.init!;
    expect(JSON.parse(String(init.body)).status).toMatchObject({ privacyStatus: "private", publishAt: prevue });

    // Passage 2 (5 s plus tard) : état relu chez YouTube, dernier morceau, vidéo envoyée.
    maintenant = Date.parse(version().prochain_essai_le as string);
    horloge.t += 60_000;
    bilan = await traiterPublications(supabase, { ...deps, maintenant: () => new Date(maintenant) });
    expect(bilan.en_cours).toBe(1);
    expect(apis.recus()).toBe(taille);
    expect(apis.recu().equals(Buffer.alloc(taille, 7))).toBe(true);
    expect(base.table("envois_media")[0].identifiant_externe).toBe("video-123");
    expect(base.table("envois_media")[0].statut).toBe("pret");
    // En attente de l'heure prévue, sans tentative comptée.
    expect(version().statut).toBe("planifie");
    expect(Date.parse(version().prochain_essai_le as string)).toBe(Date.parse(prevue));
    // Un seul envoi de vidéo compté dans le quota.
    expect(base.appelsRpc.filter((a) => a.args.p_compteur === "envois_video")).toHaveLength(1);

    // Passage 3, à l'heure prévue : publiée (YouTube l'a rendue publique lui-même).
    maintenant = Date.parse(prevue);
    horloge.t += 60_000;
    const avant = apis.appels.length;
    bilan = await traiterPublications(supabase, { ...deps, maintenant: () => new Date(maintenant) });
    expect(bilan.publiees).toBe(1);
    expect(version().statut).toBe("publie");
    expect(version().lien_publie).toBe("https://www.youtube.com/watch?v=video-123");
    expect(version().identifiant_externe).toBe("video-123");
    expect(version().tentatives).toBe(0);
    // Aucun nouvel envoi.
    expect(apis.appels.slice(avant).some((a) => a.url.includes("upload"))).toBe(false);
  });

  it("stockage sans lecture par plage : le fichier entier est lu une fois puis découpé", async () => {
    const base = creerBase();
    const supabase = avecStockage(base.client());
    const taille = MORCEAU_YOUTUBE + 10;
    const { v } = preparerVersionYoutube(base, taille, new Date(T0).toISOString(), new Date(T0).toISOString());
    const horloge = { t: 0 };
    const apis = faussesApis(taille, horloge, { pasDeRange: true });
    const bilan = await traiterPublications(supabase, { requete: apis.requete, horloge: () => horloge.t, maintenant: () => new Date(T0) });
    expect(bilan.publiees).toBe(1);
    expect(apis.appels.filter((a) => a.url.startsWith("https://stockage.test/"))).toHaveLength(1);
    expect(base.table("publication_versions").find((l) => l.id === v.id)!.statut).toBe("publie");
  });

  it("quota d'envois du jour atteint : la version attend le lendemain, sans échec ni tentative", async () => {
    const base = creerBase(() => ({ data: false }));
    const supabase = avecStockage(base.client());
    const { v } = preparerVersionYoutube(base, 1000, new Date(T0 + 3600_000).toISOString(), new Date(T0).toISOString());
    const horloge = { t: 0 };
    const apis = faussesApis(1000, horloge);
    const bilan = await traiterPublications(supabase, { requete: apis.requete, horloge: () => horloge.t, maintenant: () => new Date(T0) });
    expect(bilan.en_cours).toBe(1);
    expect(bilan.echecs).toBe(0);
    const ligne = base.table("publication_versions").find((l) => l.id === v.id)!;
    expect(ligne.statut).toBe("planifie");
    expect(ligne.tentatives).toBe(0);
    expect(ligne.code_erreur).toBe("report");
    expect(ligne.erreur).toBe(MESSAGE_QUOTA_YOUTUBE);
    expect(Date.parse(ligne.prochain_essai_le as string)).toBe(T0 + delaiAvantNouveauQuotaMs(new Date(T0)));
    // Aucun appel à YouTube.
    expect(apis.appels).toHaveLength(0);
  });

  it("compte à reconnecter : échec définitif clair, sans appel à YouTube", async () => {
    const base = creerBase();
    const supabase = avecStockage(base.client());
    const { v } = preparerVersionYoutube(base, 1000, new Date(T0).toISOString(), new Date(T0).toISOString());
    base.table("channel_accounts")[0].statut = "a_reconnecter";
    const horloge = { t: 0 };
    const apis = faussesApis(1000, horloge);
    const bilan = await traiterPublications(supabase, { requete: apis.requete, horloge: () => horloge.t, maintenant: () => new Date(T0) });
    expect(bilan.echecs).toBe(1);
    const ligne = base.table("publication_versions").find((l) => l.id === v.id)!;
    expect(ligne.statut).toBe("echec");
    expect(ligne.code_erreur).toBe("a_reconnecter");
    expect(String(ligne.erreur)).toContain("reconnecté dans les Paramètres");
    expect(apis.appels).toHaveLength(0);
  });
});

describe("TikTok : passage de la sandbox à la production", () => {
  it("empreinte de la client key, jamais la clé ; compte sans empreinte ou d'une autre app à reconnecter", async () => {
    const { empreinteAppTiktok, appTiktokChangee } = await import("@/lib/publication/comptes/comptes");
    const prod = empreinteAppTiktok("cle-production")!;
    expect(prod).toHaveLength(16);
    expect(prod).not.toContain("cle");
    expect(empreinteAppTiktok("cle-sandbox")).not.toBe(prod);
    expect(appTiktokChangee({ canal: "tiktok", infos_compte: { app: "tiktok" } }, prod)).toBe(true);
    expect(appTiktokChangee({ canal: "tiktok", infos_compte: { app: "tiktok", cle_app: empreinteAppTiktok("cle-sandbox") } }, prod)).toBe(true);
    expect(appTiktokChangee({ canal: "tiktok", infos_compte: { app: "tiktok", cle_app: prod } }, prod)).toBe(false);
    expect(appTiktokChangee({ canal: "youtube", infos_compte: {} }, prod)).toBe(false);
    expect(appTiktokChangee({ canal: "tiktok", infos_compte: {} }, null)).toBe(false);
  });
});
