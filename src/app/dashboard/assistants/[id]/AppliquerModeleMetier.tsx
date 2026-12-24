"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LayoutTemplate } from "lucide-react";
import { Bouton, ListeDeroulante, Modale, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  changementsModele,
  configurationDepuisMetier,
  libelleMetier,
  TONS_METIER,
  TOUTES_LES_PARTIES,
  type EtatAssistant,
  type PartiesModele,
  type TonMetier,
} from "@/lib/metiers/metiers";

const LIBELLES_TON: Record<string, string> = { professionnel: "Formel", amical: "Chaleureux", decontracte: "Décontracté" };

type Props = {
  assistantId: string;
  etat: EtatAssistant;
  // Métier de l'assistant (fixé à sa création) : seul son modèle est proposé.
  metier: string;
  tonInitial: TonMetier;
  langues: string[];
  agendaConnecte: boolean;
  modules: string[];
};

// « Appliquer un modèle de métier » à un assistant existant : aperçu de chaque
// changement, choix des parties, puis confirmation. Rien n'est retiré :
// questions et sujets s'ajoutent, outils seulement activés ; consignes et ton
// sont remplacés seulement si le client garde la case cochée.
export function AppliquerModeleMetier({ assistantId, etat, metier, tonInitial, langues, agendaConnecte, modules }: Props) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [ton, setTon] = useState<TonMetier>(tonInitial);
  const [parties, setParties] = useState<PartiesModele>(TOUTES_LES_PARTIES);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const config = useMemo(() => configurationDepuisMetier(metier, { ton, langues, googleAgendaConnecte: agendaConnecte, modules }), [metier, ton, langues, agendaConnecte, modules]);
  const c = useMemo(() => changementsModele(etat, config), [etat, config]);

  const disponibles: Record<keyof PartiesModele, boolean> = {
    consignes: !!c.consignes,
    questions: c.questionsAjoutees.length > 0,
    sujets: c.sujetsAjoutes.length > 0,
    outils: c.outilsActives.length > 0,
    ton: !!c.ton,
  };
  const retenues = (Object.keys(parties) as (keyof PartiesModele)[]).filter((p) => parties[p] && disponibles[p]);

  function ouvrir() {
    setTon(tonInitial);
    setParties(TOUTES_LES_PARTIES);
    setErreur(null);
    setOuvert(true);
  }

  async function appliquer() {
    setEnvoi(true);
    setErreur(null);
    const choix = Object.fromEntries((Object.keys(parties) as (keyof PartiesModele)[]).map((p) => [p, parties[p] && disponibles[p]]));
    const res = await ecrireDashboard("assistant.appliquerMetier", { id: assistantId, metier, ton, parties: choix });
    setEnvoi(false);
    if (!res.ok) {
      setErreur(res.error);
      return;
    }
    setOuvert(false);
    router.refresh();
  }

  const coche = (p: keyof PartiesModele) => (v: boolean) => setParties((x) => ({ ...x, [p]: v }));

  return (
    <>
      <Bouton variante="secondaire" icone={<LayoutTemplate className="h-4 w-4" aria-hidden="true" />} onClick={ouvrir}>
        Appliquer un modèle de métier
      </Bouton>
      <Modale
        ouvert={ouvert}
        onFermer={() => !envoi && setOuvert(false)}
        titre="Appliquer un modèle de métier"
        description="Choisissez ce que vous voulez reprendre du modèle. Rien n'est modifié avant votre confirmation, et rien n'est retiré : les questions et sujets s'ajoutent aux vôtres."
        largeur="lg"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setOuvert(false)} disabled={envoi}>
              Annuler
            </Bouton>
            <Bouton onClick={appliquer} disabled={envoi || retenues.length === 0}>
              {envoi ? "Application…" : retenues.length === 0 ? "Rien à appliquer" : `Appliquer (${retenues.length})`}
            </Bouton>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 block text-sm font-medium text-encre">Métier</p>
              <p className="flex min-h-11 items-center rounded-lg border border-bordure bg-brume px-3 text-sm text-encre">{libelleMetier(metier)}</p>
              <p className="mt-1 text-xs text-texte-secondaire">Celui de cet assistant.</p>
            </div>
            <ListeDeroulante label="Ton" value={ton} onChange={(e) => setTon(e.target.value as TonMetier)}>
              {TONS_METIER.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.libelle}
                </option>
              ))}
            </ListeDeroulante>
          </div>
          <p className="text-xs text-texte-secondaire">Comparaison avec la configuration enregistrée. Enregistrez d&apos;abord vos modifications en cours.</p>

          <Partie titre="Consignes" etiquette="Remplacées" disponible={disponibles.consignes} coche={parties.consignes} onChange={coche("consignes")} vide="Identiques au modèle.">
            {c.consignes && (
              <div className="grid gap-2 sm:grid-cols-2">
                <Extrait titre="Actuelles" texte={c.consignes.avant || "(vides)"} />
                <Extrait titre="Après application" texte={c.consignes.apres} />
              </div>
            )}
          </Partie>

          <Partie
            titre="Questions fréquentes"
            etiquette={`${c.questionsAjoutees.length} ajoutée${c.questionsAjoutees.length > 1 ? "s" : ""}`}
            disponible={disponibles.questions}
            coche={parties.questions}
            onChange={coche("questions")}
            vide="Toutes les questions du modèle sont déjà présentes."
          >
            <ul className="space-y-1">
              {c.questionsAjoutees.map((q) => (
                <li key={q.question} className="text-sm text-encre">
                  + {q.question}
                </li>
              ))}
            </ul>
          </Partie>

          <Partie
            titre="Sujets à transférer"
            etiquette={`${c.sujetsAjoutes.length} ajouté${c.sujetsAjoutes.length > 1 ? "s" : ""}`}
            disponible={disponibles.sujets}
            coche={parties.sujets}
            onChange={coche("sujets")}
            vide="Tous les sujets du modèle sont déjà présents."
          >
            <div className="flex flex-wrap gap-1.5">
              {c.sujetsAjoutes.map((s) => (
                <Pastille key={s} ton="neutre">
                  + {s}
                </Pastille>
              ))}
            </div>
          </Partie>

          <Partie titre="Outils" etiquette="Activés" disponible={disponibles.outils} coche={parties.outils} onChange={coche("outils")} vide="Rien à activer.">
            <p className="text-sm text-encre">{c.outilsActives.join(", ")}</p>
          </Partie>
          {!agendaConnecte && config.metier_code && (
            <p className="-mt-2 text-xs text-texte-secondaire">Les outils de rendez-vous ne s&apos;activent qu&apos;une fois Google Agenda connecté (Intégrations).</p>
          )}

          <Partie titre="Ton" etiquette="Remplacé" disponible={disponibles.ton} coche={parties.ton} onChange={coche("ton")} vide="Identique.">
            {c.ton && (
              <p className="text-sm text-encre">
                {LIBELLES_TON[c.ton.avant] ?? c.ton.avant} → {LIBELLES_TON[c.ton.apres] ?? c.ton.apres}
              </p>
            )}
          </Partie>

          {erreur && (
            <p role="alert" className="text-sm font-medium text-erreur">
              {erreur}
            </p>
          )}
        </div>
      </Modale>
    </>
  );
}

