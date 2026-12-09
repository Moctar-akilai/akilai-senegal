"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { MessagesSquare } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { ConversationListe, FiltresBoite } from "@/lib/canaux/boite";
import { ListeConversations } from "./ListeConversations";
import { VueConversation } from "./VueConversation";
import type { ConversationDetail } from "./types";

// Rafraîchissement sans recharger la page : Supabase Realtime (changements
// des tables conversations et messages, filtrés par la RLS sur les lignes
// du gestionnaire connecté), puis router.refresh() qui relit les données
// côté serveur. Si le canal temps réel est indisponible, la page se relit
// toutes les 30 secondes, et toujours au retour sur l'onglet.
const DELAI_REGROUPEMENT_MS = 400;
const INTERVALLE_SECOURS_MS = 30_000;

function useActualisation(gestionnaireId: string) {
  const router = useRouter();
  const minuteur = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const rafraichir = () => {
      if (minuteur.current) clearTimeout(minuteur.current);
      minuteur.current = setTimeout(() => router.refresh(), DELAI_REGROUPEMENT_MS);
    };

    let tempsReelActif = false;
    const supabase = createClient();
    const canal = supabase
      .channel(`boite-${gestionnaireId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations", filter: `gestionnaire_id=eq.${gestionnaireId}` }, rafraichir)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `gestionnaire_id=eq.${gestionnaireId}` }, rafraichir)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages", filter: `gestionnaire_id=eq.${gestionnaireId}` }, rafraichir)
      .subscribe((statut) => {
        tempsReelActif = statut === "SUBSCRIBED";
      });

    const secours = setInterval(() => {
      if (!tempsReelActif && document.visibilityState === "visible") router.refresh();
    }, INTERVALLE_SECOURS_MS);
    const auRetour = () => {
      if (document.visibilityState === "visible") rafraichir();
    };
    document.addEventListener("visibilitychange", auRetour);

    return () => {
      clearInterval(secours);
      document.removeEventListener("visibilitychange", auRetour);
      if (minuteur.current) clearTimeout(minuteur.current);
      supabase.removeChannel(canal);
    };
  }, [gestionnaireId, router]);
}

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
  useActualisation(gestionnaireId);
  const conversationOuverte = Boolean(idChoisi);

  return (
    // Occupe tout l'écran sous l'en-tête (h-14) ; sur téléphone, sans les
    // marges du dashboard, la liste OU la conversation en plein écran.
    <div className="-mx-4 -my-5 flex h-[calc(100dvh-3.5rem)] overflow-hidden bg-carte lg:mx-0 lg:my-0 lg:h-[calc(100dvh-3.5rem-4rem)] lg:rounded-lg lg:border lg:border-bordure lg:shadow-[var(--shadow-carte)]">
      <div
        className={`${conversationOuverte ? "hidden lg:flex" : "flex"} w-full min-w-0 flex-col border-bordure lg:w-[360px] lg:shrink-0 lg:border-r`}
      >
        <ListeConversations
          conversations={conversations}
          filtres={filtres}
          etiquettesConnues={etiquettesConnues}
          canaux={canaux}
          idChoisi={idChoisi}
        />
      </div>

      <div className={`${conversationOuverte ? "flex" : "hidden lg:flex"} min-w-0 flex-1 flex-col`}>
        {detail ? (
          <VueConversation key={detail.id} conversation={detail} etiquettesConnues={etiquettesConnues} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <MessagesSquare className="h-10 w-10 text-gris-chaud" strokeWidth={1.5} aria-hidden="true" />
            <p className="text-sm text-texte-secondaire">
              {idChoisi ? "Cette conversation est introuvable." : "Choisissez une conversation pour l'afficher."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
