import { PDFDocument, rgb, StandardFonts, degrees, type PDFFont, type PDFPage } from "pdf-lib";
import type { DeviseFacturation } from "./offres-commun";
import type { Emetteur, RegleTva } from "./fiscalite-commun";
import { formaterMontant, libelleMois, type ClientFacture, type LigneFacture } from "./factures-commun";

// ============================================================================
// PDF d'une facture ou d'un avoir d'abonnement (A4, pdf-lib, polices standard).
// Un brouillon porte la mention « BROUILLON – document sans valeur » en
// filigrane et n'a pas de numéro.
// ============================================================================

export type DonneesPdfFacture = {
  type: "facture" | "avoir";
  numero: string | null;
  periode: string;
  devise: DeviseFacturation;
  lignes: LigneFacture[];
  total_ht: number;
  montant_tva: number;
  total_ttc: number;
  regle_tva: RegleTva | null;
  emetteur: Emetteur | null;
  client: ClientFacture | null;
  emise_le: string | null;
  echeance_le: string | null;
  numero_origine?: string | null;
  motif_avoir?: string | null;
};

const ENCRE = rgb(0.07, 0.09, 0.16);
const GRIS = rgb(0.42, 0.45, 0.5);
const TRAIT = rgb(0.85, 0.87, 0.9);

