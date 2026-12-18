import type { ReactNode } from "react";

// Carte : zone de travail blanche sur le fond Brume, bordure légère.
export function Carte({ children, className = "", padding = true }: { children: ReactNode; className?: string; padding?: boolean }) {
  return <div className={`rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] ${padding ? "p-4 sm:p-6" : ""} ${className}`}>{children}</div>;
}

// En-tête de carte : titre (Quicksand), description, action à droite.
export function EnTeteCarte({ titre, description, action }: { titre: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="font-display text-lg font-semibold text-encre">{titre}</h2>
        {description && <p className="mt-1 text-sm text-texte-secondaire">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// En-tête de page : titre, description et actions.
export function EnTetePage({ titre, description, actions }: { titre: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-semibold text-encre">{titre}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-texte-secondaire">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
