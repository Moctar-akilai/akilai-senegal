import Link from "next/link";

// Onglets de navigation (liens) : l'onglet actif est souligné en Bleu Akilai,
// son texte reste en Encre (lisibilité). Défilement horizontal sur téléphone.
export function Onglets({ onglets, actif, label = "Sections" }: { onglets: { href: string; label: string; id: string }[]; actif: string; label?: string }) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
      <ul className="flex min-w-max gap-1 border-b border-bordure">
        {onglets.map((o) => {
          const estActif = o.id === actif;
          return (
            <li key={o.id}>
              <Link
                href={o.href}
                aria-current={estActif ? "page" : undefined}
                className={`-mb-px flex min-h-11 items-center border-b-2 px-3 text-sm font-medium transition-colors ${
                  estActif ? "border-bleu text-encre" : "border-transparent text-texte-secondaire hover:border-bordure-forte hover:text-encre"
                }`}
              >
                {o.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
