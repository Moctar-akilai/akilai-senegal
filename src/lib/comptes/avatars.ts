import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { appelGraph } from "@/lib/meta-social/graph";
import { lirePhotoProfil, profilDisponible } from "@/lib/whatsapp/profil";
import { jetonGestionDepuisLigne } from "@/lib/whatsapp/jeton-compte";
import { COLONNES_COMPTE_PUBLICATION, fournisseurDuCompte, jetonValide, type ComptePublication } from "@/lib/publication/comptes/comptes";
import { fournisseurComptes } from "@/lib/publication/comptes/fournisseurs";
import type { Requete } from "@/lib/publication/comptes/http";
import { BUCKET_AVATARS, cheminAvatar } from "./avatars-stockage";
export { urlsAvatars } from "./avatars-stockage";

export { BUCKET_AVATARS, cheminAvatar };

// ============================================================================
// Avatars des comptes connectés (Facebook, Instagram, LinkedIn page et
// profil, TikTok, YouTube).
//
// Les URL d'avatar des réseaux sont signées et expirent (fbcdn, licdn,
// tiktokcdn) : le serveur relit l'URL chez le réseau avec le jeton du
// compte, télécharge l'image, la réduit en 128 × 128 WEBP et la garde dans
// le bucket privé « avatars-comptes » ({gestionnaire}/{compte}.webp). Le
// navigateur ne reçoit qu'une URL signée créée côté serveur pour les comptes
// du gestionnaire. Rafraîchi au plus une fois par jour par le job de reprise
// (avatar_maj_le), tout de suite après une connexion et après chaque
// renouvellement de jeton (avatar_maj_le remis à null). Aucune image : les
// écrans affichent les initiales.
// ============================================================================

export const TAILLE_AVATAR = 128;
const INTERVALLE_MS = 24 * 3600_000;
const POIDS_MAX_SOURCE = 5 * 1024 * 1024;
// WhatsApp : photo du profil WhatsApp Business (jeton du client, sinon d'AkilAI).
export const CANAUX_AVATAR = ["facebook", "instagram", "linkedin", "tiktok", "youtube", "whatsapp"] as const;

// WhatsApp seulement si le jeton système est configuré (sinon rien à lire).
const canauxAvatar = () => CANAUX_AVATAR.filter((c) => c !== "whatsapp" || profilDisponible());

type CompteAvatar = {
  id: string;
  gestionnaire_id: string;
  canal: string;
  statut: string;
  page_id?: string | null;
  ig_user_id?: string | null;
  compte_externe_id?: string | null;
  phone_number_id?: string | null;
  jeton_chiffre: string | null;
  jeton_expire_le?: string | null;
  jeton_invalide_le?: string | null;
};

export type DependancesAvatars = { requete?: Requete; maintenant?: () => number };

// URL actuelle de l'avatar chez le réseau (null : le compte n'en a pas).
async function urlSource(supabase: SupabaseClient, compte: CompteAvatar, deps: DependancesAvatars): Promise<string | null> {
  if (compte.canal === "whatsapp") {
    // Jeton du client (Embedded Signup), sinon jeton système d'AkilAI. Sans
    // jeton ou sans numéro Meta : erreur (l'image déjà stockée est gardée),
    // jamais « absent ».
    const j = jetonGestionDepuisLigne(compte);
    if (!compte.phone_number_id || !j) throw new Error("profil WhatsApp non lisible");
    return lirePhotoProfil(compte.phone_number_id, { jeton: j.jeton });
  }
  if (compte.canal === "facebook" || compte.canal === "instagram") {
    if (!compte.jeton_chiffre) return null;
    const jeton = dechiffrerCleApi(compte.jeton_chiffre);
    if (compte.canal === "facebook") {
      const r = await appelGraph<{ data?: { url?: string; is_silhouette?: boolean } }>(`${encodeURIComponent(compte.page_id ?? "")}/picture`, {
        jeton,
        query: { redirect: "0", type: "large" },
        requete: deps.requete,
      });
      return r.data?.is_silhouette ? null : (r.data?.url ?? null);
    }
    const r = await appelGraph<{ profile_picture_url?: string }>(encodeURIComponent(compte.ig_user_id ?? ""), {
      jeton,
      query: { fields: "profile_picture_url" },
      requete: deps.requete,
    });
    return r.profile_picture_url ?? null;
  }
  // LinkedIn, TikTok, YouTube : le compte est relu comme à la connexion.
  const { data } = await supabase.from("channel_accounts").select(COLONNES_COMPTE_PUBLICATION).eq("id", compte.id).eq("gestionnaire_id", compte.gestionnaire_id).maybeSingle();
  if (!data) return null;
  const pub = data as unknown as ComptePublication;
  const jeton = await jetonValide(supabase, pub, { requete: deps.requete });
  const comptes = await fournisseurComptes(fournisseurDuCompte(pub)).listerComptes({ accessToken: jeton, expireDansS: null, refreshToken: null, refreshExpireDansS: null, autorisations: [] }, deps.requete);
  return comptes.find((c) => c.compteExterneId === pub.compte_externe_id)?.avatarUrl ?? null;
}

