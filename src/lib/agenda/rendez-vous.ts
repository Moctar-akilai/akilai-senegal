import type { SupabaseClient } from "@supabase/supabase-js";
import {
  creerEvenement,
  listerEvenements,
  listerEvenementsFutursDuContact,
  lireEvenement,
  mettreAJourEvenement,
  obtenirConnexionGoogleCalendar,
  supprimerEvenement,
  type EvenementGoogle,
} from "@/lib/integrations/google-calendar";
import { annulerRendezVous, enregistrerRendezVous, type RendezVous } from "@/lib/automatiques/rappels";
import { utcVersLocal } from "@/lib/fuseau";
import { bornesJourLocal, chevauche, creneauxLibresProches, minutesDepuisMinuit } from "./creneaux";

// ============================================================================
// Rendez-vous de l'agenda : opérations communes à l'assistant (outils
// lister / annuler / reporter) et au dashboard (Agenda : déplacer,
// annuler), plus la synchronisation avec Google Agenda lancée par la tâche
// de reprise. Google Agenda fait foi ; la table `rendez_vous` en est le
// miroir et porte les rappels (envois_automatiques).
// ============================================================================

// Accès à Google Agenda (injectable pour les tests).
export type ApiAgenda = {
  lister: (debutISO: string, finISO: string) => Promise<EvenementGoogle[]>;
  creer: (e: { titre: string; debutISO: string; finISO: string; description?: string | null; contactId?: string }) => Promise<EvenementGoogle>;
  listerDuContact: (contactId: string) => Promise<EvenementGoogle[]>;
  lire: (evenementId: string) => Promise<EvenementGoogle | null>;
  deplacer: (evenementId: string, debutISO: string, finISO: string) => Promise<EvenementGoogle>;
  supprimer: (evenementId: string) => Promise<void>;
};

export function apiGoogleAgenda(accessToken: string, calendarId: string): ApiAgenda {
  return {
    lister: (debut, fin) => listerEvenements(accessToken, calendarId, debut, fin),
    creer: (e) => creerEvenement(accessToken, calendarId, e),
    listerDuContact: (contactId) => listerEvenementsFutursDuContact(accessToken, calendarId, contactId),
    lire: (id) => lireEvenement(accessToken, calendarId, id),
    deplacer: (id, debutISO, finISO) => mettreAJourEvenement(accessToken, calendarId, id, { debutISO, finISO }),
    supprimer: (id) => supprimerEvenement(accessToken, calendarId, id),
  };
}

export type CodeErreurAgenda = "introuvable" | "passe" | "occupe" | "supprime" | "invalide";

export class ErreurAgenda extends Error {
  constructor(
    message: string,
    public code: CodeErreurAgenda,
    public statut = 400,
    public creneauxLibres: string[] = []
  ) {
    super(message);
    this.name = "ErreurAgenda";
  }
}

const COLONNES_RDV = "id, gestionnaire_id, contact_id, evenement_id, titre, debut, fin, statut, source, etablissement_id";
type LigneRdv = RendezVous & { source: "assistant" | "dashboard" };

const DUREE_PAR_DEFAUT_MS = 30 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function estUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v.trim());
}

// Rendez-vous à venir d'un contact, du plus proche au plus lointain.
export async function rendezVousAVenirDuContact(
  supabase: SupabaseClient,
  gestionnaireId: string,
  contactId: string,
  maintenant: Date
): Promise<LigneRdv[]> {
  const { data } = await supabase
    .from("rendez_vous")
    .select(COLONNES_RDV)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .eq("statut", "prevu")
    .gte("debut", maintenant.toISOString())
    .order("debut", { ascending: true })
    .limit(20);
  return (data as LigneRdv[] | null) ?? [];
}

export async function lireRendezVous(supabase: SupabaseClient, gestionnaireId: string, filtre: { id?: string; evenementId?: string }) {
  let requete = supabase.from("rendez_vous").select(COLONNES_RDV).eq("gestionnaire_id", gestionnaireId).eq("fournisseur", "google_calendar");
  if (filtre.id) requete = requete.eq("id", filtre.id);
  if (filtre.evenementId) requete = requete.eq("evenement_id", filtre.evenementId);
  const { data } = await requete.maybeSingle();
  return (data as LigneRdv | null) ?? null;
}

