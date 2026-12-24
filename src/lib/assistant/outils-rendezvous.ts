import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { obtenirConnexionGoogleCalendar } from "@/lib/integrations/google-calendar";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { synchroniserContactNotion } from "@/lib/integrations/notion";
import type { ConfigIntegration } from "@/lib/integrations/fournisseurs";
import { enregistrerRendezVous } from "@/lib/automatiques/rappels";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { lireFuseauEtablissement } from "@/lib/restaurant/fuseau-etablissement";
import { utcVersLocal } from "@/lib/fuseau";
import { signalerGoogleAgendaDeconnecte } from "@/lib/integrations/statut";
import { bornesJourLocal, creneauxLibresProches, minutesDepuisMinuit, normaliserHeure, versISO } from "@/lib/agenda/creneaux";
import {
  annulerRendezVousAgenda,
  apiGoogleAgenda,
  deplacerRendezVous,
  ErreurAgenda,
  estUuid,
  lireRendezVous,
  rapprocherRendezVousDuContact,
  type ApiAgenda,
} from "@/lib/agenda/rendez-vous";
import { libelleJour, phraseDateActuelle } from "./date-du-jour";

// Outils de prise de rendez-vous exposés à l'assistant (function
// calling OpenAI) — seulement quand Google Calendar est connecté pour le
// gestionnaire concerné (voir genererReponseAssistant dans ./ia.ts).
//
// Les dates et heures données par le client sont dans le fuseau de
// l'entreprise (parametres_compte.fuseau_horaire, comme les rappels) : elles
// sont converties en instant UTC (src/lib/agenda/creneaux.ts).
export { versISO, bornesJourLocal, creneauxLibresProches } from "@/lib/agenda/creneaux";

// Un créneau déjà passé (date relative mal résolue par le modèle, par
// exemple) est refusé avant tout appel à Google.
export function refusCreneauPasse(debutISO: string, maintenant: Date, fuseau: string): string | null {
  if (new Date(debutISO).getTime() >= maintenant.getTime()) return null;
  return JSON.stringify({
    succes: false,
    erreur: `Ce créneau est déjà passé. ${phraseDateActuelle(maintenant, fuseau)} Recalcule la date à partir d'aujourd'hui ou demande au client de préciser.`,
  });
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
      name: "lister_rendez_vous",
      description:
        "Liste les rendez-vous à venir de ce client (identifiant, jour, date, heure, titre, statut). À appeler AVANT tout report ou annulation, pour obtenir le rendez_vous_id. S'il y en a plusieurs, demande au client lequel est concerné avant d'agir.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "annuler_ou_reporter_rendez_vous",
      description:
        "Annule ou reporte UN rendez-vous existant de ce client, désigné par son rendez_vous_id (obtenu avec lister_rendez_vous, jamais inventé). Pour un report, nouvelle_date et nouvelle_heure sont la NOUVELLE date et la NOUVELLE heure souhaitées ; la disponibilité est vérifiée par l'outil.",
      parameters: {
        type: "object",
        properties: {
          rendez_vous_id: {
            type: "string",
            description: "Identifiant exact du rendez-vous concerné, tel que renvoyé par lister_rendez_vous (champ rendez_vous_id).",
          },
          action: { type: "string", enum: ["annuler", "reporter"] },
          nouvelle_date: { type: "string", description: "Nouvelle date, AAAA-MM-JJ — requis si action=reporter" },
          nouvelle_heure: { type: "string", description: "Nouvelle heure de début, HH:MM (24h) — requis si action=reporter" },
        },
        required: ["rendez_vous_id", "action"],
        additionalProperties: false,
      },
    },
  },
];

function estString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

