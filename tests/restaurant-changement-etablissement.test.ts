import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Tableau de bord (29/12) : changer d'établissement dans le sélecteur
// gardait les réglages, le menu ou les commandes de l'ancien jusqu'à
// l'actualisation (états React initialisés une seule fois). Chaque page qui
// dépend de l'établissement (?e=) porte la clé de l'établissement sur sa
// racine : le changement recrée la page avec les données du nouveau, et
// aucun formulaire de l'ancien ne reste affiché (ni ne peut l'enregistrer).
const PAGES: [string, RegExp][] = [
  ["src/app/dashboard/restaurant/reglages/page.tsx", /<div key=\{courant\.id\}/],
  ["src/app/dashboard/restaurant/menu/page.tsx", /<div key=\{courant\.id\}/],
  ["src/app/dashboard/restaurant/menu/import/page.tsx", /<div key=\{courant\.id\}/],
  ["src/app/dashboard/restaurant/menu/plat/[id]/page.tsx", /<FichePlat key=\{courant\.id\}/],
  ["src/app/dashboard/restaurant/menu/formule/[id]/page.tsx", /<FicheFormule key=\{courant\.id\}/],
  ["src/app/dashboard/restaurant/fidelisation/page.tsx", /<div key=\{courant\.id\}/],
];

describe("changement d'établissement dans le tableau de bord", () => {
  it.each(PAGES)("%s : page recréée pour le nouvel établissement", (chemin, motif) => {
    expect(readFileSync(chemin, "utf8")).toMatch(motif);
  });
  it("écran Commandes et historique : recréés pour le nouvel établissement", () => {
    const s = readFileSync("src/app/dashboard/restaurant/commandes/page.tsx", "utf8");
    expect(s.match(/<div key=\{etab\.id\}/g)).toHaveLength(2);
  });
  it("toutes les pages de la rubrique qui lisent ?e= sont couvertes", () => {
    const pages = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? pages(join(d, n)) : n === "page.tsx" ? [join(d, n)] : []));
    const fichiers = pages("src/app/dashboard/restaurant").filter((f) => readFileSync(f, "utf8").includes("chargerEtablissement(")).sort();
    expect(fichiers).toEqual([...PAGES.map(([c]) => c), "src/app/dashboard/restaurant/commandes/page.tsx"].sort());
  });
});
