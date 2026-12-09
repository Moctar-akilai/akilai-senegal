"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  LIBELLE_CONSENTEMENT,
  LIBELLE_SOURCE,
  SOURCES_SAISIES,
  type Consentement,
  type SourceConsentement,
} from "@/lib/whatsapp/consentement-libelles";

const CLASSE: Record<Consentement, string> = {
  oui: "bg-succes-pastel text-succes-pastel-texte",
  non: "bg-erreur-pastel text-erreur-pastel-texte",
  inconnu: "bg-neutre-pastel text-neutre-pastel-texte",
};

export function BadgeConsentement({ valeur }: { valeur: Consentement }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${CLASSE[valeur]}`}>{LIBELLE_CONSENTEMENT[valeur]}</span>;
}

// Accord du contact pour les messages marketing WhatsApp.
export function ConsentementForm({
  contactId,
  consentement,
  date,
  source,
  preuve,
  exclu,
}: {
  contactId: string;
  consentement: Consentement;
  date: string | null;
  source: SourceConsentement | null;
  preuve: string | null;
  exclu: boolean;
}) {
  const router = useRouter();
  const [edition, setEdition] = useState(false);
  const [valeur, setValeur] = useState<Consentement>(consentement);
  const [origine, setOrigine] = useState<SourceConsentement | "">(source && SOURCES_SAISIES.includes(source) ? source : "");
  const [texte, setTexte] = useState(preuve ?? "");
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function enregistrer() {
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard("contact.setConsentement", {
      id: contactId,
      consentement: valeur,
      source: valeur === "inconnu" ? null : origine,
      preuve: texte,
    });
    setEnvoi(false);
    if (!r.ok) {
      setMessage(r.error);
      return;
    }
    setEdition(false);
    router.refresh();
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-encre">Accord marketing WhatsApp</p>
        {!edition && (
          <button type="button" onClick={() => setEdition(true)} className="text-xs font-medium text-argile-forte hover:underline">
            Modifier
          </button>
        )}
      </div>

      {!edition ? (
        <div className="space-y-1 text-sm">
          <BadgeConsentement valeur={consentement} />
          {date && (
            <p className="text-xs text-texte-secondaire">
              Le {new Date(date).toLocaleDateString("fr-FR")}
              {source ? ` · ${LIBELLE_SOURCE[source]}` : ""}
            </p>
          )}
          {preuve && <p className="text-xs text-texte-secondaire">Preuve : {preuve}</p>}
          {exclu && <p className="text-xs text-erreur">A envoyé STOP : exclu des messages marketing.</p>}
        </div>
      ) : (
        <div className="space-y-2">
          <select
            value={valeur}
            onChange={(e) => setValeur(e.target.value as Consentement)}
            className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
            aria-label="Accord"
          >
            <option value="oui">Oui, accord donné</option>
            <option value="non">Non, refus</option>
            <option value="inconnu">Inconnu</option>
          </select>
          {valeur !== "inconnu" && (
            <select
              value={origine}
              onChange={(e) => setOrigine(e.target.value as SourceConsentement)}
              className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
              aria-label="Source"
            >
              <option value="">Comment l&apos;accord a-t-il été recueilli ?</option>
              {SOURCES_SAISIES.map((s) => (
                <option key={s} value={s}>
                  {LIBELLE_SOURCE[s]}
                </option>
              ))}
            </select>
          )}
          <input
            value={texte}
            onChange={(e) => setTexte(e.target.value)}
            maxLength={500}
            placeholder="Preuve (facultatif) : formulaire du 3 mars, case cochée…"
            className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={enregistrer}
              disabled={envoi || (valeur !== "inconnu" && !origine)}
              className="rounded-lg bg-argile-forte px-3 py-1.5 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
            >
              {envoi ? "Enregistrement…" : "Enregistrer"}
            </button>
            <button type="button" onClick={() => setEdition(false)} className="rounded-lg border border-bordure px-3 py-1.5 text-sm text-encre">
              Annuler
            </button>
          </div>
        </div>
      )}
      {message && <p className="text-xs text-erreur">{message}</p>}
    </div>
  );
}
