import sharp, { type Sharp } from "sharp";
import { LISTE_FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import type { FormatImage } from "@/lib/canaux/publication/types";
import { planDeclinaison } from "./recadrage";

// ============================================================================
// Déclinaison côté serveur d'une photo aux quatre formats du cahier des
// charges (JPEG, qualité 85), selon le plan de ./recadrage.ts. L'orientation
// EXIF est appliquée d'abord, la transparence d'un PNG est posée sur du blanc.
// ============================================================================

export type FormatDecline = { format: FormatImage; donnees: Buffer; largeur: number; hauteur: number; mode: "recadrage" | "fond_flou" };

export async function lireImage(source: Buffer) {
  const { data, info } = await sharp(source, { failOn: "error" }).rotate().toBuffer({ resolveWithObject: true });
  return { donnees: data, largeur: info.width, hauteur: info.height, format: info.format };
}

export async function declinerFormat(image: { donnees: Buffer; largeur: number; hauteur: number }, format: FormatImage): Promise<FormatDecline> {
  const plan = planDeclinaison(image.largeur, image.hauteur, format);
  const jpeg = (s: Sharp) => s.flatten({ background: "#ffffff" }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();

  if (plan.mode === "recadrage") {
    const donnees = await jpeg(sharp(image.donnees).extract(plan.extraction).resize(plan.largeur, plan.hauteur, { fit: "fill" }));
    return { format, donnees, largeur: plan.largeur, hauteur: plan.hauteur, mode: "recadrage" };
  }

  const fond = await sharp(image.donnees)
    .resize(plan.largeur, plan.hauteur, { fit: "cover", position: "centre" })
    .flatten({ background: "#ffffff" })
    .blur(40)
    .modulate({ brightness: 0.85 })
    .toBuffer();
  const premierPlan = await sharp(image.donnees)
    .resize(plan.image.width, plan.image.height, { fit: "fill" })
    .flatten({ background: "#ffffff" })
    .toBuffer();
  const donnees = await jpeg(sharp(fond).composite([{ input: premierPlan, left: plan.image.left, top: plan.image.top }]));
  return { format, donnees, largeur: plan.largeur, hauteur: plan.hauteur, mode: "fond_flou" };
}

export async function declinerTousLesFormats(source: Buffer) {
  const image = await lireImage(source);
  const formats: FormatDecline[] = [];
  for (const format of LISTE_FORMATS_IMAGE) formats.push(await declinerFormat(image, format));
  return { largeur: image.largeur, hauteur: image.hauteur, formats };
}