async function outilVerifierDisponibilite(
  api: ApiAgenda,
  args: Record<string, unknown>,
  fuseau: string,
  maintenant: Date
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
  const passe = refusCreneauPasse(debutISO, maintenant, fuseau);
  if (passe) return passe;

  const evenementsJour = await api.lister(jour.debut, jour.fin);

  const debutSouhaite = new Date(debutISO);
  const finSouhaite = new Date(finISO);
  const chevauche = evenementsJour.some(
    (e) => debutSouhaite < new Date(e.fin) && finSouhaite > new Date(e.debut)
  );

  if (!chevauche) return JSON.stringify({ succes: true, disponible: true });

  const dureeMinutes = Math.max(30, (finSouhaite.getTime() - debutSouhaite.getTime()) / 60000);
  const creneaux = creneauxLibresProches(evenementsJour, dureeMinutes, minutesDepuisMinuit(normaliserHeure(heureDebut) ?? heureDebut), fuseau);
  return JSON.stringify({ succes: true, disponible: false, creneaux_libres_proches: creneaux });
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
  supabase: SupabaseClient,
  api: ApiAgenda,
  args: Record<string, unknown>,
  contactId: string,
  gestionnaireId: string,
  fuseau: string,
  maintenant: Date,
  etablissementId: string | null = null
): Promise<string> {
  if (!estString(args.titre) || !estString(args.date) || !estString(args.heure_debut) || !estString(args.heure_fin)) {
    return JSON.stringify({ succes: false, erreur: "titre, date, heure_debut et heure_fin sont requis." });
  }
  const titre = args.titre;
  const date = args.date.trim();
  const heureDebut = normaliserHeure(args.heure_debut) ?? args.heure_debut;
  const heureFin = normaliserHeure(args.heure_fin) ?? args.heure_fin;
  const description = typeof args.description === "string" ? args.description : null;
  const nomContact = estString(args.nom_contact) ? args.nom_contact : null;
  const emailContact = estString(args.email_contact) ? args.email_contact : null;

  const debutISO = versISO(date, heureDebut, fuseau);
  const finISO = versISO(date, heureFin, fuseau);
  if (!debutISO || !finISO) {
    return JSON.stringify({ succes: false, erreur: "Date ou heure invalide (formats attendus AAAA-MM-JJ et HH:MM)." });
  }
  const passe = refusCreneauPasse(debutISO, maintenant, fuseau);
  if (passe) return passe;

  const evenement = await api.creer({ titre, description, debutISO, finISO, contactId });

  // L'événement existe dans Google Agenda : la suite (fiche contact, miroir
  // et rappel) ne doit pas transformer ce succès en échec annoncé au client.
  let rendezVousId: string | null = null;
  try {
    await mettreAJourContactSiUtile(gestionnaireId, contactId, nomContact, emailContact);
    // Miroir du rendez-vous + rappel WhatsApp programmé (s'il est activé).
    const rdv = await enregistrerRendezVous(supabase, { gestionnaireId, contactId, evenement, source: "assistant", etablissementId }, maintenant);
    rendezVousId = rdv?.id ?? null;
  } catch (erreur) {
    console.error("[outils-rendezvous] Rendez-vous créé, miroir non enregistré", {
      evenement: evenement.id,
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
    });
  }

  return JSON.stringify({
    succes: true,
    evenement_id: evenement.id,
    ...(rendezVousId ? { rendez_vous_id: rendezVousId } : {}),
    debut: evenement.debut,
    message: `Rendez-vous "${titre}" enregistré dans l'agenda le ${libelleJour(date)} de ${heureDebut} à ${heureFin} (fuseau ${fuseau}). Confirme au client exactement ce jour et cette heure.`,
  });
}

// Libellé en clair d'un instant dans le fuseau de l'entreprise :
// « mercredi 16 décembre 2026 à 10:00 ».
function enClair(iso: string, fuseau: string) {
  const local = utcVersLocal(iso, fuseau);
  return { date: local.date, heure: local.heure, libelle: `${libelleJour(local.date)} à ${local.heure}` };
}

