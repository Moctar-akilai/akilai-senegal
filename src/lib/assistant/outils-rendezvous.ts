import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { createServiceClient } from "@/lib/supabase/service";
import {
  obtenirConnexionGoogleCalendar,
  listerEvenements,
  listerEvenementsFutursDuContact,
  creerEvenement,
  mettreAJourEvenement,
  supprimerEvenement,
  type EvenementGoogle,
} from "@/lib/integrations/google-calendar";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { synchroniserContactNotion } from "@/lib/integrations/notion";
import type { ConfigIntegration } from "@/lib/integrations/fournisseurs";
import { annulerRendezVous, enregistrerRendezVous } from "@/lib/automatiques/rappels";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { FUSEAU_PAR_DEFAUT, localVersUtc, utcVersLocal } from "@/lib/fuseau";

// Outils de prise de rendez-vous exposés à l'assistant (function
// calling OpenAI) — seulement quand Google Calendar est connecté pour le
// gestionnaire concerné (voir genererReponseAssistant dans ./ia.ts).
//
// Les dates et heures données par le client sont dans le fuseau de
// l'entreprise (parametres_compte.fuseau_horaire, comme les rappels) : on les
// convertit en instant UTC avant de les envoyer à Google Calendar. Null si la
// date ou l'heure est invalide.
export function versISO(date: string, heure: string, fuseau: string = FUSEAU_PAR_DEFAUT): string | null {
  const instant = localVersUtc(date, heure.slice(0, 5), fuseau);
  return instant ? instant.toISOString() : null;
}

// Bornes UTC d'une journée locale de l'entreprise.
export function bornesJourLocal(date: string, fuseau: string = FUSEAU_PAR_DEFAUT): { debut: string; fin: string } | null {
  const debut = localVersUtc(date, "00:00", fuseau);
  const lendemain = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1))
        .toISOString()
        .slice(0, 10)
    : null;
  const fin = lendemain ? localVersUtc(lendemain, "00:00", fuseau) : null;
  if (!debut || !fin) return null;
  return { debut: debut.toISOString(), fin: fin.toISOString() };
}

function minutesDepuisMinuit(heureHHMM: string): number {
  const [h, m] = heureHHMM.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatMinutesEnHeure(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Cherche, dans les événements déjà connus du jour, des créneaux libres de
// la durée demandée entre 08h et 19h, triés par proximité avec l'heure
// initialement souhaitée (les 3 plus proches).
export function creneauxLibresProches(
  evenementsJour: EvenementGoogle[],
  dureeMinutes: number,
  heureSouhaiteeMinutes: number,
  fuseau: string = FUSEAU_PAR_DEFAUT
): string[] {
  const OUVERTURE = 8 * 60;
  const FERMETURE = 19 * 60;
  // Heures des événements ramenées dans le fuseau de l'entreprise (Google
  // renvoie l'heure avec le décalage de l'agenda, pas forcément le nôtre).
  const occupes = evenementsJour
    .filter((e) => e.debut.includes("T")) // ignore les événements "journée entière"
    .map((e): [number, number] => [
      minutesDepuisMinuit(utcVersLocal(e.debut, fuseau).heure),
      minutesDepuisMinuit(utcVersLocal(e.fin, fuseau).heure) || 24 * 60,
    ]);

  const libres: number[] = [];
  for (let debut = OUVERTURE; debut + dureeMinutes <= FERMETURE; debut += 30) {
    const fin = debut + dureeMinutes;
    if (!occupes.some(([od, of_]) => debut < of_ && fin > od)) libres.push(debut);
  }

  return libres
    .sort((a, b) => Math.abs(a - heureSouhaiteeMinutes) - Math.abs(b - heureSouhaiteeMinutes))
    .slice(0, 3)
    .sort((a, b) => a - b)
    .map(formatMinutesEnHeure);
}

export const OUTILS_RENDEZ_VOUS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "verifier_disponibilite",
      description:
        "Vérifie si un créneau est libre sur le calendrier. À appeler systématiquement avant de proposer ou confirmer un créneau à un client — ne jamais affirmer qu'un créneau est libre sans avoir appelé cet outil.",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "Date du créneau, format AAAA-MM-JJ" },
          heure_debut: { type: "string", description: "Heure de début, format HH:MM (24h)" },
          heure_fin: { type: "string", description: "Heure de fin, format HH:MM (24h)" },
        },
        required: ["date", "heure_debut", "heure_fin"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "prendre_rendez_vous",
      description:
        "Crée le rendez-vous dans le calendrier. N'appeler qu'après avoir confirmé la disponibilité du créneau avec verifier_disponibilite.",
      parameters: {
        type: "object",
        properties: {
          titre: { type: "string", description: "Titre court du rendez-vous" },
          date: { type: "string", description: "Date, format AAAA-MM-JJ" },
          heure_debut: { type: "string", description: "Heure de début, format HH:MM (24h)" },
          heure_fin: { type: "string", description: "Heure de fin, format HH:MM (24h)" },
          description: { type: "string", description: "Détails optionnels du rendez-vous" },
          nom_contact: {
            type: "string",
            description:
              "Nom du client, uniquement si tu l'as collecté au cours de la conversation — sera enregistré sur sa fiche CRM.",
          },
          email_contact: {
            type: "string",
            description:
              "Email du client, uniquement si tu l'as collecté au cours de la conversation — sera enregistré sur sa fiche CRM.",
          },
        },
        required: ["titre", "date", "heure_debut", "heure_fin"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "annuler_ou_reporter_rendez_vous",
      description: "Annule ou reporte un rendez-vous déjà pris par ce contact.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["annuler", "reporter"] },
          identifiant_ou_description_rdv: {
            type: "string",
            description: "Ce qui permet d'identifier le rendez-vous concerné (titre, date approximative...)",
          },
          nouvelle_date: { type: "string", description: "Nouvelle date, AAAA-MM-JJ — requis si action=reporter" },
          nouvelle_heure: { type: "string", description: "Nouvelle heure de début, HH:MM — requis si action=reporter" },
        },
        required: ["action", "identifiant_ou_description_rdv"],
      },
    },
  },
];

