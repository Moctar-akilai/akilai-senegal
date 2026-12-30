"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Bot, CheckCircle2, ExternalLink, Hand, PanelRight, RotateCcw } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { canalBoite, etatAssistant } from "@/lib/canaux/boite";
import { Bulle, BulleNote } from "./Bulle";
import { ZoneSaisie } from "./ZoneSaisie";
import { PanneauContact } from "./PanneauContact";
import { PastilleEtat } from "./PastilleEtat";
import { IconeCanal } from "./IconeCanal";
import { usePanneauContact } from "./usePanneauContact";
import { dateHeure, infosCanal, jourMessage, LIBELLES_PAUSE, nomContact } from "./format";
import { AvatarContact } from "./AvatarContact";
import type { ConversationDetail, MessageVue, NoteVue } from "./types";
import { afficherErreur } from "@/components/ui";
import { useLangue, useT } from "@/lib/i18n/contexte";

const CLASSE_BOUTON =
  "inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-bordure bg-carte px-3 py-1.5 text-xs font-medium text-encre transition-colors hover:bg-brume disabled:opacity-50";

type ElementFil = { type: "message"; date: string; message: MessageVue } | { type: "note"; date: string; note: NoteVue };

export function VueConversation({
  conversation,
  etiquettesConnues,
}: {
  conversation: ConversationDetail;
  etiquettesConnues: string[];
}) {
  const t = useT();
  const langue = useLangue();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [action, setAction] = useState<string | null>(null);
  const setErreur = afficherErreur;
  const panneau = usePanneauContact();
  const fil = useRef<HTMLDivElement>(null);
  const nbElements = conversation.messages.length + conversation.notes.length;

  // Ouvrir une conversation la marque comme lue (et la garde lue tant
  // qu'elle reste affichée, quand de nouveaux messages arrivent).
  useEffect(() => {
    if (conversation.nonLus > 0 && document.visibilityState === "visible") {
      ecrireDashboard("conversation.marquerLue", { conversationId: conversation.id }).then((r) => {
        if (r.ok) router.refresh();
      });
    }
  }, [conversation.id, conversation.nonLus, router]);

  // Toujours afficher le dernier message.
  useLayoutEffect(() => {
    if (fil.current) fil.current.scrollTop = fil.current.scrollHeight;
  }, [nbElements]);

  function lienRetour() {
    const p = new URLSearchParams(searchParams.toString());
    p.delete("c");
    const qs = p.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  async function agir(nom: string, payload: Record<string, unknown> = {}) {
    setAction(nom);
    setErreur(null);
    const r = await ecrireDashboard(nom, { conversationId: conversation.id, ...payload });
    setAction(null);
    if (!r.ok) setErreur(r.error);
    else router.refresh();
  }

  const canal = infosCanal(conversation.canal, Boolean(conversation.publication));
  const canalSousMenu = canalBoite(conversation.canal, conversation.publication?.id);
  const traitee = conversation.statut === "resolu";
  const etat = etatAssistant({ ia_active: conversation.iaActive, ia_pause_raison: conversation.iaPauseRaison, statut: conversation.statut });
  const nom = nomContact(conversation.contact, langue);

  // Messages et notes internes dans un seul fil, par date.
  const elements: ElementFil[] = [
    ...conversation.messages.map((m) => ({ type: "message" as const, date: m.date, message: m })),
    ...conversation.notes.map((n) => ({ type: "note" as const, date: n.created_at, note: n })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="flex min-h-0 flex-1">
      <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* En-tête */}
        <div className="shrink-0 border-b border-bordure bg-carte px-2 py-2 sm:px-4">
          <div className="flex items-center gap-2">
            <Link
              href={lienRetour()}
              scroll={false}
              className="rounded-lg p-2 text-encre hover:bg-brume lg:hidden"
              aria-label={t("Retour aux conversations")}
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={panneau.basculer}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left"
              aria-label={t("Afficher le contact {nom}", { nom })}
            >
              <span className="relative hidden shrink-0 @md:block">
                <AvatarContact nom={nom} photo={conversation.contact.photo} classe="h-9 w-9 text-sm" />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-base font-semibold text-encre">{nom}</span>
                <span className="flex items-center gap-1.5 truncate text-xs text-texte-secondaire">
                  {canalSousMenu && <IconeCanal canal={canalSousMenu} taille="petite" />}
                  <span className="truncate">
                    {t(canal.libelle)}
                    {conversation.compteNom ? ` · ${conversation.compteNom}` : ""}
                  </span>
                </span>
              </span>
            </button>
            <span className="hidden @3xl:inline">
              <PastilleEtat etat={etat} />
            </span>
            <div className="hidden items-center gap-2 @3xl:flex">
              <BoutonsAction conversation={conversation} traitee={traitee} action={action} agir={agir} />
            </div>
            <button
              type="button"
              onClick={panneau.basculer}
              aria-pressed={panneau.ouvert}
              className={`rounded-lg p-2 hover:bg-brume ${panneau.ouvert ? "text-encre" : "text-texte-secondaire"}`}
              aria-label={panneau.ouvert ? t("Masquer le panneau du contact") : t("Afficher le panneau du contact")}
              title={t("Panneau du contact")}
            >
              <PanelRight className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
          <div className="-mx-2 mt-2 flex items-center gap-2 overflow-x-auto px-2 [scrollbar-width:none] @3xl:hidden">
            <PastilleEtat etat={etat} />
            <BoutonsAction conversation={conversation} traitee={traitee} action={action} agir={agir} />
          </div>
        </div>

        {/* État de l'assistant */}
        <div className="flex shrink-0 items-center gap-2 border-b border-bordure bg-brume px-3 py-1.5 text-xs text-texte-secondaire sm:px-4" role="status">
          <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            {conversation.iaActive ? (
              t("L'assistant IA répond seul à ce contact. Répondre vous-même le met en pause.")
            ) : (
              <>
                {etat === "transferee" ? t("Transférée à votre équipe") : t("Assistant IA en pause")}
                {conversation.iaPauseRaison && LIBELLES_PAUSE[conversation.iaPauseRaison] && etat !== "transferee"
                  ? ` (${t(LIBELLES_PAUSE[conversation.iaPauseRaison])})`
                  : ""}
                {" — "}
                {conversation.iaRepriseLe ? t("reprise prévue {date}.", { date: dateHeure(conversation.iaRepriseLe, langue) }) : t("il ne reprendra pas seul.")}
              </>
            )}
          </p>
        </div>

        {conversation.publication && (
          <div className="flex shrink-0 items-center gap-2 border-b border-bordure bg-carte px-3 py-2 text-xs text-texte-secondaire sm:px-4">
            <p className="min-w-0 flex-1">{t("Commentaires de cette personne sous une publication.")}</p>
            {conversation.publication.lien && (
              <a href={conversation.publication.lien} target="_blank" rel="noopener noreferrer" className={CLASSE_BOUTON}>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                {t("Voir la publication")}
              </a>
            )}
          </div>
        )}


        {/* Fil */}
        <div ref={fil} className="min-h-0 flex-1 overflow-y-auto bg-brume px-3 py-4 sm:px-5">
          {nbElements === 0 && <p className="py-10 text-center text-sm text-texte-secondaire">{t("Aucun message pour l'instant.")}</p>}
          <div className="mx-auto flex max-w-3xl flex-col gap-2">
            {elements.map((el, i) => {
              const precedent = elements[i - 1];
              const nouveauJour = !precedent || jourMessage(precedent.date, langue) !== jourMessage(el.date, langue);
              return (
                <Fragment key={el.type === "message" ? el.message.id : `note-${el.note.id}`}>
                  {nouveauJour && (
                    <p className="my-2 self-center rounded-full border border-bordure bg-carte px-3 py-1 text-[11px] font-medium text-texte-secondaire">
                      {jourMessage(el.date, langue)}
                    </p>
                  )}
                  {el.type === "message" ? <Bulle message={el.message} /> : <BulleNote note={el.note} />}
                </Fragment>
              );
            })}
          </div>
        </div>

        <ZoneSaisie conversation={conversation} />
      </div>

      {/* Panneau du contact : colonne au-delà de 1440 px, tiroir en dessous. */}
      {panneau.ouvert &&
        (panneau.large ? (
          <aside className="w-80 shrink-0 border-l border-bordure bg-carte" aria-label={t("Contact")}>
            <PanneauContact conversation={conversation} etiquettesConnues={etiquettesConnues} onFermer={panneau.fermer} />
          </aside>
        ) : (
          <div className="fixed inset-0 z-50 flex justify-end">
            <button type="button" className="absolute inset-0 bg-nuit/30" onClick={panneau.fermer} aria-label={t("Fermer le panneau du contact")} />
            <aside
              className="relative h-full w-full max-w-sm bg-carte shadow-[var(--shadow-flottant)] sm:border-l sm:border-bordure"
              aria-label={t("Contact")}
              role="dialog"
              aria-modal="true"
            >
              <PanneauContact conversation={conversation} etiquettesConnues={etiquettesConnues} onFermer={panneau.fermer} />
            </aside>
          </div>
        ))}
    </div>
  );
}

function BoutonsAction({
  conversation,
  traitee,
  action,
  agir,
}: {
  conversation: ConversationDetail;
  traitee: boolean;
  action: string | null;
  agir: (nom: string, payload?: Record<string, unknown>) => void;
}) {
  const t = useT();
  return (
    <>
      {conversation.iaActive ? (
        <button type="button" className={CLASSE_BOUTON} disabled={action !== null} onClick={() => agir("conversation.pauseIa")}>
          <Hand className="h-3.5 w-3.5" aria-hidden="true" />
          {t("Reprendre la main")}
        </button>
      ) : (
        <button type="button" className={CLASSE_BOUTON} disabled={action !== null} onClick={() => agir("conversation.reprendreIa")}>
          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
          {t("Rendre la main à l'IA")}
        </button>
      )}
      {traitee ? (
        <button type="button" className={CLASSE_BOUTON} disabled={action !== null} onClick={() => agir("conversation.setStatut", { statut: "ouvert" })}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          {t("Rouvrir")}
        </button>
      ) : (
        <button
          type="button"
          className={`${CLASSE_BOUTON} border-encre bg-encre text-white hover:bg-encre-survol`}
          disabled={action !== null}
          onClick={() => agir("conversation.setStatut", { statut: "resolu" })}
        >
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          {t("Marquer comme traitée")}
        </button>
      )}
    </>
  );
}