const date = (v: string | null) => (v ? new Date(v).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Africa/Dakar" }) : "—");

// Les polices standard ne codent que WinAnsi : espaces fines et caractères
// hors jeu remplacés.
function nettoyer(texte: string, police: PDFFont): string {
  const jeu = new Set(police.getCharacterSet());
  return Array.from(texte.replace(/[\u202f\u00a0]/g, " "))
    .map((c) => (jeu.has(c.codePointAt(0)!) ? c : "?"))
    .join("");
}

function couper(texte: string, police: PDFFont, taille: number, largeur: number): string[] {
  const mots = nettoyer(texte, police).split(/\s+/).filter(Boolean);
  const lignes: string[] = [];
  let ligne = "";
  for (const mot of mots) {
    const essai = ligne ? `${ligne} ${mot}` : mot;
    if (police.widthOfTextAtSize(essai, taille) <= largeur || !ligne) ligne = essai;
    else {
      lignes.push(ligne);
      ligne = mot;
    }
  }
  if (ligne) lignes.push(ligne);
  return lignes;
}

export async function genererPdfFacture(d: DonneesPdfFacture, options: { brouillon: boolean; test?: boolean }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const gras = await pdf.embedFont(StandardFonts.HelveticaBold);
  pdf.setTitle(d.numero ? `${d.type === "avoir" ? "Avoir" : "Facture"} ${d.numero}` : "Brouillon de facture");
  pdf.setProducer("AkilAI");
  let page: PDFPage = pdf.addPage([595.28, 841.89]);
  const marge = 48;
  const largeur = 595.28 - 2 * marge;
  let y = 841.89 - marge;

  const ecrire = (texte: string, x: number, yy: number, taille = 10, police = normal, couleur = ENCRE) =>
    page.drawText(nettoyer(texte, police), { x, y: yy, size: taille, font: police, color: couleur });
  const aDroite = (texte: string, xDroite: number, yy: number, taille = 10, police = normal, couleur = ENCRE) => {
    const t = nettoyer(texte, police);
    page.drawText(t, { x: xDroite - police.widthOfTextAtSize(t, taille), y: yy, size: taille, font: police, color: couleur });
  };
  const nouvellePageSiBesoin = (hauteur: number) => {
    if (y - hauteur < marge + 40) {
      page = pdf.addPage([595.28, 841.89]);
      y = 841.89 - marge;
    }
  };

  if (options.test) {
    page.drawText("TEST - document sans valeur", { x: 95, y: 250, size: 36, font: gras, color: rgb(0.85, 0.2, 0.2), opacity: 0.18, rotate: degrees(35) });
  } else if (options.brouillon) {
    page.drawText("BROUILLON - document sans valeur", { x: 90, y: 300, size: 36, font: gras, color: rgb(0.85, 0.2, 0.2), opacity: 0.18, rotate: degrees(35) });
  }

  // Émetteur
  const e = d.emetteur;
  ecrire(e?.raison_sociale || "Émetteur non renseigné", marge, y, 14, gras);
  y -= 16;
  const infosEmetteur = [e?.forme_juridique, e?.adresse, ...(e?.identifiants ?? []).filter((i) => i.valeur).map((i) => `${i.libelle} : ${i.valeur}`), e?.email, e?.telephone].filter(Boolean) as string[];
  for (const l of infosEmetteur) {
    for (const s of couper(l, normal, 9, largeur / 2)) {
      ecrire(s, marge, y, 9, normal, GRIS);
      y -= 12;
    }
  }

  // Titre
  const titre = options.test ? "FACTURE DE TEST" : options.brouillon ? "BROUILLON" : d.type === "avoir" ? "AVOIR" : "FACTURE";
  let yd = 841.89 - marge;
  aDroite(titre, marge + largeur, yd, 18, gras);
  yd -= 18;
  if (d.numero) {
    aDroite(`N° ${d.numero}`, marge + largeur, yd, 10, gras);
    yd -= 13;
  }
  aDroite(`Date : ${date(d.emise_le)}`, marge + largeur, yd, 9, normal, GRIS);
  yd -= 12;
  if (d.type === "facture") {
    aDroite(`Échéance : ${date(d.echeance_le)}`, marge + largeur, yd, 9, normal, GRIS);
    yd -= 12;
  }
  aDroite(`Période : ${libelleMois(d.periode)}`, marge + largeur, yd, 9, normal, GRIS);
  yd -= 12;
  if (d.type === "avoir" && d.numero_origine) {
    aDroite(`Annule la facture ${d.numero_origine}`, marge + largeur, yd, 9, normal, GRIS);
    yd -= 12;
  }
  y = Math.min(y, yd) - 18;

  // Client
  const c = d.client;
  ecrire("Facturé à", marge, y, 9, gras, GRIS);
  y -= 13;
  const infosClient = [c?.nom, c?.adresse, c?.pays ? `Pays : ${c.pays}` : null, c?.numero_tva ? `N° TVA : ${c.numero_tva}` : null, c?.email].filter(Boolean) as string[];
  for (const l of infosClient) {
    for (const s of couper(l, normal, 10, largeur / 2)) {
      ecrire(s, marge, y, 10);
      y -= 13;
    }
  }
  y -= 14;

  // Lignes
  const cols = { libelle: marge, quantite: marge + largeur * 0.62, pu: marge + largeur * 0.8, montant: marge + largeur };
  page.drawLine({ start: { x: marge, y: y + 4 }, end: { x: marge + largeur, y: y + 4 }, thickness: 0.8, color: TRAIT });
  y -= 10;
  ecrire("Désignation", cols.libelle, y, 9, gras, GRIS);
  aDroite("Qté", cols.quantite, y, 9, gras, GRIS);
  aDroite("Prix unitaire HT", cols.pu, y, 9, gras, GRIS);
  aDroite("Montant HT", cols.montant, y, 9, gras, GRIS);
  y -= 8;
  page.drawLine({ start: { x: marge, y }, end: { x: marge + largeur, y }, thickness: 0.8, color: TRAIT });
  y -= 14;
  if (!d.lignes.length) {
    ecrire("Aucune ligne", cols.libelle, y, 10, normal, GRIS);
    y -= 14;
  }
  for (const l of d.lignes) {
    const morceaux = couper(l.libelle, normal, 10, largeur * 0.55);
    nouvellePageSiBesoin(14 * morceaux.length + 6);
    ecrire(morceaux[0], cols.libelle, y, 10);
    aDroite(String(l.quantite), cols.quantite, y, 10);
    aDroite(formaterMontant(l.prix_unitaire, d.devise), cols.pu, y, 10);
    aDroite(formaterMontant(l.montant, d.devise), cols.montant, y, 10);
    for (const m of morceaux.slice(1)) {
      y -= 13;
      ecrire(m, cols.libelle, y, 10);
    }
    y -= 18;
  }
  page.drawLine({ start: { x: marge, y: y + 6 }, end: { x: marge + largeur, y: y + 6 }, thickness: 0.8, color: TRAIT });
  y -= 10;

  // Totaux
  nouvellePageSiBesoin(70);
  const totaux: [string, number, boolean][] = [
    ["Total HT", d.total_ht, false],
    [d.regle_tva ? `${d.regle_tva.libelle} (${String(d.regle_tva.taux).replace(".", ",")} %)` : "TVA (règle à définir)", d.montant_tva, false],
    ["Total TTC", d.total_ttc, true],
  ];
  for (const [libelle, montant, fort] of totaux) {
    aDroite(libelle, cols.pu, y, 10, fort ? gras : normal);
    aDroite(formaterMontant(montant, d.devise), cols.montant, y, 10, fort ? gras : normal);
    y -= 15;
  }
  y -= 10;

  // Mentions
  const mentions = [
    d.regle_tva?.mention,
    d.type === "avoir" && d.motif_avoir ? `Motif : ${d.motif_avoir}` : null,
    d.type === "facture" ? e?.conditions_paiement : null,
    e?.mentions_pied,
  ].filter(Boolean) as string[];
  for (const m of mentions) {
    for (const s of couper(m, normal, 8.5, largeur)) {
      nouvellePageSiBesoin(12);
      ecrire(s, marge, y, 8.5, normal, GRIS);
      y -= 11;
    }
    y -= 4;
  }
  return pdf.save();
}
