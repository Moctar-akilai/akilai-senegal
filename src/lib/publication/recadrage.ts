import { FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import type { FormatImage } from "@/lib/canaux/publication/types";

// ============================================================================
// Géométrie de la déclinaison des photos (sans dépendance, testable) :
//
// - Recadrage centré quand on perd peu de l'image (25 % au plus d'une
//   dimension) : le sujet, supposé au centre, est gardé.
// - Sinon, l'image entière est posée dans la ZONE SÛRE du format, sur un fond
//   flou tiré de la même photo : rien d'important n'est coupé.
//
// Zone sûre : 9:16 → 1080 × 1420 (250 px libres en haut et en bas, que les
// interfaces des stories, Reels et TikTok recouvrent) ; autres formats → 92 %
// de chaque dimension.
// ============================================================================

export const PERTE_MAX_RECADRAGE = 0.25;

export type Zone = { left: number; top: number; width: number; height: number };

export type PlanDeclinaison =
  | { mode: "recadrage"; largeur: number; hauteur: number; extraction: Zone }
  | { mode: "fond_flou"; largeur: number; hauteur: number; zoneSure: Zone; image: Zone };

export function zoneSure(format: FormatImage): Zone {
  const { largeur, hauteur } = FORMATS_IMAGE[format];
  if (format === "9:16") return { left: 0, top: 250, width: largeur, height: hauteur - 500 };
  const w = Math.round(largeur * 0.92);
  const h = Math.round(hauteur * 0.92);
  return { left: Math.round((largeur - w) / 2), top: Math.round((hauteur - h) / 2), width: w, height: h };
}

export function planDeclinaison(largeurSource: number, hauteurSource: number, format: FormatImage): PlanDeclinaison {
  const { largeur, hauteur } = FORMATS_IMAGE[format];
  const rs = largeurSource / hauteurSource;
  const rc = largeur / hauteur;
  const perte = 1 - Math.min(rs, rc) / Math.max(rs, rc);

  if (perte <= PERTE_MAX_RECADRAGE) {
    if (rs > rc) {
      const width = Math.max(1, Math.round(hauteurSource * rc));
      return { mode: "recadrage", largeur, hauteur, extraction: { left: Math.floor((largeurSource - width) / 2), top: 0, width, height: hauteurSource } };
    }
    const height = Math.max(1, Math.round(largeurSource / rc));
    return { mode: "recadrage", largeur, hauteur, extraction: { left: 0, top: Math.floor((hauteurSource - height) / 2), width: largeurSource, height } };
  }

  // Image entière dans la zone sûre, centrée.
  const zone = zoneSure(format);
  const echelle = Math.min(zone.width / largeurSource, zone.height / hauteurSource);
  const w = Math.max(1, Math.round(largeurSource * echelle));
  const h = Math.max(1, Math.round(hauteurSource * echelle));
  return {
    mode: "fond_flou",
    largeur,
    hauteur,
    zoneSure: zone,
    image: { left: zone.left + Math.floor((zone.width - w) / 2), top: zone.top + Math.floor((zone.height - h) / 2), width: w, height: h },
  };
}
