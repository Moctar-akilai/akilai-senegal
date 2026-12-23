"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton } from "@/components/ui";

// Résumé client (migration 058) : écrit par l'assistant après chaque
// conversation terminée, modifiable par l'entreprise ; donné à l'assistant
// au début des conversations suivantes.
export function ResumeContact({ contactId, initial, source, le }: { contactId: string; initial: string; source: "ia" | "entreprise" | null; le: string | null }) {
  const router = useRouter();
  const [texte, setTexte] = useState(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const modifie = texte.trim() !== initial.trim();

  async function enregistrer() {
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard("contact.modifierResume", { id: contactId, resume: texte.trim() || null });
    setMessage(r.ok ? (texte.trim() ? "Résumé enregistré." : "Résumé effacé.") : r.error);
    setEnvoi(false);
    if (r.ok) router.refresh();
  }

  return (
    <div>
      <label htmlFor="resume-contact" className="text-texte-secondaire">
        Résumé des échanges
      </label>
      <textarea
        id="resume-contact"
        value={texte}
        onChange={(e) => setTexte(e.target.value)}
        rows={3}
        maxLength={500}
        placeholder="Écrit par l'assistant après chaque conversation terminée (2 lignes au plus)."
        className="mt-1 w-full rounded-lg border border-bordure px-3 py-2 text-sm text-encre outline-none focus:border-bleu"
      />
      <p className="mt-1 text-xs text-texte-secondaire">
        {le ? `${source === "entreprise" ? "Modifié par votre équipe" : "Écrit par l'assistant"} le ${new Date(le).toLocaleDateString("fr-FR")}. ` : ""}
        Donné à l&apos;assistant au début des conversations suivantes.
      </p>
      {(modifie || message) && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {modifie && (
            <Bouton taille="petit" disabled={envoi} onClick={enregistrer}>
              {envoi ? "Enregistrement…" : "Enregistrer le résumé"}
            </Bouton>
          )}
          {message && <p className="text-xs text-texte-secondaire">{message}</p>}
        </div>
      )}
    </div>
  );
}