// Image du réseau → 128 × 128 WEBP (recadrage centré).
export async function preparerAvatar(octets: Buffer): Promise<Buffer> {
  return sharp(octets, { limitInputPixels: 40_000_000 }).rotate().resize(TAILLE_AVATAR, TAILLE_AVATAR, { fit: "cover" }).webp({ quality: 82 }).toBuffer();
}

async function telecharger(url: string, deps: DependancesAvatars): Promise<Buffer> {
  if (!/^https:\/\//.test(url)) throw new Error("adresse non https");
  const reponse = await (deps.requete ?? fetch)(url, { cache: "no-store", redirect: "follow" });
  if (!reponse.ok) throw new Error(`téléchargement ${reponse.status}`);
  const type = reponse.headers.get("content-type") ?? "";
  if (type && !type.startsWith("image/")) throw new Error("pas une image");
  const octets = Buffer.from(await reponse.arrayBuffer());
  if (octets.length === 0 || octets.length > POIDS_MAX_SOURCE) throw new Error("taille refusée");
  return octets;
}

// Rafraîchit l'avatar d'un compte. Ne lève jamais : le résultat est gardé en
// base (avatar_chemin, avatar_maj_le, avatar_erreur).
export async function rafraichirAvatar(supabase: SupabaseClient, compte: CompteAvatar, deps: DependancesAvatars = {}): Promise<"stocke" | "absent" | "erreur"> {
  const maintenant = new Date((deps.maintenant ?? Date.now)()).toISOString();
  const chemin = cheminAvatar(compte.gestionnaire_id, compte.id);
  let resultat: "stocke" | "absent" | "erreur";
  const maj: Record<string, unknown> = { avatar_maj_le: maintenant, avatar_erreur: null };
  try {
    const url = await urlSource(supabase, compte, deps);
    if (!url) {
      // Pas d'image chez le réseau : les initiales s'affichent.
      await supabase.storage.from(BUCKET_AVATARS).remove([chemin]);
      maj.avatar_chemin = null;
      resultat = "absent";
    } else {
      const image = await preparerAvatar(await telecharger(url, deps));
      const { error } = await supabase.storage.from(BUCKET_AVATARS).upload(chemin, image, { contentType: "image/webp", upsert: true });
      if (error) throw new Error("stockage refusé");
      maj.avatar_chemin = chemin;
      resultat = "stocke";
    }
  } catch (e) {
    // Avatar déjà stocké : il est gardé ; nouvel essai dans 24 h.
    maj.avatar_erreur = String((e as Error)?.message ?? "erreur").slice(0, 200);
    resultat = "erreur";
  }
  await supabase.from("channel_accounts").update(maj).eq("id", compte.id).eq("gestionnaire_id", compte.gestionnaire_id);
  console.info("[avatars] Avatar du compte", { compte: compte.id, canal: compte.canal, resultat });
  return resultat;
}

// Job de reprise : comptes jamais traités, remis à faire, ou vieux de 24 h.
export async function rafraichirAvatarsAFaire(supabase: SupabaseClient, limite = 8, deps: DependancesAvatars = {}) {
  const avant = new Date((deps.maintenant ?? Date.now)() - INTERVALLE_MS).toISOString();
  const { data } = await supabase
    .from("channel_accounts")
    .select("id, gestionnaire_id, canal, statut, page_id, ig_user_id, compte_externe_id, phone_number_id, jeton_chiffre, jeton_expire_le, jeton_invalide_le")
    .in("canal", canauxAvatar())
    .eq("statut", "en_ligne")
    .or(`avatar_maj_le.is.null,avatar_maj_le.lt.${avant}`)
    .order("avatar_maj_le", { ascending: true, nullsFirst: true })
    .limit(limite);
  const bilan = { stockes: 0, absents: 0, erreurs: 0 };
  for (const compte of (data ?? []) as CompteAvatar[]) {
    const r = await rafraichirAvatar(supabase, compte, deps);
    if (r === "stocke") bilan.stockes++;
    else if (r === "absent") bilan.absents++;
    else bilan.erreurs++;
  }
  return bilan;
}

// Après une connexion : avatars des comptes du gestionnaire jamais traités.
export async function rafraichirAvatarsDuGestionnaire(supabase: SupabaseClient, gestionnaireId: string, deps: DependancesAvatars = {}) {
  const { data } = await supabase
    .from("channel_accounts")
    .select("id, gestionnaire_id, canal, statut, page_id, ig_user_id, compte_externe_id, phone_number_id, jeton_chiffre, jeton_expire_le, jeton_invalide_le")
    .eq("gestionnaire_id", gestionnaireId)
    .in("canal", canauxAvatar())
    .eq("statut", "en_ligne")
    .is("avatar_maj_le", null)
    .limit(20);
  for (const compte of (data ?? []) as CompteAvatar[]) await rafraichirAvatar(supabase, compte, deps);
}