function estString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

async function outilVerifierDisponibilite(
  accessToken: string,
  calendarId: string,
  args: Record<string, unknown>,
  fuseau: string
): Promise<string> {
  if (!estString(args.date) || !estString(args.heure_debut) || !estString(args.heure_fin)) {
    return JSON.stringify({ succes: false, erreur: "date, heure_debut et heure_fin sont requis." });
  }
  const date = args.date;
  const heureDebut = args.heure_debut;
  const heureFin = args.heure_fin;

  const debutISO = versISO(date, heureDebut, fuseau);
  const finISO = versISO(date, heureFin, fuseau);
  const jour = bornesJourLocal(date, fuseau);
  if (!debutISO || !finISO || !jour) {
    return JSON.stringify({ succes: false, erreur: "Date ou heure invalide (formats attendus AAAA-MM-JJ et HH:MM)." });
  }

  const evenementsJour = await listerEvenements(accessToken, calendarId, jour.debut, jour.fin);

  const debutSouhaite = new Date(debutISO);
  const finSouhaite = new Date(finISO);
  const chevauche = evenementsJour.some(
    (e) => debutSouhaite < new Date(e.fin) && finSouhaite > new Date(e.debut)
  );

  if (!chevauche) return JSON.stringify({ disponible: true });

  const dureeMinutes = Math.max(30, (finSouhaite.getTime() - debutSouhaite.getTime()) / 60000);
  const creneaux = creneauxLibresProches(evenementsJour, dureeMinutes, minutesDepuisMinuit(heureDebut), fuseau);
  return JSON.stringify({ disponible: false, creneaux_libres_proches: creneaux });
}

// Si crm_actif = 'notion' et qu'une config Notion complète existe, répercute
// le nom/téléphone/email vers la base Notion (cherche par téléphone, met à
// jour si trouvée sinon crée). Pour crm_akilai ou tout fournisseur sans
// écriture construite (Airtable) : rien à faire, le contact natif suffit
// déjà. Best-effort strict — n'importe quelle erreur (clé révoquée, base
// modifiée...) est loguée mais ne remonte jamais à l'appelant : la prise de
// RDV et la mise à jour du contact natif restent la priorité.
async function synchroniserCrmExterneSiActif(
  supabase: ReturnType<typeof createServiceClient>,
  gestionnaireId: string,
  contact: { telephone: string; nom: string | null; email: string | null }
): Promise<void> {
  try {
    const { data: parametres } = await supabase
      .from("parametres_compte")
      .select("crm_actif")
      .eq("gestionnaire_id", gestionnaireId)
      .maybeSingle();
    if (parametres?.crm_actif !== "notion") return;

    const { data: integration } = await supabase
      .from("integrations")
      .select("cle_api_chiffree, config")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("fournisseur", "notion")
      .maybeSingle();

    const config = (integration?.config as ConfigIntegration | null) ?? null;
    if (!integration?.cle_api_chiffree || !config?.database_id || !config.mapping?.nom || !config.mapping?.telephone) {
      return;
    }

    const cleApi = dechiffrerCleApi(integration.cle_api_chiffree);
    await synchroniserContactNotion(cleApi, config, contact);
  } catch (erreur) {
    console.error("[outils-rendezvous] Synchronisation Notion du contact impossible", {
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
    });
  }
}

