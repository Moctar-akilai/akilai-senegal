"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Plus,
  X,
} from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { utcVersLocal } from "@/lib/fuseau";
import {
  RESEAUX,
  type Reseau,
  type StatutPublication,
} from "@/lib/canaux/publication/types";
import { couleurTheme, LIBELLE_RESEAU } from "@/lib/publication/regles";
import {
  LIBELLE_STATUT_PUBLICATION,
  refusDeplacement,
  TON_STATUT_PUBLICATION,
} from "@/lib/publication/interface-commun";
import { Bouton, CLASSES_CHAMP, PageVide, Pastille } from "@/components/ui";
import { IconeReseau } from "./IconeReseau";
import { classeFiltre } from "./filtres";
import { useLangue, useT } from "@/lib/i18n/contexte";
import { localeDe } from "@/lib/i18n/langue";

// ============================================================================
// Calendrier des publications (refonte, étape 5).
// - Vues Mois · Semaine · Liste (liste par défaut sur téléphone), navigation
//   par période et « Aujourd'hui ».
// - Chaque publication : icônes des réseaux, heure, vignette du premier
//   média, pastille de statut, liseré à la couleur du thème.
// - Filtres réseau, statut, thème.
// - Glisser-déposer pour changer la date (ordinateur) : les verrous (vidéo
//   déjà chez YouTube, en attente dans l'application TikTok, envoi en cours,
//   publiée) sont expliqués avant l'appel au serveur, qui les revérifie ;
//   confirmation si la publication est déjà validée.
// - Clic sur un jour vide (à venir) : nouvelle publication à cette date.
// - Volet « Brouillons » : tous les brouillons, avec ou sans date ; un
//   brouillon glissé sur un jour reçoit cette date (10:00 sans heure).
// ============================================================================

export type PublicationCalendrier = {
  id: string;
  titre: string;
  theme: string | null;
  statut: StatutPublication;
  prevueLe: string | null;
  reseaux: { reseau: Reseau; statut: StatutPublication }[];
  vignette?: { url: string; type: "image" | "video" } | null;
  youtubeEnvoyee?: boolean;
  reprenable?: boolean;
};

type Vue = "mois" | "semaine" | "liste";
type Element = PublicationCalendrier & { heure?: string };
const JOURS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const HEURE_PAR_DEFAUT = "10:00";

// Calcul de dates sur des jours « AAAA-MM-JJ » (sans fuseau).
function jour(d: string) {
  const [a, m, j] = d.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j));
}
const versTexte = (d: Date) => d.toISOString().slice(0, 10);
const ajouter = (d: string, n: number) =>
  versTexte(new Date(jour(d).getTime() + n * 86_400_000));
