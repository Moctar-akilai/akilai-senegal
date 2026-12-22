"use client";

import { Bot, CalendarDays, Repeat } from "lucide-react";
import {
  LIBELLE_ORIGINE,
  LIBELLE_STATUT_RDV,
  estJourneeEntiere,
  heureLocale,
  joursDeLaVue,
  libelleJour,
  parJour,
  type EvenementAgenda,
  type VueAgenda,
} from "@/lib/agenda/agenda-commun";
import { utcVersLocal } from "@/lib/fuseau";

export type { EvenementAgenda };

// Grille de l'agenda (Jour, Semaine, Mois) dans le fuseau de l'entreprise.
// L'origine se lit à la couleur ET à l'icône (jamais à la couleur seule) :
// assistant = bleu + robot, AkilAI = encre, Google = contour gris ; un
// rendez-vous annulé est barré, un rendez-vous déplacé porte l'icône de
// répétition.

const HEURE_DEBUT = 7;
const HEURE_FIN = 21;
const HAUTEUR_HEURE = 48;

function classesEvenement(e: EvenementAgenda) {
  if (e.statut === "annule") return "border border-dashed border-bordure-forte bg-carte text-texte-secondaire line-through";
  if (e.origine === "assistant") return "bg-bleu-pale text-encre border-l-[3px] border-bleu";
  if (e.origine === "akilai") return "bg-encre text-white";
  return "border border-bordure-forte bg-carte text-encre";
}

function IconesEvenement({ e }: { e: EvenementAgenda }) {
  return (
    <>
      {e.origine === "assistant" && <Bot className="h-3 w-3 shrink-0" aria-hidden="true" />}
      {e.origine === "google" && <CalendarDays className="h-3 w-3 shrink-0 text-texte-secondaire" aria-hidden="true" />}
      {e.statut === "deplace" && <Repeat className="h-3 w-3 shrink-0" aria-hidden="true" />}
    </>
  );
}

function etiquette(e: EvenementAgenda, fuseau: string) {
  const heure = estJourneeEntiere(e) ? "Toute la journée" : heureLocale(e.debut, fuseau);
  return `${heure} · ${e.titre} · ${LIBELLE_ORIGINE[e.origine ?? "google"]} · ${LIBELLE_STATUT_RDV[e.statut ?? "confirme"]}`;
}

export function CalendarGrid({
  vue,
  reference,
  aujourdhui,
  evenements,
  fuseau,
  onSelectEvent,
}: {
  vue: Exclude<VueAgenda, "liste">;
  reference: string;
  aujourdhui: string;
  evenements: EvenementAgenda[];
  fuseau: string;
  onSelectEvent: (e: EvenementAgenda) => void;
}) {
  const groupes = parJour(evenements, fuseau);
  if (vue === "mois") return <MoisGrid reference={reference} aujourdhui={aujourdhui} groupes={groupes} fuseau={fuseau} onSelectEvent={onSelectEvent} />;
  return <GrilleHoraire jours={joursDeLaVue(vue, reference)} aujourdhui={aujourdhui} groupes={groupes} fuseau={fuseau} onSelectEvent={onSelectEvent} />;
}

type PropsGrille = { aujourdhui: string; groupes: Map<string, EvenementAgenda[]>; fuseau: string; onSelectEvent: (e: EvenementAgenda) => void };

