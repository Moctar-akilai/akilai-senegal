"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Film,
  ImageIcon,
  Images,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  FORMATS_IMAGE,
  LISTE_FORMATS_IMAGE,
} from "@/lib/canaux/publication/capacites";
import {
  LIBELLE_STATUT_PUBLICATION,
  STATUTS_PROTEGEANT_MEDIA,
  TON_STATUT_PUBLICATION,
  type UtilisationMedia,
} from "@/lib/publication/interface-commun";
import {
  Bouton,
  CLASSES_CHAMP,
  Modale,
  PageVide,
  Pastille,
} from "@/components/ui";
import { classeFiltre } from "../filtres";
import type { MediaClient } from "../donnees";

// Médiathèque (refonte, étape 5) : grille de vignettes, recherche, filtres
// photos / vidéos et étiquettes, import depuis le téléphone ou l'ordinateur,
// fiche d'un média (dimensions, durée, poids, formats déclinés, publications
// qui l'utilisent) et suppression protégée : refusée tant qu'une
// publication pas encore partie l'utilise (revérifié par le serveur).

export const ETIQUETTES_SUGGEREES = [
  "produit",
  "ambiance",
  "promotion",
  "équipe",
  "coulisses",
  "événement",
];

export function dureeLisible(s: number | null) {
  if (s === null) return "durée inconnue";
  const t = Math.round(s);
  return t < 60
    ? `${t} s`
    : `${Math.floor(t / 60)} min ${String(t % 60).padStart(2, "0")} s`;
}

export function tailleLisible(o: number | null) {
  if (!o) return "";
  return o >= 1024 * 1024
    ? `${(o / 1024 / 1024).toFixed(1)} Mo`
    : `${Math.max(1, Math.round(o / 1024))} Ko`;
}

export type Envoi = {
  nom: string;
  etat: "envoi" | "preparation" | "termine" | "erreur";
  message?: string;
};

export const TYPES_ACCEPTES =
  "image/jpeg,image/png,image/webp,video/mp4,video/quicktime";

export async function importerFichier(
  fichier: File,
  etiquettes: string[],
  suivi: (e: Envoi["etat"], message?: string) => void,
): Promise<string | null> {
  const prep = await ecrireDashboard<{
    id: string;
    bucket: string;
    chemin: string;
    jeton: string;
  }>("media.preparerImport", {
    typeMime: fichier.type,
    taille: fichier.size,
    nomFichier: fichier.name,
    etiquettes,
  });
  if (!prep.ok) {
    suivi("erreur", prep.error);
    return null;
  }
  const { error } = await createClient()
    .storage.from(prep.data.bucket)
    .uploadToSignedUrl(prep.data.chemin, prep.data.jeton, fichier, {
      contentType: fichier.type,
    });
  if (error) {
    suivi("erreur", "L'envoi du fichier a échoué. Réessayez.");
    return null;
  }
  suivi("preparation");
  const fin = await ecrireDashboard("media.finaliserImport", {
    id: prep.data.id,
  });
  if (!fin.ok) {
    suivi("erreur", fin.error);
    return null;
  }
  suivi("termine");
  return prep.data.id;
}

export function Vignette({
  media,
  className = "",
}: {
  media: MediaClient;
  className?: string;
}) {
  if (media.statut !== "pret") {
    return (
      <div
        className={`flex items-center justify-center bg-bordure text-xs text-texte-secondaire ${className}`}
      >
        {media.statut === "erreur" ? "Erreur" : "…"}
      </div>
    );
  }
  if (media.type === "video") {
    return media.urls.original ? (
      <video
        src={`${media.urls.original}#t=0.5`}
        preload="metadata"
        muted
        playsInline
        className={`bg-encre object-cover ${className}`}
      />
    ) : (
      <div
        className={`flex items-center justify-center bg-encre text-white ${className}`}
      >
        <Film className="h-6 w-6" aria-hidden="true" />
      </div>
    );
  }
  const url = media.urls["1:1"] ?? media.urls.original;
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- URL signée temporaire du stockage privé
    <img
      src={url}
      alt={media.nomFichier ?? "Photo"}
      className={`object-cover ${className}`}
      loading="lazy"
    />
  ) : (
    <div
      className={`flex items-center justify-center bg-bordure text-texte-secondaire ${className}`}
    >
      <ImageIcon className="h-5 w-5" aria-hidden="true" />
    </div>
  );
}

