"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import { LIBELLE_MODULE, MODULES, type Module } from "@/lib/publication/modules";

export type CompteModules = {
  id: string;
  nom: string;
  estAdmin: boolean;
  compteTest: boolean;
  aParametres: boolean;
  modules: string[];
  simulation: boolean;
  validation: boolean;
  publications30j: number;
  // Modules suggérés d'après le secteur de l'entreprise (Restaurant → restauration).
  modulesProposes: string[];
};

export function ModulesAdmin({ comptes }: { comptes: CompteModules[] }) {
  const router = useRouter();
  const [recherche, setRecherche] = useState("");
  const [occupe, setOccupe] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const liste = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return q ? comptes.filter((c) => c.nom.toLowerCase().includes(q)) : comptes;
  }, [comptes, recherche]);

  async function ecrire(cle: string, action: string, payload: Record<string, unknown>) {
    setOccupe(cle);
    setErreur(null);
    const r = await ecrireAdmin(action, payload);
    setOccupe(null);
    if (!r.ok) return setErreur(r.error);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <input
        value={recherche}
        onChange={(e) => setRecherche(e.target.value)}
        placeholder="Rechercher un compte"
        className="w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm sm:w-80"
      />
      {erreur && <p className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
      <ul className="divide-y divide-bordure rounded-lg border border-bordure bg-carte">
        {liste.map((c) => {
          const simulationPossible = c.estAdmin || c.compteTest;
          return (
            <li key={c.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0">
                <p className="truncate font-medium text-encre">
                  {c.nom || "Sans nom"}
                  {c.estAdmin && <span className="ml-2 rounded bg-nuit px-1.5 py-0.5 text-[11px] text-white">admin</span>}
                  {c.compteTest && <span className="ml-2 rounded bg-attention-pastel px-1.5 py-0.5 text-[11px] text-attention-pastel-texte">test</span>}
                </p>
                <p className="text-xs text-texte-secondaire">
                  {c.publications30j} publication{c.publications30j > 1 ? "s" : ""} sur 30 jours · validation {c.validation ? "obligatoire" : "désactivée"}
                  {!c.aParametres && " · aucun paramètre de compte"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                {MODULES.map((m: Module) => {
                  const actif = c.modules.includes(m);
                  return (
                    <label key={m} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={actif}
                        disabled={occupe !== null || !c.aParametres}
                        onChange={() =>
                          ecrire(`${c.id}-m`, "modules.set", { gestionnaireId: c.id, modules: actif ? c.modules.filter((x) => x !== m) : [...c.modules, m] })
                        }
                        className="accent-encre"
                      />
                      {LIBELLE_MODULE[m]}
                      {!actif && c.modulesProposes.includes(m) && (
                        <span className="rounded bg-bleu-pale px-1.5 py-0.5 text-[11px] text-bleu-texte">proposé</span>
                      )}
                    </label>
                  );
                })}
                {!c.estAdmin && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={c.compteTest}
                      disabled={occupe !== null}
                      onChange={() => ecrire(`${c.id}-t`, "modules.setCompteTest", { gestionnaireId: c.id, actif: !c.compteTest })}
                      className="accent-encre"
                    />
                    Compte de test
                  </label>
                )}
                <label className={`flex items-center gap-2 ${simulationPossible ? "" : "opacity-50"}`} title={simulationPossible ? undefined : "Réservé aux comptes admin et de test"}>
                  <input
                    type="checkbox"
                    checked={c.simulation}
                    disabled={occupe !== null || !c.aParametres || (!simulationPossible && !c.simulation)}
                    onChange={() => ecrire(`${c.id}-s`, "modules.setSimulation", { gestionnaireId: c.id, actif: !c.simulation })}
                    className="accent-encre"
                  />
                  Simulation des réseaux
                </label>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
