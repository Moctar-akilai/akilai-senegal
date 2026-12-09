import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Surveillance des comptes Instagram connectés (backoffice).
//
// Un compte Instagram connecté dont le propriétaire n'a pas activé « Autoriser
// l'accès aux messages » (app Instagram : Paramètres → Messages et réponses
// aux stories → Outils connectés) ne transmet aucun message Direct, sans
// erreur nulle part. Règle : compte « en ligne » sans aucun message Direct
// reçu depuis 7 jours (depuis la connexion s'il n'en a jamais reçu) → alerte
// admin, une seule fois (alerte_surveillance, notification « alerte_numero »).
// Un message Direct reçu efface l'alerte.
// ============================================================================

export const SEUIL_INSTAGRAM_SANS_DM_MS = 7 * 24 * 60 * 60 * 1000;
export const ALERTE_INSTAGRAM_SANS_DM = "instagram_sans_dm";

export const MESSAGES_ALERTE_SOCIAL: Record<string, string> = {
  [ALERTE_INSTAGRAM_SANS_DM]:
    "Aucun message Direct Instagram reçu depuis 7 jours. Vérifier avec le client AkilAI que « Autoriser l'accès aux messages » est activé dans l'app Instagram (Paramètres → Messages et réponses aux stories → Outils connectés).",
};

export type CompteInstagramSurveille = {
  id: string;
  gestionnaire_id: string;
  nom: string | null;
  statut: string;
  en_ligne_le: string | null;
  created_at: string;
  dernier_entrant_social_le: string | null;
  alerte_surveillance: string | null;
};

const ms = (d: string | null | undefined) => (d ? new Date(d).getTime() : Number.NaN);

export function alerteInstagramDue(c: CompteInstagramSurveille, maintenant: Date = new Date()) {
  if (c.statut !== "en_ligne") return null;
  const reference = Math.max(ms(c.dernier_entrant_social_le) || 0, ms(c.en_ligne_le) || 0, ms(c.created_at) || 0);
  if (reference === 0) return null;
  return maintenant.getTime() - reference > SEUIL_INSTAGRAM_SANS_DM_MS ? ALERTE_INSTAGRAM_SANS_DM : null;
}

// Un message privé (Messenger ou Instagram Direct) vient d'arriver.
export async function noterEntrantSocial(supabase: SupabaseClient, channelAccountId: string, date = new Date()) {
  const { error } = await supabase
    .from("channel_accounts")
    .update({ dernier_entrant_social_le: date.toISOString(), alerte_surveillance: null, alerte_surveillance_le: null })
    .eq("id", channelAccountId);
  if (error) console.error("[surveillance] Dernier message privé non noté", { compte: channelAccountId, code: error.code });
}

export async function verifierSurveillanceInstagram(supabase: SupabaseClient, maintenant: Date = new Date()) {
  const { data, error } = await supabase
    .from("channel_accounts")
    .select("id, gestionnaire_id, nom, statut, en_ligne_le, created_at, dernier_entrant_social_le, alerte_surveillance")
    .eq("canal", "instagram")
    .eq("statut", "en_ligne")
    // Sans jeton, aucun vrai compte n'est relié (ex. compte de démo de
    // l'examen Meta, supabase/demo/) : rien à surveiller.
    .not("jeton_chiffre", "is", null);
  if (error) {
    console.error("[surveillance] Lecture des comptes Instagram impossible", { code: error.code });
    return { alertes: 0 };
  }

  let alertes = 0;
  for (const compte of (data ?? []) as CompteInstagramSurveille[]) {
    const alerte = alerteInstagramDue(compte, maintenant);
    if (!alerte || compte.alerte_surveillance === alerte) continue;

    // Condition sur l'ancienne valeur : une seule alerte même si deux
    // vérifications tournent en même temps.
    let requete = supabase
      .from("channel_accounts")
      .update({ alerte_surveillance: alerte, alerte_surveillance_le: maintenant.toISOString() })
      .eq("id", compte.id);
    requete = compte.alerte_surveillance
      ? requete.eq("alerte_surveillance", compte.alerte_surveillance)
      : requete.is("alerte_surveillance", null);
    const { data: maj, error: erreurMaj } = await requete.select("id");
    if (erreurMaj || !maj || (maj as unknown[]).length === 0) continue;

    alertes++;
    const { data: admins, error: erreurAdmins } = await supabase.from("profils").select("id").eq("est_admin", true);
    if (erreurAdmins) {
      console.error("[surveillance] Lecture des administrateurs impossible", { code: erreurAdmins.code });
      continue;
    }
    const lignes = ((admins ?? []) as { id: string }[]).map((a) => ({
      gestionnaire_id: a.id,
      type: "alerte_numero",
      titre: `Alerte Instagram ${compte.nom ?? ""}`.trim(),
      message: MESSAGES_ALERTE_SOCIAL[alerte] ?? alerte,
      lien: `/admin/clients/${compte.gestionnaire_id}`,
    }));
    if (lignes.length > 0) {
      const { error: erreurNotif } = await supabase.from("notifications").insert(lignes);
      if (erreurNotif) console.error("[surveillance] Notifications admin non créées", { code: erreurNotif.code });
    }
    console.warn("[surveillance] Alerte Instagram", { compte: compte.id, alerte });
  }
  return { alertes };
}
