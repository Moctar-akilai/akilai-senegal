import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { initialesEntreprise, LOGO, type IdentiteEntreprise } from "./identite-commun";
import { ecrireProfilEntreprise } from "./profil";

// ============================================================================
// Identité de l'entreprise côté serveur (migration 070). Le logo est rangé
// dans le bucket privé « logos-entreprise » ({gestionnaire}/logo.png, PNG
// 256 × 256) ; le navigateur ne reçoit qu'une URL signée 1 h.
// ============================================================================

const BUCKET = "logos-entreprise";

export class ErreurLogo extends Error {
  constructor(message: string, public statut = 400) {
    super(message);
  }
}

// Nom affiché : nom de l'entreprise, sinon nom du profil.
export async function lireIdentite(supabase: SupabaseClient, gestionnaireId: string, nomProfil?: string | null): Promise<IdentiteEntreprise> {
  const [{ data: ligne }, profil] = await Promise.all([
    supabase.from("profils_entreprise").select("nom_entreprise, logo_chemin").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    nomProfil === undefined ? supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle() : Promise.resolve({ data: { nom: nomProfil } }),
  ]);
  const l = ligne as { nom_entreprise?: string | null; logo_chemin?: string | null } | null;
  const nom = l?.nom_entreprise?.trim() || (profil.data as { nom?: string | null } | null)?.nom?.trim() || "Mon entreprise";
  let logoUrl: string | null = null;
  if (l?.logo_chemin) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(l.logo_chemin, 3600);
    logoUrl = data?.signedUrl ?? null;
  }
  return { nom, logoUrl, initiales: initialesEntreprise(nom) };
}

// Image recadrée en carré par le navigateur (PNG en base64) : revérifiée et
// normalisée en PNG 256 × 256 sur fond transparent.
export async function enregistrerLogo(supabase: SupabaseClient, gestionnaireId: string, image: unknown) {
  if (typeof image !== "string") throw new ErreurLogo("Image manquante.");
  const m = image.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new ErreurLogo("Le logo doit être une image PNG ou JPEG.");
  const octets = Buffer.from(m[2], "base64");
  if (octets.length === 0 || octets.length > LOGO.octetsEnvoyesMax) throw new ErreurLogo("Le logo est trop lourd.");
  let png: Buffer;
  try {
    const meta = await sharp(octets).metadata();
    if (meta.format !== "png" && meta.format !== "jpeg") throw new ErreurLogo("Le logo doit être une image PNG ou JPEG.");
    if (!meta.width || !meta.height || meta.width < 32 || meta.height < 32) throw new ErreurLogo("Le logo doit mesurer au moins 32 × 32 pixels.");
    png = await sharp(octets)
      .resize(LOGO.coteStocke, LOGO.coteStocke, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch (e) {
    if (e instanceof ErreurLogo) throw e;
    throw new ErreurLogo("Image illisible.");
  }
  const chemin = `${gestionnaireId}/logo.png`;
  const { error } = await supabase.storage.from(BUCKET).upload(chemin, png, { contentType: "image/png", upsert: true });
  if (error) {
    console.error("[entreprise] Envoi du logo impossible", { gestionnaire: gestionnaireId });
    throw new ErreurLogo("Enregistrement du logo impossible.", 500);
  }
  const erreurLigne = await ecrireProfilEntreprise(supabase, gestionnaireId, { logo_chemin: chemin, logo_maj_le: new Date().toISOString() });
  if (erreurLigne) throw new ErreurLogo("Enregistrement du logo impossible.", 500);
}

export async function supprimerLogo(supabase: SupabaseClient, gestionnaireId: string) {
  await supabase.storage.from(BUCKET).remove([`${gestionnaireId}/logo.png`]);
  const erreurLigne = await ecrireProfilEntreprise(supabase, gestionnaireId, { logo_chemin: null, logo_maj_le: new Date().toISOString() });
  if (erreurLigne) throw new ErreurLogo("Suppression du logo impossible.", 500);
}
