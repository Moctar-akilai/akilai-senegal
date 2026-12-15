import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import {
  autorisationAgendaSuffisante,
  echangerCodeContreTokens,
  revoquerToken,
  verifierState,
  type ConfigGoogleCalendar,
} from "@/lib/integrations/google-calendar";

// Retour du flux OAuth Google Calendar. Route publique côté Next.js (aucune
// session requise ici — Google redirige le navigateur depuis son propre
// domaine) : le gestionnaire concerné est identifié uniquement via le state
// signé généré par /api/integrations/google-calendar/autoriser, jamais fait
// confiance à autre chose dans la requête.
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const erreurGoogle = url.searchParams.get("error");

  function redirection(params: Record<string, string>) {
    const destination = new URL("/dashboard/integrations", url.origin);
    for (const [k, v] of Object.entries(params)) destination.searchParams.set(k, v);
    return NextResponse.redirect(destination);
  }

  if (erreurGoogle) {
    return redirection({ google_calendar: "erreur", message: erreurGoogle });
  }

  const gestionnaireId = state ? verifierState(state) : null;
  if (!code || !gestionnaireId) {
    return redirection({ google_calendar: "erreur", message: "Requête invalide ou expirée, réessayez." });
  }

  const supabase = createServiceClient();

  try {
    const { accessToken, refreshToken, expiryDate, autorisations } = await echangerCodeContreTokens(code);

    // Autorisation « gérer les événements de vos agendas » refusée (case
    // décochée à l'écran de Google) : rien n'est enregistré, l'accès
    // partiel est révoqué, l'intégration n'est pas connectée.
    if (!autorisationAgendaSuffisante(autorisations)) {
      // Google révoque tout l'accès accordé à AkilAI pour ce compte : on ne
      // révoque pas si une connexion fonctionne déjà (elle reste en place).
      const { data: actuelle } = await supabase
        .from("integrations")
        .select("statut")
        .eq("gestionnaire_id", gestionnaireId)
        .eq("fournisseur", "google_calendar")
        .maybeSingle();
      if (actuelle?.statut !== "connecte") await revoquerToken(refreshToken ?? accessToken).catch(() => undefined);
      console.warn("[google-calendar/callback] Autorisation agenda non accordée : connexion refusée", { gestionnaire: gestionnaireId });
      return redirection({
        google_calendar: "erreur",
        message:
          "AkilAI n'a pas reçu l'autorisation de gérer les événements de votre agenda Google. Cliquez de nouveau sur « Connecter » et laissez cochée la case concernant les événements de vos agendas : sans elle, l'assistant ne peut pas prendre, déplacer ni annuler de rendez-vous.",
      });
    }

    // Google ne renvoie un refresh_token que si prompt=consent force un
    // nouveau consentement (notre cas) — mais par sécurité, s'il manquait,
    // on garde celui déjà stocké plutôt que de casser une connexion
    // existante avec un token qu'on ne pourra plus jamais rafraîchir.
    let refreshTokenChiffre: string;
    if (refreshToken) {
      refreshTokenChiffre = chiffrerCleApi(refreshToken);
    } else {
      const { data: existant } = await supabase
        .from("integrations")
        .select("config")
        .eq("gestionnaire_id", gestionnaireId)
        .eq("fournisseur", "google_calendar")
        .maybeSingle();
      const configExistante = (existant?.config as ConfigGoogleCalendar | null) ?? null;
      if (!configExistante?.refresh_token_chiffre) {
        return redirection({
          google_calendar: "erreur",
          message:
            "Google n'a pas fourni de jeton de rafraîchissement. Révoquez l'accès AkilAI dans votre compte Google (myaccount.google.com/permissions) puis réessayez.",
        });
      }
      refreshTokenChiffre = configExistante.refresh_token_chiffre;
    }

    const config: ConfigGoogleCalendar = {
      access_token_chiffre: chiffrerCleApi(accessToken),
      refresh_token_chiffre: refreshTokenChiffre,
      expiry_date: expiryDate,
      calendar_id: "primary",
      autorisations,
    };

    const { error: err } = await supabase.from("integrations").upsert(
      {
        gestionnaire_id: gestionnaireId,
        fournisseur: "google_calendar",
        statut: "connecte",
        connecte_le: new Date().toISOString(),
        message_erreur: null,
        config,
      },
      { onConflict: "gestionnaire_id,fournisseur" }
    );
    if (err) {
      console.error("[google-calendar/callback] Échec de l'enregistrement de la config:", err);
      return redirection({ google_calendar: "erreur", message: "Erreur serveur lors de l'enregistrement." });
    }

    return redirection({ google_calendar: "succes" });
  } catch (erreur) {
    console.error("[google-calendar/callback] Échec de l'échange du code d'autorisation:", erreur);
    return redirection({
      google_calendar: "erreur",
      message: erreur instanceof Error ? erreur.message : "Échec de la connexion à Google Calendar.",
    });
  }
}
