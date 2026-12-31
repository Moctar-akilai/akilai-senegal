// Génère les petites icônes PNG du menu WhatsApp (Flow) : bloc « start » des
// lignes sans photo de la liste de navigation (« Voir ma commande »,
// « Tes dernières commandes », « Non merci »…). Lancé une fois à la main :
//   node scripts/generer-icones-flow.mjs
// Écrit src/lib/restaurant/flows/icones-flow.ts (PNG en base64, embarqués).
// Tracés : icônes lucide (licence ISC).
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const TAILLE = 96;
const FOND = "#E4F2EA"; // vert pâle (succes-pastel de la charte)
const TRAIT = "#237A4B"; // vert (succes)

const ICONES = {
  PANIER: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  HISTORIQUE: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  CROIX: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  PLUS: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  // Ligne sans photo dans une liste où d'autres lignes ont une image.
  COUVERTS: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  // Même usage dans le menu de la boutique (module Commerce).
  SAC: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
};

const icone = 52;
const decalage = (TAILLE - icone) / 2;
const echelle = icone / 24;
let sortie = `// Fichier généré par scripts/generer-icones-flow.mjs : ne pas modifier à la main.
// Icônes ${TAILLE} × ${TAILLE} px (PNG en base64) du bloc « start » des listes du menu WhatsApp.
`;
for (const [nom, traces] of Object.entries(ICONES)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TAILLE}" height="${TAILLE}" viewBox="0 0 ${TAILLE} ${TAILLE}">
<rect width="${TAILLE}" height="${TAILLE}" rx="20" fill="${FOND}"/>
<g transform="translate(${decalage} ${decalage}) scale(${echelle})" fill="none" stroke="${TRAIT}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${traces}</g>
</svg>`;
  const png = await sharp(Buffer.from(svg)).png({ palette: true, colours: 16, compressionLevel: 9 }).toBuffer();
  sortie += `export const ICONE_${nom} = "${png.toString("base64")}"; // ${png.length} octets\n`;
}
writeFileSync(new URL("../src/lib/restaurant/flows/icones-flow.ts", import.meta.url), sortie);
console.log(sortie.slice(0, 400));
