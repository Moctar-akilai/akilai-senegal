"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { Bouton, CLASSES_CHAMP, Pastille } from "@/components/ui";
import { champsACompleter, MAX_QUESTION, MAX_QUESTIONS, MAX_REPONSE, MAX_SUJETS, type QuestionFrequente } from "@/lib/metiers/metiers";

// ============================================================================
// Éléments partagés par la création d'assistant et sa configuration :
// questions fréquentes, sujets à transférer, champs à compléter, outils.
// ============================================================================

// Crochets encore présents dans un texte, en pastilles (aide sous un champ).
export function CrochetsRestants({ textes }: { textes: string[] }) {
  const champs = champsACompleter(textes);
  if (champs.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-attention-pastel-texte">À compléter :</span>
      {champs.slice(0, 12).map((c) => (
        <Pastille key={c} ton="attention">
          {c}
        </Pastille>
      ))}
      {champs.length > 12 && <span className="text-xs text-texte-secondaire">et {champs.length - 12} autres</span>}
    </div>
  );
}

// Avertissement avant l'enregistrement (sans blocage).
export function AvertissementCrochets({ champs, onEnregistrer, onCompleter, envoi }: { champs: string[]; onEnregistrer: () => void; onCompleter: () => void; envoi: boolean }) {
  return (
    <div role="alert" className="rounded-lg border border-attention/30 bg-attention-pastel p-4">
      <div className="flex gap-3">
        <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-attention" strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-encre">
            {champs.length} information{champs.length > 1 ? "s" : ""} entre crochets {champs.length > 1 ? "restent" : "reste"} à compléter
          </p>
          <p className="mt-1 text-sm text-attention-pastel-texte">
            Tant qu&apos;un passage est entre crochets, l&apos;assistant ne le cite jamais et dit que votre équipe confirmera. Vous pouvez enregistrer
            maintenant et compléter plus tard.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {champs.map((c) => (
              <span key={c} className="rounded-full bg-carte px-2 py-0.5 text-xs text-encre">
                {c}
              </span>
            ))}
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Bouton taille="petit" onClick={onEnregistrer} disabled={envoi}>
              {envoi ? "Enregistrement…" : "Enregistrer quand même"}
            </Bouton>
            <Bouton taille="petit" variante="secondaire" onClick={onCompleter} disabled={envoi}>
              Continuer à compléter
            </Bouton>
          </div>
        </div>
      </div>
    </div>
  );
}

export function EditeurQuestions({ questions, onChange }: { questions: QuestionFrequente[]; onChange: (q: QuestionFrequente[]) => void }) {
  const maj = (i: number, partiel: Partial<QuestionFrequente>) => onChange(questions.map((q, j) => (j === i ? { ...q, ...partiel } : q)));
  return (
    <div className="space-y-3">
      {questions.length === 0 && <p className="text-sm text-texte-secondaire">Aucune question pour l&apos;instant.</p>}
      <ol className="space-y-3">
        {questions.map((q, i) => (
          <li key={i} className="rounded-lg border border-bordure bg-brume/60 p-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 space-y-2">
                <label className="sr-only" htmlFor={`question-${i}`}>
                  Question {i + 1}
                </label>
                <input
                  id={`question-${i}`}
                  value={q.question}
                  maxLength={MAX_QUESTION}
                  onChange={(e) => maj(i, { question: e.target.value })}
                  placeholder="Question"
                  className={`${CLASSES_CHAMP} h-10 font-medium`}
                />
                <label className="sr-only" htmlFor={`reponse-${i}`}>
                  Réponse {i + 1}
                </label>
                <textarea
                  id={`reponse-${i}`}
                  value={q.reponse}
                  maxLength={MAX_REPONSE}
                  rows={2}
                  onChange={(e) => maj(i, { reponse: e.target.value })}
                  placeholder="Réponse"
                  className={`${CLASSES_CHAMP} py-2`}
                />
                <CrochetsRestants textes={[q.question, q.reponse]} />
              </div>
              <button
                type="button"
                onClick={() => onChange(questions.filter((_, j) => j !== i))}
                className="rounded-md p-2 text-texte-secondaire hover:bg-bordure hover:text-encre"
                aria-label={`Retirer la question ${i + 1}`}
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </li>
        ))}
      </ol>
      {questions.length < MAX_QUESTIONS && (
        <Bouton variante="secondaire" taille="petit" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => onChange([...questions, { question: "", reponse: "" }])}>
          Ajouter une question
        </Bouton>
      )}
    </div>
  );
}

