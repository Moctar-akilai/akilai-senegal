import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Surveillance des numéros WhatsApp (backoffice).
//
// Pour chaque numéro, on garde la date du dernier message entrant reçu par
// Twilio et celle du dernier écho Meta (message tapé dans l'app WhatsApp
// Business). Deux situations déclenchent une alerte admin (notification à
// chaque administrateur + mise en évidence dans la fiche client), une seule
// fois par situation :
//   A. numéro « en ligne » qui reçoit des échos Meta mais aucun message
//      entrant Twilio depuis plus de 6 h → Twilio ne reçoit sans doute plus
//      rien (Sender retiré du WABA) alors que l'équipe du client utilise l'app ;
//   B. aucun message entrant dans l'heure qui suit une (re)connexion alors
//      que le Sender est ONLINE.
// Un message entrant Twilio efface l'alerte.
// ============================================================================

export const SEUIL_ECHOS_SANS_ENTRANT_MS = 6 * 60 * 60 * 1000;
export const SEUIL_APRES_CONNEXION_MS = 60 * 60 * 1000;
// Au-delà, une connexion ancienne n'est plus surveillée par la règle B.
const FENETRE_REGLE_B_MS = 7 * 24 * 60 * 60 * 1000;
const FENETRE_ECHO_RECENT_MS = 24 * 60 * 60 * 1000;

export const ALERTE_ECHOS_SANS_ENTRANT = "echos_sans_entrant";
export const ALERTE_AUCUN_ENTRANT_APRES_CONNEXION = "aucun_entrant_apres_connexion";

export type NumeroSurveille = {
  id: string;
  gestionnaire_id: string;
  numero_e164: string | null;
  statut: string;
  statut_fournisseur: string | null;
  en_ligne_le: string | null;
  meta_connecte_le: string | null;
  dernier_entrant_twilio_le: string | null;
  dernier_echo_meta_le: string | null;
  alerte_surveillance: string | null;
  alerte_surveillance_le: string | null;
};

const ms = (d: string | null | undefined) => (d ? new Date(d).getTime() : Number.NaN);

// Alerte due pour ce numéro, ou null.
export function alerteDue(n: NumeroSurveille, maintenant: Date = new Date()): string | null {
  if (n.statut !== "en_ligne") return null;
  const t = maintenant.getTime();
  const entrant = ms(n.dernier_entrant_twilio_le);
  const echo = ms(n.dernier_echo_meta_le);

  // Règle A : échos récents, plus récents que le dernier entrant, et aucun
  // entrant depuis plus de 6 h (ou jamais, depuis plus de 6 h de connexion).
  if (!Number.isNaN(echo) && t - echo <= FENETRE_ECHO_RECENT_MS && (Number.isNaN(entrant) || echo > entrant)) {
    const reference = Number.isNaN(entrant)
      ? Math.max(ms(n.en_ligne_le) || 0, ms(n.meta_connecte_le) || 0) || echo
      : entrant;
    if (t - reference > SEUIL_ECHOS_SANS_ENTRANT_MS) return ALERTE_ECHOS_SANS_ENTRANT;
  }

  // Règle B : (re)connexion récente, Sender ONLINE, aucun entrant depuis.
  const connexion = Math.max(ms(n.en_ligne_le) || 0, ms(n.meta_connecte_le) || 0);
  if (
    connexion > 0 &&
    (n.statut_fournisseur ?? "").toUpperCase() === "ONLINE" &&
    t - connexion > SEUIL_APRES_CONNEXION_MS &&
    t - connexion <= FENETRE_REGLE_B_MS &&
    (Number.isNaN(entrant) || entrant < connexion)
  ) {
    return ALERTE_AUCUN_ENTRANT_APRES_CONNEXION;
  }
  return null;
}

