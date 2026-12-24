"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Bot, CalendarDays, ChevronLeft, ChevronRight, Plus, Repeat } from "lucide-react";
import { Bouton, Pastille } from "@/components/ui";
import {
  LIBELLE_ORIGINE_COURT,
  LIBELLE_STATUT_RDV,
  LIBELLE_VUE_AGENDA,
  TON_STATUT_RDV,
  VUES_AGENDA,
  deplacerReference,
  estJourneeEntiere,
  heureLocale,
  joursDeLaVue,
  libelleJour,
  parJour,
  plageDeLaVue,
  titreVue,
  type EvenementAgenda,
  type VueAgenda,
} from "@/lib/agenda/agenda-commun";
import { CalendarGrid } from "./CalendarGrid";
import { EvenementModal } from "./EvenementModal";
import { NouveauRdvModal, type ContactAgenda, type EtablissementAgenda } from "./NouveauRdvModal";

// Sur téléphone (moins de 640 px), la vue Liste est la vue par défaut.
function abonnerTaille(rappel: () => void) {
  const m = window.matchMedia("(max-width: 639px)");
  m.addEventListener("change", rappel);
  return () => m.removeEventListener("change", rappel);
}
const estPetitEcran = () => window.matchMedia("(max-width: 639px)").matches;

export function AgendaView({
  contacts = [],
  etablissements = [],
  fuseau,
  aujourdhui,
}: {
  contacts?: ContactAgenda[];
  etablissements?: EtablissementAgenda[];
  fuseau: string;
  aujourdhui: string;
}) {
  const petitEcran = useSyncExternalStore(abonnerTaille, estPetitEcran, () => false);
  const [vueChoisie, setVueChoisie] = useState<VueAgenda | null>(null);
  const vue: VueAgenda = vueChoisie ?? (petitEcran ? "liste" : "semaine");
  const [reference, setReference] = useState(aujourdhui);
  const [evenements, setEvenements] = useState<EvenementAgenda[]>([]);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [selection, setSelection] = useState<EvenementAgenda | null>(null);
  const [nouveauOuvert, setNouveauOuvert] = useState(false);

  // Aucun setState synchrone avant le premier await (react-hooks/set-state-in-effect).
  async function charger(v: VueAgenda, ref: string) {
    const { debut, fin } = plageDeLaVue(v, ref, fuseau);
    setChargement(true);
    setErreur(null);
    try {
      const reponse = await fetch(`/api/integrations/google-calendar/evenements?debut=${debut.toISOString()}&fin=${fin.toISOString()}`);
      const corps = await reponse.json().catch(() => null);
      if (!reponse.ok || !corps?.ok) {
        setErreur(corps?.error ?? "Impossible de charger les rendez-vous.");
        setEvenements([]);
      } else {
        setEvenements(corps.data);
      }
    } catch {
      setErreur("Impossible de contacter le serveur.");
      setEvenements([]);
    } finally {
      setChargement(false);
    }
  }

  useEffect(() => {
    // Chargement des rendez-vous chez Google à chaque changement de vue ou de période.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void charger(vue, reference);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vue, reference]);

  const recharger = () => void charger(vue, reference);

  return (
    <div className="space-y-4">
      {erreur && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-erreur-pastel bg-erreur-pastel/40 px-4 py-3 text-sm text-erreur-pastel-texte">
          <span>Google Agenda n&apos;a pas pu être lu : {erreur}</span>
          <a href="/api/integrations/google-calendar/autoriser" className="font-medium underline">
            Reconnecter
          </a>
        </div>
      )}

      <div className="rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bordure p-3 sm:p-4">
          <div className="flex min-w-0 items-center gap-1.5">
            <Bouton variante="secondaire" taille="petit" aria-label="Période précédente" onClick={() => setReference((r) => deplacerReference(vue, r, -1))}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Bouton>
            <Bouton variante="secondaire" taille="petit" onClick={() => setReference(aujourdhui)}>
              Aujourd&apos;hui
            </Bouton>
            <Bouton variante="secondaire" taille="petit" aria-label="Période suivante" onClick={() => setReference((r) => deplacerReference(vue, r, 1))}>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Bouton>
            <h2 className="ml-1 truncate text-sm font-medium text-encre first-letter:uppercase" aria-live="polite">
              {titreVue(vue, reference)}
            </h2>
            {chargement && <span className="text-xs text-texte-secondaire">Chargement…</span>}
          </div>
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
            <div role="tablist" aria-label="Vue de l'agenda" className="flex rounded-lg border border-bordure p-0.5 text-sm">
              {VUES_AGENDA.map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={vue === v}
                  onClick={() => setVueChoisie(v)}
                  className={`min-h-8 rounded-md px-2 sm:px-3 ${vue === v ? "bg-encre text-white" : "text-texte-secondaire hover:bg-brume hover:text-encre"}`}
                >
                  {LIBELLE_VUE_AGENDA[v]}
                </button>
              ))}
            </div>
            <Bouton taille="petit" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => setNouveauOuvert(true)}>
              <span className="hidden sm:inline">Nouveau rendez-vous</span>
              <span className="sm:hidden">Nouveau</span>
            </Bouton>
          </div>
        </div>

        <Legende />

        {vue === "liste" ? (
          <Liste evenements={evenements} jours={joursDeLaVue("liste", reference)} aujourdhui={aujourdhui} fuseau={fuseau} onSelect={setSelection} chargement={chargement} />
        ) : (
          <CalendarGrid vue={vue} reference={reference} aujourdhui={aujourdhui} evenements={evenements} fuseau={fuseau} onSelectEvent={setSelection} />
        )}
      </div>

      <EvenementModal evenement={selection} fuseau={fuseau} onFermer={() => setSelection(null)} onModifie={recharger} />
      <NouveauRdvModal ouvert={nouveauOuvert} onFermer={() => setNouveauOuvert(false)} onCree={recharger} contacts={contacts} etablissements={etablissements} />
    </div>
  );
}

