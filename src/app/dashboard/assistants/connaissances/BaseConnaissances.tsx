"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Globe, ImageIcon, Search, Trash2, Eye, Pencil, Upload } from "lucide-react";
import { Bouton, Carte, Champ, CLASSES_CHAMP, EnTeteCarte, Modale, Onglets, PageVide, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { createClient } from "@/lib/supabase/client";
import { libelleCredits } from "@/lib/credits/credits-commun";
import {
  CARACTERES_PAR_TRANCHE,
  LIBELLE_STATUT_SOURCE,
  libelleTaille,
  LIMITES_CONNAISSANCES,
  TON_STATUT_SOURCE,
  TYPES_DOCUMENT,
  TYPES_PHOTO,
  type StatutSource,
  type TypeSource,
} from "@/lib/connaissances/connaissances-commun";

export type SourceVue = {
  id: string;
  type: TypeSource;
  titre: string;
  description: string | null;
  etiquettes: string[];
  nom_fichier: string | null;
  type_mime: string | null;
  taille_octets: number | null;
  url_source: string | null;
  pages: { url: string; titre: string | null }[];
  statut: StatutSource;
  erreur: string | null;
  nb_caracteres: number;
  nb_morceaux: number;
  credits: number;
  created_at: string;
  vignette?: string | null;
};

type Passage = { titre: string; url_page: string | null; contenu: string; similarite: number };

const formatDate = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const nombre = (n: number) => n.toLocaleString("fr-FR");

function lireEtiquettes(texte: string) {
  return texte
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean)
    .slice(0, 10);
}

async function envoyerFichier(fichier: File, champs: Record<string, unknown>): Promise<string | null> {
  const prep = await ecrireDashboard<{ id: string; bucket: string; chemin: string; jeton: string }>("connaissances.preparerImport", {
    ...champs,
    typeMime: fichier.type || (fichier.name.toLowerCase().endsWith(".txt") ? "text/plain" : ""),
    taille: fichier.size,
    nomFichier: fichier.name,
  });
  if (!prep.ok) return prep.error;
  const { error } = await createClient()
    .storage.from(prep.data.bucket)
    .uploadToSignedUrl(prep.data.chemin, prep.data.jeton, fichier, { contentType: fichier.type || "text/plain" });
  if (error) return "L'envoi du fichier a échoué. Réessayez.";
  const fin = await ecrireDashboard("connaissances.confirmerImport", { id: prep.data.id });
  return fin.ok ? null : fin.error;
}