function Partie({
  titre,
  etiquette,
  disponible,
  coche,
  onChange,
  vide,
  children,
}: {
  titre: string;
  etiquette: string;
  disponible: boolean;
  coche: boolean;
  onChange: (v: boolean) => void;
  vide: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`rounded-lg border p-3 ${disponible && coche ? "border-bordure-forte bg-carte" : "border-bordure bg-brume"}`}>
      <label className={`flex items-center gap-3 ${disponible ? "cursor-pointer" : ""}`}>
        <input type="checkbox" checked={disponible && coche} disabled={!disponible} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 shrink-0 accent-encre" />
        <span className={`text-sm font-medium ${disponible ? "text-encre" : "text-texte-secondaire"}`}>{titre}</span>
        {disponible && <Pastille ton={etiquette.startsWith("Rempla") ? "attention" : "info"}>{etiquette}</Pastille>}
      </label>
      <div className="mt-2 pl-7">{disponible ? children : <p className="text-xs text-texte-secondaire">{vide}</p>}</div>
    </section>
  );
}

function Extrait({ titre, texte }: { titre: string; texte: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-xs font-medium text-texte-secondaire">{titre}</p>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-bordure bg-brume p-2 font-mono text-xs leading-relaxed text-encre">{texte}</pre>
    </div>
  );
}