// Reporte sur la fiche CRM (table contacts, et sur le CRM externe actif le
// cas échéant — voir synchroniserCrmExterneSiActif) le nom/email collectés
// par l'assistant pendant la prise de rendez-vous — pas seulement dans les
// détails de l'événement Google Calendar. Ne touche un champ natif que
// lorsque l'assistant fournit une valeur qui diffère de ce qui est déjà
// enregistré (vide y compris) : jamais de no-op sur une valeur déjà
// identique, jamais d'écrasement en dehors d'une info réellement nouvelle
// collectée pendant cet échange.
async function mettreAJourContactSiUtile(
  gestionnaireId: string,
  contactId: string,
  nomContact: string | null,
  emailContact: string | null
): Promise<void> {
  if (!nomContact && !emailContact) return;

  const supabase = createServiceClient();
  const { data: contact } = await supabase
    .from("contacts")
    .select("nom, email, telephone")
    .eq("id", contactId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (!contact) return;

  const misesAJour: Record<string, string> = {};
  if (nomContact && nomContact !== contact.nom) misesAJour.nom = nomContact;
  if (emailContact && emailContact !== contact.email) misesAJour.email = emailContact;

  if (Object.keys(misesAJour).length > 0) {
    const { error } = await supabase
      .from("contacts")
      .update(misesAJour)
      .eq("id", contactId)
      .eq("gestionnaire_id", gestionnaireId);
    if (error) {
      console.error("[outils-rendezvous] Mise à jour de la fiche contact impossible", { code: error.code });
    }
  }

  // Le CRM externe est indexé par téléphone : les contacts Facebook /
  // Instagram (sans téléphone) n'y sont pas reportés.
  if (!contact.telephone) return;
  await synchroniserCrmExterneSiActif(supabase, gestionnaireId, {
    telephone: contact.telephone,
    nom: misesAJour.nom ?? contact.nom,
    email: misesAJour.email ?? contact.email,
  });
}

async function outilPrendreRendezVous(
  accessToken: string,
  calendarId: string,
  args: Record<string, unknown>,
  contactId: string,
  gestionnaireId: string,
  fuseau: string
): Promise<string> {
  if (!estString(args.titre) || !estString(args.date) || !estString(args.heure_debut) || !estString(args.heure_fin)) {
    return JSON.stringify({ succes: false, erreur: "titre, date, heure_debut et heure_fin sont requis." });
  }
  const titre = args.titre;
  const date = args.date;
  const heureDebut = args.heure_debut;
  const heureFin = args.heure_fin;
  const description = typeof args.description === "string" ? args.description : null;
  const nomContact = estString(args.nom_contact) ? args.nom_contact : null;
  const emailContact = estString(args.email_contact) ? args.email_contact : null;

  const debutISO = versISO(date, heureDebut, fuseau);
  const finISO = versISO(date, heureFin, fuseau);
  if (!debutISO || !finISO) {
    return JSON.stringify({ succes: false, erreur: "Date ou heure invalide (formats attendus AAAA-MM-JJ et HH:MM)." });
  }

  const evenement = await creerEvenement(accessToken, calendarId, {
    titre,
    description,
    debutISO,
    finISO,
    contactId,
  });

  await mettreAJourContactSiUtile(gestionnaireId, contactId, nomContact, emailContact);
  // Miroir du rendez-vous + rappel WhatsApp programmé (s'il est activé).
  await enregistrerRendezVous(createServiceClient(), { gestionnaireId, contactId, evenement, source: "assistant" });

  return JSON.stringify({
    succes: true,
    evenement_id: evenement.id,
    message: `Rendez-vous "${titre}" confirmé le ${date} de ${heureDebut} à ${heureFin}.`,
  });
}

async function outilAnnulerOuReporter(
  accessToken: string,
  calendarId: string,
  args: Record<string, unknown>,
  contactId: string,
  gestionnaireId: string,
  fuseau: string
): Promise<string> {
  const action = args.action === "reporter" ? "reporter" : args.action === "annuler" ? "annuler" : null;
  if (!action) return JSON.stringify({ succes: false, erreur: "action doit être 'annuler' ou 'reporter'." });

  const description = estString(args.identifiant_ou_description_rdv)
    ? args.identifiant_ou_description_rdv.toLowerCase()
    : "";

  const evenements = await listerEvenementsFutursDuContact(accessToken, calendarId, contactId);
  if (evenements.length === 0) {
    return JSON.stringify({ succes: false, erreur: "Aucun rendez-vous à venir trouvé pour ce contact." });
  }

  const cible =
    evenements.length === 1
      ? evenements[0]
      : evenements.find(
          (e) =>
            description &&
            (e.titre.toLowerCase().includes(description) || (e.description ?? "").toLowerCase().includes(description))
        );

  if (!cible) {
    return JSON.stringify({
      succes: false,
      erreur:
        "Plusieurs rendez-vous à venir trouvés pour ce contact, impossible d'identifier lequel avec certitude — demande au client de préciser la date ou le titre.",
      rendez_vous_a_venir: evenements.map((e) => ({ titre: e.titre, debut: e.debut })),
    });
  }

  if (action === "annuler") {
    await supprimerEvenement(accessToken, calendarId, cible.id);
    await annulerRendezVous(createServiceClient(), gestionnaireId, cible.id);
    return JSON.stringify({ succes: true, message: `Le rendez-vous "${cible.titre}" a bien été annulé.` });
  }

  if (!estString(args.nouvelle_date) || !estString(args.nouvelle_heure)) {
    return JSON.stringify({ succes: false, erreur: "nouvelle_date et nouvelle_heure sont requis pour reporter." });
  }
  const nouvelleDate = args.nouvelle_date;
  const nouvelleHeure = args.nouvelle_heure;
  const dureeMs = new Date(cible.fin).getTime() - new Date(cible.debut).getTime();
  const debutISO = versISO(nouvelleDate, nouvelleHeure, fuseau);
  if (!debutISO) {
    return JSON.stringify({ succes: false, erreur: "Nouvelle date ou heure invalide (formats attendus AAAA-MM-JJ et HH:MM)." });
  }
  const finISO = new Date(new Date(debutISO).getTime() + dureeMs).toISOString();

  const misAJour = await mettreAJourEvenement(accessToken, calendarId, cible.id, { debutISO, finISO });
  await enregistrerRendezVous(createServiceClient(), { gestionnaireId, contactId, evenement: misAJour, source: "assistant" });
  return JSON.stringify({
    succes: true,
    message: `Le rendez-vous "${misAJour.titre}" a bien été reporté au ${nouvelleDate} à ${nouvelleHeure}.`,
  });
}

export async function executerOutilRendezVous(
  nom: string,
  argsJSON: string,
  ctx: { gestionnaireId: string; contactId: string }
): Promise<string> {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(argsJSON || "{}");
  } catch {
    return JSON.stringify({ succes: false, erreur: "Arguments invalides." });
  }

  try {
    const connexion = await obtenirConnexionGoogleCalendar(ctx.gestionnaireId);
    if (!connexion) {
      return JSON.stringify({ succes: false, erreur: "Google Calendar n'est pas connecté." });
    }
    const { accessToken, calendarId } = connexion;
    const fuseau = await lireFuseau(createServiceClient(), ctx.gestionnaireId);

    switch (nom) {
      case "verifier_disponibilite":
        return await outilVerifierDisponibilite(accessToken, calendarId, args, fuseau);
      case "prendre_rendez_vous":
        return await outilPrendreRendezVous(accessToken, calendarId, args, ctx.contactId, ctx.gestionnaireId, fuseau);
      case "annuler_ou_reporter_rendez_vous":
        return await outilAnnulerOuReporter(accessToken, calendarId, args, ctx.contactId, ctx.gestionnaireId, fuseau);
      default:
        return JSON.stringify({ succes: false, erreur: "Outil inconnu." });
    }
  } catch (erreur) {
    console.error("[outils-rendezvous] Appel Google Calendar impossible", {
      outil: nom,
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
    });
    return JSON.stringify({ succes: false, erreur: "Impossible de contacter Google Calendar pour le moment." });
  }
}
