"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, X } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, CLASSES_CHAMP, Modale } from "@/components/ui";
import { LIMITES_MENU } from "@/lib/restaurant/menu-commun";
import type { MenuClient } from "../donnees";
import { cle, envoyerFichiersTemporaires } from "./commun";

type Ligne = { id: string; fichier: File; apercu: string; produitId: string };

// Photos des plats : import multiple, chaque photo rapprochée d'un plat
// d'après le nom du fichier (modifiable), recadrage carré côté serveur
// (sujet principal conservé).
export function PhotosPlats({ menu, onFermer }: { menu: MenuClient; onFermer: () => void }) {
  const router = useRouter();
  const entree = useRef<HTMLInputElement>(null);
  const [lignes, setLignes] = useState<Ligne[]>([]);
  const [occupe, setOccupe] = useState(false);
  const [avancement, setAvancement] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const plats = [...menu.produits].sort((a, b) => a.nom.localeCompare(b.nom, "fr"));

  useEffect(() => () => lignes.forEach((l) => URL.revokeObjectURL(l.apercu)), [lignes]);

  function ajouter(fichiers: FileList | null) {
    if (!fichiers) return;
    setErreur(null);
    const nouvelles: Ligne[] = [];
    for (const f of Array.from(fichiers)) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) {
        setErreur("Photos JPEG, PNG ou WebP seulement.");
        continue;
      }
      if (f.size > LIMITES_MENU.octetsPhoto) {
        setErreur(`« ${f.name} » dépasse 10 Mo.`);
        continue;
      }
      const nomFichier = cle(f.name.replace(/\.[a-z0-9]+$/i, ""));
      const devine = plats.find((p) => cle(p.nom) === nomFichier) ?? plats.find((p) => nomFichier.includes(cle(p.nom)) || cle(p.nom).includes(nomFichier));
      nouvelles.push({ id: crypto.randomUUID(), fichier: f, apercu: URL.createObjectURL(f), produitId: devine?.id ?? "" });
    }
    setLignes((l) => [...l, ...nouvelles].slice(0, LIMITES_MENU.photosParEnvoi));
  }

  async function enregistrer() {
    const retenues = lignes.filter((l) => l.produitId);
    if (!retenues.length) return setErreur("Choisissez le plat de chaque photo.");
    setOccupe(true);
    setErreur(null);
    setAvancement("Envoi des photos…");
    const envoi = await envoyerFichiersTemporaires(retenues.map((l) => l.fichier));
    if ("erreur" in envoi) {
      setOccupe(false);
      setAvancement(null);
      return setErreur(envoi.erreur);
    }
    for (const [i, l] of retenues.entries()) {
      setAvancement(`Recadrage ${i + 1} / ${retenues.length}…`);
      const r = await ecrireDashboard("restaurant.photo.attribuer", { cible: "produit", id: l.produitId, chemin: envoi.chemins[i] });
      if (!r.ok) {
        setOccupe(false);
        setAvancement(null);
        return setErreur(`${l.fichier.name} : ${r.error}`);
      }
    }
    setOccupe(false);
    router.refresh();
    onFermer();
  }

  const sansPlat = lignes.filter((l) => !l.produitId).length;

  return (
    <Modale
      ouvert
      largeur="lg"
      titre="Photos des plats"
      description="Ajoutez plusieurs photos d'un coup. Chaque photo est recadrée au carré (le plat reste au centre) et remplace la photo actuelle du plat choisi."
      onFermer={() => !occupe && onFermer()}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer} disabled={occupe}>
            Annuler
          </Bouton>
          <Bouton onClick={enregistrer} disabled={occupe || lignes.length === 0}>
            {avancement ?? `Enregistrer ${lignes.length - sansPlat || ""} photo${lignes.length - sansPlat > 1 ? "s" : ""}`}
          </Bouton>
        </>
      }
    >
      <div className="space-y-4">
        <input ref={entree} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(ev) => ajouter(ev.target.files)} />
        <button
          type="button"
          onClick={() => entree.current?.click()}
          disabled={occupe}
          className="flex w-full flex-col items-center gap-1 rounded-xl border border-dashed border-bordure-forte bg-brume px-4 py-6 text-sm text-texte-secondaire hover:border-gris"
        >
          <ImagePlus className="h-5 w-5 text-encre" aria-hidden="true" />
          <span className="font-medium text-encre">Choisir des photos</span>
          <span>JPEG, PNG ou WebP · 10 Mo par photo · {LIMITES_MENU.photosParEnvoi} à la fois. Nommez vos fichiers comme vos plats pour les rapprocher automatiquement.</span>
        </button>
        {erreur && <p role="alert" className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
        {lignes.length > 0 && (
          <ul className="grid gap-3 sm:grid-cols-2">
            {lignes.map((l) => (
              <li key={l.id} className="flex items-center gap-3 rounded-lg border border-bordure p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={l.apercu} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-texte-secondaire">{l.fichier.name}</p>
                  <select
                    aria-label={`Plat de la photo ${l.fichier.name}`}
                    value={l.produitId}
                    onChange={(ev) => setLignes((x) => x.map((y) => (y.id === l.id ? { ...y, produitId: ev.target.value } : y)))}
                    className={`${CLASSES_CHAMP} mt-1 h-10 ${l.produitId ? "" : "border-attention"}`}
                  >
                    <option value="">Choisir le plat…</option>
                    {plats.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nom}
                        {p.photo_chemin ? " (a déjà une photo)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="button" className="rounded p-1.5 text-texte-secondaire hover:bg-brume" aria-label={`Retirer ${l.fichier.name}`} onClick={() => setLignes((x) => x.filter((y) => y.id !== l.id))}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {sansPlat > 0 && <p className="text-xs text-attention-pastel-texte">{sansPlat} photo{sansPlat > 1 ? "s" : ""} sans plat : elle{sansPlat > 1 ? "s" : ""} ne sera{sansPlat > 1 ? "ont" : ""} pas enregistrée{sansPlat > 1 ? "s" : ""}.</p>}
      </div>
    </Modale>
  );
}
