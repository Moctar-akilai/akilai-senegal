"use client";

import { useState } from "react";
import { Bouton, Champ } from "@/components/ui";

// Livreur de l'établissement (facultatif) : son prénom et/ou son numéro sont
// donnés au client dans le message « en route ».
export function LivreurManuel({
  nom,
  telephone,
  occupe,
  onEnregistrer,
}: {
  nom: string | null;
  telephone: string | null;
  occupe: boolean;
  onEnregistrer: (v: { nom: string; telephone: string }) => void;
}) {
  const [v, setV] = useState({ nom: nom ?? "", telephone: telephone ?? "" });
  const deja = !!(nom || telephone);
  return (
    <details className="mt-2" open={deja}>
      <summary className="cursor-pointer text-bleu-texte">
        {deja ? `Livreur : ${[nom, telephone].filter(Boolean).join(" · ")}` : "Ajouter le livreur (facultatif)"}
      </summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Champ label="Prénom" value={v.nom} maxLength={40} onChange={(e) => setV({ ...v, nom: e.target.value })} />
        <Champ label="Numéro" type="tel" value={v.telephone} maxLength={20} onChange={(e) => setV({ ...v, telephone: e.target.value })} />
      </div>
      <p className="mt-1 text-texte-secondaire">Donnés au client dans le message « Ta commande vient de partir ».</p>
      <Bouton className="mt-2" taille="petit" variante="secondaire" disabled={occupe} onClick={() => onEnregistrer(v)}>
        Enregistrer
      </Bouton>
    </details>
  );
}
