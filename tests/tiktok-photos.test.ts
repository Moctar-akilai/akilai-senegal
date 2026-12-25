import { empreinteAppTiktok } from "@/lib/publication/comptes/comptes";
import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BaseMemoire } from "./base-memoire";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { lireJetonMedia } from "@/lib/canaux/publication/reel/commun";
import { traduireRaisonTiktok } from "@/lib/canaux/publication/reel/erreurs";
import { cheminJpegTiktok, convertirEnJpeg, couperUtf16, titrePhotoTiktok } from "@/lib/canaux/publication/reel/tiktok";
import { traiterPublications } from "@/lib/publication/planificateur";
import { verifierVersion, type VersionAVerifier } from "@/lib/publication/regles";
import { fichierVerificationTiktok } from "@/lib/publication/verification-tiktok";
import type { MediaPublication } from "@/lib/canaux/publication/types";

// ============================================================================
// TikTok, photos (mode brouillon) : adresses des images sur app.akilai.sn,
// conversion des PNG en JPEG sans toucher à l'original, statut relu chez
// TikTok et gardé (suivi_reseau), échec affiché avec le motif traduit (jamais
// d'envoi raté montré comme parti), limites des photos dans l'éditeur,
// fichier de vérification du préfixe d'URL.
// ============================================================================

const G = "44444444-4444-4444-8444-444444444444";
const PNG = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const JPG = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const T0 = new Date("2026-12-16T14:30:00Z").getTime();

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.TIKTOK_CLIENT_KEY = "cle-tiktok";
  process.env.TIKTOK_CLIENT_SECRET = "secret-tiktok";
  process.env.APP_URL = "https://app.akilai.sn";
});

function json(corps: unknown, statut = 200) {
  return new Response(JSON.stringify(corps), { status: statut, headers: { "Content-Type": "application/json" } });
}

// Stockage simulé : lecture des fichiers, envois gardés.
function avecStockage(supabase: SupabaseClient, fichiers: Map<string, Buffer>, envois: { chemin: string; octets: Buffer; type: string }[]) {
  const s = supabase as unknown as Record<string, unknown>;
  s.storage = {
    from: () => ({
      download: async (chemin: string) => {
        const f = fichiers.get(chemin);
        return f ? { data: new Blob([new Uint8Array(f)]), error: null } : { data: null, error: { message: "absent" } };
      },
      upload: async (chemin: string, octets: Buffer, options: { contentType: string }) => {
        envois.push({ chemin, octets, type: options.contentType });
        fichiers.set(chemin, octets);
        return { data: { path: chemin }, error: null };
      },
    }),
  };
  return supabase;
}

async function preparer() {
  const base = new BaseMemoire({ envois_media: [{ colonnes: ["version_id", "media_id"] }] });
  base.inserer("profils", { id: G, nom: "Entreprise test", est_admin: false, compte_test: false });
  base.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["publication"], validation_publication: true, publication_simulation: false });
  const compte = base.inserer("channel_accounts", {
    gestionnaire_id: G,
    canal: "tiktok",
    fournisseur: "tiktok",
    statut: "en_ligne",
    nom: "Mon TikTok",
    compte_externe_id: "open-id",
    type_compte: "compte",
    infos_compte: { app: "tiktok", username: "entreprise", cle_app: empreinteAppTiktok("cle-tiktok") },
    jeton_chiffre: chiffrerCleApi("acces-tiktok"),
    jeton_expire_le: new Date(T0 + 24 * 3600_000).toISOString(),
    refresh_jeton_chiffre: chiffrerCleApi("refresh-tiktok"),
    refresh_expire_le: new Date(T0 + 300 * 24 * 3600_000).toISOString(),
    alerte_expiration_le: null,
  });
  // Une photo PNG transparente (originale) et une photo JPEG déclinée en 9:16.
  const png = await sharp({ create: { width: 40, height: 60, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const jpeg916 = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 200, g: 100, b: 50 } } }).jpeg().toBuffer();
  const fichiers = new Map<string, Buffer>([
    [`${G}/originaux/${PNG}.png`, png],
    [`${G}/formats/${JPG}/9x16.jpg`, jpeg916],
  ]);
  base.inserer("medias_publication", {
    id: PNG,
    gestionnaire_id: G,
    type: "image",
    statut: "pret",
    chemin: `${G}/originaux/${PNG}.png`,
    type_mime: "image/png",
    taille_octets: png.length,
    largeur: 40,
    hauteur: 60,
    duree_secondes: null,
    formats: {},
  });
  base.inserer("medias_publication", {
    id: JPG,
    gestionnaire_id: G,
    type: "image",
    statut: "pret",
    chemin: `${G}/originaux/${JPG}.jpg`,
    type_mime: "image/jpeg",
    taille_octets: 600_000,
    largeur: 1080,
    hauteur: 2400,
    duree_secondes: null,
    formats: { "9:16": { chemin: `${G}/formats/${JPG}/9x16.jpg`, largeur: 1080, hauteur: 1920, mode: "recadrage" } },
  });
  const p = base.inserer("publications", { gestionnaire_id: G, titre: "Nouveautés", statut: "planifie", prevue_le: new Date(T0).toISOString() });
  const v = base.inserer("publication_versions", {
    publication_id: p.id,
    gestionnaire_id: G,
    reseau: "tiktok",
    format: "photo",
    channel_account_id: compte.id,
    texte: "Nos nouveautés 🎉 de la semaine\nDeuxième ligne",
    hashtags: ["promo"],
    medias: [
      { media_id: PNG, format: "original" },
      { media_id: JPG, format: "9:16" },
    ],
    options: {},
    statut: "planifie",
    prochain_essai_le: new Date(T0).toISOString(),
    tentatives: 0,
    simulation_echec: false,
  });
  const envois: { chemin: string; octets: Buffer; type: string }[] = [];
  const supabase = avecStockage(base.client(), fichiers, envois);
  return { base, supabase, v, envois, png };
}

