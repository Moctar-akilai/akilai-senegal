import type { ReactNode } from "react";

// Page ou zone vide : une icône sobre, un titre, une aide qui dit quoi faire
// et, si possible, le bouton qui le fait. Pas d'illustration.
export function PageVide({ icone, titre, aide, action, className = "" }: { icone?: ReactNode; titre: string; aide?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col items-center rounded-lg border border-dashed border-bordure-forte bg-carte px-6 py-12 text-center ${className}`}>
      {icone && <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-brume text-texte-secondaire">{icone}</div>}
      <h2 className="font-display text-lg font-semibold text-encre">{titre}</h2>
      {aide && <div className="mt-2 max-w-md text-sm text-texte-secondaire">{aide}</div>}
      {action && <div className="mt-6 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
