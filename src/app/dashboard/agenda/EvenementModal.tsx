"use client";

import { useState } from "react";
import Link from "next/link";
import { MessageSquare, User } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { FUSEAU_PAR_DEFAUT, utcVersLocal } from "@/lib/fuseau";
import { Bouton, CLASSES_CHAMP, Modale, Pastille } from "@/components/ui";
import {
  LIBELLE_ORIGINE,
  LIBELLE_STATUT_RAPPEL,
  LIBELLE_STATUT_RDV,
  TON_STATUT_RDV,
  dureeMinutes,
  estJourneeEntiere,
  libelleDuree,
  type EvenementAgenda,
} from "@/lib/agenda/agenda-commun";

function formatDateHeure(iso: string, fuseau: string) {
  return new Date(iso).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: fuseau });
}

function formatHeure(iso: string, fuseau: string) {
  return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: fuseau });
}

// Détail d'un rendez-vous de l'agenda : contact (fiche et conversation),
// date, durée, origine, statut et rappels. L'entreprise peut le déplacer ou
// l'annuler : Google Agenda est mis à jour, ainsi que le rappel automatique
// (actions agenda.deplacer / agenda.annuler, inchangées). Un rendez-vous
// déjà annulé n'est plus dans Google : il s'affiche en lecture seule.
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

