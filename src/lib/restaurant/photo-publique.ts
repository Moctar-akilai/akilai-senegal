import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cleMaitresse } from "@/lib/integrations/chiffrement";
import { urlApplication } from "@/lib/url-application";

// Adresse stable de la photo d'un plat pour les messages WhatsApp (carte et
// carrousel de la vente additionnelle) : https://app.akilai.sn/api/restaurant/photo/<jeton>.jpg.
//
// Test réel du 29/12 (#002) : la carte partait sans photo. L'image était une
// URL signée Supabase dont la partie variable du contenu Twilio
// (`…/object/sign/{{2}}`) valait « restaurant/<compte>/produits/<fichier>.jpg?token=<JWT> » :
// des « / », un « ? » et un jeton de plusieurs centaines de caractères dans
// une variable (la doc Twilio : variables sans espace, 250 caractères
// conseillés ; exemple donné : un simple nom de fichier). Désormais la
// variable n'est qu'un jeton court [0-9a-f.] suivi de « .jpg ».
//
// Jeton = <id du plat>.<empreinte du chemin, 8>.<signature HMAC, 24> : il ne
// change que si la photo change (contenus Twilio réutilisables), ne permet
// de lire que la photo de ce plat, et rien n'est lisible sans lui.

const PREFIXE = "/api/restaurant/photo/";

function signer(produitId: string, version: string) {
  return createHmac("sha256", cleMaitresse()).update(`restaurant-photo:${produitId}:${version}`).digest("hex").slice(0, 24);
}

export function versionPhoto(chemin: string) {
  return createHash("sha256").update(chemin).digest("hex").slice(0, 8);
}

export function jetonPhotoProduit(produitId: string, chemin: string): string {
  const v = versionPhoto(chemin);
  return `${produitId}.${v}.${signer(produitId, v)}.jpg`;
}

export const basePhotoProduit = () => `${urlApplication()}${PREFIXE}`;

export function urlPhotoProduit(produitId: string, chemin: string): string {
  return `${basePhotoProduit()}${jetonPhotoProduit(produitId, chemin)}`;
}

export function lireJetonPhoto(jeton: string): { produitId: string; version: string } | null {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{8})\.([0-9a-f]{24})(?:\.jpg)?$/.exec(jeton);
  if (!m) return null;
  const attendu = Buffer.from(signer(m[1], m[2]));
  const fourni = Buffer.from(m[3]);
  if (attendu.length !== fourni.length || !timingSafeEqual(attendu, fourni)) return null;
  return { produitId: m[1], version: m[2] };
}
