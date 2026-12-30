import { LIMITES_IMPORT, lireCsv } from "./import-commun";

// Lecture d'un fichier CSV ou Excel dans le navigateur (jamais envoyé au
// serveur, qui ne reçoit que les cellules et les revérifie).
export async function lireFichierCatalogue(f: File): Promise<{ tableau: string[][] } | { erreur: string }> {
  const ext = f.name.toLowerCase().split(".").pop() ?? "";
  if (f.size > LIMITES_IMPORT.octets) return { erreur: "Fichier trop lourd : 5 Mo au plus." };
  if (ext === "xls" || ext === "ods" || ext === "numbers") return { erreur: "Ce format n'est pas lu : enregistrez le fichier en .xlsx (Excel) ou en CSV." };
  if (ext !== "xlsx" && ext !== "csv" && ext !== "txt") return { erreur: "Choisissez un fichier Excel (.xlsx) ou CSV." };
  try {
    const tableau = ext === "xlsx" ? await lireXlsx(f) : lireCsv(decoder(await f.arrayBuffer()));
    if (tableau.length < 2) return { erreur: "Le fichier doit contenir une ligne de titres puis au moins un produit." };
    return { tableau };
  } catch {
    return { erreur: "Fichier illisible. Enregistrez-le de nouveau en .xlsx ou en CSV, puis réessayez." };
  }
}

// Excel enregistre souvent ses CSV en Windows-1252 : repli si ce n'est pas de l'UTF-8.
export function decoder(octets: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(octets);
  } catch {
    return new TextDecoder("windows-1252").decode(octets);
  }
}

export async function lireXlsx(f: Blob | ArrayBuffer): Promise<string[][]> {
  const { readSheet } = await import("read-excel-file/universal-single-thread");
  const lignes = await readSheet(f);
  return lignes.map((l) => l.map(celluleTexte)).filter((l) => l.some((c) => c));
}

export function celluleTexte(c: unknown): string {
  if (c === null || c === undefined) return "";
  if (c instanceof Date) return `${String(c.getUTCDate()).padStart(2, "0")}/${String(c.getUTCMonth() + 1).padStart(2, "0")}/${c.getUTCFullYear()}`;
  // 0,1 + 0,2 dans une formule : 15 chiffres significatifs, comme Excel.
  if (typeof c === "number") return String(Number(c.toPrecision(15)));
  if (typeof c === "boolean") return c ? "oui" : "non";
  return String(c).trim();
}
