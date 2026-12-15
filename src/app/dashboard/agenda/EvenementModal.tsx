"use client";

import { useState } from "react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { FUSEAU_PAR_DEFAUT, utcVersLocal } from "@/lib/fuseau";
import type { EvenementAgenda } from "./CalendarGrid";

function formatDateHeure(iso: string, fuseau: string) {
  return new Date(iso).toLocaleString("fr-FR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: fuseau,
  });
}

// Détail d'un rendez-vous de l'agenda : l'entreprise peut le déplacer ou
// l'annuler. Google Agenda est mis à jour, ainsi que le rappel automatique
// (action agenda.deplacer / agenda.annuler).
export function EvenementModal({
  evenement,
  onFermer,
  onModifie,
  fuseau = FUSEAU_PAR_DEFAUT,
}: {
  evenement: EvenementAgenda | null;
  onFermer: () => void;
  onModifie?: () => void;
  fuseau?: string;
}) {
  if (!evenement) return null;
  // Clé : le formulaire repart à neuf pour chaque événement ouvert.
  return <DetailEvenement key={evenement.id} evenement={evenement} onFermer={onFermer} onModifie={onModifie} fuseau={fuseau} />;
}

function DetailEvenement({
  evenement,
  onFermer,
  onModifie,
  fuseau,
}: {
  evenement: EvenementAgenda;
  onFermer: () => void;
  onModifie?: () => void;
  fuseau: string;
}) {
  const journeeEntiere = !evenement.debut.includes("T");
  const debutLocal = journeeEntiere ? { date: evenement.debut.slice(0, 10), heure: "" } : utcVersLocal(evenement.debut, fuseau);
  const finLocal = journeeEntiere || !evenement.fin ? { date: "", heure: "" } : utcVersLocal(evenement.fin, fuseau);
  const [mode, setMode] = useState<"detail" | "deplacer" | "annuler">("detail");
  const [date, setDate] = useState(debutLocal.date);
  const [heureDebut, setHeureDebut] = useState(debutLocal.heure);
  const [heureFin, setHeureFin] = useState(finLocal.heure);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function deplacer(e: React.FormEvent) {
    e.preventDefault();
    setChargement(true);
    setErreur(null);
    const r = await ecrireDashboard("agenda.deplacer", { evenementId: evenement.id, date, heureDebut, heureFin });
    setChargement(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    onModifie?.();
    onFermer();
  }

  async function annuler() {
    setChargement(true);
    setErreur(null);
    const r = await ecrireDashboard("agenda.annuler", { evenementId: evenement.id });
    setChargement(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    onModifie?.();
    onFermer();
  }

  const champ = "w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" onClick={onFermer}>
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg border border-bordure bg-carte p-5 shadow-[var(--shadow-flottant)] sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-1 break-words text-base font-semibold text-encre">{evenement.titre}</h3>
        <p className="mb-4 text-sm text-texte-secondaire">
          {journeeEntiere
            ? "Toute la journée"
            : `${formatDateHeure(evenement.debut, fuseau)} → ${formatDateHeure(evenement.fin, fuseau)}`}
        </p>

        {evenement.lieu && (
          <p className="mb-2 text-sm text-encre">
            <span className="font-medium">Lieu : </span>
            {evenement.lieu}
          </p>
        )}
        {evenement.description && <p className="mb-4 whitespace-pre-line break-words text-sm text-encre">{evenement.description}</p>}

        {erreur && (
          <div className="mb-3 rounded-lg border border-erreur-pastel bg-erreur-pastel/40 px-3 py-2 text-sm text-erreur-pastel-texte">{erreur}</div>
        )}

        {mode === "detail" && (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={journeeEntiere}
              onClick={() => setMode("deplacer")}
              className="flex-1 rounded-lg border border-bordure py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50"
            >
              Déplacer
            </button>
            <button
              type="button"
              onClick={() => setMode("annuler")}
              className="flex-1 rounded-lg border border-erreur-pastel py-2 text-sm font-medium text-erreur-pastel-texte hover:bg-erreur-pastel/40"
            >
              Annuler le RDV
            </button>
          </div>
        )}

        {mode === "deplacer" && (
          <form onSubmit={deplacer} className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-1">
                <label className="mb-1 block text-sm font-medium text-encre">Date</label>
                <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={champ} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-encre">Début</label>
                <input type="time" required value={heureDebut} onChange={(e) => setHeureDebut(e.target.value)} className={champ} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-encre">Fin</label>
                <input type="time" required value={heureFin} onChange={(e) => setHeureFin(e.target.value)} className={champ} />
              </div>
            </div>
            <p className="text-xs text-texte-secondaire">Heure de votre entreprise ({fuseau}). Le rappel automatique suit le nouvel horaire.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode("detail")}
                className="flex-1 rounded-lg border border-bordure py-2 text-sm font-medium text-texte-secondaire hover:bg-bordure/60"
              >
                Retour
              </button>
              <button
                type="submit"
                disabled={chargement}
                className="flex-1 rounded-lg bg-argile-forte py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
              >
                {chargement ? "Enregistrement…" : "Enregistrer"}
              </button>
            </div>
          </form>
        )}

        {mode === "annuler" && (
          <div className="space-y-3">
            <p className="text-sm text-encre">
              Le rendez-vous sera supprimé de Google Agenda et son rappel automatique annulé. Pensez à prévenir votre client.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode("detail")}
                className="flex-1 rounded-lg border border-bordure py-2 text-sm font-medium text-texte-secondaire hover:bg-bordure/60"
              >
                Retour
              </button>
              <button
                type="button"
                disabled={chargement}
                onClick={annuler}
                className="flex-1 rounded-lg bg-erreur-pastel-texte py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {chargement ? "Annulation…" : "Confirmer l'annulation"}
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onFermer}
          className="mt-3 w-full rounded-lg border border-bordure py-2 text-sm font-medium text-encre hover:bg-bordure/60"
        >
          Fermer
        </button>
      </div>
    </div>
  );
}
