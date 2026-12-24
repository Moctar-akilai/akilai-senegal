"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ChevronLeft, FileText, ImagePlus, Loader2, Plus, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, BoutonLien, Carte, CLASSES_CHAMP, EnTeteCarte, EnTetePage, Modale, notifier, Pastille } from "@/components/ui";
import type { ReactNode } from "react";
import { formaterPrix, lirePrix, LIMITES_MENU, produitsSansPrix, resumeBrouillon, type BrouillonMenu, type Etablissement } from "@/lib/restaurant/menu-commun";

export type ImportVue = {
  id: string;
  statut: "en_attente" | "en_cours" | "pret" | "erreur" | "valide" | "abandonne";
  erreur: string | null;
  nbPages: number | null;
  brouillon: BrouillonMenu | null;
};

const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const CHAMP = `${CLASSES_CHAMP} h-10`;

// Prix tel que saisi dans la relecture (texte) ; converti à la validation.
type ProduitEdition = { nom: string; description: string; prix: string; options: string[]; inclure: boolean };
type Edition = { categories: { nom: string; produits: ProduitEdition[] }[]; groupes: BrouillonMenu["groupes"]; remarques: string[] };

function versEdition(b: BrouillonMenu): Edition {
  return {
    ...b,
    categories: b.categories.map((c) => ({ nom: c.nom, produits: c.produits.map((p) => ({ ...p, description: p.description ?? "", prix: p.prix === null ? "" : String(p.prix).replace(".", ",") })) })),
  };
}

function versBrouillon(e: Edition, devise: Etablissement["devise"]): BrouillonMenu {
  return {
    ...e,
    categories: e.categories.map((c) => ({ nom: c.nom, produits: c.produits.map((p) => ({ ...p, description: p.description.trim() || null, prix: p.prix.trim() === "" ? null : lirePrix(p.prix, devise) })) })),
  };
}

