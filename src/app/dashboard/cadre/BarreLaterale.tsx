"use client";

import Link from "next/link";
import { useState, type FocusEvent, type MouseEvent } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Logo } from "@/components/ui";
import type { ParcoursExamen } from "@/lib/auth/parcours-examen";
import { iconeRubrique } from "./icones";
import { useNavigation } from "./useNavigation";
import { useT } from "@/lib/i18n/contexte";
import { IdentiteCadre } from "./IdentiteCadre";
import type { IdentiteEntreprise } from "@/lib/entreprise/identite-commun";

import { COOKIE_MENU_DEPLIE, arriveeRubrique } from "@/lib/dashboard/navigation";

// ============================================================================
// Barre latérale (ordinateur, 1024 px et plus).
// - Repliée (64 px) : une icône par rubrique, libellé au survol ou au focus ;
//   le sous-menu de la rubrique active s'affiche à côté (SousMenu).
// - Dépliée : icônes et libellés, sous-pages de la rubrique active en dessous.
// Le choix est gardé dans un cookie (lu par le layout : pas de saut à
// l'affichage).
// ============================================================================
export function BarreLaterale({
  modules,
  parcours,
  deplieInitial,
  identite,
}: {
  modules: string[];
  parcours: ParcoursExamen | null;
  deplieInitial: boolean;
  // Nom et logo de l'entreprise ; null (comptes d'examen) = logo Akilai.
  identite: IdentiteEntreprise | null;
}) {
  const [deplie, setDeplie] = useState(deplieInitial);
  // Libellé au survol de la barre repliée : affiché en position fixe pour
  // ne pas être coupé par le défilement interne de la barre.
  const [bulle, setBulle] = useState<{ texte: string; y: number } | null>(null);
  const montrer = (texte: string) => (e: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    if (deplie) return;
    const r = e.currentTarget.getBoundingClientRect();
    setBulle({ texte, y: r.top + r.height / 2 });
  };
  const cacher = () => setBulle(null);
  const t = useT();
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
      className={`relative z-30 hidden h-full min-h-0 shrink-0 flex-col border-r border-bordure bg-carte lg:flex ${deplie ? "w-60" : "w-16"}`}
      aria-label={t("Menu principal")}
    >
      <div className={`flex h-14 shrink-0 items-center border-b border-bordure ${deplie ? "px-5" : "justify-center"}`}>
        {identite ? (
          <IdentiteCadre identite={identite} deplie={deplie} />
        ) : (
          <Link href="/dashboard" className="rounded-md" aria-label={t("Akilai, accueil")}>
            {deplie ? <Logo variante="logo" hauteur={33} /> : <Logo variante="symbole" hauteur={20} />}
          </Link>
        )}
      </div>

      {/* Défilement interne si la hauteur manque : logo en haut et bouton de
          repli en bas restent toujours visibles. */}
      <nav className={`nav-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-3 ${deplie ? "px-3" : "px-2"}`} onScroll={cacher}>
        <ul className="space-y-1">
          {rubriques.map((r) => {
            const Icone = iconeRubrique(r.icone);
            const estActive = active?.id === r.id;
            return (
              <li key={r.id}>
                <Link
                  href={arriveeRubrique(r)}
                  onMouseEnter={montrer(r.label)}
                  onMouseLeave={cacher}
                  onFocus={montrer(r.label)}
                  onBlur={cacher}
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
                    // Libellé lu par les lecteurs d'écran ; affiché au survol par la bulle.
                    <span className="sr-only">{r.label}</span>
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
          onClick={() => {
            cacher();
            basculer();
          }}
          onMouseEnter={montrer(t("Déplier le menu"))}
          onMouseLeave={cacher}
          onFocus={montrer(t("Déplier le menu"))}
          onBlur={cacher}
          aria-expanded={deplie}
          className={`group relative flex h-11 w-full items-center rounded-lg text-sm text-texte-secondaire transition-colors hover:bg-brume hover:text-encre ${deplie ? "gap-3 px-3" : "justify-center"}`}
        >
          {deplie ? <PanelLeftClose className="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" /> : <PanelLeftOpen className="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />}
          {deplie ? (
            <span>{t("Replier le menu")}</span>
          ) : (
            <span className="sr-only">{t("Déplier le menu")}</span>
          )}
        </button>
      </div>
      {!deplie && bulle && (
        <span
          aria-hidden="true"
          style={{ top: bulle.y }}
          className="pointer-events-none fixed left-[4.75rem] z-50 -translate-y-1/2 whitespace-nowrap rounded-md bg-encre px-2.5 py-1.5 text-xs font-medium text-white shadow-[var(--shadow-flottant)]"
        >
          {bulle.texte}
        </span>
      )}
    </aside>
  );
}
