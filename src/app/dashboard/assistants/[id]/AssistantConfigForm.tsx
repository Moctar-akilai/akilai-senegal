"use client";

import Link from "next/link";
import { useState } from "react";
import { afficherMessage, allerAuPremierChampEnErreur, Bouton, Carte, Champ, CLASSES_CHAMP, EnTeteCarte, ListeDeroulante, useEtatAction, useModificationsNonEnregistrees } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { champsACompleter, type QuestionFrequente } from "@/lib/metiers/metiers";
import { AvertissementCrochets, ChoixOutils, CrochetsRestants, EditeurQuestions, EditeurSujets } from "../metier/composants";

type ParametresAssistant = {
  nom: string;
  langue: string;
  prompt: string;
  ton: "professionnel" | "amical" | "decontracte";
  numeroWhatsapp: string | null;
  outil_faq_actif: boolean;
  outil_prise_rdv_actif: boolean;
  outil_transfert_humain_actif: boolean;
  outil_infos_pratiques_actif: boolean;
  outil_connaissances_actif: boolean;
  outil_photos_actif: boolean;
  outil_localisation_actif: boolean;
  outil_demandes_actif: boolean;
  sujets_sensibles: string[];
  questions_frequentes: QuestionFrequente[];
  delai_reprise_ia_minutes: number;
};

const DELAI_MAX_HEURES = 168;

// Phrase qui explique le passage de main à l'équipe, selon ses réglages.
function explicationPassageDeMain(delaiMinutes: number) {
  const reprise =
    delaiMinutes === 0
      ? "Il ne reprend pas seul : rouvrez-la ou cliquez sur « Reprendre » dans la boîte de réception."
      : `Il reprend seul ${formatDelai(delaiMinutes)} après le dernier message de votre équipe, ou dès que vous marquez la conversation comme résolue.`;
  return `Quand vous répondez à un client (depuis l'app WhatsApp Business ou la boîte de réception), ou quand l'assistant transfère la conversation à votre équipe, l'assistant se met en pause sur cette conversation. ${reprise}`;
}

