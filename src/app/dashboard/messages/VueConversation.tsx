"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Contact,
  ExternalLink,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bulle } from "./Bulle";
import { Saisie } from "./Saisie";
import { SaisieCommentaires } from "./SaisieCommentaires";
import { PanneauDetails } from "./PanneauDetails";
import { dateHeure, infosCanal, jourMessage, LIBELLES_PAUSE, LIBELLES_STATUT, nomContact } from "./format";
import type { ConversationDetail } from "./types";

const CLASSE_BOUTON =
  "inline-flex items-center gap-1.5 rounded-lg border border-bordure bg-carte px-3 py-1.5 text-xs font-medium text-encre transition-colors hover:bg-bordure/60 disabled:opacity-50";

export function VueConversation({
  conversation,
  etiquettesConnues,
}: {
  conversation: ConversationDetail;
  etiquettesConnues: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [action, setAction] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const fil = useRef<HTMLDivElement>(null);
  const nbMessages = conversation.messages.length;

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
  }, [nbMessages]);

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
  const resolue = conversation.statut === "resolu";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* En-tête */}
      <div className="shrink-0 border-b border-bordure px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2">
          <Link
            href={lienRetour()}
            scroll={false}
            className="-ml-1 rounded-lg p-2 text-encre hover:bg-bordure/60 lg:hidden"
            aria-label="Retour aux conversations"
          >
            <ArrowLeft className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
          </Link>
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-base font-semibold text-encre">{nomContact(conversation.contact)}</p>
            <p className="truncate text-xs text-texte-secondaire">
              {canal.libelle}
              {conversation.compteNom ? ` · ${conversation.compteNom}` : ""}
              {conversation.contact.nom && conversation.contact.telephone ? ` · ${conversation.contact.telephone}` : ""}
              {" · "}
              {LIBELLES_STATUT[conversation.statut] ?? conversation.statut}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDetails(true)}
            className="rounded-lg p-2 text-encre hover:bg-bordure/60"
            aria-label="Étiquettes et notes internes"
            title="Étiquettes et notes internes"
          >
            <PanelRightOpen className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
        <div className="-mx-3 mt-2 flex gap-2 overflow-x-auto px-3 [scrollbar-width:none] sm:-mx-4 sm:px-4">
          {resolue ? (
            <button type="button" className={CLASSE_BOUTON} disabled={action !== null} onClick={() => agir("conversation.setStatut", { statut: "ouvert" })}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Rouvrir
            </button>
          ) : (
            <button type="button" className={CLASSE_BOUTON} disabled={action !== null} onClick={() => agir("conversation.setStatut", { statut: "resolu" })}>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Marquer comme résolu
            </button>
          )}
          {!resolue && conversation.statut !== "en_attente" && (
            <button type="button" className={CLASSE_BOUTON} disabled={action !== null} onClick={() => agir("conversation.setStatut", { statut: "en_attente" })}>
              Mettre en attente
            </button>
          )}
          <Link href={`/dashboard/crm/${conversation.contact.id}`} className={`${CLASSE_BOUTON} shrink-0`}>
            <Contact className="h-3.5 w-3.5" aria-hidden="true" />
            Fiche contact
          </Link>
        </div>
      </div>

      {/* Bandeau de l'assistant */}
      <div
        className={`flex shrink-0 items-center gap-3 border-b px-3 py-2 text-xs sm:px-4 ${
          conversation.iaActive
            ? "border-succes-pastel bg-succes-pastel/60 text-succes-pastel-texte"
            : "border-attention-pastel bg-attention-pastel/70 text-attention-pastel-texte"
        }`}
        role="status"
      >
        <Bot className="h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          {conversation.iaActive ? (
            <>
              <strong className="font-semibold">Assistant actif</strong> : il répond seul à ce client.
            </>
          ) : (
            <>
              <strong className="font-semibold">Assistant en pause</strong>
              {conversation.iaPauseRaison && LIBELLES_PAUSE[conversation.iaPauseRaison]
                ? ` (${LIBELLES_PAUSE[conversation.iaPauseRaison]})`
                : ""}
              {" — "}
              {conversation.iaRepriseLe ? `reprise prévue ${dateHeure(conversation.iaRepriseLe)}.` : "il ne reprendra pas seul."}
            </>
          )}
        </p>
        {conversation.iaActive ? (
          <button type="button" className={`${CLASSE_BOUTON} shrink-0`} disabled={action !== null} onClick={() => agir("conversation.pauseIa")}>
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            Mettre en pause
          </button>
        ) : (
          <button type="button" className={`${CLASSE_BOUTON} shrink-0`} disabled={action !== null} onClick={() => agir("conversation.reprendreIa")}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Reprendre
          </button>
        )}
      </div>

      {conversation.publication && (
        <div className="flex shrink-0 items-center gap-2 border-b border-bordure bg-carte px-3 py-2 text-xs text-texte-secondaire sm:px-4">
          <p className="min-w-0 flex-1">Commentaires de cette personne sous une publication.</p>
          {conversation.publication.lien && (
            <a
              href={conversation.publication.lien}
              target="_blank"
              rel="noopener noreferrer"
              className={`${CLASSE_BOUTON} shrink-0`}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Voir la publication
            </a>
          )}
        </div>
      )}

      {erreur && (
        <p className="shrink-0 border-b border-erreur-pastel bg-erreur-pastel px-4 py-2 text-xs text-erreur-pastel-texte" role="alert">
          {erreur}
        </p>
      )}

      {/* Messages */}
      <div ref={fil} className="min-h-0 flex-1 overflow-y-auto bg-sable px-3 py-4 sm:px-5">
        {nbMessages === 0 && <p className="py-10 text-center text-sm text-texte-secondaire">Aucun message pour l&apos;instant.</p>}
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {conversation.messages.map((m, i) => {
            const precedent = conversation.messages[i - 1];
            const nouveauJour = !precedent || jourMessage(precedent.date) !== jourMessage(m.date);
            return (
              <Fragment key={m.id}>
                {nouveauJour && (
                  <p className="my-2 self-center rounded-full bg-carte px-3 py-1 text-[11px] font-medium text-texte-secondaire shadow-[var(--shadow-carte)]">
                    {jourMessage(m.date)}
                  </p>
                )}
                <Bulle message={m} />
              </Fragment>
            );
          })}
        </div>
      </div>

      {conversation.publication ? <SaisieCommentaires conversation={conversation} /> : <Saisie conversation={conversation} />}

      {details && (
        <PanneauDetails
          conversation={conversation}
          etiquettesConnues={etiquettesConnues}
          onFermer={() => setDetails(false)}
        />
      )}
    </div>
  );
}
