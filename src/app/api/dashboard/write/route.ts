import { after, NextResponse } from "next/server";
import { lireMetiersOuverts, MESSAGE_METIER_NON_OUVERT, MESSAGE_METIER_VERROUILLE } from "@/lib/entreprise/secteur";
import { rafraichirAvatar, rafraichirAvatarsDuGestionnaire } from "@/lib/comptes/avatars";
import { ErreurProfil, lireProfilWhatsapp, modifierProfilWhatsapp } from "@/lib/whatsapp/profil";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { actionAutorisee, versionsAutorisees } from "@/lib/auth/parcours-examen";
import { createClient as createClientSession } from "@/lib/supabase/server";
import { dependancesConnexionParDefaut, ErreurConnexion, relancerConnexion } from "@/lib/whatsapp/connexion";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { revoquerToken, type ConfigGoogleCalendar } from "@/lib/integrations/google-calendar";
import { mettreIaEnPause, reprendreIa } from "@/lib/canaux/conversations";
import { ErreurReponse, lireEtiquettes, preparerPieceJointe, repondreDepuisDashboard } from "@/lib/canaux/reponse-humaine";
import { connecterPages, deconnecterCompteSocial, ErreurMetaSocial } from "@/lib/meta-social/connexion";
import { ErreurCommentaire, repondreEnPrive, repondrePubliquementDepuisDashboard } from "@/lib/meta-social/commentaires";
import { envoyerModeleDepuisDashboard } from "@/lib/canaux/envoi-modele";
import { creerEtSoumettreModele, ErreurModele, resoumettreModele, supprimerModele } from "@/lib/whatsapp/modeles";
import { validerConsentement } from "@/lib/whatsapp/consentement";
import { analyserCsv, CHAMPS_IMPORT, importerContacts, MAX_OCTETS_IMPORT, normaliserTelephone, type CorrespondanceImport } from "@/lib/crm/import";
import { envoyerTestEquipe, ErreurNotificationEquipe, normaliserNumeroEquipe } from "@/lib/assistant/notification-equipe";
import { estActionCampagnes, traiterActionCampagnes } from "@/lib/dashboard/actions-campagnes";
import { estActionAgenda, traiterActionAgenda } from "@/lib/dashboard/actions-agenda";
import { estActionPublication, traiterActionPublication } from "@/lib/dashboard/actions-publication";
import { estGoogleCalendarConnecte } from "@/lib/integrations/statut";
import {
  configurationDepuisMetier,
  metierPourCreation,
  estCodeMetier,
  estTonMetier,
  fusionnerModele,
  lireQuestionsFrequentes,
  modeleMetier,
  validerQuestionsFrequentes,
} from "@/lib/metiers/metiers";
import { estActionEntreprise, traiterActionEntreprise } from "@/lib/dashboard/actions-entreprise";
import { estActionCollaboration, traiterActionCollaboration } from "@/lib/dashboard/actions-collaboration";
import { estActionReponseRapide, traiterActionReponseRapide } from "@/lib/dashboard/actions-reponses-rapides";
import { estActionContacts, traiterActionContacts } from "@/lib/dashboard/actions-contacts";
import { estActionModule, traiterActionModule } from "@/lib/dashboard/actions-module";
import { MESSAGE_ROLE_REQUIS, roleSensible, type RoleSensible } from "@/lib/auth/roles";
import { restrictionAbonnement } from "@/lib/abonnements/factures";
import { ACTIONS_BLOQUEES_RESTRICTION, MESSAGE_PUBLICATIONS_SUSPENDUES, rangRestriction } from "@/lib/abonnements/factures-commun";
import { estActionCommerce, traiterActionCommerce } from "@/lib/dashboard/actions-commerce";
import { estActionRestaurant, traiterActionRestaurant } from "@/lib/dashboard/actions-restaurant";

// Indexation de la base de connaissances lancée après la réponse (after()).
export const maxDuration = 60;

// ============================================================================
// Route d'écriture générique du dashboard
// ============================================================================
// La clé service_role ne doit jamais être exposée au navigateur : cette
// route API sert donc d'intermédiaire pour toutes les écritures du
// dashboard (formulaires, toggles, création de ressources). Chaque
// composant client envoie une action à cette seule route, qui exécute
// l'écriture ici côté serveur avec createServiceClient() et
// gestionnaire_id venant explicitement de getGestionnaireActuel() (résolu
// depuis la session Supabase réelle, jamais une valeur fournie par le
// client) — ce qui scope chaque écriture au bon compte indépendamment de
// RLS, en défense en profondeur.
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

const STATUTS_CONTACT = ["prospect", "contacte", "client", "inactif"] as const;
const STATUTS_AUTOMATISATION = ["actif", "inactif"] as const;
const STATUTS_INTEGRATION = ["non_connecte", "connecte", "erreur"] as const;
const PRIORITES_TICKET = ["basse", "normale", "haute", "urgente"] as const;
const TONS_ASSISTANT = ["professionnel", "amical", "decontracte"] as const;
const CRM_VALIDES = ["crm_akilai", "hubspot", "notion", "airtable"] as const;
const STATUTS_CONVERSATION = ["ouvert", "en_attente", "resolu"] as const;

function lireSujetsSensibles(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > 20) return null;
  const sujets = v.map((s) => (typeof s === "string" ? s.trim() : ""));
  if (sujets.some((s) => !s || s.length > 80)) return null;
  return [...new Set(sujets)];
}

// Outils du module général (migration 043) : seuls ceux envoyés sont modifiés.
function outilsModuleDepuis(c: Record<string, unknown>) {
  const valeurs: Record<string, boolean> = {};
  for (const cle of ["outil_connaissances_actif", "outil_photos_actif", "outil_localisation_actif", "outil_demandes_actif"]) {
    if (c[cle] !== undefined) valeurs[cle] = c[cle] === true;
  }
  return valeurs;
}

function estString(v: unknown): v is string {
  return typeof v === "string";
}