function formatDelai(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function AssistantConfigForm({
  assistantId,
  googleCalendarConnecte,
  rendezVousConseille = false,
  parametresInitiaux,
}: {
  assistantId: string;
  googleCalendarConnecte: boolean;
  rendezVousConseille?: boolean;
  parametresInitiaux: ParametresAssistant;
}) {
  const [parametres, setParametres] = useState(parametresInitiaux);
  const setMessage = afficherMessage;
  const [chargement, setChargement] = useState(false);
  const etatChargement = useEtatAction(chargement);
  const [avertir, setAvertir] = useState(false);
  const [delaiHeures, setDelaiHeures] = useState(String(parametresInitiaux.delai_reprise_ia_minutes / 60));
  const [erreurs, setErreurs] = useState<{ nom?: string; delai?: string }>({});
  const { marquerEnregistre } = useModificationsNonEnregistrees({ parametres, delaiHeures });

  const restants = champsACompleter([parametres.prompt, ...parametres.questions_frequentes.flatMap((q) => [q.question, q.reponse])]);

  function changerDelai(valeur: string) {
    setDelaiHeures(valeur);
    const heures = Number(valeur.replace(",", "."));
    if (valeur.trim() !== "" && Number.isFinite(heures) && heures >= 0 && heures <= DELAI_MAX_HEURES) {
      set("delai_reprise_ia_minutes", Math.round(heures * 60));
    }
  }

  function set<K extends keyof ParametresAssistant>(cle: K, valeur: ParametresAssistant[K]) {
    setParametres((p) => ({ ...p, [cle]: valeur }));
    setAvertir(false);
  }

  async function enregistrer(forcer: boolean) {
    const heures = Number(delaiHeures.replace(",", "."));
    const fautes: typeof erreurs = {};
    if (!parametres.nom.trim()) fautes.nom = "Donnez un nom à votre assistant.";
    if (delaiHeures.trim() === "" || !Number.isFinite(heures) || heures < 0 || heures > DELAI_MAX_HEURES) fautes.delai = `Entre 0 et ${DELAI_MAX_HEURES} heures (0 = jamais).`;
    setErreurs(fautes);
    if (Object.keys(fautes).length) {
      setMessage({ type: "erreur", texte: "La configuration n'est pas enregistrée : corrigez les champs en rouge." });
      allerAuPremierChampEnErreur();
      return;
    }
    // Crochets non remplis : avertissement, sans blocage.
    if (!forcer && restants.length > 0) {
      setAvertir(true);
      setMessage(null);
      return;
    }
    setChargement(true);
    setMessage(null);

    // Écriture via /api/dashboard/write (service_role côté serveur) : le
    // gestionnaire cible vient de getGestionnaireActuel(), jamais du navigateur.
    const resultat = await ecrireDashboard("assistant.updateConfig", {
      id: assistantId,
      ...parametres,
      questions_frequentes: parametres.questions_frequentes.filter((q) => q.question.trim() || q.reponse.trim()),
    });

    setAvertir(false);
    setMessage(!resultat.ok ? { type: "erreur", texte: resultat.error } : { type: "succes", texte: "Configuration de l'assistant enregistrée" });
    if (resultat.ok) marquerEnregistre();
    setChargement(false);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        enregistrer(false);
      }}
      className="space-y-5"
    >
      <Carte>
        <EnTeteCarte titre="Général" />
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Champ label="Nom de l'assistant" required value={parametres.nom} maxLength={80} erreur={erreurs.nom} onChange={(e) => set("nom", e.target.value)} />
          <ListeDeroulante label="Langue principale" value={parametres.langue} onChange={(e) => set("langue", e.target.value)}>
            <option value="Français">Français</option>
            <option value="Anglais">Anglais</option>
            <option value="Wolof">Wolof</option>
          </ListeDeroulante>
          <ListeDeroulante label="Ton" value={parametres.ton} onChange={(e) => set("ton", e.target.value as ParametresAssistant["ton"])}>
            <option value="professionnel">Formel</option>
            <option value="amical">Chaleureux</option>
            <option value="decontracte">Décontracté</option>
          </ListeDeroulante>
        </div>
        <div className="mt-4">
          <p className="text-sm font-medium text-encre">Numéro WhatsApp</p>
          <p className="mt-0.5 text-sm text-encre">{parametres.numeroWhatsapp ? parametres.numeroWhatsapp.replace(/^whatsapp:/, "") : "Aucun numéro relié"}</p>
          <p className="mt-1 text-xs text-texte-secondaire">
            Le numéro se connecte et se relie à un assistant dans{" "}
            <Link href="/dashboard/parametres#whatsapp" className="underline">
              Paramètres → WhatsApp
            </Link>
            .
          </p>
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Consignes" description="Ce que l'assistant sait de votre entreprise et sa façon de répondre. Il ne cite jamais un passage resté entre crochets." />
        <label htmlFor="consignes" className="sr-only">
          Consignes de l&apos;assistant
        </label>
        <textarea
          id="consignes"
          value={parametres.prompt}
          onChange={(e) => set("prompt", e.target.value)}
          rows={12}
          maxLength={20000}
          placeholder="Décrivez votre activité, ce que l'assistant doit savoir répondre, vos horaires, vos produits ou services…"
          className={`${CLASSES_CHAMP} mt-4 py-2 font-mono text-[13px] leading-relaxed sm:text-[13px]`}
        />
        <CrochetsRestants textes={[parametres.prompt]} />
      </Carte>

      <Carte>
        <EnTeteCarte titre="Questions fréquentes" description="Les réponses validées que l'assistant reprend. Une question dont la réponse contient encore des crochets n'est pas utilisée." />
        <div className="mt-4">
          <EditeurQuestions questions={parametres.questions_frequentes} onChange={(q) => set("questions_frequentes", q)} />
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Outils" description="Ce que l'assistant peut faire pendant la conversation." />
        <div className="mt-4">
          <ChoixOutils
            outils={parametres}
            onChange={(o) => setParametres((p) => ({ ...p, ...o, outil_prise_rdv_actif: googleCalendarConnecte ? o.outil_prise_rdv_actif : p.outil_prise_rdv_actif }))}
            agendaConnecte={googleCalendarConnecte}
            rendezVousConseille={rendezVousConseille || parametres.outil_prise_rdv_actif}
          />
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Passage à votre équipe" description={explicationPassageDeMain(parametres.delai_reprise_ia_minutes)} />
        <div className="mt-4 space-y-5">
          <div>
            <p className="text-sm font-medium text-encre">Sujets à transférer</p>
            <p className="mb-2 mt-0.5 text-xs text-texte-secondaire">
              Sur ces sujets, l&apos;assistant ne répond pas lui-même : il transfère la conversation à votre équipe. 20 sujets au plus.
            </p>
            {!parametres.outil_transfert_humain_actif && (
              <p className="mb-2 rounded-lg bg-attention-pastel px-3 py-2 text-xs text-attention-pastel-texte">
                Activez l&apos;outil « Transfert à votre équipe » ci-dessus pour que ces sujets soient transférés.
              </p>
            )}
            <EditeurSujets sujets={parametres.sujets_sensibles} onChange={(s) => set("sujets_sensibles", s)} />
          </div>

          <div>
            <label htmlFor="delai-reprise" className="mb-1.5 block text-sm font-medium text-encre">
              Reprise automatique de l&apos;assistant
            </label>
            <div className="flex items-center gap-2">
              <input
                id="delai-reprise"
                type="number"
                inputMode="decimal"
                min={0}
                max={DELAI_MAX_HEURES}
                step={0.5}
                value={delaiHeures}
                onChange={(e) => changerDelai(e.target.value)}
                aria-invalid={erreurs.delai ? true : undefined}
                className={`${CLASSES_CHAMP} h-10 w-24`}
              />
              <span className="text-sm text-encre">heures</span>
            </div>
            {erreurs.delai ? <p className="mt-1.5 text-xs font-medium text-erreur">{erreurs.delai}</p> : <p className="mt-1.5 text-xs text-texte-secondaire">0 = l&apos;assistant ne reprend jamais seul. 2 heures par défaut.</p>}
          </div>
        </div>
      </Carte>

      {avertir && restants.length > 0 && <AvertissementCrochets champs={restants} envoi={chargement} onEnregistrer={() => enregistrer(true)} onCompleter={() => setAvertir(false)} />}


      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Bouton type="submit" disabled={avertir} etat={etatChargement}>
          Enregistrer
        </Bouton>
        {restants.length > 0 && !avertir && (
          <span className="text-xs text-attention-pastel-texte">
            {restants.length} information{restants.length > 1 ? "s" : ""} entre crochets à compléter
          </span>
        )}
      </div>
    </form>
  );
}
