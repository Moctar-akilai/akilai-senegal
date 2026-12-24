"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2, X } from "lucide-react";
import { afficherErreur, afficherMessage, Bouton, Carte, CLASSES_CHAMP, demasquerElement, EnTeteCarte, ListeDeroulante, masquerElement, notifier, Pastille, secoursDashboard, supprimerAvecAnnulation, useElementsMasques, useEtatAction, useModificationsNonEnregistrees } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  JOURS,
  MAX_MESSAGE,
  MAX_PLAGES_PAR_JOUR,
  MESSAGE_HORS_HORAIRES_DEFAUT,
  type Fermeture,
  type Horaires,
  type Plage,
} from "@/lib/horaires/horaires-commun";

const formatJour = (d: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

export function FormulaireHoraires({ initial, fermetures, fuseau }: { initial: Horaires; fermetures: Fermeture[]; fuseau: string }) {
  const router = useRouter();
  const [h, setH] = useState<Horaires>(initial);
  const [envoi, setEnvoi] = useState(false);
  const etatEnvoi = useEtatAction(envoi);
  const setMessage = afficherMessage;
  const { marquerEnregistre } = useModificationsNonEnregistrees(h);

  const setPlages = (jour: number, plages: Plage[]) => setH((x) => ({ ...x, plages: { ...x.plages, [String(jour)]: plages } }));

  async function enregistrer() {
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard("horaires.enregistrer", { ...h });
    setEnvoi(false);
    setMessage(r.ok ? { type: "succes", texte: "Horaires enregistrés." } : { type: "erreur", texte: r.error });
    if (r.ok) {
      marquerEnregistre();
      router.refresh();
    }
  }

  function copierLundi() {
    const lundi = h.plages["1"] ?? [];
    setH((x) => ({ ...x, plages: { ...x.plages, ...Object.fromEntries([2, 3, 4, 5].map((j) => [String(j), lundi.map((p) => ({ ...p }))])) } }));
  }

  return (
    <div className="space-y-5">
      <Carte>
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" checked={h.actif} onChange={(e) => setH({ ...h, actif: e.target.checked })} className="mt-1 h-4 w-4 accent-encre" />
          <span>
            <span className="block text-sm font-medium text-encre">Appliquer les horaires d&apos;ouverture</span>
            <span className="block text-xs text-texte-secondaire">
              Désactivé : l&apos;assistant répond à toute heure. Fuseau de l&apos;entreprise : {fuseau} (
              <Link href="/dashboard/parametres/compte" className="underline">
                modifier
              </Link>
              ).
            </span>
          </span>
        </label>
      </Carte>

      <Carte>
        <EnTeteCarte
          titre="Horaires par jour"
          action={
            <Bouton variante="discret" taille="petit" onClick={copierLundi}>
              Copier le lundi sur la semaine
            </Bouton>
          }
        />
        <ul className="divide-y divide-bordure">
          {JOURS.map((j) => {
            const plages = h.plages[String(j.valeur)] ?? [];
            return (
              <li key={j.valeur} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
                <div className="flex w-32 shrink-0 items-center justify-between gap-2 pt-2 sm:block">
                  <span className="text-sm font-medium text-encre">{j.label}</span>
                  {plages.length === 0 && <Pastille className="sm:mt-1">Fermé</Pastille>}
                </div>
                <div className="flex flex-1 flex-col gap-2">
                  {plages.map((p, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`debut-${j.valeur}-${i}`}>
                        Ouverture {j.label}
                      </label>
                      <input
                        id={`debut-${j.valeur}-${i}`}
                        type="time"
                        value={p.debut}
                        onChange={(e) => setPlages(j.valeur, plages.map((x, k) => (k === i ? { ...x, debut: e.target.value } : x)))}
                        className={`${CLASSES_CHAMP} h-11 w-32 lg:h-10`}
                      />
                      <span className="text-sm text-texte-secondaire">à</span>
                      <label className="sr-only" htmlFor={`fin-${j.valeur}-${i}`}>
                        Fermeture {j.label}
                      </label>
                      <input
                        id={`fin-${j.valeur}-${i}`}
                        type="time"
                        value={p.fin}
                        onChange={(e) => setPlages(j.valeur, plages.map((x, k) => (k === i ? { ...x, fin: e.target.value } : x)))}
                        className={`${CLASSES_CHAMP} h-11 w-32 lg:h-10`}
                      />
                      <Bouton variante="discret" taille="petit" aria-label="Retirer cette plage" onClick={() => setPlages(j.valeur, plages.filter((_, k) => k !== i))}>
                        <X className="h-4 w-4" />
                      </Bouton>
                    </div>
                  ))}
                  {plages.length < MAX_PLAGES_PAR_JOUR && (
                    <div>
                      <Bouton
                        variante="discret"
                        taille="petit"
                        icone={<Plus className="h-3.5 w-3.5" />}
                        onClick={() => setPlages(j.valeur, [...plages, plages.length ? { debut: "14:00", fin: "18:00" } : { debut: "08:00", fin: "18:00" }])}
                      >
                        {plages.length ? "Ajouter une plage" : "Ouvrir ce jour"}
                      </Bouton>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Carte>

      <Carte>
        <EnTeteCarte titre="En dehors des horaires" />
        <div className="space-y-4">
          <ListeDeroulante
            label="Comportement de l'assistant"
            value={h.mode_hors_horaires}
            onChange={(e) => setH({ ...h, mode_hors_horaires: e.target.value === "assistant" ? "assistant" : "message" })}
          >
            <option value="message">Envoyer seulement le message automatique</option>
            <option value="assistant">L&apos;assistant continue de répondre et indique que l&apos;équipe reviendra</option>
          </ListeDeroulante>
          <div>
            <label htmlFor="message-hors-horaires" className="mb-1.5 block text-sm font-medium text-encre">
              Message automatique
            </label>
            <textarea
              id="message-hors-horaires"
              rows={3}
              maxLength={MAX_MESSAGE}
              value={h.message_hors_horaires ?? ""}
              placeholder={MESSAGE_HORS_HORAIRES_DEFAUT}
              onChange={(e) => setH({ ...h, message_hors_horaires: e.target.value })}
              className={`${CLASSES_CHAMP} py-2`}
              disabled={h.mode_hors_horaires === "assistant"}
            />
            <p className="mt-1 text-xs text-texte-secondaire">
              Envoyé une fois toutes les 6 heures au plus par conversation. Écrivez {"{reouverture}"} pour insérer la prochaine ouverture (ex. « demain à 8 h »). Vide : message par défaut.
            </p>
          </div>
          <p className="text-xs text-texte-secondaire">Dans les deux cas, un transfert à votre équipe hors horaires indique au contact quand l&apos;équipe reprendra.</p>
        </div>
      </Carte>

      <div className="flex items-center gap-3">
        <Bouton onClick={enregistrer} etat={etatEnvoi}>
          Enregistrer les horaires
        </Bouton>
      </div>

      <Fermetures fermetures={fermetures} />
    </div>
  );
}

function Fermetures({ fermetures }: { fermetures: Fermeture[] }) {
  const router = useRouter();
  const [type, setType] = useState<"ferie" | "exceptionnelle">("ferie");
  const [debut, setDebut] = useState("");
  const [fin, setFin] = useState("");
  const [motif, setMotif] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const setErreur = afficherErreur;
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const masques = useElementsMasques();
  const aVenir = fermetures.filter((f) => f.date_fin >= aujourdhui && !(f.id && masques.has(f.id)));

  async function ajouter() {
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard("fermeture.ajouter", { type, date_debut: debut, date_fin: fin || debut, motif });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    notifier.succes(type === "ferie" ? "Jour férié ajouté" : "Fermeture ajoutée");
    setDebut("");
    setFin("");
    setMotif("");
    router.refresh();
  }
  // Fermeture retirée tout de suite, supprimée au bout de 6 s sauf « Annuler ».
  function supprimer(id: string) {
    supprimerAvecAnnulation({
      message: "Fermeture supprimée",
      masquer: () => masquerElement(id),
      restaurer: () => demasquerElement(id),
      executer: () => ecrireDashboard("fermeture.supprimer", { id }),
      envoiDeSecours: secoursDashboard("fermeture.supprimer", { id }),
      apres: () => {
        router.refresh();
        setTimeout(() => demasquerElement(id), 1500);
      },
    });
  }

  return (
    <Carte>
      <EnTeteCarte titre="Jours fériés et fermetures exceptionnelles" description="Ces jours-là, l'entreprise est considérée comme fermée toute la journée." />
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_1fr]">
        <ListeDeroulante label="Type" value={type} onChange={(e) => setType(e.target.value === "ferie" ? "ferie" : "exceptionnelle")}>
          <option value="ferie">Jour férié</option>
          <option value="exceptionnelle">Fermeture exceptionnelle</option>
        </ListeDeroulante>
        <div>
          <label htmlFor="fermeture-debut" className="mb-1.5 block text-sm font-medium text-encre">
            Du
          </label>
          <input id="fermeture-debut" type="date" value={debut} onChange={(e) => setDebut(e.target.value)} className={`${CLASSES_CHAMP} h-11 lg:h-10`} />
        </div>
        <div>
          <label htmlFor="fermeture-fin" className="mb-1.5 block text-sm font-medium text-encre">
            Au (facultatif)
          </label>
          <input id="fermeture-fin" type="date" value={fin} min={debut} onChange={(e) => setFin(e.target.value)} className={`${CLASSES_CHAMP} h-11 lg:h-10`} />
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="fermeture-motif" className="sr-only">
          Motif
        </label>
        <input id="fermeture-motif" value={motif} maxLength={120} onChange={(e) => setMotif(e.target.value)} placeholder="Motif (facultatif) : Tabaski, inventaire…" className={`${CLASSES_CHAMP} h-11 sm:flex-1 lg:h-10`} />
        <Bouton variante="secondaire" icone={<Plus className="h-4 w-4" />} onClick={ajouter} disabled={!debut} etat={envoi ? "encours" : "repos"} libelleEncours="Ajout…">
          Ajouter
        </Bouton>
      </div>
      {aVenir.length > 0 && (
        <ul className="mt-4 divide-y divide-bordure rounded-lg border border-bordure">
          {aVenir.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-encre">
                  {formatJour(f.date_debut)}
                  {f.date_fin !== f.date_debut ? ` → ${formatJour(f.date_fin)}` : ""}
                </p>
                <p className="text-xs text-texte-secondaire">
                  {f.type === "ferie" ? "Jour férié" : "Fermeture exceptionnelle"}
                  {f.motif ? ` · ${f.motif}` : ""}
                </p>
              </div>
              <Bouton variante="discret" taille="petit" aria-label="Supprimer cette fermeture" onClick={() => f.id && supprimer(f.id)}>
                <Trash2 className="h-4 w-4" />
              </Bouton>
            </li>
          ))}
        </ul>
      )}
    </Carte>
  );
}
