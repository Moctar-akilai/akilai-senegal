"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, ExternalLink, Lock, Plus, X } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Pastille } from "@/components/ui/Pastille";
import { dateHeure, infosCanal, LIBELLES_STATUT, nomContact } from "./format";
import { AvatarContact } from "./AvatarContact";
import { useLangue, useT } from "@/lib/i18n/contexte";
import type { ConversationDetail } from "./types";
import { afficherErreur } from "@/components/ui";

function Section({ titre, children, icone }: { titre: string; children: React.ReactNode; icone?: React.ReactNode }) {
  const tr = useT();
  return (
    <section className="border-b border-bordure px-4 py-4 last:border-b-0">
      <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-texte-secondaire">
        {icone}
        {tr(titre)}
      </h3>
      {children}
    </section>
  );
}

const ORIGINES: Record<string, string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  facebook: "Facebook",
  instagram: "Instagram",
};

// Panneau du contact : identité, accord WhatsApp, segments, prochains
// rendez-vous, étiquettes, notes internes et suivi. Colonne à droite sur
// grand écran, tiroir sur téléphone et écran moyen.
export function PanneauContact({
  conversation,
  etiquettesConnues,
  onFermer,
}: {
  conversation: ConversationDetail;
  etiquettesConnues: string[];
  onFermer: () => void;
}) {
  const tr = useT();
  const langue = useLangue();
  const router = useRouter();
  const fiche = conversation.fiche;
  const [etiquettes, setEtiquettes] = useState(conversation.etiquettes);
  const [nouvelle, setNouvelle] = useState("");
  const [note, setNote] = useState("");
  const [enCours, setEnCours] = useState<string | null>(null);
  const setErreur = afficherErreur;

  async function enregistrerEtiquettes(liste: string[]) {
    const avant = etiquettes;
    setEtiquettes(liste);
    setErreur(null);
    const r = await ecrireDashboard("conversation.setEtiquettes", { conversationId: conversation.id, etiquettes: liste });
    if (!r.ok) {
      setEtiquettes(avant);
      setErreur(r.error);
    } else router.refresh();
  }

  function ajouter(valeur: string) {
    const t = valeur.trim().replace(/\s+/g, " ");
    setNouvelle("");
    if (!t || etiquettes.some((e) => e.toLowerCase() === t.toLowerCase())) return;
    enregistrerEtiquettes([...etiquettes, t.slice(0, 30)]);
  }

  async function agir(nom: string, payload: Record<string, unknown>) {
    if (enCours) return;
    setEnCours(nom);
    setErreur(null);
    const r = await ecrireDashboard(nom, { conversationId: conversation.id, ...payload });
    setEnCours(null);
    if (!r.ok) setErreur(r.error);
    else {
      if (nom === "conversation.ajouterNote") setNote("");
      router.refresh();
    }
  }

  const suggestions = etiquettesConnues.filter((e) => !etiquettes.includes(e)).slice(0, 8);
  const canal = infosCanal(conversation.canal, Boolean(conversation.publication));
  const whatsapp = conversation.canal === "whatsapp" || Boolean(fiche.telephone);
  const nom = nomContact({ nom: fiche.nom, telephone: fiche.telephone, nom_utilisateur: fiche.identifiant }, langue);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-bordure px-4">
        <h2 className="font-display text-base font-semibold text-encre">{tr("Contact")}</h2>
        <button
          type="button"
          onClick={onFermer}
          className="rounded-lg p-1.5 text-texte-secondaire hover:bg-bordure/60 hover:text-encre"
          aria-label={tr("Fermer le panneau du contact")}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">

        <div className="flex items-center gap-3 border-b border-bordure px-4 py-4">
          <AvatarContact nom={nom} photo={fiche.photo} classe="h-12 w-12 font-display text-base" />
          <div className="min-w-0">
            <p className="truncate font-display text-base font-semibold text-encre">{nom}</p>
            <p className="truncate text-xs text-texte-secondaire">
              {tr(canal.libelle)}
              {conversation.compteNom ? ` · ${conversation.compteNom}` : ""}
            </p>
          </div>
        </div>

        <Section titre="Coordonnées">
          <dl className="space-y-1.5 text-sm">
            {fiche.telephone && (
              <div className="flex justify-between gap-3">
                <dt className="text-texte-secondaire">{tr("Téléphone")}</dt>
                <dd className="truncate text-encre">{fiche.telephone}</dd>
              </div>
            )}
            {fiche.identifiant && !fiche.telephone && (
              <div className="flex justify-between gap-3">
                <dt className="text-texte-secondaire">{tr("Identifiant")}</dt>
                <dd className="truncate text-encre">{fiche.identifiant}</dd>
              </div>
            )}
            {fiche.email && (
              <div className="flex justify-between gap-3">
                <dt className="text-texte-secondaire">{tr("Email")}</dt>
                <dd className="truncate text-encre">{fiche.email}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-texte-secondaire">{tr("Canal d'origine")}</dt>
              <dd className="text-encre">{ORIGINES[fiche.canalOrigine ?? "whatsapp"] ?? fiche.canalOrigine}</dd>
            </div>
          </dl>
        </Section>

        {whatsapp && (
          <Section titre="Accord WhatsApp">
            <div className="flex flex-wrap items-center gap-1.5">
              {fiche.stop ? (
                <Pastille ton="erreur" point>
                  {tr("STOP : ne plus écrire")}
                </Pastille>
              ) : fiche.consentement === "oui" ? (
                <Pastille ton="succes" point>
                  {tr("Accord donné")}
                </Pastille>
              ) : fiche.consentement === "non" ? (
                <Pastille ton="attention" point>
                  {tr("Accord refusé")}
                </Pastille>
              ) : (
                <Pastille ton="neutre" point>
                  {tr("Accord inconnu")}
                </Pastille>
              )}
            </div>
            <p className="mt-1.5 text-xs text-texte-secondaire">
              {fiche.stop
                ? tr("Ce contact a demandé l'arrêt des messages : aucune campagne ni modèle marketing.")
                : fiche.consentement === "oui" && fiche.consentementLe
                  ? tr("Enregistré le {date}. Campagnes et modèles marketing possibles.", { date: dateHeure(fiche.consentementLe, langue) })
                  : tr("Sans accord enregistré, seuls les modèles utilitaires et les réponses dans la fenêtre de 24 h sont possibles.")}
            </p>
          </Section>
        )}

        <Section titre="Segments">
          {fiche.segments.length === 0 ? (
            <p className="text-xs text-texte-secondaire">{tr("Ce contact n'appartient à aucun segment.")}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {fiche.segments.map((s) => (
                <Link
                  key={s.id}
                  href="/dashboard/campagnes?vue=segments"
                  className="rounded-full border border-bordure bg-brume px-2.5 py-1 text-xs text-encre hover:border-encre"
                >
                  {s.nom}
                </Link>
              ))}
            </div>
          )}
        </Section>

        <Section titre="Prochains rendez-vous" icone={<CalendarClock className="h-3 w-3" aria-hidden="true" />}>
          {fiche.rendezVous.length === 0 ? (
            <p className="text-xs text-texte-secondaire">{tr("Aucun rendez-vous à venir.")}</p>
          ) : (
            <ul className="space-y-1.5">
              {fiche.rendezVous.map((r) => (
                <li key={r.id} className="rounded-lg border border-bordure px-3 py-2">
                  <p className="text-sm font-medium text-encre">{dateHeure(r.debut, langue)}</p>
                  {r.titre && <p className="truncate text-xs text-texte-secondaire">{r.titre}</p>}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section titre="Étiquettes">
          <div className="flex flex-wrap gap-1.5">
            {etiquettes.length === 0 && <p className="text-xs text-texte-secondaire">{tr("Aucune étiquette.")}</p>}
            {etiquettes.map((e) => (
              <span key={e} className="inline-flex items-center gap-1 rounded-full border border-bordure bg-brume py-1 pl-2.5 pr-1 text-xs text-encre">
                {e}
                <button
                  type="button"
                  onClick={() => enregistrerEtiquettes(etiquettes.filter((x) => x !== e))}
                  className="rounded-full p-0.5 text-texte-secondaire hover:bg-bordure hover:text-encre"
                  aria-label={tr("Retirer l'étiquette {e}", { e })}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
          {etiquettes.length < 10 && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                ajouter(nouvelle);
              }}
            >
              <input
                value={nouvelle}
                onChange={(e) => setNouvelle(e.target.value)}
                maxLength={30}
                placeholder={tr("Nouvelle étiquette")}
                aria-label={tr("Nouvelle étiquette")}
                className="min-w-0 flex-1 rounded-lg border border-bordure px-3 py-1.5 text-base outline-none focus:border-bleu sm:text-sm"
              />
              <button
                type="submit"
                disabled={!nouvelle.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-encre px-3 py-1.5 text-xs font-medium text-white hover:bg-encre-survol disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {tr("Ajouter")}
              </button>
            </form>
          )}
          {suggestions.length > 0 && etiquettes.length < 10 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {suggestions.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => ajouter(e)}
                  className="rounded-full border border-dashed border-bordure px-2.5 py-1 text-xs text-texte-secondaire hover:border-encre hover:text-encre"
                >
                  + {e}
                </button>
              ))}
            </div>
          )}
        </Section>

        <Section titre="Notes internes" icone={<Lock className="h-3 w-3" aria-hidden="true" />}>
          <p className="mb-2 text-xs text-texte-secondaire">{tr("Visibles par votre équipe seulement, jamais envoyées au contact.")}</p>
          <ul className="space-y-2">
            {conversation.notes.length === 0 && <li className="text-xs text-texte-secondaire">{tr("Aucune note.")}</li>}
            {conversation.notes.map((n) => (
              <li key={n.id} className="rounded-lg border border-attention-pastel bg-attention-pastel/40 px-3 py-2">
                <p className="whitespace-pre-wrap break-words text-sm text-encre">{n.contenu}</p>
                <p className="mt-1 text-[11px] text-texte-secondaire">{dateHeure(n.created_at, langue)}</p>
              </li>
            ))}
          </ul>
          <form
            className="mt-3 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (note.trim()) agir("conversation.ajouterNote", { contenu: note.trim() });
            }}
          >
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={5000}
              placeholder={tr("Ajouter une note pour l'équipe…")}
              aria-label={tr("Nouvelle note interne")}
              className="w-full resize-none rounded-lg border border-bordure px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
            />
            <button
              type="submit"
              disabled={!note.trim() || enCours !== null}
              className="w-full rounded-lg border border-bordure py-2 text-sm font-medium text-encre hover:bg-brume disabled:opacity-40"
            >
              {enCours === "conversation.ajouterNote" ? tr("Enregistrement…") : tr("Enregistrer la note")}
            </button>
          </form>
        </Section>

        <Section titre="Suivi">
          <p className="text-sm text-encre">{tr("Statut : ")}{tr(LIBELLES_STATUT[conversation.statut] ?? conversation.statut)}</p>
          {conversation.statut === "ouvert" && (
            <button
              type="button"
              disabled={enCours !== null}
              onClick={() => agir("conversation.setStatut", { statut: "en_attente" })}
              className="mt-2 rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-brume disabled:opacity-50"
            >
              {tr("Mettre en attente")}
            </button>
          )}
        </Section>

        <div className="px-4 pb-6 pt-2">
          <Link
            href={`/dashboard/crm/${fiche.id}`}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-encre px-3 py-2 text-sm font-medium text-white hover:bg-encre-survol"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {tr("Ouvrir la fiche contact")}
          </Link>
        </div>
      </div>
    </div>
  );
}
