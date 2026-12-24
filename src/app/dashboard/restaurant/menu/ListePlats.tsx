"use client";

import Link from "next/link";
import { useMemo, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Camera, Download, FileSpreadsheet, GripVertical, Lock, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherErreur, Bouton, BoutonLien, Carte, Champ, CLASSES_CHAMP, Modale, notifier, PageVide, Pastille, secoursDashboard, supprimerAvecAnnulation, useElementsMasques } from "@/components/ui";
import { formaterPrix, libelleMention, STATUTS_VENTE, type Categorie, type Produit, type StatutVente } from "@/lib/restaurant/menu-commun";
import type { MenuClient } from "../donnees";
import { BoutonRupture, telecharger, Vignette } from "./commun";
import { PhotosPlats } from "./PhotosPlats";
import { ImportCsv } from "./ImportCsv";

type Filtre = "tous" | "rupture" | "masque" | "sans_photo";

// Liste des plats par catégorie : recherche, filtres, glisser-déposer pour
// l'ordre (souris) ou flèches (mode « Réorganiser », tablette et téléphone),
// bouton « Rupture » en un clic.
export function ListePlats({ menu }: { menu: MenuClient }) {
  const router = useRouter();
  const e = menu.etablissement;
  const [tousProduits, setProduits] = useState(menu.produits);
  // Plats en cours de suppression (6 s pour annuler) : cachés de la liste.
  const masques = useElementsMasques();
  const produits = useMemo(() => tousProduits.filter((p) => !masques.has(p.id)), [tousProduits, masques]);
  const [categories, setCategories] = useState(() => [...menu.categories].sort((a, b) => a.position - b.position));
  const [recherche, setRecherche] = useState("");
  const [filtre, setFiltre] = useState<Filtre>("tous");
  const [reorganiser, setReorganiser] = useState(false);
  const [occupe, setOccupe] = useState<string | null>(null);
  const setErreur = afficherErreur;
  const [editionCategorie, setEditionCategorie] = useState<{ id?: string; nom: string; description: string } | null>(null);
  const [photos, setPhotos] = useState(false);
  const [csv, setCsv] = useState(false);
  const [glisse, setGlisse] = useState<{ type: "produit" | "categorie"; id: string } | null>(null);

  // Données du serveur rechargées (router.refresh) : on repart d'elles.
  const [source, setSource] = useState(menu);
  if (source !== menu) {
    setSource(menu);
    setProduits(menu.produits);
    setCategories([...menu.categories].sort((a, b) => a.position - b.position));
  }

  const compte = {
    tous: produits.length,
    rupture: produits.filter((p) => p.statut === "rupture").length,
    masque: produits.filter((p) => p.statut === "masque").length,
    sans_photo: produits.filter((p) => !p.photo_chemin).length,
  };
  const q = recherche.trim().toLowerCase();
  const filtres = q !== "" || filtre !== "tous";
  const visibles = useMemo(
    () =>
      produits.filter((p) => {
        if (filtre === "rupture" && p.statut !== "rupture") return false;
        if (filtre === "masque" && p.statut !== "masque") return false;
        if (filtre === "sans_photo" && p.photo_chemin) return false;
        return !q || p.nom.toLowerCase().includes(q) || (p.description ?? "").toLowerCase().includes(q);
      }),
    [produits, filtre, q]
  );

  async function changerStatut(p: Produit, statut: StatutVente) {
    setOccupe(p.id);
    setErreur(null);
    const avant = p.statut;
    setProduits((l) => l.map((x) => (x.id === p.id ? { ...x, statut } : x)));
    const r = await ecrireDashboard("restaurant.statut", { type: "produit", id: p.id, statut });
    setOccupe(null);
    if (!r.ok) {
      setProduits((l) => l.map((x) => (x.id === p.id ? { ...x, statut: avant } : x)));
      setErreur(r.error);
    }
  }

  async function enregistrerOrdreProduits(categorieId: string, ids: string[]) {
    const r = await ecrireDashboard("restaurant.produit.ordonner", { etablissementId: e.id, categorieId, ids });
    if (!r.ok) setErreur(r.error);
  }

  async function enregistrerOrdreCategories(ids: string[]) {
    const r = await ecrireDashboard("restaurant.categorie.ordonner", { etablissementId: e.id, ids });
    if (!r.ok) setErreur(r.error);
  }

  function deplacerProduit(categorieId: string, id: string, vers: string | number) {
    const liste = produits.filter((p) => p.categorie_id === categorieId).sort((a, b) => a.position - b.position);
    const de = liste.findIndex((p) => p.id === id);
    const a = typeof vers === "number" ? de + vers : liste.findIndex((p) => p.id === vers);
    if (de < 0 || a < 0 || a >= liste.length || de === a) return;
    const [x] = liste.splice(de, 1);
    liste.splice(a, 0, x);
    const positions = new Map(liste.map((p, i) => [p.id, i]));
    setProduits((l) => l.map((p) => (positions.has(p.id) ? { ...p, position: positions.get(p.id) as number } : p)));
    enregistrerOrdreProduits(categorieId, liste.map((p) => p.id));
  }

  function deplacerCategorie(id: string, vers: string | number) {
    const liste = [...categories];
    const de = liste.findIndex((c) => c.id === id);
    const a = typeof vers === "number" ? de + vers : liste.findIndex((c) => c.id === vers);
    if (de < 0 || a < 0 || a >= liste.length || de === a) return;
    const [x] = liste.splice(de, 1);
    liste.splice(a, 0, x);
    setCategories(liste.map((c, i) => ({ ...c, position: i })));
    enregistrerOrdreCategories(liste.map((c) => c.id));
  }

  function surDepot(ev: DragEvent, cible: { type: "produit" | "categorie"; id: string; categorieId?: string }) {
    ev.preventDefault();
    ev.stopPropagation();
    if (!glisse || glisse.type !== cible.type || glisse.id === cible.id) return setGlisse(null);
    if (cible.type === "categorie") deplacerCategorie(glisse.id, cible.id);
    else {
      const p = produits.find((x) => x.id === glisse.id);
      if (p && p.categorie_id === cible.categorieId) deplacerProduit(p.categorie_id, p.id, cible.id);
    }
    setGlisse(null);
  }

  async function enregistrerCategorie() {
    if (!editionCategorie) return;
    setOccupe("categorie");
    const r = await ecrireDashboard("restaurant.categorie.enregistrer", { etablissementId: e.id, ...editionCategorie });
    setOccupe(null);
    if (!r.ok) return setErreur(r.error);
    notifier.succes(editionCategorie.id ? "Catégorie modifiée" : "Catégorie ajoutée");
    setEditionCategorie(null);
    router.refresh();
  }

  // Catégorie (vide) retirée tout de suite, supprimée au bout de 6 s sauf « Annuler ».
  function supprimerCategorie(c: Categorie) {
    const avant = categories;
    supprimerAvecAnnulation({
      message: `Catégorie « ${c.nom} » supprimée`,
      masquer: () => setCategories((l) => l.filter((x) => x.id !== c.id)),
      restaurer: () => setCategories(avant),
      executer: () => ecrireDashboard("restaurant.categorie.supprimer", { etablissementId: e.id, id: c.id }),
      envoiDeSecours: secoursDashboard("restaurant.categorie.supprimer", { etablissementId: e.id, id: c.id }),
      apres: () => router.refresh(),
    });
  }

  async function exporter() {
    const r = await ecrireDashboard<{ csv: string }>("restaurant.csv.exporter", { etablissementId: e.id });
    if (!r.ok) return setErreur(r.error);
    telecharger(r.data.csv, `menu-${e.nom.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`);
  }

  // Menu importé de la caisse (HubRise) : catégories, plats et ordre gérés
  // par la caisse ; photos, ruptures et fiches restent accessibles.
  const caisse = menu.source === "hubrise";
  const glisserPermis = !filtres && !reorganiser && !caisse;

  if (categories.length === 0 && caisse) {
    return (
      <PageVide
        icone={<Lock className="h-6 w-6" aria-hidden="true" />}
        titre="Le menu arrive de votre caisse"
        aide="La première synchronisation avec HubRise est en cours ou n'a pas abouti. Suivez son état dans Réglages → Connexions."
        action={<BoutonLien href={`/dashboard/restaurant/reglages?vue=connexions&e=${e.id}`}>Voir la connexion</BoutonLien>}
      />
    );
  }

  if (categories.length === 0) {
    return (
      <>
        <PageVide
          icone={<FileSpreadsheet className="h-6 w-6" aria-hidden="true" />}
          titre="Votre menu est vide"
          aide="Importez votre menu actuel depuis une photo ou un PDF : l'IA prépare un brouillon que vous vérifiez avant de valider. Vous pouvez aussi créer vos catégories une par une."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <BoutonLien href={`/dashboard/restaurant/menu/import?e=${e.id}`}>Importer depuis une photo ou un PDF</BoutonLien>
              <Bouton variante="secondaire" onClick={() => setEditionCategorie({ nom: "", description: "" })}>
                Créer une catégorie
              </Bouton>
              <Bouton variante="secondaire" onClick={() => setCsv(true)}>
                Importer un CSV
              </Bouton>
            </div>
          }
        />
        {modales()}
      </>
    );
  }

  function modales() {
    return (
      <>
        <Modale
          ouvert={!!editionCategorie}
          titre={editionCategorie?.id ? "Modifier la catégorie" : "Nouvelle catégorie"}
          onFermer={() => setEditionCategorie(null)}
          actions={
            <>
              <Bouton variante="secondaire" onClick={() => setEditionCategorie(null)}>
                Annuler
              </Bouton>
              <Bouton onClick={enregistrerCategorie} disabled={!editionCategorie?.nom.trim()} etat={occupe === "categorie" ? "encours" : "repos"}>
                Enregistrer
              </Bouton>
            </>
          }
        >
          {editionCategorie && (
            <div className="space-y-4">
              <Champ label="Nom" value={editionCategorie.nom} maxLength={60} placeholder="Entrées, Plats, Desserts, Boissons…" onChange={(ev) => setEditionCategorie({ ...editionCategorie, nom: ev.target.value })} className="[&_input]:h-11 lg:[&_input]:h-10" />
              <Champ label="Description (facultatif)" value={editionCategorie.description} maxLength={300} onChange={(ev) => setEditionCategorie({ ...editionCategorie, description: ev.target.value })} className="[&_input]:h-11 lg:[&_input]:h-10" />
            </div>
          )}
        </Modale>
        {photos && <PhotosPlats menu={menu} onFermer={() => setPhotos(false)} />}
        {csv && <ImportCsv etablissement={e} onFermer={() => setCsv(false)} />}
      </>
    );
  }

  return (
    <div className="space-y-4">
      {caisse && (
        <p className="flex items-start gap-2 rounded-lg border border-bordure bg-carte p-3 text-sm text-encre">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden="true" />
          <span>
            Menu géré par votre caisse (HubRise) : noms, prix, catégories et options se modifient dans la caisse et se mettent à jour ici automatiquement. Vous gardez la main sur les photos, les ruptures, les mentions et les suggestions.{" "}
            <Link href={`/dashboard/restaurant/reglages?vue=connexions&e=${e.id}`} className="font-medium text-bleu-texte underline-offset-2 hover:underline">
              Synchronisation
            </Link>
          </span>
        </p>
      )}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative lg:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gris" aria-hidden="true" />
          <input
            type="search"
            value={recherche}
            onChange={(ev) => setRecherche(ev.target.value)}
            placeholder="Rechercher un plat"
            aria-label="Rechercher un plat"
            className={`${CLASSES_CHAMP} h-11 pl-9 lg:h-10`}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {!caisse && (
            <Bouton variante="secondaire" taille="petit" icone={<Plus className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => setEditionCategorie({ nom: "", description: "" })}>
              Catégorie
            </Bouton>
          )}
          <Bouton variante="secondaire" taille="petit" icone={<Camera className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => setPhotos(true)}>
            Photos des plats
          </Bouton>
          {!caisse && (
            <Bouton variante="secondaire" taille="petit" icone={<FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => setCsv(true)}>
              Importer un CSV
            </Bouton>
          )}
          <Bouton variante="secondaire" taille="petit" icone={<Download className="h-3.5 w-3.5" aria-hidden="true" />} onClick={exporter}>
            Exporter
          </Bouton>
          {!caisse && (
            <Bouton variante={reorganiser ? "principal" : "secondaire"} taille="petit" aria-pressed={reorganiser} onClick={() => setReorganiser(!reorganiser)} disabled={filtres}>
              {reorganiser ? "Terminer" : "Réorganiser"}
            </Bouton>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer les plats">
        {(
          [
            ["tous", "Tous"],
            ["rupture", "En rupture"],
            ["masque", "Masqués"],
            ["sans_photo", "Sans photo"],
          ] as [Filtre, string][]
        ).map(([f, label]) => (
          <button
            key={f}
            type="button"
            aria-pressed={filtre === f}
            onClick={() => setFiltre(f)}
            className={`min-h-9 rounded-full border px-3 text-sm transition-colors ${filtre === f ? "border-encre bg-encre text-white" : "border-bordure-forte bg-carte text-encre hover:bg-brume"}`}
          >
            {label} <span className={filtre === f ? "text-white/70" : "text-texte-secondaire"}>{compte[f]}</span>
          </button>
        ))}
      </div>

      {glisserPermis && <p className="hidden text-xs text-texte-secondaire lg:block">Glissez les poignées pour changer l&apos;ordre des catégories et des plats.</p>}

      {categories.map((c, ic) => {
        const plats = visibles.filter((p) => p.categorie_id === c.id).sort((a, b) => a.position - b.position);
        if (filtres && plats.length === 0) return null;
        const total = produits.filter((p) => p.categorie_id === c.id).length;
        return (
          <Carte key={c.id} padding={false} className={glisse?.type === "categorie" && glisse.id === c.id ? "opacity-50" : ""}>
            <section
              aria-labelledby={`cat-${c.id}`}
              onDragOver={(ev) => glisse?.type === "categorie" && ev.preventDefault()}
              onDrop={(ev) => surDepot(ev, { type: "categorie", id: c.id })}
            >
              <header className="flex items-center gap-2 border-b border-bordure px-3 py-2.5 sm:px-4">
                {glisserPermis && (
                  <span
                    draggable
                    onDragStart={(ev) => {
                      ev.dataTransfer.effectAllowed = "move";
                      setGlisse({ type: "categorie", id: c.id });
                    }}
                    onDragEnd={() => setGlisse(null)}
                    className="hidden cursor-grab text-gris hover:text-encre lg:block"
                    aria-hidden="true"
                    title="Glisser pour déplacer la catégorie"
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>
                )}
                {reorganiser && (
                  <span className="flex gap-1">
                    <Bouton variante="discret" taille="petit" aria-label={`Monter ${c.nom}`} disabled={ic === 0} onClick={() => deplacerCategorie(c.id, -1)} className="!px-2">
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Bouton>
                    <Bouton variante="discret" taille="petit" aria-label={`Descendre ${c.nom}`} disabled={ic === categories.length - 1} onClick={() => deplacerCategorie(c.id, 1)} className="!px-2">
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Bouton>
                  </span>
                )}
                <h2 id={`cat-${c.id}`} className="min-w-0 flex-1 truncate font-display text-base font-semibold text-encre">
                  {c.nom} <span className="ml-1 text-sm font-normal text-texte-secondaire">{total}</span>
                </h2>
                {!caisse && (<>
                <BoutonLien href={`/dashboard/restaurant/menu/plat/nouveau?e=${e.id}&categorie=${c.id}`} variante="discret" taille="petit" icone={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}>
                  <span className="hidden sm:inline">Ajouter un plat</span>
                  <span className="sm:hidden">Plat</span>
                </BoutonLien>
                <Bouton variante="discret" taille="petit" aria-label={`Renommer ${c.nom}`} onClick={() => setEditionCategorie({ id: c.id, nom: c.nom, description: c.description ?? "" })} className="!px-2">
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </Bouton>
                <Bouton variante="discret" taille="petit" aria-label={`Supprimer ${c.nom}`} onClick={() => (tousProduits.some((p) => p.categorie_id === c.id) ? notifier.erreur(`« ${c.nom} » contient encore des plats : déplacez-les ou supprimez-les d'abord.`) : supprimerCategorie(c))} className="!px-2">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Bouton>
                </>)}
              </header>
              {plats.length === 0 ? (
                <p className="px-4 py-5 text-sm text-texte-secondaire">Aucun plat dans cette catégorie.</p>
              ) : (
                <ul className="divide-y divide-bordure">
                  {plats.map((p, ip) => {
                    const statut = STATUTS_VENTE.find((s) => s.code === p.statut);
                    return (
                      <li
                        key={p.id}
                        onDragOver={(ev) => glisse?.type === "produit" && ev.preventDefault()}
                        onDrop={(ev) => surDepot(ev, { type: "produit", id: p.id, categorieId: c.id })}
                        className={`flex items-center gap-3 px-3 py-2.5 sm:px-4 ${glisse?.id === p.id ? "opacity-50" : ""} ${p.statut === "masque" ? "bg-brume/60" : ""}`}
                      >
                        {glisserPermis && (
                          <span
                            draggable
                            onDragStart={(ev) => {
                              ev.dataTransfer.effectAllowed = "move";
                              setGlisse({ type: "produit", id: p.id });
                            }}
                            onDragEnd={() => setGlisse(null)}
                            className="hidden cursor-grab text-gris hover:text-encre lg:block"
                            aria-hidden="true"
                            title="Glisser pour déplacer le plat"
                          >
                            <GripVertical className="h-4 w-4" />
                          </span>
                        )}
                        {reorganiser && (
                          <span className="flex flex-col">
                            <button type="button" className="rounded p-1 text-texte-secondaire hover:bg-brume disabled:opacity-30" aria-label={`Monter ${p.nom}`} disabled={ip === 0} onClick={() => deplacerProduit(c.id, p.id, -1)}>
                              <ArrowUp className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button type="button" className="rounded p-1 text-texte-secondaire hover:bg-brume disabled:opacity-30" aria-label={`Descendre ${p.nom}`} disabled={ip === plats.length - 1} onClick={() => deplacerProduit(c.id, p.id, 1)}>
                              <ArrowDown className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </span>
                        )}
                        <Link href={`/dashboard/restaurant/menu/plat/${p.id}?e=${e.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-bleu/40">
                          <Vignette url={p.photo_chemin ? menu.photos[p.photo_chemin] : null} nom={p.nom} />
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate font-medium ${p.statut === "en_vente" ? "text-encre" : "text-texte-secondaire"}`}>{p.nom}</span>
                            <span className="block truncate text-xs text-texte-secondaire">
                              {[p.mentions.map(libelleMention).join(" · "), p.description].filter(Boolean).join(" — ") || "Sans description"}
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="flex items-center justify-end gap-1 text-sm font-semibold text-encre tabular-nums">
                              {caisse && (p.geres_par_caisse ?? []).includes("prix") && <Lock className="h-3 w-3 text-texte-secondaire" aria-label="Prix géré par votre caisse" />}
                              {formaterPrix(p.prix, e.devise)}
                            </span>
                            {p.statut !== "en_vente" && statut && (
                              <Pastille ton={statut.ton} className="mt-1">
                                {statut.libelle}
                              </Pastille>
                            )}
                          </span>
                        </Link>
                        {!reorganiser && <BoutonRupture statut={p.statut} occupe={occupe === p.id} onChanger={(s) => changerStatut(p, s)} nom={p.nom} />}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </Carte>
        );
      })}
      {filtres && visibles.length === 0 && <p className="py-8 text-center text-sm text-texte-secondaire">Aucun plat ne correspond à ces critères.</p>}
      {modales()}
    </div>
  );
}
