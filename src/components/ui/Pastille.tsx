import type { ReactNode } from "react";

// Pastille de statut : teinte douce + texte foncé de la même famille
// (contraste AA vérifié dans globals.css). « info » utilise le Bleu Akilai.
export type TonPastille = "succes" | "attention" | "erreur" | "neutre" | "info";

const TONS: Record<TonPastille, { fond: string; point: string }> = {
  succes: { fond: "bg-succes-pastel text-succes-pastel-texte", point: "bg-succes" },
  attention: { fond: "bg-attention-pastel text-attention-pastel-texte", point: "bg-attention" },
  erreur: { fond: "bg-erreur-pastel text-erreur-pastel-texte", point: "bg-erreur" },
  neutre: { fond: "bg-neutre-pastel text-neutre-pastel-texte", point: "bg-gris" },
  info: { fond: "bg-bleu-pale text-bleu-texte", point: "bg-bleu" },
};

export function Pastille({ ton = "neutre", point = false, children, className = "" }: { ton?: TonPastille; point?: boolean; children: ReactNode; className?: string }) {
  const t = TONS[ton];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${t.fond} ${className}`}>
      {point && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.point}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

// Compteur rond (non lus, alertes) en Bleu Akilai.
export function Compteur({ valeur, max = 99, className = "" }: { valeur: number; max?: number; className?: string }) {
  if (valeur <= 0) return null;
  return (
    <span className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-bleu px-1 text-[11px] font-semibold leading-none text-white ${className}`}>
      {valeur > max ? `${max}+` : valeur}
    </span>
  );
}
