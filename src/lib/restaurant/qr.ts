import QRCode from "qrcode";
import { PDFDocument, rgb, StandardFonts, type PDFFont } from "pdf-lib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lienWhatsAppTable } from "./commandes-commun";
import { numerosWhatsApp } from "./commandes";

// ============================================================================
// QR codes des tables (R1-b) : chaque QR ouvre WhatsApp sur le numéro du
// restaurant avec un message pré-rempli (« Bonjour, je suis à la table 12 »),
// reconnu par l'assistant (commande sur place pour cette table). Générés côté
// serveur (SVG pour l'aperçu, PDF A4 imprimable : 6 QR par page).
// ============================================================================

// Numéro WhatsApp des QR : celui choisi pour l'établissement, sinon le seul
// (ou le premier en ligne) du compte.
export async function numeroPourQr(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string | null): Promise<string | null> {
  const numeros = await numerosWhatsApp(supabase, gestionnaireId);
  const choisi = numeros.find((n) => n.id === channelAccountId) ?? numeros.find((n) => n.statut === "en_ligne") ?? numeros[0];
  return choisi?.numero_e164 ?? null;
}

export async function svgQr(texte: string) {
  return QRCode.toString(texte, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#0f172a", light: "#ffffff" } });
}

// Police standard du PDF (WinAnsi) : les caractères qu'elle ne sait pas
// écrire sont remplacés.
function propre(font: PDFFont, t: string) {
  let s = "";
  for (const c of t.normalize("NFC")) {
    try {
      font.encodeText(c);
      s += c;
    } catch {
      s += "?";
    }
  }
  return s;
}

function ajuster(font: PDFFont, t: string, taille: number, largeur: number) {
  let s = propre(font, t);
  while (s.length > 1 && font.widthOfTextAtSize(s, taille) > largeur) s = s.slice(0, -2) + "…";
  return s;
}

export async function pdfQrTables(entree: { restaurant: string; numero: string; tables: string[] }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`QR codes des tables — ${entree.restaurant}`);
  pdf.setCreator("AkilAI");
  const gras = await pdf.embedFont(StandardFonts.HelveticaBold);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const [L, H] = [595.28, 841.89];
  const marge = 36;
  const cols = 2;
  const lignes = 3;
  const largeurCase = (L - marge * 2) / cols;
  const hauteurCase = (H - marge * 2) / lignes;
  const encre = rgb(0.06, 0.09, 0.16);
  const gris = rgb(0.4, 0.45, 0.5);
  let page = pdf.addPage([L, H]);
  for (let i = 0; i < entree.tables.length; i++) {
    const pos = i % (cols * lignes);
    if (i > 0 && pos === 0) page = pdf.addPage([L, H]);
    const table = entree.tables[i];
    const x = marge + (pos % cols) * largeurCase;
    const yHaut = H - marge - Math.floor(pos / cols) * hauteurCase;
    // Repère de découpe.
    page.drawRectangle({ x: x + 6, y: yHaut - hauteurCase + 6, width: largeurCase - 12, height: hauteurCase - 12, borderColor: rgb(0.85, 0.87, 0.9), borderWidth: 0.75, borderDashArray: [4, 4] });
    const centre = x + largeurCase / 2;
    const texteCentre = (t: string, y: number, font: PDFFont, taille: number, couleur = encre) => {
      const s = ajuster(font, t, taille, largeurCase - 40);
      page.drawText(s, { x: centre - font.widthOfTextAtSize(s, taille) / 2, y, size: taille, font, color: couleur });
    };
    texteCentre(entree.restaurant, yHaut - 38, gras, 15);
    texteCentre("Commandez sur WhatsApp", yHaut - 58, normal, 11, gris);
    const png = await QRCode.toBuffer(lienWhatsAppTable(entree.numero, table, entree.restaurant), { type: "png", errorCorrectionLevel: "M", margin: 1, width: 600 });
    const image = await pdf.embedPng(png);
    const cote = Math.min(150, hauteurCase - 120);
    page.drawImage(image, { x: centre - cote / 2, y: yHaut - 70 - cote, width: cote, height: cote });
    texteCentre(/^\d+$/.test(table) ? `Table ${table}` : table, yHaut - 70 - cote - 24, gras, 16);
    texteCentre("Scannez avec l'appareil photo de votre téléphone", yHaut - 70 - cote - 40, normal, 8, gris);
  }
  return pdf.save();
}
