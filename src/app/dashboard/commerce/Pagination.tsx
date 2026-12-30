import { BoutonLien } from "@/components/ui";

export function Pagination({ page, parPage, total, lien }: { page: number; parPage: number; total: number; lien: (page: number) => string }) {
  const pages = Math.ceil(total / parPage);
  if (pages < 2) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm text-texte-secondaire">
      {page > 1 ? (
        <BoutonLien href={lien(page - 1)} variante="secondaire">
          Précédent
        </BoutonLien>
      ) : (
        <span />
      )}
      <span>
        Page {page} sur {pages}
      </span>
      {page < pages ? (
        <BoutonLien href={lien(page + 1)} variante="secondaire">
          Suivant
        </BoutonLien>
      ) : (
        <span />
      )}
    </nav>
  );
}
