"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Film, ImageIcon, Search, Trash2, Upload, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { FORMATS_IMAGE, LISTE_FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import type { MediaClient } from "../donnees";

// Bibliothèque de médias : import depuis le téléphone ou l'ordinateur,
// étiquettes, recherche et filtres, formats déclinés.

export const ETIQUETTES_SUGGEREES = ["produit", "ambiance", "promotion", "équipe", "coulisses", "événement"];

export function dureeLisible(s: number | null) {
  if (s === null) return "durée inconnue";
  const t = Math.round(s);
  return t < 60 ? `${t} s` : `${Math.floor(t / 60)} min ${String(t % 60).padStart(2, "0")} s`;
}

export function tailleLisible(o: number | null) {
  if (!o) return "";
  return o >= 1024 * 1024 ? `${(o / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(o / 1024))} Ko`;
}

type Envoi = { nom: string; etat: "envoi" | "preparation" | "termine" | "erreur"; message?: string };

export async function importerFichier(fichier: File, etiquettes: string[], suivi: (e: Envoi["etat"], message?: string) => void) {
  const prep = await ecrireDashboard<{ id: string; bucket: string; chemin: string; jeton: string }>("media.preparerImport", {
    typeMime: fichier.type,
    taille: fichier.size,
    nomFichier: fichier.name,
    etiquettes,
  });
  if (!prep.ok) return suivi("erreur", prep.error);
  const { error } = await createClient()
    .storage.from(prep.data.bucket)
    .uploadToSignedUrl(prep.data.chemin, prep.data.jeton, fichier, { contentType: fichier.type });
  if (error) return suivi("erreur", "L'envoi du fichier a échoué. Réessayez.");
  suivi("preparation");
  const fin = await ecrireDashboard("media.finaliserImport", { id: prep.data.id });
  if (!fin.ok) return suivi("erreur", fin.error);
  suivi("termine");
}

export function Vignette({ media, className = "" }: { media: MediaClient; className?: string }) {
  if (media.statut !== "pret") {
    return <div className={`flex items-center justify-center bg-bordure text-xs text-texte-secondaire ${className}`}>{media.statut === "erreur" ? "Erreur" : "…"}</div>;
  }
  if (media.type === "video") {
    return media.urls.original ? (
      <video src={`${media.urls.original}#t=0.5`} preload="metadata" muted playsInline className={`bg-encre object-cover ${className}`} />
    ) : (
      <div className={`flex items-center justify-center bg-encre text-blanc-casse ${className}`}>
        <Film className="h-6 w-6" aria-hidden="true" />
      </div>
    );
  }
  const url = media.urls["1:1"] ?? media.urls.original;
  // eslint-disable-next-line @next/next/no-img-element -- URL signée temporaire du stockage privé
  return url ? <img src={url} alt={media.nomFichier ?? "Photo"} className={`object-cover ${className}`} loading="lazy" /> : <div className={`bg-bordure ${className}`} />;
}