const lundi = (d: string) => ajouter(d, -((jour(d).getUTCDay() + 6) % 7));
const premierDuMois = (d: string) => `${d.slice(0, 7)}-01`;
function moisSuivant(d: string, n: number) {
  const x = jour(premierDuMois(d));
  x.setUTCMonth(x.getUTCMonth() + n);
  return versTexte(x);
}
const libelleMoisL = (d: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(jour(d));
const libelleJourL = (d: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(jour(d));
const libelleCourtL = (d: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(jour(d));

export function Calendrier({
  publications,
  fuseau,
  aujourdhui,
  vueDemandee,
}: {
  publications: PublicationCalendrier[];
  fuseau: string;
  aujourdhui: string;
  vueDemandee: Vue | null;
}) {
  const router = useRouter();
  const tr = useT();
  const locale = localeDe(useLangue());
  const libelleMois = (d: string) => libelleMoisL(d, locale);
  const libelleJour = (d: string) => libelleJourL(d, locale);
  const libelleCourt = (d: string) => libelleCourtL(d, locale);
  const majuscule = (texte: string) => majusculeL(texte, locale);
  const [choixVue, setVue] = useState<Vue | null>(null);
  // Sur ordinateur, la vue mois par défaut ; la liste sur téléphone.
  const grandEcran = useSyncExternalStore(
    abonnerLargeur,
    lireGrandEcran,
    () => false,
  );
  const vue: Vue = choixVue ?? vueDemandee ?? (grandEcran ? "mois" : "liste");
  const [reference, setReference] = useState(aujourdhui);
  const [reseaux, setReseaux] = useState<Reseau[]>([]);
  const [statut, setStatut] = useState<StatutPublication | "">("");
  const [theme, setTheme] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(
    null,
  );
  const [glisse, setGlisse] = useState<string | null>(null);
  const [survol, setSurvol] = useState<string | null>(null);
  const [voletBrouillons, setVoletBrouillons] = useState(false);

  const themes = useMemo(
    () =>
      [
        ...new Set(
          publications.map((p) => p.theme).filter((t): t is string => !!t),
        ),
      ].sort(),
    [publications],
  );
  const visibles = useMemo(
    () =>
      publications.filter(
        (p) =>
          (reseaux.length === 0 ||
            p.reseaux.some((r) => reseaux.includes(r.reseau))) &&
          (!statut || p.statut === statut) &&
          (!theme || p.theme === theme),
      ),
    [publications, reseaux, statut, theme],
  );
  // Avec les publications « Publier maintenant » qui attendent leur validation (sans date).
  const brouillons = publications.filter((p) => p.statut === "brouillon" || (p.statut === "a_valider" && !p.prevueLe));
  const parJour = useMemo(() => {
    const m = new Map<string, (PublicationCalendrier & { heure: string })[]>();
    for (const p of visibles) {
      if (!p.prevueLe) continue;
      const l = utcVersLocal(p.prevueLe, fuseau);
      (m.get(l.date) ?? m.set(l.date, []).get(l.date)!).push({
        ...p,
        heure: l.heure,
      });
    }
    for (const l of m.values())
      l.sort((a, b) => a.heure.localeCompare(b.heure));
    return m;
  }, [visibles, fuseau]);

  async function deplacer(id: string, date: string) {
    const p = publications.find((x) => x.id === id);
    if (!p) return;
    const refus = refusDeplacement(p);
    if (refus) return setMessage({ ok: false, texte: tr(refus) });
    const local = p.prevueLe ? utcVersLocal(p.prevueLe, fuseau) : null;
    const heure = local?.heure ?? HEURE_PAR_DEFAUT;
    if (local?.date === date) return;
    if (date < aujourdhui)
      return setMessage({
        ok: false,
        texte: tr(
          "Une publication ne peut pas être déplacée dans le passé : choisissez aujourd'hui ou un jour à venir.",
        ),
      });
    setMessage(null);
    let r = await ecrireDashboard("publication.changerDate", {
      id,
      date,
      heure,
    });
    if (
      !r.ok &&
      (r.details as { confirmation?: boolean } | undefined)?.confirmation
    ) {
      if (
        !confirm(
          tr("« {titre} » est déjà validée. La déplacer au {jour} à {heure} ?", { titre: p.titre, jour: libelleJour(date), heure }),
        )
      )
        return;
      r = await ecrireDashboard("publication.changerDate", {
        id,
        date,
        heure,
        confirme: true,
      });
    }
    if (!r.ok) return setMessage({ ok: false, texte: r.error });
    setMessage({
      ok: true,
      texte: tr("« {titre} » est prévue le {jour} à {heure}.", { titre: p.titre, jour: libelleJour(date), heure }),
    });
    router.refresh();
  }

  function nouvelleLe(date: string) {
    if (date < aujourdhui) return;
    router.push(`/dashboard/publication/nouvelle?date=${date}`);
  }

  // Fonctions de rendu (pas des composants) : un composant recréé à chaque
  // rendu serait remonté en plein glisser-déposer.
  const element = (p: Element, mode: "compact" | "complet" = "complet") => {
    const couleur = couleurTheme(p.theme);
    const verrou = refusDeplacement(p);
    const compact = mode === "compact";
    return (
      <Link
        key={p.id}
        href={`/dashboard/publication/${p.id}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", p.id);
          e.dataTransfer.effectAllowed = "move";
          setGlisse(p.id);
        }}
        onDragEnd={() => {
          setGlisse(null);
          setSurvol(null);
        }}
        onClick={(e) => e.stopPropagation()}
        className={`flex items-center gap-2 rounded-md border border-bordure bg-carte text-left transition-colors hover:border-bordure-forte focus-visible:outline-2 focus-visible:outline-bleu ${
          compact ? "p-1" : "p-2"
        } ${verrou ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} ${glisse === p.id ? "opacity-50" : ""}`}
        style={couleur ? { borderLeft: `3px solid ${couleur}` } : undefined}
        title={`${p.titre} — ${tr(LIBELLE_STATUT_PUBLICATION[p.statut])}${verrou ? ` (${tr(verrou)})` : ""}`}
      >
        <VignetteCalendrier
          vignette={p.vignette}
          reseau={p.reseaux[0]?.reseau}
          taille={compact ? "petite" : "normale"}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            {p.heure && (
              <span
                className={`tabular-nums text-texte-secondaire ${compact ? "text-[10px]" : "text-xs"}`}
              >
                {p.heure}
              </span>
            )}
            <span className="flex items-center gap-0.5">
              {p.reseaux.map((r) => (
                <IconeReseau
                  key={r.reseau}
                  reseau={r.reseau}
                  taille={compact ? "mini" : "petite"}
                />
              ))}
            </span>
            {compact && <PointStatut statut={p.statut} />}
          </span>
          <span
            className={`block truncate text-encre ${compact ? "text-[11px] leading-tight" : "text-sm font-medium"}`}
          >
            {p.titre}
          </span>
          {!compact && (
            <span className="mt-1 flex flex-wrap items-center gap-1.5">
              <Pastille ton={TON_STATUT_PUBLICATION[p.statut]} point>
                {tr(LIBELLE_STATUT_PUBLICATION[p.statut])}
              </Pastille>
              {p.theme && (
                <span className="text-[11px] text-texte-secondaire">
                  {p.theme}
                </span>
              )}
            </span>
          )}
        </span>
      </Link>
    );
  };

  const caseJour = (date: string, className: string, children: ReactNode) => {
    const passe = date < aujourdhui;
    return (
      <div
        key={date}
        onDragOver={(e) => {
          e.preventDefault();
          if (survol !== date) setSurvol(date);
        }}
        onDragLeave={() => setSurvol((s) => (s === date ? null : s))}
        onDrop={(e) => {
          e.preventDefault();
          const id = e.dataTransfer.getData("text/plain");
          setGlisse(null);
          setSurvol(null);
          if (id) deplacer(id, date);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) nouvelleLe(date);
        }}
        className={`group relative ${className} ${passe ? "" : "cursor-pointer"} ${survol === date ? "ring-2 ring-inset ring-bleu" : ""}`}
      >
        {children}
      </div>
    );
  };

  const boutonAjout = (date: string) =>
    date >= aujourdhui ? (
      <button
        type="button"
        onClick={() => nouvelleLe(date)}
        className="flex h-6 w-6 items-center justify-center rounded text-texte-secondaire opacity-0 transition-opacity hover:bg-brume hover:text-encre focus-visible:opacity-100 group-hover:opacity-100"
        aria-label={tr("Nouvelle publication le {jour}", { jour: libelleJour(date) })}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    ) : (
      <span className="h-6 w-6" aria-hidden="true" />
    );

  // Navigation.
  const debutSemaine = lundi(reference);
  const titrePeriode =
    vue === "mois"
      ? libelleMois(reference)
      : vue === "semaine"
        ? `${libelleCourt(debutSemaine)} – ${libelleCourt(ajouter(debutSemaine, 6))}`
        : tr("À venir");
  const precedent = () =>
    setReference(
      vue === "mois" ? moisSuivant(reference, -1) : ajouter(reference, -7),
    );
  const suivant = () =>
    setReference(
      vue === "mois" ? moisSuivant(reference, 1) : ajouter(reference, 7),
    );
  const filtresActifs = reseaux.length > 0 || !!statut || !!theme;

  return (
    <div className="space-y-4">
      {/* Barre d'outils : vues, période, brouillons */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="flex rounded-lg border border-bordure bg-carte p-0.5"
          role="group"
          aria-label={tr("Vue du calendrier")}
        >
          {(["mois", "semaine", "liste"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={vue === v}
              onClick={() => setVue(v)}
              className={`min-h-9 rounded-md px-3 text-sm font-medium transition-colors ${vue === v ? "bg-encre text-white" : "text-texte-secondaire hover:bg-brume hover:text-encre"}`}
            >
              {v === "mois" ? tr("Mois") : v === "semaine" ? tr("Semaine") : tr("Liste")}
            </button>
          ))}
        </div>
        {vue !== "liste" && (
          <div className="flex items-center gap-1">
            <Bouton
              variante="discret"
              taille="petit"
              onClick={precedent}
              aria-label={tr("Période précédente")}
              className="w-9 px-0"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Bouton>
            <Bouton
              variante="secondaire"
              taille="petit"
              onClick={() => setReference(aujourdhui)}
            >
              {tr("Aujourd'hui")}
            </Bouton>
            <Bouton
              variante="discret"
              taille="petit"
              onClick={suivant}
              aria-label={tr("Période suivante")}
              className="w-9 px-0"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Bouton>
          </div>
        )}
        <h2 className="font-display text-lg font-semibold text-encre">
          {majuscule(titrePeriode)}
        </h2>
        <Bouton
          variante={voletBrouillons ? "principal" : "secondaire"}
          taille="petit"
          className="ml-auto"
          aria-expanded={voletBrouillons}
          aria-controls="volet-brouillons"
          onClick={() => setVoletBrouillons((v) => !v)}
          icone={<FileText className="h-3.5 w-3.5" aria-hidden="true" />}
        >
          {tr("Brouillons")}{" "}
          <span
            className={
              voletBrouillons ? "text-white/70" : "text-texte-secondaire"
            }
          >
            {brouillons.length}
          </span>
        </Bouton>
      </div>

      {/* Filtres */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label={tr("Filtrer par réseau")}
        >
          {RESEAUX.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reseaux.includes(r)}
              onClick={() =>
                setReseaux((l) =>
                  l.includes(r) ? l.filter((x) => x !== r) : [...l, r],
                )
              }
              className={classeFiltre(reseaux.includes(r))}
            >
              <IconeReseau reseau={r} taille="mini" />
              {LIBELLE_RESEAU[r]}
            </button>
          ))}
        </div>
        <div className="flex gap-2 lg:ml-auto">
          <div className="min-w-0 flex-1 lg:w-44 lg:flex-none">
            <select
              value={statut}
              onChange={(e) =>
                setStatut(e.target.value as StatutPublication | "")
              }
              className={`${CLASSES_CHAMP} min-h-9`}
              aria-label={tr("Filtrer par statut")}
            >
              <option value="">{tr("Tous les statuts")}</option>
              {(
                Object.keys(LIBELLE_STATUT_PUBLICATION) as StatutPublication[]
              ).map((s) => (
                <option key={s} value={s}>
                  {tr(LIBELLE_STATUT_PUBLICATION[s])}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 flex-1 lg:w-44 lg:flex-none">
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              className={`${CLASSES_CHAMP} min-h-9`}
              aria-label={tr("Filtrer par thème")}
            >
              <option value="">{tr("Tous les thèmes")}</option>
              {themes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          {filtresActifs && (
            <Bouton
              variante="discret"
              taille="petit"
              onClick={() => {
                setReseaux([]);
                setStatut("");
                setTheme("");
              }}
            >
              {tr("Effacer")}
            </Bouton>
          )}
        </div>
      </div>

      {message && (
        <div
          role={message.ok ? "status" : "alert"}
          className={`flex items-start justify-between gap-3 rounded-lg p-3 text-sm ${message.ok ? "bg-succes-pastel text-succes-pastel-texte" : "bg-erreur-pastel text-erreur-pastel-texte"}`}
        >
          <p>{message.texte}</p>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label={tr("Fermer le message")}
            className="shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <div
        className={
          voletBrouillons ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]" : ""
        }
      >
        <div className="min-w-0 space-y-3">
          {vue === "mois" && (
            <div className="overflow-x-auto rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]">
              <div className="grid min-w-[700px] grid-cols-7">
                {JOURS.map((j) => (
                  <div
                    key={j}
                    className="border-b border-bordure px-2 py-2 text-xs font-medium text-texte-secondaire"
                  >
                    {tr(j)}
                  </div>
                ))}
                {Array.from({ length: 42 }, (_, i) =>
                  ajouter(lundi(premierDuMois(reference)), i),
                ).map((d, i) => {
                  const elements = parJour.get(d) ?? [];
                  const horsMois = d.slice(0, 7) !== reference.slice(0, 7);
                  return caseJour(
                    d,
                    `min-h-28 space-y-1 p-1.5 ${i % 7 !== 6 ? "border-r" : ""} ${i < 35 ? "border-b" : ""} border-bordure ${horsMois ? "bg-brume/50" : ""} ${d < aujourdhui ? "" : "hover:bg-brume/40"}`,
                    <>
                      <div className="flex items-center justify-between">
                        {boutonAjout(d)}
                        <span
                          className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs tabular-nums ${
                            d === aujourdhui
                              ? "bg-encre font-semibold text-white"
                              : horsMois
                                ? "text-gris"
                                : "text-texte-secondaire"
                          }`}
                        >
                          {Number(d.slice(8))}
                        </span>
                      </div>
                      {elements.slice(0, 3).map((p) => element(p, "compact"))}
                      {elements.length > 3 && (
                        <button
                          type="button"
                          onClick={() => {
                            setReference(d);
                            setVue("semaine");
                          }}
                          className="text-[11px] font-medium text-texte-secondaire hover:text-encre"
                        >
                          {elements.length - 3 > 1 ? tr("+ {n} autres", { n: elements.length - 3 }) : tr("+ 1 autre")}
                        </button>
                      )}
                    </>,
                  );
                })}
              </div>
            </div>
          )}

          {vue === "semaine" && (
            <div className="grid gap-2 lg:grid-cols-7">
              {Array.from({ length: 7 }, (_, i) =>
                ajouter(debutSemaine, i),
              ).map((d) => {
                const elements = parJour.get(d) ?? [];
                return caseJour(
                  d,
                  `min-h-16 rounded-lg border bg-carte p-2 lg:min-h-80 ${d === aujourdhui ? "border-encre" : "border-bordure"}`,
                  <>
                    <div className="mb-2 flex items-center justify-between">
                      <p
                        className={`text-xs font-medium capitalize ${d === aujourdhui ? "text-encre" : "text-texte-secondaire"}`}
                      >
                        {libelleJour(d)}
                      </p>
                      {boutonAjout(d)}
                    </div>
                    <div className="space-y-1.5">
                      {elements.length === 0 ? (
                        <p className="text-xs text-texte-secondaire lg:hidden">
                          {d >= aujourdhui ? tr("Rien de prévu") : "—"}
                        </p>
                      ) : (
                        elements.map((p) => element(p))
                      )}
                    </div>
                  </>,
                );
              })}
            </div>
          )}

          {vue === "liste" && (
            <Liste
              publications={visibles}
              toutes={publications.length}
              parJour={parJour}
              aujourdhui={aujourdhui}
              element={element}
            />
          )}

          <p className="text-xs text-texte-secondaire">
            {grandEcran
              ? tr("Glissez une publication sur un autre jour pour la déplacer, ou cliquez sur un jour libre pour en créer une.")
              : tr("Ouvrez une publication pour changer sa date.")}
          </p>
        </div>

        {voletBrouillons && (
          <aside
            id="volet-brouillons"
            className="h-fit rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] lg:sticky lg:top-4"
          >
            <div className="flex items-center justify-between border-b border-bordure px-4 py-3">
              <h2 className="font-display text-base font-semibold text-encre">
                {tr("Brouillons")}
              </h2>
              <Bouton
                variante="discret"
                taille="petit"
                className="w-8 px-0"
                onClick={() => setVoletBrouillons(false)}
                aria-label={tr("Fermer les brouillons")}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Bouton>
            </div>
            {brouillons.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-texte-secondaire">
                {tr("Aucun brouillon.")}
              </p>
            ) : (
              <div className="max-h-[70vh] space-y-1.5 overflow-y-auto p-3">
                {brouillons.map((p) => (
                  <div key={p.id}>
                    {element({
                      ...p,
                      heure: p.prevueLe
                        ? `${libelleCourt(utcVersLocal(p.prevueLe, fuseau).date)} ${utcVersLocal(p.prevueLe, fuseau).heure}`
                        : undefined,
                    })}
                    {!p.prevueLe && (
                      <p className="mt-0.5 px-1 text-[11px] text-texte-secondaire">
                        {p.statut === "a_valider"
                          ? tr("À valider : publiée dès sa validation")
                          : grandEcran ? tr("Sans date : glissez-le sur un jour") : tr("Sans date")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

function PointStatut({ statut }: { statut: StatutPublication }) {
  const tr = useT();
  const couleur: Record<string, string> = {
    succes: "bg-succes",
    attention: "bg-attention",
    erreur: "bg-erreur",
    info: "bg-bleu",
    neutre: "bg-gris",
  };
  return (
    <span
      className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${couleur[TON_STATUT_PUBLICATION[statut]]}`}
      title={tr(LIBELLE_STATUT_PUBLICATION[statut])}
    >
      <span className="sr-only">{tr(LIBELLE_STATUT_PUBLICATION[statut])}</span>
    </span>
  );
}

function VignetteCalendrier({
  vignette,
  reseau,
  taille,
}: {
  vignette?: PublicationCalendrier["vignette"];
  reseau?: Reseau;
  taille: "petite" | "normale";
}) {
  const dim = taille === "petite" ? "h-7 w-7" : "h-10 w-10";
  if (!vignette) {
    return (
      <span
        className={`flex ${dim} shrink-0 items-center justify-center rounded bg-brume text-texte-secondaire`}
      >
        {reseau ? (
          <IconeReseau reseau={reseau} taille="mini" />
        ) : (
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </span>
    );
  }
  if (vignette.type === "video") {
    return (
      <span
        className={`relative ${dim} shrink-0 overflow-hidden rounded bg-encre`}
      >
        <video
          src={`${vignette.url}#t=0.5`}
          preload="metadata"
          muted
          playsInline
          className="h-full w-full object-cover"
        />
        <Film
          className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 text-white"
          aria-hidden="true"
        />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- URL signée temporaire du stockage privé
    <img
      src={vignette.url}
      alt=""
      loading="lazy"
      className={`${dim} shrink-0 rounded bg-brume object-cover`}
    />
  );
}

function Liste({
  publications,
  toutes,
  parJour,
  aujourdhui,
  element,
}: {
  publications: PublicationCalendrier[];
  toutes: number;
  parJour: Map<string, (PublicationCalendrier & { heure: string })[]>;
  aujourdhui: string;
  element: (p: Element) => ReactNode;
}) {
  const tr = useT();
  const locale = localeDe(useLangue());
  const libelleJour = (d: string) => libelleJourL(d, locale);
  const majuscule = (texte: string) => majusculeL(texte, locale);
  const sansDate = publications.filter((p) => !p.prevueLe);
  const jours = [...parJour.keys()].sort();
  const aVenir = jours.filter((d) => d >= aujourdhui);
  const passes = jours.filter((d) => d < aujourdhui).reverse();
  if (publications.length === 0) {
    return toutes === 0 ? (
      <PageVide
        icone={<FileText className="h-5 w-5" aria-hidden="true" />}
        titre={tr("Aucune publication pour l'instant")}
        aide={tr("Préparez votre première publication : un texte commun, puis une version adaptée à chaque réseau.")}
        action={
          <Link
            href="/dashboard/publication/nouvelle"
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-encre px-4 text-sm font-medium text-white hover:bg-encre-survol"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> {tr("Nouvelle publication")}
          </Link>
        }
      />
    ) : (
      <p className="rounded-lg border border-dashed border-bordure-forte bg-carte p-8 text-center text-sm text-texte-secondaire">
        {tr("Aucune publication ne correspond à ces filtres.")}
      </p>
    );
  }
  const bloc = (cle: string, titre: string, liste: Element[]) => (
    <section key={cle} className="space-y-1.5">
      <h3 className="text-xs font-medium text-texte-secondaire">
        {majuscule(titre)}
      </h3>
      {liste.map((p) => element(p))}
    </section>
  );
  return (
    <div className="space-y-4">
      {aVenir.length === 0 && sansDate.length === 0 && (
        <p className="text-sm text-texte-secondaire">
          {tr("Rien de prévu dans les jours à venir.")}
        </p>
      )}
      {aVenir.map((d) =>
        bloc(
          d,
          d === aujourdhui ? `${tr("Aujourd'hui")} — ${libelleJour(d)}` : libelleJour(d),
          parJour.get(d)!,
        ),
      )}
      {sansDate.length > 0 && bloc("sans-date", tr("Sans date"), sansDate)}
      {passes.length > 0 && (
        <details className="rounded-lg border border-bordure bg-carte p-3">
          <summary className="cursor-pointer text-sm font-medium text-encre">
            {tr("Publications passées")}
          </summary>
          <div className="mt-3 space-y-4">
            {passes.map((d) => bloc(d, libelleJour(d), parJour.get(d)!))}
          </div>
        </details>
      )}
    </div>
  );
}

function abonnerLargeur(rappel: () => void) {
  const requete = window.matchMedia("(min-width: 768px)");
  requete.addEventListener("change", rappel);
  return () => requete.removeEventListener("change", rappel);
}

function lireGrandEcran() {
  return window.matchMedia("(min-width: 768px)").matches;
}

// Première lettre en majuscule seulement (« Mardi 22 décembre », jamais « Mardi 22 Décembre »).
function majusculeL(texte: string, locale: string): string {
  return texte.charAt(0).toLocaleUpperCase(locale) + texte.slice(1);
}