export function BaseConnaissances({
  vue,
  sources,
  assistantsConnaissances,
  assistantsPhotos,
  nbAssistants,
  tarifs,
  modeCredits,
}: {
  vue: "documents" | "photos";
  sources: SourceVue[];
  assistantsConnaissances: string[];
  assistantsPhotos: string[];
  nbAssistants: number;
  tarifs: { indexation: number; recherche: number };
  modeCredits: "mesure" | "actif";
}) {
  const router = useRouter();
  const documents = sources.filter((s) => s.type !== "photo");
  const photos = sources.filter((s) => s.type === "photo");
  const caracteres = documents.reduce((t, s) => t + (Number(s.nb_caracteres) || 0), 0);
  const enCours = sources.some((s) => s.statut === "en_cours" || s.statut === "en_attente");

  // Indexation en cours : la liste se relit toutes les 4 secondes.
  useEffect(() => {
    if (!enCours) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [enCours, router]);

  const actifs = vue === "photos" ? assistantsPhotos : assistantsConnaissances;

  return (
    <div className="space-y-5">
      <Onglets
        label="Base de connaissances"
        actif={vue}
        onglets={[
          { id: "documents", label: `Documents et sites (${documents.length})`, href: "/dashboard/assistants/connaissances" },
          { id: "photos", label: `Photos (${photos.length})`, href: "/dashboard/assistants/connaissances?vue=photos" },
        ]}
      />

      <div className="rounded-lg border border-bordure bg-carte px-4 py-3 text-sm text-texte-secondaire">
        {actifs.length > 0 ? (
          <>
            Utilisée par : <span className="font-medium text-encre">{actifs.join(", ")}</span>.
          </>
        ) : (
          <>
            {nbAssistants === 0 ? "Aucun assistant pour le moment." : `Aucun assistant n'utilise encore ${vue === "photos" ? "l'envoi de photos" : "la base de connaissances"}.`}{" "}
            <Link href="/dashboard/assistants" className="font-medium text-bleu-texte underline">
              Activez l&apos;outil dans la configuration de l&apos;assistant
            </Link>
            .
          </>
        )}
      </div>

      {vue === "documents" ? (
        <Documents documents={documents} caracteres={caracteres} tarifs={tarifs} modeCredits={modeCredits} />
      ) : (
        <Photos photos={photos} />
      )}

      {vue === "documents" && <TesterQuestion tarif={tarifs.recherche} desactive={!documents.some((d) => d.statut === "pret")} />}
    </div>
  );
}

function Jauge({ valeur, max, libelle }: { valeur: number; max: number; libelle: string }) {
  const part = Math.min(100, Math.round((valeur / max) * 100));
  return (
    <div className="min-w-0 flex-1">
      <div className="flex justify-between gap-2 text-xs text-texte-secondaire">
        <span>{libelle}</span>
        <span className="tabular-nums">
          {nombre(valeur)} / {nombre(max)}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-brume" role="presentation">
        <div className={`h-full rounded-full ${part >= 90 ? "bg-attention" : "bg-bleu"}`} style={{ width: `${part}%` }} />
      </div>
    </div>
  );
}

function IconeSource({ type }: { type: TypeSource }) {
  const Icone = type === "site" ? Globe : type === "photo" ? ImageIcon : FileText;
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brume text-texte-secondaire">
      <Icone className="h-4 w-4" aria-hidden />
    </span>
  );
}