function Legende() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 border-b border-bordure px-3 py-2 text-xs text-texte-secondaire sm:px-4" aria-label="Légende">
      <li className="flex items-center gap-1.5">
        <span className="flex h-4 w-4 items-center justify-center rounded border-l-[3px] border-bleu bg-bleu-pale text-encre">
          <Bot className="h-3 w-3" aria-hidden="true" />
        </span>
        Pris par l&apos;assistant
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded bg-encre" aria-hidden="true" />
        Créé dans AkilAI
      </li>
      <li className="flex items-center gap-1.5">
        <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
        Google Agenda
      </li>
      <li className="flex items-center gap-1.5">
        <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
        Déplacé
      </li>
      <li className="flex items-center gap-1.5">
        <span className="line-through">Annulé</span>
      </li>
    </ul>
  );
}

function Liste({
  evenements,
  jours,
  aujourdhui,
  fuseau,
  onSelect,
  chargement,
}: {
  evenements: EvenementAgenda[];
  jours: string[];
  aujourdhui: string;
  fuseau: string;
  onSelect: (e: EvenementAgenda) => void;
  chargement: boolean;
}) {
  const groupes = parJour(evenements, fuseau);
  const joursAvec = jours.filter((j) => groupes.has(j));
  if (joursAvec.length === 0) {
    return <p className="px-4 py-12 text-center text-sm text-texte-secondaire">{chargement ? "Chargement…" : "Aucun rendez-vous sur les 30 prochains jours de cette période."}</p>;
  }
  return (
    <div className="divide-y divide-bordure">
      {joursAvec.map((jour) => (
        <section key={jour} className="px-3 py-3 sm:px-4">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-texte-secondaire">
            {jour === aujourdhui ? "Aujourd'hui · " : ""}
            {libelleJour(jour)}
          </h3>
          <ul className="space-y-1.5">
            {(groupes.get(jour) ?? []).map((e) => {
              const statut = e.statut ?? "confirme";
              const origine = e.origine ?? "google";
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(e)}
                    className="flex w-full items-start gap-3 rounded-lg border border-bordure px-3 py-2.5 text-left hover:bg-brume"
                  >
                    <span className={`w-12 shrink-0 pt-0.5 text-sm tabular-nums ${statut === "annule" ? "text-texte-secondaire line-through" : "text-encre"}`}>
                      {estJourneeEntiere(e) ? "Jour" : heureLocale(e.debut, fuseau)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-sm font-medium ${statut === "annule" ? "text-texte-secondaire line-through" : "text-encre"}`}>{e.titre}</span>
                      {e.contact && <span className="block truncate text-xs text-texte-secondaire">{e.contact.nom || e.contact.telephone}</span>}
                      <span className="mt-1 flex flex-wrap gap-1.5">
                        <Pastille ton={origine === "assistant" ? "info" : "neutre"}>
                          {origine === "assistant" && <Bot className="h-3 w-3" aria-hidden="true" />}
                          {origine === "google" && <CalendarDays className="h-3 w-3" aria-hidden="true" />}
                          {LIBELLE_ORIGINE_COURT[origine]}
                        </Pastille>
                        {statut !== "confirme" && (
                          <Pastille ton={TON_STATUT_RDV[statut]} point>
                            {LIBELLE_STATUT_RDV[statut]}
                          </Pastille>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
