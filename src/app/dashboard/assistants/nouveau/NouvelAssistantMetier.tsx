"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { afficherErreur, Bouton, BoutonLien, Carte, Champ, CLASSES_CHAMP, EnTeteCarte, ListeDeroulante, useEtatAction } from "@/components/ui";
import { BoutonAjouterMetier } from "@/app/dashboard/parametres/entreprise/DemandeChangementSecteur";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  champsACompleter,
  configurationDepuisMetier,
  libelleMetier,
  modeleAvecModules,
  modeleMetier,
  TONS_METIER,
  type ConfigurationMetier,
  type QuestionFrequente,
  type TonMetier,
} from "@/lib/metiers/metiers";
import { AvertissementCrochets, ChoixOutils, CrochetsRestants, EditeurQuestions, EditeurSujets, type OutilsAssistant } from "../metier/composants";

type Props = {
  // Métiers activés sur le compte. Le métier choisi est ensuite verrouillé
  // pour cet assistant.
  ouverts: string[];
  // Métier du seul module actif ; null = l'entreprise doit choisir.
  parDefaut: string | null;
  langues: string[];
  agendaConnecte: boolean;
  modules: string[];
};

type Champs = {
  prompt: string;
  questions: QuestionFrequente[];
  sujets: string[];
  outils: OutilsAssistant;
};

function champsDepuis(config: ConfigurationMetier): Champs {
  return {
    prompt: config.prompt,
    questions: config.questions_frequentes,
    sujets: config.sujets_sensibles,
    outils: {
      outil_faq_actif: config.outil_faq_actif,
      outil_infos_pratiques_actif: config.outil_infos_pratiques_actif,
      outil_transfert_humain_actif: config.outil_transfert_humain_actif,
      outil_prise_rdv_actif: config.outil_prise_rdv_actif,
      outil_connaissances_actif: config.outil_connaissances_actif,
      outil_photos_actif: config.outil_photos_actif,
      outil_localisation_actif: config.outil_localisation_actif,
      outil_demandes_actif: config.outil_demandes_actif,
    },
  };
}

