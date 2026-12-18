import type { ReactNode } from "react";

// ============================================================================
// Tableau de la charte : en-têtes discrets sur Brume, lignes séparées par
// une bordure, défilement horizontal sur téléphone plutôt qu'un débordement.
// ============================================================================

export function Tableau({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`overflow-x-auto rounded-lg border border-bordure bg-carte ${className}`}>
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  );
}

export function TableauEnTete({ colonnes }: { colonnes: (string | { label: string; alignement?: "droite" })[] }) {
  return (
    <thead className="bg-brume/60">
      <tr className="border-b border-bordure">
        {colonnes.map((c) => {
          const col = typeof c === "string" ? { label: c } : c;
          return (
            <th key={col.label} scope="col" className={`px-4 py-2.5 text-xs font-medium text-texte-secondaire ${col.alignement === "droite" ? "text-right" : ""}`}>
              {col.label}
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

export function TableauLigne({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <tr className={`border-b border-bordure last:border-0 hover:bg-brume/50 ${className}`}>{children}</tr>;
}

export function TableauCellule({ children, alignement, className = "" }: { children: ReactNode; alignement?: "droite"; className?: string }) {
  return <td className={`px-4 py-3 text-encre ${alignement === "droite" ? "text-right tabular-nums" : ""} ${className}`}>{children}</td>;
}
