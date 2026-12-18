import Link from "next/link";

// ============================================================================
// Emplacement du compteur « Démarrage x/5 » de la barre du haut. La liste des
// étapes et leur calcul viendront à une étape suivante : tant que `faites`
// n'est pas fourni, rien n'est affiché (pas de chiffre inventé).
// ============================================================================
export const NB_ETAPES_DEMARRAGE = 5;

export function CompteurDemarrage({ faites, href = "/dashboard" }: { faites?: number; href?: string }) {
  if (faites === undefined || faites >= NB_ETAPES_DEMARRAGE) return null;
  const angle = Math.round((faites / NB_ETAPES_DEMARRAGE) * 360);
  return (
    <Link
      href={href}
      className="hidden h-9 items-center gap-2 rounded-full border border-bordure bg-carte pl-1.5 pr-3 text-sm font-medium text-encre transition-colors hover:bg-brume md:inline-flex"
    >
      <span
        className="relative h-6 w-6 rounded-full"
        style={{ background: `conic-gradient(var(--color-bleu) ${angle}deg, var(--color-bordure) 0deg)` }}
        aria-hidden="true"
      >
        <span className="absolute inset-[3px] rounded-full bg-carte" />
      </span>
      Démarrage{" "}
      <span className="font-display tabular-nums">
        {faites}/{NB_ETAPES_DEMARRAGE}
      </span>
    </Link>
  );
}
