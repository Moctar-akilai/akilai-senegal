"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Clock, Search, X } from "lucide-react";
import {
  canalBoite,
  etatAssistant,
  LIBELLES_CANAUX_BOITE,
  LIBELLES_VUES,
  PAS_CONVERSATIONS,
  type CanalBoite,
  type ConversationListe,
  type FiltresBoite,
} from "@/lib/canaux/boite";
import { heureListe, nomContact } from "./format";
import { AvatarContact } from "./AvatarContact";
import { IconeCanal } from "./IconeCanal";
import { PastilleEtat } from "./PastilleEtat";
import { SousMenuBoite, type CompteursBoite } from "./SousMenuBoite";
import type { ModeActualisation } from "./useActualisation";
import { useLangue, useT } from "@/lib/i18n/contexte";

// Indicateur discret du mode d'actualisation.
function IndicateurMode({ mode }: { mode: ModeActualisation }) {
  const t = useT();
  const direct = mode === "direct";
  const libelle = t(direct ? "En direct" : mode === "connexion" ? "Connexion…" : "Actualisation toutes les 30 s");
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[11px] text-texte-secondaire"
      title={t(direct ? "Les nouveaux messages s'affichent dès leur arrivée." : "Le direct est indisponible : la liste se met à jour toutes les 30 secondes.")}
      role="status"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${direct ? "bg-succes" : mode === "connexion" ? "bg-gris" : "bg-attention"}`} aria-hidden="true" />
      {libelle}
    </span>
  );
}

export function ListeConversations({
  conversations,
  encorePlus,
  filtres,
  etiquettesConnues,
  canaux,
  compteurs,
  idChoisi,
  mode,
}: {
  conversations: ConversationListe[];
  encorePlus: boolean;
  filtres: FiltresBoite;
  etiquettesConnues: string[];
  canaux: CanalBoite[];
  compteurs: CompteursBoite;
  idChoisi: string;
  mode: ModeActualisation;
}) {
  const t = useT();
  const langue = useLangue();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [recherche, setRecherche] = useState(filtres.q);
  const [enCours, demarrer] = useTransition();
  const sentinelle = useRef<HTMLLIElement>(null);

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
    const t = setTimeout(() => changer({ q: recherche.trim(), n: "" }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recherche]);

  // Chargement progressif : 50 conversations de plus quand la fin de la
  // liste devient visible (ou au clic sur « Afficher plus »).
  function afficherPlus() {
    if (!encorePlus || enCours) return;
    changer({ n: String(filtres.nombre + PAS_CONVERSATIONS) });
  }
  useEffect(() => {
    const el = sentinelle.current;
    if (!el || !encorePlus) return;
    const obs = new IntersectionObserver((entrees) => {
      if (entrees.some((e) => e.isIntersecting)) afficherPlus();
    });
    obs.observe(el);
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encorePlus, filtres.nombre, enCours]);

  // Garde les filtres en ouvrant une conversation.
  function lienConversation(id: string) {
    const p = new URLSearchParams(searchParams.toString());
    p.set("c", id);
    return `${pathname}?${p.toString()}`;
  }

  const filtreActif = Boolean(filtres.q || filtres.canal || filtres.vue !== "toutes" || filtres.etiquette);
  const titreFiltre = [
    filtres.canal && t((LIBELLES_CANAUX_BOITE as Record<string, string>)[filtres.canal] ?? filtres.canal),
    filtres.vue !== "toutes" && t(LIBELLES_VUES[filtres.vue])
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <div className="shrink-0 space-y-3 border-b border-bordure px-4 pb-3 pt-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-semibold text-encre">{t("Boîte de réception")}</h1>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            {enCours ? <span className="text-[11px] text-texte-secondaire">{t("Mise à jour…")}</span> : <IndicateurMode mode={mode} />}
            {titreFiltre && <p className="hidden truncate text-xs text-texte-secondaire xl:block">{titreFiltre}</p>}
          </div>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gris" aria-hidden="true" />
          <input
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder={t("Nom, numéro ou message…")}
            aria-label={t("Rechercher une conversation")}
            className="w-full rounded-lg border border-bordure bg-brume py-2 pl-9 pr-9 text-base outline-none focus:border-bleu sm:text-sm"
          />
          {recherche && (
            <button
              type="button"
              onClick={() => setRecherche("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gris hover:text-encre"
              aria-label={t("Effacer la recherche")}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="xl:hidden">
          <SousMenuBoite canaux={canaux} compteurs={compteurs} filtres={filtres} variante="puces" />
        </div>
        {etiquettesConnues.length > 0 && (
          <select
            value={filtres.etiquette}
            onChange={(e) => changer({ etiquette: e.target.value, n: "" })}
            aria-label={t("Étiquette")}
            className={`h-8 rounded-full border px-3 text-xs font-medium outline-none focus:border-bleu ${
              filtres.etiquette ? "border-encre bg-encre text-white" : "border-bordure bg-carte text-encre"
            }`}
          >
            <option value="">{t("Toutes les étiquettes")}</option>
            {etiquettesConnues.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        )}
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto" aria-label={t("Conversations")}>
        {conversations.length === 0 && (
          <li className="px-6 py-12 text-center text-sm text-texte-secondaire">
            {filtreActif ? (
              <>
                {t("Aucune conversation ne correspond.")}{" "}
                <button
                  type="button"
                  className="font-medium text-encre underline-offset-2 hover:underline"
                  onClick={() => {
                    setRecherche("");
                    changer({ q: "", canal: "", vue: "", statut: "", pause: "", nonlus: "", etiquette: "", n: "" });
                  }}
                >
                  {t("Effacer les filtres")}
                </button>
              </>
            ) : (
              t("Aucune conversation pour l'instant. Dès qu'un client vous écrira, elle apparaîtra ici.")
            )}
          </li>
        )}
        {conversations.map((c) => {
          const canal = canalBoite(c.canal, c.publication_id);
          const libelleCanal = canal ? t(LIBELLES_CANAUX_BOITE[canal]) : c.canal;
          const etat = etatAssistant(c);
          const choisie = c.id === idChoisi;
          const nonLu = c.non_lus > 0;
          const nom = nomContact(c.contact, langue);
          return (
            <li key={c.id}>
              <Link
                href={lienConversation(c.id)}
                scroll={false}
                aria-current={choisie ? "true" : undefined}
                className={`flex gap-3 border-b border-bordure/70 px-4 py-3 transition-colors ${
                  choisie ? "bg-bleu-pale" : "hover:bg-brume"
                }`}
              >
                <span className="relative mt-0.5 shrink-0">
                  <AvatarContact nom={nom} photo={c.contact?.photo_url} classe="h-10 w-10 text-sm" />
                  {canal && (
                    <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-carte">
                      <IconeCanal canal={canal} taille="petite" libelle={libelleCanal} />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate text-sm ${nonLu ? "font-semibold text-encre" : "font-medium text-encre"}`}>{nom}</span>
                    <span className={`shrink-0 text-xs ${nonLu ? "font-medium text-encre" : "text-texte-secondaire"}`}>
                      {heureListe(c.dernier_message_le, langue)}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className={`truncate text-sm ${nonLu ? "text-encre" : "text-texte-secondaire"}`}>{c.dernier_message_apercu || "—"}</span>
                    {nonLu && (
                      <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-bleu px-1.5 text-[11px] font-semibold text-white">
                        {c.non_lus > 99 ? "99+" : c.non_lus}
                        <span className="sr-only"> {t("non lus")}</span>
                      </span>
                    )}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <PastilleEtat etat={etat} className="text-[11px]" />
                    {c.statut === "resolu" && (
                      <span className="rounded-full border border-bordure px-2 py-0.5 text-[11px] text-texte-secondaire">{t("Traitée")}</span>
                    )}
                    {c.statut === "en_attente" && (
                      <span className="rounded-full border border-bordure px-2 py-0.5 text-[11px] text-texte-secondaire">{t("En attente")}</span>
                    )}
                    {c.fenetre_fermee && (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] text-texte-secondaire"
                        title={t("Fenêtre de 24 h fermée : seul un modèle approuvé peut être envoyé.")}
                      >
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {t("Fenêtre fermée")}
                      </span>
                    )}
                    {c.etiquettes.slice(0, 2).map((e) => (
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
        {encorePlus && (
          <li ref={sentinelle} className="px-4 py-4 text-center">
            <button
              type="button"
              onClick={afficherPlus}
              disabled={enCours}
              className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-brume disabled:opacity-50"
            >
              {enCours ? t("Chargement…") : t("Afficher plus")}
            </button>
          </li>
        )}
      </ul>
    </>
  );
}
