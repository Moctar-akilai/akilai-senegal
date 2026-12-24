"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Clock } from "lucide-react";
import { Bouton, CLASSES_CHAMP } from "@/components/ui";
import { chercherFuseaux, decalageFuseau, heureDansFuseau, libelleFuseauIana, listeFuseaux } from "@/lib/fuseaux-iana";

// Sélecteur de fuseau horaire (établissement, migration 066 ; compte, 067) :
// liste complète IANA, recherche par ville ou pays, heure actuelle affichée à
// côté du choix et proposition (d'après l'adresse ou le pays, modifiable).
export function SelecteurFuseau({
  valeur,
  propose,
  onChange,
  origine = "l'adresse",
}: {
  valeur: string;
  propose: string | null;
  onChange: (f: string) => void;
  origine?: string;
}) {
  const [recherche, setRecherche] = useState("");
  const [maintenant, setMaintenant] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setMaintenant(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const liste = useMemo(() => listeFuseaux(), []);
  const resultats = useMemo(() => chercherFuseaux(recherche, liste, 40), [recherche, liste]);

  return (
    <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-brume p-3 text-sm text-encre">
        <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 font-medium">{libelleFuseauIana(valeur)}</span>
        <span className="tabular-nums text-texte-secondaire">
          Il est {heureDansFuseau(valeur, maintenant)} ({decalageFuseau(valeur, maintenant)})
        </span>
      </p>
      {propose && propose !== valeur && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-texte-secondaire">
          D&apos;après {origine} : {libelleFuseauIana(propose)}
          <Bouton variante="discret" taille="petit" onClick={() => onChange(propose)}>
            Utiliser ce fuseau
          </Bouton>
        </p>
      )}
      <input
        type="search"
        value={recherche}
        onChange={(ev) => setRecherche(ev.target.value)}
        placeholder="Rechercher une ville ou un pays (Paris, Dakar, Canada…)"
        aria-label="Rechercher un fuseau horaire"
        className={`${CLASSES_CHAMP} h-11 lg:h-10`}
      />
      {recherche.trim() && (
        <ul className="max-h-56 overflow-y-auto rounded-lg border border-bordure" role="listbox" aria-label="Fuseaux horaires">
          {resultats.length === 0 && <li className="p-3 text-sm text-texte-secondaire">Aucun fuseau trouvé.</li>}
          {resultats.map((f) => (
            <li key={f}>
              <button
                type="button"
                role="option"
                aria-selected={f === valeur}
                onClick={() => {
                  onChange(f);
                  setRecherche("");
                }}
                className={`flex w-full items-center justify-between gap-3 border-b border-bordure px-3 py-2.5 text-left text-sm last:border-b-0 hover:bg-brume ${f === valeur ? "bg-brume font-medium" : ""}`}
              >
                <span className="min-w-0 truncate text-encre">{libelleFuseauIana(f)}</span>
                <span className="shrink-0 tabular-nums text-texte-secondaire">
                  {heureDansFuseau(f, maintenant)} · {decalageFuseau(f, maintenant)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Fuseau de l'appareil (null au rendu serveur, pour éviter un écart
// d'hydratation).
const sAbonner = () => () => {};
export function useFuseauAppareil(): string | null {
  return useSyncExternalStore(
    sAbonner,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? null,
    () => null
  );
}
