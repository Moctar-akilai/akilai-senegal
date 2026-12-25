"use client";

import { useState } from "react";
import { initialesEntreprise } from "@/lib/entreprise/identite-commun";

// Logo de l'entreprise, ou ses initiales sur fond Bleu Akilai (migration 070).
export function PastilleIdentite({ nom, logoUrl, taille = 40 }: { nom: string; logoUrl: string | null; taille?: number }) {
  const [erreur, setErreur] = useState(false);
  const style = { width: taille, height: taille };
  if (logoUrl && !erreur) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logoUrl} alt="" style={style} onError={() => setErreur(true)} className="shrink-0 rounded-lg border border-bordure bg-carte object-contain" />;
  }
  return (
    <span
      aria-hidden="true"
      style={{ ...style, fontSize: Math.round(taille * 0.38) }}
      className="flex shrink-0 items-center justify-center rounded-lg bg-bleu font-display font-semibold text-white"
    >
      {initialesEntreprise(nom)}
    </span>
  );
}