export function ImportMenu({ etablissement, importVue, creditsParPage, mode }: { etablissement: Etablissement; importVue: ImportVue | null; creditsParPage: number; mode: string }) {
  const router = useRouter();
  const e = etablissement;
  const entree = useRef<HTMLInputElement>(null);
  const [fichiers, setFichiers] = useState<File[]>([]);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<Edition | null>(importVue?.brouillon ? versEdition(importVue.brouillon) : null);
  const [source, setSource] = useState(importVue);
  if (source !== importVue) {
    setSource(importVue);
    setEdition(importVue?.brouillon ? versEdition(importVue.brouillon) : null);
  }

  // Lecture en cours : on relit l'état toutes les 3 s.
  const enCours = importVue?.statut === "en_cours" || importVue?.statut === "en_attente";
  useEffect(() => {
    if (!enCours) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [enCours, router]);

  function ajouter(liste: FileList | null) {
    if (!liste) return;
    setErreur(null);
    const nouveaux = Array.from(liste).filter((f) => TYPES.includes(f.type));
    if (nouveaux.length < liste.length) setErreur("Photos JPEG, PNG, WebP ou PDF seulement.");
    if (nouveaux.some((f) => f.size > LIMITES_MENU.octetsImport)) return setErreur("Un fichier dépasse 10 Mo.");
    const tous = [...fichiers, ...nouveaux];
    if (tous.some((f) => f.type === "application/pdf") && tous.length > 1) return setErreur("Importez un seul PDF, ou jusqu'à 10 photos.");
    setFichiers(tous.slice(0, LIMITES_MENU.fichiersImport));
  }

  async function lancer() {
    setOccupe("lancer");
    setErreur(null);
    const prep = await ecrireDashboard<{ id: string; bucket: string; envois: { chemin: string; jeton: string }[] }>("restaurant.import.preparer", {
      etablissementId: e.id,
      fichiers: fichiers.map((f) => ({ typeMime: f.type, taille: f.size, nom: f.name })),
    });
    if (!prep.ok) {
      setOccupe(null);
      return setErreur(prep.error);
    }
    const supabase = createClient();
    for (const [i, f] of fichiers.entries()) {
      const { error } = await supabase.storage.from(prep.data.bucket).uploadToSignedUrl(prep.data.envois[i].chemin, prep.data.envois[i].jeton, f, { contentType: f.type });
      if (error) {
        setOccupe(null);
        return setErreur("L'envoi d'un fichier a échoué. Réessayez.");
      }
    }
    const r = await ecrireDashboard("restaurant.import.lancer", { id: prep.data.id });
    setOccupe(null);
    if (!r.ok) return setErreur(r.error);
    router.replace(`/dashboard/restaurant/menu/import?e=${e.id}&id=${prep.data.id}`);
  }

  async function action(nom: "enregistrer" | "valider" | "abandonner") {
    if (!importVue) return;
    setOccupe(nom);
    setErreur(null);
    const brouillon = edition ? versBrouillon(edition, e.devise) : undefined;
    const r = await ecrireDashboard<{ ajoutes: number }>(`restaurant.import.${nom}`, { id: importVue.id, ...(nom !== "abandonner" ? { brouillon } : {}) });
    setOccupe(null);
    if (!r.ok) return setErreur(r.error);
    if (nom === "enregistrer") notifier.succes("Brouillon d'import enregistré");
    else if (nom === "valider") notifier.succes(r.data?.ajoutes ? `Menu importé : ${r.data.ajoutes} plat${r.data.ajoutes > 1 ? "s" : ""} ajouté${r.data.ajoutes > 1 ? "s" : ""}` : "Menu importé");
    else notifier.info("Brouillon d'import supprimé");
    if (nom === "abandonner") router.replace(`/dashboard/restaurant/menu/import?e=${e.id}`);
    else router.refresh();
  }

  const majProduit = (ci: number, pi: number, p: Partial<ProduitEdition>) =>
    edition && setEdition({ ...edition, categories: edition.categories.map((c, i) => (i === ci ? { ...c, produits: c.produits.map((x, j) => (j === pi ? { ...x, ...p } : x)) } : c)) });

  // Brouillon d'import en cours (lecture, relecture ou erreur) : « Annuler »
  // demande s'il faut le garder ou le supprimer.
  const brouillonEnCours = !!importVue && importVue.statut !== "valide" && importVue.statut !== "abandonne";
  const retourMenu = `/dashboard/restaurant/menu?e=${e.id}`;
  const [confirmation, setConfirmation] = useState(false);

  async function quitter(garder: boolean) {
    if (!importVue) return router.push(retourMenu);
    setOccupe(garder ? "garder" : "supprimer");
    setErreur(null);
    const r = garder
      ? importVue.statut === "pret" && edition
        ? await ecrireDashboard("restaurant.import.enregistrer", { id: importVue.id, brouillon: versBrouillon(edition, e.devise) })
        : ({ ok: true } as const)
      : await ecrireDashboard("restaurant.import.abandonner", { id: importVue.id });
    setOccupe(null);
    if (!r.ok) {
      setConfirmation(false);
      return setErreur(r.error);
    }
    notifier[garder ? "succes" : "info"](garder ? "Brouillon d'import gardé : vous pourrez le reprendre plus tard" : "Brouillon d'import supprimé");
    router.push(retourMenu);
  }

  const cadre = (contenu: ReactNode) => (
    <>
      <nav aria-label="Fil d'Ariane" className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <BoutonLien href={retourMenu} variante="discret" taille="petit" icone={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}>
          Retour au menu
        </BoutonLien>
        <Bouton variante="secondaire" taille="petit" onClick={() => (brouillonEnCours ? setConfirmation(true) : router.push(retourMenu))} disabled={!!occupe}>
          Annuler
        </Bouton>
      </nav>
      <EnTetePage
        titre="Importer un menu"
        description="Prenez en photo votre menu (ou importez-le en PDF). L'IA prépare un brouillon : vous vérifiez chaque plat et chaque prix avant de valider."
      />
      {contenu}
      <Modale
        ouvert={confirmation}
        onFermer={() => setConfirmation(false)}
        titre="Quitter l'import ?"
        description="Un brouillon d'import est en cours. Vous pouvez le garder pour le reprendre plus tard ici, ou le supprimer. Rien n'a été ajouté à votre menu."
        actions={
          <>
            <Bouton variante="discret" onClick={() => setConfirmation(false)} disabled={!!occupe}>
              Continuer l&apos;import
            </Bouton>
            <Bouton variante="danger" onClick={() => quitter(false)} disabled={!!occupe}>
              {occupe === "supprimer" ? "Suppression…" : "Supprimer le brouillon"}
            </Bouton>
            <Bouton onClick={() => quitter(true)} disabled={!!occupe}>
              {occupe === "garder" ? "Enregistrement…" : "Garder le brouillon"}
            </Bouton>
          </>
        }
      />
    </>
  );

  // --- Lecture en cours / erreur / validé -------------------------------------
  if (importVue && enCours) {
    return cadre(
      <Carte>
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-bleu" aria-hidden="true" />
          <p className="font-display text-lg font-semibold text-encre">Lecture de votre menu…</p>
          <p className="max-w-md text-sm text-texte-secondaire">Comptez de 20 secondes à une minute selon le nombre de pages. Vous pouvez quitter cette page : le brouillon vous attendra ici.</p>
        </div>
      </Carte>
    );
  }
  if (importVue?.statut === "valide") {
    return cadre(
      <Carte>
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <CheckCircle2 className="h-8 w-8 text-succes" aria-hidden="true" />
          <p className="font-display text-lg font-semibold text-encre">Plats ajoutés à votre menu</p>
          <p className="max-w-md text-sm text-texte-secondaire">Ajoutez maintenant les photos, les allergènes et les options plat par plat.</p>
          <BoutonLien href={`/dashboard/restaurant/menu?e=${e.id}`}>Voir le menu</BoutonLien>
        </div>
      </Carte>
    );
  }

  // --- Relecture -------------------------------------------------------------
  if (importVue?.statut === "pret" && edition) {
    const brouillon = versBrouillon(edition, e.devise);
    const resume = resumeBrouillon(brouillon);
    const sansPrix = produitsSansPrix(brouillon);
    return cadre(
      <div className="space-y-5">
        <Carte>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-display text-lg font-semibold text-encre">Vérifiez le brouillon</p>
              <p className="text-sm text-texte-secondaire">
                {resume.produits} plat{resume.produits > 1 ? "s" : ""} retenu{resume.produits > 1 ? "s" : ""} dans {resume.categories} catégorie{resume.categories > 1 ? "s" : ""}
                {resume.groupes ? `, ${resume.groupes} groupe${resume.groupes > 1 ? "s" : ""} d'options` : ""}. Corrigez les noms et les prix, décochez ce qui ne doit pas être ajouté.
              </p>
            </div>
            {importVue.nbPages !== null && <Pastille ton="info">{importVue.nbPages} page{importVue.nbPages > 1 ? "s" : ""} lue{importVue.nbPages > 1 ? "s" : ""}</Pastille>}
          </div>
          {edition.remarques.length > 0 && (
            <ul className="mt-4 space-y-1 rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
              {edition.remarques.map((r) => (
                <li key={r} className="flex gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {r}
                </li>
              ))}
            </ul>
          )}
        </Carte>

        {edition.categories.map((c, ci) => (
          <Carte key={ci} padding={false}>
            <div className="border-b border-bordure px-4 py-3">
              <label className="sr-only" htmlFor={`cat-${ci}`}>
                Nom de la catégorie
              </label>
              <input
                id={`cat-${ci}`}
                value={c.nom}
                maxLength={60}
                onChange={(ev) => setEdition({ ...edition, categories: edition.categories.map((x, i) => (i === ci ? { ...x, nom: ev.target.value } : x)) })}
                className={`${CHAMP} font-display font-semibold sm:max-w-sm`}
              />
            </div>
            <ul className="divide-y divide-bordure">
              {c.produits.map((p, pi) => {
                const prixInvalide = p.inclure && (p.prix.trim() === "" || lirePrix(p.prix, e.devise) === null);
                return (
                  <li key={pi} className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.4fr)_8rem] md:items-start ${p.inclure ? "" : "bg-brume/60"}`}>
                    <input type="checkbox" checked={p.inclure} onChange={(ev) => majProduit(ci, pi, { inclure: ev.target.checked })} className="mt-3 h-4 w-4 accent-encre" aria-label={`Ajouter ${p.nom}`} />
                    <input value={p.nom} maxLength={80} aria-label="Nom du plat" onChange={(ev) => majProduit(ci, pi, { nom: ev.target.value })} disabled={!p.inclure} className={CHAMP} />
                    <input value={p.description} maxLength={500} placeholder="Description" aria-label={`Description de ${p.nom}`} onChange={(ev) => majProduit(ci, pi, { description: ev.target.value })} disabled={!p.inclure} className={`${CHAMP} col-start-2 md:col-start-auto`} />
                    <div className="col-start-2 md:col-start-auto">
                      <input
                        value={p.prix}
                        inputMode="decimal"
                        placeholder="Prix"
                        aria-label={`Prix de ${p.nom}`}
                        aria-invalid={prixInvalide}
                        onChange={(ev) => majProduit(ci, pi, { prix: ev.target.value })}
                        disabled={!p.inclure}
                        className={`${CHAMP} text-right tabular-nums`}
                      />
                      {prixInvalide && <p className="mt-1 text-xs text-erreur">Prix à vérifier</p>}
                    </div>
                    {p.options.length > 0 && (
                      <p className="col-start-2 text-xs text-texte-secondaire md:col-span-3">Options repérées : {p.options.join(", ")}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </Carte>
        ))}

        {edition.groupes.length > 0 && (
          <Carte>
            <EnTeteCarte titre="Options repérées" description="Créées comme groupes d'options et ajoutées aux plats concernés. Un groupe du même nom déjà existant est réutilisé." />
            <ul className="mt-3 space-y-2">
              {edition.groupes.map((g, gi) => (
                <li key={gi} className="flex items-start gap-3 rounded-lg border border-bordure p-3">
                  <input type="checkbox" checked={g.inclure} onChange={(ev) => setEdition({ ...edition, groupes: edition.groupes.map((x, i) => (i === gi ? { ...x, inclure: ev.target.checked } : x)) })} className="mt-1 h-4 w-4 accent-encre" aria-label={`Créer le groupe ${g.nom}`} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-encre">
                      {g.nom} <span className="font-normal text-texte-secondaire">· {g.choix === "multiple" ? "plusieurs choix" : "un seul choix"}</span>
                    </p>
                    <p className="text-xs text-texte-secondaire">{g.options.map((o) => (o.prix ? `${o.nom} (+${formaterPrix(o.prix, e.devise)})` : o.nom)).join(", ")}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Carte>
        )}

        <div className="sticky -bottom-5 z-20 -mx-4 border-t border-bordure bg-carte/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border sm:shadow-[var(--shadow-flottant)] lg:-bottom-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {(erreur || sansPrix.length > 0) && (
              <p role="alert" className="mr-auto text-sm font-medium text-erreur">
                {erreur ?? `${sansPrix.length} prix à vérifier avant de valider.`}
              </p>
            )}
            <Bouton variante="discret" onClick={() => action("abandonner")} disabled={!!occupe}>
              Abandonner
            </Bouton>
            <Bouton variante="secondaire" onClick={() => action("enregistrer")} disabled={!!occupe}>
              Enregistrer le brouillon
            </Bouton>
            <Bouton onClick={() => action("valider")} disabled={!!occupe || sansPrix.length > 0 || resume.produits === 0}>
              {occupe === "valider" ? "Ajout…" : `Valider et ajouter ${resume.produits} plat${resume.produits > 1 ? "s" : ""}`}
            </Bouton>
          </div>
        </div>
      </div>
    );
  }

  // --- Envoi des fichiers -------------------------------------------------------
  const pages = fichiers.length;
  const estPdf = fichiers.some((f) => f.type === "application/pdf");
  return cadre(
    <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
      <Carte>
        {importVue?.statut === "erreur" && (
          <p role="alert" className="mb-4 flex gap-2 rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {importVue.erreur ?? "La lecture a échoué."} Les crédits débités ont été rendus.
          </p>
        )}
        <input ref={entree} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple className="sr-only" onChange={(ev) => ajouter(ev.target.files)} />
        <button
          type="button"
          onClick={() => entree.current?.click()}
          className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-bordure-forte bg-brume px-4 py-10 text-sm text-texte-secondaire hover:border-gris"
        >
          <ImagePlus className="h-6 w-6 text-encre" aria-hidden="true" />
          <span className="font-medium text-encre">Choisir des photos ou un PDF</span>
          <span>Jusqu&apos;à 10 photos (une par page du menu) ou un PDF de 10 pages · 10 Mo par fichier</span>
        </button>
        {fichiers.length > 0 && (
          <ul className="mt-4 space-y-2">
            {fichiers.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-3 rounded-lg border border-bordure px-3 py-2 text-sm">
                {f.type === "application/pdf" ? <FileText className="h-4 w-4 text-texte-secondaire" aria-hidden="true" /> : <ImagePlus className="h-4 w-4 text-texte-secondaire" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate text-encre">{f.name}</span>
                <span className="text-xs text-texte-secondaire">{(f.size / 1024 / 1024).toFixed(1).replace(".", ",")} Mo</span>
                <button type="button" className="rounded p-1 text-texte-secondaire hover:bg-brume" aria-label={`Retirer ${f.name}`} onClick={() => setFichiers(fichiers.filter((_, j) => j !== i))}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {erreur && <p role="alert" className="mt-4 rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {fichiers.length > 0 && !estPdf && fichiers.length < 10 && (
            <Bouton variante="secondaire" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => entree.current?.click()}>
              Ajouter une page
            </Bouton>
          )}
          <Bouton onClick={lancer} disabled={fichiers.length === 0 || occupe === "lancer"}>
            {occupe === "lancer" ? "Envoi…" : "Lire le menu"}
          </Bouton>
        </div>
      </Carte>
      <aside className="space-y-4">
        <Carte>
          <EnTeteCarte titre="Coût" />
          <p className="mt-2 text-sm text-texte-secondaire">
            {creditsParPage > 0 ? (
              <>
                {String(creditsParPage).replace(".", ",")} crédit{creditsParPage > 1 ? "s" : ""} par photo ou page de PDF lue.
                {pages > 0 && !estPdf && (
                  <span className="mt-1 block font-medium text-encre">
                    Ici : {String(creditsParPage * pages).replace(".", ",")} crédits.
                  </span>
                )}
                {estPdf && <span className="mt-1 block">Le nombre de pages du PDF est compté à la lecture.</span>}
              </>
            ) : (
              "Aucun crédit n'est demandé pour l'instant."
            )}
          </p>
          {mode === "mesure" && <p className="mt-2 text-xs text-texte-secondaire">Les crédits sont comptés mais ne bloquent jamais l&apos;import. Ils sont rendus si la lecture échoue.</p>}
        </Carte>
        <Carte>
          <EnTeteCarte titre="Pour une bonne lecture" />
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-texte-secondaire">
            <li>Photo prise de face, bien éclairée, sans reflet.</li>
            <li>Une photo par page du menu.</li>
            <li>Les prix illisibles restent vides : vous les complétez avant de valider.</li>
          </ul>
        </Carte>
      </aside>
    </div>
  );
}
