// ============================================================================
// Durée et dimensions d'une vidéo MP4 / MOV, lues dans ses boîtes ISO BMFF
// (moov → mvhd pour la durée, trak → tkhd pour la taille et la rotation),
// sans outil externe. Les vidéos sont conservées telles quelles.
// ============================================================================

export type InfosVideo = { largeur: number | null; hauteur: number | null; dureeSecondes: number | null };

type Boite = { type: string; debut: number; fin: number };

function boites(donnees: Buffer, debut: number, fin: number): Boite[] {
  const liste: Boite[] = [];
  let pos = debut;
  while (pos + 8 <= fin) {
    let taille = donnees.readUInt32BE(pos);
    const type = donnees.toString("latin1", pos + 4, pos + 8);
    let entete = 8;
    if (taille === 1) {
      if (pos + 16 > fin) break;
      taille = Number(donnees.readBigUInt64BE(pos + 8));
      entete = 16;
    } else if (taille === 0) {
      taille = fin - pos;
    }
    if (taille < entete || pos + taille > fin) break;
    liste.push({ type, debut: pos + entete, fin: pos + taille });
    pos += taille;
  }
  return liste;
}

function lireMvhd(d: Buffer, b: Boite): number | null {
  const version = d.readUInt8(b.debut);
  if (version === 1) {
    if (b.debut + 32 > b.fin) return null;
    const echelle = d.readUInt32BE(b.debut + 20);
    const duree = Number(d.readBigUInt64BE(b.debut + 24));
    return echelle > 0 ? duree / echelle : null;
  }
  if (b.debut + 20 > b.fin) return null;
  const echelle = d.readUInt32BE(b.debut + 12);
  const duree = d.readUInt32BE(b.debut + 16);
  return echelle > 0 ? duree / echelle : null;
}

function lireTkhd(d: Buffer, b: Boite): { largeur: number; hauteur: number } | null {
  const version = d.readUInt8(b.debut);
  const matrice = b.debut + (version === 1 ? 52 : 40);
  const taille = b.debut + (version === 1 ? 88 : 76);
  if (taille + 8 > b.fin) return null;
  let largeur = Math.round(d.readUInt32BE(taille) / 65536);
  let hauteur = Math.round(d.readUInt32BE(taille + 4) / 65536);
  if (!largeur || !hauteur) return null;
  // Rotation de 90° ou 270° (vidéo filmée au téléphone) : a = 0, b = ±1.
  const a = d.readInt32BE(matrice);
  const bb = d.readInt32BE(matrice + 4);
  if (a === 0 && Math.abs(bb) === 65536) [largeur, hauteur] = [hauteur, largeur];
  return { largeur, hauteur };
}

export function lireInfosVideo(donnees: Buffer): InfosVideo {
  const infos: InfosVideo = { largeur: null, hauteur: null, dureeSecondes: null };
  try {
    const moov = boites(donnees, 0, donnees.length).find((b) => b.type === "moov");
    if (!moov) return infos;
    for (const b of boites(donnees, moov.debut, moov.fin)) {
      if (b.type === "mvhd") infos.dureeSecondes = lireMvhd(donnees, b);
      if (b.type === "trak" && infos.largeur === null) {
        const tkhd = boites(donnees, b.debut, b.fin).find((x) => x.type === "tkhd");
        const taille = tkhd ? lireTkhd(donnees, tkhd) : null;
        if (taille) {
          infos.largeur = taille.largeur;
          infos.hauteur = taille.hauteur;
        }
      }
    }
    if (infos.dureeSecondes !== null) infos.dureeSecondes = Math.round(infos.dureeSecondes * 1000) / 1000;
  } catch {
    // Fichier tronqué ou inattendu : on garde ce qu'on a pu lire.
  }
  return infos;
}

// Vérifie la signature réelle du fichier (et pas le type déclaré).
export function typeReel(donnees: Buffer): string | null {
  if (donnees.length < 12) return null;
  if (donnees[0] === 0xff && donnees[1] === 0xd8 && donnees[2] === 0xff) return "image/jpeg";
  if (donnees.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (donnees.toString("latin1", 0, 4) === "RIFF" && donnees.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (donnees.toString("latin1", 4, 8) === "ftyp") {
    const marque = donnees.toString("latin1", 8, 12);
    return marque === "qt  " ? "video/quicktime" : "video/mp4";
  }
  return null;
}
