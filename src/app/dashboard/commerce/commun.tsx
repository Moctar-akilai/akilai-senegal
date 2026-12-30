"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Package, Search } from "lucide-react";
import { Bouton, CLASSES_CHAMP, Pastille } from "@/components/ui";
import { FILTRES_CATALOGUE, type Boutique, type EtatStock, type Rayon } from "@/lib/commerce/catalogue-commun";

export const CHAMP = `${CLASSES_CHAMP} h-11 lg:h-10`;

export function SelecteurBoutique({ boutiques, courante, chemin }: { boutiques: Boutique[]; courante: string; chemin: string }) {
  const router = useRouter();
  if (boutiques.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm text-texte-secondaire">
      <span className="shrink-0">Boutique</span>
      <select value={courante} onChange={(e) => router.push(`${chemin}${chemin.includes("?") ? "&" : "?"}e=${e.target.value}`)} className={`${CLASSES_CHAMP} h-11 w-auto min-w-0 max-w-full lg:h-10`}>
        {boutiques.map((b) => (
          <option key={b.id} value={b.id}>
            {b.nom}
          </option>
        ))}
      </select>
    </label>
  );
}

export function VignetteProduit({ url, taille = "h-12 w-12" }: { url: string | null | undefined; taille?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={url} alt="" className={`${taille} shrink-0 rounded-lg border border-bordure object-cover`} />;
  return (
    <span className={`${taille} flex shrink-0 items-center justify-center rounded-lg border border-dashed border-bordure-forte bg-brume text-gris`}>
      <Package className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}

export function PastilleStock({ etat, total }: { etat: EtatStock; total: number }) {
  if (etat === "non_suivi") return <Pastille>Stock non suivi</Pastille>;
  if (etat === "rupture") return <Pastille ton="erreur">Rupture</Pastille>;
  return <Pastille ton={etat === "bas" ? "attention" : "succes"}>{`${total.toLocaleString("fr-FR")} en stock${etat === "bas" ? " · bas" : ""}`}</Pastille>;
}

// Recherche et filtres : tout est dans l'adresse de la page (retour arrière et partage possibles).
export function FiltresProduits({ base, q, rayon, filtre, rayons }: { base: string; q: string; rayon: string; filtre: string; rayons: Rayon[] }) {
  const router = useRouter();
  const [texte, setTexte] = useState(q);
  const aller = (v: Partial<{ q: string; rayon: string; filtre: string }>) => {
    const x = { q: texte.trim(), rayon, filtre, ...v };
    const [chemin, avant] = base.split("?");
    const p = new URLSearchParams(avant);
    if (x.q) p.set("q", x.q);
    if (x.rayon) p.set("rayon", x.rayon);
    if (x.filtre && x.filtre !== "tous") p.set("filtre", x.filtre);
    router.push(`${chemin}?${p}`);
  };
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        aller({});
      }}
      className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
    >
      <span className="relative col-span-2 min-w-0 sm:flex-1 sm:basis-64">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gris" aria-hidden="true" />
        <input type="search" value={texte} onChange={(e) => setTexte(e.target.value)} placeholder="Nom, couleur, référence…" aria-label="Rechercher un produit" className={`${CHAMP} !pl-9`} />
      </span>
      <select value={rayon} onChange={(e) => aller({ rayon: e.target.value })} aria-label="Rayon" className={`${CHAMP} min-w-0 sm:w-auto`}>
        <option value="">Tous les rayons</option>
        {rayons.map((r) => (
          <option key={r.id} value={r.id}>
            {r.nom}
          </option>
        ))}
        <option value="aucun">Sans rayon</option>
      </select>
      <select value={filtre} onChange={(e) => aller({ filtre: e.target.value })} aria-label="État" className={`${CHAMP} min-w-0 sm:w-auto`}>
        {FILTRES_CATALOGUE.map((f) => (
          <option key={f.code} value={f.code}>
            {f.libelle}
          </option>
        ))}
      </select>
      <Bouton type="submit" variante="secondaire" className="col-span-2">
        Rechercher
      </Bouton>
    </form>
  );
}

export function telecharger(contenu: string, nom: string) {
  const url = URL.createObjectURL(new Blob([contenu], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