function MoisGrid({ reference, ...p }: PropsGrille & { reference: string }) {
  const jours = joursDeLaVue("mois", reference);
  const mois = reference.slice(0, 7);
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        <div className="grid grid-cols-7 border-b border-bordure text-center text-xs font-medium text-texte-secondaire">
          {["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"].map((j) => (
            <div key={j} className="py-2">
              {j}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {jours.map((jour) => {
            const liste = p.groupes.get(jour) ?? [];
            const horsMois = jour.slice(0, 7) !== mois;
            const estAujourdhui = jour === p.aujourdhui;
            return (
              <div key={jour} className={`min-h-24 border-b border-r border-bordure p-1.5 ${horsMois ? "bg-brume/50" : ""}`}>
                <div className={`mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs ${estAujourdhui ? "bg-encre font-semibold text-white" : horsMois ? "text-texte-secondaire" : "text-encre"}`}>
                  {Number(jour.slice(8, 10))}
                </div>
                <ul className="space-y-0.5">
                  {liste.slice(0, 3).map((e) => (
                    <li key={e.id}>
                      <button
                        type="button"
                        onClick={() => p.onSelectEvent(e)}
                        title={etiquette(e, p.fuseau)}
                        className={`flex w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-xs ${classesEvenement(e)}`}
                      >
                        <IconesEvenement e={e} />
                        <span className="truncate">
                          {!estJourneeEntiere(e) && <span className="tabular-nums">{heureLocale(e.debut, p.fuseau)} </span>}
                          {e.titre}
                        </span>
                      </button>
                    </li>
                  ))}
                  {liste.length > 3 && <li className="px-1.5 text-xs text-texte-secondaire">+{liste.length - 3} autre{liste.length > 4 ? "s" : ""}</li>}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function GrilleHoraire({ jours, ...p }: PropsGrille & { jours: string[] }) {
  const heures = Array.from({ length: HEURE_FIN - HEURE_DEBUT }, (_, i) => HEURE_DEBUT + i);
  const unJour = jours.length === 1;
  return (
    <div className="overflow-x-auto">
      <div className={unJour ? "" : "min-w-[720px]"}>
        <div className="grid border-b border-bordure" style={{ gridTemplateColumns: `3.5rem repeat(${jours.length}, minmax(0, 1fr))` }}>
          <div />
          {jours.map((jour) => {
            const estAujourdhui = jour === p.aujourdhui;
            const journees = (p.groupes.get(jour) ?? []).filter(estJourneeEntiere);
            return (
              <div key={jour} className="border-l border-bordure px-1 py-2 text-center">
                <p className="text-xs capitalize text-texte-secondaire">{libelleJour(jour, { weekday: "short" })}</p>
                <p className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm ${estAujourdhui ? "bg-encre font-semibold text-white" : "text-encre"}`}>
                  {Number(jour.slice(8, 10))}
                </p>
                {journees.map((e) => (
                  <button key={e.id} type="button" onClick={() => p.onSelectEvent(e)} title={etiquette(e, p.fuseau)} className={`mt-1 flex w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-xs ${classesEvenement(e)}`}>
                    <IconesEvenement e={e} />
                    <span className="truncate">{e.titre}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
        <div className="relative grid" style={{ gridTemplateColumns: `3.5rem repeat(${jours.length}, minmax(0, 1fr))` }}>
          <div>
            {heures.map((h) => (
              <div key={h} className="relative text-right text-xs tabular-nums text-texte-secondaire" style={{ height: HAUTEUR_HEURE }}>
                <span className="absolute -top-2 right-2">{String(h).padStart(2, "0")}:00</span>
              </div>
            ))}
          </div>
          {jours.map((jour) => (
            <ColonneJour key={jour} jour={jour} liste={(p.groupes.get(jour) ?? []).filter((e) => !estJourneeEntiere(e))} heures={heures} {...p} />
          ))}
        </div>
      </div>
    </div>
  );
}

function minutesDansJour(iso: string, jour: string, fuseau: string) {
  const local = utcVersLocal(iso, fuseau);
  const [h, m] = local.heure.split(":").map(Number);
  if (local.date < jour) return 0;
  if (local.date > jour) return 24 * 60;
  return h * 60 + m;
}

function ColonneJour({ jour, liste, heures, ...p }: PropsGrille & { jour: string; liste: EvenementAgenda[]; heures: number[] }) {
  // Événements qui se chevauchent : placés côte à côte (colonnes simples).
  const colonnes: EvenementAgenda[][] = [];
  const placement = new Map<string, number>();
  for (const e of liste) {
    const debut = minutesDansJour(e.debut, jour, p.fuseau);
    let i = colonnes.findIndex((c) => minutesDansJour(c[c.length - 1].fin || c[c.length - 1].debut, jour, p.fuseau) <= debut);
    if (i === -1) {
      colonnes.push([]);
      i = colonnes.length - 1;
    }
    colonnes[i].push(e);
    placement.set(e.id, i);
  }
  const nb = Math.max(1, colonnes.length);
  const debutGrille = HEURE_DEBUT * 60;
  const finGrille = HEURE_FIN * 60;
  const estAujourdhui = jour === p.aujourdhui;
  return (
    <div className={`relative border-l border-bordure ${estAujourdhui ? "bg-bleu-pale/30" : ""}`}>
      {heures.map((h) => (
        <div key={h} className="border-b border-bordure/70" style={{ height: HAUTEUR_HEURE }} />
      ))}
      {liste.map((e) => {
        const debut = Math.max(debutGrille, minutesDansJour(e.debut, jour, p.fuseau));
        const fin = Math.min(finGrille, Math.max(debut + 20, minutesDansJour(e.fin || e.debut, jour, p.fuseau)));
        if (fin <= debutGrille || debut >= finGrille) return null;
        const haut = ((debut - debutGrille) / 60) * HAUTEUR_HEURE;
        const hauteur = Math.max(20, ((fin - debut) / 60) * HAUTEUR_HEURE - 2);
        const col = placement.get(e.id) ?? 0;
        return (
          <button
            key={e.id}
            type="button"
            onClick={() => p.onSelectEvent(e)}
            title={etiquette(e, p.fuseau)}
            className={`absolute overflow-hidden rounded px-1.5 py-0.5 text-left text-xs ${classesEvenement(e)}`}
            style={{ top: haut + 1, height: hauteur, left: `calc(${(col / nb) * 100}% + 2px)`, width: `calc(${100 / nb}% - 4px)` }}
          >
            {hauteur < 40 ? (
              <span className="flex items-center gap-1">
                <IconesEvenement e={e} />
                <span className="tabular-nums">{heureLocale(e.debut, p.fuseau)}</span>
                <span className="truncate font-medium">{e.titre}</span>
              </span>
            ) : (
              <>
                <span className="flex items-center gap-1">
                  <IconesEvenement e={e} />
                  <span className="truncate tabular-nums">{heureLocale(e.debut, p.fuseau)}</span>
                </span>
                <span className="block truncate font-medium">{e.titre}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