// Rapproche les rendez-vous du contact de Google Agenda avant de les lister
// au modèle : un événement supprimé ou déplacé dans Google est répercuté,
// un événement créé pour ce contact mais absent du miroir y est ajouté.
export async function rapprocherRendezVousDuContact(
  supabase: SupabaseClient,
  api: ApiAgenda,
  gestionnaireId: string,
  contactId: string,
  maintenant: Date
): Promise<LigneRdv[]> {
  const evenements = await api.listerDuContact(contactId);
  const parId = new Map(evenements.map((e) => [e.id, e]));
  const lignes = await rendezVousAVenirDuContact(supabase, gestionnaireId, contactId, maintenant);
  for (const ligne of lignes) {
    if (parId.has(ligne.evenement_id)) continue;
    // Absent de la liste des événements à venir : supprimé, ou déplacé dans
    // le passé. Relu un par un pour trancher.
    await synchroniserUnRendezVous(supabase, api, ligne, maintenant);
  }
  const connus = new Set(lignes.map((l) => l.evenement_id));
  for (const e of evenements) {
    if (!connus.has(e.id) && e.debut.includes("T")) {
      await enregistrerRendezVous(supabase, { gestionnaireId, contactId, evenement: e, source: "assistant" }, maintenant);
    } else if (connus.has(e.id)) {
      const ligne = lignes.find((l) => l.evenement_id === e.id)!;
      if (differe(ligne, e)) await enregistrerRendezVous(supabase, { gestionnaireId, contactId, evenement: e, source: ligne.source }, maintenant);
    }
  }
  return rendezVousAVenirDuContact(supabase, gestionnaireId, contactId, maintenant);
}

function differe(ligne: Pick<RendezVous, "debut" | "fin" | "titre">, e: EvenementGoogle) {
  if (!e.debut.includes("T")) return false;
  const memeDebut = new Date(ligne.debut).getTime() === new Date(e.debut).getTime();
  const memeFin = !e.fin || !ligne.fin || new Date(ligne.fin).getTime() === new Date(e.fin).getTime();
  return !memeDebut || !memeFin || (ligne.titre ?? "") !== (e.titre ?? "").slice(0, 300);
}

// Déplace un événement de l'agenda (assistant ou dashboard) : refus d'un
// créneau passé, événement relu (supprimé entre-temps → miroir annulé),
// disponibilité vérifiée si demandée, puis Google, miroir et rappel.
export async function deplacerRendezVous(
  supabase: SupabaseClient,
  api: ApiAgenda,
  e: {
    gestionnaireId: string;
    evenementId: string;
    debutISO: string;
    finISO?: string;
    fuseau: string;
    maintenant: Date;
    verifierDisponibilite: boolean;
    source: "assistant" | "dashboard";
  }
): Promise<{ evenement: EvenementGoogle; rdv: RendezVous | null }> {
  const debut = new Date(e.debutISO);
  if (Number.isNaN(debut.getTime())) throw new ErreurAgenda("Date ou heure invalide.", "invalide");
  if (debut.getTime() < e.maintenant.getTime()) throw new ErreurAgenda("Ce créneau est déjà passé.", "passe");

  const actuel = await api.lire(e.evenementId);
  const ligne = await lireRendezVous(supabase, e.gestionnaireId, { evenementId: e.evenementId });
  if (!actuel) {
    if (ligne) await annulerRendezVous(supabase, e.gestionnaireId, e.evenementId, e.maintenant);
    throw new ErreurAgenda("Ce rendez-vous a déjà été supprimé de l'agenda.", "supprime", 404);
  }
  const dureeMs = actuel.debut.includes("T") && actuel.fin.includes("T")
    ? Math.max(5 * 60 * 1000, new Date(actuel.fin).getTime() - new Date(actuel.debut).getTime())
    : DUREE_PAR_DEFAUT_MS;
  const finISO = e.finISO ?? new Date(debut.getTime() + dureeMs).toISOString();
  if (new Date(finISO).getTime() <= debut.getTime()) throw new ErreurAgenda("L'heure de fin doit suivre l'heure de début.", "invalide");

  if (e.verifierDisponibilite) {
    const jourLocal = utcVersLocal(debut, e.fuseau);
    const jour = bornesJourLocal(jourLocal.date, e.fuseau);
    if (jour) {
      const evenementsJour = (await api.lister(jour.debut, jour.fin)).filter((x) => x.id !== e.evenementId);
      if (chevauche(evenementsJour, debut.toISOString(), finISO)) {
        const duree = Math.max(30, Math.round((new Date(finISO).getTime() - debut.getTime()) / 60000));
        const creneaux = creneauxLibresProches(evenementsJour, duree, minutesDepuisMinuit(jourLocal.heure), e.fuseau);
        throw new ErreurAgenda("Ce créneau n'est pas libre.", "occupe", 409, creneaux);
      }
    }
  }

  const evenement = await api.deplacer(e.evenementId, debut.toISOString(), finISO);
  // Miroir et rappel : seulement pour un rendez-vous suivi par AkilAI (créé
  // par l'assistant ou avec un contact depuis l'agenda).
  const rdv = ligne
    ? await enregistrerRendezVous(
        supabase,
        { gestionnaireId: e.gestionnaireId, contactId: ligne.contact_id, evenement, source: ligne.source ?? e.source },
        e.maintenant
      )
    : null;
  return { evenement, rdv };
}

