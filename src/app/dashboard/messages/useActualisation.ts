"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// ============================================================================
// Rafraîchissement de la boîte de réception sans recharger la page.
//
// Mode « direct » : Supabase Realtime (Postgres Changes sur conversations et
// messages). Realtime applique la RLS en SELECT avec le jeton transmis à
// l'abonnement : il FAUT donc lui donner le jeton de la session AVANT
// subscribe(). Sinon (client navigateur tout juste créé, session encore en
// cours de lecture dans les cookies), l'abonnement part avec la seule clé
// anon, qui n'a aucun droit depuis la migration 019 : aucun changement
// n'arrive, sans erreur visible. Le jeton est ensuite tenu à jour à chaque
// rafraîchissement de la session.
//
// Mode « secours » : si l'abonnement échoue ou tombe, relecture toutes les
// 30 secondes. Dans les deux modes, relecture au retour sur l'onglet.
// ============================================================================

export type ModeActualisation = "connexion" | "direct" | "secours";

const DELAI_REGROUPEMENT_MS = 400;
const INTERVALLE_SECOURS_MS = 30_000;
const DELAI_NOUVEL_ESSAI_MS = 15_000;

// Journal de diagnostic : statut de l'abonnement seulement, jamais
// d'identifiant ni de contenu.
function journal(message: string, detail?: string) {
  console.info(`[boite] temps réel : ${message}${detail ? ` (${detail})` : ""}`);
}

export function useActualisation(gestionnaireId: string): ModeActualisation {
  const router = useRouter();
  const [mode, setMode] = useState<ModeActualisation>("connexion");
  const minuteur = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let actif = true;
    let direct = false;
    const supabase = createClient();
    let canal: ReturnType<typeof supabase.channel> | null = null;
    let nouvelEssai: ReturnType<typeof setTimeout> | null = null;

    const rafraichir = () => {
      if (minuteur.current) clearTimeout(minuteur.current);
      minuteur.current = setTimeout(() => router.refresh(), DELAI_REGROUPEMENT_MS);
    };
    const passerEn = (m: ModeActualisation) => {
      direct = m === "direct";
      if (actif) setMode(m);
    };

    async function abonner() {
      if (!actif) return;
      // 1. Jeton de la session transmis à Realtime avant l'abonnement.
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!actif) return;
      if (!session) {
        journal("pas de session, actualisation toutes les 30 s");
        passerEn("secours");
        return;
      }
      await supabase.realtime.setAuth(session.access_token);
      if (!actif) return;

      // 2. Abonnement (RLS : seules les lignes du gestionnaire arrivent ; le
      //    filtre évite en plus d'évaluer celles des autres comptes).
      const filtre = `gestionnaire_id=eq.${gestionnaireId}`;
      canal = supabase
        .channel(`boite-${crypto.randomUUID()}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "conversations", filter: filtre }, rafraichir)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: filtre }, rafraichir)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages", filter: filtre }, rafraichir)
        .subscribe((statut, erreur) => {
          if (!actif) return;
          if (statut === "SUBSCRIBED") {
            journal("abonné (SUBSCRIBED), mode direct");
            // Des changements ont pu arriver pendant la connexion.
            if (!direct) rafraichir();
            passerEn("direct");
            return;
          }
          journal(`${statut}, actualisation toutes les 30 s`, erreur?.message?.slice(0, 120));
          passerEn("secours");
          if (statut === "CHANNEL_ERROR" || statut === "TIMED_OUT") {
            // Nouvel essai complet (jeton relu) un peu plus tard.
            if (nouvelEssai) clearTimeout(nouvelEssai);
            nouvelEssai = setTimeout(() => {
              if (canal) supabase.removeChannel(canal);
              canal = null;
              abonner();
            }, DELAI_NOUVEL_ESSAI_MS);
          }
        });
    }

    // 3. Jeton tenu à jour à chaque rafraîchissement de la session.
    const {
      data: { subscription: ecouteSession },
    } = supabase.auth.onAuthStateChange((evenement, session) => {
      if ((evenement === "TOKEN_REFRESHED" || evenement === "SIGNED_IN") && session) {
        supabase.realtime.setAuth(session.access_token);
      }
    });

    abonner().catch((e) => {
      journal("échec de l'abonnement, actualisation toutes les 30 s", e instanceof Error ? e.name : undefined);
      passerEn("secours");
    });

    const secours = setInterval(() => {
      if (!direct && document.visibilityState === "visible") router.refresh();
    }, INTERVALLE_SECOURS_MS);
    const auRetour = () => {
      if (document.visibilityState === "visible") rafraichir();
    };
    document.addEventListener("visibilitychange", auRetour);

    return () => {
      actif = false;
      clearInterval(secours);
      if (nouvelEssai) clearTimeout(nouvelEssai);
      document.removeEventListener("visibilitychange", auRetour);
      if (minuteur.current) clearTimeout(minuteur.current);
      ecouteSession.unsubscribe();
      if (canal) supabase.removeChannel(canal);
    };
  }, [gestionnaireId, router]);

  return mode;
}
