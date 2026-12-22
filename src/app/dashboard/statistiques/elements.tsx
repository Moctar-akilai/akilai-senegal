import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { Variation } from "@/lib/statistiques/statistiques-commun";

// Éléments communs des statistiques (page Statistiques, résumé Restaurant).

export function PasDeDonnees({ aide }: { aide?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-bordure-forte px-4 py-8 text-center">
      <p className="text-sm font-medium text-encre">Pas encore de données</p>
      {aide && <p className="mt-1 text-sm text-texte-secondaire">{aide}</p>}
    </div>
  );
}

export function Evolution({ v, inverse = false }: { v: Variation; inverse?: boolean }) {
  if (!v) return <span className="text-xs text-texte-secondaire">Pas de comparaison</span>;
  if (v.sens === "stable") {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs text-texte-secondaire">
        <Minus className="h-3.5 w-3.5" aria-hidden="true" /> Stable
      </span>
    );
  }
  // Une hausse est favorable, sauf pour un indicateur « inverse » (délai, échecs).
  const favorable = (v.sens === "hausse") !== inverse;
  const Icone = v.sens === "hausse" ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${favorable ? "text-succes" : "text-erreur"}`}>
      <Icone className="h-3.5 w-3.5" aria-hidden="true" />
      {v.sens === "hausse" ? "+" : "−"}
      {v.pourcentage} %<span className="sr-only"> par rapport à la période précédente</span>
    </span>
  );
}

export function Indicateur({ libelle, valeur, v, inverse, aide }: { libelle: string; valeur: ReactNode; v?: Variation; inverse?: boolean; aide?: string }) {
  return (
    <div className="rounded-lg border border-bordure bg-carte p-3 sm:p-4">
      <p className="text-xs text-texte-secondaire" title={aide}>
        {libelle}
      </p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-encre">{valeur}</p>
      {v !== undefined && (
        <div className="mt-1">
          <Evolution v={v} inverse={inverse} />
        </div>
      )}
    </div>
  );
}

