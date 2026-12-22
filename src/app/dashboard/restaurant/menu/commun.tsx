"use client";

import { useRouter } from "next/navigation";
import { UtensilsCrossed } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { CLASSES_CHAMP } from "@/components/ui";
import type { Etablissement, StatutVente } from "@/lib/restaurant/menu-commun";

// Briques communes des écrans du menu : envoi d'une photo (URL signée puis
// recadrage carré côté serveur), vignette, bouton « Rupture » pensé pour une
// tablette en plein service, sélecteur d'établissement.

type Preparation = { bucket: string; envois: { chemin: string; jeton: string }[] };

// Envoie des fichiers au dossier temporaire du compte ; renvoie leurs chemins.
export async function envoyerFichiersTemporaires(fichiers: File[]): Promise<{ chemins: string[] } | { erreur: string }> {
  const prep = await ecrireDashboard<Preparation>("restaurant.photos.preparer", {
    fichiers: fichiers.map((f) => ({ typeMime: f.type, taille: f.size })),
  });
  if (!prep.ok) return { erreur: prep.error };
  const supabase = createClient();
  for (const [i, f] of fichiers.entries()) {
    const e = prep.data.envois[i];
    const { error } = await supabase.storage.from(prep.data.bucket).uploadToSignedUrl(e.chemin, e.jeton, f, { contentType: f.type });
    if (error) return { erreur: "L'envoi d'une photo a échoué. Réessayez." };
  }
  return { chemins: prep.data.envois.map((e) => e.chemin) };
}

export async function envoyerPhoto(fichier: File, cible: "produit" | "formule", id: string): Promise<{ url: string | null } | { erreur: string }> {
  const envoi = await envoyerFichiersTemporaires([fichier]);
  if ("erreur" in envoi) return envoi;
  const r = await ecrireDashboard<{ url: string | null }>("restaurant.photo.attribuer", { cible, id, chemin: envoi.chemins[0] });
  return r.ok ? { url: r.data.url } : { erreur: r.error };
}

export function Vignette({ url, nom, taille = "h-12 w-12" }: { url: string | null | undefined; nom: string; taille?: string }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className={`${taille} shrink-0 rounded-lg border border-bordure object-cover`} />;
  }
  return (
    <span className={`${taille} flex shrink-0 items-center justify-center rounded-lg border border-dashed border-bordure-forte bg-brume text-gris`} aria-label={`${nom} : sans photo`}>
      <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}

// Bouton « Rupture » / « Remettre en vente » : grande cible (44 px), un seul
// clic, état visible de loin.
export function BoutonRupture({ statut, occupe, onChanger, nom }: { statut: StatutVente; occupe: boolean; onChanger: (s: StatutVente) => void; nom: string }) {
  if (statut === "masque") {
    return (
      <button
        type="button"
        disabled={occupe}
        onClick={() => onChanger("en_vente")}
        className="min-h-11 shrink-0 rounded-lg border border-bordure-forte bg-carte px-3 text-sm font-medium text-texte-secondaire hover:bg-brume disabled:opacity-50"
        aria-label={`Afficher ${nom} et le remettre en vente`}
      >
        Afficher
      </button>
    );
  }
  const enRupture = statut === "rupture";
  return (
    <button
      type="button"
      disabled={occupe}
      aria-pressed={enRupture}
      onClick={() => onChanger(enRupture ? "en_vente" : "rupture")}
      className={`min-h-11 w-[8.5rem] shrink-0 rounded-lg border px-3 text-sm font-semibold transition-colors disabled:opacity-50 ${
        enRupture ? "border-attention bg-attention-pastel text-attention-pastel-texte hover:bg-attention-pastel/70" : "border-bordure-forte bg-carte text-encre hover:bg-brume"
      }`}
      aria-label={enRupture ? `Remettre ${nom} en vente` : `Marquer ${nom} en rupture`}
    >
      {enRupture ? "Remettre en vente" : "Rupture"}
    </button>
  );
}

export function SelecteurEtablissement({ etablissements, courant, chemin }: { etablissements: Etablissement[]; courant: string; chemin: string }) {
  const router = useRouter();
  if (etablissements.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm text-texte-secondaire">
      <span className="shrink-0">Établissement</span>
      <select
        value={courant}
        onChange={(e) => router.push(`${chemin}${chemin.includes("?") ? "&" : "?"}e=${e.target.value}`)}
        className={`${CLASSES_CHAMP} h-11 w-auto min-w-48 lg:h-10`}
      >
        {etablissements.map((e) => (
          <option key={e.id} value={e.id}>
            {e.nom}
          </option>
        ))}
      </select>
    </label>
  );
}

// Téléchargement d'un texte (CSV) depuis le navigateur.
export function telecharger(contenu: string, nom: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([contenu], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Normalisation pour rapprocher un nom de fichier d'un nom de plat.
export function cle(t: string) {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
