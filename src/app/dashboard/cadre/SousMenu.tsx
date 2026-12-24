"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ParcoursExamen } from "@/lib/auth/parcours-examen";
import { useNavigation } from "./useNavigation";

// Sous-menu de la rubrique active (ordinateur, menu replié) : affiché
// seulement quand la rubrique a plusieurs pages.
export function SousMenu({ modules, parcours, deplieInitial }: { modules: string[]; parcours: ParcoursExamen | null; deplieInitial: boolean }) {
  const [deplie, setDeplie] = useState(deplieInitial);
  const { rubrique, href } = useNavigation(modules, parcours);

  useEffect(() => {
    const surChangement = (e: Event) => setDeplie(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener("akilai:menu", surChangement);
    return () => window.removeEventListener("akilai:menu", surChangement);
  }, []);

  if (deplie || !rubrique || rubrique.liens.length < 2) return null;

  return (
    <nav aria-label={rubrique.label} className="hidden h-full min-h-0 w-56 shrink-0 flex-col border-r border-bordure bg-carte lg:flex">
      <div className="flex h-14 shrink-0 items-center border-b border-bordure px-5">
        <p className="font-display text-base font-semibold text-encre">{rubrique.label}</p>
      </div>
      <ul className="nav-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto p-3">
        {rubrique.liens.map((l) => {
          const actif = href === l.href;
          return (
            <li key={l.href}>
              <Link
                href={l.href}
                aria-current={actif ? "page" : undefined}
                className={`flex h-10 items-center rounded-lg px-3 text-sm transition-colors ${
                  actif ? "bg-bleu-pale font-medium text-encre" : "text-texte-secondaire hover:bg-brume hover:text-encre"
                }`}
              >
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
