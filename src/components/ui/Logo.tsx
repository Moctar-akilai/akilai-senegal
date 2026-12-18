// ============================================================================
// Logo Akilai (fichiers de la charte, copiés dans public/marque).
// - « logo » : mot-symbole complet, au moins 120 px de large à l'écran ;
// - « symbole » : A traversé + point, au moins 24 px (barre repliée, favicon).
// Zone de protection : un espace libre égal à la hauteur du « k » autour du
// logo ; les conteneurs qui l'accueillent gardent cette marge.
// ============================================================================

const FICHIERS = {
  logo: { clair: "/marque/akilai-logo.svg", sombre: "/marque/akilai-logo-blanc.svg", ratio: 297.4 / 82 },
  symbole: { clair: "/marque/akilai-symbole.svg", sombre: "/marque/akilai-symbole-blanc.svg", ratio: 118 / 82 },
};

export function Logo({ variante = "logo", fond = "clair", hauteur, className = "" }: { variante?: "logo" | "symbole"; fond?: "clair" | "sombre"; hauteur: number; className?: string }) {
  const f = FICHIERS[variante];
  const minimum = variante === "logo" ? 120 / f.ratio : 24 / f.ratio;
  const h = Math.max(hauteur, minimum);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- SVG statique de la charte, pas d'optimisation utile
    <img src={fond === "clair" ? f.clair : f.sombre} alt="Akilai" width={Math.round(h * f.ratio)} height={Math.round(h)} className={`block shrink-0 ${className}`} />
  );
}