describe("TikTok photos : envoi, statut et échec", () => {
  it("adresses sur app.akilai.sn, PNG converti en JPEG à part, statut gardé, puis échec traduit quand TikTok échoue", async () => {
    const { base, supabase, v, envois, png } = await preparer();
    const appels: { url: string; corps: unknown }[] = [];
    let statutTiktok: Record<string, unknown> = { status: "PROCESSING_DOWNLOAD" };
    const requete = async (url: string, init?: RequestInit) => {
      appels.push({ url, corps: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.endsWith("/post/publish/content/init/")) return json({ data: { publish_id: "p_inbox_url~v2.123" }, error: { code: "ok" } });
      if (url.endsWith("/post/publish/status/fetch/")) return json({ data: statutTiktok, error: { code: "ok" } });
      throw new Error(`Appel inattendu : ${url}`);
    };
    const notifierEquipe = async () => ({ envoyes: 0, raison: "desactive" as const });
    const version = () => base.table("publication_versions").find((l) => l.id === v.id)!;

    // Passage 1 : lancement, TikTok télécharge encore.
    let bilan = await traiterPublications(supabase, { requete, notifierEquipe, maintenant: () => new Date(T0) });
    expect(bilan.en_cours).toBe(1);
    const init = appels.find((a) => a.url.endsWith("/content/init/"))!.corps as {
      post_mode: string;
      media_type: string;
      post_info: { title: string };
      source_info: { source: string; photo_images: string[]; photo_cover_index: number };
    };
    expect(init.post_mode).toBe("MEDIA_UPLOAD");
    expect(init.media_type).toBe("PHOTO");
    expect(init.post_info.title).toBe("Nos nouveautés 🎉 de la semaine");
    expect(init.source_info).toMatchObject({ source: "PULL_FROM_URL", photo_cover_index: 0 });
    // Toutes les images sur le préfixe vérifiable, en JPEG.
    for (const url of init.source_info.photo_images) expect(url.startsWith("https://app.akilai.sn/api/publication/media/")).toBe(true);
    const lus = init.source_info.photo_images.map((u) => lireJetonMedia(u.split("/").pop()!, T0));
    expect(lus.map((l) => l?.typeMime)).toEqual(["image/jpeg", "image/jpeg"]);
    expect(lus[0]?.chemin).toBe(cheminJpegTiktok(`${G}/originaux/${PNG}.png`, PNG));
    expect(lus[1]?.chemin).toBe(`${G}/formats/${JPG}/9x16.jpg`);
    // La copie JPEG est à part ; l'original PNG n'est pas réécrit.
    expect(envois).toHaveLength(1);
    expect(envois[0]).toMatchObject({ chemin: `${G}/formats/${PNG}/tiktok.jpg`, type: "image/jpeg" });
    const meta = await sharp(envois[0].octets).metadata();
    expect(meta.format).toBe("jpeg");
    // Fond blanc sous la transparence.
    const { data } = await sharp(envois[0].octets).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(245);
    expect(png.length).toBeGreaterThan(0);
    expect(version().statut).toBe("planifie");
    expect(version().suivi_reseau).toMatchObject({ statut: "PROCESSING_DOWNLOAD", raison: null, identifiant: "p_inbox_url~v2.123" });

    // Passage 2 : notification envoyée dans la boîte de réception → à confirmer.
    statutTiktok = { status: "SEND_TO_USER_INBOX" };
    bilan = await traiterPublications(supabase, { requete, notifierEquipe, maintenant: () => new Date(T0 + 60_000) });
    expect(bilan.a_confirmer).toBe(1);
    expect(version().statut).toBe("attente_confirmation");
    expect(version().identifiant_externe).toBe("publish:p_inbox_url~v2.123");
    expect(version().suivi_reseau).toMatchObject({ statut: "SEND_TO_USER_INBOX" });
    // Une seule initialisation chez TikTok.
    expect(appels.filter((a) => a.url.endsWith("/content/init/"))).toHaveLength(1);

    // Passage 3, 16 min plus tard : TikTok a échoué → échec avec le motif traduit.
    statutTiktok = { status: "FAILED", fail_reason: "photo_pull_failed" };
    bilan = await traiterPublications(supabase, { requete, notifierEquipe, maintenant: () => new Date(T0 + 17 * 60_000) });
    expect(bilan.echecs).toBe(1);
    expect(version().statut).toBe("echec");
    expect(version().code_erreur).toBe("tiktok_photo_pull_failed");
    expect(version().erreur).toBe(traduireRaisonTiktok("photo_pull_failed").message);
    expect(version().suivi_reseau).toMatchObject({ statut: "FAILED", raison: "photo_pull_failed" });
  });

  it("échec passager pendant la vérification (TikTok injoignable) : reste à confirmer, pas d'échec", async () => {
    const { base, supabase, v } = await preparer();
    base.table("publication_versions").find((l) => l.id === v.id)!.statut = "attente_confirmation";
    Object.assign(base.table("publication_versions").find((l) => l.id === v.id)!, {
      identifiant_externe: "publish:p_inbox_url~v2.9",
      attente_confirmation_le: new Date(T0).toISOString(),
      updated_at: new Date(T0).toISOString(),
    });
    const requete = async () => json({ error: { code: "internal_error" } }, 503);
    const bilan = await traiterPublications(supabase, { requete, notifierEquipe: async () => ({ envoyes: 0, raison: "desactive" as const }), maintenant: () => new Date(T0 + 20 * 60_000) });
    expect(bilan.echecs).toBe(0);
    expect(base.table("publication_versions").find((l) => l.id === v.id)!.statut).toBe("attente_confirmation");
  });
});

describe("TikTok photos : règles et outils", () => {
  const image = (id: string, extra: Partial<MediaPublication> = {}): MediaPublication => ({
    id,
    type: "image",
    typeMime: "image/jpeg",
    tailleOctets: 500_000,
    largeur: 1080,
    hauteur: 1350,
    dureeSecondes: null,
    formats: ["4:5", "1:1", "9:16", "1.91:1"],
    ...extra,
  });
  const v = (medias: VersionAVerifier["medias"]): VersionAVerifier => ({ reseau: "tiktok", format: "photo", texte: "Bonjour", hashtags: [], medias, options: {} });

  it("PNG accepté (converti en JPEG à l'envoi), photo de plus de 1080p refusée, 35 photos au plus", () => {
    const png = image("p", { typeMime: "image/png" });
    let r = verifierVersion(v([{ media_id: "p", format: "original" }]), new Map([["p", png]]));
    expect(r.erreurs).toEqual([]);
    expect(r.avertissements.join(" ")).toContain("convertie automatiquement en JPEG");

    const grande = image("g", { largeur: 3000, hauteur: 4000 });
    r = verifierVersion(v([{ media_id: "g", format: "original" }]), new Map([["g", grande]]));
    expect(r.erreurs.join(" ")).toContain("photo trop grande");
    expect(r.erreurs.join(" ")).toContain("1080 × 1920");
    // Le format décliné 9:16 (1080 × 1920) passe.
    r = verifierVersion(v([{ media_id: "g", format: "9:16" }]), new Map([["g", grande]]));
    expect(r.erreurs).toEqual([]);
    // 1920 × 1080 (paysage 1080p) passe.
    r = verifierVersion(v([{ media_id: "h", format: "original" }]), new Map([["h", image("h", { largeur: 1920, hauteur: 1080 })]]));
    expect(r.erreurs).toEqual([]);

    const lourde = image("l", { tailleOctets: 21 * 1024 * 1024 });
    r = verifierVersion(v([{ media_id: "l", format: "original" }]), new Map([["l", lourde]]));
    expect(r.erreurs.join(" ")).toContain("trop lourde");

    const ids = Array.from({ length: 36 }, (_, i) => `i${i}`);
    r = verifierVersion(v(ids.map((id) => ({ media_id: id, format: "9:16" as const }))), new Map(ids.map((id) => [id, image(id)])));
    expect(r.erreurs.join(" ")).toContain("35 au plus");
  });

  it("titre et description coupés en unités UTF-16 sans casser un caractère", () => {
    expect(couperUtf16("abc", 2)).toBe("ab");
    expect(couperUtf16("a🎉b", 2)).toBe("a");
    expect(titrePhotoTiktok(`${"x".repeat(89)}🎉 suite\nligne 2`)).toBe("x".repeat(89));
  });

  it("conversion JPEG : fond blanc sous la transparence", async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const jpeg = await convertirEnJpeg(png);
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    expect(Math.min(...data)).toBeGreaterThan(245);
  });

  it("fichier de vérification du préfixe d'URL : nom exact seulement, contenu des variables", () => {
    process.env.TIKTOK_URL_VERIFICATION_FICHIER = "tiktokAbC123.txt";
    process.env.TIKTOK_URL_VERIFICATION_CONTENU = "tiktok-developers-site-verification=AbC123\n";
    expect(fichierVerificationTiktok("tiktokAbC123.txt")).toBe("tiktok-developers-site-verification=AbC123");
    expect(fichierVerificationTiktok("tiktokabc123.txt")).toBeNull();
    expect(fichierVerificationTiktok("autre.txt")).toBeNull();
    delete process.env.TIKTOK_URL_VERIFICATION_FICHIER;
    expect(fichierVerificationTiktok("tiktokAbC123.txt")).toBeNull();
  });
});
