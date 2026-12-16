import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BaseMemoire } from "./base-memoire";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { preparerAvatar, rafraichirAvatarsAFaire, TAILLE_AVATAR } from "@/lib/comptes/avatars";
import { urlsAvatars } from "@/lib/comptes/avatars-stockage";
import { initialesCompte } from "@/app/dashboard/AvatarCompte";

// ============================================================================
// Avatars des comptes connectés : image du réseau téléchargée côté serveur,
// réduite en 128 × 128 WEBP, gardée dans le bucket privé ; rafraîchie au
// plus une fois par jour ; image gardée si le réseau ne répond pas ; plus
// d'image chez le réseau → initiales.
// ============================================================================

const G = "55555555-5555-4555-8555-555555555555";
const T0 = new Date("2026-12-16T14:30:00Z").getTime();

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

function json(corps: unknown, statut = 200) {
  return new Response(JSON.stringify(corps), { status: statut, headers: { "Content-Type": "application/json" } });
}

function avecStockage(supabase: SupabaseClient, fichiers: Map<string, { octets: Buffer; type: string }>) {
  (supabase as unknown as Record<string, unknown>).storage = {
    from: (bucket: string) => ({
      upload: async (chemin: string, octets: Buffer, options: { contentType: string }) => {
        fichiers.set(`${bucket}/${chemin}`, { octets, type: options.contentType });
        return { data: { path: chemin }, error: null };
      },
      remove: async (chemins: string[]) => {
        for (const c of chemins) fichiers.delete(`${bucket}/${c}`);
        return { data: [], error: null };
      },
      createSignedUrls: async (chemins: string[]) => ({
        data: chemins.map((c) => ({ path: c, signedUrl: `https://stockage.test/${bucket}/${c}?token=x`, error: null })),
        error: null,
      }),
    }),
  };
  return supabase;
}

async function imageJpeg(largeur: number, hauteur: number) {
  return sharp({ create: { width: largeur, height: hauteur, channels: 3, background: "#C1652F" } }).jpeg().toBuffer();
}