// Configuration d'un nouvel assistant préparée depuis un modèle de métier.
// Le rendez-vous n'est activé que si Google Agenda est connecté.
// Le métier doit être ouvert sur le compte (migration 069 : métier
// principal ou métier ajouté par AkilAI) ; sinon refus (403). Absent : le
// métier principal.
async function lireConfigurationAssistant(
  v: unknown,
  gestionnaireId: string,
  supabase: ReturnType<typeof createServiceClient>
): Promise<{ ok: true; valeurs: Record<string, unknown> } | { ok: false; erreur: string; status?: number }> {
  if (!v || typeof v !== "object") return { ok: false, erreur: "Configuration invalide." };
  const c = v as Record<string, unknown>;
  if (c.metier_code !== undefined && c.metier_code !== null && !estCodeMetier(c.metier_code)) return { ok: false, erreur: "Métier inconnu." };
  const metierCompte = metierPourCreation(c.metier_code, await lireMetiersOuverts(supabase, gestionnaireId));
  if (!metierCompte) return { ok: false, erreur: MESSAGE_METIER_NON_OUVERT, status: 403 };
  if (!TONS_ASSISTANT.includes(c.ton as (typeof TONS_ASSISTANT)[number])) return { ok: false, erreur: "Ton invalide." };
  if (!["Français", "Anglais", "Wolof"].includes(String(c.langue))) return { ok: false, erreur: "Langue invalide." };
  const prompt = typeof c.prompt === "string" ? c.prompt.slice(0, 20000) : "";
  const sujets = lireSujetsSensibles(c.sujets_sensibles ?? []);
  if (!sujets) return { ok: false, erreur: "Sujets à transférer invalides (20 au plus, 80 caractères chacun)." };
  const questions = validerQuestionsFrequentes(c.questions_frequentes);
  if (!questions) return { ok: false, erreur: "Questions fréquentes invalides (30 au plus ; une question et une réponse pour chacune)." };
  const agenda = c.outil_prise_rdv_actif === true ? await estGoogleCalendarConnecte(supabase, gestionnaireId) : false;
  const metier = modeleMetier(metierCompte);
  return {
    ok: true,
    valeurs: {
      prompt,
      ton: c.ton,
      langue: c.langue,
      sujets_sensibles: sujets,
      questions_frequentes: questions,
      outil_faq_actif: c.outil_faq_actif === true,
      outil_infos_pratiques_actif: c.outil_infos_pratiques_actif === true,
      outil_transfert_humain_actif: c.outil_transfert_humain_actif === true,
      outil_prise_rdv_actif: agenda,
      ...outilsModuleDepuis(c),
      ...(metier ? { metier_code: metier.code, metier_version: metier.version, metier_applique_le: new Date().toISOString() } : {}),
    },
  };
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== "string") {
    return erreur("Requête invalide.");
  }

  let gestionnaire: Awaited<ReturnType<typeof getGestionnaireActuel>>;
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return erreur("Non authentifié.", 401);
  }
  const supabase = createServiceClient();
  const action = body.action as string;
  // Compte d'examen : seulement les actions du parcours examiné.
  if (gestionnaire.parcoursExamen && (!actionAutorisee(gestionnaire.parcoursExamen, action) || (action === "publication.enregistrer" && !versionsAutorisees(gestionnaire.parcoursExamen, body.versions)))) {
    return NextResponse.json({ ok: false, error: "Action non disponible sur ce compte de démonstration." }, { status: 403 });
  }

  // Facture impayée depuis 15 jours (relances actives, migration 079) :
  // nouvelles campagnes et publications refusées (pause, annulation et
  // modification restent possibles).
  if (ACTIONS_BLOQUEES_RESTRICTION.has(action) && rangRestriction(await restrictionAbonnement(supabase, gestionnaire.id)) >= rangRestriction("publications")) {
    return erreur(MESSAGE_PUBLICATIONS_SUSPENDUES, 402);
  }

  // Campagnes, segments, rappels, fuseau, crédits (étape B).
  if (estActionCampagnes(action)) return traiterActionCampagnes(action, body, gestionnaire.id, supabase);
  // Agenda : déplacer ou annuler un rendez-vous (Google Agenda + miroir).
  if (estActionAgenda(action)) return traiterActionAgenda(action, body, gestionnaire.id, supabase);
  // Publication, médiathèque et circuit de validation (phase 2a).
  if (estActionPublication(action)) return traiterActionPublication(action, body, gestionnaire.id, supabase);
  // Profil de l'entreprise (questionnaire) et démarrage guidé (migration 038).
  if (estActionEntreprise(action)) return traiterActionEntreprise(action, body, gestionnaire.id, supabase);
  // Collaboration entre assistants (migration 069).
  if (estActionCollaboration(action)) return traiterActionCollaboration(action, body, gestionnaire.id, supabase);
  // Réponses rapides de la boîte de réception (migration 040).
  if (estActionReponseRapide(action)) return traiterActionReponseRapide(action, body, gestionnaire.id, supabase);
  // Contacts : coordonnées, étiquettes, actions groupées, export (migration 041).
  if (estActionContacts(action)) {
    // Suppression d'un contact : propriétaire du compte ou administrateur
    // seulement, journalisée (qui, quand, quel contact).
    let acteur: { id: string; role: RoleSensible } | undefined;
    if (action === "contact.supprimer") {
      const { data: profil } = await supabase.from("profils").select("est_admin").eq("id", gestionnaire.utilisateurId).maybeSingle();
      const role = roleSensible(gestionnaire.utilisateurId, gestionnaire.id, (profil as { est_admin?: boolean } | null)?.est_admin === true);
      if (!role) return erreur(MESSAGE_ROLE_REQUIS, 403);
      acteur = { id: gestionnaire.utilisateurId, role };
    }
    return traiterActionContacts(action, body, gestionnaire.id, supabase, acteur);
  }
  // Module général : connaissances, demandes, horaires, adresses (migration 043).
  if (estActionModule(action)) return traiterActionModule(action, body, gestionnaire.id, supabase);
  // Module Restaurant : menu, options, formules, imports (migration 044).
  if (estActionRestaurant(action)) return traiterActionRestaurant(action, body, gestionnaire.id, supabase);
  // Module Commerce : catalogue, stock, imports (migration 083).
  if (estActionCommerce(action)) return traiterActionCommerce(action, body, gestionnaire.id, gestionnaire.utilisateurId, supabase);

  switch (action) {
    case "compte.update": {
      if (!estString(body.nom) || !estString(body.telephone)) {
        return erreur("Nom et téléphone sont requis.");
      }
      const { error: err } = await supabase
        .from("profils")
        .update({ nom: body.nom, telephone: body.telephone })
        .eq("id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    // Langue de l'interface (préférence de la personne connectée, gardée
    // dans user_metadata.langue par sa propre session).
    case "compte.setLangue": {
      if (body.langue !== "fr" && body.langue !== "en") return erreur("Langue inconnue.");
      const supabaseSession = await createClientSession();
      const { error: err } = await supabaseSession.auth.updateUser({ data: { langue: body.langue } });
      if (err) return erreur("Langue non enregistrée. Réessayez.", 500);
      return ok(undefined);
    }

    case "compte.updatePassword": {
      if (!estString(body.motDePasse) || body.motDePasse.length < 8) {
        return erreur("Le mot de passe doit contenir au moins 8 caractères.");
      }
      // Changement fait AVEC la session de l'utilisateur (cookies), pas via
      // l'API admin : Supabase Auth révoque alors les autres sessions mais
      // garde celle en cours. L'API admin (updateUserById) les révoquait
      // toutes, ce qui laissait le navigateur avec des cookies morts.
      const supabaseSession = await createClientSession();
      const { error: err } = await supabaseSession.auth.updateUser({ password: body.motDePasse });
      if (err) {
        if (err.code === "same_password") return erreur("Choisissez un mot de passe différent de l'actuel.");
        if (err.code === "weak_password") return erreur("Mot de passe trop faible : allongez-le ou variez les caractères.");
        if (err.code === "reauthentication_needed" || err.status === 401) {
          return erreur("Pour des raisons de sécurité, reconnectez-vous puis recommencez.", 401);
        }
        console.error("[dashboard/write] Changement de mot de passe impossible", { code: err.code });
        return erreur("Impossible de changer le mot de passe pour le moment.", 500);
      }
      return ok(undefined);
    }

    case "assistant.create": {
      if (!estString(body.nom) || !body.nom.trim()) return erreur("Le nom est requis.");

      // La limite est débloquée uniquement depuis le backoffice admin
      // (parametres_compte.limite_assistants) — jamais autoréglable par le
      // gestionnaire lui-même. Revérifiée ici côté serveur même si le
      // bouton "+ Nouvel assistant" est déjà désactivé côté client une
      // fois la limite atteinte.
      const [{ count: nbAssistants }, { data: parametresCompte }] = await Promise.all([
        supabase
          .from("automatisations")
          .select("id", { count: "exact", head: true })
          .eq("gestionnaire_id", gestionnaire.id),
        supabase
          .from("parametres_compte")
          .select("limite_assistants")
          .eq("gestionnaire_id", gestionnaire.id)
          .maybeSingle(),
      ]);
      const limite = parametresCompte?.limite_assistants ?? 1;
      if ((nbAssistants ?? 0) >= limite) {
        return erreur("Limite atteinte — contactez le support pour en débloquer davantage.");
      }

      // Configuration préparée depuis un modèle de métier (facultative) : le
      // client a relu et complété les champs ; tout est revalidé ici.
      let configuration: Record<string, unknown> = {};
      if (body.configuration !== undefined) {
        const lu = await lireConfigurationAssistant(body.configuration, gestionnaire.id, supabase);
        if (!lu.ok) return erreur(lu.erreur, lu.status ?? 400);
        configuration = lu.valeurs;
      } else {
        // Sans configuration : le métier principal du compte, verrouillé.
        configuration = { metier_code: (await lireMetiersOuverts(supabase, gestionnaire.id))[0] };
      }

      const { data, error: err } = await supabase
        .from("automatisations")
        .insert({ gestionnaire_id: gestionnaire.id, nom: body.nom.trim(), type: "whatsapp", statut: "inactif", ...configuration })
        .select("id")
        .single();
      if (err || !data) return erreur(err?.message ?? "Impossible de créer l'assistant.", 500);
      return ok({ id: data.id as string });
    }

    case "assistant.updateConfig": {
      if (!estString(body.id)) return erreur("Requête invalide.");
      const ton = body.ton;
      if (!TONS_ASSISTANT.includes(ton)) return erreur("Ton invalide.");
      if (!estString(body.nom) || !body.nom.trim() || !estString(body.langue)) {
        return erreur("Champs manquants.");
      }
      const prompt = typeof body.prompt === "string" ? body.prompt : "";

      // Passage de main (facultatifs) : sujets qui déclenchent un transfert à
      // l'équipe, et délai de reprise automatique de l'IA (0 = jamais).
      const passageDeMain: Record<string, unknown> = {};
      if (body.sujets_sensibles !== undefined) {
        const sujets = lireSujetsSensibles(body.sujets_sensibles);
        if (!sujets) return erreur("Sujets sensibles invalides (20 au plus, 80 caractères chacun).");
        passageDeMain.sujets_sensibles = sujets;
      }
      if (body.delai_reprise_ia_minutes !== undefined) {
        const delai = body.delai_reprise_ia_minutes;
        if (!Number.isInteger(delai) || delai < 0 || delai > 10080) {
          return erreur("Délai de reprise invalide (0 à 10 080 minutes, 0 = jamais).");
        }
        passageDeMain.delai_reprise_ia_minutes = delai;
      }
      if (body.notifier_transfert_whatsapp !== undefined) {
        passageDeMain.notifier_transfert_whatsapp = body.notifier_transfert_whatsapp === true;
      }
      if (body.questions_frequentes !== undefined) {
        const questions = validerQuestionsFrequentes(body.questions_frequentes);
        if (!questions) return erreur("Questions fréquentes invalides (30 au plus ; une question et une réponse pour chacune).");
        passageDeMain.questions_frequentes = questions;
      }

      // L'assistant ciblé doit appartenir au gestionnaire. Le numéro WhatsApp
      // n'est PAS modifiable ici : il vient uniquement d'une connexion
      // vérifiée (Paramètres → WhatsApp), sinon un client pourrait détourner
      // les messages d'un numéro qui n'est pas le sien.
      const { data: automatisation } = await supabase
        .from("automatisations")
        .select("id")
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!automatisation) return erreur("Assistant introuvable.", 404);

      const { error: err } = await supabase
        .from("automatisations")
        .update({
          nom: body.nom.trim(),
          langue: body.langue,
          prompt,
          ton,
          outil_faq_actif: Boolean(body.outil_faq_actif),
          outil_prise_rdv_actif: Boolean(body.outil_prise_rdv_actif),
          outil_transfert_humain_actif: Boolean(body.outil_transfert_humain_actif),
          outil_infos_pratiques_actif: Boolean(body.outil_infos_pratiques_actif),
          ...outilsModuleDepuis(body),
          ...passageDeMain,
        })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "assistant.appliquerMetier": {
      // Appliquer un modèle de métier à un assistant existant, avec l'accord
      // du client sur chaque partie (aperçu dans le dashboard). La
      // configuration est régénérée ici depuis le code, jamais reçue du
      // navigateur.
      if (!estString(body.id) || !estCodeMetier(body.metier) || !estTonMetier(body.ton)) return erreur("Requête invalide.");
      const p = (body.parties ?? {}) as Record<string, unknown>;
      const parties = { consignes: p.consignes === true, questions: p.questions === true, sujets: p.sujets === true, outils: p.outils === true, ton: p.ton === true };
      if (!Object.values(parties).some(Boolean)) return erreur("Choisissez au moins un élément à appliquer.");
      const [{ data: assistant }, agenda, { data: profilEntreprise }, { data: parametresModules }] = await Promise.all([
        supabase
          .from("automatisations")
          .select("id, metier_code, prompt, ton, questions_frequentes, sujets_sensibles, outil_faq_actif, outil_infos_pratiques_actif, outil_transfert_humain_actif, outil_prise_rdv_actif, outil_connaissances_actif, outil_photos_actif, outil_localisation_actif, outil_demandes_actif")
          .eq("id", body.id)
          .eq("gestionnaire_id", gestionnaire.id)
          .maybeSingle(),
        estGoogleCalendarConnecte(supabase, gestionnaire.id),
        supabase.from("profils_entreprise").select("langues").eq("gestionnaire_id", gestionnaire.id).maybeSingle(),
        supabase.from("parametres_compte").select("modules_actifs").eq("gestionnaire_id", gestionnaire.id).maybeSingle(),
      ]);
      if (!assistant) return erreur("Assistant introuvable.", 404);
      // Seulement le modèle du métier de l'assistant (migration 069). Un
      // assistant encore sans métier : un métier ouvert sur le compte, qui
      // devient le sien (verrouillé ensuite).
      if (assistant.metier_code ? body.metier !== assistant.metier_code : !(await lireMetiersOuverts(supabase, gestionnaire.id)).includes(body.metier))
        return erreur(assistant.metier_code ? MESSAGE_METIER_VERROUILLE : MESSAGE_METIER_NON_OUVERT, 403);
      const { metier_code: _metierActuel, ...assistantSansMetier } = assistant;
      void _metierActuel;
      const config = configurationDepuisMetier(body.metier, {
        ton: body.ton,
        langues: (profilEntreprise?.langues as string[] | null) ?? [],
        googleAgendaConnecte: agenda,
        modules: (parametresModules?.modules_actifs as string[] | null) ?? [],
      });
      const maj = fusionnerModele(
        { ...assistantSansMetier, questions_frequentes: lireQuestionsFrequentes(assistant.questions_frequentes), sujets_sensibles: assistant.sujets_sensibles ?? [] },
        config,
        parties
      );
      const { error: err } = await supabase
        .from("automatisations")
        .update({ ...maj, metier_applique_le: new Date().toISOString() })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) {
        console.error("[assistant] Application du modèle de métier impossible", err.message);
        return erreur("Application du modèle impossible pour le moment.", 500);
      }
      return ok(undefined);
    }

    // --- Conversations (passage de main, statut, lecture, notes) --------------
    case "conversation.pauseIa":
    case "conversation.reprendreIa":
    case "conversation.setStatut":
    case "conversation.marquerLue":
    case "conversation.ajouterNote": {
      if (!estString(body.conversationId)) return erreur("Requête invalide.");
      // La conversation doit appartenir au gestionnaire.
      const { data: conversation } = await supabase
        .from("conversations")
        .select("id, ia_active, ia_pause_raison, ia_pause_le")
        .eq("id", body.conversationId)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!conversation) return erreur("Conversation introuvable.", 404);

      try {
        if (action === "conversation.pauseIa") {
          // Pause manuelle : pas de reprise automatique.
          await mettreIaEnPause(supabase, conversation, "manuel", 0);
        } else if (action === "conversation.reprendreIa") {
          await reprendreIa(supabase, conversation.id);
        } else if (action === "conversation.setStatut") {
          if (!STATUTS_CONVERSATION.includes(body.statut)) return erreur("Statut invalide.");
          const { error: err } = await supabase
            .from("conversations")
            .update({ statut: body.statut })
            .eq("id", conversation.id)
            .eq("gestionnaire_id", gestionnaire.id);
          if (err) return erreur("Changement de statut impossible.", 500);
          // Conversation résolue : l'IA reprend la main.
          if (body.statut === "resolu") await reprendreIa(supabase, conversation.id);
        } else if (action === "conversation.marquerLue") {
          const { error: err } = await supabase
            .from("conversations")
            .update({ non_lus: 0 })
            .eq("id", conversation.id)
            .eq("gestionnaire_id", gestionnaire.id);
          if (err) return erreur("Mise à jour impossible.", 500);
        } else {
          const contenu = estString(body.contenu) ? body.contenu.trim() : "";
          if (!contenu || contenu.length > 5000) return erreur("Note vide ou trop longue (5 000 caractères au plus).");
          const { error: err } = await supabase.from("notes_conversation").insert({
            conversation_id: conversation.id,
            gestionnaire_id: gestionnaire.id,
            auteur_id: gestionnaire.id,
            contenu,
          });
          if (err) return erreur("Enregistrement de la note impossible.", 500);
        }
      } catch (e) {
        console.error("[dashboard-write] Action de conversation impossible", {
          action,
          conversation: conversation.id,
          erreur: e instanceof Error ? e.name : "inconnue",
        });
        return erreur("Action impossible pour le moment.", 500);
      }
      return ok(undefined);
    }

    case "conversation.repondre":
    case "conversation.preparerPieceJointe": {
      if (!estString(body.conversationId)) return erreur("Requête invalide.");
      try {
        if (action === "conversation.preparerPieceJointe") {
          const piece = await preparerPieceJointe(supabase, {
            gestionnaireId: gestionnaire.id,
            conversationId: body.conversationId,
            typeMime: body.typeMime,
            taille: body.taille,
          });
          return ok(piece);
        }
        const pieceJointe =
          body.pieceJointe && typeof body.pieceJointe === "object"
            ? { chemin: body.pieceJointe.chemin, nomFichier: body.pieceJointe.nomFichier }
            : null;
        const resultat = await repondreDepuisDashboard(supabase, {
          gestionnaireId: gestionnaire.id,
          conversationId: body.conversationId,
          texte: body.texte,
          pieceJointe,
        });
        return ok(resultat);
      } catch (e) {
        if (e instanceof ErreurReponse) return erreur(e.message, e.statut);
        console.error("[dashboard-write] Réponse impossible", {
          action,
          conversation: body.conversationId,
          erreur: e instanceof Error ? e.name : "inconnue",
        });
        return erreur("Action impossible pour le moment.", 500);
      }
    }

    case "conversation.setEtiquettes": {
      if (!estString(body.conversationId)) return erreur("Requête invalide.");
      const etiquettes = lireEtiquettes(body.etiquettes);
      if (!etiquettes) return erreur("Étiquettes invalides : 10 au plus, 30 caractères chacune.");
      const { data, error: err } = await supabase
        .from("conversations")
        .update({ etiquettes })
        .eq("id", body.conversationId)
        .eq("gestionnaire_id", gestionnaire.id)
        .select("id")
        .maybeSingle();
      if (err) return erreur("Mise à jour impossible.", 500);
      if (!data) return erreur("Conversation introuvable.", 404);
      return ok({ etiquettes });
    }

    case "whatsapp.relancer": {
      // Reprend la connexion d'un numéro là où elle s'est arrêtée
      // (sous-compte, Sender, rattachement) — sans repasser par Meta.
      if (!estString(body.channelId)) return erreur("Requête invalide.");
      try {
        const resultat = await relancerConnexion(
          body.channelId,
          gestionnaire.id,
          dependancesConnexionParDefaut(supabase)
        );
        return ok(resultat);
      } catch (e) {
        if (e instanceof ErreurConnexion) return erreur(e.message, e.statutHttp);
        console.error("[dashboard/write] Relance WhatsApp impossible", { erreur: (e as Error).name });
        return erreur("Relance impossible pour le moment.", 500);
      }
    }

    case "whatsapp.profil.lire":
    case "whatsapp.profil.modifier": {
      // Profil WhatsApp Business du numéro, lu et modifié chez Meta
      // (contraintes revérifiées côté serveur, src/lib/whatsapp/profil.ts).
      if (!estString(body.channelId)) return erreur("Requête invalide.");
      try {
        if (action === "whatsapp.profil.lire") return ok(await lireProfilWhatsapp(supabase, gestionnaire.id, body.channelId));
        const r = await modifierProfilWhatsapp(supabase, gestionnaire.id, body.channelId, body);
        if (r.photo) {
          const channelId = body.channelId;
          after(async () => {
            const { data: compte } = await supabase
              .from("channel_accounts")
              .select("id, gestionnaire_id, canal, statut, phone_number_id, jeton_chiffre")
              .eq("id", channelId)
              .eq("gestionnaire_id", gestionnaire.id)
              .maybeSingle();
            if (compte) await rafraichirAvatar(supabase, compte);
          });
        }
        return ok(await lireProfilWhatsapp(supabase, gestionnaire.id, body.channelId));
      } catch (e) {
        if (e instanceof ErreurProfil) return erreur(e.message, e.statutHttp);
        console.error("[dashboard/write] Profil WhatsApp", { erreur: (e as Error).name });
        return erreur("Profil WhatsApp indisponible pour le moment.", 502);
      }
    }

    case "whatsapp.changerAssistant": {
      if (!estString(body.channelId) || !estString(body.automatisationId)) return erreur("Requête invalide.");
      const [{ data: canal }, { data: assistant }] = await Promise.all([
        supabase
          .from("channel_accounts")
          .select("id, numero_e164, etape")
          .eq("id", body.channelId)
          .eq("gestionnaire_id", gestionnaire.id)
          .eq("canal", "whatsapp")
          .eq("numero_interne", false)
          .maybeSingle(),
        supabase
          .from("automatisations")
          .select("id")
          .eq("id", body.automatisationId)
          .eq("gestionnaire_id", gestionnaire.id)
          .maybeSingle(),
      ]);
      if (!canal || !assistant) return erreur("Numéro ou assistant introuvable.", 404);

      const variantes = [`whatsapp:${canal.numero_e164}`, canal.numero_e164 as string];
      const { error: erreurRetrait } = await supabase
        .from("automatisations")
        .update({ numero_whatsapp: null })
        .eq("gestionnaire_id", gestionnaire.id)
        .in("numero_whatsapp", variantes);
      if (erreurRetrait) return erreur("Changement d'assistant impossible.", 500);

      // Le numéro n'est routé vers l'assistant qu'une fois le parcours
      // terminé ; avant, seul le choix est mémorisé.
      if (canal.etape === "termine") {
        const { error: erreurRattachement } = await supabase
          .from("automatisations")
          .update({ numero_whatsapp: `whatsapp:${canal.numero_e164}`, statut: "actif" })
          .eq("id", body.automatisationId)
          .eq("gestionnaire_id", gestionnaire.id);
        if (erreurRattachement) return erreur("Changement d'assistant impossible.", 500);
      }
      const { error: err } = await supabase
        .from("channel_accounts")
        .update({ automatisation_id: body.automatisationId })
        .eq("id", body.channelId)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur("Changement d'assistant impossible.", 500);
      return ok(undefined);
    }

    // --- Facebook & Instagram (app AkilAI Social) ---------------------------

    case "metaSocial.connecterPages": {
      const pageIds = Array.isArray(body.pageIds) ? body.pageIds.filter(estString).slice(0, 50) : [];
      if (!estString(body.attenteId) || pageIds.length === 0) return erreur("Choisissez au moins une Page.");
      try {
        const resultat = await connecterPages(supabase, gestionnaire.id, body.attenteId, pageIds);
        // Avatars des Pages et comptes Instagram, après la réponse.
        after(() => rafraichirAvatarsDuGestionnaire(supabase, gestionnaire.id).catch(() => undefined));
        return ok(resultat);
      } catch (e) {
        if (e instanceof ErreurMetaSocial) return erreur(e.message, e.statut);
        console.error("[dashboard/write] Connexion des Pages impossible", { erreur: (e as Error).name });
        return erreur("Connexion impossible pour le moment.", 500);
      }
    }

    case "metaSocial.deconnecter": {
      if (!estString(body.channelId)) return erreur("Requête invalide.");
      try {
        await deconnecterCompteSocial(supabase, gestionnaire.id, body.channelId);
        return ok(undefined);
      } catch (e) {
        if (e instanceof ErreurMetaSocial) return erreur(e.message, e.statut);
        console.error("[dashboard/write] Déconnexion Meta impossible", { erreur: (e as Error).name });
        return erreur("Déconnexion impossible pour le moment.", 500);
      }
    }

    case "metaSocial.setRepondreCommentaires": {
      if (!estString(body.channelId) || typeof body.actif !== "boolean") return erreur("Requête invalide.");
      const { data, error: err } = await supabase
        .from("channel_accounts")
        .update({ repondre_commentaires: body.actif })
        .eq("id", body.channelId)
        .eq("gestionnaire_id", gestionnaire.id)
        .in("canal", ["facebook", "instagram"])
        .select("id")
        .maybeSingle();
      if (err) return erreur("Mise à jour impossible.", 500);
      if (!data) return erreur("Compte introuvable.", 404);
      return ok(undefined);
    }

    case "metaSocial.changerAssistant": {
      if (!estString(body.channelId) || !estString(body.automatisationId)) return erreur("Requête invalide.");
      const { data: assistant } = await supabase
        .from("automatisations")
        .select("id")
        .eq("id", body.automatisationId)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!assistant) return erreur("Assistant introuvable.", 404);
      const { data, error: err } = await supabase
        .from("channel_accounts")
        .update({ automatisation_id: body.automatisationId })
        .eq("id", body.channelId)
        .eq("gestionnaire_id", gestionnaire.id)
        .in("canal", ["facebook", "instagram"])
        .select("id")
        .maybeSingle();
      if (err) return erreur("Changement d'assistant impossible.", 500);
      if (!data) return erreur("Compte introuvable.", 404);
      return ok(undefined);
    }

    case "commentaire.repondrePublic":
    case "commentaire.repondrePrive": {
      if (!estString(body.commentaireId) || !estString(body.texte)) return erreur("Requête invalide.");
      const texte = body.texte.trim();
      if (!texte) return erreur("Le message est vide.");
      if (texte.length > 1000) return erreur("Message trop long (1 000 caractères au plus).");
      try {
        const resultat =
          action === "commentaire.repondrePublic"
            ? await repondrePubliquementDepuisDashboard(supabase, gestionnaire.id, body.commentaireId, texte)
            : await repondreEnPrive(supabase, gestionnaire.id, body.commentaireId, texte);
        return ok(resultat);
      } catch (e) {
        if (e instanceof ErreurCommentaire) return erreur(e.message, e.statut);
        console.error("[dashboard/write] Réponse au commentaire impossible", { erreur: (e as Error).name });
        return erreur("Réponse impossible pour le moment.", 500);
      }
    }

    case "automatisation.setStatut": {
      if (!estString(body.id) || !STATUTS_AUTOMATISATION.includes(body.statut)) {
        return erreur("Requête invalide.");
      }
      const { error: err } = await supabase
        .from("automatisations")
        .update({ statut: body.statut })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    // --- Modèles de messages WhatsApp (migration 030) --------------------------
    case "modele.creer": {
      if (!estString(body.channelAccountId)) return erreur("Requête invalide.");
      try {
        const resultat = await creerEtSoumettreModele(supabase, {
          gestionnaireId: gestionnaire.id,
          channelAccountId: body.channelAccountId,
          definition: {
            nom: body.nom,
            langue: body.langue,
            categorie: body.categorie,
            corps: body.corps,
            variables: body.variables,
            entete: body.entete,
            pied: body.pied,
            boutons: body.boutons,
          },
          origine: body.origine === "depart" ? "depart" : "client",
        });
        if (resultat.erreur) return erreur(resultat.erreur, 502);
        return ok(resultat);
      } catch (e) {
        if (e instanceof ErreurModele) return erreur(e.message, e.statut);
        console.error("[dashboard/write] modele.creer", { erreur: (e as Error)?.name });
        return erreur("Le modèle n'a pas pu être créé.", 500);
      }
    }

    case "modele.resoumettre":
    case "modele.supprimer": {
      if (!estString(body.id)) return erreur("Requête invalide.");
      try {
        if (action === "modele.supprimer") {
          await supprimerModele(supabase, { gestionnaireId: gestionnaire.id, modeleId: body.id });
          return ok(undefined);
        }
        const resultat = await resoumettreModele(supabase, { gestionnaireId: gestionnaire.id, modeleId: body.id });
        if (resultat.erreur) return erreur(resultat.erreur, 502);
        return ok(resultat);
      } catch (e) {
        if (e instanceof ErreurModele) return erreur(e.message, e.statut);
        console.error(`[dashboard/write] ${action}`, { erreur: (e as Error)?.name });
        return erreur("Action impossible pour le moment.", 500);
      }
    }

    case "conversation.envoyerModele": {
      if (!estString(body.conversationId)) return erreur("Requête invalide.");
      try {
        const resultat = await envoyerModeleDepuisDashboard(supabase, {
          gestionnaireId: gestionnaire.id,
          conversationId: body.conversationId,
          modeleId: body.modeleId,
          valeurs: body.valeurs,
        });
        return ok(resultat);
      } catch (e) {
        if (e instanceof ErreurReponse) return erreur(e.message, e.statut);
        console.error("[dashboard/write] conversation.envoyerModele", { erreur: (e as Error)?.name });
        return erreur("Le modèle n'a pas pu être envoyé.", 500);
      }
    }

    // --- Accord marketing des contacts ------------------------------------------
    case "contact.setConsentement": {
      if (!estString(body.id)) return erreur("Requête invalide.");
      const saisie = validerConsentement(body);
      if ("erreur" in saisie) return erreur(saisie.erreur ?? "Requête invalide.");
      const { data: contact } = await supabase
        .from("contacts")
        .select("id, telephone")
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!contact) return erreur("Contact introuvable.", 404);
      const { error: err } = await supabase
        .from("contacts")
        .update({
          consentement_marketing: saisie.consentement,
          consentement_le: saisie.consentement === "inconnu" ? null : new Date().toISOString(),
          consentement_source: saisie.source,
          consentement_preuve: saisie.preuve,
        })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur("Enregistrement impossible.", 500);
      // Un accord donné à la main lève une exclusion STOP plus ancienne.
      if (saisie.consentement === "oui" && contact.telephone) {
        await supabase.from("exclusions_whatsapp").delete().eq("gestionnaire_id", gestionnaire.id).eq("telephone", contact.telephone);
      }
      return ok(undefined);
    }

    case "contact.importer": {
      if (!estString(body.csv) || body.csv.length > MAX_OCTETS_IMPORT) {
        return erreur("Fichier vide ou trop lourd (500 Ko au plus).");
      }
      const saisie = validerConsentement({ consentement: "oui", source: body.source, preuve: body.preuve });
      if ("erreur" in saisie) return erreur(saisie.erreur ?? "Requête invalide.");
      // Correspondance des colonnes choisie dans l'aperçu (index de colonne
      // par champ) ; sans elle, détection automatique des en-têtes.
      let correspondance: CorrespondanceImport | undefined;
      if (body.correspondance && typeof body.correspondance === "object") {
        correspondance = {};
        for (const champ of CHAMPS_IMPORT) {
          const v = (body.correspondance as Record<string, unknown>)[champ];
          if (v === null || v === undefined) continue;
          if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 100) return erreur("Correspondance des colonnes invalide.");
          correspondance[champ] = v as number;
        }
      }
      const analyse = analyserCsv(body.csv, correspondance);
      if (analyse.lignes.length === 0) return erreur(analyse.erreurs[0] ?? "Aucun contact valide dans le fichier.");
      try {
        const resultat = await importerContacts(supabase, {
          gestionnaireId: gestionnaire.id,
          lignes: analyse.lignes,
          source: saisie.source!,
          preuve: saisie.preuve,
        });
        return ok({ ...resultat, ignores: analyse.erreurs });
      } catch (e) {
        console.error("[dashboard/write] contact.importer", { erreur: (e as Error)?.message?.slice(0, 80) });
        return erreur("L'import n'a pas pu être terminé.", 500);
      }
    }

    // --- Numéros de l'équipe prévenus des transferts ------------------------------
    case "assistant.setNotificationEquipe": {
      if (!estString(body.id) || typeof body.actif !== "boolean") return erreur("Requête invalide.");
      const { data, error: err } = await supabase
        .from("automatisations")
        .update({ notifier_transfert_whatsapp: body.actif })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id)
        .select("id");
      if (err) return erreur("Enregistrement impossible.", 500);
      if (!data?.length) return erreur("Assistant introuvable.", 404);
      return ok(undefined);
    }

    case "equipe.ajouter": {
      if (!estString(body.automatisationId)) return erreur("Requête invalide.");
      if (body.consentement !== true) {
        return erreur("Cochez la case : la personne doit avoir accepté de recevoir ces notifications sur WhatsApp.");
      }
      const telephone = normaliserNumeroEquipe(body.telephone);
      if (!telephone) return erreur("Numéro au format international, par exemple +221 77 123 45 67.");
      const nom = estString(body.nom) ? body.nom.trim().slice(0, 80) || null : null;
      const { data: automatisation } = await supabase
        .from("automatisations")
        .select("id")
        .eq("id", body.automatisationId)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!automatisation) return erreur("Assistant introuvable.", 404);
      const { count } = await supabase
        .from("numeros_equipe_notification")
        .select("id", { count: "exact", head: true })
        .eq("automatisation_id", body.automatisationId);
      if ((count ?? 0) >= 10) return erreur("10 numéros au plus par assistant.");
      const { data, error: err } = await supabase
        .from("numeros_equipe_notification")
        .insert({
          gestionnaire_id: gestionnaire.id,
          automatisation_id: body.automatisationId,
          telephone,
          nom,
          consentement_le: new Date().toISOString(),
        })
        .select("id, telephone, nom, consentement_le, actif, dernier_test_le, derniere_erreur")
        .single();
      if (err?.code === "23505") return erreur("Ce numéro est déjà dans la liste.", 409);
      if (err || !data) return erreur("Enregistrement impossible.", 500);
      return ok(data);
    }

    case "equipe.supprimer": {
      if (!estString(body.id)) return erreur("Requête invalide.");
      const { error: err } = await supabase
        .from("numeros_equipe_notification")
        .delete()
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur("Suppression impossible.", 500);
      return ok(undefined);
    }

    case "equipe.tester": {
      try {
        await envoyerTestEquipe(supabase, { gestionnaireId: gestionnaire.id, numeroId: body.id });
        return ok(undefined);
      } catch (e) {
        if (e instanceof ErreurNotificationEquipe) return erreur(e.message, e.statut);
        console.error("[dashboard/write] equipe.tester", { erreur: (e as Error)?.name });
        return erreur("Le test n'a pas pu être envoyé.", 500);
      }
    }

    case "contact.create": {
      if (!estString(body.telephone) || !body.telephone.trim()) {
        return erreur("Le téléphone est requis.");
      }
      const telephone = normaliserTelephone(body.telephone);
      if (!telephone) return erreur("Numéro au format international, par exemple +221 77 123 45 67.");
      const statut = STATUTS_CONTACT.includes(body.statut) ? body.statut : "prospect";
      const { data: doublon } = await supabase.from("contacts").select("id").eq("gestionnaire_id", gestionnaire.id).eq("telephone", telephone).limit(1);
      if (doublon?.length) return erreur("Un contact a déjà ce numéro.", 409);
      const { data: cree, error: err } = await supabase
        .from("contacts")
        .insert({
          gestionnaire_id: gestionnaire.id,
          nom: estString(body.nom) ? body.nom.trim().slice(0, 120) || null : null,
          telephone,
          email: estString(body.email) ? body.email.trim().slice(0, 200) || null : null,
          statut,
          notes: estString(body.notes) ? body.notes.trim() || null : null,
        })
        .select("id")
        .single();
      if (err?.code === "23505") return erreur("Un contact a déjà ce numéro.", 409);
      if (err || !cree) {
        console.error("[dashboard/write] contact.create", { code: err?.code });
        return erreur("Enregistrement impossible.", 500);
      }
      return ok({ id: cree.id as string });
    }

    case "contact.updateStatut": {
      if (!estString(body.id) || !STATUTS_CONTACT.includes(body.statut)) {
        return erreur("Requête invalide.");
      }
      const { error: err } = await supabase
        .from("contacts")
        .update({ statut: body.statut })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "contact.updateNotes": {
      if (!estString(body.id)) return erreur("Requête invalide.");
      const notes = estString(body.notes) ? body.notes.trim() || null : null;
      const { error: err } = await supabase
        .from("contacts")
        .update({ notes })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "ticket.create": {
      if (!estString(body.titre) || !body.titre.trim()) return erreur("Le titre est requis.");
      const priorite = PRIORITES_TICKET.includes(body.priorite) ? body.priorite : "normale";
      const automatisationId = estString(body.automatisationId) ? body.automatisationId : null;

      if (automatisationId) {
        const { data: automatisation } = await supabase
          .from("automatisations")
          .select("id")
          .eq("id", automatisationId)
          .eq("gestionnaire_id", gestionnaire.id)
          .maybeSingle();
        if (!automatisation) return erreur("Automatisation introuvable.", 404);
      }

      const { data, error: err } = await supabase
        .from("tickets")
        .insert({
          gestionnaire_id: gestionnaire.id,
          automatisation_id: automatisationId,
          titre: body.titre.trim(),
          description: estString(body.description) ? body.description.trim() || null : null,
          priorite,
        })
        .select("id")
        .single();
      if (err || !data) return erreur(err?.message ?? "Impossible de créer le ticket.", 500);
      return ok({ id: data.id as string });
    }

    case "ticket.updatePriorite": {
      if (!estString(body.id) || !PRIORITES_TICKET.includes(body.priorite)) {
        return erreur("Requête invalide.");
      }
      const { error: err } = await supabase
        .from("tickets")
        .update({ priorite: body.priorite, updated_at: new Date().toISOString() })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "ticket.addMessage": {
      if (!estString(body.ticketId) || !estString(body.contenu) || !body.contenu.trim()) {
        return erreur("Requête invalide.");
      }
      const { data: ticket } = await supabase
        .from("tickets")
        .select("id")
        .eq("id", body.ticketId)
        .eq("gestionnaire_id", gestionnaire.id)
        .maybeSingle();
      if (!ticket) return erreur("Ticket introuvable.", 404);

      const { error: err } = await supabase.from("ticket_messages").insert({
        ticket_id: body.ticketId,
        auteur: "client",
        contenu: body.contenu.trim(),
      });
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "integration.disconnect": {
      if (!estString(body.fournisseur)) return erreur("Requête invalide.");

      if (body.fournisseur === "google_calendar") {
        const { data: integration } = await supabase
          .from("integrations")
          .select("config")
          .eq("gestionnaire_id", gestionnaire.id)
          .eq("fournisseur", "google_calendar")
          .maybeSingle();
        const config = (integration?.config as ConfigGoogleCalendar | null) ?? null;
        if (config?.access_token_chiffre) {
          try {
            await revoquerToken(dechiffrerCleApi(config.access_token_chiffre));
          } catch (erreurRevocation) {
            // Best-effort : la déconnexion côté AkilAI doit réussir même si
            // Google refuse la révocation (token déjà expiré/révoqué...).
            console.error("[write] Échec de la révocation du token Google Calendar:", erreurRevocation);
          }
        }
      }

      const { error: err } = await supabase
        .from("integrations")
        .update({
          statut: "non_connecte",
          connecte_le: null,
          cle_api_chiffree: null,
          derniere_verification: null,
          message_erreur: null,
          // Les tokens Google Calendar n'ont plus de sens une fois révoqués
          // (contrairement à la config Notion, une simple correspondance de
          // colonnes réutile au reconnect) : on les efface entièrement.
          ...(body.fournisseur === "google_calendar" ? { config: null } : {}),
        })
        .eq("gestionnaire_id", gestionnaire.id)
        .eq("fournisseur", body.fournisseur);
      if (err) return erreur(err.message, 500);

      // Si le fournisseur déconnecté était le CRM actif, retombe sur le CRM
      // natif plutôt que de laisser crm_actif pointer vers une intégration
      // non connectée.
      await supabase
        .from("parametres_compte")
        .update({ crm_actif: "crm_akilai" })
        .eq("gestionnaire_id", gestionnaire.id)
        .eq("crm_actif", body.fournisseur);

      return ok(undefined);
    }

    case "integration.devToggle": {
      // Réservé au développement — le bouton qui déclenche cette action
      // n'est déjà rendu que si process.env.NODE_ENV === "development"
      // côté client (éliminé du bundle de prod), mais on revérifie aussi
      // côté serveur par défense en profondeur : cette route pourrait
      // sinon être appelée directement en production.
      if (process.env.NODE_ENV !== "development") {
        return erreur("Non disponible en production.", 403);
      }
      if (!estString(body.fournisseur) || !STATUTS_INTEGRATION.includes(body.nouveauStatut)) {
        return erreur("Requête invalide.");
      }
      const { error: err } = await supabase.from("integrations").upsert(
        {
          gestionnaire_id: gestionnaire.id,
          fournisseur: body.fournisseur,
          statut: body.nouveauStatut,
          connecte_le: body.nouveauStatut === "connecte" ? new Date().toISOString() : null,
        },
        { onConflict: "gestionnaire_id,fournisseur" }
      );
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "integration.setCrmActif": {
      if (!estString(body.fournisseur) || !CRM_VALIDES.includes(body.fournisseur as (typeof CRM_VALIDES)[number])) {
        return erreur("Requête invalide.");
      }
      // Le CRM natif est toujours disponible ; un fournisseur externe doit
      // d'abord être connecté (clé API valide) avant de pouvoir devenir le
      // CRM actif.
      if (body.fournisseur !== "crm_akilai") {
        const { data: integration } = await supabase
          .from("integrations")
          .select("statut")
          .eq("gestionnaire_id", gestionnaire.id)
          .eq("fournisseur", body.fournisseur)
          .maybeSingle();
        if (!integration || integration.statut !== "connecte") {
          return erreur("Ce fournisseur doit être connecté avant de devenir le CRM actif.");
        }
      }
      const { error: err } = await supabase
        .from("parametres_compte")
        .update({ crm_actif: body.fournisseur })
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "integration.saveNotionConfig": {
      if (!estString(body.databaseId) || !body.databaseId.trim()) {
        return erreur("L'identifiant de la base Notion est requis.");
      }
      const mapping = body.mapping;
      if (
        typeof mapping !== "object" ||
        mapping === null ||
        !estString(mapping.nom) ||
        !mapping.nom.trim() ||
        !estString(mapping.telephone) ||
        !mapping.telephone.trim()
      ) {
        return erreur("Les colonnes Nom et Téléphone sont requises.");
      }
      const config = {
        database_id: body.databaseId.trim(),
        mapping: {
          nom: mapping.nom.trim(),
          telephone: mapping.telephone.trim(),
          email: estString(mapping.email) && mapping.email.trim() ? mapping.email.trim() : null,
          statut: estString(mapping.statut) && mapping.statut.trim() ? mapping.statut.trim() : null,
        },
      };
      const { error: err } = await supabase
        .from("integrations")
        .update({ config })
        .eq("gestionnaire_id", gestionnaire.id)
        .eq("fournisseur", "notion");
      if (err) return erreur(err.message, 500);
      return ok(config);
    }

    case "notification.markRead": {
      if (!estString(body.id)) return erreur("Requête invalide.");
      const { error: err } = await supabase
        .from("notifications")
        .update({ lu: true })
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "notification.markAllRead": {
      const { error: err } = await supabase
        .from("notifications")
        .update({ lu: true })
        .eq("gestionnaire_id", gestionnaire.id)
        .eq("lu", false);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "notification.delete": {
      if (!estString(body.id)) return erreur("Requête invalide.");
      const { error: err } = await supabase
        .from("notifications")
        .delete()
        .eq("id", body.id)
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    case "notification.deleteAll": {
      const { error: err } = await supabase
        .from("notifications")
        .delete()
        .eq("gestionnaire_id", gestionnaire.id);
      if (err) return erreur(err.message, 500);
      return ok(undefined);
    }

    default:
      return erreur("Action inconnue.");
  }
}
