"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Camera, Trash2 } from "lucide-react";
import { Bouton, Carte, CLASSES_CHAMP, EnTeteCarte, notifier, secoursDashboard, supprimerAvecAnnulation } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { LIMITES_CATALOGUE, TYPES_PHOTO, type Photo } from "@/lib/commerce/catalogue-commun";

type PhotoVue = Photo & { url: string | null };

// Photos du produit, enregistrées tout de suite : la première est la photo
// principale ; une photo peut être rattachée à une couleur ou une taille.
export function PhotosProduit({ produitId, initiales, valeurs }: { produitId: string; initiales: PhotoVue[]; valeurs: string[] }) {
  const router = useRouter();
  const entree = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState(initiales);
  const [avancement, setAvancement] = useState<string | null>(null);
  const corps = (l: PhotoVue[]) => ({ produitId, photos: l.map(({ chemin, valeur }) => ({ chemin, valeur })) });

  async function ajouter(liste: FileList | null) {
    const fichiers = [...(liste ?? [])];
    if (entree.current) entree.current.value = "";
    if (!fichiers.length) return;
    if (photos.length + fichiers.length > LIMITES_CATALOGUE.photos) return void notifier.erreur(`${LIMITES_CATALOGUE.photos} photos au plus par produit.`);
    const refuse = fichiers.find((f) => !TYPES_PHOTO[f.type] || f.size > LIMITES_CATALOGUE.octetsPhoto);
    if (refuse) return void notifier.erreur(`« ${refuse.name} » : photo JPEG, PNG ou WebP de 10 Mo au plus.`);
    setAvancement("Envoi…");
    const prep = await ecrireDashboard<{ bucket: string; envois: { chemin: string; jeton: string }[] }>("commerce.photos.preparer", { fichiers: fichiers.map((f) => ({ typeMime: f.type, taille: f.size })) });
    if (!prep.ok) {
      setAvancement(null);
      return void notifier.erreur(prep.error);
    }
    const stockage = createClient().storage.from(prep.data.bucket);
    let ajoutees = 0;
    for (const [i, f] of fichiers.entries()) {
      setAvancement(`Photo ${i + 1} sur ${fichiers.length}…`);
      const { chemin, jeton } = prep.data.envois[i];
      const { error } = await stockage.uploadToSignedUrl(chemin, jeton, f, { contentType: f.type });
      const r = error ? ({ ok: false, error: "L'envoi d'une photo a échoué. Réessayez." } as const) : await ecrireDashboard<PhotoVue>("commerce.photo.ajouter", { produitId, chemin });
      if (!r.ok) {
        notifier.erreur(r.error);
        break;
      }
      ajoutees++;
      setPhotos((l) => [...l, r.data]);
    }
    setAvancement(null);
    if (ajoutees) notifier.succes(ajoutees > 1 ? `${ajoutees} photos ajoutées` : "Photo ajoutée");
    router.refresh();
  }

  async function changer(l: PhotoVue[]) {
    const avant = photos;
    setPhotos(l);
    const r = await ecrireDashboard("commerce.photos.enregistrer", corps(l));
    if (r.ok) return router.refresh();
    setPhotos(avant);
    notifier.erreur(r.error);
  }

  function retirer(p: PhotoVue) {
    const reste = photos.filter((x) => x.chemin !== p.chemin);
    supprimerAvecAnnulation({
      message: "Photo retirée",
      masquer: () => setPhotos(reste),
      restaurer: () => setPhotos(photos),
      executer: () => ecrireDashboard("commerce.photos.enregistrer", corps(reste)),
      envoiDeSecours: secoursDashboard("commerce.photos.enregistrer", corps(reste)),
      apres: () => router.refresh(),
    });
  }

  const deplacer = (i: number, sens: number) => {
    const l = [...photos];
    const [x] = l.splice(i, 1);
    l.splice(i + sens, 0, x);
    void changer(l);
  };

  return (
    <Carte>
      <EnTeteCarte titre="Photos" description="La première est la photo principale. Elles sont enregistrées tout de suite." />
      <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {photos.map((p, i) => (
          <li key={p.chemin} className="min-w-0">
            {p.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.url} alt={`Photo ${i + 1}${p.valeur ? ` : ${p.valeur}` : ""}`} className="aspect-square w-full rounded-lg border border-bordure object-cover" />
            ) : (
              <span className="block aspect-square w-full rounded-lg border border-bordure bg-brume" />
            )}
            <div className="mt-1 flex justify-between">
              <Bouton variante="discret" className="!px-2" disabled={i === 0} onClick={() => deplacer(i, -1)} aria-label={`Avancer la photo ${i + 1}`}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </Bouton>
              <Bouton variante="discret" className="!px-2" onClick={() => retirer(p)} aria-label={`Retirer la photo ${i + 1}`}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Bouton>
              <Bouton variante="discret" className="!px-2" disabled={i === photos.length - 1} onClick={() => deplacer(i, 1)} aria-label={`Reculer la photo ${i + 1}`}>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Bouton>
            </div>
            {valeurs.length > 0 && (
              <select value={p.valeur ?? ""} onChange={(e) => changer(photos.map((x) => (x.chemin === p.chemin ? { ...x, valeur: e.target.value || null } : x)))} aria-label={`Variante de la photo ${i + 1}`} className={`${CLASSES_CHAMP} h-11 !px-2 lg:h-9`}>
                <option value="">Tout le produit</option>
                {valeurs.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            )}
          </li>
        ))}
        {photos.length < LIMITES_CATALOGUE.photos && (
          <li>
            <button type="button" disabled={!!avancement} onClick={() => entree.current?.click()} className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-bordure-forte bg-brume px-2 text-center text-sm text-texte-secondaire hover:text-encre disabled:opacity-60">
              <Camera className="h-5 w-5" aria-hidden="true" />
              {avancement ?? "Ajouter des photos"}
            </button>
          </li>
        )}
      </ul>
      <input ref={entree} type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => ajouter(e.target.files)} />
    </Carte>
  );
}
