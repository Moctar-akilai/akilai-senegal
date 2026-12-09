import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Accord des contacts pour les messages marketing WhatsApp.
//
// - contacts.consentement_marketing : oui / non / inconnu, avec date, source
//   (formulaire, conversation, import, qr_code, publicite, stop, start) et
//   preuve facultative.
// - Un message entrant « STOP », « ARRÊT » ou « UNSUBSCRIBE » (casse et
//   accents ignorés, ponctuation finale tolérée) enregistre le refus, ajoute
//   le numéro à exclusions_whatsapp et renvoie une courte confirmation.
//   « START » réactive l'accord et retire l'exclusion. Ces messages ne
//   déclenchent pas l'IA.
// - Un modèle marketing ne part que vers un contact « oui » et non exclu.
// ============================================================================

import {
  LIBELLE_CONSENTEMENT,
  LIBELLE_SOURCE,
  SOURCES_SAISIES,
  type Consentement,
  type SourceConsentement,
} from "./consentement-libelles";

export { LIBELLE_CONSENTEMENT, LIBELLE_SOURCE, SOURCES_SAISIES };
export type { Consentement, SourceConsentement };

export type MotCle = "stop" | "start";

export const CONFIRMATION_STOP =
  "C'est noté : vous ne recevrez plus de messages promotionnels de notre part. Envoyez START pour les réactiver.";
export const CONFIRMATION_START =
  "C'est noté : vous recevrez de nouveau nos actualités. Envoyez STOP à tout moment pour arrêter.";

function normaliser(texte: string) {
  return texte
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s.!,;:]+$/g, "")
    .replace(/^[\s"'«]+|[\s"'»]+$/g, "")
    .trim();
}

// Bouton de désinscription des modèles marketing (réponse rapide, voir
// BOUTON_DESINSCRIPTION) : son texte revient tel quel dans le message.
const MOTS_BOUTON_DESINSCRIPTION = ["arreter les promos", "stop promotions", "stop promos"];

// Le message entier doit être le mot-clé (« stop », « Stop ! », « ARRÊT ») :
// une phrase qui contient « stop » n'est pas un désabonnement.
export function motCleConsentement(texte: string | null | undefined): MotCle | null {
  if (!texte) return null;
  const mot = normaliser(texte);
  if (mot === "stop" || mot === "arret" || mot === "unsubscribe" || MOTS_BOUTON_DESINSCRIPTION.includes(mot)) return "stop";
  if (mot === "start") return "start";
  return null;
}

export async function appliquerMotCle(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; contactId: string; telephone: string | null; motCle: MotCle },
  maintenant: Date = new Date()
) {
  const date = maintenant.toISOString();
  const { error } = await supabase
    .from("contacts")
    .update({
      consentement_marketing: demande.motCle === "stop" ? "non" : "oui",
      consentement_le: date,
      consentement_source: demande.motCle,
      consentement_preuve: demande.motCle === "stop" ? "Message STOP reçu sur WhatsApp" : "Message START reçu sur WhatsApp",
    })
    .eq("id", demande.contactId)
    .eq("gestionnaire_id", demande.gestionnaireId);
  if (error) console.error("[consentement] Accord non mis à jour", { contact: demande.contactId, code: error.code });

  if (!demande.telephone) return;
  if (demande.motCle === "stop") {
    const { error: erreurExclusion } = await supabase
      .from("exclusions_whatsapp")
      .upsert(
        { gestionnaire_id: demande.gestionnaireId, telephone: demande.telephone, contact_id: demande.contactId, raison: "stop" },
        { onConflict: "gestionnaire_id,telephone", ignoreDuplicates: true }
      );
    if (erreurExclusion) console.error("[consentement] Exclusion non enregistrée", { contact: demande.contactId, code: erreurExclusion.code });
  } else {
    const { error: erreurRetrait } = await supabase
      .from("exclusions_whatsapp")
      .delete()
      .eq("gestionnaire_id", demande.gestionnaireId)
      .eq("telephone", demande.telephone);
    if (erreurRetrait) console.error("[consentement] Exclusion non retirée", { contact: demande.contactId, code: erreurRetrait.code });
  }
}

export async function estExclu(supabase: SupabaseClient, gestionnaireId: string, telephone: string | null) {
  if (!telephone) return false;
  const { data } = await supabase
    .from("exclusions_whatsapp")
    .select("id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("telephone", telephone)
    .maybeSingle();
  return !!data;
}

// Raison qui interdit un message marketing à ce contact (null : autorisé).
export async function refusMarketing(
  supabase: SupabaseClient,
  gestionnaireId: string,
  contact: { consentement_marketing: string | null; telephone: string | null }
): Promise<string | null> {
  if (await estExclu(supabase, gestionnaireId, contact.telephone)) {
    return "Ce contact a demandé à ne plus recevoir de messages promotionnels (STOP).";
  }
  if (contact.consentement_marketing !== "oui") {
    return "Un modèle marketing ne peut être envoyé qu'à un contact qui a donné son accord. Enregistrez son accord sur sa fiche (CRM) ou choisissez un modèle utilitaire.";
  }
  return null;
}

// Saisie manuelle depuis la fiche contact ou l'import.
export function validerConsentement(entree: { consentement?: unknown; source?: unknown; preuve?: unknown }) {
  const consentement = entree.consentement;
  if (consentement !== "oui" && consentement !== "non" && consentement !== "inconnu") return { erreur: "Accord invalide." } as const;
  let source: SourceConsentement | null = null;
  if (consentement !== "inconnu") {
    if (typeof entree.source !== "string" || !SOURCES_SAISIES.includes(entree.source as SourceConsentement)) {
      return { erreur: "Indiquez comment l'accord a été recueilli (formulaire, conversation, import, QR code ou publicité)." } as const;
    }
    source = entree.source as SourceConsentement;
  }
  const preuveBrute = typeof entree.preuve === "string" ? entree.preuve.trim() : "";
  if (preuveBrute.length > 500) return { erreur: "Preuve : 500 caractères au plus." } as const;
  return { consentement: consentement as Consentement, source, preuve: preuveBrute || null } as const;
}
