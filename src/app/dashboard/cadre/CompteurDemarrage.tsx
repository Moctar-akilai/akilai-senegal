import Link from "next/link";

// ============================================================================
// Compteur « Démarrage x/n » de la barre du haut (démarrage guidé, étape 2 de
// la refonte). Le total dépend des modules actifs du compte ; le compteur
// disparaît quand tout est fait, quand le client a masqué le démarrage, ou
// pour un compte d'examen (le layout ne passe alors aucune valeur).
// ============================================================================
export function CompteurDemarrage({ faites, total, href = "/dashboard#demarrage" }: { faites?: number; total?: number; href?: string }) {
  if (faites === undefined || !total || faites >= total) return null;
  const angle = Math.round((faites / total) * 360);
  return (
    <Link
      href={href}
      className="hidden h-9 items-center gap-2 rounded-full border border-bordure bg-carte pl-1.5 pr-3 text-sm font-medium text-encre transition-colors hover:bg-brume md:inline-flex"
      aria-label={`Démarrage : ${faites} étape${faites > 1 ? "s" : ""} sur ${total}`}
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
        {faites}/{total}
      </span>
    </Link>
  );
}
