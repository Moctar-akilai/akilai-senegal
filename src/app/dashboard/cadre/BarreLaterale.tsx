"use client";

import Link from "next/link";
import { useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Logo } from "@/components/ui";
import type { ParcoursExamen } from "@/lib/auth/parcours-examen";
import { iconeRubrique } from "./icones";
import { useNavigation } from "./useNavigation";

import { COOKIE_MENU_DEPLIE, arriveeRubrique } from "@/lib/dashboard/navigation";

// ============================================================================
// Barre latérale (ordinateur, 1024 px et plus).
// - Repliée (64 px) : une icône par rubrique, libellé au survol ou au focus ;
//   le sous-menu de la rubrique active s'affiche à côté (SousMenu).
// - Dépliée : icônes et libellés, sous-pages de la rubrique active en dessous.
// Le choix est gardé dans un cookie (lu par le layout : pas de saut à
// l'affichage).
// ============================================================================
export function BarreLaterale({ modules, parcours, deplieInitial }: { modules: string[]; parcours: ParcoursExamen | null; deplieInitial: boolean }) {
  const [deplie, setDeplie] = useState(deplieInitial);
  const { rubriques, rubrique: active, href: lienActif } = useNavigation(modules, parcours);

  function basculer() {
    const suivant = !deplie;
    setDeplie(suivant);
    document.cookie = `${COOKIE_MENU_DEPLIE}=${suivant ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
    // Le sous-menu séparé dépend de ce choix : prévenir le reste du cadre.
    window.dispatchEvent(new CustomEvent("akilai:menu", { detail: suivant }));
  }

  return (
    <aside
      className={`sticky top-0 z-30 hidden h-screen shrink-0 flex-col border-r border-bordure bg-carte lg:flex ${deplie ? "w-60" : "w-16"}`}
      aria-label="Menu principal"
    >
      <div className={`flex h-14 shrink-0 items-center border-b border-bordure ${deplie ? "px-5" : "justify-center"}`}>
        <Link href="/dashboard" className="rounded-md" aria-label="Akilai, accueil">
          {deplie ? <Logo variante="logo" hauteur={33} /> : <Logo variante="symbole" hauteur={20} />}
        </Link>
      </div>

      <nav className={`flex-1 py-3 ${deplie ? "nav-scroll overflow-y-auto px-3" : "px-2"}`}>
        <ul className="space-y-1">
          {rubriques.map((r) => {
            const Icone = iconeRubrique(r.icone);
            const estActive = active?.id === r.id;
            return (
              <li key={r.id}>
                <Link
                  href={arriveeRubrique(r)}
                  aria-current={estActive && r.liens.length === 1 ? "page" : undefined}
                  className={`group relative flex h-11 items-center rounded-lg text-sm font-medium transition-colors ${
                    deplie ? "gap-3 px-3" : "justify-center"
                  } ${estActive ? "bg-brume text-encre" : "text-texte-secondaire hover:bg-brume hover:text-encre"}`}
                >
                  {estActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-bleu" aria-hidden="true" />}
                  <Icone className={`h-5 w-5 shrink-0 ${estActive ? "text-encre" : ""}`} strokeWidth={1.75} aria-hidden="true" />
                  {deplie ? (
                    <span className="truncate">{r.label}</span>
                  ) : (
                    // Libellé au survol et au focus clavier ; toujours lu par les lecteurs d'écran.
                    <span className="pointer-events-none absolute left-full top-1/2 z-40 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-encre px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-[var(--shadow-flottant)] transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                      {r.label}
                    </span>
                  )}
                </Link>
                {deplie && estActive && r.liens.length > 1 && (
                  <ul className="mb-2 ml-[1.375rem] mt-1 space-y-0.5 border-l border-bordure pl-3">
                    {r.liens.map((l) => (
                      <li key={l.href}>
                        <Link
                          href={l.href}
                          aria-current={lienActif === l.href ? "page" : undefined}
                          className={`flex h-9 items-center rounded-md px-2.5 text-sm transition-colors ${
                            lienActif === l.href ? "bg-bleu-pale font-medium text-encre" : "text-texte-secondaire hover:bg-brume hover:text-encre"
                          }`}
                        >
                          {l.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className={`shrink-0 border-t border-bordure p-2 ${deplie ? "px-3" : ""}`}>
        <button
          type="button"
          onClick={basculer}
          aria-expanded={deplie}
          className={`group relative flex h-11 w-full items-center rounded-lg text-sm text-texte-secondaire transition-colors hover:bg-brume hover:text-encre ${deplie ? "gap-3 px-3" : "justify-center"}`}
        >
          {deplie ? <PanelLeftClose className="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" /> : <PanelLeftOpen className="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />}
          {deplie ? (
            <span>Replier le menu</span>
          ) : (
            <span className="pointer-events-none absolute left-full top-1/2 z-40 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-encre px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-[var(--shadow-flottant)] transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              Déplier le menu
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}
