"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, MessageSquareText } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Saisie } from "./Saisie";
import { SaisieCommentaires } from "./SaisieCommentaires";
import type { ConversationDetail } from "./types";

// Zone de saisie : réponse au contact (texte, pièces jointes, réponses
// rapides, modèle hors fenêtre, réponse publique ou privée aux commentaires)
// ou note interne (jamais envoyée au contact).
export function ZoneSaisie({ conversation }: { conversation: ConversationDetail }) {
  const router = useRouter();
  const [onglet, setOnglet] = useState<"repondre" | "note">("repondre");
  const [note, setNote] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function enregistrerNote() {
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

  const classeOnglet = (actif: boolean) =>
    `inline-flex items-center gap-1.5 border-b-2 px-1 pb-1.5 pt-2 text-xs font-medium transition-colors ${
      actif ? "border-encre text-encre" : "border-transparent text-texte-secondaire hover:text-encre"
    }`;

  return (
    <div className="shrink-0 border-t border-bordure bg-carte">
      <div className="flex gap-4 px-3 sm:px-4" role="tablist" aria-label="Type de message">
        <button type="button" role="tab" aria-selected={onglet === "repondre"} className={classeOnglet(onglet === "repondre")} onClick={() => setOnglet("repondre")}>
          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          Répondre
        </button>
        <button type="button" role="tab" aria-selected={onglet === "note"} className={classeOnglet(onglet === "note")} onClick={() => setOnglet("note")}>
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Note interne
        </button>
      </div>
      {onglet === "repondre" ? (
        <div className="[&>*]:border-t-0">
          {conversation.publication ? <SaisieCommentaires conversation={conversation} /> : <Saisie conversation={conversation} />}
        </div>
      ) : (
        <div className="bg-attention-pastel/40 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 sm:px-4">
          {erreur && (
            <p className="mb-2 rounded-lg bg-erreur-pastel px-3 py-2 text-xs text-erreur-pastel-texte" role="alert">
              {erreur}
            </p>
          )}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              enregistrerNote();
            }}
          >
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={1}
              maxLength={5000}
              placeholder="Note pour votre équipe…"
              aria-label="Nouvelle note interne"
              className="field-sizing-content max-h-36 min-h-10 flex-1 resize-none rounded-lg border border-attention/50 bg-carte px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
            />
            <button
              type="submit"
              disabled={!note.trim() || enCours}
              className="mb-0.5 shrink-0 rounded-lg bg-encre px-3 py-2 text-xs font-medium text-white hover:bg-encre-survol disabled:opacity-40"
            >
              {enCours ? "Enregistrement…" : "Enregistrer"}
            </button>
          </form>
          <p className="mt-1 px-1 text-[11px] text-attention-pastel-texte">Jamais envoyée au contact : visible par votre équipe seulement.</p>
        </div>
      )}
    </div>
  );
}