describe("Avatars des comptes connectés", () => {
  it("réduit l'image en 128 × 128 WEBP", async () => {
    const sortie = await preparerAvatar(await imageJpeg(400, 300));
    const meta = await sharp(sortie).metadata();
    expect(meta.format).toBe("webp");
    expect([meta.width, meta.height]).toEqual([TAILLE_AVATAR, TAILLE_AVATAR]);
  });

  it("Facebook et Instagram : stocke l'avatar, ne repasse pas avant 24 h, garde l'image si le réseau échoue, initiales si l'image disparaît", async () => {
    const base = new BaseMemoire();
    const jeton = chiffrerCleApi("jeton-page");
    const fb = base.inserer("channel_accounts", { gestionnaire_id: G, canal: "facebook", statut: "en_ligne", nom: "Ma Page", page_id: "111", jeton_chiffre: jeton, avatar_maj_le: null });
    const ig = base.inserer("channel_accounts", { gestionnaire_id: G, canal: "instagram", statut: "en_ligne", nom: "ma_page", page_id: "111", ig_user_id: "222", jeton_chiffre: jeton, avatar_maj_le: null });
    // Compte WhatsApp et compte déconnecté : jamais traités.
    base.inserer("channel_accounts", { gestionnaire_id: G, canal: "whatsapp", statut: "en_ligne", avatar_maj_le: null });
    base.inserer("channel_accounts", { gestionnaire_id: G, canal: "facebook", statut: "deconnecte", page_id: "333", avatar_maj_le: null });

    const fichiers = new Map<string, { octets: Buffer; type: string }>();
    const supabase = avecStockage(base.client(), fichiers);
    const image = await imageJpeg(320, 320);
    let mode: "ok" | "panne" | "silhouette" = "ok";
    const appels: { url: string; auth: string | null }[] = [];
    const requete = async (url: string, init?: RequestInit) => {
      appels.push({ url, auth: new Headers(init?.headers).get("authorization") });
      if (url.startsWith("https://graph.facebook.com/") && url.includes("/111/picture")) {
        if (mode === "panne") return json({ error: { message: "indisponible", code: 2 } }, 500);
        return json({ data: mode === "silhouette" ? { is_silhouette: true, url: "https://scontent.test/s.jpg" } : { is_silhouette: false, url: "https://scontent.test/p.jpg?oh=signe" } });
      }
      if (url.startsWith("https://graph.facebook.com/") && url.includes("/222")) return json({ profile_picture_url: "https://scontent.test/ig.jpg?oh=signe" });
      if (url.startsWith("https://scontent.test/")) return new Response(new Uint8Array(image), { status: 200, headers: { "Content-Type": "image/jpeg" } });
      throw new Error(`Appel inattendu : ${url}`);
    };

    let maintenant = T0;
    const deps = { requete, maintenant: () => maintenant };
    const ligne = (id: string) => base.table("channel_accounts").find((l) => l.id === id)!;

    expect(await rafraichirAvatarsAFaire(supabase, 8, deps)).toEqual({ stockes: 2, absents: 0, erreurs: 0 });
    expect(ligne(fb.id).avatar_chemin).toBe(`${G}/${fb.id}.webp`);
    expect(ligne(ig.id).avatar_chemin).toBe(`${G}/${ig.id}.webp`);
    const stocke = fichiers.get(`avatars-comptes/${G}/${fb.id}.webp`)!;
    expect(stocke.type).toBe("image/webp");
    expect((await sharp(stocke.octets).metadata()).width).toBe(TAILLE_AVATAR);
    // Jeton dans l'en-tête, jamais dans l'URL.
    for (const a of appels.filter((a) => a.url.startsWith("https://graph.facebook.com/"))) {
      expect(a.url).not.toContain("jeton-page");
      expect(a.auth).toBe("Bearer jeton-page");
    }

    // Moins de 24 h après : rien à refaire.
    appels.length = 0;
    maintenant = T0 + 23 * 3600_000;
    expect(await rafraichirAvatarsAFaire(supabase, 8, deps)).toEqual({ stockes: 0, absents: 0, erreurs: 0 });
    expect(appels).toHaveLength(0);

    // Après 24 h, le réseau échoue : l'image stockée est gardée.
    maintenant = T0 + 25 * 3600_000;
    mode = "panne";
    await rafraichirAvatarsAFaire(supabase, 8, deps);
    expect(ligne(fb.id).avatar_chemin).toBe(`${G}/${fb.id}.webp`);
    expect(ligne(fb.id).avatar_erreur).toBeTruthy();
    expect(fichiers.has(`avatars-comptes/${G}/${fb.id}.webp`)).toBe(true);

    // Le réseau n'a plus de photo : fichier effacé, initiales.
    maintenant = T0 + 50 * 3600_000;
    mode = "silhouette";
    await rafraichirAvatarsAFaire(supabase, 8, deps);
    expect(ligne(fb.id).avatar_chemin).toBeNull();
    expect(ligne(fb.id).avatar_erreur).toBeNull();
    expect(fichiers.has(`avatars-comptes/${G}/${fb.id}.webp`)).toBe(false);

    // URL signées par chemin, pour l'affichage.
    const urls = await urlsAvatars(supabase, [ligne(ig.id).avatar_chemin as string, null]);
    expect(urls.get(`${G}/${ig.id}.webp`)).toMatch(/^https:\/\/stockage\.test\/avatars-comptes\//);
  });

  it("initiales affichées sans image", () => {
    expect(initialesCompte("Boutique Ndiaye")).toBe("BN");
    expect(initialesCompte("@entreprise_sn")).toBe("ES");
    expect(initialesCompte("Akilai (page)")).toBe("AK");
    expect(initialesCompte(null)).toBe("?");
  });
});