function Documents({ documents, caracteres, tarifs, modeCredits }: { documents: SourceVue[]; caracteres: number; tarifs: { indexation: number; recherche: number }; modeCredits: "mesure" | "actif" }) {
  const router = useRouter();
  const entree = useRef<HTMLInputElement>(null);
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<{ type: "erreur" | "succes"; texte: string } | null>(null);
  const [siteOuvert, setSiteOuvert] = useState(false);
  const [apercu, setApercu] = useState<SourceVue | null>(null);
  const [aSupprimer, setASupprimer] = useState<SourceVue | null>(null);

  async function importer(fichiers: FileList | null) {
    if (!fichiers?.length) return;
    setEnvoi(true);
    setMessage(null);
    for (const fichier of Array.from(fichiers).slice(0, 5)) {
      const erreur = await envoyerFichier(fichier, { type: "document" });
      if (erreur) {
        setMessage({ type: "erreur", texte: `${fichier.name} : ${erreur}` });
        break;
      }
    }
    setEnvoi(false);
    if (entree.current) entree.current.value = "";
    router.refresh();
  }

  return (
    <>
      <Carte>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row">
            <Jauge valeur={documents.length} max={LIMITES_CONNAISSANCES.documents} libelle="Documents et sites" />
            <Jauge valeur={caracteres} max={LIMITES_CONNAISSANCES.caracteresTotal} libelle="Caractères indexés" />
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={entree}
              type="file"
              multiple
              accept={[...Object.keys(TYPES_DOCUMENT), ".pdf", ".docx", ".txt"].join(",")}
              className="sr-only"
              id="import-document"
              onChange={(e) => importer(e.target.files)}
            />
            <Bouton icone={<Upload className="h-4 w-4" />} disabled={envoi} onClick={() => entree.current?.click()}>
              {envoi ? "Envoi…" : "Importer un document"}
            </Bouton>
            <Bouton variante="secondaire" icone={<Globe className="h-4 w-4" />} onClick={() => setSiteOuvert(true)}>
              Ajouter un site web
            </Bouton>
          </div>
        </div>
        <p className="mt-3 text-xs text-texte-secondaire">
          PDF, DOCX ou TXT, {LIMITES_CONNAISSANCES.octetsDocument / 1024 / 1024} Mo et {nombre(LIMITES_CONNAISSANCES.caracteresDocument)} caractères au plus par document ; un site web : page d&apos;accueil et {LIMITES_CONNAISSANCES.pagesSite - 1} pages principales au plus.
          Coût : {libelleCredits(tarifs.indexation)} par tranche de {nombre(CARACTERES_PAR_TRANCHE)} caractères à l&apos;indexation, {libelleCredits(tarifs.recherche)} par question recherchée
          {modeCredits === "mesure" ? " (mesuré, jamais bloquant pour le moment)" : ""}.
        </p>
        {message && <p className={`mt-3 text-sm ${message.type === "erreur" ? "text-erreur-pastel-texte" : "text-succes-pastel-texte"}`}>{message.texte}</p>}
      </Carte>

      {documents.length === 0 ? (
        <PageVide
          icone={<FileText className="h-6 w-6" />}
          titre="Aucun document pour le moment"
          aide="Importez vos tarifs, brochures, conditions de vente ou menus, ou l'adresse de votre site : l'assistant s'en servira pour répondre."
        />
      ) : (
        <ul className="divide-y divide-bordure overflow-hidden rounded-lg border border-bordure bg-carte">
          {documents.map((d) => (
            <li key={d.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <IconeSource type={d.type} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-encre">{d.titre}</p>
                  <p className="truncate text-xs text-texte-secondaire">
                    {d.type === "site"
                      ? `${d.url_source?.replace(/^https?:\/\//, "")}${d.pages.length ? ` · ${d.pages.length} page${d.pages.length > 1 ? "s" : ""}` : ""}`
                      : `${TYPES_DOCUMENT[d.type_mime ?? ""]?.libelle ?? "Document"} · ${libelleTaille(d.taille_octets)}`}
                    {d.statut === "pret" ? ` · ${nombre(d.nb_caracteres)} caractères · ${d.nb_morceaux} passages` : ""} · {formatDate(d.created_at)}
                  </p>
                  {d.statut === "erreur" && d.erreur && <p className="mt-1 text-xs text-erreur-pastel-texte">{d.erreur}</p>}
                </div>
              </div>
              <div className="flex items-center gap-2 pl-12 sm:pl-0">
                <Pastille ton={TON_STATUT_SOURCE[d.statut]} point>
                  {LIBELLE_STATUT_SOURCE[d.statut]}
                </Pastille>
                <Bouton variante="discret" taille="petit" icone={<Eye className="h-3.5 w-3.5" />} disabled={d.statut !== "pret"} onClick={() => setApercu(d)}>
                  Aperçu
                </Bouton>
                <Bouton variante="discret" taille="petit" icone={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setASupprimer(d)} aria-label={`Supprimer ${d.titre}`}>
                  <span className="sr-only sm:not-sr-only">Supprimer</span>
                </Bouton>
              </div>
            </li>
          ))}
        </ul>
      )}

      <AjoutSite ouvert={siteOuvert} onFermer={() => setSiteOuvert(false)} />
      <Apercu source={apercu} onFermer={() => setApercu(null)} />
      <Suppression source={aSupprimer} onFermer={() => setASupprimer(null)} />
    </>
  );
}

function AjoutSite({ ouvert, onFermer }: { ouvert: boolean; onFermer: () => void }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [titre, setTitre] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  async function valider() {
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard("connaissances.ajouterSite", { url, titre });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    setUrl("");
    setTitre("");
    onFermer();
    router.refresh();
  }
  return (
    <Modale
      ouvert={ouvert}
      onFermer={onFermer}
      titre="Ajouter un site web"
      description="La page d'accueil et les pages principales sont lues puis indexées. Seul le texte visible est gardé."
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer}>
            Annuler
          </Bouton>
          <Bouton onClick={valider} disabled={envoi || !url.trim()}>
            {envoi ? "Ajout…" : "Ajouter le site"}
          </Bouton>
        </>
      }
    >
      <div className="space-y-3">
        <Champ label="Adresse du site" placeholder="https://www.votre-entreprise.sn" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" />
        <Champ label="Nom (facultatif)" value={titre} maxLength={120} onChange={(e) => setTitre(e.target.value)} />
        {erreur && <p className="text-sm text-erreur-pastel-texte">{erreur}</p>}
      </div>
    </Modale>
  );
}

