"use client";

import { Bouton, Modale } from "@/components/ui";

export function ModaleAVenir({
  ouvert,
  titre,
  description,
  onFermer,
}: {
  ouvert: boolean;
  titre: string;
  description: string;
  onFermer: () => void;
}) {
  return (
    <Modale
      ouvert={ouvert}
      titre={titre}
      description={description}
      onFermer={onFermer}
      largeur="sm"
      actions={
        <Bouton onClick={onFermer} className="w-full sm:w-auto">
          Compris
        </Bouton>
      }
    />
  );
}