async function outilListerRendezVous(
  supabase: SupabaseClient,
  api: ApiAgenda,
  contactId: string,
  gestionnaireId: string,
  fuseau: string,
  maintenant: Date
): Promise<string> {
  const lignes = await rapprocherRendezVousDuContact(supabase, api, gestionnaireId, contactId, maintenant);
  const rendezVous = lignes.map((l) => {
    const debut = enClair(l.debut, fuseau);
    return {
      rendez_vous_id: l.id,
      quand: debut.libelle,
      date: debut.date,
      heure: debut.heure,
      ...(l.fin ? { heure_fin: enClair(l.fin, fuseau).heure } : {}),
      titre: l.titre ?? "Rendez-vous",
      statut: "prévu",
    };
  });
  if (rendezVous.length === 0) {
    return JSON.stringify({ succes: true, nombre: 0, rendez_vous: [], message: "Ce client n'a aucun rendez-vous à venir." });
  }
  return JSON.stringify({
    succes: true,
    nombre: rendezVous.length,
    fuseau,
    rendez_vous: rendezVous,
    message:
      rendezVous.length > 1
        ? "Plusieurs rendez-vous à venir : demande au client lequel il veut reporter ou annuler (en citant leurs jours et heures), puis utilise son rendez_vous_id."
        : "Un seul rendez-vous à venir : utilise son rendez_vous_id.",
  });
}

async function outilAnnulerOuReporter(
  supabase: SupabaseClient,
  api: ApiAgenda,
  args: Record<string, unknown>,
  contactId: string,
  gestionnaireId: string,
  fuseau: string,
  maintenant: Date
): Promise<string> {
  const action = args.action === "reporter" ? "reporter" : args.action === "annuler" ? "annuler" : null;
  if (!action) return JSON.stringify({ succes: false, erreur: "action doit être 'annuler' ou 'reporter'." });

  const idInconnu = JSON.stringify({
    succes: false,
    erreur:
      "rendez_vous_id manquant ou inconnu. Appelle d'abord lister_rendez_vous et reprends exactement le rendez_vous_id du rendez-vous choisi par le client (ce n'est ni une date ni une heure).",
  });
  if (!estUuid(args.rendez_vous_id)) return idInconnu;
  const ligne = await lireRendezVous(supabase, gestionnaireId, { id: args.rendez_vous_id.trim() });
  // Seulement un rendez-vous de CE contact.
  if (!ligne || ligne.contact_id !== contactId) return idInconnu;
  if (ligne.statut !== "prevu") {
    return JSON.stringify({ succes: false, erreur: "Ce rendez-vous est déjà annulé. Appelle lister_rendez_vous pour voir les rendez-vous à venir." });
  }
  if (new Date(ligne.debut).getTime() < maintenant.getTime()) {
    return JSON.stringify({ succes: false, erreur: "Ce rendez-vous est déjà passé : il ne peut plus être modifié." });
  }
  const avant = enClair(ligne.debut, fuseau).libelle;

  if (action === "annuler") {
    await annulerRendezVousAgenda(supabase, api, { gestionnaireId, evenementId: ligne.evenement_id, maintenant });
    return JSON.stringify({
      succes: true,
      evenement_id: ligne.evenement_id,
      rendez_vous_id: ligne.id,
      message: `Le rendez-vous du ${avant} a bien été annulé dans l'agenda.`,
    });
  }

  if (!estString(args.nouvelle_date) || !estString(args.nouvelle_heure)) {
    return JSON.stringify({ succes: false, erreur: "nouvelle_date (AAAA-MM-JJ) et nouvelle_heure (HH:MM) sont requis pour reporter." });
  }
  const nouvelleDate = args.nouvelle_date.trim();
  const nouvelleHeure = normaliserHeure(args.nouvelle_heure);
  const debutISO = nouvelleHeure ? versISO(nouvelleDate, nouvelleHeure, fuseau) : null;
  if (!debutISO || !nouvelleHeure) {
    return JSON.stringify({ succes: false, erreur: "Nouvelle date ou heure invalide (formats attendus AAAA-MM-JJ et HH:MM)." });
  }
  const passe = refusCreneauPasse(debutISO, maintenant, fuseau);
  if (passe) return passe;

  try {
    const { evenement } = await deplacerRendezVous(supabase, api, {
      gestionnaireId,
      evenementId: ligne.evenement_id,
      debutISO,
      fuseau,
      maintenant,
      verifierDisponibilite: true,
      source: "assistant",
    });
    return JSON.stringify({
      succes: true,
      evenement_id: evenement.id,
      rendez_vous_id: ligne.id,
      message: `Le rendez-vous du ${avant} a bien été reporté au ${libelleJour(nouvelleDate)} à ${nouvelleHeure} (fuseau ${fuseau}). Confirme au client exactement ce jour et cette heure.`,
    });
  } catch (e) {
    if (!(e instanceof ErreurAgenda)) throw e;
    if (e.code === "occupe") {
      return JSON.stringify({
        succes: false,
        disponible: false,
        erreur: "Ce nouveau créneau n'est pas libre : propose au client un des créneaux libres proches, puis rappelle cet outil avec celui qu'il choisit.",
        creneaux_libres_proches: e.creneauxLibres,
      });
    }
    if (e.code === "supprime") {
      return JSON.stringify({ succes: false, erreur: "Ce rendez-vous a déjà été supprimé de l'agenda par l'équipe : il ne peut plus être reporté." });
    }
    return JSON.stringify({ succes: false, erreur: e.message });
  }
}

