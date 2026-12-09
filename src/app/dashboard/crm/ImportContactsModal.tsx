"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { LIBELLE_SOURCE, SOURCES_SAISIES, type SourceConsentement } from "@/lib/whatsapp/consentement-libelles";

const MAX_OCTETS = 500_000;

// Import CSV de contacts avec leur accord marketing WhatsApp. Le fichier
// est lu dans le navigateur et analysé par le serveur (src/lib/crm/import.ts).
export function ImportContactsModal() {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [fichier, setFichier] = useState<File | null>(null);
  const [source, setSource] = useState<SourceConsentement>("import");
  const [preuve, setPreuve] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [resultat, setResultat] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  function fermer() {
    setOuvert(false);
    setFichier(null);
    setPreuve("");
    setResultat(null);
    setErreur(null);
  }

  async function importer(e: React.FormEvent) {
    e.preventDefault();
    if (!fichier) return;
    if (fichier.size > MAX_OCTETS) {
      setErreur("Fichier trop lourd : 500 Ko au plus (environ 2 000 contacts).");
      return;
    }
    setEnvoi(true);
    setErreur(null);
    setResultat(null);
    const csv = await fichier.text();
    const r = await ecrireDashboard<{ crees: number; misAJour: number; ignores: string[] }>("contact.importer", {
      csv,
      source,
      preuve,
    });
    setEnvoi(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    const { crees, misAJour, ignores } = r.data;
    setResultat(
      `${crees} contact${crees > 1 ? "s" : ""} créé${crees > 1 ? "s" : ""}, ${misAJour} accord${misAJour > 1 ? "s" : ""} mis à jour.` +
        (ignores.length ? ` Lignes ignorées : ${ignores.join(" ")}` : "")
    );
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOuvert(true)}
        className="rounded-lg border border-bordure px-4 py-2 text-sm font-medium text-encre hover:bg-bordure/60"
      >
        Importer
      </button>

      {ouvert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" onClick={fermer}>
          <div
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-lg border border-bordure bg-carte p-6 shadow-[var(--shadow-flottant)]"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-2 text-base font-semibold text-encre">Importer des contacts</h3>
            <p className="mb-4 text-xs text-texte-secondaire">
              Fichier CSV avec une ligne d&apos;en-tête : <code>nom</code>, <code>telephone</code> (format international, ex.
              +221771234567), <code>email</code> et <code>accord</code> (oui / non, vide si inconnu). Les contacts déjà présents
              gardent leur nom ; leur accord est mis à jour si la ligne en donne un.
            </p>
            <form onSubmit={importer} className="space-y-3">
              <input
                type="file"
                accept=".csv,text/csv"
                required
                onChange={(e) => setFichier(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-encre file:mr-3 file:rounded-lg file:border file:border-bordure file:bg-sable file:px-3 file:py-1.5 file:text-sm"
              />
              <div>
                <label className="mb-1 block text-sm font-medium text-encre">Comment l&apos;accord a-t-il été recueilli ?</label>
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value as SourceConsentement)}
                  className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
                >
                  {SOURCES_SAISIES.map((s) => (
                    <option key={s} value={s}>
                      {LIBELLE_SOURCE[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-encre">Preuve (facultatif)</label>
                <input
                  value={preuve}
                  onChange={(e) => setPreuve(e.target.value)}
                  maxLength={500}
                  placeholder="Ex. : inscriptions au salon du 12 mars, case cochée"
                  className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
                />
              </div>
              <p className="text-xs text-texte-secondaire">
                N&apos;indiquez « oui » que pour les personnes qui ont réellement accepté de recevoir vos messages sur WhatsApp.
              </p>
              {erreur && <p className="text-sm text-erreur">{erreur}</p>}
              {resultat && <p className="text-sm text-succes">{resultat}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={fermer} className="rounded-lg border border-bordure px-4 py-2 text-sm text-encre">
                  Fermer
                </button>
                <button
                  type="submit"
                  disabled={envoi || !fichier}
                  className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
                >
                  {envoi ? "Import…" : "Importer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
