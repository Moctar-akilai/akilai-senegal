import type { SupabaseClient } from "@supabase/supabase-js";
import { compteEmetteur } from "./envoi";
import { enTeteBasic, identifiantsPrincipaux, lireAuthTokenSousCompte } from "./sous-comptes";

// ============================================================================
// Indicateur « en train d'écrire » sur WhatsApp (R1-d, module Restaurant).
// Doc Twilio « Typing indicators resource » (bêta publique) :
// POST https://messaging.twilio.com/v3/Indicators/Typing.json, JSON
// { channel: "WHATSAPP", messageId: <SID du message reçu> }, avec les
// identifiants du compte (ici le sous-compte du numéro). Le message reçu est
// aussi marqué comme lu ; l'indicateur disparaît à la réponse ou après 25 s.
// Sans effet bloquant : une erreur est seulement journalisée.
// ============================================================================

export async function envoyerIndicateurSaisie(
  supabase: SupabaseClient,
  entree: { numeroEntreprise: string; messageSid: string },
  deps: { fetch?: typeof fetch } = {}
) {
  if (!/^(SM|MM)[0-9a-f]{32}$/i.test(entree.messageSid)) return;
  try {
    const compte = await compteEmetteur(supabase, entree.numeroEntreprise);
    const autorisation =
      compte.type === "principal"
        ? enTeteBasic(identifiantsPrincipaux().accountSid, identifiantsPrincipaux().authToken)
        : enTeteBasic(compte.accountSid, await lireAuthTokenSousCompte(compte.accountSid));
    const rep = await (deps.fetch ?? fetch)("https://messaging.twilio.com/v3/Indicators/Typing.json", {
      method: "POST",
      headers: { Authorization: autorisation, "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "WHATSAPP", messageId: entree.messageSid }),
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (!rep.ok) console.warn("[whatsapp] Indicateur de saisie refusé", { statut: rep.status });
  } catch (erreur) {
    console.warn("[whatsapp] Indicateur de saisie impossible", { erreur: (erreur as Error)?.name });
  }
}
