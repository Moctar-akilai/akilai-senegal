"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import { navigationActive, rubriquesVisibles } from "@/lib/dashboard/navigation";
import type { ParcoursExamen } from "@/lib/auth/parcours-examen";
import { useT } from "@/lib/i18n/contexte";

// Compte d'examen : ancien menu (fourni par le layout du dashboard).
const AncienMenu = createContext(false);
export function FournisseurAncienMenu({ actif, children }: { actif: boolean; children: ReactNode }) {
  return createElement(AncienMenu.Provider, { value: actif }, children);
}

// Rubriques visibles du compte et rubrique/lien actifs pour l'adresse courante.
export function useNavigation(modules: string[], parcours: ParcoursExamen | null) {
  const pathname = usePathname();
  const params = useSearchParams();
  const ancienMenu = useContext(AncienMenu);
  const t = useT();
  // Libellés traduits (anglais) ; chemins et identifiants inchangés.
  const rubriques = useMemo(
    () => rubriquesVisibles(modules, parcours, ancienMenu).map((r) => ({ ...r, label: t(r.label), liens: r.liens.map((l) => ({ ...l, label: t(l.label) })) })),
    [modules, parcours, ancienMenu, t]
  );
  const actif = useMemo(() => navigationActive(rubriques, pathname, params), [rubriques, pathname, params]);
  return { rubriques, ...actif };
}
