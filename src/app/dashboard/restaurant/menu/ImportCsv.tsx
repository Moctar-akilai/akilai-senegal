"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherErreur, Bouton, Modale, notifier } from "@/components/ui";
import { analyserCsvMenu, formaterPrix, modeleCsvMenu, type Etablissement } from "@/lib/restaurant/menu-commun";
import { telecharger } from "./commun";

// Import CSV : aperçu des plats lus avant l'ajout (les plats existants ne
// sont pas modifiés), modèle téléchargeable.
export function ImportCsv({ etablissement, onFermer }: { etablissement: Etablissement; onFermer: () => void }) {
  const router = useRouter();
  const entree = useRef<HTMLInputElement>(null);
  const [texte, setTexte] = useState<string | null>(null);
  const [nom, setNom] = useState("");
  const [occupe, setOccupe] = useState(false);
  const setErreur = afficherErreur;
  const analyse = texte ? analyserCsvMenu(texte, etablissement.devise) : null;

  async function lire(f: File | undefined) {
    if (!f) return;
    if (f.size > 1_000_000) return setErreur("Fichier trop lourd : 1 Mo au plus.");
    setErreur(null);
    setNom(f.name);
    setTexte(await f.text());
  }

  async function importer() {
    if (!texte) return;
    setOccupe(true);
    const r = await ecrireDashboard<{ ajoutes: number }>("restaurant.csv.importer", { etablissementId: etablissement.id, texte });
    setOccupe(false);
    if (!r.ok) return setErreur(r.error);
    notifier.succes(`Menu importé : ${r.data.ajoutes} plat${r.data.ajoutes > 1 ? "s" : ""} ajouté${r.data.ajoutes > 1 ? "s" : ""}`);
    router.refresh();
    onFermer();
  }

  const categories = analyse ? [...new Set(analyse.lignes.map((l) => l.categorie))] : [];

  return (
    <Modale
      ouvert
      largeur="lg"
      titre="Importer un fichier CSV"
      description="Colonnes : categorie ; nom ; description ; prix ; tva ; service ; jours ; mentions ; allergenes ; statut. Les plats sont ajoutés à votre menu, rien n'est supprimé."
      onFermer={() => !occupe && onFermer()}
      actions={
        <>
          <Bouton variante="discret" onClick={() => telecharger(modeleCsvMenu(etablissement.devise), "modele-menu.csv")}>
            Télécharger le modèle
          </Bouton>
          <Bouton variante="secondaire" onClick={onFermer} disabled={occupe}>
            Annuler
          </Bouton>
          <Bouton onClick={importer} disabled={occupe || !analyse?.lignes.length}>
            {analyse?.lignes.length ? `Ajouter ${analyse.lignes.length} plat${analyse.lignes.length > 1 ? "s" : ""}` : "Ajouter"}
          </Bouton>
        </>
      }
    >
      <div className="space-y-4">
        <input ref={entree} type="file" accept=".csv,text/csv" className="sr-only" onChange={(ev) => lire(ev.target.files?.[0])} />
        <button
          type="button"
          onClick={() => entree.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-bordure-forte bg-brume px-4 py-5 text-sm font-medium text-encre hover:border-gris"
        >
          <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
          {nom || "Choisir un fichier CSV"}
        </button>
        {analyse && (
          <>
            <p className="text-sm text-encre">
              {analyse.lignes.length} plat{analyse.lignes.length > 1 ? "s" : ""} lu{analyse.lignes.length > 1 ? "s" : ""} dans {categories.length} catégorie{categories.length > 1 ? "s" : ""}.
            </p>
            {analyse.erreurs.length > 0 && (
              <ul className="space-y-1 rounded-lg bg-attention-pastel p-3 text-xs text-attention-pastel-texte">
                {analyse.erreurs.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
            {analyse.lignes.length > 0 && (
              <div className="max-h-64 overflow-auto rounded-lg border border-bordure">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-brume text-left text-xs text-texte-secondaire">
                    <tr>
                      <th className="px-3 py-2 font-medium">Catégorie</th>
                      <th className="px-3 py-2 font-medium">Plat</th>
                      <th className="px-3 py-2 text-right font-medium">Prix</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bordure">
                    {analyse.lignes.slice(0, 50).map((l, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 text-texte-secondaire">{l.categorie}</td>
                        <td className="px-3 py-1.5 text-encre">{l.nom}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formaterPrix(l.prix, etablissement.devise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modale>
  );
}
