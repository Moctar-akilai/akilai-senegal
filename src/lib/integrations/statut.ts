import type { createServiceClient } from "@/lib/supabase/service";

// Petit helper partagé (webhook WhatsApp + pages assistants) : est-ce que
// Google Calendar est connecté et utilisable pour ce gestionnaire ?
export async function estGoogleCalendarConnecte(
  supabase: ReturnType<typeof createServiceClient>,
  gestionnaireId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("integrations")
    .select("statut")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("fournisseur", "google_calendar")
    .maybeSingle();
  return data?.statut === "connecte";
}

export const TYPE_NOTIFICATION_AGENDA = "google_agenda_deconnecte";
const INTERVALLE_ALERTE_AGENDA_MS = 24 * 60 * 60 * 1000;

// Prévient l'entreprise que son assistant ne peut plus prendre de rendez-vous
// (Google Agenda absent, en erreur, ou jeton refusé par Google). Une
// notification au plus par 24 h et par compte. Renvoie vrai si elle a été créée.
export async function signalerGoogleAgendaDeconnecte(
  supabase: ReturnType<typeof createServiceClient>,
  gestionnaireId: string,
  maintenant: Date = new Date()
): Promise<boolean> {
  const depuis = new Date(maintenant.getTime() - INTERVALLE_ALERTE_AGENDA_MS).toISOString();
  const { data: recentes } = await supabase
    .from("notifications")
    .select("id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("type", TYPE_NOTIFICATION_AGENDA)
    .gte("created_at", depuis)
    .limit(1);
  if ((recentes ?? []).length > 0) return false;
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: gestionnaireId,
    type: TYPE_NOTIFICATION_AGENDA,
    titre: "Google Agenda déconnecté",
    message:
      "Votre assistant ne peut plus enregistrer de rendez-vous : Google Agenda n'est plus connecté. Reconnectez-le pour que les rendez-vous soient de nouveau pris automatiquement. En attendant, les demandes de rendez-vous sont transmises à votre équipe.",
    lien: "/dashboard/integrations",
  });
  if (error) {
    console.error("[agenda] Notification « Google Agenda déconnecté » non créée", { gestionnaire: gestionnaireId, code: error.code });
    return false;
  }
  console.warn("[agenda] Google Agenda déconnecté : entreprise prévenue", { gestionnaire: gestionnaireId });
  return true;
}