export const MESSAGES_ALERTE: Record<string, string> = {
  [ALERTE_ECHOS_SANS_ENTRANT]:
    "L'équipe du client envoie des messages depuis l'app WhatsApp Business, mais Twilio ne reçoit plus aucun message de ses clients depuis plus de 6 h. Vérifier le Sender (retiré du WABA ?).",
  [ALERTE_AUCUN_ENTRANT_APRES_CONNEXION]:
    "Aucun message entrant reçu dans l'heure qui suit la (re)connexion, alors que le Sender est ONLINE. Faire un essai depuis un autre téléphone.",
};

// Un message entrant Twilio vient d'arriver sur ce numéro.
export async function noterEntrantTwilio(supabase: SupabaseClient, channelAccountId: string, date = new Date()) {
  const { error } = await supabase
    .from("channel_accounts")
    .update({
      dernier_entrant_twilio_le: date.toISOString(),
      alerte_surveillance: null,
      alerte_surveillance_le: null,
    })
    .eq("id", channelAccountId);
  if (error) console.error("[surveillance] Dernier entrant non noté", { canal: channelAccountId, code: error.code });
}

// Un écho Meta vient d'arriver sur ce numéro.
export async function noterEchoMeta(supabase: SupabaseClient, channelAccountId: string, date = new Date()) {
  const { error } = await supabase
    .from("channel_accounts")
    .update({ dernier_echo_meta_le: date.toISOString() })
    .eq("id", channelAccountId);
  if (error) console.error("[surveillance] Dernier écho non noté", { canal: channelAccountId, code: error.code });
}

// Vérifie tous les numéros en ligne ; crée les alertes dues (une seule fois).
export async function verifierSurveillance(supabase: SupabaseClient, maintenant: Date = new Date()) {
  const { data, error } = await supabase
    .from("channel_accounts")
    .select(
      "id, gestionnaire_id, numero_e164, statut, statut_fournisseur, en_ligne_le, meta_connecte_le, dernier_entrant_twilio_le, dernier_echo_meta_le, alerte_surveillance, alerte_surveillance_le"
    )
    .eq("canal", "whatsapp")
    .eq("statut", "en_ligne");
  if (error) {
    console.error("[surveillance] Lecture des numéros impossible", { code: error.code });
    return { alertes: 0 };
  }

  let alertes = 0;
  for (const numero of (data ?? []) as NumeroSurveille[]) {
    const alerte = alerteDue(numero, maintenant);
    if (!alerte || numero.alerte_surveillance === alerte) continue;

    // Condition sur l'ancienne valeur : deux vérifications simultanées ne
    // créent qu'une alerte.
    let requete = supabase
      .from("channel_accounts")
      .update({ alerte_surveillance: alerte, alerte_surveillance_le: maintenant.toISOString() })
      .eq("id", numero.id);
    requete = numero.alerte_surveillance
      ? requete.eq("alerte_surveillance", numero.alerte_surveillance)
      : requete.is("alerte_surveillance", null);
    const { data: maj, error: erreurMaj } = await requete.select("id");
    if (erreurMaj || !maj || (maj as unknown[]).length === 0) continue;

    alertes++;
    await notifierAdmins(supabase, numero, alerte);
    console.warn("[surveillance] Alerte numéro", { canal: numero.id, alerte });
  }
  return { alertes };
}

async function notifierAdmins(supabase: SupabaseClient, numero: NumeroSurveille, alerte: string) {
  const { data: admins, error } = await supabase.from("profils").select("id").eq("est_admin", true);
  if (error) {
    console.error("[surveillance] Lecture des administrateurs impossible", { code: error.code });
    return;
  }
  const lignes = ((admins ?? []) as { id: string }[]).map((a) => ({
    gestionnaire_id: a.id,
    type: "alerte_numero",
    titre: `Alerte WhatsApp ${numero.numero_e164 ?? ""}`.trim(),
    message: MESSAGES_ALERTE[alerte] ?? alerte,
    lien: `/admin/clients/${numero.gestionnaire_id}`,
  }));
  if (lignes.length === 0) return;
  const { error: erreurNotif } = await supabase.from("notifications").insert(lignes);
  if (erreurNotif) console.error("[surveillance] Notifications admin non créées", { code: erreurNotif.code });
}
