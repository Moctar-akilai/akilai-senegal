"use client";

import { useId, type ComponentProps, type ReactNode } from "react";

// ============================================================================
// Champ de saisie et liste déroulante de la charte : libellé visible au-dessus,
// aide et erreur en dessous, reliées au champ pour les lecteurs d'écran.
// Texte en 16 px sur téléphone (évite le zoom automatique d'iOS).
// ============================================================================

export const CLASSES_CHAMP =
  "block w-full rounded-lg border border-bordure-forte bg-carte px-3 text-base text-encre placeholder:text-gris transition-colors outline-none hover:border-gris focus:border-bleu focus:ring-2 focus:ring-bleu/25 disabled:cursor-not-allowed disabled:bg-brume disabled:text-texte-secondaire aria-[invalid=true]:border-erreur sm:text-sm";

type Entourage = { label: string; aide?: ReactNode; erreur?: string | null; className?: string };

function Entoure({ id, label, aide, erreur, className = "", children }: Entourage & { id: string; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-encre">
        {label}
      </label>
      {children}
      {aide && !erreur && (
        <p id={`${id}-aide`} className="mt-1.5 text-xs text-texte-secondaire">
          {aide}
        </p>
      )}
      {erreur && (
        <p id={`${id}-erreur`} role="alert" className="mt-1.5 text-xs font-medium text-erreur">
          {erreur}
        </p>
      )}
    </div>
  );
}

function decritPar(id: string, aide: unknown, erreur: unknown) {
  if (erreur) return `${id}-erreur`;
  if (aide) return `${id}-aide`;
  return undefined;
}

export function Champ({ label, aide, erreur, className, id, ...reste }: Entourage & Omit<ComponentProps<"input">, "className">) {
  const auto = useId();
  const cle = id ?? auto;
  return (
    <Entoure id={cle} label={label} aide={aide} erreur={erreur} className={className}>
      <input id={cle} aria-invalid={erreur ? true : undefined} aria-describedby={decritPar(cle, aide, erreur)} className={`${CLASSES_CHAMP} h-11 lg:h-10`} {...reste} />
    </Entoure>
  );
}

export function ListeDeroulante({ label, aide, erreur, className, id, children, ...reste }: Entourage & Omit<ComponentProps<"select">, "className">) {
  const auto = useId();
  const cle = id ?? auto;
  return (
    <Entoure id={cle} label={label} aide={aide} erreur={erreur} className={className}>
      <select id={cle} aria-invalid={erreur ? true : undefined} aria-describedby={decritPar(cle, aide, erreur)} className={`${CLASSES_CHAMP} h-11 pr-8 lg:h-10`} {...reste}>
        {children}
      </select>
    </Entoure>
  );
}
