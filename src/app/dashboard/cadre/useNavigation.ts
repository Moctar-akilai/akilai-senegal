"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { navigationActive, rubriquesVisibles } from "@/lib/dashboard/navigation";
import type { ParcoursExamen } from "@/lib/auth/parcours-examen";

// Rubriques visibles du compte et rubrique/lien actifs pour l'adresse courante.
export function useNavigation(modules: string[], parcours: ParcoursExamen | null) {
  const pathname = usePathname();
  const params = useSearchParams();
  const rubriques = useMemo(() => rubriquesVisibles(modules, parcours), [modules, parcours]);
  const actif = useMemo(() => navigationActive(rubriques, pathname, params), [rubriques, pathname, params]);
  return { rubriques, ...actif };
}
