import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, dechiffrerCleApi } from "@/lib/integrations/chiffrement";

// ============================================================================
// Jeton de gestion du compte WhatsApp Business d'un client (méthode Meta des
// Tech Providers).
//
// À l'Embedded Signup, l'échange du code renvoie le jeton « business
// integration system user » propre au client : un utilisateur système créé
// par Meta DANS le portefeuille du client, avec whatsapp_business_management
// et whatsapp_business_messaging sur son WABA. C'est le jeton prévu par Meta
// pour gérer ce compte (profil, menu Flow, abonnements…). Il est gardé chiffré
// (AES-256-GCM, channel_accounts.jeton_chiffre, jamais lisible par le
// navigateur, jamais journalisé) avec son échéance (jeton_expire_le).
//
// META_SYSTEM_USER_TOKEN (utilisateur système du portefeuille AkilAI) ne sert
// qu'aux comptes de notre propre portefeuille ; sur le WABA d'un client il
// n'a qu'un accès partiel (lecture), d'où le repli expliqué au client.
// ============================================================================

export type SourceJeton = "client" | "akilai";
export type JetonGestion = { jeton: string; source: SourceJeton };
export type EtatJetonClient = "valide" | "absent" | "expire" | "refuse";

export const COLONNES_JETON = "jeton_chiffre, jeton_expire_le, jeton_invalide_le, numero_interne";

export type LigneJeton = {
  jeton_chiffre?: string | null;
  jeton_expire_le?: string | null;
  jeton_invalide_le?: string | null;
  numero_interne?: boolean | null;
};

// Marge : un jeton qui expire dans moins de 5 minutes n'est plus utilisé.
const MARGE_MS = 5 * 60_000;
export const AVANCE_ALERTE_JETON_MS = 7 * 24 * 3600_000;

export function etatJetonClient(c: LigneJeton, maintenant = Date.now()): EtatJetonClient {
  if (!c.jeton_chiffre) return "absent";
  if (c.jeton_invalide_le) return "refuse";
  if (c.jeton_expire_le && new Date(c.jeton_expire_le).getTime() - MARGE_MS <= maintenant) return "expire";
  return "valide";
}

// Jeton à utiliser pour gérer le compte : celui du client s'il est valide,
// sinon le jeton système d'AkilAI (comptes de notre portefeuille, ou lecture
// partielle d'un compte client). null : aucun jeton disponible.
export function jetonGestionDepuisLigne(c: LigneJeton, maintenant = Date.now(), jetonSysteme = process.env.META_SYSTEM_USER_TOKEN): JetonGestion | null {
  if (etatJetonClient(c, maintenant) === "valide" && c.jeton_chiffre) {
    try {
      return { jeton: dechiffrerCleApi(c.jeton_chiffre), source: "client" };
    } catch {
      console.error("[whatsapp] Jeton du client illisible");
    }
  }
  return jetonSysteme ? { jeton: jetonSysteme, source: "akilai" } : null;
}

export async function jetonGestionCompte(supabase: SupabaseClient, compteId: string): Promise<JetonGestion | null> {
  const { data } = await supabase.from("channel_accounts").select(COLONNES_JETON).eq("id", compteId).maybeSingle();
  if (!data) return null;
  return jetonGestionDepuisLigne(data as LigneJeton);
}

// Un jeton est-il disponible pour ce compte (sans le déchiffrer) ?
export function jetonGestionDisponible(c: LigneJeton, maintenant = Date.now()): boolean {
  return etatJetonClient(c, maintenant) === "valide" || !!process.env.META_SYSTEM_USER_TOKEN;
}

// Enregistré à chaque inscription réussie (remplace le précédent).
export async function enregistrerJetonClient(supabase: SupabaseClient, compteId: string, jeton: string, expireA: number | null | undefined): Promise<void> {
  const { error } = await supabase
    .from("channel_accounts")
    .update({
      jeton_chiffre: chiffrerCleApi(jeton),
      // expires_at de debug_token en secondes ; 0 ou absent = n'expire pas.
      jeton_expire_le: expireA && expireA > 0 ? new Date(expireA * 1000).toISOString() : null,
      jeton_invalide_le: null,
      alerte_expiration_le: null,
    })
    .eq("id", compteId);
  if (error) console.error("[whatsapp] Jeton du client non enregistré", { compte: compteId, code: error.code });
}

// Meta refuse le jeton du client (code 190 : expiré, révoqué, accès retiré).
export async function marquerJetonClientRefuse(supabase: SupabaseClient, compteId: string): Promise<void> {
  await supabase.from("channel_accounts").update({ jeton_invalide_le: new Date().toISOString() }).eq("id", compteId).is("jeton_invalide_le", null);
  console.warn("[whatsapp] Jeton du client refusé par Meta", { compte: compteId });
}

// Job de reprise : alerte unique 7 jours avant l'échéance du jeton du client.
export async function surveillerJetonsWhatsapp(supabase: SupabaseClient, maintenant = Date.now()) {
  const limite = new Date(maintenant + AVANCE_ALERTE_JETON_MS).toISOString();
  const { data } = await supabase
    .from("channel_accounts")
    .select("id, gestionnaire_id, numero_e164, jeton_expire_le")
    .eq("canal", "whatsapp")
    .eq("numero_interne", false)
    .neq("statut", "deconnecte")
    .not("jeton_chiffre", "is", null)
    .is("jeton_invalide_le", null)
    .is("alerte_expiration_le", null)
    // Jeton sans échéance (utilisateur système sans expiration) : jamais d'alerte.
    .not("jeton_expire_le", "is", null)
    .lt("jeton_expire_le", limite)
    .limit(20);
  let alertes = 0;
  for (const c of (data ?? []) as { id: string; gestionnaire_id: string; numero_e164: string | null; jeton_expire_le: string | null }[]) {
    if (!c.jeton_expire_le) continue;
    const { data: maj } = await supabase
      .from("channel_accounts")
      .update({ alerte_expiration_le: new Date(maintenant).toISOString() })
      .eq("id", c.id)
      .is("alerte_expiration_le", null)
      .select("id");
    if (!maj?.length) continue;
    await supabase.from("notifications").insert({
      gestionnaire_id: c.gestionnaire_id,
      type: "whatsapp_a_reconnecter",
      titre: "WhatsApp : connexion Meta à renouveler",
      message: `L'autorisation donnée à AkilAI pour gérer le numéro ${c.numero_e164 ?? ""} chez Meta expire le ${new Date(c.jeton_expire_le).toLocaleDateString("fr-FR")}. Reconnectez le numéro dans les Paramètres (WhatsApp) pour continuer à modifier son profil et son menu depuis AkilAI. Les messages ne sont pas concernés.`,
      lien: "/dashboard/parametres#whatsapp",
    });
    alertes++;
  }
  return { alertes };
}