// Liste d'envois en cours (médiathèque et import direct depuis l'éditeur).
export function ListeEnvois({ envois }: { envois: Envoi[] }) {
  if (envois.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm" aria-live="polite">
      {envois.map((e, i) => (
        <li key={i} className="flex items-center justify-between gap-2">
          <span className="truncate text-encre">{e.nom}</span>
          <span
            className={`shrink-0 text-xs ${e.etat === "erreur" ? "text-erreur" : e.etat === "termine" ? "text-succes-pastel-texte" : "text-texte-secondaire"}`}
          >
            {e.etat === "envoi"
              ? "Envoi…"
              : e.etat === "preparation"
                ? "Préparation des formats…"
                : e.etat === "termine"
                  ? "Prêt"
                  : e.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Mediatheque({
  medias,
  utilisations = {},
}: {
  medias: MediaClient[];
  utilisations?: Record<string, UtilisationMedia[]>;
}) {
  const router = useRouter();
  const selecteur = useRef<HTMLInputElement>(null);
  const [envois, setEnvois] = useState<Envoi[]>([]);
  const [etiquettesImport, setEtiquettesImport] = useState<string[]>([]);
  const [recherche, setRecherche] = useState("");
  const [type, setType] = useState<"tous" | "image" | "video">("tous");
  const [etiquette, setEtiquette] = useState<string | null>(null);
  const [ouvert, setOuvert] = useState<string | null>(null);

  const toutesEtiquettes = useMemo(
    () => [...new Set(medias.flatMap((m) => m.etiquettes))].sort(),
    [medias],
  );
  const filtres = medias.filter((m) => {
    if (type !== "tous" && m.type !== type) return false;
    if (etiquette && !m.etiquettes.includes(etiquette)) return false;
    const q = recherche.trim().toLowerCase();
    if (
      q &&
      !(m.nomFichier ?? "").toLowerCase().includes(q) &&
      !m.etiquettes.some((e) => e.includes(q))
    )
      return false;
    return true;
  });
  const nombres = {
    tous: medias.length,
    image: medias.filter((m) => m.type === "image").length,
    video: medias.filter((m) => m.type === "video").length,
  };
  const mediaOuvert = medias.find((m) => m.id === ouvert) ?? null;

  async function importer(fichiers: FileList | null) {
    if (!fichiers || fichiers.length === 0) return;
    const liste = [...fichiers];
    setEnvois(liste.map((f) => ({ nom: f.name, etat: "envoi" })));
    // Un fichier à la fois : les connexions mobiles sont souvent lentes.
    for (const [i, f] of liste.entries()) {
      await importerFichier(f, etiquettesImport, (etat, message) =>
        setEnvois((e) =>
          e.map((x, j) => (j === i ? { ...x, etat, message } : x)),
        ),
      );
    }
    if (selecteur.current) selecteur.current.value = "";
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium text-encre">
              Importer des photos et des vidéos
            </p>
            <p className="text-xs text-texte-secondaire">
              Photos JPEG, PNG ou WebP (20 Mo), vidéos MP4 ou MOV (50 Mo).
              Chaque photo est déclinée aux 4 formats des réseaux.
            </p>
          </div>
          <Bouton
            onClick={() => selecteur.current?.click()}
            icone={<Upload className="h-4 w-4" aria-hidden="true" />}
          >
            Importer
          </Bouton>
          <input
            ref={selecteur}
            type="file"
            multiple
            accept={TYPES_ACCEPTES}
            className="hidden"
            onChange={(e) => importer(e.target.files)}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-texte-secondaire">
            Étiquettes ajoutées à l&apos;import :
          </span>
          {ETIQUETTES_SUGGEREES.map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={etiquettesImport.includes(e)}
              onClick={() =>
                setEtiquettesImport((l) =>
                  l.includes(e) ? l.filter((x) => x !== e) : [...l, e],
                )
              }
              className={classeFiltre(etiquettesImport.includes(e))}
            >
              {e}
            </button>
          ))}
        </div>
        {envois.length > 0 && (
          <div className="mt-3">
            <ListeEnvois envois={envois} />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-texte-secondaire"
            aria-hidden="true"
          />
          <span className="sr-only">Rechercher un média</span>
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Rechercher un nom ou une étiquette"
            className={`${CLASSES_CHAMP} min-h-10 pl-9`}
          />
        </label>
        <div className="flex gap-2" role="group" aria-label="Type de média">
          {(["tous", "image", "video"] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={classeFiltre(type === t)}
            >
              {t === "tous" ? "Tout" : t === "image" ? "Images" : "Vidéos"}
              <span
                className={
                  type === t ? "text-white/70" : "text-texte-secondaire"
                }
              >
                {nombres[t]}
              </span>
            </button>
          ))}
        </div>
      </div>
      {toutesEtiquettes.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {toutesEtiquettes.map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={etiquette === e}
              onClick={() => setEtiquette(etiquette === e ? null : e)}
              className={classeFiltre(etiquette === e)}
            >
              #{e}
            </button>
          ))}
        </div>
      )}

      {filtres.length === 0 ? (
        medias.length === 0 ? (
          <PageVide
            icone={<Images className="h-5 w-5" aria-hidden="true" />}
            titre="Votre médiathèque est vide"
            aide="Importez les vraies photos et vidéos de votre entreprise : vous les retrouverez dans chaque publication."
            action={
              <Bouton
                onClick={() => selecteur.current?.click()}
                icone={<Upload className="h-4 w-4" aria-hidden="true" />}
              >
                Importer des fichiers
              </Bouton>
            }
          />
        ) : (
          <p className="rounded-lg border border-dashed border-bordure-forte bg-carte p-8 text-center text-sm text-texte-secondaire">
            Aucun média ne correspond à ces filtres.
          </p>
        )
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filtres.map((m) => {
            const n = utilisations[m.id]?.length ?? 0;
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => setOuvert(m.id)}
                  className="group block w-full overflow-hidden rounded-lg border border-bordure bg-carte text-left transition-colors hover:border-bordure-forte focus-visible:outline-2 focus-visible:outline-bleu"
                >
                  <div className="relative">
                    <Vignette media={m} className="aspect-square w-full" />
                    <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-encre/75 px-1.5 py-0.5 text-[11px] text-white">
                      {m.type === "video" ? (
                        <Film className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-3 w-3" aria-hidden="true" />
                      )}
                      {m.type === "video"
                        ? dureeLisible(m.dureeSecondes)
                        : "Image"}
                    </span>
                    {n > 0 && (
                      <span className="absolute bottom-2 right-2 rounded bg-carte/90 px-1.5 py-0.5 text-[11px] font-medium text-encre">
                        {n} publication{n > 1 ? "s" : ""}
                      </span>
                    )}
                  </div>
                  <div className="p-2">
                    <p className="truncate text-xs font-medium text-encre">
                      {m.nomFichier ?? "Sans nom"}
                    </p>
                    <p className="truncate text-[11px] text-texte-secondaire">
                      {[
                        m.largeur && m.hauteur
                          ? `${m.largeur}×${m.hauteur}`
                          : null,
                        tailleLisible(m.tailleOctets),
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {mediaOuvert && (
        <DetailMedia
          key={mediaOuvert.id}
          media={mediaOuvert}
          utilisations={utilisations[mediaOuvert.id] ?? []}
          fermer={() => setOuvert(null)}
        />
      )}
    </div>
  );
}

function DetailMedia({
  media,
  utilisations,
  fermer,
}: {
  media: MediaClient;
  utilisations: UtilisationMedia[];
  fermer: () => void;
}) {
  const router = useRouter();
  const [etiquettes, setEtiquettes] = useState(media.etiquettes);
  const [saisie, setSaisie] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const bloquantes = utilisations.filter((u) =>
    STATUTS_PROTEGEANT_MEDIA.includes(u.statut),
  );

  async function enregistrer(liste: string[]) {
    setEtiquettes(liste);
    const r = await ecrireDashboard<string[]>("media.setEtiquettes", {
      id: media.id,
      etiquettes: liste,
    });
    if (!r.ok) setMessage(r.error);
    else {
      setEtiquettes(r.data);
      setMessage(null);
      router.refresh();
    }
  }

  async function supprimer() {
    if (
      !confirm(
        "Supprimer ce média de la médiathèque ? Les formats déclinés seront supprimés aussi.",
      )
    )
      return;
    setOccupe(true);
    const r = await ecrireDashboard("media.supprimer", { id: media.id });
    setOccupe(false);
    if (!r.ok) return setMessage(r.error);
    fermer();
    router.refresh();
  }

  const infos = [
    ["Type", media.type === "video" ? "Vidéo" : "Image"],
    [
      "Dimensions",
      media.largeur && media.hauteur
        ? `${media.largeur} × ${media.hauteur} px`
        : "inconnues",
    ],
    ...(media.type === "video"
      ? [["Durée", dureeLisible(media.dureeSecondes)]]
      : []),
    ["Poids", tailleLisible(media.tailleOctets) || "inconnu"],
    [
      "Importé le",
      new Date(media.creeLe).toLocaleDateString("fr-FR", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    ],
    ...(media.origine === "ia" ? [["Origine", "Généré par l'IA"]] : []),
  ];

  return (
    <Modale
      ouvert
      titre={media.nomFichier ?? "Sans nom"}
      onFermer={fermer}
      largeur="lg"
      actions={
        <>
          {bloquantes.length > 0 && (
            <p className="text-xs text-texte-secondaire sm:mr-auto sm:self-center">
              Utilisé par une publication pas encore partie : retirez-le
              d&apos;abord de la publication.
            </p>
          )}
          <Bouton
            variante="danger"
            disabled={occupe || bloquantes.length > 0}
            onClick={supprimer}
            icone={<Trash2 className="h-4 w-4" aria-hidden="true" />}
          >
            Supprimer
          </Bouton>
        </>
      }
    >
      <div className="space-y-5">
        {media.statut === "erreur" && (
          <p className="text-sm text-erreur">{media.erreur}</p>
        )}

        <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
          <div className="flex items-center justify-center overflow-hidden rounded-lg bg-brume">
            {media.type === "video" && media.urls.original ? (
              <video
                src={media.urls.original}
                controls
                playsInline
                className="max-h-[45vh] w-full bg-encre"
              />
            ) : (
              <Vignette
                media={media}
                className="max-h-[45vh] w-full object-contain!"
              />
            )}
          </div>
          <dl className="grid content-start grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-1">
            {infos.map(([k, v]) => (
              <div key={k}>
                <dt className="text-texte-secondaire">{k}</dt>
                <dd className="font-medium text-encre">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        {media.type === "image" && (
          <section>
            <h3 className="text-sm font-medium text-encre">Formats générés</h3>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {LISTE_FORMATS_IMAGE.map((f) => (
                <figure key={f} className="space-y-1">
                  <div className="flex aspect-[3/4] items-center justify-center rounded-lg bg-brume p-1">
                    {media.urls[f] ? (
                      // eslint-disable-next-line @next/next/no-img-element -- URL signée temporaire
                      <img
                        src={media.urls[f]}
                        alt={`Format ${f}`}
                        className="max-h-full max-w-full rounded"
                      />
                    ) : (
                      <ImageIcon
                        className="h-6 w-6 text-texte-secondaire"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <figcaption className="text-[11px] text-texte-secondaire">
                    <span className="font-medium text-encre">
                      {FORMATS_IMAGE[f].libelle}
                    </span>{" "}
                    · {FORMATS_IMAGE[f].largeur}×{FORMATS_IMAGE[f].hauteur}
                    {media.modes[f] === "fond_flou"
                      ? " · image entière sur fond flou"
                      : media.modes[f] === "recadrage"
                        ? " · recadrage centré"
                        : media.urls[f]
                          ? ""
                          : " · non généré"}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}

        <section>
          <h3 className="text-sm font-medium text-encre">
            Publications qui l&apos;utilisent
          </h3>
          {utilisations.length === 0 ? (
            <p className="mt-1 text-xs text-texte-secondaire">
              Aucune pour l&apos;instant.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-bordure rounded-lg border border-bordure">
              {utilisations.map((u) => (
                <li key={u.id}>
                  <Link
                    href={`/dashboard/publication/${u.id}`}
                    className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-brume"
                  >
                    <span className="min-w-0 truncate text-sm text-encre">
                      {u.titre}
                    </span>
                    <Pastille ton={TON_STATUT_PUBLICATION[u.statut]}>
                      {LIBELLE_STATUT_PUBLICATION[u.statut]}
                    </Pastille>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium text-encre">Étiquettes</h3>
          <div className="flex flex-wrap gap-2">
            {etiquettes.map((e) => (
              <span
                key={e}
                className="inline-flex items-center gap-1 rounded-full bg-brume px-2.5 py-1 text-xs text-encre"
              >
                #{e}
                <button
                  type="button"
                  onClick={() => enregistrer(etiquettes.filter((x) => x !== e))}
                  aria-label={`Retirer ${e}`}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            {ETIQUETTES_SUGGEREES.filter((e) => !etiquettes.includes(e)).map(
              (e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => enregistrer([...etiquettes, e])}
                  className="rounded-full border border-dashed border-bordure-forte px-2.5 py-1 text-xs text-texte-secondaire hover:text-encre"
                >
                  + {e}
                </button>
              ),
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (saisie.trim()) enregistrer([...etiquettes, saisie.trim()]);
              setSaisie("");
            }}
            className="flex gap-2"
          >
            <label className="sr-only" htmlFor={`etiquette-${media.id}`}>
              Nouvelle étiquette
            </label>
            <input
              id={`etiquette-${media.id}`}
              value={saisie}
              onChange={(e) => setSaisie(e.target.value)}
              placeholder="Nouvelle étiquette"
              maxLength={30}
              className={`${CLASSES_CHAMP} min-h-10 flex-1`}
            />
            <Bouton type="submit" variante="secondaire">
              Ajouter
            </Bouton>
          </form>
        </section>

        {message && (
          <p role="alert" className="text-sm text-erreur">
            {message}
          </p>
        )}
      </div>
    </Modale>
  );
}