// Annule (supprime) un événement de l'agenda : Google, miroir et rappel.
export async function annulerRendezVousAgenda(
  supabase: SupabaseClient,
  api: ApiAgenda,
  e: { gestionnaireId: string; evenementId: string; maintenant: Date }
) {
  await api.supprimer(e.evenementId); // 410 (déjà supprimé) traité comme un succès
  await annulerRendezVous(supabase, e.gestionnaireId, e.evenementId, e.maintenant);
}

// ---------------------------------------------------------------------------
// Synchronisation avec Google Agenda (tâche de reprise, toutes les 10 min) :
// un rendez-vous supprimé ou déplacé directement dans Google est répercuté
// sur le miroir et son rappel.
// ---------------------------------------------------------------------------

export type ResultatSynchro = "annule" | "deplace" | "inchange";

export async function synchroniserUnRendezVous(
  supabase: SupabaseClient,
  api: ApiAgenda,
  ligne: RendezVous & { source?: "assistant" | "dashboard" },
  maintenant: Date
): Promise<ResultatSynchro> {
  const evenement = await api.lire(ligne.evenement_id);
  if (!evenement) {
    await annulerRendezVous(supabase, ligne.gestionnaire_id, ligne.evenement_id, maintenant);
    await supabase.from("rendez_vous").update({ verifie_le: maintenant.toISOString() }).eq("id", ligne.id).eq("gestionnaire_id", ligne.gestionnaire_id);
    return "annule";
  }
  if (differe(ligne, evenement)) {
    // enregistrerRendezVous met à jour le miroir et replanifie le rappel
    // (l'ancien rappel prévu est annulé si l'heure a changé).
    await enregistrerRendezVous(
      supabase,
      { gestionnaireId: ligne.gestionnaire_id, contactId: ligne.contact_id, evenement, source: ligne.source ?? "assistant" },
      maintenant
    );
    return "deplace";
  }
  await supabase.from("rendez_vous").update({ verifie_le: maintenant.toISOString() }).eq("id", ligne.id).eq("gestionnaire_id", ligne.gestionnaire_id);
  return "inchange";
}

const LOT_SYNCHRO = 40;
const INTERVALLE_SYNCHRO_MS = 10 * 60 * 1000;

export type BilanSynchro = { verifies: number; annules: number; deplaces: number; erreurs: number };

export type DependancesSynchro = {
  maintenant?: () => Date;
  // Accès Google par compte ; null si l'agenda n'est pas connecté.
  apiPour?: (gestionnaireId: string) => Promise<ApiAgenda | null>;
};

async function apiParDefaut(gestionnaireId: string): Promise<ApiAgenda | null> {
  const connexion = await obtenirConnexionGoogleCalendar(gestionnaireId);
  return connexion ? apiGoogleAgenda(connexion.accessToken, connexion.calendarId) : null;
}

export async function synchroniserRendezVous(supabase: SupabaseClient, deps: DependancesSynchro = {}): Promise<BilanSynchro> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan: BilanSynchro = { verifies: 0, annules: 0, deplaces: 0, erreurs: 0 };
  const seuil = new Date(maintenant.getTime() - INTERVALLE_SYNCHRO_MS).toISOString();
  // Rendez-vous à venir (ou commencés depuis moins d'une heure) non vérifiés
  // depuis 10 minutes, les plus anciennement vérifiés d'abord.
  const { data } = await supabase
    .from("rendez_vous")
    .select(COLONNES_RDV + ", verifie_le")
    .eq("statut", "prevu")
    .eq("fournisseur", "google_calendar")
    .gte("debut", new Date(maintenant.getTime() - 60 * 60 * 1000).toISOString())
    .or(`verifie_le.is.null,verifie_le.lt.${seuil}`)
    .order("verifie_le", { ascending: true, nullsFirst: true })
    .limit(LOT_SYNCHRO);
  const lignes = (data as LigneRdv[] | null) ?? [];
  const apis = new Map<string, ApiAgenda | null>();
  for (const ligne of lignes) {
    try {
      if (!apis.has(ligne.gestionnaire_id)) {
        let api: ApiAgenda | null = null;
        try {
          api = await (deps.apiPour ?? apiParDefaut)(ligne.gestionnaire_id);
        } catch {
          api = null; // jeton refusé : intégration passée en erreur, entreprise prévenue
        }
        apis.set(ligne.gestionnaire_id, api);
      }
      const api = apis.get(ligne.gestionnaire_id);
      if (!api) continue; // agenda non connecté : le miroir reste tel quel
      const r = await synchroniserUnRendezVous(supabase, api, ligne, maintenant);
      bilan.verifies++;
      if (r === "annule") bilan.annules++;
      if (r === "deplace") bilan.deplaces++;
    } catch (erreur) {
      bilan.erreurs++;
      console.error("[agenda] Synchronisation d'un rendez-vous impossible", { rendez_vous: ligne.id, erreur: (erreur as Error)?.name });
    }
  }
  return bilan;
}
