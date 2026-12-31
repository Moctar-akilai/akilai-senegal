"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherErreur, Bouton, Modale, notifier, Pastille } from "@/components/ui";
import { FICHES_METIER } from "@/lib/commandes/fiche-metier";
import type { MetierCommande } from "@/lib/commandes/metiers-commun";
import { DUREES_PAUSE, PAUSE_MANUELLE_JOURS } from "@/lib/restaurant/commandes-commun";

type EtabPause = { fuseau?: string; id: string; nom: string; actives: boolean; pauseJusqua: string | null };

function libellePause(iso: string, fuseau: string, maintenant: number) {
  const fin = new Date(iso).getTime();
  if (fin - maintenant > (PAUSE_MANUELLE_JOURS - 1) * 86_400_000) return "jusqu'à la reprise";
  const heure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: fuseau }).format(new Date(iso));
  const memeJour = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone: fuseau }).format(new Date(iso)) === new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone: fuseau }).format(new Date(maintenant));
  return memeJour ? `jusqu'à ${heure}` : `jusqu'au ${new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: fuseau }).format(new Date(iso))} à ${heure}`;
}

// Bandeau commun des modules qui prennent des commandes : état de la prise de commande et bouton
// « Pause des commandes » (durée au choix) par établissement.
export function BarrePause({ metier = "restaurant", etablissements, fuseau }: { metier?: MetierCommande; etablissements: EtabPause[]; fuseau: string }) {
  const router = useRouter();
  const fiche = FICHES_METIER[metier];
  const [choix, setChoix] = useState<EtabPause | null>(null);
  const [occupe, setOccupe] = useState(false);
  const setErreur = afficherErreur;
  const [maintenant, setMaintenant] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setMaintenant(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const actifs = etablissements.filter((e) => e.actives);
  if (etablissements.length === 0) return null;

  async function pause(e: EtabPause, minutes: number | null | "reprendre") {
    setOccupe(true);
    setErreur(null);
    const r = await ecrireDashboard(`${metier}.pause`, { etablissement_id: e.id, minutes });
    setOccupe(false);
    if (!r.ok) return setErreur(r.error);
    notifier.succes(minutes === "reprendre" ? `Commandes reprises : ${e.nom}` : `Commandes en pause : ${e.nom}`);
    setChoix(null);
    router.refresh();
  }

  return (
    <div className="mb-4 flex flex-col gap-2" data-barre-pause>
      {actifs.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-bordure bg-carte px-4 py-2.5 text-sm">
          <span className="text-texte-secondaire">La prise de commande par l&apos;assistant est désactivée.</span>
          <Link href={`${fiche.chemin}/reglages?vue=commandes`} className="font-medium text-bleu-texte hover:underline">
            Activer la prise de commande
          </Link>
        </div>
      ) : (
        actifs.map((e) => {
          const enPause = !!e.pauseJusqua && new Date(e.pauseJusqua).getTime() > maintenant;
          return (
            <div
              key={e.id}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2 text-sm ${enPause ? "border-attention bg-attention-pastel" : "border-bordure bg-carte"}`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {actifs.length > 1 && <span className="font-medium text-encre">{e.nom}</span>}
                {enPause ? (
                  <Pastille ton="attention" point>
                    Commandes en pause {libellePause(e.pauseJusqua!, e.fuseau ?? fuseau, maintenant)}
                  </Pastille>
                ) : (
                  <Pastille ton="succes" point>
                    L&apos;assistant prend les commandes
                  </Pastille>
                )}
              </div>
              {enPause ? (
                <Bouton taille="petit" variante="secondaire" icone={<Play className="h-3.5 w-3.5" aria-hidden="true" />} disabled={occupe} onClick={() => pause(e, "reprendre")}>
                  Reprendre les commandes
                </Bouton>
              ) : (
                <Bouton taille="petit" variante="secondaire" icone={<Pause className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => setChoix(e)}>
                  Pause des commandes
                </Bouton>
              )}
            </div>
          );
        })
      )}
      <Modale
        ouvert={!!choix}
        titre="Mettre les commandes en pause"
        description={fiche.pause}
        onFermer={() => setChoix(null)}
        largeur="sm"
      >
        <div className="grid gap-2">
          {DUREES_PAUSE.map((d) => (
            <Bouton key={d.libelle} variante="secondaire" disabled={occupe} onClick={() => choix && pause(choix, d.minutes)} className="justify-start">
              {d.libelle}
            </Bouton>
          ))}
        </div>
      </Modale>
    </div>
  );
}
