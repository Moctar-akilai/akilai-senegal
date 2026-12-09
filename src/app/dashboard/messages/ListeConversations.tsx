"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X, PauseCircle, UserRoundCheck } from "lucide-react";
import { estTransfereeNonTraitee, type ConversationListe, type FiltresBoite } from "@/lib/canaux/boite";
import { heureListe, infosCanal, LIBELLES_STATUT, nomContact } from "./format";
import type { ModeActualisation } from "./useActualisation";

// Indicateur discret du mode d'actualisation.
function IndicateurMode({ mode }: { mode: ModeActualisation }) {
  const direct = mode === "direct";
  const libelle = direct ? "En direct" : mode === "connexion" ? "Connexion…" : "Actualisation toutes les 30 s";
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[11px] text-texte-secondaire"
      title={direct ? "Les nouveaux messages s'affichent dès leur arrivée." : "Le direct est indisponible : la liste se met à jour toutes les 30 secondes."}
      role="status"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${direct ? "bg-succes" : mode === "connexion" ? "bg-gris-chaud" : "bg-attention"}`} aria-hidden="true" />
      {libelle}
    </span>
  );
}

const CLASSE_PUCE =
  "inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors";

function Puce({ actif, onClick, children }: { actif: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={actif}
      className={`${CLASSE_PUCE} ${
        actif ? "border-indigo-moyen bg-indigo-moyen text-blanc-casse" : "border-bordure bg-carte text-encre hover:bg-bordure/60"
      }`}
    >
      {children}
    </button>
  );
}

function ChoixPuce({
  valeur,
  libelleVide,
  options,
  onChange,
  etiquette,
}: {
  valeur: string;
  libelleVide: string;
  options: { valeur: string; libelle: string }[];
  onChange: (v: string) => void;
  etiquette: string;
}) {
  return (
    <select
      value={valeur}
      onChange={(e) => onChange(e.target.value)}
      aria-label={etiquette}
      className={`${CLASSE_PUCE} appearance-none pr-3 outline-none focus:border-argile-forte ${
        valeur ? "border-indigo-moyen bg-indigo-moyen text-blanc-casse" : "border-bordure bg-carte text-encre"
      }`}
    >
      <option value="">{libelleVide}</option>
      {options.map((o) => (
        <option key={o.valeur} value={o.valeur}>
          {o.libelle}
        </option>
      ))}
    </select>
  );
}

export function ListeConversations({
  conversations,
  filtres,
  etiquettesConnues,
  canaux,
  idChoisi,
  mode,
}: {
  conversations: ConversationListe[];
  filtres: FiltresBoite;
  etiquettesConnues: string[];
  canaux: string[];
  idChoisi: string;
  mode: ModeActualisation;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [recherche, setRecherche] = useState(filtres.q);
  const [enCours, demarrer] = useTransition();

  function changer(modifs: Record<string, string>) {
    const p = new URLSearchParams(searchParams.toString());
    for (const [cle, valeur] of Object.entries(modifs)) {
      if (valeur) p.set(cle, valeur);
      else p.delete(cle);
    }
    const qs = p.toString();
    demarrer(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  // Recherche lancée 350 ms après la dernière frappe.
  useEffect(() => {
    if (recherche.trim() === filtres.q) return;
    const t = setTimeout(() => changer({ q: recherche.trim() }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recherche]);

  // Garde les filtres en ouvrant une conversation.
  function lienConversation(id: string) {
    const p = new URLSearchParams(searchParams.toString());
    p.set("c", id);
    return `${pathname}?${p.toString()}`;
  }

  const filtreActif = Boolean(filtres.q || filtres.canal || filtres.statut || filtres.pause || filtres.nonLus || filtres.etiquette);

  return (
    <>
      <div className="shrink-0 space-y-3 border-b border-bordure px-4 pb-3 pt-4">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-xl font-semibold text-encre">Boîte de réception</h1>
          {enCours ? <span className="text-xs text-texte-secondaire">Mise à jour…</span> : <IndicateurMode mode={mode} />}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gris-chaud" aria-hidden="true" />
          <input
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Nom, numéro ou message…"
            aria-label="Rechercher une conversation"
            className="w-full rounded-lg border border-bordure bg-sable py-2 pl-9 pr-9 text-base outline-none focus:border-argile-forte sm:text-sm"
          />
          {recherche && (
            <button
              type="button"
              onClick={() => setRecherche("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gris-chaud hover:text-encre"
              aria-label="Effacer la recherche"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]">
          <Puce actif={filtres.nonLus} onClick={() => changer({ nonlus: filtres.nonLus ? "" : "1" })}>
            Non lus
          </Puce>
          <Puce actif={filtres.pause} onClick={() => changer({ pause: filtres.pause ? "" : "1" })}>
            IA en pause
          </Puce>
          <ChoixPuce
            etiquette="Statut"
            valeur={filtres.statut}
            libelleVide="Tous les statuts"
            options={Object.entries(LIBELLES_STATUT).map(([valeur, libelle]) => ({ valeur, libelle }))}
            onChange={(v) => changer({ statut: v })}
          />
          {canaux.length > 0 && (
            <ChoixPuce
              etiquette="Canal"
              valeur={filtres.canal}
              libelleVide="Tous les canaux"
              options={canaux.map((c) => ({ valeur: c, libelle: infosCanal(c).libelle }))}
              onChange={(v) => changer({ canal: v })}
            />
          )}
          {etiquettesConnues.length > 0 && (
            <ChoixPuce
              etiquette="Étiquette"
              valeur={filtres.etiquette}
              libelleVide="Étiquettes"
              options={etiquettesConnues.map((e) => ({ valeur: e, libelle: e }))}
              onChange={(v) => changer({ etiquette: v })}
            />
          )}
        </div>
      </div>

      <ul className="flex-1 overflow-y-auto" aria-label="Conversations">
        {conversations.length === 0 && (
          <li className="px-6 py-12 text-center text-sm text-texte-secondaire">
            {filtreActif ? (
              <>
                Aucune conversation ne correspond.{" "}
                <button
                  type="button"
                  className="font-medium text-argile-forte underline-offset-2 hover:underline"
                  onClick={() => {
                    setRecherche("");
                    changer({ q: "", canal: "", statut: "", pause: "", nonlus: "", etiquette: "" });
                  }}
                >
                  Effacer les filtres
                </button>
              </>
            ) : (
              "Aucune conversation pour l'instant. Dès qu'un client vous écrira, elle apparaîtra ici."
            )}
          </li>
        )}
        {conversations.map((c) => {
          const canal = infosCanal(c.canal, Boolean(c.publication_id));
          const Icone = canal.icone;
          const transferee = estTransfereeNonTraitee(c);
          const choisie = c.id === idChoisi;
          const nonLu = c.non_lus > 0;
          return (
            <li key={c.id}>
              <Link
                href={lienConversation(c.id)}
                scroll={false}
                aria-current={choisie ? "true" : undefined}
                className={`flex gap-3 border-b border-bordure/70 px-4 py-3 transition-colors ${
                  choisie ? "bg-bordure/70" : transferee ? "bg-attention-pastel/50 hover:bg-attention-pastel/80" : "hover:bg-sable"
                }`}
              >
                <span
                  className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${canal.couleur}`}
                  title={canal.libelle}
                >
                  <Icone className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  <span className="sr-only">{canal.libelle}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate text-sm ${nonLu ? "font-semibold text-encre" : "font-medium text-encre"}`}>
                      {nomContact(c.contact)}
                    </span>
                    <span className={`shrink-0 text-xs ${nonLu ? "font-medium text-argile-forte" : "text-texte-secondaire"}`}>
                      {heureListe(c.dernier_message_le)}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className={`truncate text-sm ${nonLu ? "text-encre" : "text-texte-secondaire"}`}>
                      {c.dernier_message_apercu || "—"}
                    </span>
                    {nonLu && (
                      <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-argile px-1.5 text-[11px] font-semibold text-white">
                        {c.non_lus > 99 ? "99+" : c.non_lus}
                        <span className="sr-only"> non lus</span>
                      </span>
                    )}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {transferee ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-attention-pastel px-2 py-0.5 text-[11px] font-medium text-attention-pastel-texte">
                        <UserRoundCheck className="h-3 w-3" aria-hidden="true" />
                        Transférée à l&apos;équipe
                      </span>
                    ) : (
                      !c.ia_active && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-neutre-pastel px-2 py-0.5 text-[11px] font-medium text-neutre-pastel-texte">
                          <PauseCircle className="h-3 w-3" aria-hidden="true" />
                          IA en pause
                        </span>
                      )
                    )}
                    {c.statut !== "ouvert" && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          c.statut === "resolu" ? "bg-succes-pastel text-succes-pastel-texte" : "bg-bordure text-encre"
                        }`}
                      >
                        {LIBELLES_STATUT[c.statut] ?? c.statut}
                      </span>
                    )}
                    {c.etiquettes.slice(0, 3).map((e) => (
                      <span key={e} className="rounded-full border border-bordure px-2 py-0.5 text-[11px] text-texte-secondaire">
                        {e}
                      </span>
                    ))}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
