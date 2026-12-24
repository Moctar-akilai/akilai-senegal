import Link from "next/link";
import { Check, LoaderCircle } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

// ============================================================================
// Bouton de la charte Akilai. Quatre variantes :
// - principal : fond Encre, texte blanc (une action principale par zone) ;
// - secondaire : fond blanc, bordure, texte Encre ;
// - discret : sans fond ni bordure (actions de second plan, barres d'outils) ;
// - danger : suppression, déconnexion d'un compte, action irréversible.
// Tailles : « normal » (40 px, 44 px sur téléphone) et « petit » (32 px).
// `classesBouton()` donne les mêmes classes pour un élément existant.
// État d'une action (`etat`, voir `useAction`) : « encours » = roue + libellé
// « Enregistrement… », bouton désactivé (pas de double clic) ; « succes » =
// coche + « Enregistré » pendant 2 s ; « repos » = libellé normal.
// ============================================================================

export type VarianteBouton = "principal" | "secondaire" | "discret" | "danger";
export type TailleBouton = "normal" | "petit";

const BASE =
  "inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50";

const VARIANTES: Record<VarianteBouton, string> = {
  principal: "bg-encre text-white hover:bg-encre-survol active:bg-nuit",
  secondaire: "border border-bordure-forte bg-carte text-encre hover:bg-brume active:bg-bordure",
  discret: "text-texte-secondaire hover:bg-brume hover:text-encre active:bg-bordure",
  danger: "border border-erreur/30 bg-carte text-erreur-pastel-texte hover:bg-erreur-pastel active:bg-erreur-pastel",
};

const TAILLES: Record<TailleBouton, string> = {
  normal: "min-h-11 px-4 text-sm lg:min-h-10",
  petit: "min-h-8 px-3 text-xs",
};

export function classesBouton(variante: VarianteBouton = "principal", taille: TailleBouton = "normal", extra = "") {
  return `${BASE} ${VARIANTES[variante]} ${TAILLES[taille]} ${extra}`.trim();
}

type Commun = { variante?: VarianteBouton; taille?: TailleBouton; icone?: ReactNode; className?: string; children?: ReactNode };

export type EtatBouton = "repos" | "encours" | "succes";

type ProprietesEtat = { etat?: EtatBouton; libelleEncours?: string; libelleSucces?: string };

export function Bouton({
  variante = "principal",
  taille = "normal",
  icone,
  className = "",
  children,
  type = "button",
  etat = "repos",
  libelleEncours = "Enregistrement…",
  libelleSucces = "Enregistré",
  disabled,
  ...reste
}: Commun & ProprietesEtat & ComponentProps<"button">) {
  const taillesIcone = taille === "petit" ? "h-3.5 w-3.5" : "h-4 w-4";
  return (
    <button
      type={type}
      className={classesBouton(variante, taille, className)}
      disabled={disabled || etat === "encours"}
      aria-busy={etat === "encours" || undefined}
      data-etat={etat === "repos" ? undefined : etat}
      {...reste}
    >
      {etat === "encours" ? (
        <>
          <LoaderCircle className={`${taillesIcone} animate-spin`} aria-hidden />
          {libelleEncours}
        </>
      ) : etat === "succes" ? (
        <>
          <Check className={taillesIcone} strokeWidth={2.5} aria-hidden />
          {libelleSucces}
        </>
      ) : (
        <>
          {icone}
          {children}
        </>
      )}
    </button>
  );
}

// Même apparence, pour une navigation (lien interne).
export function BoutonLien({ variante = "principal", taille = "normal", icone, className = "", children, ...reste }: Commun & ComponentProps<typeof Link>) {
  return (
    <Link className={classesBouton(variante, taille, className)} {...reste}>
      {icone}
      {children}
    </Link>
  );
}
