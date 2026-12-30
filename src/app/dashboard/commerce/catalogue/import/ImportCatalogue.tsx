"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileSpreadsheet } from "lucide-react";
import { Bouton, Carte, CLASSES_CHAMP, EnTeteCarte, notifier, Pastille, useAction, useAvertissementSortie } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { formaterPrix, type Devise } from "@/lib/commandes/prix-commun";
import { CHAMPS_IMPORT, correspondanceAuto, csvModele, lireTableau, type RoleColonne } from "@/lib/commerce/import-commun";
import { lireFichierCatalogue } from "@/lib/commerce/lecture-fichier";
import type { ApercuImport } from "@/lib/commerce/catalogue";
import { telecharger } from "../../commun";

const pluriel = (n: number, un: string, plusieurs: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? plusieurs : un}`;

// Trois étapes : fichier, colonnes, aperçu. Le serveur refait toute l'analyse
// à la validation.
export function ImportCatalogue({ boutiqueId, devise }: { boutiqueId: string; devise: Devise }) {
  const router = useRouter();
  const entree = useRef<HTMLInputElement>(null);
  const [fichier, setFichier] = useState<{ nom: string; tableau: string[][] } | null>(null);
  const [roles, setRoles] = useState<RoleColonne[]>([]);
  const [apercu, setApercu] = useState<ApercuImport | null>(null);
  const [lecture, setLecture] = useState(false);
  const analyse = useAction();
  const validation = useAction();
  useAvertissementSortie(!!apercu && validation.etat !== "succes");

  async function choisir(f: File | undefined) {
    if (entree.current) entree.current.value = "";
    if (!f) return;
    setLecture(true);
    const r = await lireFichierCatalogue(f);
    setLecture(false);
    if ("erreur" in r) return void notifier.erreur(r.erreur);
    const t = lireTableau(r.tableau);
    if ("erreur" in t) return void notifier.erreur(t.erreur);
    const auto = correspondanceAuto(t.entete);
    setFichier({ nom: f.name, tableau: [t.entete, ...t.lignes] });
    setRoles(auto);
    setApercu(null);
  }

  async function verifier() {
    const r = await analyse.executer(() => ecrireDashboard<ApercuImport>("commerce.import.apercu", { boutiqueId, tableau: fichier!.tableau, roles }));
    if (r?.ok) setApercu(r.data);
  }

  async function valider() {
    const r = await validation.executer(() => ecrireDashboard<{ nouveaux: number; misAJour: number; ignores: number; stockLimite: number }>("commerce.import.valider", { boutiqueId, tableau: fichier!.tableau, roles }), {
      succes: (x) => (x.ok ? [x.data.nouveaux && pluriel(x.data.nouveaux, "produit ajouté", "produits ajoutés"), x.data.misAJour && pluriel(x.data.misAJour, "produit mis à jour", "produits mis à jour")].filter(Boolean).join(", ") : null),
    });
    if (!r?.ok) return;
    if (r.data.stockLimite) notifier.info(`${pluriel(r.data.stockLimite, "produit garde", "produits gardent")} le stock réservé par des commandes`);
    router.push(`/dashboard/commerce/catalogue?e=${boutiqueId}`);
    router.refresh();
  }

  const nbAxes = roles.filter((r) => r === "axe").length;
  const pret = roles.includes("nom") || roles.includes("sku");
  const nb = apercu ? apercu.nouveaux + apercu.misAJour : 0;

  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte titre="1. Votre fichier" description="Une ligne par variante (par exemple une ligne pour la robe rouge en M). Les lignes qui portent le même nom forment un seul produit." />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Bouton variante={fichier ? "secondaire" : "principal"} icone={<FileSpreadsheet className="h-4 w-4" aria-hidden="true" />} onClick={() => entree.current?.click()} etat={lecture ? "encours" : "repos"} libelleEncours="Lecture…">
            {fichier ? "Changer de fichier" : "Choisir un fichier"}
          </Bouton>
          <Bouton variante="discret" icone={<Download className="h-4 w-4" aria-hidden="true" />} onClick={() => telecharger(csvModele(devise), "modele-catalogue.csv")}>
            Télécharger un modèle
          </Bouton>
          <input ref={entree} type="file" accept=".xlsx,.csv,.txt" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => choisir(e.target.files?.[0])} />
        </div>
        {fichier && <p className="mt-3 break-words text-sm text-texte-secondaire">{`${fichier.nom} : ${pluriel(fichier.tableau.length - 1, "ligne", "lignes")}`}</p>}
        <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-texte-secondaire">
          <li>Un produit ou une référence déjà au catalogue est mis à jour ; une cellule vide ne change rien et rien n&apos;est supprimé.</li>
          <li>Un fichier avec seulement la référence et le stock suffit pour mettre à jour vos stocks.</li>
          <li>Avec Excel, seule la première feuille est lue. Les photos s&apos;ajoutent ensuite dans la fiche de chaque produit.</li>
        </ul>
      </Carte>

      {fichier && (
        <Carte>
          <EnTeteCarte titre="2. Vos colonnes" description="Vérifiez à quoi correspond chaque colonne de votre fichier." />
          <ul className="mt-4 divide-y divide-bordure rounded-lg border border-bordure">
            {fichier.tableau[0].map((h, i) => (
              <li key={i} className="grid gap-2 px-3 py-3 sm:grid-cols-2 sm:items-center">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-encre">{h || `Colonne ${i + 1}`}</span>
                  <span className="block truncate text-xs text-texte-secondaire">{fichier.tableau.slice(1).map((l) => l[i]).filter(Boolean).slice(0, 3).join(" · ") || "Vide"}</span>
                </span>
                <select
                  value={roles[i]}
                  aria-label={`Correspondance de la colonne ${h || i + 1}`}
                  onChange={(e) => {
                    setApercu(null);
                    setRoles(roles.map((r, k) => (k === i ? (e.target.value as RoleColonne) : r)));
                  }}
                  className={`${CLASSES_CHAMP} h-11 lg:h-10`}
                >
                  <option value="">Ne pas importer</option>
                  <option value="axe" disabled={nbAxes >= 3 && roles[i] !== "axe"}>
                    Caractéristique (taille, couleur…)
                  </option>
                  {CHAMPS_IMPORT.map((c) => (
                    <option key={c.code} value={c.code} disabled={roles.includes(c.code) && roles[i] !== c.code}>
                      {c.libelle}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Bouton onClick={verifier} disabled={!pret} variante={apercu ? "secondaire" : "principal"} etat={analyse.etat === "encours" ? "encours" : "repos"} libelleEncours="Vérification…">
              Voir l&apos;aperçu
            </Bouton>
            {!pret && <p className="text-sm text-texte-secondaire">Indiquez la colonne du produit ou de la référence.</p>}
          </div>
        </Carte>
      )}

      {apercu && (
        <Carte>
          <EnTeteCarte titre="3. Aperçu" />
          <div className="mt-3 flex flex-wrap gap-2">
            <Pastille ton="succes">{pluriel(apercu.nouveaux, "nouveau produit", "nouveaux produits")}</Pastille>
            <Pastille ton="info">{pluriel(apercu.misAJour, "produit mis à jour", "produits mis à jour")}</Pastille>
            <Pastille>{pluriel(apercu.variantes, "variante", "variantes")}</Pastille>
            {apercu.nbErreurs > 0 && <Pastille ton="erreur">{pluriel(apercu.nbErreurs, "erreur", "erreurs")}</Pastille>}
          </div>
          {apercu.rayonsCrees.length > 0 && <p className="mt-3 text-sm text-texte-secondaire">{`Rayons créés : ${apercu.rayonsCrees.join(", ")}.`}</p>}
          {apercu.sansStock > 0 && (
            <p className="mt-3 rounded-lg bg-attention-pastel px-3 py-2 text-sm text-attention-pastel-texte">
              {`${pluriel(apercu.sansStock, "nouveau produit n'a", "nouveaux produits n'ont")} pas de stock dans le fichier : le stock ne sera pas suivi et l'article sera toujours disponible. Vous pourrez l'activer dans sa fiche.`}
            </p>
          )}
          {apercu.nbErreurs > 0 && (
            <div className="mt-3 rounded-lg bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte">
              <p className="font-medium">Ces lignes ne seront pas importées :</p>
              <ul className="mt-1 max-h-60 space-y-1 overflow-y-auto">
                {apercu.erreurs.map((e, i) => (
                  <li key={i}>{`Ligne ${e.ligne} : ${e.message}`}</li>
                ))}
                {apercu.nbErreurs > apercu.erreurs.length && <li>{`… et ${apercu.nbErreurs - apercu.erreurs.length} autres.`}</li>}
              </ul>
            </div>
          )}
          {apercu.produits.length > 0 && (
            <ul className="mt-4 divide-y divide-bordure rounded-lg border border-bordure">
              {apercu.produits.map((p, i) => (
                <li key={i} className="flex items-start justify-between gap-3 px-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-encre">{p.nom}</span>
                    <span className="block text-xs text-texte-secondaire">{[p.rayon, p.axes, pluriel(p.variantes, "variante", "variantes")].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm tabular-nums text-encre">{formaterPrix(p.prix, devise)}</span>
                    <span className="text-xs text-texte-secondaire">{p.nouveau ? "Nouveau" : "Mise à jour"}</span>
                  </span>
                </li>
              ))}
              {nb > apercu.produits.length && <li className="px-3 py-2.5 text-sm text-texte-secondaire">{`… et ${pluriel(nb - apercu.produits.length, "autre produit", "autres produits")}.`}</li>}
            </ul>
          )}
          <div className="mt-4">
            <Bouton onClick={valider} disabled={nb === 0} etat={validation.etat} libelleEncours="Import…" libelleSucces="Importé">
              {nb === 0 ? "Rien à importer" : `Importer ${pluriel(nb, "produit", "produits")}`}
            </Bouton>
          </div>
        </Carte>
      )}
    </div>
  );
}
