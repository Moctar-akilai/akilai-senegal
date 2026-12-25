import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenirConversation } from "@/lib/canaux/conversations";
import { envoyerModeleWhatsApp, type DependancesEnvoiModele } from "@/lib/whatsapp/envoi";
import {
  categorieEffective,
  compteTwilioDuNumero,
  COLONNES_MODELE,
  ErreurModele,
  remplirCorps,
  variablesTwilio,
  verifierUnModele,
  type CompteNumero,
  type DependancesContent,
  type Modele,
} from "@/lib/whatsapp/modeles";
import { enregistrerCout } from "@/lib/whatsapp/couts";
import { actualiserQualiteNumero, LIMITE_PAR_DEFAUT, qualiteEnBaisse, type LecteurSender } from "@/lib/whatsapp/qualite";
import {
  ACTION_MESSAGE_MODELE,
  debiterCredits,
  estimerModeles,
  lierCoutAuDebit,
  lireTarifs,
  rembourserCredits,
  rembourserParMessageSid,
  soldeSuffisant,
  messageSoldeInsuffisant,
  paysDuNumero,
  tarifPour,
} from "@/lib/credits/credits";
import { localVersUtc, estFuseau, FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { normaliserTelephone } from "@/lib/crm/import";
import { compterMotifs, evaluerSegment, lireExclusions, motifExclusion, type FiltresSegment } from "./segments";
import {
  LIBELLE_RAISON_PAUSE,
  validerCorrespondances,
  valeursPourContact,
  type Correspondances,
  type RaisonPause,
  type StatistiquesCampagne,
  type StatutCampagne,
} from "./campagnes-commun";

export * from "./campagnes-commun";

// ============================================================================
// Campagnes WhatsApp (étape B, migration 031).
//
// Parcours : brouillon (numéro, modèle approuvé, segment, variables, date et
// heure dans le fuseau de l'entreprise) → récapitulatif (destinataires
// retenus et exclus, catégorie effective du modèle, coût estimé en devise et
// en crédits) → test obligatoire sur le numéro de l'utilisateur →
// confirmation explicite → envoi progressif par la tâche planifiée
// (/api/whatsapp/campagnes, chaque minute).
//
// Règles d'envoi :
// - au moment de CHAQUE envoi, le contact est relu : numéro présent, pas de
//   STOP (exclusions_whatsapp), accord marketing « oui » (règle 5 : aucune
//   campagne sans accord, quelle que soit la catégorie du modèle) ;
// - débit : au plus LOT_MAX messages par campagne et par passage, un message
//   toutes les PAUSE_ENTRE_ENVOIS_MS (≈ 3 par seconde, bien sous les 20
//   messages par seconde d'un numéro en coexistence) ;
// - limite d'envoi de Meta : destinataires uniques de modèles sur 24 h
//   glissantes, 90 % de la limite lue chez Twilio (250 si inconnue) ; au-delà
//   la campagne attend, sans pause, et repart seule ;
// - reprise après erreur : codes temporaires (débit, 429, 5xx) réessayés
//   3 fois à 5 minutes d'intervalle ; un envoi interrompu en cours de route
//   n'est jamais renvoyé (pas de doublon) ;
// - arrêt automatique (statut en_pause + notification) : modèle mis en pause
//   ou désactivé par Meta, note de qualité du numéro en baisse, plus de 20 %
//   d'échecs sur au moins 20 envois, numéro hors ligne, solde de crédits
//   insuffisant en mode actif.
// ============================================================================

export const LOT_MAX = 50;
export const PAUSE_ENTRE_ENVOIS_MS = 300;
export const MARGE_LIMITE = 0.9;
export const SEUIL_TAUX_ECHEC = 0.2;
export const MIN_ENVOIS_POUR_SEUIL = 20;
// Refus propres à un destinataire, attendus en marketing : ils ne comptent
// pas dans le taux d'échec (limite par destinataire, marketing désactivé
// par l'utilisateur, numéro en expérimentation chez Meta).
export const CODES_NON_COMPTES = ["63049", "131049", "131050", "63032"];
const CODES_TEMPORAIRES = new Set(["429", "20429", "63018", "500", "502", "503", "20500", "20503"]);
const MAX_TENTATIVES = 3;
const DELAI_REESSAI_MS = 5 * 60 * 1000;
const RESERVATION_PERIMEE_MS = 10 * 60 * 1000;
const VERIF_MODELE_MS = 10 * 60 * 1000;
const BUDGET_PAR_DEFAUT_MS = 40_000;
const TRANCHE_INSERTION = 500;

export class ErreurCampagne extends Error {
  constructor(
    message: string,
    public statut = 400
  ) {
    super(message);
    this.name = "ErreurCampagne";
  }
}

export type Campagne = {
  id: string;
  gestionnaire_id: string;
  nom: string;
  channel_account_id: string | null;
  modele_id: string | null;
  segment_id: string | null;
  variables: Correspondances;
  statut: StatutCampagne;
  programmee_le: string | null;
  demarree_le: string | null;
  terminee_le: string | null;
  categorie: string | null;
  fuseau_horaire: string;
  pause_raison: RaisonPause | null;
  pause_detail: string | null;
  test_envoye_le: string | null;
  test_numero: string | null;
  confirmee_le: string | null;
  qualite_depart: string | null;
  compteur_depuis: string | null;
  verif_modele_le: string | null;
  attente_limite_le: string | null;
};

const COLONNES_CAMPAGNE =
  "id, gestionnaire_id, nom, channel_account_id, modele_id, segment_id, variables, statut, programmee_le, demarree_le, terminee_le, categorie, fuseau_horaire, pause_raison, pause_detail, test_envoye_le, test_numero, confirmee_le, qualite_depart, compteur_depuis, verif_modele_le, attente_limite_le";

export type CompteCampagne = CompteNumero & {
  twilio_sender_sid: string | null;
  qualite_numero: string | null;
  limite_envoi: number | null;
  qualite_lue_le: string | null;
};

const COLONNES_COMPTE =
  "id, gestionnaire_id, canal, numero_e164, statut, numero_interne, twilio_sous_compte_sid, twilio_sender_sid, qualite_numero, limite_envoi, qualite_lue_le";

export type DependancesCampagne = DependancesEnvoiModele & {
  lireSender?: LecteurSender;
  content?: DependancesContent;
  attendre?: (ms: number) => Promise<void>;
  budgetMs?: number;
};

const attendreParDefaut = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function maintenantDe(deps: DependancesCampagne) {
  return deps.maintenant?.() ?? new Date();
}

// ---------------------------------------------------------------------------
// Lectures
// ---------------------------------------------------------------------------

export async function lireCampagne(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<Campagne> {
  if (typeof id !== "string" || !id) throw new ErreurCampagne("Campagne invalide.");
  const { data, error } = await supabase
    .from("campagnes")
    .select(COLONNES_CAMPAGNE)
    .eq("id", id)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (error) throw new ErreurCampagne("Lecture de la campagne impossible.", 500);
  if (!data) throw new ErreurCampagne("Campagne introuvable.", 404);
  return data as Campagne;
}

export async function lireModele(supabase: SupabaseClient, gestionnaireId: string, id: string | null) {
  if (!id) return null;
  const { data } = await supabase.from("modeles_whatsapp").select(COLONNES_MODELE).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return (data as Modele | null) ?? null;
}

export async function lireCompte(supabase: SupabaseClient, gestionnaireId: string, id: string | null) {
  if (!id) return null;
  const { data } = await supabase.from("channel_accounts").select(COLONNES_COMPTE).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return (data as CompteCampagne | null) ?? null;
}

async function lireFiltresSegment(supabase: SupabaseClient, gestionnaireId: string, id: string | null) {
  if (!id) return null;
  const { data } = await supabase.from("segments_contacts").select("id, nom, filtres, type").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const segment = data as { id: string; nom: string; filtres: FiltresSegment | null; type?: string | null } | null;
  if (!segment) return null;
  // Segment statique : ses membres (segments_membres), toujours soumis aux
  // règles d'accord et de STOP au moment de l'envoi.
  const filtres: FiltresSegment = segment.type === "statique" ? { membresSegment: segment.id } : (segment.filtres ?? {});
  return { id: segment.id, nom: segment.nom, filtres };
}

export async function lireFuseau(supabase: SupabaseClient, gestionnaireId: string): Promise<string> {
  const { data } = await supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const f = (data as { fuseau_horaire?: string } | null)?.fuseau_horaire;
  return estFuseau(f) ? f : FUSEAU_PAR_DEFAUT;
}

export function compteUtilisable(compte: CompteCampagne | null): compte is CompteCampagne {
  return !!compte && compte.canal === "whatsapp" && !compte.numero_interne && !!compte.numero_e164 && compte.statut === "en_ligne";
}

// ---------------------------------------------------------------------------
// Brouillon
// ---------------------------------------------------------------------------

export type EntreeBrouillon = {
  id?: unknown;
  nom?: unknown;
  channelAccountId?: unknown;
  modeleId?: unknown;
  segmentId?: unknown;
  variables?: unknown;
  date?: unknown;
  heure?: unknown;
  immediat?: unknown;
};

export async function enregistrerBrouillon(supabase: SupabaseClient, gestionnaireId: string, entree: EntreeBrouillon, maintenant = new Date()) {
  const nom = typeof entree.nom === "string" ? entree.nom.trim() : "";
  if (!nom || nom.length > 120) throw new ErreurCampagne("Donnez un nom à la campagne (120 caractères au plus).");
  if (typeof entree.channelAccountId !== "string") throw new ErreurCampagne("Choisissez le numéro WhatsApp d'envoi.");
  if (typeof entree.modeleId !== "string") throw new ErreurCampagne("Choisissez un modèle approuvé.");
  if (typeof entree.segmentId !== "string") throw new ErreurCampagne("Choisissez un segment de contacts.");

  const [compte, modele, segment, fuseau] = await Promise.all([
    lireCompte(supabase, gestionnaireId, entree.channelAccountId),
    lireModele(supabase, gestionnaireId, entree.modeleId),
    lireFiltresSegment(supabase, gestionnaireId, entree.segmentId),
    lireFuseau(supabase, gestionnaireId),
  ]);
  if (!compteUtilisable(compte)) throw new ErreurCampagne("Ce numéro WhatsApp n'est pas connecté ou pas en ligne.", 409);
  if (!modele || modele.origine === "interne") throw new ErreurCampagne("Modèle introuvable.", 404);
  if (modele.channel_account_id !== compte.id) throw new ErreurCampagne("Ce modèle appartient à un autre numéro WhatsApp.", 409);
  if (modele.statut !== "approuve" || !modele.twilio_content_sid) throw new ErreurCampagne("Ce modèle n'est pas (ou plus) approuvé par Meta.", 409);
  if (!segment) throw new ErreurCampagne("Segment introuvable.", 404);

  let correspondances: Correspondances;
  try {
    correspondances = validerCorrespondances(modele.corps, entree.variables);
  } catch (e) {
    throw new ErreurCampagne((e as Error).message);
  }

  let programmeeLe: string | null = null;
  if (entree.immediat !== true) {
    const date = typeof entree.date === "string" ? entree.date : "";
    const heure = typeof entree.heure === "string" ? entree.heure : "";
    const instant = localVersUtc(date, heure, fuseau);
    if (!instant) throw new ErreurCampagne("Indiquez une date et une heure d'envoi valides, ou choisissez « Dès la confirmation ».");
    if (instant.getTime() < maintenant.getTime() + 60_000) throw new ErreurCampagne("La date d'envoi doit être dans le futur.");
    programmeeLe = instant.toISOString();
  }

  const ligne = {
    nom,
    channel_account_id: compte.id,
    modele_id: modele.id,
    segment_id: segment.id,
    variables: correspondances,
    programmee_le: programmeeLe,
    fuseau_horaire: fuseau,
    categorie: categorieEffective(modele),
    // Toute modification demande un nouveau test.
    test_envoye_le: null,
    test_numero: null,
    updated_at: maintenant.toISOString(),
  };

  if (typeof entree.id === "string" && entree.id) {
    const existante = await lireCampagne(supabase, gestionnaireId, entree.id);
    if (existante.statut !== "brouillon") throw new ErreurCampagne("Seul un brouillon peut être modifié.", 409);
    const { error } = await supabase.from("campagnes").update(ligne).eq("id", existante.id).eq("gestionnaire_id", gestionnaireId).eq("statut", "brouillon");
    if (error) throw new ErreurCampagne("Enregistrement impossible.", 500);
    return existante.id;
  }
  const { data, error } = await supabase
    .from("campagnes")
    .insert({ ...ligne, gestionnaire_id: gestionnaireId, statut: "brouillon" })
    .select("id")
    .single();
  if (error || !data) throw new ErreurCampagne("Création de la campagne impossible.", 500);
  return (data as { id: string }).id;
}

// « Dupliquer » : copie en brouillon (« Copie de … »), même numéro, modèle,
// segment, variables et réglages ; ni date d'envoi, ni test, ni statistiques.
// Le modèle et le segment sont revérifiés comme pour tout brouillon (test
// obligatoire puis confirmation).
export function nomCopie(nom: string) {
  const n = `Copie de ${nom.trim()}`;
  return [...n].length > 120 ? [...n].slice(0, 119).join("") + "…" : n;
}

export async function dupliquerCampagne(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const source = await lireCampagne(supabase, gestionnaireId, id);
  const { data: extra } = await supabase.from("campagnes").select("origine, etablissement_id").eq("id", source.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const { data, error } = await supabase
    .from("campagnes")
    .insert({
      gestionnaire_id: gestionnaireId,
      statut: "brouillon",
      nom: nomCopie(source.nom),
      channel_account_id: source.channel_account_id,
      modele_id: source.modele_id,
      segment_id: source.segment_id,
      variables: source.variables,
      fuseau_horaire: source.fuseau_horaire,
      categorie: source.categorie,
      origine: (extra as { origine?: string | null } | null)?.origine ?? null,
      etablissement_id: (extra as { etablissement_id?: string | null } | null)?.etablissement_id ?? null,
    })
    .select("id")
    .single();
  if (error || !data) throw new ErreurCampagne("Duplication de la campagne impossible.", 500);
  return (data as { id: string }).id;
}

export async function supprimerBrouillon(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const campagne = await lireCampagne(supabase, gestionnaireId, id);
  if (campagne.statut !== "brouillon") throw new ErreurCampagne("Seul un brouillon peut être supprimé. Annulez la campagne à la place.", 409);
  await supabase.from("campagnes").delete().eq("id", campagne.id).eq("gestionnaire_id", gestionnaireId).eq("statut", "brouillon");
}

// ---------------------------------------------------------------------------
// Récapitulatif avant lancement
// ---------------------------------------------------------------------------

export type Recapitulatif = {
  retenus: number;
  exclus: { sans_accord: number; stop: number; sans_telephone: number };
  exemplesExclus: { nom: string | null; telephone: string | null; motif: string }[];
  tronque: boolean;
  categorie: string;
  modeleNom: string;
  modeleStatut: string;
  apercu: string | null;
  estimation: { credits: number; cout: number; devise: string; sansTarif: number };
  credits: { mode: "mesure" | "actif"; solde: number; suffisant: boolean };
  limite: { limite: number; utilisee: number; disponible: number; qualite: string | null; connue: boolean };
  joursEstimes: number;
  testEnvoye: boolean;
};

export async function destinatairesUtilises(supabase: SupabaseClient, gestionnaireId: string, maintenant: Date) {
  const { data, error } = await supabase.rpc("destinataires_modeles_depuis", {
    p_gestionnaire: gestionnaireId,
    p_depuis: new Date(maintenant.getTime() - 24 * 3600 * 1000).toISOString(),
  });
  if (error) throw new Error(`Lecture de la limite utilisée impossible (${error.code ?? "?"})`);
  return Number(data ?? 0) || 0;
}

export async function recapitulatif(
  supabase: SupabaseClient,
  gestionnaireId: string,
  id: unknown,
  deps: DependancesCampagne = {}
): Promise<Recapitulatif> {
  const maintenant = maintenantDe(deps);
  const campagne = await lireCampagne(supabase, gestionnaireId, id);
  const [modele, compte, segment] = await Promise.all([
    lireModele(supabase, gestionnaireId, campagne.modele_id),
    lireCompte(supabase, gestionnaireId, campagne.channel_account_id),
    lireFiltresSegment(supabase, gestionnaireId, campagne.segment_id),
  ]);
  if (!modele) throw new ErreurCampagne("Le modèle de cette campagne n'existe plus.", 409);
  if (!segment) throw new ErreurCampagne("Le segment de cette campagne n'existe plus.", 409);

  const resultat = await evaluerSegment(supabase, gestionnaireId, segment.filtres ?? {}, maintenant);
  const categorie = categorieEffective(modele);
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  const estimation = estimerModeles(tarifs, categorie, resultat.retenus.map((c) => c.telephone));
  const credits = await soldeSuffisant(supabase, gestionnaireId, estimation.credits);

  let qualite: string | null = compte?.qualite_numero ?? null;
  let limite = compte?.limite_envoi ?? null;
  if (compte) {
    const q = await actualiserQualiteNumero(supabase, compte, { lireSender: deps.lireSender, maintenant });
    qualite = q.qualite;
    limite = q.limite;
  }
  const limiteRetenue = limite ?? LIMITE_PAR_DEFAUT;
  const utilisee = await destinatairesUtilises(supabase, gestionnaireId, maintenant);
  const disponible = Math.max(0, Math.floor(limiteRetenue * MARGE_LIMITE) - utilisee);
  const parJour = Math.max(1, Math.floor(limiteRetenue * MARGE_LIMITE));
  const joursEstimes = resultat.retenus.length <= disponible ? 1 : 1 + Math.ceil((resultat.retenus.length - disponible) / parJour);

  const premier = resultat.retenus[0];
  const valeurs = premier ? valeursPourContact(modele.corps, campagne.variables, premier) : null;

  await supabase
    .from("campagnes")
    .update({
      nb_cibles: resultat.retenus.length,
      nb_exclus: resultat.exclus.length,
      categorie,
      credits_estimes: estimation.credits,
      cout_estime: estimation.cout,
      devise: estimation.devise,
    })
    .eq("id", campagne.id)
    .eq("gestionnaire_id", gestionnaireId);

  return {
    retenus: resultat.retenus.length,
    exclus: compterMotifs(resultat.exclus),
    exemplesExclus: resultat.exclus.slice(0, 20).map((e) => ({ nom: e.contact.nom, telephone: e.contact.telephone, motif: e.motif })),
    tronque: resultat.tronque,
    categorie,
    modeleNom: modele.nom,
    modeleStatut: modele.statut,
    apercu: valeurs ? remplirCorps(modele.corps, valeurs) : null,
    estimation,
    credits,
    limite: { limite: limiteRetenue, utilisee, disponible, qualite, connue: limite !== null },
    joursEstimes,
    testEnvoye: !!campagne.test_envoye_le,
  };
}

// ---------------------------------------------------------------------------
// Estimation pendant la création (étapes Audience et Envoi) : aucune écriture.
// Le récapitulatif ci-dessus reste l'étape obligatoire avant le test et la
// confirmation ; les exclusions sont de toute façon revérifiées à l'envoi.
// ---------------------------------------------------------------------------

export type EstimationCampagne = {
  retenus: number;
  exclus: { sans_accord: number; stop: number; sans_telephone: number };
  tronque: boolean;
  categorie: string | null;
  estimation: { credits: number; cout: number; devise: string; sansTarif: number } | null;
  parPays: { pays: string; destinataires: number; creditsUnitaires: number | null; credits: number; cout: number }[];
  credits: { mode: "mesure" | "actif"; solde: number; suffisant: boolean } | null;
  exemple: { nom: string | null; telephone: string | null; email: string | null } | null;
};

export async function estimerCampagne(
  supabase: SupabaseClient,
  gestionnaireId: string,
  entree: { segmentId?: unknown; modeleId?: unknown },
  maintenant: Date = new Date()
): Promise<EstimationCampagne> {
  if (typeof entree.segmentId !== "string" || !entree.segmentId) throw new ErreurCampagne("Choisissez un segment.");
  const segment = await lireFiltresSegment(supabase, gestionnaireId, entree.segmentId);
  if (!segment) throw new ErreurCampagne("Segment introuvable.", 404);
  const modele = typeof entree.modeleId === "string" && entree.modeleId ? await lireModele(supabase, gestionnaireId, entree.modeleId) : null;
  const resultat = await evaluerSegment(supabase, gestionnaireId, segment.filtres ?? {}, maintenant);
  const premier = resultat.retenus[0] ?? null;
  const base = {
    retenus: resultat.retenus.length,
    exclus: compterMotifs(resultat.exclus),
    tronque: resultat.tronque,
    exemple: premier ? { nom: premier.nom, telephone: premier.telephone, email: premier.email } : null,
  };
  if (!modele || modele.origine === "interne") return { ...base, categorie: null, estimation: null, parPays: [], credits: null };

  const categorie = categorieEffective(modele);
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  const telephones = resultat.retenus.map((c) => c.telephone);
  const estimation = estimerModeles(tarifs, categorie, telephones);
  const groupes = new Map<string, number>();
  for (const t of telephones) groupes.set(paysDuNumero(t), (groupes.get(paysDuNumero(t)) ?? 0) + 1);
  const parPays = [...groupes.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([pays, destinataires]) => {
      const tarif = tarifPour(tarifs, categorie, pays);
      return {
        pays,
        destinataires,
        creditsUnitaires: tarif ? Number(tarif.credits) : null,
        credits: tarif ? Math.round(Number(tarif.credits) * destinataires * 1000) / 1000 : 0,
        cout: tarif ? Math.round((tarif.cout_fournisseur_estime ?? 0) * destinataires * 100000) / 100000 : 0,
      };
    });
  const credits = await soldeSuffisant(supabase, gestionnaireId, estimation.credits);
  return { ...base, categorie, estimation, parPays, credits };
}

// ---------------------------------------------------------------------------
// Envoi d'un modèle à un contact (campagne, test)
// ---------------------------------------------------------------------------

export async function contactPourNumero(supabase: SupabaseClient, gestionnaireId: string, telephone: string) {
  const { data } = await supabase.from("contacts").select("id, nom, email").eq("gestionnaire_id", gestionnaireId).eq("telephone", telephone).maybeSingle();
  if (data) return data as { id: string; nom: string | null; email: string | null };
  const { data: cree, error } = await supabase
    .from("contacts")
    .insert({ gestionnaire_id: gestionnaireId, telephone, canal_origine: "whatsapp" })
    .select("id, nom, email")
    .single();
  if (error?.code === "23505") {
    const { data: concurrent } = await supabase.from("contacts").select("id, nom, email").eq("gestionnaire_id", gestionnaireId).eq("telephone", telephone).maybeSingle();
    if (concurrent) return concurrent as { id: string; nom: string | null; email: string | null };
  }
  if (error || !cree) throw new ErreurCampagne("Création du contact de test impossible.", 500);
  return cree as { id: string; nom: string | null; email: string | null };
}

export function codeDepuisErreur(erreur: unknown) {
  const m = /code ([A-Za-z0-9_]+)/.exec(erreur instanceof Error ? erreur.message : String(erreur));
  return m ? m[1] : "inconnu";
}

export type EnvoiUnitaire = {
  gestionnaireId: string;
  compte: CompteCampagne;
  modele: Modele;
  contactId: string;
  telephone: string;
  valeurs: Record<string, string>;
  metadonnees: Record<string, unknown>;
};

export async function envoyerUnModele(supabase: SupabaseClient, e: EnvoiUnitaire, deps: DependancesCampagne) {
  const conversation = await obtenirConversation(supabase, {
    gestionnaireId: e.gestionnaireId,
    contactId: e.contactId,
    canal: "whatsapp",
    channelAccountId: e.compte.id,
  });
  const compteTwilio = compteTwilioDuNumero(e.compte);
  const resultat = await envoyerModeleWhatsApp(
    {
      supabase,
      compte: compteTwilio,
      conversationId: conversation.id,
      from: `whatsapp:${e.compte.numero_e164}`,
      to: `whatsapp:${e.telephone}`,
      contentSid: e.modele.twilio_content_sid!,
      variables: variablesTwilio(e.modele.corps, e.valeurs),
      contenu: remplirCorps(e.modele.corps, e.valeurs),
      auteur: "humain",
      metadonnees: e.metadonnees,
    },
    { envoyerModele: deps.envoyerModele, maintenant: deps.maintenant }
  );
  return { ...resultat, conversationId: conversation.id, compteTwilio };
}

export async function envoyerTest(
  supabase: SupabaseClient,
  gestionnaireId: string,
  id: unknown,
  numeroBrut: unknown,
  deps: DependancesCampagne = {}
) {
  const campagne = await lireCampagne(supabase, gestionnaireId, id);
  if (campagne.statut !== "brouillon") throw new ErreurCampagne("Le test se fait avant le lancement de la campagne.", 409);
  const numero = typeof numeroBrut === "string" ? normaliserTelephone(numeroBrut) : null;
  if (!numero) throw new ErreurCampagne("Numéro de test invalide : format international, par exemple +221 77 123 45 67.");

  const [modele, compte, profil] = await Promise.all([
    lireModele(supabase, gestionnaireId, campagne.modele_id),
    lireCompte(supabase, gestionnaireId, campagne.channel_account_id),
    supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle(),
  ]);
  if (!modele || modele.statut !== "approuve" || !modele.twilio_content_sid) throw new ErreurCampagne("Ce modèle n'est pas (ou plus) approuvé par Meta.", 409);
  if (!compteUtilisable(compte)) throw new ErreurCampagne("Ce numéro WhatsApp n'est pas connecté ou pas en ligne.", 409);
  if (numero === compte.numero_e164) throw new ErreurCampagne("Choisissez un autre numéro que celui qui envoie la campagne.");

  const contact = await contactPourNumero(supabase, gestionnaireId, numero);
  const nomProfil = (profil.data as { nom: string | null } | null)?.nom ?? null;
  const valeurs = valeursPourContact(modele.corps, campagne.variables, { nom: contact.nom ?? nomProfil, telephone: numero, email: contact.email });
  if (!valeurs) throw new ErreurCampagne("Une variable du modèle n'a pas de valeur : complétez les valeurs par défaut.");

  const categorie = categorieEffective(modele);
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  const estimation = estimerModeles(tarifs, categorie, [numero]);
  const referenceId = crypto.randomUUID();
  const debit = await debiterCredits(supabase, {
    gestionnaireId,
    montant: estimation.credits,
    motif: `Test de la campagne « ${campagne.nom} »`,
    module: "campagne",
    action: ACTION_MESSAGE_MODELE,
    referenceType: "campagne_test",
    referenceId,
  });
  if (!debit.autorise) throw new ErreurCampagne(debit.message ?? "Solde de crédits insuffisant.", 402);

  let resultat;
  try {
    resultat = await envoyerUnModele(
      supabase,
      {
        gestionnaireId,
        compte,
        modele,
        contactId: contact.id,
        telephone: numero,
        valeurs,
        metadonnees: {
          source: "campagne_test",
          campagne: { id: campagne.id, nom: campagne.nom },
          modele: { id: modele.id, nom: modele.nom, categorie },
        },
      },
      deps
    );
  } catch (erreur) {
    await rembourserCredits(supabase, { gestionnaireId, referenceType: "campagne_test", referenceId, motif: "Test refusé : crédits rendus" }).catch(() => undefined);
    console.error("[campagnes] Test impossible", { campagne: campagne.id, code: codeDepuisErreur(erreur) });
    throw new ErreurCampagne(`Le test n'a pas pu être envoyé (code ${codeDepuisErreur(erreur)}). Réessayez dans un instant.`, 502);
  }

  const coutId = await enregistrerCout(supabase, {
    gestionnaireId,
    messageId: resultat.messageId,
    modeleId: modele.id,
    nature: "campagne",
    categorie,
    messageSid: resultat.messageSid,
    compte: resultat.compteTwilio,
    telephone: numero,
    estimation: { montant: estimation.cout || null, devise: estimation.devise },
  });
  await lierCoutAuDebit(supabase, debit.mouvementId, coutId);
  await supabase
    .from("campagnes")
    .update({ test_envoye_le: maintenantDe(deps).toISOString(), test_numero: numero })
    .eq("id", campagne.id)
    .eq("gestionnaire_id", gestionnaireId);
  return { numero };
}

// ---------------------------------------------------------------------------
// Confirmation, pause, reprise, annulation
// ---------------------------------------------------------------------------

export async function confirmerCampagne(
  supabase: SupabaseClient,
  gestionnaireId: string,
  id: unknown,
  confirmation: unknown,
  deps: DependancesCampagne = {}
) {
  if (confirmation !== true) throw new ErreurCampagne("Cochez la confirmation avant de lancer la campagne.");
  const maintenant = maintenantDe(deps);
  const campagne = await lireCampagne(supabase, gestionnaireId, id);
  if (campagne.statut !== "brouillon") throw new ErreurCampagne("Cette campagne a déjà été lancée.", 409);
  if (!campagne.test_envoye_le) throw new ErreurCampagne("Envoyez d'abord un test à votre numéro.", 409);

  const [modele, compte, segment] = await Promise.all([
    lireModele(supabase, gestionnaireId, campagne.modele_id),
    lireCompte(supabase, gestionnaireId, campagne.channel_account_id),
    lireFiltresSegment(supabase, gestionnaireId, campagne.segment_id),
  ]);
  if (!modele || modele.statut !== "approuve" || !modele.twilio_content_sid) throw new ErreurCampagne("Ce modèle n'est pas (ou plus) approuvé par Meta.", 409);
  if (!compteUtilisable(compte)) throw new ErreurCampagne("Ce numéro WhatsApp n'est pas connecté ou pas en ligne.", 409);
  if (!segment) throw new ErreurCampagne("Le segment de cette campagne n'existe plus.", 409);

  let programmeeLe = campagne.programmee_le ? new Date(campagne.programmee_le) : maintenant;
  if (programmeeLe.getTime() < maintenant.getTime() - 5 * 60_000) {
    throw new ErreurCampagne("La date d'envoi est passée : modifiez-la avant de lancer la campagne.", 409);
  }
  if (programmeeLe.getTime() < maintenant.getTime()) programmeeLe = maintenant;

  const resultat = await evaluerSegment(supabase, gestionnaireId, segment.filtres ?? {}, maintenant);
  if (resultat.retenus.length === 0) throw new ErreurCampagne("Aucun contact de ce segment ne peut recevoir la campagne (accord, STOP ou numéro manquant).", 409);

  const categorie = categorieEffective(modele);
  const estimation = estimerModeles(await lireTarifs(supabase, ACTION_MESSAGE_MODELE), categorie, resultat.retenus.map((c) => c.telephone));
  const credits = await soldeSuffisant(supabase, gestionnaireId, estimation.credits);
  if (!credits.suffisant) throw new ErreurCampagne(messageSoldeInsuffisant(estimation.credits, credits.solde), 402);

  const lignes = [
    ...resultat.retenus.map((c) => ({
      gestionnaire_id: gestionnaireId,
      campagne_id: campagne.id,
      contact_id: c.id,
      telephone: c.telephone,
      statut: "en_attente",
    })),
    ...resultat.exclus.map((e) => ({
      gestionnaire_id: gestionnaireId,
      campagne_id: campagne.id,
      contact_id: e.contact.id,
      telephone: e.contact.telephone,
      statut: "exclu",
      motif_exclusion: e.motif,
    })),
  ];
  for (let i = 0; i < lignes.length; i += TRANCHE_INSERTION) {
    const { error } = await supabase
      .from("envois_campagne")
      .upsert(lignes.slice(i, i + TRANCHE_INSERTION), { onConflict: "campagne_id,contact_id", ignoreDuplicates: true });
    if (error) throw new ErreurCampagne("Préparation des envois impossible.", 500);
  }

  const qualite = await actualiserQualiteNumero(supabase, compte, { lireSender: deps.lireSender, maintenant });
  const { error } = await supabase
    .from("campagnes")
    .update({
      statut: "programmee",
      programmee_le: programmeeLe.toISOString(),
      confirmee_le: maintenant.toISOString(),
      compteur_depuis: programmeeLe.toISOString(),
      nb_cibles: resultat.retenus.length,
      nb_exclus: resultat.exclus.length,
      categorie,
      credits_estimes: estimation.credits,
      cout_estime: estimation.cout,
      devise: estimation.devise,
      qualite_depart: qualite.qualite,
      updated_at: maintenant.toISOString(),
    })
    .eq("id", campagne.id)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", "brouillon");
  if (error) throw new ErreurCampagne("Lancement impossible.", 500);
  return { retenus: resultat.retenus.length, exclus: resultat.exclus.length, programmeeLe: programmeeLe.toISOString() };
}

export async function mettreEnPause(supabase: SupabaseClient, gestionnaireId: string, id: unknown, maintenant = new Date()) {
  const campagne = await lireCampagne(supabase, gestionnaireId, id);
  if (campagne.statut !== "en_cours" && campagne.statut !== "programmee") throw new ErreurCampagne("Cette campagne n'est pas en cours.", 409);
  await supabase
    .from("campagnes")
    .update({ statut: "en_pause", pause_raison: "manuelle", pause_detail: null, pause_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", campagne.id)
    .eq("gestionnaire_id", gestionnaireId)
    .in("statut", ["en_cours", "programmee"]);
}

export async function reprendreCampagne(supabase: SupabaseClient, gestionnaireId: string, id: unknown, deps: DependancesCampagne = {}) {
  const maintenant = maintenantDe(deps);
  const campagne = await lireCampagne(supabase, gestionnaireId, id);
  if (campagne.statut !== "en_pause") throw new ErreurCampagne("Cette campagne n'est pas en pause.", 409);
  const [modele, compte] = await Promise.all([
    lireModele(supabase, gestionnaireId, campagne.modele_id),
    lireCompte(supabase, gestionnaireId, campagne.channel_account_id),
  ]);
  if (!modele || modele.statut !== "approuve") throw new ErreurCampagne("Le modèle n'est pas approuvé par Meta : la campagne ne peut pas reprendre.", 409);
  if (!compteUtilisable(compte)) throw new ErreurCampagne("Le numéro WhatsApp n'est pas en ligne : la campagne ne peut pas reprendre.", 409);
  const qualite = await actualiserQualiteNumero(supabase, compte, { lireSender: deps.lireSender, maintenant, forcer: true });
  if (qualite.qualite === "LOW") throw new ErreurCampagne("La note de qualité du numéro est basse : attendez qu'elle remonte avant de reprendre.", 409);

  const programmee = campagne.programmee_le && new Date(campagne.programmee_le).getTime() > maintenant.getTime() && !campagne.demarree_le;
  await supabase
    .from("campagnes")
    .update({
      statut: programmee ? "programmee" : "en_cours",
      pause_raison: null,
      pause_detail: null,
      pause_le: null,
      // Nouvelle référence : note de qualité actuelle, taux d'échec recompté.
      qualite_depart: qualite.qualite,
      compteur_depuis: maintenant.toISOString(),
      updated_at: maintenant.toISOString(),
    })
    .eq("id", campagne.id)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", "en_pause");
}

export async function annulerCampagne(supabase: SupabaseClient, gestionnaireId: string, id: unknown, maintenant = new Date()) {
  const campagne = await lireCampagne(supabase, gestionnaireId, id);
  if (!["programmee", "en_cours", "en_pause"].includes(campagne.statut)) throw new ErreurCampagne("Cette campagne ne peut plus être annulée.", 409);
  await supabase
    .from("campagnes")
    .update({ statut: "annulee", annulee_le: maintenant.toISOString(), terminee_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", campagne.id)
    .eq("gestionnaire_id", gestionnaireId);
  await supabase.from("envois_campagne").update({ statut: "annule" }).eq("campagne_id", campagne.id).eq("gestionnaire_id", gestionnaireId).eq("statut", "en_attente");
}

// ---------------------------------------------------------------------------
// Envoi progressif (tâche planifiée)
// ---------------------------------------------------------------------------

async function arreterCampagne(supabase: SupabaseClient, campagne: Campagne, raison: RaisonPause, detail: string | null, maintenant: Date) {
  const { data } = await supabase
    .from("campagnes")
    .update({ statut: "en_pause", pause_raison: raison, pause_detail: detail?.slice(0, 300) ?? null, pause_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", campagne.id)
    .in("statut", ["en_cours", "programmee"])
    .select("id");
  if (!data || (Array.isArray(data) && data.length === 0)) return;
  console.warn("[campagnes] Arrêt automatique", { campagne: campagne.id, raison });
  await supabase.from("notifications").insert({
    gestionnaire_id: campagne.gestionnaire_id,
    type: "campagne_arretee",
    titre: `Campagne « ${campagne.nom.slice(0, 60)} » arrêtée`,
    message: `${LIBELLE_RAISON_PAUSE[raison]}.${detail ? ` ${detail}` : ""} Les envois restants attendent : vous pouvez reprendre ou annuler la campagne.`.slice(0, 500),
    lien: `/dashboard/campagnes/${campagne.id}`,
  });
}

// Taux d'échec depuis le lancement ou la dernière reprise (hors refus
// propres à un destinataire, voir CODES_NON_COMPTES).
export async function tauxEchec(supabase: SupabaseClient, campagne: Campagne) {
  const depuis = campagne.compteur_depuis ?? campagne.confirmee_le ?? "1970-01-01T00:00:00Z";
  const [{ count: tentes }, { count: echecs }] = await Promise.all([
    supabase
      .from("envois_campagne")
      .select("id", { count: "exact", head: true })
      .eq("campagne_id", campagne.id)
      .in("statut", ["envoye", "livre", "lu", "repondu", "echec"])
      .gte("envoye_le", depuis),
    supabase
      .from("envois_campagne")
      .select("id", { count: "exact", head: true })
      .eq("campagne_id", campagne.id)
      .eq("statut", "echec")
      .gte("envoye_le", depuis)
      .or(`code_erreur.is.null,code_erreur.not.in.(${CODES_NON_COMPTES.join(",")})`),
  ]);
  return { tentes: tentes ?? 0, echecs: echecs ?? 0 };
}

export function depasseSeuilEchec(t: { tentes: number; echecs: number }) {
  return t.tentes >= MIN_ENVOIS_POUR_SEUIL && t.echecs / t.tentes > SEUIL_TAUX_ECHEC;
}

type EnvoiEnAttente = { id: string; contact_id: string; tentatives: number };

export type BilanCampagnes = { demarrees: number; envoyes: number; exclus: number; echecs: number; arretees: number; terminees: number; enAttenteLimite: number };

export async function traiterCampagnes(supabase: SupabaseClient, deps: DependancesCampagne = {}): Promise<BilanCampagnes> {
  const debut = Date.now();
  const budget = deps.budgetMs ?? BUDGET_PAR_DEFAUT_MS;
  const attendre = deps.attendre ?? attendreParDefaut;
  const maintenant = maintenantDe(deps);
  const bilan: BilanCampagnes = { demarrees: 0, envoyes: 0, exclus: 0, echecs: 0, arretees: 0, terminees: 0, enAttenteLimite: 0 };

  // Envois restés « en cours d'envoi » (fonction interrompue) : jamais
  // renvoyés, pour ne pas risquer un doublon.
  await supabase
    .from("envois_campagne")
    .update({ statut: "echec", code_erreur: "interrompu" })
    .eq("statut", "envoi")
    .lt("reserve_le", new Date(maintenant.getTime() - RESERVATION_PERIMEE_MS).toISOString());

  // Campagnes programmées arrivées à l'heure.
  const { data: dues } = await supabase
    .from("campagnes")
    .update({ statut: "en_cours", demarree_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("statut", "programmee")
    .lte("programmee_le", maintenant.toISOString())
    .select("id");
  bilan.demarrees = Array.isArray(dues) ? dues.length : 0;

  const { data: enCours, error } = await supabase
    .from("campagnes")
    .select(COLONNES_CAMPAGNE)
    .eq("statut", "en_cours")
    .order("dernier_lot_le", { ascending: true, nullsFirst: true })
    .limit(20);
  if (error) throw new Error(`Lecture des campagnes impossible (${error.code ?? "?"})`);

  for (const campagne of (enCours ?? []) as Campagne[]) {
    if (Date.now() - debut > budget) break;
    try {
      await traiterUneCampagne(supabase, campagne, bilan, { ...deps, attendre }, debut, budget);
    } catch (erreur) {
      console.error("[campagnes] Traitement impossible", { campagne: campagne.id, erreur: (erreur as Error)?.message?.slice(0, 120) });
    }
  }
  return bilan;
}

async function traiterUneCampagne(
  supabase: SupabaseClient,
  campagne: Campagne,
  bilan: BilanCampagnes,
  deps: DependancesCampagne & { attendre: (ms: number) => Promise<void> },
  debut: number,
  budget: number
) {
  const maintenant = maintenantDe(deps);
  const gestionnaireId = campagne.gestionnaire_id;
  const [modele, compte] = await Promise.all([
    lireModele(supabase, gestionnaireId, campagne.modele_id),
    lireCompte(supabase, gestionnaireId, campagne.channel_account_id),
  ]);

  // 1. Numéro en ligne.
  if (!compteUtilisable(compte)) {
    await arreterCampagne(supabase, campagne, "numero_hors_ligne", null, maintenant);
    bilan.arretees++;
    return;
  }

  // 2. Modèle toujours approuvé (relu chez Twilio toutes les 10 minutes).
  let statutModele = modele?.statut ?? "desactive";
  if (modele?.twilio_content_sid && (!campagne.verif_modele_le || maintenant.getTime() - new Date(campagne.verif_modele_le).getTime() > VERIF_MODELE_MS)) {
    const r = await verifierUnModele(supabase, modele, compte, maintenant, deps.content ?? {});
    statutModele = r.statut;
    await supabase.from("campagnes").update({ verif_modele_le: maintenant.toISOString() }).eq("id", campagne.id);
  }
  if (!modele || statutModele !== "approuve" || !modele.twilio_content_sid) {
    await arreterCampagne(supabase, campagne, "modele_en_pause", statutModele === "en_pause" ? "Meta a mis le modèle en pause." : null, maintenant);
    bilan.arretees++;
    return;
  }

  // 3. Note de qualité du numéro (lue au plus toutes les 15 minutes).
  const qualite = await actualiserQualiteNumero(supabase, compte, { lireSender: deps.lireSender, maintenant });
  if (qualiteEnBaisse(campagne.qualite_depart, qualite.qualite)) {
    await arreterCampagne(supabase, campagne, "qualite_numero", `Note passée de ${campagne.qualite_depart ?? "inconnue"} à ${qualite.qualite}.`, maintenant);
    bilan.arretees++;
    return;
  }

  // 4. Taux d'échec.
  const taux = await tauxEchec(supabase, campagne);
  if (depasseSeuilEchec(taux)) {
    await arreterCampagne(supabase, campagne, "taux_echec", `${taux.echecs} échecs sur ${taux.tentes} envois.`, maintenant);
    bilan.arretees++;
    return;
  }

  // 5. Limite d'envoi de Meta (destinataires uniques sur 24 h).
  const limite = qualite.limite ?? LIMITE_PAR_DEFAUT;
  const disponible = Math.floor(limite * MARGE_LIMITE) - (await destinatairesUtilises(supabase, gestionnaireId, maintenant));
  if (disponible <= 0) {
    if (!campagne.attente_limite_le) {
      await supabase.from("campagnes").update({ attente_limite_le: maintenant.toISOString(), dernier_lot_le: maintenant.toISOString() }).eq("id", campagne.id);
    }
    bilan.enAttenteLimite++;
    return;
  }
  if (campagne.attente_limite_le) await supabase.from("campagnes").update({ attente_limite_le: null }).eq("id", campagne.id);

  const taille = Math.min(LOT_MAX, disponible);
  const { data: lot } = await supabase
    .from("envois_campagne")
    .select("id, contact_id, tentatives")
    .eq("campagne_id", campagne.id)
    .eq("statut", "en_attente")
    .or(`prochain_essai_le.is.null,prochain_essai_le.lte.${maintenant.toISOString()}`)
    .order("created_at", { ascending: true })
    .limit(taille);

  const categorie = categorieEffective(modele);
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  const exclusions = await lireExclusions(supabase, gestionnaireId);
  let premier = true;

  for (const envoi of (lot ?? []) as EnvoiEnAttente[]) {
    if (Date.now() - debut > budget) break;
    const resultat = await envoyerUnEnvoi(supabase, { campagne, modele, compte, categorie, tarifs, exclusions, envoi }, deps);
    if (resultat === "solde") {
      await arreterCampagne(supabase, campagne, "solde_insuffisant", null, maintenant);
      bilan.arretees++;
      return;
    }
    if (resultat === "envoye") bilan.envoyes++;
    else if (resultat === "exclu") bilan.exclus++;
    else if (resultat === "echec") bilan.echecs++;
    if (resultat === "envoye" || resultat === "echec") {
      if (!premier) await deps.attendre(PAUSE_ENTRE_ENVOIS_MS);
      premier = false;
    }
  }

  await supabase.from("campagnes").update({ dernier_lot_le: maintenantDe(deps).toISOString() }).eq("id", campagne.id);
  if (await terminerSiFini(supabase, campagne, maintenantDe(deps))) bilan.terminees++;
}

type ContexteEnvoi = {
  campagne: Campagne;
  modele: Modele;
  compte: CompteCampagne;
  categorie: string;
  tarifs: Awaited<ReturnType<typeof lireTarifs>>;
  exclusions: Set<string>;
  envoi: EnvoiEnAttente;
};

async function envoyerUnEnvoi(
  supabase: SupabaseClient,
  ctx: ContexteEnvoi,
  deps: DependancesCampagne
): Promise<"envoye" | "exclu" | "echec" | "reessai" | "ignore" | "solde"> {
  const { campagne, modele, compte, envoi } = ctx;
  const gestionnaireId = campagne.gestionnaire_id;
  const date = maintenantDe(deps).toISOString();

  // Réservation (un seul traitement par envoi).
  const { data: reserve } = await supabase
    .from("envois_campagne")
    .update({ statut: "envoi", reserve_le: date })
    .eq("id", envoi.id)
    .eq("statut", "en_attente")
    .select("id");
  if (!reserve || (Array.isArray(reserve) && reserve.length === 0)) return "ignore";

  // Le contact est relu à l'instant de l'envoi : STOP ou accord retiré
  // pendant la campagne → exclu.
  const { data: contactBrut } = await supabase
    .from("contacts")
    .select("id, nom, telephone, email, consentement_marketing")
    .eq("id", envoi.contact_id)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  const contact = contactBrut as { id: string; nom: string | null; telephone: string | null; email: string | null; consentement_marketing: string | null } | null;
  // Exclusion relue une par une (STOP reçu depuis le début du lot).
  const exclusionsFraiches = new Set(ctx.exclusions);
  if (contact?.telephone) {
    const { data: ex } = await supabase.from("exclusions_whatsapp").select("id").eq("gestionnaire_id", gestionnaireId).eq("telephone", contact.telephone).maybeSingle();
    if (ex) exclusionsFraiches.add(contact.telephone);
  }
  const motif = contact ? motifExclusion(contact, exclusionsFraiches) : "sans_telephone";
  if (motif) {
    await supabase.from("envois_campagne").update({ statut: "exclu", motif_exclusion: motif, exclu_a_l_envoi: true }).eq("id", envoi.id);
    return "exclu";
  }

  const valeurs = valeursPourContact(modele.corps, campagne.variables, contact!);
  if (!valeurs) {
    await supabase.from("envois_campagne").update({ statut: "echec", code_erreur: "variable_vide", envoye_le: date }).eq("id", envoi.id);
    return "echec";
  }

  const estimation = estimerModeles(ctx.tarifs, ctx.categorie, [contact!.telephone]);
  const debit = await debiterCredits(supabase, {
    gestionnaireId,
    montant: estimation.credits,
    motif: `Campagne « ${campagne.nom} »`,
    module: "campagne",
    action: ACTION_MESSAGE_MODELE,
    referenceType: "envoi_campagne",
    referenceId: envoi.id,
  });
  if (!debit.autorise) {
    await supabase.from("envois_campagne").update({ statut: "en_attente", reserve_le: null }).eq("id", envoi.id);
    return "solde";
  }

  let resultat;
  try {
    resultat = await envoyerUnModele(
      supabase,
      {
        gestionnaireId,
        compte,
        modele,
        contactId: contact!.id,
        telephone: contact!.telephone!,
        valeurs,
        metadonnees: {
          source: "campagne",
          campagne: { id: campagne.id, nom: campagne.nom },
          modele: { id: modele.id, nom: modele.nom, categorie: ctx.categorie },
        },
      },
      deps
    );
  } catch (erreur) {
    const code = erreur instanceof ErreurModele ? "compte" : codeDepuisErreur(erreur);
    const tentatives = (envoi.tentatives ?? 0) + 1;
    // Erreur temporaire : le débit est conservé (le nouvel essai ne débite
    // pas une seconde fois) ; échec définitif : crédits rendus.
    if (CODES_TEMPORAIRES.has(code) && tentatives < MAX_TENTATIVES) {
      await supabase
        .from("envois_campagne")
        .update({
          statut: "en_attente",
          reserve_le: null,
          tentatives,
          code_erreur: code,
          prochain_essai_le: new Date(maintenantDe(deps).getTime() + DELAI_REESSAI_MS).toISOString(),
        })
        .eq("id", envoi.id);
      return "reessai";
    }
    await rembourserCredits(supabase, { gestionnaireId, referenceType: "envoi_campagne", referenceId: envoi.id, motif: `Envoi refusé (code ${code}) : crédits rendus` }).catch(() => undefined);
    await supabase.from("envois_campagne").update({ statut: "echec", code_erreur: code, tentatives, envoye_le: date }).eq("id", envoi.id);
    return "echec";
  }

  const coutId = await enregistrerCout(supabase, {
    gestionnaireId,
    messageId: resultat.messageId,
    modeleId: modele.id,
    nature: "campagne",
    categorie: ctx.categorie as Modele["categorie"],
    messageSid: resultat.messageSid,
    compte: resultat.compteTwilio,
    telephone: contact!.telephone,
    estimation: { montant: estimation.cout || null, devise: estimation.devise },
  });
  await lierCoutAuDebit(supabase, debit.mouvementId, coutId);
  await supabase
    .from("envois_campagne")
    .update({
      statut: "envoye",
      envoye_le: date,
      identifiant_fournisseur: resultat.messageSid,
      message_id: resultat.messageId,
      conversation_id: resultat.conversationId,
      valeurs,
      credits: estimation.credits,
      tentatives: (envoi.tentatives ?? 0) + 1,
    })
    .eq("id", envoi.id);
  return "envoye";
}

async function terminerSiFini(supabase: SupabaseClient, campagne: Campagne, maintenant: Date) {
  const { count } = await supabase
    .from("envois_campagne")
    .select("id", { count: "exact", head: true })
    .eq("campagne_id", campagne.id)
    .in("statut", ["en_attente", "envoi"]);
  await actualiserCompteurs(supabase, campagne.id);
  if ((count ?? 0) > 0) return false;
  const { data } = await supabase
    .from("campagnes")
    .update({ statut: "terminee", terminee_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", campagne.id)
    .eq("statut", "en_cours")
    .select("id");
  if (!data || (Array.isArray(data) && data.length === 0)) return false;
  const stats = await statistiques(supabase, campagne.id);
  await supabase.from("notifications").insert({
    gestionnaire_id: campagne.gestionnaire_id,
    type: "campagne_terminee",
    titre: `Campagne « ${campagne.nom.slice(0, 60)} » terminée`,
    message: `${stats?.envoyes ?? 0} message(s) envoyé(s), ${stats?.exclus ?? 0} contact(s) exclu(s), ${stats?.echecs ?? 0} échec(s).`,
    lien: `/dashboard/campagnes/${campagne.id}`,
  });
  return true;
}

export async function statistiques(supabase: SupabaseClient, campagneId: string): Promise<StatistiquesCampagne | null> {
  const { data, error } = await supabase.rpc("statistiques_campagne", { p_campagne: campagneId });
  if (error || !data) return null;
  const s = data as Record<string, unknown>;
  const n = (k: string) => Number(s[k] ?? 0) || 0;
  return {
    cibles: n("cibles"),
    exclus: n("exclus"),
    en_attente: n("en_attente"),
    envoyes: n("envoyes"),
    livres: n("livres"),
    lus: n("lus"),
    echecs: n("echecs"),
    annules: n("annules"),
    reponses: n("reponses"),
    desinscriptions: n("desinscriptions"),
    exclus_a_l_envoi: n("exclus_a_l_envoi"),
    motifs_exclusion: (s.motifs_exclusion as Record<string, number>) ?? {},
    codes_erreur: (s.codes_erreur as Record<string, number>) ?? {},
    cout_reel: s.cout_reel === null || s.cout_reel === undefined ? null : Number(s.cout_reel),
    cout_definitif: (s.cout_definitif as boolean | null) ?? null,
  };
}

export async function actualiserCompteurs(supabase: SupabaseClient, campagneId: string) {
  const s = await statistiques(supabase, campagneId);
  if (!s) return;
  await supabase
    .from("campagnes")
    .update({
      nb_envoyes: s.envoyes,
      nb_livres: s.livres,
      nb_lus: s.lus,
      nb_echecs: s.echecs,
      nb_reponses: s.reponses,
      nb_desinscriptions: s.desinscriptions,
      cout_reel: s.cout_reel,
    })
    .eq("id", campagneId);
}

// ---------------------------------------------------------------------------
// Suivi : statuts de livraison, réponses, désinscriptions
// ---------------------------------------------------------------------------

// Appelé par le rappel de statut Twilio (traitement.ts). Ne lève jamais.
export async function suivreStatutEnvoi(supabase: SupabaseClient, messageSid: string, statut: string, codeErreur: string | null, maintenant = new Date()) {
  try {
    const date = maintenant.toISOString();
    if (statut === "livre") {
      await supabase.from("envois_campagne").update({ livre_le: date }).eq("identifiant_fournisseur", messageSid).is("livre_le", null);
      await supabase.from("envois_campagne").update({ statut: "livre" }).eq("identifiant_fournisseur", messageSid).eq("statut", "envoye");
    } else if (statut === "lu") {
      await supabase.from("envois_campagne").update({ lu_le: date }).eq("identifiant_fournisseur", messageSid).is("lu_le", null);
      await supabase.from("envois_campagne").update({ statut: "lu" }).eq("identifiant_fournisseur", messageSid).in("statut", ["envoye", "livre"]);
    } else if (statut === "echec" || statut === "non_livre") {
      await supabase
        .from("envois_campagne")
        .update({ statut: "echec", code_erreur: codeErreur ?? "inconnu" })
        .eq("identifiant_fournisseur", messageSid)
        .in("statut", ["envoye", "livre"]);
      await supabase
        .from("envois_automatiques")
        .update({ statut: "echec", motif: `Non livré (code ${codeErreur ?? "inconnu"})` })
        .eq("identifiant_fournisseur", messageSid)
        .eq("statut", "envoye");
      // Meta ne facture pas un message non livré : crédits rendus.
      await rembourserParMessageSid(supabase, messageSid, codeErreur);
    }
  } catch (erreur) {
    console.error("[campagnes] Suivi du statut impossible", { message_sid: messageSid, erreur: (erreur as Error)?.name });
  }
}

const DELAI_REPONSE_MS = 7 * 24 * 3600 * 1000;
const DELAI_DESINSCRIPTION_MS = 30 * 24 * 3600 * 1000;

async function dernierEnvoi(supabase: SupabaseClient, gestionnaireId: string, contactId: string, depuis: Date) {
  const { data } = await supabase
    .from("envois_campagne")
    .select("id, campagne_id, statut, repondu_le, desinscrit_le, conversation_id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .not("envoye_le", "is", null)
    .gte("envoye_le", depuis.toISOString())
    .order("envoye_le", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as { id: string; campagne_id: string; statut: string; repondu_le: string | null; desinscrit_le: string | null; conversation_id: string | null } | null;
}

export function etiquetteCampagne(nom: string) {
  const e = `Campagne : ${nom.trim()}`;
  return e.length > 30 ? `${e.slice(0, 29)}…` : e;
}

// Message d'un contact : s'il répond dans les 7 jours à une campagne,
// l'envoi est marqué « répondu » et la conversation reçoit l'étiquette de
// la campagne. Ne lève jamais (le message est déjà enregistré).
export async function noterReponseCampagne(
  supabase: SupabaseClient,
  p: { gestionnaireId: string; contactId: string; conversationId: string },
  maintenant = new Date()
) {
  try {
    const envoi = await dernierEnvoi(supabase, p.gestionnaireId, p.contactId, new Date(maintenant.getTime() - DELAI_REPONSE_MS));
    if (!envoi || envoi.repondu_le || envoi.statut === "echec") return;
    await supabase
      .from("envois_campagne")
      .update({ repondu_le: maintenant.toISOString(), statut: "repondu" })
      .eq("id", envoi.id)
      .is("repondu_le", null);
    const { data: campagne } = await supabase.from("campagnes").select("nom").eq("id", envoi.campagne_id).maybeSingle();
    const nom = (campagne as { nom: string } | null)?.nom;
    if (!nom) return;
    const { data: conv } = await supabase.from("conversations").select("etiquettes").eq("id", p.conversationId).eq("gestionnaire_id", p.gestionnaireId).maybeSingle();
    const etiquettes = ((conv as { etiquettes: string[] | null } | null)?.etiquettes ?? []).slice();
    const etiquette = etiquetteCampagne(nom);
    if (!etiquettes.includes(etiquette) && etiquettes.length < 10) {
      await supabase.from("conversations").update({ etiquettes: [...etiquettes, etiquette] }).eq("id", p.conversationId).eq("gestionnaire_id", p.gestionnaireId);
    }
  } catch (erreur) {
    console.error("[campagnes] Réponse non rattachée", { conversation: p.conversationId, erreur: (erreur as Error)?.name });
  }
}

// STOP reçu : désinscription rattachée à la dernière campagne (30 jours).
export async function noterDesinscriptionCampagne(supabase: SupabaseClient, p: { gestionnaireId: string; contactId: string }, maintenant = new Date()) {
  try {
    const envoi = await dernierEnvoi(supabase, p.gestionnaireId, p.contactId, new Date(maintenant.getTime() - DELAI_DESINSCRIPTION_MS));
    if (!envoi || envoi.desinscrit_le) return;
    await supabase.from("envois_campagne").update({ desinscrit_le: maintenant.toISOString() }).eq("id", envoi.id).is("desinscrit_le", null);
  } catch (erreur) {
    console.error("[campagnes] Désinscription non rattachée", { contact: p.contactId, erreur: (erreur as Error)?.name });
  }
}