// Création d'un assistant : le métier est choisi d'abord, puis les champs
// apparaissent, champs pré-remplis à relire, crochets signalés sans blocage.
export function NouvelAssistantMetier({ ouverts, parDefaut, langues, agendaConnecte, modules }: Props) {
  const router = useRouter();
  const [nom, setNom] = useState("");
  const [metier, setMetier] = useState(parDefaut ?? "");
  const [ton, setTon] = useState<TonMetier>("chaleureux");
  const config = useMemo(() => configurationDepuisMetier(metier, { ton, langues, googleAgendaConnecte: agendaConnecte, modules }), [metier, ton, langues, agendaConnecte, modules]);
  const [champs, setChamps] = useState<Champs>(() => champsDepuis(config));
  const [modifie, setModifie] = useState(false);
  const [changementEnAttente, setChangementEnAttente] = useState<{ metier: string; ton: TonMetier } | null>(null);
  const [avertir, setAvertir] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const etatEnvoi = useEtatAction(envoi);
  const setErreur = afficherErreur;

  const modele = modeleAvecModules(modeleMetier(metier), modules);
  const restants = champsACompleter([champs.prompt, ...champs.questions.flatMap((q) => [q.question, q.reponse])]);

  function maj(partiel: Partial<Champs>) {
    setChamps((c) => ({ ...c, ...partiel }));
    setModifie(true);
    setAvertir(false);
  }

  // Changer de métier ou de ton régénère les champs ; si le client a déjà
  // modifié quelque chose, on lui demande d'abord.
  function demanderChangement(suivant: { metier: string; ton: TonMetier }) {
    if (modifie) {
      setChangementEnAttente(suivant);
      return;
    }
    appliquerChangement(suivant);
  }

  function appliquerChangement(suivant: { metier: string; ton: TonMetier }) {
    setMetier(suivant.metier);
    setTon(suivant.ton);
    setChamps(champsDepuis(configurationDepuisMetier(suivant.metier, { ton: suivant.ton, langues, googleAgendaConnecte: agendaConnecte, modules })));
    setModifie(false);
    setChangementEnAttente(null);
    setAvertir(false);
  }

  async function enregistrer(forcer: boolean) {
    setErreur(null);
    if (!nom.trim()) {
      setErreur("Donnez un nom à votre assistant.");
      return;
    }
    if (!metier) {
      setErreur("Choisissez le métier de l'assistant.");
      return;
    }
    if (!forcer && restants.length > 0) {
      setAvertir(true);
      return;
    }
    setEnvoi(true);
    const res = await ecrireDashboard<{ id: string }>("assistant.create", {
      nom: nom.trim(),
      configuration: {
        metier_code: config.metier_code,
        prompt: champs.prompt,
        ton: config.ton,
        langue: config.langue,
        questions_frequentes: champs.questions.filter((q) => q.question.trim() || q.reponse.trim()),
        sujets_sensibles: champs.sujets,
        ...champs.outils,
        outil_prise_rdv_actif: agendaConnecte && champs.outils.outil_prise_rdv_actif,
      },
    });
    setEnvoi(false);
    if (!res.ok) {
      setAvertir(false);
      setErreur(res.error);
      return;
    }
    router.push(`/dashboard/assistants/${res.data.id}`);
    router.refresh();
  }

  return (
    <div className="space-y-5 pb-8">
      <Carte>
        <EnTeteCarte titre="Votre assistant" />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Champ label="Nom de l'assistant" value={nom} maxLength={80} onChange={(e) => setNom(e.target.value)} placeholder="Ex. : Accueil clients" />
          <div>
            {ouverts.length > 1 || !metier ? (
              <ListeDeroulante label="Métier" required value={metier} onChange={(e) => demanderChangement({ metier: e.target.value, ton })}>
                <option value="" disabled>
                  Choisir un métier
                </option>
                {ouverts.map((m) => (
                  <option key={m} value={m}>
                    {libelleMetier(m)}
                  </option>
                ))}
              </ListeDeroulante>
            ) : (
              <>
                <p className="mb-1.5 block text-sm font-medium text-encre">Métier</p>
                <p className="flex min-h-11 items-center rounded-lg border border-bordure bg-brume px-3 text-sm text-encre">{libelleMetier(metier)}</p>
              </>
            )}
            <p className="mt-1 text-xs text-texte-secondaire">
              Fixé à la création de l&apos;assistant. Pour un autre métier, demandez-le à AkilAI.
            </p>
            <div className="mt-2">
              <BoutonAjouterMetier ouverts={ouverts} />
            </div>
          </div>
        </div>

        {metier && (
          <fieldset className="mt-4">
            <legend className="mb-1.5 text-sm font-medium text-encre">Ton</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {TONS_METIER.map((t) => (
                <label key={t.code} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${ton === t.code ? "border-encre bg-brume" : "border-bordure bg-carte hover:bg-brume/60"}`}>
                  <input type="radio" name="ton" value={t.code} checked={ton === t.code} onChange={() => demanderChangement({ metier, ton: t.code })} className="mt-0.5 h-4 w-4 accent-encre" />
                  <span>
                    <span className="block text-sm font-medium text-encre">{t.libelle}</span>
                    <span className="block text-xs text-texte-secondaire">{t.aide}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {changementEnAttente && (
          <div role="alert" className="mt-4 rounded-lg border border-bordure-forte bg-brume p-4">
            <p className="text-sm font-medium text-encre">Remplacer vos modifications ?</p>
            <p className="mt-1 text-sm text-texte-secondaire">
              Les consignes, questions et sujets seront préparés à nouveau pour « {libelleMetier(changementEnAttente.metier)} ». Ce que vous avez
              saisi sera perdu.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <Bouton taille="petit" onClick={() => appliquerChangement(changementEnAttente)}>
                Remplacer
              </Bouton>
              <Bouton taille="petit" variante="secondaire" onClick={() => setChangementEnAttente(null)}>
                Garder mes modifications
              </Bouton>
            </div>
          </div>
        )}

        {metier ? (
          <div className="mt-5 rounded-lg bg-brume p-4">
            <p className="text-sm text-encre">{modele.resume}</p>
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {modele.capacites.map((c) => (
                <li key={c} className="flex gap-2 text-sm text-texte-secondaire">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-succes" strokeWidth={2} aria-hidden="true" />
                  {c}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-5 rounded-lg bg-brume p-4 text-sm text-texte-secondaire">Choisissez un métier : les consignes, les questions fréquentes et les outils seront préparés pour lui.</p>
        )}
      </Carte>

      {metier && (
        <>
        <Carte>
          <EnTeteCarte
            titre="Consignes"
            description="Ce que l'assistant sait de votre entreprise et sa façon de répondre. Remplacez chaque passage entre crochets par vos informations."
          />
          <label htmlFor="consignes" className="sr-only">
            Consignes de l&apos;assistant
          </label>
          <textarea
            id="consignes"
            value={champs.prompt}
            onChange={(e) => maj({ prompt: e.target.value })}
            rows={16}
            maxLength={20000}
            className={`${CLASSES_CHAMP} mt-4 py-2 font-mono text-[13px] leading-relaxed sm:text-[13px]`}
          />
          <CrochetsRestants textes={[champs.prompt]} />
        </Carte>

        <Carte>
          <EnTeteCarte titre="Questions fréquentes" description="Les réponses validées que l'assistant reprend. Une question dont la réponse contient encore des crochets n'est pas utilisée." />
          <div className="mt-4">
            <EditeurQuestions questions={champs.questions} onChange={(questions) => maj({ questions })} />
          </div>
        </Carte>

        <Carte>
          <EnTeteCarte titre="Sujets à transférer" description="Sur ces sujets, l'assistant passe la main à votre équipe au lieu de répondre." />
          <div className="mt-4">
            <EditeurSujets sujets={champs.sujets} onChange={(sujets) => maj({ sujets })} />
          </div>
        </Carte>

        <Carte>
          <EnTeteCarte titre="Outils" description="Ce que l'assistant peut faire pendant la conversation." />
          <div className="mt-4">
            <ChoixOutils outils={champs.outils} onChange={(outils) => maj({ outils })} agendaConnecte={agendaConnecte} rendezVousConseille={modele.rendezVous} />
          </div>
        </Carte>

        </>
      )}

      {metier && avertir && restants.length > 0 && <AvertissementCrochets champs={restants} envoi={envoi} onEnregistrer={() => enregistrer(true)} onCompleter={() => setAvertir(false)} />}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <BoutonLien href="/dashboard/assistants" variante="discret">
          Annuler
        </BoutonLien>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {metier && restants.length > 0 && !avertir && (
            <span className="text-xs text-attention-pastel-texte">
              {restants.length} information{restants.length > 1 ? "s" : ""} à compléter
            </span>
          )}
          <Bouton onClick={() => enregistrer(false)} disabled={avertir || !metier} etat={etatEnvoi} libelleEncours="Création…" libelleSucces="Créé">
            Créer l&apos;assistant
          </Bouton>
        </div>
      </div>
      <p className="text-xs text-texte-secondaire">L&apos;assistant est créé inactif : vous l&apos;activerez une fois relu et relié à un numéro.</p>
    </div>
  );
}
