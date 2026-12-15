"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { utcVersLocal } from "@/lib/fuseau";
import { RESEAUX, type Reseau, type StatutPublication } from "@/lib/canaux/publication/types";
import { COULEUR_RESEAU, COULEUR_STATUT, couleurTheme, LIBELLE_RESEAU, LIBELLE_STATUT } from "@/lib/publication/regles";

// Calendrier des publications : vues mois, semaine et liste ; filtres par
// réseau, statut et thème ; couleur par réseau (pastilles) et par thème
// (liseré) ; glisser-déposer pour changer la date (ordinateur), avec
// confirmation si la publication est déjà validée. Sur téléphone : la liste
// par défaut, et une semaine affichée jour par jour.

export type PublicationCalendrier = {
  id: string;
  titre: string;
  theme: string | null;
  statut: StatutPublication;
  prevueLe: string | null;
  reseaux: { reseau: Reseau; statut: StatutPublication }[];
};

type Vue = "mois" | "semaine" | "liste";
const JOURS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const DEPLACABLES: StatutPublication[] = ["brouillon", "a_valider", "planifie", "echec"];

// Calcul de dates sur des jours « AAAA-MM-JJ » (sans fuseau).
function jour(d: string) {
  const [a, m, j] = d.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j));
}
const versTexte = (d: Date) => d.toISOString().slice(0, 10);
const ajouter = (d: string, n: number) => versTexte(new Date(jour(d).getTime() + n * 86_400_000));
const lundi = (d: string) => ajouter(d, -((jour(d).getUTCDay() + 6) % 7));
const premierDuMois = (d: string) => `${d.slice(0, 7)}-01`;
function moisSuivant(d: string, n: number) {
  const x = jour(premierDuMois(d));
  x.setUTCMonth(x.getUTCMonth() + n);
  return versTexte(x);
}
const libelleMois = (d: string) => new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(jour(d));
const libelleJour = (d: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(jour(d));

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
  const [choixVue, setVue] = useState<Vue | null>(null);
  // Sur ordinateur, la vue mois par défaut ; la liste sur téléphone.
  const grandEcran = useSyncExternalStore(abonnerLargeur, lireGrandEcran, () => false);
  const vue: Vue = choixVue ?? vueDemandee ?? (grandEcran ? "mois" : "liste");
  const [reference, setReference] = useState(aujourdhui);
  const [reseaux, setReseaux] = useState<Reseau[]>([]);
  const [statut, setStatut] = useState<StatutPublication | "">("");
  const [theme, setTheme] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [glisse, setGlisse] = useState<string | null>(null);


  const themes = useMemo(() => [...new Set(publications.map((p) => p.theme).filter((t): t is string => !!t))].sort(), [publications]);
  const visibles = publications.filter(
    (p) =>
      (reseaux.length === 0 || p.reseaux.some((r) => reseaux.includes(r.reseau))) &&
      (!statut || p.statut === statut) &&
      (!theme || p.theme === theme)
  );
  const parJour = useMemo(() => {
    const m = new Map<string, (PublicationCalendrier & { heure: string })[]>();
    for (const p of visibles) {
      if (!p.prevueLe) continue;
      const l = utcVersLocal(p.prevueLe, fuseau);
      (m.get(l.date) ?? m.set(l.date, []).get(l.date)!).push({ ...p, heure: l.heure });
    }
    for (const l of m.values()) l.sort((a, b) => a.heure.localeCompare(b.heure));
    return m;
  }, [visibles, fuseau]);

  async function deplacer(id: string, date: string) {
    const p = publications.find((x) => x.id === id);
    if (!p?.prevueLe) return;
    const { heure, date: avant } = utcVersLocal(p.prevueLe, fuseau);
    if (avant === date) return;
    setMessage(null);
    let r = await ecrireDashboard("publication.changerDate", { id, date, heure });
    if (!r.ok && (r.details as { confirmation?: boolean } | undefined)?.confirmation) {
      if (!confirm(`« ${p.titre} » est déjà validée. La déplacer au ${libelleJour(date)} à ${heure} ?`)) return;
      r = await ecrireDashboard("publication.changerDate", { id, date, heure, confirme: true });
    }
    if (!r.ok) return setMessage({ ok: false, texte: r.error });
    setMessage({ ok: true, texte: `Déplacée au ${libelleJour(date)} à ${heure}.` });
    router.refresh();
  }

  const classeOnglet = (actif: boolean) => `rounded-lg px-3 py-1.5 text-sm font-medium ${actif ? "bg-encre text-blanc-casse" : "text-texte-secondaire hover:bg-bordure/60"}`;
  const classeFiltre = (actif: boolean) => `rounded-full px-3 py-1 text-xs font-medium ${actif ? "bg-encre text-blanc-casse" : "bg-bordure/70 text-encre hover:bg-bordure"}`;

  // Fonctions de rendu (pas des composants) : un composant recréé à chaque
  // rendu serait remonté en plein glisser-déposer.
  const element = (p: PublicationCalendrier & { heure?: string }, compact = false) => {
    const couleur = couleurTheme(p.theme);
    const deplacable = DEPLACABLES.includes(p.statut) && !!p.prevueLe;
    return (
      <Link
        key={p.id}
        href={`/dashboard/publication/${p.id}`}
        draggable={deplacable}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", p.id);
          setGlisse(p.id);
        }}
        onDragEnd={() => setGlisse(null)}
        className={`block rounded-md border border-bordure bg-carte px-2 py-1 text-left hover:border-argile-forte ${deplacable ? "cursor-grab" : ""} ${glisse === p.id ? "opacity-50" : ""}`}
        style={couleur ? { borderLeft: `4px solid ${couleur}` } : undefined}
        title={`${p.titre} — ${LIBELLE_STATUT[p.statut]}`}
      >
        <span className="flex items-center gap-1">
          {p.reseaux.map((r) => (
            <span key={r.reseau} className={`h-2 w-2 shrink-0 rounded-full ${COULEUR_RESEAU[r.reseau].point}`} aria-label={LIBELLE_RESEAU[r.reseau]} />
          ))}
          {p.heure && <span className="text-[11px] tabular-nums text-texte-secondaire">{p.heure}</span>}
        </span>
        <span className={`block truncate ${compact ? "text-[11px]" : "text-sm"} text-encre`}>{p.titre}</span>
        {!compact && <span className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[11px] ${COULEUR_STATUT[p.statut]}`}>{LIBELLE_STATUT[p.statut]}</span>}
      </Link>
    );
  };

  const caseJour = (date: string, className: string, children: React.ReactNode) => (
    <div
      key={date}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("text/plain");
        setGlisse(null);
        if (id) deplacer(id, date);
      }}
      className={className}
    >
      {children}
    </div>
  );

  // Navigation.
  const debutSemaine = lundi(reference);
  const titrePeriode =
    vue === "mois" ? libelleMois(reference) : vue === "semaine" ? `Semaine du ${libelleJour(debutSemaine)}` : "Toutes les publications";
  const precedent = () => setReference(vue === "mois" ? moisSuivant(reference, -1) : ajouter(reference, -7));
  const suivant = () => setReference(vue === "mois" ? moisSuivant(reference, 1) : ajouter(reference, 7));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-1 rounded-lg bg-bordure/40 p-1">
          {(["mois", "semaine", "liste"] as const).map((v) => (
            <button key={v} type="button" onClick={() => setVue(v)} className={classeOnglet(vue === v)}>
              {v === "mois" ? "Mois" : v === "semaine" ? "Semaine" : "Liste"}
            </button>
          ))}
        </div>
        <Link
          href="/dashboard/publication/nouvelle"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile"
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Nouvelle publication
        </Link>
      </div>

      <div className="space-y-2 rounded-lg border border-bordure bg-carte p-3">
        <div className="flex flex-wrap gap-2">
          {RESEAUX.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setReseaux((l) => (l.includes(r) ? l.filter((x) => x !== r) : [...l, r]))}
              className={`${classeFiltre(reseaux.includes(r))} inline-flex items-center gap-1.5`}
            >
              <span className={`h-2 w-2 rounded-full ${COULEUR_RESEAU[r].point}`} aria-hidden="true" />
              {LIBELLE_RESEAU[r]}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            value={statut}
            onChange={(e) => setStatut(e.target.value as StatutPublication | "")}
            className="rounded-lg border border-bordure bg-carte px-3 py-1.5 text-sm"
            aria-label="Filtrer par statut"
          >
            <option value="">Tous les statuts</option>
            {(Object.keys(LIBELLE_STATUT) as StatutPublication[]).map((s) => (
              <option key={s} value={s}>
                {LIBELLE_STATUT[s]}
              </option>
            ))}
          </select>
          <select value={theme} onChange={(e) => setTheme(e.target.value)} className="rounded-lg border border-bordure bg-carte px-3 py-1.5 text-sm" aria-label="Filtrer par thème">
            <option value="">Tous les thèmes</option>
            {themes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          {themes.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 text-xs text-texte-secondaire">
              {themes.slice(0, 6).map((t) => (
                <span key={t} className="inline-flex items-center gap-1">
                  <span className="h-3 w-1 rounded" style={{ background: couleurTheme(t)! }} aria-hidden="true" />
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {message && <p className={`text-sm ${message.ok ? "text-succes" : "text-erreur"}`}>{message.texte}</p>}

      {vue !== "liste" && (
        <div className="flex items-center justify-between">
          <button type="button" onClick={precedent} className="rounded-lg p-2 hover:bg-bordure/60" aria-label="Période précédente">
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="text-center">
            <p className="font-medium capitalize text-encre">{titrePeriode}</p>
            <button type="button" onClick={() => setReference(aujourdhui)} className="text-xs text-texte-secondaire underline">
              Aujourd&apos;hui
            </button>
          </div>
          <button type="button" onClick={suivant} className="rounded-lg p-2 hover:bg-bordure/60" aria-label="Période suivante">
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      )}

      {vue === "mois" && (
        <div className="overflow-x-auto">
          <div className="grid min-w-[640px] grid-cols-7 gap-px overflow-hidden rounded-lg border border-bordure bg-bordure">
            {JOURS.map((j) => (
              <div key={j} className="bg-sable px-2 py-1 text-xs font-medium text-texte-secondaire">
                {j}
              </div>
            ))}
            {Array.from({ length: 42 }, (_, i) => ajouter(lundi(premierDuMois(reference)), i)).map((d) => {
              const elements = parJour.get(d) ?? [];
              const horsMois = d.slice(0, 7) !== reference.slice(0, 7);
              return caseJour(d, `min-h-24 space-y-1 p-1 ${horsMois ? "bg-sable/60" : "bg-carte"}`, <>
                  <p className={`text-right text-[11px] ${d === aujourdhui ? "font-semibold text-argile-forte" : "text-texte-secondaire"}`}>{Number(d.slice(8))}</p>
                  {elements.slice(0, 3).map((p) => (
                    element(p, true)
                  ))}
                  {elements.length > 3 && (
                    <button type="button" onClick={() => { setReference(d); setVue("semaine"); }} className="text-[11px] text-texte-secondaire underline">
                      + {elements.length - 3} autre(s)
                    </button>
                  )}
                </>);
            })}
          </div>
        </div>
      )}

      {vue === "semaine" && (
        <div className="grid gap-2 lg:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => ajouter(debutSemaine, i)).map((d) => {
            const elements = parJour.get(d) ?? [];
            return caseJour(d, "min-h-16 rounded-lg border border-bordure bg-carte p-2 lg:min-h-64", <>
                <p className={`mb-2 text-xs font-medium capitalize ${d === aujourdhui ? "text-argile-forte" : "text-texte-secondaire"}`}>{libelleJour(d)}</p>
                <div className="space-y-1.5">
                  {elements.length === 0 ? <p className="text-xs text-texte-secondaire lg:hidden">Rien de prévu</p> : elements.map((p) => element(p))}
                </div>
              </>);
          })}
        </div>
      )}

      {vue === "liste" && <Liste publications={visibles} parJour={parJour} aujourdhui={aujourdhui} element={element} />}

      <p className="text-xs text-texte-secondaire">
        Glissez une publication sur un autre jour pour la déplacer (sur ordinateur). Sur téléphone, ouvrez-la pour changer sa date.
      </p>
    </div>
  );
}

function Liste({
  publications,
  parJour,
  aujourdhui,
  element,
}: {
  publications: PublicationCalendrier[];
  parJour: Map<string, (PublicationCalendrier & { heure: string })[]>;
  aujourdhui: string;
  element: (p: PublicationCalendrier & { heure?: string }) => React.ReactNode;
}) {
  const sansDate = publications.filter((p) => !p.prevueLe);
  const jours = [...parJour.keys()].sort();
  const aVenir = jours.filter((d) => d >= aujourdhui);
  const passes = jours.filter((d) => d < aujourdhui).reverse();
  if (publications.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
        Aucune publication pour l&apos;instant.{" "}
        <Link href="/dashboard/publication/nouvelle" className="font-medium text-encre underline">
          Créer une publication
        </Link>
      </div>
    );
  }
  const bloc = (cle: string, titre: string, liste: (PublicationCalendrier & { heure?: string })[]) => (
    <section key={cle} className="space-y-1.5">
      <h3 className="text-xs font-medium capitalize text-texte-secondaire">{titre}</h3>
      {liste.map((p) => (
        element(p)
      ))}
    </section>
  );
  return (
    <div className="space-y-4">
      {sansDate.length > 0 && bloc("sans-date", "Sans date", sansDate)}
      {aVenir.map((d) => (
        bloc(d, d === aujourdhui ? `Aujourd'hui — ${libelleJour(d)}` : libelleJour(d), parJour.get(d)!)
      ))}
      {passes.length > 0 && (
        <details className="rounded-lg border border-bordure bg-carte p-3">
          <summary className="cursor-pointer text-sm font-medium text-encre">Publications passées</summary>
          <div className="mt-3 space-y-4">
            {passes.map((d) => (
              bloc(d, libelleJour(d), parJour.get(d)!)
            ))}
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
