import { NextResponse, type NextRequest } from "next/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import {
  obtenirConnexionGoogleCalendar,
  listerEvenements,
  creerEvenement,
  type EvenementGoogle,
} from "@/lib/integrations/google-calendar";
import { enrichirEvenements } from "@/lib/agenda/evenements";
import type { EvenementAgenda } from "@/lib/agenda/agenda-commun";
import { createServiceClient } from "@/lib/supabase/service";
import { enregistrerRendezVous } from "@/lib/automatiques/rappels";
import { fuseauDe } from "@/lib/restaurant/fuseau-etablissement";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { localVersUtc } from "@/lib/fuseau";

// Lecture (GET) / création (POST) d'événements sur le calendrier connecté
// de la page /dashboard/agenda — voir src/app/dashboard/agenda/AgendaView.tsx.

type Reponse<T> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse<never>>({ ok: false, error: message }, { status });
}

function estString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function versEvenementAgenda(e: EvenementGoogle): EvenementAgenda {
  return { id: e.id, titre: e.titre, debut: e.debut, fin: e.fin, description: e.description, lieu: e.lieu };
}

export async function GET(request: NextRequest) {
  let gestionnaire: { id: string };
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return erreur("Non authentifié.", 401);
  }

  const debut = request.nextUrl.searchParams.get("debut");
  const fin = request.nextUrl.searchParams.get("fin");
  if (!debut || !fin) return erreur("Période requise.");

  try {
    const connexion = await obtenirConnexionGoogleCalendar(gestionnaire.id);
    if (!connexion) return erreur("Google Agenda n'est pas connecté.", 400);

    const evenements = await listerEvenements(connexion.accessToken, connexion.calendarId, debut, fin);
    // Origine, statut, contact, conversation et rappels depuis rendez_vous
    // (du compte seulement), plus les rendez-vous annulés de la période.
    const enrichis = await enrichirEvenements(createServiceClient(), gestionnaire.id, evenements.map(versEvenementAgenda), debut, fin);
    return NextResponse.json<Reponse<EvenementAgenda[]>>({ ok: true, data: enrichis });
  } catch (e) {
    console.error("[agenda] Échec de la lecture des événements Google Calendar:", e);
    return erreur(e instanceof Error ? e.message : "Impossible de lire le calendrier.", 502);
  }
}

export async function POST(request: NextRequest) {
  let gestionnaire: { id: string };
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return erreur("Non authentifié.", 401);
  }

  const body = await request.json().catch(() => null);
  if (!body || !estString(body.titre) || !estString(body.date) || !estString(body.heureDebut) || !estString(body.heureFin)) {
    return erreur("Titre, date, heure de début et heure de fin sont requis.");
  }

  try {
    const connexion = await obtenirConnexionGoogleCalendar(gestionnaire.id);
    if (!connexion) return erreur("Google Agenda n'est pas connecté.", 400);

    // La date/heure saisie est lue dans le fuseau de l'entreprise, ou dans
    // celui de l'établissement choisi (migration 067).
    const supabase = createServiceClient();
    let etablissementId: string | null = null;
    let fuseau = await lireFuseau(supabase, gestionnaire.id);
    if (estString(body.etablissementId)) {
      const { data: etab } = await supabase
        .from("restaurant_etablissements")
        .select("id, fuseau_horaire")
        .eq("id", body.etablissementId)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!etab) return erreur("Établissement introuvable.", 404);
      etablissementId = (etab as { id: string }).id;
      fuseau = fuseauDe(etab as { fuseau_horaire?: unknown }, fuseau);
    }
    const debut = localVersUtc(body.date, body.heureDebut, fuseau);
    const fin = localVersUtc(body.date, body.heureFin, fuseau);
    if (!debut || !fin) return erreur("Date ou heure invalide.");
    if (fin.getTime() <= debut.getTime()) return erreur("L'heure de fin doit suivre l'heure de début.");

    // Contact facultatif : doit appartenir au compte.
    let contactId: string | null = null;
    if (estString(body.contactId)) {
      const { data: contact } = await supabase
        .from("contacts")
        .select("id")
        .eq("id", body.contactId)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!contact) return erreur("Contact introuvable.", 404);
      contactId = contact.id;
    }

    const evenement = await creerEvenement(connexion.accessToken, connexion.calendarId, {
      titre: body.titre,
      description: estString(body.description) ? body.description : null,
      debutISO: debut.toISOString(),
      finISO: fin.toISOString(),
      contactId: contactId ?? undefined,
    });
    if (contactId) {
      await enregistrerRendezVous(supabase, { gestionnaireId: gestionnaire.id, contactId, evenement, source: "dashboard", etablissementId });
    }
    return NextResponse.json<Reponse<EvenementAgenda>>({ ok: true, data: versEvenementAgenda(evenement) });
  } catch (e) {
    console.error("[agenda] Échec de la création d'un événement Google Calendar:", e);
    return erreur(e instanceof Error ? e.message : "Impossible de créer le rendez-vous.", 502);
  }
}
