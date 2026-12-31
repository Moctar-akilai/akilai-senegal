"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Écran Commandes : Supabase Realtime sur restaurant_commandes (RLS : seules
// les lignes du compte arrivent). Jeton de la session donné à Realtime AVANT
// subscribe(), puis à chaque renouvellement (sinon rien n'arrive). Secours :
// relecture toutes les 15 s si l'abonnement échoue.
export function useCommandesDirect(gestionnaireId: string): "connexion" | "direct" | "secours" {
  const router = useRouter();
  const [mode, setMode] = useState<"connexion" | "direct" | "secours">("connexion");
  const minuteur = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let actif = true;
    let direct = false;
    const supabase = createClient();
    let canal: ReturnType<typeof supabase.channel> | null = null;
    let nouvelEssai: ReturnType<typeof setTimeout> | null = null;
    const rafraichir = () => {
      if (minuteur.current) clearTimeout(minuteur.current);
      minuteur.current = setTimeout(() => router.refresh(), 300);
    };
    const passerEn = (m: "direct" | "secours") => {
      direct = m === "direct";
      if (actif) setMode(m);
    };
    async function abonner() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!actif) return;
      if (!session) return passerEn("secours");
      await supabase.realtime.setAuth(session.access_token);
      if (!actif) return;
      canal = supabase
        .channel(`commandes-${crypto.randomUUID()}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "restaurant_commandes", filter: `gestionnaire_id=eq.${gestionnaireId}` }, rafraichir)
        .subscribe((statut) => {
          if (!actif) return;
          if (statut === "SUBSCRIBED") {
            console.info("[commandes] temps réel : abonné");
            if (!direct) rafraichir();
            return passerEn("direct");
          }
          console.info(`[commandes] temps réel : ${statut}, actualisation toutes les 15 s`);
          passerEn("secours");
          if (statut === "CHANNEL_ERROR" || statut === "TIMED_OUT") {
            if (nouvelEssai) clearTimeout(nouvelEssai);
            nouvelEssai = setTimeout(() => {
              if (canal) supabase.removeChannel(canal);
              canal = null;
              abonner();
            }, 15_000);
          }
        });
    }
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((evenement, session) => {
      if ((evenement === "TOKEN_REFRESHED" || evenement === "SIGNED_IN") && session) supabase.realtime.setAuth(session.access_token);
    });
    abonner().catch(() => passerEn("secours"));
    const secours = setInterval(() => {
      if (!direct && document.visibilityState === "visible") router.refresh();
    }, 15_000);
    // Même en direct : relecture chaque minute (temps écoulé, refus automatiques).
    const minute = setInterval(() => document.visibilityState === "visible" && router.refresh(), 60_000);
    const auRetour = () => document.visibilityState === "visible" && rafraichir();
    document.addEventListener("visibilitychange", auRetour);
    return () => {
      actif = false;
      clearInterval(secours);
      clearInterval(minute);
      if (nouvelEssai) clearTimeout(nouvelEssai);
      if (minuteur.current) clearTimeout(minuteur.current);
      document.removeEventListener("visibilitychange", auRetour);
      subscription.unsubscribe();
      if (canal) supabase.removeChannel(canal);
    };
  }, [gestionnaireId, router]);
  return mode;
}