export function EditeurSujets({ sujets, onChange, id = "nouveau-sujet" }: { sujets: string[]; onChange: (s: string[]) => void; id?: string }) {
  const [nouveau, setNouveau] = useState("");
  function ajouter() {
    const sujet = nouveau.trim().replace(/\s+/g, " ").slice(0, 80);
    setNouveau("");
    if (!sujet || sujets.length >= MAX_SUJETS || sujets.some((s) => s.toLowerCase() === sujet.toLowerCase())) return;
    onChange([...sujets, sujet]);
  }
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {sujets.length === 0 && <span className="text-xs text-texte-secondaire">Aucun sujet pour l&apos;instant.</span>}
        {sujets.map((s) => (
          <span key={s} className="inline-flex items-center gap-1 rounded-full border border-bordure bg-brume py-1 pl-2.5 pr-1 text-xs text-encre">
            {s}
            <button type="button" onClick={() => onChange(sujets.filter((x) => x !== s))} className="rounded-full p-0.5 text-texte-secondaire hover:bg-bordure hover:text-encre" aria-label={`Retirer le sujet ${s}`}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      {sujets.length < MAX_SUJETS && (
        <div className="flex gap-2">
          <label htmlFor={id} className="sr-only">
            Nouveau sujet à transférer
          </label>
          <input
            id={id}
            value={nouveau}
            maxLength={80}
            onChange={(e) => setNouveau(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                ajouter();
              }
            }}
            placeholder="Ex. : remboursement, réclamation"
            className={`${CLASSES_CHAMP} h-10 min-w-0 flex-1`}
          />
          <Bouton variante="secondaire" onClick={ajouter} disabled={!nouveau.trim()}>
            Ajouter
          </Bouton>
        </div>
      )}
    </div>
  );
}

export type OutilsAssistant = {
  outil_faq_actif: boolean;
  outil_infos_pratiques_actif: boolean;
  outil_transfert_humain_actif: boolean;
  outil_prise_rdv_actif: boolean;
  outil_connaissances_actif: boolean;
  outil_photos_actif: boolean;
  outil_localisation_actif: boolean;
  outil_demandes_actif: boolean;
};

function LienReglage({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="mt-1 inline-block text-xs font-medium text-bleu-texte underline">
      {children}
    </Link>
  );
}

function CaseOutil({ coche, onChange, titre, aide, desactive = false, suite }: { coche: boolean; onChange: (v: boolean) => void; titre: string; aide: string; desactive?: boolean; suite?: React.ReactNode }) {
  return (
    <label className={`flex gap-3 rounded-lg border border-bordure p-3 ${desactive ? "bg-brume" : "cursor-pointer bg-carte hover:bg-brume/60"}`}>
      <input type="checkbox" checked={coche} disabled={desactive} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-encre" />
      <span className="min-w-0">
        <span className={`block text-sm font-medium ${desactive ? "text-texte-secondaire" : "text-encre"}`}>{titre}</span>
        <span className="block text-xs text-texte-secondaire">{aide}</span>
        {suite}
      </span>
    </label>
  );
}

export function ChoixOutils({ outils, onChange, agendaConnecte, rendezVousConseille }: { outils: OutilsAssistant; onChange: (o: OutilsAssistant) => void; agendaConnecte: boolean; rendezVousConseille: boolean }) {
  const set = (cle: keyof OutilsAssistant) => (v: boolean) => onChange({ ...outils, [cle]: v });
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <CaseOutil coche={outils.outil_transfert_humain_actif} onChange={set("outil_transfert_humain_actif")} titre="Transfert à votre équipe" aide="Sur demande du contact ou sur un sujet à transférer." />
      <CaseOutil coche={outils.outil_faq_actif} onChange={set("outil_faq_actif")} titre="Questions fréquentes" aide="Répond avec les réponses que vous avez validées." />
      <CaseOutil coche={outils.outil_infos_pratiques_actif} onChange={set("outil_infos_pratiques_actif")} titre="Infos pratiques" aide="Horaires, adresse, contact, d'après vos consignes." />
      <CaseOutil
        coche={agendaConnecte && outils.outil_prise_rdv_actif}
        onChange={set("outil_prise_rdv_actif")}
        desactive={!agendaConnecte}
        titre="Rendez-vous"
        aide={agendaConnecte ? "Vérifier, prendre, lister, reporter et annuler dans Google Agenda." : "Disponible une fois Google Agenda connecté."}
        suite={
          !agendaConnecte && rendezVousConseille ? (
            <Link href="/dashboard/integrations" className="mt-1 inline-block text-xs font-medium text-bleu-texte underline">
              Connecter Google Agenda
            </Link>
          ) : null
        }
      />
      <CaseOutil
        coche={outils.outil_connaissances_actif}
        onChange={set("outil_connaissances_actif")}
        titre="Base de connaissances"
        aide="Cherche dans vos documents et votre site avant de répondre, sans rien inventer."
        suite={<LienReglage href="/dashboard/assistants/connaissances">Gérer les documents</LienReglage>}
      />
      <CaseOutil
        coche={outils.outil_photos_actif}
        onChange={set("outil_photos_actif")}
        titre="Envoi de photos"
        aide="Envoie jusqu'à 3 photos de votre base (WhatsApp, Messenger, Instagram)."
        suite={<LienReglage href="/dashboard/assistants/connaissances?vue=photos">Gérer les photos</LienReglage>}
      />
      <CaseOutil
        coche={outils.outil_localisation_actif}
        onChange={set("outil_localisation_actif")}
        titre="Envoi de la localisation"
        aide="Envoie le lien Google Maps de vos adresses, et la carte sur WhatsApp."
        suite={<LienReglage href="/dashboard/parametres/entreprise#adresses">Gérer les adresses</LienReglage>}
      />
      <CaseOutil
        coche={outils.outil_demandes_actif}
        onChange={set("outil_demandes_actif")}
        titre="Demandes qualifiées"
        aide="Recueille les informations de votre formulaire puis enregistre la demande."
        suite={<LienReglage href="/dashboard/assistants/formulaire">Configurer le formulaire</LienReglage>}
      />
    </div>
  );
}
