"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Info, TriangleAlert, X } from "lucide-react";
import { useT } from "@/lib/i18n/contexte";
import {
  abonner,
  abonnerMasques,
  lireMasques,
  lireMasquesServeur,
  envoyerSuppressionsEnAttente,
  fermer,
  lireNotifications,
  lireNotificationsServeur,
  type Notification,
} from "@/lib/interface/notifications";

// ============================================================================
// Zone des notifications éphémères, montée une fois dans le cadre du dashboard
// et du backoffice. Fond Encre, pastille verte (succès), rouge (erreur) ou
// Bleu Akilai (information) ; en bas de l'écran, au-dessus de la barre de
// navigation sur téléphone, en bas à droite sur ordinateur. Deux régions
// aria-live toujours présentes : « polite » pour les succès et informations,
// « assertive » pour les erreurs.
// ============================================================================

const ICONES = {
  succes: { icone: Check, fond: "bg-succes" },
  erreur: { icone: TriangleAlert, fond: "bg-erreur" },
  info: { icone: Info, fond: "bg-bleu" },
} as const;

function Toast({ n }: { n: Notification }) {
  const t = useT();
  const [pause, setPause] = useState(false);
  const restant = useRef(n.duree);
  const debut = useRef(0);
  const { icone: Icone, fond } = ICONES[n.type];

  useEffect(() => {
    if (pause) return;
    debut.current = Date.now();
    const t = setTimeout(() => fermer(n.id), restant.current);
    return () => {
      clearTimeout(t);
      restant.current = Math.max(800, restant.current - (Date.now() - debut.current));
    };
  }, [pause, n.id]);

  // Une suppression annulable garde son délai réel (géré par le magasin) :
  // pas de pause au survol, la barre montre le temps qui reste.
  const pausable = !n.compteARebours;

  return (
    <div
      className="animate-apparition pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden rounded-xl bg-encre py-3 pl-3 pr-2 text-sm text-white shadow-flottant"
      onMouseEnter={() => pausable && setPause(true)}
      onMouseLeave={() => pausable && setPause(false)}
      onFocus={() => pausable && setPause(true)}
      onBlur={() => pausable && setPause(false)}
      data-notification={n.type}
    >
      <span className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${fond}`} aria-hidden>
        <Icone className="h-3 w-3 text-white" strokeWidth={3} />
      </span>
      <p className="min-w-0 flex-1 py-px leading-snug">
        <span className="sr-only">{n.type === "erreur" ? t("Erreur : ") : n.type === "succes" ? t("Succès : ") : ""}</span>
        {t(n.message)}
      </p>
      {n.action && (
        <button
          type="button"
          onClick={() => {
            n.action?.executer();
            fermer(n.id);
          }}
          className="-my-1 shrink-0 rounded-md px-2.5 py-1.5 text-sm font-semibold text-bleu-pale underline-offset-2 hover:bg-white/10 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-bleu"
        >
          {t(n.action.libelle)}
        </button>
      )}
      {(n.type === "erreur" || n.action) && (
        <button
          type="button"
          onClick={() => fermer(n.id)}
          aria-label={t("Fermer la notification")}
          className="-my-1 shrink-0 rounded-md p-1.5 text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-bleu"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
      {n.compteARebours && (
        <span
          aria-hidden
          className="animate-compte-a-rebours absolute bottom-0 left-0 h-0.5 w-full origin-left bg-bleu"
          style={{ animationDuration: `${n.duree}ms` }}
        />
      )}
    </div>
  );
}

export function ZoneNotifications() {
  const liste = useSyncExternalStore(abonner, lireNotifications, lireNotificationsServeur);

  // Page fermée ou rechargée : les suppressions en attente partent tout de suite.
  useEffect(() => {
    const surSortie = () => envoyerSuppressionsEnAttente();
    window.addEventListener("pagehide", surSortie);
    return () => window.removeEventListener("pagehide", surSortie);
  }, []);

  const polies = liste.filter((n) => n.type !== "erreur");
  const erreurs = liste.filter((n) => n.type === "erreur");

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-4 sm:px-6 lg:pl-20"
      style={{ bottom: "calc(var(--hauteur-barre-basse) + 1rem)" }}
    >
      <div role="status" aria-live="polite" aria-atomic="false" className="flex w-full max-w-sm flex-col gap-2">
        {polies.map((n) => (
          <Toast key={n.id} n={n} />
        ))}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="false" className="flex w-full max-w-sm flex-col gap-2">
        {erreurs.map((n) => (
          <Toast key={n.id} n={n} />
        ))}
      </div>
    </div>
  );
}

// Identifiants masqués par une suppression annulable en cours.
export function useElementsMasques(): ReadonlySet<string> {
  return useSyncExternalStore(abonnerMasques, lireMasques, lireMasquesServeur);
}
