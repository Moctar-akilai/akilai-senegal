import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenirConnexionGoogleCalendar } from "@/lib/integrations/google-calendar";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { versISO } from "@/lib/agenda/creneaux";
import { annulerRendezVousAgenda, apiGoogleAgenda, deplacerRendezVous, ErreurAgenda, type ApiAgenda } from "@/lib/agenda/rendez-vous";

// ============================================================================
// Actions de l'Agenda du dashboard (agenda.deplacer, agenda.annuler) :
// l'événement est modifié dans le Google Agenda connecté par le compte (la
// session), puis le miroir `rendez_vous` et son rappel sont mis à jour.
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

export function estActionAgenda(action: string) {
  return action.startsWith("agenda.");
}

// Identifiant d'événement Google : lettres, chiffres, « _ » et « - ».
function evenementIdValide(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{1,1024}$/.test(v);
}

export type DependancesActionsAgenda = { api?: ApiAgenda | null; maintenant?: Date };

export async function traiterActionAgenda(
  action: string,
  body: Record<string, unknown>,
  gestionnaireId: string,
  supabase: SupabaseClient,
  deps: DependancesActionsAgenda = {}
) {
  if (action !== "agenda.deplacer" && action !== "agenda.annuler") return erreur("Action inconnue.");
  if (!evenementIdValide(body.evenementId)) return erreur("Rendez-vous introuvable.", 404);
  const maintenant = deps.maintenant ?? new Date();

  let api = deps.api ?? null;
  if (deps.api === undefined) {
    try {
      const connexion = await obtenirConnexionGoogleCalendar(gestionnaireId);
      api = connexion ? apiGoogleAgenda(connexion.accessToken, connexion.calendarId) : null;
    } catch {
      api = null;
    }
  }
  if (!api) return erreur("Google Agenda n'est pas connecté : reconnectez-le dans Intégrations.", 409);

  try {
    if (action === "agenda.annuler") {
      await annulerRendezVousAgenda(supabase, api, { gestionnaireId, evenementId: body.evenementId, maintenant });
      return NextResponse.json<Reponse<{ evenementId: string }>>({ ok: true, data: { evenementId: body.evenementId } });
    }

    const fuseau = await lireFuseau(supabase, gestionnaireId);
    const date = typeof body.date === "string" ? body.date : "";
    const debutISO = typeof body.heureDebut === "string" ? versISO(date, body.heureDebut, fuseau) : null;
    const finISO = typeof body.heureFin === "string" && body.heureFin ? versISO(date, body.heureFin, fuseau) : undefined;
    if (!debutISO || finISO === null) return erreur("Date ou heure invalide.");
    const { evenement } = await deplacerRendezVous(supabase, api, {
      gestionnaireId,
      evenementId: body.evenementId,
      debutISO,
      finISO,
      fuseau,
      maintenant,
      // L'entreprise décide elle-même : un chevauchement est permis.
      verifierDisponibilite: false,
      source: "dashboard",
    });
    return NextResponse.json<Reponse<{ id: string; debut: string; fin: string }>>({
      ok: true,
      data: { id: evenement.id, debut: evenement.debut, fin: evenement.fin },
    });
  } catch (e) {
    if (e instanceof ErreurAgenda) return erreur(e.message, e.statut);
    console.error("[agenda] Modification d'un rendez-vous impossible", { action, erreur: (e as Error)?.name });
    return erreur("Google Agenda n'a pas pu être mis à jour. Réessayez dans un instant.", 502);
  }
}