export function Mediatheque({ medias }: { medias: MediaClient[] }) {
  const router = useRouter();
  const selecteur = useRef<HTMLInputElement>(null);
  const [envois, setEnvois] = useState<Envoi[]>([]);
  const [etiquettesImport, setEtiquettesImport] = useState<string[]>([]);
  const [recherche, setRecherche] = useState("");
  const [type, setType] = useState<"tous" | "image" | "video">("tous");
  const [etiquette, setEtiquette] = useState<string | null>(null);
  const [ouvert, setOuvert] = useState<MediaClient | null>(null);

  const toutesEtiquettes = useMemo(() => [...new Set(medias.flatMap((m) => m.etiquettes))].sort(), [medias]);
  const filtres = medias.filter((m) => {
    if (type !== "tous" && m.type !== type) return false;
    if (etiquette && !m.etiquettes.includes(etiquette)) return false;
    const q = recherche.trim().toLowerCase();
    if (q && !(m.nomFichier ?? "").toLowerCase().includes(q) && !m.etiquettes.some((e) => e.includes(q))) return false;
    return true;
  });

  async function importer(fichiers: FileList | null) {
    if (!fichiers || fichiers.length === 0) return;
    const liste = [...fichiers];
    setEnvois(liste.map((f) => ({ nom: f.name, etat: "envoi" })));
    // Un fichier à la fois : les connexions mobiles sont souvent lentes.
    for (const [i, f] of liste.entries()) {
      await importerFichier(f, etiquettesImport, (etat, message) =>
        setEnvois((e) => e.map((x, j) => (j === i ? { ...x, etat, message } : x)))
      );
    }
    if (selecteur.current) selecteur.current.value = "";
    router.refresh();
  }

  const classeFiltre = (actif: boolean) =>
    `rounded-full px-3 py-1 text-xs font-medium ${actif ? "bg-encre text-blanc-casse" : "bg-bordure/70 text-encre hover:bg-bordure"}`;

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-bordure bg-carte p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium text-encre">Importer des photos et des vidéos</p>
            <p className="text-xs text-texte-secondaire">Photos JPEG, PNG ou WebP (20 Mo), vidéos MP4 ou MOV (50 Mo). Les photos sont déclinées aux 4 formats des réseaux.</p>
          </div>
          <button
            type="button"
            onClick={() => selecteur.current?.click()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile"
          >
            <Upload className="h-4 w-4" aria-hidden="true" /> Choisir des fichiers
          </button>
          <input
            ref={selecteur}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
            className="hidden"
            onChange={(e) => importer(e.target.files)}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-texte-secondaire">Étiquettes ajoutées à l&apos;import :</span>
          {ETIQUETTES_SUGGEREES.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => setEtiquettesImport((l) => (l.includes(e) ? l.filter((x) => x !== e) : [...l, e]))}
              className={classeFiltre(etiquettesImport.includes(e))}
            >
              {e}
            </button>
          ))}
        </div>
        {envois.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {envois.map((e, i) => (
              <li key={i} className="flex items-center justify-between gap-2">
                <span className="truncate text-encre">{e.nom}</span>
                <span className={`shrink-0 text-xs ${e.etat === "erreur" ? "text-erreur" : e.etat === "termine" ? "text-succes" : "text-texte-secondaire"}`}>
                  {e.etat === "envoi" ? "Envoi…" : e.etat === "preparation" ? "Préparation des formats…" : e.etat === "termine" ? "Prêt" : e.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-texte-secondaire" aria-hidden="true" />
          <span className="sr-only">Rechercher</span>
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Rechercher un nom ou une étiquette"
            className="w-full rounded-lg border border-bordure bg-carte py-2 pl-9 pr-3 text-sm outline-none focus:border-argile-forte"
          />
        </label>
        <div className="flex gap-2">
          {(["tous", "image", "video"] as const).map((t) => (
            <button key={t} type="button" onClick={() => setType(t)} className={classeFiltre(type === t)}>
              {t === "tous" ? "Tout" : t === "image" ? "Photos" : "Vidéos"}
            </button>
          ))}
        </div>
      </div>
      {toutesEtiquettes.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {toutesEtiquettes.map((e) => (
            <button key={e} type="button" onClick={() => setEtiquette(etiquette === e ? null : e)} className={classeFiltre(etiquette === e)}>
              #{e}
            </button>
          ))}
        </div>
      )}

      {filtres.length === 0 ? (
        <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
          {medias.length === 0 ? "Votre médiathèque est vide : importez vos premières photos et vidéos." : "Aucun média ne correspond à ces filtres."}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {filtres.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => setOuvert(m)} className="block w-full overflow-hidden rounded-lg border border-bordure bg-carte text-left hover:border-argile-forte">
                <div className="relative">
                  <Vignette media={m} className="aspect-square w-full" />
                  <span className="absolute left-2 top-2 rounded bg-encre/70 px-1.5 py-0.5 text-[11px] text-blanc-casse">
                    {m.type === "video" ? dureeLisible(m.dureeSecondes) : "Photo"}
                  </span>
                </div>
                <div className="p-2">
                  <p className="truncate text-xs text-encre">{m.nomFichier ?? "Sans nom"}</p>
                  <p className="truncate text-[11px] text-texte-secondaire">{m.etiquettes.length ? m.etiquettes.map((e) => `#${e}`).join(" ") : "Sans étiquette"}</p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {ouvert && <DetailMedia media={ouvert} fermer={() => setOuvert(null)} />}
    </div>
  );
}

function DetailMedia({ media, fermer }: { media: MediaClient; fermer: () => void }) {
  const router = useRouter();
  const [etiquettes, setEtiquettes] = useState(media.etiquettes);
  const [saisie, setSaisie] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);

  async function enregistrer(liste: string[]) {
    setEtiquettes(liste);
    const r = await ecrireDashboard<string[]>("media.setEtiquettes", { id: media.id, etiquettes: liste });
    if (!r.ok) setMessage({ ok: false, texte: r.error });
    else {
      setEtiquettes(r.data);
      setMessage(null);
      router.refresh();
    }
  }

  async function supprimer() {
    if (!confirm("Supprimer ce média de la bibliothèque ?")) return;
    const r = await ecrireDashboard("media.supprimer", { id: media.id });
    if (!r.ok) return setMessage({ ok: false, texte: r.error });
    fermer();
    router.refresh();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-indigo-profond/40 sm:items-center" role="dialog" aria-modal="true" onClick={fermer}>
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-carte p-4 sm:rounded-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-medium text-encre">{media.nomFichier ?? "Sans nom"}</p>
            <p className="text-xs text-texte-secondaire">
              {media.type === "video" ? "Vidéo" : "Photo"} · {media.largeur && media.hauteur ? `${media.largeur} × ${media.hauteur}` : "dimensions inconnues"}
              {media.type === "video" ? ` · ${dureeLisible(media.dureeSecondes)}` : ""} · {tailleLisible(media.tailleOctets)}
              {media.origine === "ia" ? " · généré par l'IA" : ""}
            </p>
          </div>
          <button type="button" onClick={fermer} className="rounded-lg p-1 text-texte-secondaire hover:bg-bordure" aria-label="Fermer">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {media.statut === "erreur" && <p className="mt-3 text-sm text-erreur">{media.erreur}</p>}

        {media.type === "video" && media.urls.original && (
          <video src={media.urls.original} controls playsInline className="mt-4 max-h-[50vh] w-full rounded-lg bg-encre" />
        )}

        {media.type === "image" && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {LISTE_FORMATS_IMAGE.map((f) => (
              <figure key={f} className="space-y-1">
                <div className="flex aspect-[3/4] items-center justify-center rounded-lg bg-sable p-1">
                  {media.urls[f] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- URL signée temporaire
                    <img src={media.urls[f]} alt={`Format ${f}`} className="max-h-full max-w-full rounded shadow-sm" />
                  ) : (
                    <ImageIcon className="h-6 w-6 text-texte-secondaire" aria-hidden="true" />
                  )}
                </div>
                <figcaption className="text-[11px] text-texte-secondaire">
                  {FORMATS_IMAGE[f].libelle} · {FORMATS_IMAGE[f].largeur}×{FORMATS_IMAGE[f].hauteur}
                  {media.modes[f] === "fond_flou" ? " · photo entière sur fond flou" : media.modes[f] === "recadrage" ? " · recadrage centré" : ""}
                </figcaption>
              </figure>
            ))}
          </div>
        )}

        <div className="mt-5 space-y-2">
          <p className="text-sm font-medium text-encre">Étiquettes</p>
          <div className="flex flex-wrap gap-2">
            {etiquettes.map((e) => (
              <span key={e} className="inline-flex items-center gap-1 rounded-full bg-bordure px-2.5 py-1 text-xs text-encre">
                #{e}
                <button type="button" onClick={() => enregistrer(etiquettes.filter((x) => x !== e))} aria-label={`Retirer ${e}`}>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            {ETIQUETTES_SUGGEREES.filter((e) => !etiquettes.includes(e)).map((e) => (
              <button key={e} type="button" onClick={() => enregistrer([...etiquettes, e])} className="rounded-full border border-dashed border-bordure px-2.5 py-1 text-xs text-texte-secondaire hover:text-encre">
                + {e}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (saisie.trim()) enregistrer([...etiquettes, saisie.trim()]);
              setSaisie("");
            }}
            className="flex gap-2"
          >
            <input
              value={saisie}
              onChange={(e) => setSaisie(e.target.value)}
              placeholder="Nouvelle étiquette"
              maxLength={30}
              className="flex-1 rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
            />
            <button type="submit" className="rounded-lg bg-encre px-3 py-2 text-sm font-medium text-blanc-casse">
              Ajouter
            </button>
          </form>
        </div>

        {message && <p className={`mt-3 text-sm ${message.ok ? "text-succes" : "text-erreur"}`}>{message.texte}</p>}

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={supprimer} className="inline-flex items-center gap-2 rounded-lg border border-bordure px-3 py-2 text-sm text-erreur hover:bg-erreur-pastel">
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Supprimer
          </button>
        </div>
      </div>
    </div>
  );
}