export type DependancesOutils = {
  supabase?: SupabaseClient;
  // Accès Google Agenda déjà ouvert (tests) ; sinon connexion du compte.
  api?: ApiAgenda;
  fuseau?: string;
};

// Résultat renvoyé au modèle (JSON). technique : l'agenda est injoignable ou
// déconnecté, l'assistant doit passer la main (voir ia.ts).
export async function executerOutilRendezVous(
  nom: string,
  argsJSON: string,
  ctx: { gestionnaireId: string; contactId: string; etablissementId?: string | null; maintenant?: Date },
  deps: DependancesOutils = {}
): Promise<string> {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(argsJSON || "{}");
  } catch {
    return JSON.stringify({ succes: false, erreur: "Arguments invalides." });
  }
  const maintenant = ctx.maintenant ?? new Date();
  const supabase = deps.supabase ?? createServiceClient();

  let api = deps.api ?? null;
  if (!api) {
    let connexion: Awaited<ReturnType<typeof obtenirConnexionGoogleCalendar>>;
    try {
      connexion = await obtenirConnexionGoogleCalendar(ctx.gestionnaireId);
    } catch {
      // Jeton refusé par Google : intégration passée en erreur et entreprise
      // prévenue par obtenirConnexionGoogleCalendar.
      return JSON.stringify({ succes: false, technique: true, erreur: "Google Agenda n'est plus connecté : le rendez-vous ne peut pas être enregistré." });
    }
    if (!connexion) {
      await signalerGoogleAgendaDeconnecte(supabase, ctx.gestionnaireId, maintenant);
      return JSON.stringify({ succes: false, technique: true, erreur: "Google Agenda n'est pas connecté : le rendez-vous ne peut pas être enregistré." });
    }
    api = apiGoogleAgenda(connexion.accessToken, connexion.calendarId);
  }

  try {
    // Conversation sur le numéro d'un établissement : son fuseau (migration
    // 067), sinon celui du compte.
    const fuseau = deps.fuseau ?? (ctx.etablissementId ? await lireFuseauEtablissement(supabase, ctx.gestionnaireId, ctx.etablissementId) : await lireFuseau(supabase, ctx.gestionnaireId));

    switch (nom) {
      case "verifier_disponibilite":
        return await outilVerifierDisponibilite(api, args, fuseau, maintenant);
      case "prendre_rendez_vous":
        return await outilPrendreRendezVous(supabase, api, args, ctx.contactId, ctx.gestionnaireId, fuseau, maintenant, ctx.etablissementId ?? null);
      case "lister_rendez_vous":
        return await outilListerRendezVous(supabase, api, ctx.contactId, ctx.gestionnaireId, fuseau, maintenant);
      case "annuler_ou_reporter_rendez_vous":
        return await outilAnnulerOuReporter(supabase, api, args, ctx.contactId, ctx.gestionnaireId, fuseau, maintenant);
      default:
        return JSON.stringify({ succes: false, erreur: "Outil inconnu." });
    }
  } catch (erreur) {
    console.error("[outils-rendezvous] Appel Google Calendar impossible", {
      outil: nom,
      erreur: erreur instanceof Error ? erreur.name : "inconnue",
    });
    return JSON.stringify({ succes: false, technique: true, erreur: "Impossible de contacter Google Agenda pour le moment : le rendez-vous n'est pas enregistré." });
  }
}
