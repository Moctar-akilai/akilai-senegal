"use client";

import { useMemo, useState } from "react";
import { BookOpen } from "lucide-react";
import { Bouton, ListeDeroulante, Pastille } from "@/components/ui";
import { SECTEURS } from "@/lib/entreprise/profil-commun";
import { LIBELLE_CATEGORIE, MODELES_DE_DEPART, type DefinitionModele } from "@/lib/whatsapp/modeles-commun";
import { MODELES_METIERS } from "@/lib/metiers/modeles-metiers";
import { libelleMetier } from "@/lib/metiers/metiers";

export type ModeleBibliotheque = DefinitionModele & { titre: string; description: string };

const TOUS = "tous";
const GENERAUX = "generaux";

function modelesDuFiltre(filtre: string): ModeleBibliotheque[] {
  if (filtre === GENERAUX) return MODELES_DE_DEPART;
  if (filtre !== TOUS) return MODELES_METIERS.find((m) => m.code === filtre)?.modelesWhatsapp ?? [];
  // Tous les métiers : sans doublon (confirmation et rappel de rendez-vous sont partagés).
  const vus = new Set<string>();
  return [...MODELES_METIERS.flatMap((m) => m.modelesWhatsapp), ...MODELES_DE_DEPART].filter((m) => (vus.has(m.nom) ? false : (vus.add(m.nom), true)));
}

// Bibliothèque de modèles WhatsApp suggérés par métier (le métier du compte
// d'abord). « Utiliser ce modèle » pré-remplit le formulaire de création :
// rien n'est soumis à Meta sans l'action du client.
export function BibliothequeModeles({
  metierCompte,
  nomsExistants = [],
  onUtiliser,
}: {
  metierCompte: string | null;
  nomsExistants?: string[];
  onUtiliser?: (m: ModeleBibliotheque) => void;
}) {
  const [filtre, setFiltre] = useState(metierCompte ?? TOUS);
  const modeles = useMemo(() => modelesDuFiltre(filtre), [filtre]);
  const autres = SECTEURS.filter((s) => s.code !== metierCompte);

  return (
    <section className="space-y-3" aria-labelledby="titre-bibliotheque">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="titre-bibliotheque" className="flex items-center gap-2 text-base font-semibold text-encre">
            <BookOpen className="h-4 w-4 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
            Bibliothèque
          </h2>
          <p className="mt-0.5 text-sm text-texte-secondaire">Des modèles prêts à adapter. Vous les relisez avant de les soumettre à Meta.</p>
        </div>
        <ListeDeroulante label="Métier" value={filtre} onChange={(e) => setFiltre(e.target.value)} className="sm:w-72">
          {metierCompte && <option value={metierCompte}>Votre métier : {libelleMetier(metierCompte)}</option>}
          <option value={TOUS}>Tous les métiers</option>
          <option value={GENERAUX}>Modèles généraux</option>
          {autres.map((s) => (
            <option key={s.code} value={s.code}>
              {s.libelle}
            </option>
          ))}
        </ListeDeroulante>
      </div>

      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {modeles.map((m) => {
          const existe = nomsExistants.includes(m.nom);
          return (
            <li key={m.nom} className="flex min-w-0 flex-col rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 font-medium text-encre">{m.titre}</p>
                <Pastille ton={m.categorie === "marketing" ? "info" : "neutre"}>{LIBELLE_CATEGORIE[m.categorie]}</Pastille>
              </div>
              <p className="mt-1 text-xs text-texte-secondaire">{m.description}</p>
              <p className="mt-3 flex-1 whitespace-pre-line rounded-md bg-brume p-3 text-sm text-encre">{m.corps}</p>
              {m.boutons.length > 0 && <p className="mt-2 text-xs text-texte-secondaire">Bouton : {m.boutons.map((b) => b.titre).join(", ")}</p>}
              <div className="mt-3">
                {existe ? (
                  <span className="text-xs text-texte-secondaire">Déjà dans vos modèles pour ce numéro.</span>
                ) : onUtiliser ? (
                  <Bouton variante="secondaire" taille="petit" onClick={() => onUtiliser(m)}>
                    Utiliser ce modèle
                  </Bouton>
                ) : (
                  <span className="text-xs text-texte-secondaire">Disponible une fois un numéro WhatsApp connecté.</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
