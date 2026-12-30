"use client";

import { MessagesSquare } from "lucide-react";
import type { CanalBoite, ConversationListe, FiltresBoite } from "@/lib/canaux/boite";
import type { ReponseRapide } from "@/lib/boite/reponses-rapides-commun";
import { useActualisation } from "./useActualisation";
import { ListeConversations } from "./ListeConversations";
import { VueConversation } from "./VueConversation";
import { SousMenuBoite, type CompteursBoite } from "./SousMenuBoite";
import { ContexteReponsesRapides } from "./contexte";
import type { ConversationDetail } from "./types";
import { useT } from "@/lib/i18n/contexte";

// Boîte de réception en pleine largeur :
// - ordinateur : canaux et vues | liste | conversation (+ panneau du contact) ;
// - téléphone : la liste OU la conversation en plein écran (barre du bas
//   masquée pendant la conversation, saisie au-dessus du clavier).
export function BoiteDeReception({
  gestionnaireId,
  conversations,
  encorePlus,
  filtres,
  etiquettesConnues,
  canaux,
  compteurs,
  reponsesRapides,
  detail,
  idChoisi,
}: {
  gestionnaireId: string;
  conversations: ConversationListe[];
  encorePlus: boolean;
  filtres: FiltresBoite;
  etiquettesConnues: string[];
  canaux: CanalBoite[];
  compteurs: CompteursBoite;
  reponsesRapides: ReponseRapide[];
  detail: ConversationDetail | null;
  idChoisi: string;
}) {
  const t = useT();
  const mode = useActualisation(gestionnaireId);
  const conversationOuverte = Boolean(idChoisi);

  return (
    <ContexteReponsesRapides.Provider value={reponsesRapides}>
      <div
        data-pleine-largeur
        data-conversation-ouverte={conversationOuverte ? "" : undefined}
        className="flex h-full overflow-hidden bg-carte"
      >
        <div className="hidden w-56 shrink-0 border-r border-bordure bg-brume/60 xl:block">
          <SousMenuBoite canaux={canaux} compteurs={compteurs} filtres={filtres} variante="colonne" />
        </div>

        <div
          className={`${conversationOuverte ? "hidden lg:flex" : "flex"} w-full min-w-0 flex-col border-bordure lg:w-80 lg:shrink-0 lg:border-r`}
        >
          <ListeConversations
            conversations={conversations}
            encorePlus={encorePlus}
            filtres={filtres}
            etiquettesConnues={etiquettesConnues}
            canaux={canaux}
            compteurs={compteurs}
            idChoisi={idChoisi}
            mode={mode}
          />
        </div>

        <div className={`${conversationOuverte ? "flex" : "hidden lg:flex"} min-w-0 flex-1 flex-col`}>
          {detail ? (
            <VueConversation key={detail.id} conversation={detail} etiquettesConnues={etiquettesConnues} />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-brume px-6 text-center">
              <MessagesSquare className="h-10 w-10 text-gris" strokeWidth={1.5} aria-hidden="true" />
              <p className="text-sm text-texte-secondaire">
                {idChoisi ? t("Cette conversation est introuvable.") : t("Choisissez une conversation pour l'afficher.")}
              </p>
            </div>
          )}
        </div>
      </div>
    </ContexteReponsesRapides.Provider>
  );
}
