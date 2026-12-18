"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleCheck, X } from "lucide-react";
import { Bouton, BoutonLien } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import type { EtapeDemarrage } from "@/lib/demarrage/demarrage-commun";

// ============================================================================
// Carte « Démarrage » de l'Accueil : étapes cochées automatiquement (calcul
// côté serveur), un bouton par étape vers le bon écran. « Masquer » cache la
// carte et le compteur ; une fois tout fait, message de félicitations puis
// la carte disparaît (« C'est noté »).
// ============================================================================

export function CarteDemarrage({ etapes, faites, total, termine }: { etapes: EtapeDemarrage[]; faites: number; total: number; termine: boolean }) {
  const router = useRouter();
  const [envoi, setEnvoi] = useState(false);
  const [cachee, setCachee] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function fermer(action: "demarrage.masquer" | "demarrage.terminerVu") {
    setEnvoi(true);
    setErreur(null);
    const res = await ecrireDashboard(action);
    setEnvoi(false);
    if (!res.ok) {
      setErreur(res.error);
      return;
    }
    setCachee(true);
    router.refresh();
  }

  if (cachee) return null;

  if (termine) {
    return (
      <section id="demarrage" aria-labelledby="titre-demarrage" className="rounded-lg border border-succes/25 bg-succes-pastel p-4 sm:p-6">
        <div className="flex items-start gap-3">
          <CircleCheck className="mt-0.5 h-6 w-6 shrink-0 text-succes" strokeWidth={1.75} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id="titre-demarrage" className="font-display text-lg font-semibold text-encre">
              Bravo, votre espace est prêt
            </h2>
            <p className="mt-1 text-sm text-succes-pastel-texte">
              Les {total} étapes du démarrage sont faites. Votre assistant répond à vos clients et vous suivez tout depuis l&apos;Accueil.
            </p>
            {erreur && <p role="alert" className="mt-2 text-sm text-erreur-pastel-texte">{erreur}</p>}
            <Bouton className="mt-4" taille="petit" variante="secondaire" onClick={() => void fermer("demarrage.terminerVu")} disabled={envoi}>
              C&apos;est noté
            </Bouton>
          </div>
        </div>
      </section>
    );
  }

  const prochaine = etapes.find((e) => !e.faite)?.id;
  const pourcentage = Math.round((faites / total) * 100);

  return (
    <section id="demarrage" aria-labelledby="titre-demarrage" className="scroll-mt-20 rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]">
      <div className="flex items-start gap-3 p-4 sm:px-6 sm:pt-5">
        <div className="min-w-0 flex-1">
          <h2 id="titre-demarrage" className="font-display text-lg font-semibold text-encre">
            Démarrage <span className="tabular-nums text-texte-secondaire">{faites}/{total}</span>
          </h2>
          <p className="mt-1 text-sm text-texte-secondaire">Les étapes se cochent toutes seules quand elles sont faites.</p>
        </div>
        <Bouton variante="discret" taille="petit" onClick={() => void fermer("demarrage.masquer")} disabled={envoi} icone={<X className="h-4 w-4" aria-hidden="true" />} aria-label="Masquer le démarrage">
          <span className="hidden sm:inline">Masquer</span>
        </Bouton>
      </div>
      <div className="px-4 sm:px-6">
        <div className="h-1.5 overflow-hidden rounded-full bg-brume" role="progressbar" aria-valuenow={faites} aria-valuemin={0} aria-valuemax={total} aria-label="Progression du démarrage">
          <div className="h-full rounded-full bg-bleu transition-[width]" style={{ width: `${pourcentage}%` }} />
        </div>
      </div>
      {erreur && <p role="alert" className="px-4 pt-3 text-sm text-erreur-pastel-texte sm:px-6">{erreur}</p>}
      <ol className="mt-3 divide-y divide-bordure border-t border-bordure">
        {etapes.map((e, i) => {
          const enCours = e.id === prochaine;
          return (
            <li key={e.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-6">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    e.faite ? "bg-succes text-white" : enCours ? "border-2 border-encre text-encre" : "border border-bordure-forte text-texte-secondaire"
                  }`}
                  aria-hidden="true"
                >
                  {e.faite ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : i + 1}
                </span>
                <div className="min-w-0">
                  <p className={`text-sm font-medium ${e.faite ? "text-texte-secondaire line-through decoration-bordure-forte" : "text-encre"}`}>
                    {e.titre}
                    <span className="sr-only">{e.faite ? " (fait)" : " (à faire)"}</span>
                  </p>
                  {!e.faite && <p className="mt-0.5 text-sm text-texte-secondaire">{e.aide}</p>}
                </div>
              </div>
              {!e.faite && (
                <BoutonLien href={e.href} variante={enCours ? "principal" : "secondaire"} taille="petit" className="ml-9 self-start sm:ml-0 sm:self-center">
                  {e.action}
                </BoutonLien>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
