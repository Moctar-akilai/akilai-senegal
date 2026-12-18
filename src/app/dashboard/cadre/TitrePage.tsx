"use client";

import type { ParcoursExamen } from "@/lib/auth/parcours-examen";
import { useNavigation } from "./useNavigation";

// Titre de la barre du haut : la rubrique, puis la sous-page quand la
// rubrique en a plusieurs (« Publications / Médiathèque »).
export function TitrePage({ modules, parcours }: { modules: string[]; parcours: ParcoursExamen | null }) {
  const { rubrique, href } = useNavigation(modules, parcours);
  if (!rubrique) return null;
  const sousPage = rubrique.liens.length > 1 ? rubrique.liens.find((l) => l.href === href)?.label : null;
  return (
    <p className="flex min-w-0 items-baseline gap-2 truncate font-display text-base font-semibold text-encre">
      <span className="truncate">{rubrique.label}</span>
      {sousPage && (
        <span className="hidden truncate font-sans text-sm font-normal text-texte-secondaire sm:inline">
          <span aria-hidden="true">/ </span>
          {sousPage}
        </span>
      )}
    </p>
  );
}