function Apercu({ source, onFermer }: { source: SourceVue | null; onFermer: () => void }) {
  const [donnees, setDonnees] = useState<{ url: string | null; texte: string } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    if (!source) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDonnees(null);
    setErreur(null);
    ecrireDashboard<{ url: string | null; texte: string }>("connaissances.apercu", { id: source.id }).then((r) => (r.ok ? setDonnees(r.data) : setErreur(r.error)));
  }, [source]);
  return (
    <Modale ouvert={!!source} onFermer={onFermer} titre={source?.titre ?? "Aperçu"} description="Début du texte indexé, tel que l'assistant le lit." largeur="lg">
      {erreur && <p className="text-sm text-erreur-pastel-texte">{erreur}</p>}
      {!donnees && !erreur && <p className="text-sm text-texte-secondaire">Chargement…</p>}
      {donnees && (
        <div className="space-y-3">
          <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-brume p-3 font-sans text-sm text-encre">{donnees.texte || "Aucun texte."}</pre>
          {donnees.url && (
            <a href={donnees.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-bleu-texte underline">
              Ouvrir le fichier d&apos;origine
            </a>
          )}
          {source?.type === "site" && source.pages.length > 0 && (
            <ul className="space-y-1 text-xs text-texte-secondaire">
              {source.pages.map((p) => (
                <li key={p.url} className="truncate">
                  {p.titre ?? p.url} — {p.url.replace(/^https?:\/\//, "")}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modale>
  );
}

function Suppression({ source, onFermer }: { source: SourceVue | null; onFermer: () => void }) {
  const router = useRouter();
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  async function supprimer() {
    if (!source) return;
    setEnvoi(true);
    const r = await ecrireDashboard("connaissances.supprimer", { id: source.id });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    onFermer();
    router.refresh();
  }
  return (
    <Modale
      ouvert={!!source}
      onFermer={onFermer}
      titre={source?.type === "photo" ? "Supprimer cette photo ?" : "Supprimer ce document ?"}
      description={`« ${source?.titre ?? ""} » sera retiré tout de suite : l'assistant ne pourra plus s'en servir. Les messages déjà envoyés restent dans les conversations.`}
      largeur="sm"
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer}>
            Annuler
          </Bouton>
          <Bouton variante="danger" onClick={supprimer} disabled={envoi}>
            {envoi ? "Suppression…" : "Supprimer"}
          </Bouton>
        </>
      }
    >
      {erreur && <p className="text-sm text-erreur-pastel-texte">{erreur}</p>}
    </Modale>
  );
}

function Photos({ photos }: { photos: SourceVue[] }) {
  const [ajout, setAjout] = useState(false);
  const [edition, setEdition] = useState<SourceVue | null>(null);
  const [aSupprimer, setASupprimer] = useState<SourceVue | null>(null);
  return (
    <>
      <Carte>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <Jauge valeur={photos.length} max={LIMITES_CONNAISSANCES.photos} libelle="Photos" />
          <Bouton icone={<Upload className="h-4 w-4" />} onClick={() => setAjout(true)}>
            Ajouter une photo
          </Bouton>
        </div>
        <p className="mt-3 text-xs text-texte-secondaire">
          JPEG, PNG ou WebP, 5 Mo au plus. Le titre et la description servent à l&apos;assistant pour choisir la bonne photo : décrivez ce qu&apos;elle montre. {LIMITES_CONNAISSANCES.photosParReponse} photos au plus par réponse. Envoi gratuit.
        </p>
      </Carte>
      {photos.length === 0 ? (
        <PageVide
          icone={<ImageIcon className="h-6 w-6" />}
          titre="Aucune photo pour le moment"
          aide="Ajoutez vos réalisations, vos locaux, un plan d'accès ou votre menu en photo : l'assistant pourra les envoyer quand un contact les demande."
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {photos.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-lg border border-bordure bg-carte">
              <div className="relative aspect-[4/3] bg-brume">
                {p.vignette ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.vignette} alt={p.titre} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-texte-secondaire">{LIBELLE_STATUT_SOURCE[p.statut]}</div>
                )}
              </div>
              <div className="space-y-1.5 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium text-encre">{p.titre}</p>
                  {p.statut !== "pret" && <Pastille ton={TON_STATUT_SOURCE[p.statut]}>{LIBELLE_STATUT_SOURCE[p.statut]}</Pastille>}
                </div>
                <p className="line-clamp-2 text-xs text-texte-secondaire">{p.description}</p>
                {p.etiquettes.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {p.etiquettes.map((e) => (
                      <Pastille key={e}>{e}</Pastille>
                    ))}
                  </div>
                )}
                {p.statut === "erreur" && p.erreur && <p className="text-xs text-erreur-pastel-texte">{p.erreur}</p>}
                <div className="flex gap-1 pt-1">
                  <Bouton variante="discret" taille="petit" icone={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdition(p)}>
                    Modifier
                  </Bouton>
                  <Bouton variante="discret" taille="petit" icone={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setASupprimer(p)}>
                    Supprimer
                  </Bouton>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <FormulairePhoto ouvert={ajout} onFermer={() => setAjout(false)} />
      <FormulairePhoto key={edition?.id ?? "aucune"} ouvert={!!edition} photo={edition} onFermer={() => setEdition(null)} />
      <Suppression source={aSupprimer} onFermer={() => setASupprimer(null)} />
    </>
  );
}

function FormulairePhoto({ ouvert, onFermer, photo }: { ouvert: boolean; onFermer: () => void; photo?: SourceVue | null }) {
  const router = useRouter();
  const [fichier, setFichier] = useState<File | null>(null);
  const [titre, setTitre] = useState(photo?.titre ?? "");
  const [description, setDescription] = useState(photo?.description ?? "");
  const [etiquettes, setEtiquettes] = useState(photo?.etiquettes.join(", ") ?? "");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const edition = !!photo;

  async function valider() {
    setEnvoi(true);
    setErreur(null);
    const champs = { titre, description, etiquettes: lireEtiquettes(etiquettes) };
    let e: string | null;
    if (edition) {
      const r = await ecrireDashboard("connaissances.modifier", { id: photo!.id, ...champs });
      e = r.ok ? null : r.error;
    } else if (!fichier) {
      e = "Choisissez une photo.";
    } else {
      e = await envoyerFichier(fichier, { type: "photo", ...champs });
    }
    setEnvoi(false);
    if (e) return setErreur(e);
    setFichier(null);
    setTitre("");
    setDescription("");
    setEtiquettes("");
    onFermer();
    router.refresh();
  }

  return (
    <Modale
      ouvert={ouvert}
      onFermer={onFermer}
      titre={edition ? "Modifier la photo" : "Ajouter une photo"}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer}>
            Annuler
          </Bouton>
          <Bouton onClick={valider} disabled={envoi || !titre.trim() || !description.trim() || (!edition && !fichier)}>
            {envoi ? "Enregistrement…" : "Enregistrer"}
          </Bouton>
        </>
      }
    >
      <div className="space-y-3">
        {!edition && (
          <div>
            <label htmlFor="photo-fichier" className="mb-1.5 block text-sm font-medium text-encre">
              Photo
            </label>
            <input
              id="photo-fichier"
              type="file"
              accept={Object.keys(TYPES_PHOTO).join(",")}
              onChange={(e) => setFichier(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-texte-secondaire file:mr-3 file:rounded-lg file:border file:border-bordure-forte file:bg-carte file:px-3 file:py-2 file:text-sm file:font-medium file:text-encre"
            />
          </div>
        )}
        <Champ label="Titre" required maxLength={120} value={titre} onChange={(e) => setTitre(e.target.value)} placeholder="Ex. Plan d'accès à la boutique" />
        <div>
          <label htmlFor="photo-description" className="mb-1.5 block text-sm font-medium text-encre">
            Description
          </label>
          <textarea
            id="photo-description"
            required
            rows={3}
            maxLength={1000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Ce que montre la photo et quand l'envoyer. Ex. Façade de la boutique, entrée côté rue, à envoyer à qui demande comment venir."
            className={`${CLASSES_CHAMP} py-2`}
          />
        </div>
        <Champ label="Étiquettes (facultatif, séparées par des virgules)" value={etiquettes} onChange={(e) => setEtiquettes(e.target.value)} placeholder="réalisations, cuisine" />
        {erreur && <p className="text-sm text-erreur-pastel-texte">{erreur}</p>}
      </div>
    </Modale>
  );
}

function TesterQuestion({ tarif, desactive }: { tarif: number; desactive: boolean }) {
  const [question, setQuestion] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [resultat, setResultat] = useState<{ reponse: string; passages: Passage[] } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  async function tester() {
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard<{ reponse: string; passages: Passage[] }>("connaissances.tester", { question });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    setResultat(r.data);
  }
  return (
    <Carte>
      <EnTeteCarte titre="Tester une question" description={`Posez une question comme un contact : vous voyez la réponse et les passages utilisés. ${libelleCredits(tarif)} par test.`} />
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          tester();
        }}
      >
        <label htmlFor="question-test" className="sr-only">
          Question
        </label>
        <input
          id="question-test"
          value={question}
          maxLength={500}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ex. Quels sont vos tarifs de livraison ?"
          className={`${CLASSES_CHAMP} h-11 flex-1 lg:h-10`}
          disabled={desactive}
        />
        <Bouton type="submit" icone={<Search className="h-4 w-4" />} disabled={desactive || envoi || question.trim().length < 3}>
          {envoi ? "Recherche…" : "Tester"}
        </Bouton>
      </form>
      {desactive && <p className="mt-2 text-xs text-texte-secondaire">Disponible dès qu&apos;un document est prêt.</p>}
      {erreur && <p className="mt-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
      {resultat && (
        <div className="mt-4 space-y-4">
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-texte-secondaire">Réponse de l&apos;assistant</p>
            <div className="max-w-xl rounded-2xl rounded-tl-sm bg-brume px-4 py-3 text-sm whitespace-pre-wrap text-encre">{resultat.reponse}</div>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-texte-secondaire">
              Passages utilisés ({resultat.passages.length})
            </p>
            {resultat.passages.length === 0 ? (
              <p className="text-sm text-texte-secondaire">Aucun passage ne répond à cette question : l&apos;assistant le dit et propose de transmettre à votre équipe.</p>
            ) : (
              <ol className="space-y-2">
                {resultat.passages.map((p, i) => (
                  <li key={i} className="rounded-lg border border-bordure p-3">
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs text-texte-secondaire">
                      <span className="truncate font-medium text-encre">
                        {i + 1}. {p.titre}
                      </span>
                      <span className="shrink-0 tabular-nums">Pertinence {p.similarite} %</span>
                    </div>
                    <p className="line-clamp-4 text-sm whitespace-pre-wrap text-texte-secondaire">{p.contenu}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </Carte>
  );
}
