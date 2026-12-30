"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n/contexte";

// ============================================================================
// Fenêtre modale de la charte : voile Encre léger, panneau blanc, titre en
// Quicksand, pied d'actions. Sur téléphone, elle s'ouvre depuis le bas
// (pleine largeur). Échap et un clic sur le voile la ferment ; le focus
// entre dans la fenêtre à l'ouverture et revient ensuite où il était.
// ============================================================================

export function Modale({
  ouvert,
  titre,
  description,
  onFermer,
  children,
  actions,
  largeur = "md",
}: {
  ouvert: boolean;
  titre: string;
  description?: ReactNode;
  onFermer: () => void;
  children?: ReactNode;
  actions?: ReactNode;
  largeur?: "sm" | "md" | "lg";
}) {
  const t = useT();
  const idTitre = useId();
  const panneau = useRef<HTMLDivElement>(null);
  // Dernière fonction de fermeture, sans relancer l'effet à chaque rendu
  // (sinon le focus reviendrait sur le panneau pendant la saisie).
  const fermer = useRef(onFermer);
  useEffect(() => {
    fermer.current = onFermer;
  }, [onFermer]);

  useEffect(() => {
    if (!ouvert) return;
    const precedent = document.activeElement as HTMLElement | null;
    panneau.current?.focus();
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === "Escape") fermer.current();
    };
    document.addEventListener("keydown", surTouche);
    return () => {
      document.removeEventListener("keydown", surTouche);
      precedent?.focus?.();
    };
  }, [ouvert]);

  if (!ouvert) return null;

  const max = largeur === "sm" ? "sm:max-w-sm" : largeur === "lg" ? "sm:max-w-2xl" : "sm:max-w-lg";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-encre/30 sm:items-center sm:px-4" onClick={onFermer}>
      <div
        ref={panneau}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitre}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[90dvh] w-full flex-col rounded-t-lg border border-bordure bg-carte shadow-[var(--shadow-flottant)] outline-none sm:rounded-lg ${max}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-bordure px-5 py-4">
          <div className="min-w-0">
            <h2 id={idTitre} className="font-display text-lg font-semibold text-encre">
              {titre}
            </h2>
            {description && <p className="mt-1 text-sm text-texte-secondaire">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onFermer}
            className="-mr-2 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-texte-secondaire transition-colors hover:bg-brume hover:text-encre lg:h-9 lg:w-9"
            aria-label={t("Fermer")}
          >
            <X className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
        {children && <div className="overflow-y-auto px-5 py-4 text-sm text-encre">{children}</div>}
        {actions && <div className="flex flex-col-reverse gap-2 border-t border-bordure px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:pb-4">{actions}</div>}
      </div>
    </div>
  );
}
