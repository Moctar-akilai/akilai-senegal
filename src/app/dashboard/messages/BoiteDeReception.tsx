"use client";

import { MessagesSquare } from "lucide-react";
import { useActualisation } from "./useActualisation";
import type { ConversationListe, FiltresBoite } from "@/lib/canaux/boite";
import { ListeConversations } from "./ListeConversations";
import { VueConversation } from "./VueConversation";
import type { ConversationDetail } from "./types";

export function BoiteDeReception({
  gestionnaireId,
  conversations,
  filtres,
  etiquettesConnues,
  canaux,
  detail,
  idChoisi,
}: {
  gestionnaireId: string;
  conversations: ConversationListe[];
  filtres: FiltresBoite;
  etiquettesConnues: string[];
  canaux: string[];
  detail: ConversationDetail | null;
  idChoisi: string;
}) {
  const mode = useActualisation(gestionnaireId);
  const conversationOuverte = Boolean(idChoisi);

  return (
    // Occupe tout l'écran sous l'en-tête (h-14) ; sur téléphone, sans les
    // marges du dashboard, la liste OU la conversation en plein écran.
    <div className="-mx-4 -mt-5 -mb-5 flex h-[calc(100dvh-3.5rem-var(--hauteur-barre-basse))] overflow-hidden bg-carte lg:mx-0 lg:my-0 lg:h-[calc(100dvh-3.5rem-4rem)] lg:rounded-lg lg:border lg:border-bordure lg:shadow-[var(--shadow-carte)]">
      <div
        className={`${conversationOuverte ? "hidden lg:flex" : "flex"} w-full min-w-0 flex-col border-bordure lg:w-[360px] lg:shrink-0 lg:border-r`}
      >
        <ListeConversations
          conversations={conversations}
          filtres={filtres}
          etiquettesConnues={etiquettesConnues}
          canaux={canaux}
          idChoisi={idChoisi}
          mode={mode}
        />
      </div>

      <div className={`${conversationOuverte ? "flex" : "hidden lg:flex"} min-w-0 flex-1 flex-col`}>
        {detail ? (
          <VueConversation key={detail.id} conversation={detail} etiquettesConnues={etiquettesConnues} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <MessagesSquare className="h-10 w-10 text-gris" strokeWidth={1.5} aria-hidden="true" />
            <p className="text-sm text-texte-secondaire">
              {idChoisi ? "Cette conversation est introuvable." : "Choisissez une conversation pour l'afficher."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