function Ligne({ libelle, children }: { libelle: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-2 text-sm">
      <dt className="text-texte-secondaire">{libelle}</dt>
      <dd className="min-w-0 break-words text-encre">{children}</dd>
    </div>
  );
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
  const journeeEntiere = estJourneeEntiere(evenement);
  const annule = evenement.statut === "annule";
  const debutLocal = journeeEntiere ? { date: evenement.debut.slice(0, 10), heure: "" } : utcVersLocal(evenement.debut, fuseau);
  const finLocal = journeeEntiere || !evenement.fin ? { date: "", heure: "" } : utcVersLocal(evenement.fin, fuseau);
  const [mode, setMode] = useState<"detail" | "deplacer" | "annuler">("detail");
  const [date, setDate] = useState(debutLocal.date);
  const [heureDebut, setHeureDebut] = useState(debutLocal.heure);
  const [heureFin, setHeureFin] = useState(finLocal.heure);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function deplacer(e?: React.FormEvent) {
    e?.preventDefault();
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

  const duree = libelleDuree(dureeMinutes(evenement));
  const statut = evenement.statut ?? "confirme";
  const rappels = evenement.rappels ?? [];

  const actions =
    mode === "detail" ? (
      <>
        <Bouton variante="secondaire" onClick={onFermer}>
          Fermer
        </Bouton>
        {!annule && (
          <>
            <Bouton variante="danger" onClick={() => setMode("annuler")}>
              Annuler le RDV
            </Bouton>
            <span title={journeeEntiere ? "Un événement d'une journée entière se déplace dans Google Agenda." : undefined}>
              <Bouton disabled={journeeEntiere} onClick={() => setMode("deplacer")}>
                Déplacer
              </Bouton>
            </span>
          </>
        )}
      </>
    ) : mode === "deplacer" ? (
      <>
        <Bouton variante="secondaire" onClick={() => setMode("detail")}>
          Retour
        </Bouton>
        <Bouton type="submit" form="form-deplacer-rdv" disabled={chargement}>
          {chargement ? "Enregistrement…" : "Enregistrer"}
        </Bouton>
      </>
    ) : (
      <>
        <Bouton variante="secondaire" onClick={() => setMode("detail")}>
          Retour
        </Bouton>
        <Bouton variante="danger" disabled={chargement} onClick={annuler}>
          {chargement ? "Annulation…" : "Confirmer l'annulation"}
        </Bouton>
      </>
    );

  return (
    <Modale ouvert titre={evenement.titre} onFermer={onFermer} actions={actions}>
      <div className="mb-3 flex flex-wrap gap-2">
        <Pastille ton={TON_STATUT_RDV[statut]} point>
          {LIBELLE_STATUT_RDV[statut]}
          {statut === "deplace" && (evenement.nbDeplacements ?? 0) > 1 ? ` (${evenement.nbDeplacements} fois)` : ""}
        </Pastille>
        <Pastille ton="info">{LIBELLE_ORIGINE[evenement.origine ?? "google"]}</Pastille>
      </div>

      {erreur && <div className="mb-3 rounded-lg border border-erreur-pastel bg-erreur-pastel/40 px-3 py-2 text-sm text-erreur-pastel-texte">{erreur}</div>}

      {mode === "detail" && (
        <dl className="divide-y divide-bordure">
          <Ligne libelle="Date">
            <span className="first-letter:uppercase">
              {journeeEntiere ? "Toute la journée" : `${formatDateHeure(evenement.debut, fuseau)} → ${formatHeure(evenement.fin, fuseau)}`}
            </span>
          </Ligne>
          {duree && <Ligne libelle="Durée">{duree}</Ligne>}
          <Ligne libelle="Contact">
            {evenement.contact ? (
              <div className="flex flex-col gap-1">
                <span>{evenement.contact.nom || evenement.contact.telephone || "Contact"}</span>
                <span className="flex flex-wrap gap-x-4 gap-y-1">
                  <Link href={`/dashboard/crm/${evenement.contact.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
                    <User className="h-3.5 w-3.5" aria-hidden="true" /> Fiche du contact
                  </Link>
                  {evenement.conversationId && (
                    <Link href={`/dashboard/messages?c=${evenement.conversationId}`} className="inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> Conversation
                    </Link>
                  )}
                </span>
              </div>
            ) : (
              <span className="text-texte-secondaire">Aucun contact relié</span>
            )}
          </Ligne>
          {evenement.lieu && <Ligne libelle="Lieu">{evenement.lieu}</Ligne>}
          <Ligne libelle="Rappels">
            {rappels.length === 0 ? (
              <span className="text-texte-secondaire">Aucun rappel pour ce rendez-vous</span>
            ) : (
              <ul className="space-y-1">
                {rappels.map((r, i) => (
                  <li key={i}>
                    {LIBELLE_STATUT_RAPPEL[r.statut] ?? r.statut}
                    <span className="text-texte-secondaire">
                      {" "}
                      · {r.envoyeLe ? `le ${formatDateHeure(r.envoyeLe, fuseau)}` : `prévu le ${formatDateHeure(r.prevuLe, fuseau)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Ligne>
          {evenement.description && (
            <Ligne libelle="Note">
              <span className="whitespace-pre-line">{evenement.description}</span>
            </Ligne>
          )}
        </dl>
      )}

      {annule && mode === "detail" && <p className="mt-3 text-xs text-texte-secondaire">Ce rendez-vous a été annulé et retiré de Google Agenda.</p>}

      {mode === "deplacer" && (
        <form id="form-deplacer-rdv" onSubmit={deplacer} className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="col-span-2 block sm:col-span-1">
              <span className="mb-1 block text-sm font-medium text-encre">Date</span>
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={CLASSES_CHAMP} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-encre">Début</span>
              <input type="time" required value={heureDebut} onChange={(e) => setHeureDebut(e.target.value)} className={CLASSES_CHAMP} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-encre">Fin</span>
              <input type="time" required value={heureFin} onChange={(e) => setHeureFin(e.target.value)} className={CLASSES_CHAMP} />
            </label>
          </div>
          <p className="text-xs text-texte-secondaire">Heure de votre entreprise ({fuseau}). Le rappel automatique suit le nouvel horaire.</p>
        </form>
      )}

      {mode === "annuler" && (
        <p className="text-sm text-encre">Le rendez-vous sera supprimé de Google Agenda et son rappel automatique annulé. Pensez à prévenir votre client.</p>
      )}
    </Modale>
  );
}
