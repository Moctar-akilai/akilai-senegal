"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Plus, X } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { dateHeure } from "./format";
import type { ConversationDetail } from "./types";

// Étiquettes de la conversation et notes internes (visibles par l'équipe
// seulement, jamais envoyées au client). Plein écran sur téléphone,
// panneau latéral sur ordinateur.
export function PanneauDetails({
  conversation,
  etiquettesConnues,
  onFermer,
}: {
  conversation: ConversationDetail;
  etiquettesConnues: string[];
  onFermer: () => void;
}) {
  const router = useRouter();
  const [etiquettes, setEtiquettes] = useState(conversation.etiquettes);
  const [nouvelle, setNouvelle] = useState("");
  const [note, setNote] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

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
    if (!t) return;
    if (etiquettes.some((e) => e.toLowerCase() === t.toLowerCase())) {
      setNouvelle("");
      return;
    }
    setNouvelle("");
    enregistrerEtiquettes([...etiquettes, t.slice(0, 30)]);
  }

  async function ajouterNote() {
    const contenu = note.trim();
    if (!contenu || enCours) return;
    setEnCours(true);
    setErreur(null);
    const r = await ecrireDashboard("conversation.ajouterNote", { conversationId: conversation.id, contenu });
    setEnCours(false);
    if (!r.ok) setErreur(r.error);
    else {
      setNote("");
      router.refresh();
    }
  }

  const suggestions = etiquettesConnues.filter((e) => !etiquettes.includes(e)).slice(0, 8);

  return (
    <div className="absolute inset-0 z-10 flex justify-end">
      <div className="absolute inset-0 hidden bg-indigo-profond/20 sm:block" onClick={onFermer} />
      <aside
        className="relative flex h-full w-full flex-col bg-carte shadow-[var(--shadow-flottant)] sm:w-80 sm:border-l sm:border-bordure"
        aria-label="Étiquettes et notes internes"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-bordure px-4 py-3">
          <h2 className="font-display text-base font-semibold text-encre">Détails</h2>
          <button type="button" onClick={onFermer} className="rounded-lg p-1.5 text-texte-secondaire hover:bg-bordure/60 hover:text-encre" aria-label="Fermer">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
          {erreur && (
            <p className="rounded-lg bg-erreur-pastel px-3 py-2 text-xs text-erreur-pastel-texte" role="alert">
              {erreur}
            </p>
          )}

          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-texte-secondaire">Étiquettes</h3>
            <div className="flex flex-wrap gap-1.5">
              {etiquettes.length === 0 && <p className="text-xs text-texte-secondaire">Aucune étiquette.</p>}
              {etiquettes.map((e) => (
                <span key={e} className="inline-flex items-center gap-1 rounded-full border border-bordure bg-sable py-1 pl-2.5 pr-1 text-xs text-encre">
                  {e}
                  <button
                    type="button"
                    onClick={() => enregistrerEtiquettes(etiquettes.filter((x) => x !== e))}
                    className="rounded-full p-0.5 text-texte-secondaire hover:bg-bordure hover:text-encre"
                    aria-label={`Retirer l'étiquette ${e}`}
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
                  placeholder="Nouvelle étiquette"
                  aria-label="Nouvelle étiquette"
                  className="min-w-0 flex-1 rounded-lg border border-bordure px-3 py-1.5 text-base outline-none focus:border-argile-forte sm:text-sm"
                />
                <button
                  type="submit"
                  disabled={!nouvelle.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-argile-forte px-3 py-1.5 text-xs font-medium text-white hover:bg-argile disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Ajouter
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
                    className="rounded-full border border-dashed border-bordure px-2.5 py-1 text-xs text-texte-secondaire hover:border-indigo-moyen hover:text-encre"
                  >
                    + {e}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section>
            <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-texte-secondaire">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Notes internes
            </h3>
            <p className="mb-3 text-xs text-texte-secondaire">Visibles par votre équipe seulement, jamais envoyées au client.</p>
            <ul className="space-y-2">
              {conversation.notes.length === 0 && <li className="text-xs text-texte-secondaire">Aucune note.</li>}
              {conversation.notes.map((n) => (
                <li key={n.id} className="rounded-lg border border-attention-pastel bg-attention-pastel/40 px-3 py-2">
                  <p className="whitespace-pre-wrap break-words text-sm text-encre">{n.contenu}</p>
                  <p className="mt-1 text-[11px] text-texte-secondaire">{dateHeure(n.created_at)}</p>
                </li>
              ))}
            </ul>
            <form
              className="mt-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                ajouterNote();
              }}
            >
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={5000}
                placeholder="Ajouter une note pour l'équipe…"
                aria-label="Nouvelle note interne"
                className="w-full resize-none rounded-lg border border-bordure px-3 py-2 text-base outline-none focus:border-argile-forte sm:text-sm"
              />
              <button
                type="submit"
                disabled={!note.trim() || enCours}
                className="w-full rounded-lg bg-argile-forte py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-40"
              >
                {enCours ? "Enregistrement…" : "Enregistrer la note"}
              </button>
            </form>
          </section>
        </div>
      </aside>
    </div>
  );
}
