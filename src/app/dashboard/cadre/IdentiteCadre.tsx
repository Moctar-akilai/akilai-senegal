import Link from "next/link";
import type { IdentiteEntreprise } from "@/lib/entreprise/identite-commun";
import { PastilleIdentite } from "./PastilleIdentite";

// Haut de la barre latérale et en-tête sur téléphone : logo (ou initiales) et
// nom de l'entreprise, lien vers l'accueil.
export function IdentiteCadre({ identite, deplie, mobile = false }: { identite: IdentiteEntreprise; deplie: boolean; mobile?: boolean }) {
  return (
    <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5 rounded-md" aria-label={`${identite.nom}, accueil`} title={identite.nom}>
      <PastilleIdentite nom={identite.nom} logoUrl={identite.logoUrl} taille={mobile ? 28 : 32} />
      {(deplie || mobile) && <span className={`truncate font-display font-semibold text-encre ${mobile ? "max-w-[9rem] text-sm sm:max-w-[14rem]" : "text-[15px]"}`}>{identite.nom}</span>}
    </Link>
  );
}
