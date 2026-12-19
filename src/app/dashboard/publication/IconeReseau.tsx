import { Briefcase, Camera, Music2, Play, ThumbsUp } from "lucide-react";
import type { Reseau } from "@/lib/canaux/publication/types";
import { LIBELLE_RESEAU } from "@/lib/publication/regles";

// Icône d'un réseau de publication : pastille carrée à la couleur du réseau
// avec un pictogramme sobre (pas de logo de marque), comme les canaux de la
// boîte de réception.
const ICONES = { facebook: ThumbsUp, instagram: Camera, tiktok: Music2, linkedin: Briefcase, youtube: Play };
const FONDS: Record<Reseau, string> = {
  facebook: "bg-[#1877f2]",
  instagram: "bg-[#c13584]",
  tiktok: "bg-[#111111]",
  linkedin: "bg-[#0a66c2]",
  youtube: "bg-[#cc0000]",
};

export function IconeReseau({ reseau, taille = "normale", className = "" }: { reseau: Reseau; taille?: "mini" | "petite" | "normale"; className?: string }) {
  const Icone = ICONES[reseau];
  const dim = taille === "mini" ? "h-3.5 w-3.5 rounded-[3px]" : taille === "petite" ? "h-4 w-4 rounded" : "h-5 w-5 rounded-md";
  const icone = taille === "mini" ? "h-2 w-2" : taille === "petite" ? "h-2.5 w-2.5" : "h-3 w-3";
  return (
    <span className={`inline-flex shrink-0 items-center justify-center text-white ${dim} ${FONDS[reseau]} ${className}`} title={LIBELLE_RESEAU[reseau]}>
      <Icone className={icone} strokeWidth={2.4} aria-hidden="true" />
      <span className="sr-only">{LIBELLE_RESEAU[reseau]}</span>
    </span>
  );
}
