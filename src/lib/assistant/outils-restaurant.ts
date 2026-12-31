import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { commandesSuspendues } from "@/lib/abonnements/factures";
import { nombreEt } from "@/lib/pluriel";
import { texteMessageSuivi, type MessagesSuiviPerso } from "@/lib/restaurant/suivi-messages-commun";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localVersUtc, utcVersLocal } from "@/lib/fuseau";
import { modulesActifs } from "@/lib/publication/modules";
import { lireMenu } from "@/lib/restaurant/menu";
import { creerSessionFlow, flowActif, terminerFlow } from "@/lib/restaurant/flows/flows";
import { lireReponseFlow } from "@/lib/restaurant/flows/flow-commun";
import { construireMenuDisponible, couper, etatCommande, formaterPrix, optionsParBouton, texteMenuCompact, type MenuCompact } from "@/lib/restaurant/menu-commun";
export { demandeQuestionOption, optionsParBouton } from "@/lib/restaurant/menu-commun";
import {
  adresseEtablissement,
  chargerContexteCreneaux,
  creerCommande,
  ajouterACommande,
  ErreurLienPaiement,
  alerterLienPaiementImpossible,
  etablissementsCommande,
  evaluerCreneaux,
  listerTables,
  verifierCreneau,
  type ContexteCreneaux,
  type EtablissementCommande,
  type EvaluationCreneaux,
} from "@/lib/restaurant/commandes";
import {
  EXPIRATION_PANIER_MS,
  ajouterArticle,
  regrouperArticles,
  separerAdresse,
  distanceKm,
  adresseComplete,
  empreintePanier,
  fraisAuTarifPrestataire,
  parPrestataire,
  modesProposes,
  fraisLivraison,
  idCourt,
  LIMITES_COMMANDE,
  libelleCreneau,
  libelleMode,
  libellePaiement,
  ligneArticle,
  normaliser,
  numeroCourt,
  paiementsPossibles,
  panierVide,
  propositionVente,
  resultatVente,
  sousTotal,
  tableDepuisMessage,
  texteRecapitulatif,
  zonePour,
  type ArticlePanier,
  type AdresseLivraison,
  type Langue,
  type ModeCommande,
  type ModePaiement,
  type OptionChoisie,
  type Panier,
  type ReglagesCommande,
  type ZoneLivraison,
  arrondiSuperieur,
  delaiMinimalMinutes,
  ecartFourchette,
  instantSuivi,
  type StatutCommande,
  CHOIX_PARCOURS,
  ajoutCommandePossible,
  natureVente,
  estPauseSansReprise,
} from "@/lib/restaurant/commandes-commun";
import { LIMITES_INTERACTIF, type Interactif } from "@/lib/restaurant/interactifs";
import { basePhotoProduit, urlPhotoProduit } from "@/lib/restaurant/photo-publique";
import { nomFournisseur, texteLienPaiement } from "@/lib/restaurant/paiements/paiements-commun";
import { normaliserTelephone } from "@/lib/crm/import";
import { devisPourPanier, ErreurCourse } from "@/lib/restaurant/livraison/courses";
import { ErreurLivraison, NOMS_PRESTATAIRES, NOMS_COURTS, estPrestataire } from "@/lib/restaurant/livraison/livraison-commun";
import { adresseLivraisonUber } from "@/lib/restaurant/uber/uber-commun";
import { lireAdresses } from "./outils-module";
import { geocodageDisponible, geocoderAdresse, geocoderAdresseVerifiee, rueSaisie, paysEtablissement, type ResultatGeocodage } from "@/lib/restaurant/geocodage";
import { ANNONCE_DEMO } from "@/lib/restaurant/demo-commun";
import { accueilDu, calculerFraisService, calculerOffres, texteAccueil, totalCommande, ventesApresRecap, type GesteValable, type ResultatOffres } from "@/lib/restaurant/experience-commun";
import { gestesValables } from "@/lib/restaurant/reclamations";
import { commandeDuChoixRecommander, commandesDistinctes, estChoixRecommander, ID_BOUTON_RECOMMANDER, PREFIXE_RECOMMANDER } from "@/lib/restaurant/fidelisation-commun";
import { attribuerRelance, derniereCommandeValide, dernieresCommandesValides, type DerniereCommande } from "@/lib/restaurant/fidelisation";
import { ajouterPreferencesContact, enregistrerAdresseHabituelle, nommerContact } from "@/lib/contacts/memoire";
import { lireMemoire, memeAdresse, nomDepuisReponse, prenomPlausible, remarqueAvecAllergies, type MemoireContact } from "@/lib/contacts/memoire-commun";

// ============================================================================
// Outils de l'assistant pour le module Restaurant (R1-b, migration 045) :
// consulter_menu, gerer_panier, proposer_vente_additionnelle,
// valider_commande. Proposés seulement si le module est actif pour le compte
// et qu'un établissement prend les commandes par l'assistant (réglage +
// au moins un mode). Les assistants des autres comptes ne changent pas.
// Le panier est gardé par conversation (restaurant_paniers, 2 h).
// Le récapitulatif est écrit par le serveur (complet) et la commande n'est
// enregistrée qu'après la confirmation explicite du client, reçue APRÈS ce
// récapitulatif et sans changement du panier.
// ============================================================================

export const NOMS_OUTILS_RESTAURANT = new Set(["consulter_menu", "gerer_panier", "proposer_vente_additionnelle", "valider_commande", "choisir_etablissement", "noter_preference"]);

export type ContexteRestaurant = {
  gestionnaireId: string;
  conversationId: string;
  canal: string;
  contactId: string;
  contact: { nom: string | null; telephone: string | null; memoire?: MemoireContact };
  dernierEntrantLe: string | null;
  etablissement: EtablissementCommande;
  creneaux: ContexteCreneaux;
  evaluation: EvaluationCreneaux;
  // Menu à l'instant de service : maintenant si l'on prend les commandes,
  // sinon au prochain créneau disponible.
  menu: MenuCompact;
  instantMenu: Date;
  panier: Panier;
  tables: string[];
  tableDetectee: string | null;
  origine: { latitude: number; longitude: number } | null;
  adresseRestaurant: string | null;
  // Adresse seule du restaurant (retrait), sans son nom.
  adresseRetrait?: string | null;
  positionClient: { latitude: number; longitude: number; adresse: string | null } | null;
  interactifs: boolean;
  // Choix de liste ou de bouton déjà appliqué par le serveur pour ce message.
  choixApplique?: { type: "article" | "mode" | "etablissement" | "adresse" | "paiement"; succes: boolean; texte: string; question?: QuestionOption } | null;
  // Dernier message du client (quantités explicites, intention de commande).
  dernierMessage?: string | null;
  // Dernier message envoyé au client avant ce message (question posée).
  dernierSortant?: string | null;
  // Références déjà ajoutées pour CE message (choix de liste, appel
  // précédent) : jamais ajoutées une seconde fois sans quantité explicite.
  ajoutsMessage?: string[];
  // Panier précédent laissé de côté (nouvelle commande) dans ce message.
  panierAbandonne?: boolean;
  // Ton de l'assistant pour les messages du serveur (réglage B8).
  tutoiement?: boolean;
  // Première commande du contact (remise de bienvenue).
  premiereCommande?: boolean;
  // Dernière commande valide du contact dans l'établissement depuis sa
  // dernière demande d'oubli (commande habituelle, « Recommander pareil »).
  derniereCommande?: DerniereCommande | null;
  // Dernières commandes différentes (3 au plus, la plus récente d'abord).
  dernieresCommandes?: DerniereCommande[];
  // Codes promo déjà utilisés par le contact (codes à usage unique, R4).
  codesUtilises?: string[];
  // Gestes de réclamation encore valables (migration 060).
  gestes?: GesteValable[];
  // Plusieurs établissements sur ce numéro : candidats et choix du client.
  candidats?: CandidatEtablissement[];
  // Établissement choisi automatiquement pour ce message (plusieurs sur le
  // numéro) : annoncé en une phrase avant la suite.
  etablissementAuto?: ChoixEtablissementAuto | null;
  // Nouvelle adresse donnée ou partagée qu'un autre établissement du numéro
  // livre (test réel du 29/12 à 23:19) : le panier est passé à cet
  // établissement, annoncé en une phrase (« Je te prépare ça depuis mon
  // restaurant de Paris Barbès. ») ; absents = plats absents de son menu.
  bascule?: { vers: string; livre: boolean; absents: string[] } | null;
  // Message d'accueil de l'établissement (premier contact ou longue
  // absence) : placé en tête de la réponse de ce tour.
  accueil?: string | null;
  // Commande de cette conversation qui attend son paiement obligatoire.
  commandeEnAttente?: { id: string; numero: number } | null;
  // Commande de cette conversation en cours (ou terminée depuis moins de
  // 30 min) : un « Merci » reçoit son état, jamais une nouvelle commande.
  commandeEnCours?: CommandeRecente | null;
  // Menu WhatsApp (Flow) actif sur ce numéro, et le numéro.
  flowId?: string | null;
  channelAccountId?: string | null;
  // Le client vient de terminer le menu WhatsApp (« Valider ma commande »).
  flowTermine?: boolean;
  // Photos des plats et formules (id → chemin dans le bucket restaurant).
  photos?: Record<string, string>;
  // Identifiant du bouton ou de l'élément de liste touché par le client pour
  // CE message (non encore traité) : traité par le serveur sans l'IA.
  choix?: string | null;
  // Bouton d'un message dépassé (récapitulatif déjà confirmé, proposition
  // faite avant la confirmation) : jamais appliqué au panier, le serveur
  // répond avec l'état de la commande transmise (test réel du 25/12, 16:03).
  boutonAncien?: CommandeRecente | null;
};

export type CommandeRecente = {
  id: string;
  numero: number;
  statut?: StatutCommande;
  mode?: ModeCommande;
  created_at?: string;
  pret_estime_le?: string | null;
  livraison_arrivee_eta?: string | null;
  livraison_suivi_url?: string | null;
  terminee_le?: string | null;
  paiement_mode?: string | null;
  paiement_statut?: string | null;
  hubrise_statut?: string | null;
};

export function commandeEnCoursDepuis(c: CommandeRecente | null, maintenant: Date): CommandeRecente | null {
  if (!c?.statut || !c.mode || ["refusee", "annulee"].includes(c.statut)) return null;
  if (c.statut === "terminee" && (!c.terminee_le || maintenant.getTime() - Date.parse(c.terminee_le) > 30 * 60_000)) return null;
  return c;
}

// Remerciement ou accusé de réception court (« Merci », « ok super », 👍).
export function remerciement(t: string | null | undefined): boolean {
  if (!t) return false;
  const n = normaliser(t);
  if (!n) return /[\u{1F44D}\u{1F64F}\u2764\u{1F60A}\u{1F600}-\u{1F64F}]/u.test(t);
  if (n.length > 40) return false;
  return /^(?:(?:ok|okay|d accord|super|parfait|top|genial|cool|nickel|tres bien|c est bon|ca marche|merci|merci beaucoup|merci bien|merci a vous|merci a toi|mille mercis|thanks|thank you|thx|great|perfect)\s*)+$/.test(n);
}

// État de la commande en cours, rappelé simplement (au ton de l'établissement).
export function texteEtatCommande(ctx: ContexteRestaurant, c: CommandeRecente, maintenant: Date, langue: Langue): string {
  const T = ton(ctx, langue);
  const n = numeroCourt(c.numero);
  const delai = ctx.etablissement.reglages.livraison.delai_minutes;
  const heure = (type: "acceptee" | "en_livraison") => {
    const i = instantSuivi(type, { numero: c.numero, mode: c.mode!, pret_estime_le: c.pret_estime_le ?? null, temps_estime_minutes: null, motif_refus: null, livraison_arrivee_eta: c.livraison_arrivee_eta ?? null }, maintenant, delai);
    return i ? libelleCreneau(i, maintenant, ctx.creneaux.fuseau) : null;
  };
  const lien = c.livraison_suivi_url && /^https:\/\//.test(c.livraison_suivi_url) ? c.livraison_suivi_url : null;
  const debut = T("Avec plaisir !", "Avec plaisir !", "You're welcome!");
  switch (c.statut) {
    case "attente_paiement":
      return `${debut} ${T(`Ta commande ${n} attend juste ton paiement, avec le lien envoyé plus haut.`, `Votre commande ${n} attend juste votre paiement, avec le lien envoyé plus haut.`, `Your order ${n} is just waiting for your payment (link above).`)}`;
    case "nouvelle":
      return `${debut} ${T(`J'ai bien reçu ta commande ${n}, je la confirme dans un instant.`, `J'ai bien reçu votre commande ${n}, je la confirme dans un instant.`, `Your order ${n} has reached us, we'll confirm it in a moment.`)}`;
    case "acceptee":
    case "en_preparation": {
      const h = heure("acceptee");
      const quand = !h ? "" : c.mode === "livraison" ? T(`, elle arrivera chez toi vers ${h}`, `, elle arrivera chez vous vers ${h}`, `, it will arrive around ${h}`) : c.mode === "sur_place" ? T(`, je te l'apporte vers ${h}`, `, je vous l'apporte vers ${h}`, `, we'll bring it around ${h}`) : T(`, elle sera prête vers ${h}`, `, elle sera prête vers ${h}`, `, it will be ready around ${h}`);
      return `${debut} ${T(`Ta commande ${n} est en préparation`, `Votre commande ${n} est en préparation`, `Your order ${n} is being prepared`)}${quand}.`;
    }
    case "prete":
      return `${debut} ${
        c.mode === "livraison"
          ? T(`Ta commande ${n} est prête, elle part très vite avec le livreur.`, `Votre commande ${n} est prête, elle part très vite avec le livreur.`, `Your order ${n} is ready and will leave with the courier shortly.`)
          : c.mode === "sur_place"
            ? T(`Ta commande ${n} est prête, je te l'apporte à ta table.`, `Votre commande ${n} est prête, je vous l'apporte à votre table.`, `Your order ${n} is ready, we're bringing it to your table.`)
            : T(`Ta commande ${n} est prête, tu peux venir la récupérer.`, `Votre commande ${n} est prête, vous pouvez venir la récupérer.`, `Your order ${n} is ready for pick-up.`)
      }`;
    case "en_livraison": {
      const h = heure("en_livraison");
      return `${debut} ${T(`Ta commande ${n} est en route`, `Votre commande ${n} est en route`, `Your order ${n} is on its way`)}${h ? T(`, elle arrive vers ${h}`, `, elle arrive vers ${h}`, `, arriving around ${h}`) : ""}.${lien ? `\n${T("Suis ton livreur en direct", "Suivez votre livreur en direct", "Track your courier live")} : ${lien}` : ""}`;
    }
    default:
      return T("Avec plaisir, bon appétit ! 😋", "Avec plaisir, bon appétit ! 😋", "You're welcome, enjoy your meal!");
  }
}

export type CandidatEtablissement = {
  ref: string;
  id: string;
  nom: string;
  adresse: string | null;
  latitude: number | null;
  longitude: number | null;
  resume: string;
};

export type PiecesRestaurant = {
  interactif: Interactif | null;
  recap: string | null;
  commande: { numero: string; total: string } | null;
  langue: Langue;
  venteCeTour: boolean;
  validee: boolean;
  // Lien de paiement en ligne (R1-c) : paragraphe fixe ajouté par le serveur.
  lienPaiement: string | null;
  // Actions réussies dans ce tour (ajouter, modifier, retirer, vider, mode,
  // table, creneau, adresse, paiement, frais, recapitulatif) : seules elles
  // autorisent l'IA à annoncer un changement du panier.
  actions: string[];
  // Liste du menu envoyée dans ce tour (accueil = menu complet).
  listeMenu: "accueil" | "plats" | null;
  // Commande enregistrée qui attend le paiement en ligne obligatoire.
  paiementObligatoire: boolean;
  // Lien de paiement en ligne non créé (fournisseur en erreur) : le serveur
  // répond lui-même au client (message fixe) et le restaurant est alerté.
  paiementIndisponible?: boolean;
  // Commande enregistrée sans lien de paiement : le serveur réessaie de le
  // créer (1, 5 et 15 minutes) et prévient le client (migration 076).
  lienEnAttente?: boolean;
  // « Valider la commande » touché : la commande est validée sans seconde
  // confirmation (pas de « Je lance ta commande ? »).
  validationDirecte?: boolean;
  // R1-d : carte de localisation à envoyer avant le texte (adresse à
  // confirmer), lien de paiement en bouton (identifiant du paiement).
  localisation?: { latitude: number; longitude: number; label: string; adresse: string } | null;
  paiementId?: string | null;
  paiementLien?: { url: string; chemin: string } | null;
  // Étape posée par le serveur dans ce tour (gardée au panier : le message
  // libre suivant est traité pour cette étape).
  etapePosee?: EtapeAttendue | null;
  // Messages envoyés avant le message principal, dans l'ordre (adresse
  // habituelle remise, dernières commandes, récapitulatif suivi de la vente
  // additionnelle…), chacun avec ses boutons ou sa liste.
  avant?: { texte: string; interactif: Interactif | null }[];
  // Boutique : photo du produit envoyée avant le texte.
  photo?: { chemin: string; legende: string } | null;
};

export function piecesRestaurantVides(): PiecesRestaurant {
  return { interactif: null, recap: null, commande: null, langue: "fr", venteCeTour: false, validee: false, lienPaiement: null, actions: [], listeMenu: null, paiementObligatoire: false };
}

type MessageHisto = { direction: string; contenu: string | null; metadonnees?: Record<string, unknown> | null; created_at?: string | null };

// --- Chargement ---------------------------------------------------------------------

export async function chargerContexteRestaurant(
  supabase: SupabaseClient,
  entree: {
    gestionnaireId: string;
    conversation: { id: string; canal: string; contact_id: string; channel_account_id: string | null; dernier_entrant_le: string | null };
    contact: { nom: string | null; telephone: string | null; memoire?: MemoireContact };
    historique: MessageHisto[];
    maintenant: Date;
  },
  options: { geocoder?: typeof geocoderAdresse; geocodage?: boolean; commandesSuspendues?: (s: SupabaseClient, g: string) => Promise<boolean> } = {}
): Promise<ContexteRestaurant | null> {
  // Seules les conversations WhatsApp reçues sur le numéro choisi pour un
  // établissement reçoivent les outils de commande (jamais Facebook,
  // Instagram, un autre numéro, ni un établissement sans numéro).
  if (entree.conversation.canal !== "whatsapp" || !entree.conversation.channel_account_id) return null;
  // Lectures indépendantes lancées ensemble (moins d'allers-retours).
  const [modules, lus] = await Promise.all([modulesActifs(supabase, entree.gestionnaireId), etablissementsCommande(supabase, entree.gestionnaireId)]);
  if (!modules.includes("restaurant")) return null;
  // Modes proposés au client : livraison retirée sans moyen de paiement
  // possible (France sans paiement en ligne connecté).
  const etablissementsLus = lus.map((e) => ({ ...e, reglages: { ...e.reglages, modes: modesProposes(e.reglages) } }));
  const actifs = etablissementsPourConversation(etablissementsLus, entree.conversation);
  if (actifs.length === 0) return null;
  const { maintenant } = entree;

  // Fin du menu WhatsApp (Flow) : lignes retirées et session terminée avant
  // la lecture du panier (le Flow l'a rempli par le point de terminaison).
  const dernierEntrant = [...entree.historique].reverse().find((m) => m.direction === "entrant");
  // Fin reconnue par le jeton, ou par le type de message quand la réponse
  // est vide ou incomplète : la suite reprend depuis le panier enregistré.
  const reponseFlow = lireReponseFlow(dernierEntrant?.metadonnees?.flow_reponse);
  const finFlow = Boolean(reponseFlow) || dernierEntrant?.metadonnees?.flow_fin === true;
  if (finFlow) await terminerFlow(supabase, entree.gestionnaireId, entree.conversation.id, reponseFlow, maintenant);
  const flowTermine = finFlow;

  // Panier en cours (expiré après 2 h d'inactivité), commande en attente de
  // paiement, commandes passées et menu WhatsApp : lus ensemble.
  const [{ data: ligne }, { data: enAttente }, { data: passees }, flowId] = await Promise.all([
    supabase
      .from("restaurant_paniers")
      .select("*")
      .eq("conversation_id", entree.conversation.id)
      .eq("gestionnaire_id", entree.gestionnaireId)
      .eq("statut", "actif")
      .maybeSingle(),
    // Dernière commande de la conversation (6 h) : en attente de paiement,
    // ou en cours (état rappelé au client qui remercie).
    supabase
      .from("restaurant_commandes")
      .select("id, numero, statut, mode, created_at, pret_estime_le, livraison_arrivee_eta, livraison_suivi_url, terminee_le, paiement_mode, paiement_statut, hubrise_statut")
      .eq("gestionnaire_id", entree.gestionnaireId)
      .eq("conversation_id", entree.conversation.id)
      .gte("created_at", new Date(maintenant.getTime() - 6 * 3600_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Commandes passées du contact : première commande (remise de
    // bienvenue) et codes promo déjà utilisés (codes à usage unique, R4).
    supabase
      .from("restaurant_commandes")
      .select("remises")
      .eq("gestionnaire_id", entree.gestionnaireId)
      .eq("contact_id", entree.conversation.contact_id)
      .not("statut", "in", "(refusee,annulee)")
      .order("created_at", { ascending: false })
      .limit(200),
    flowActif(supabase, entree.gestionnaireId, entree.conversation.channel_account_id).catch(() => null),
  ]);
  let existant = ligne as (Panier & { id: string; derniere_activite_le: string }) | null;
  // Facture impayée depuis 30 jours (migration 079) : aucune nouvelle prise de
  // commande ; un panier déjà ouvert peut aller jusqu'au bout.
  if (!existant && (await (options.commandesSuspendues ?? commandesSuspendues)(supabase, entree.gestionnaireId).catch(() => false))) return null;
  const dernier = [...entree.historique].reverse().find((m) => m.direction === "entrant");
  const inactif = existant ? maintenant.getTime() - new Date(existant.derniere_activite_le).getTime() : 0;
  // Panier expiré (2 h), ou laissé de côté depuis 20 min et le client
  // recommence (« je voudrais commander ») : nouvelle commande, panier vide.
  // (Test réel du 23/12 : le panier du test précédent, 40 min plus tôt,
  // contenait déjà un Burger Royal : la commande en a eu deux.)
  let panierAbandonne = false;
  if (existant && (inactif >= EXPIRATION_PANIER_MS || (inactif >= PANIER_ABANDONNE_MS && intentionCommande(dernier?.contenu)))) {
    await supabase.from("restaurant_paniers").update({ statut: "expire" }).eq("id", existant.id);
    panierAbandonne = inactif < EXPIRATION_PANIER_MS && existant.articles?.length > 0;
    existant = null;
  }
  // Plusieurs établissements sur ce numéro : le client choisit (liste
  // « ETAB:<id> », proposée par choisir_etablissement, le plus proche
  // d'abord). Un changement d'établissement vide le panier (menus différents).
  const choixEtab = /^ETAB:([0-9a-f-]{36})$/i.exec(choixInteractif(dernier?.metadonnees) ?? "")?.[1];
  const choisi = choixEtab ? actifs.find((e) => e.id === choixEtab) : undefined;
  const memoireContact = lireMemoire(entree.contact.memoire);
  // Dernière position partagée par le client (WhatsApp), 2 h au plus.
  let positionClient: ContexteRestaurant["positionClient"] = null;
  for (const m of [...entree.historique].reverse()) {
    const loc = m.direction === "entrant" ? (m.metadonnees?.localisation_client as { latitude?: number; longitude?: number; adresse?: string } | undefined) : undefined;
    if (loc && typeof loc.latitude === "number" && typeof loc.longitude === "number" && maintenant.getTime() - Date.parse(m.created_at ?? "") < EXPIRATION_PANIER_MS) {
      positionClient = { latitude: loc.latitude, longitude: loc.longitude, adresse: loc.adresse ?? null };
      break;
    }
  }
  const dernierSortant = (() => {
    const h = entree.historique;
    const i = dernier ? h.lastIndexOf(dernier) : h.length;
    for (let k = i - 1; k >= 0; k--) if (h[k].direction === "sortant") return h[k].contenu ?? null;
    return null;
  })();
  // Plusieurs établissements : choix automatique du plus proche qui livre
  // (adresse habituelle, position partagée, ville ou adresse écrite), sinon
  // question au client (questionPositionEtablissement) ou liste ETAB:.
  const candidats = actifs.length > 1 ? await candidatsEtablissements(supabase, entree.gestionnaireId, actifs) : undefined;
  const dejaChoisi = !!existant?.etablissement_choisi && actifs.some((e) => e.id === existant!.etablissement_id);
  const autoRes =
    candidats && !choisi && !dejaChoisi
      ? await etablissementAutomatique({
          actifs,
          candidats,
          memoire: memoireContact,
          position: positionClient,
          dernierTexte: dernier?.contenu ?? null,
          dernierSortant,
          rueEnAttente: existant?.adresse?.villes_possibles?.length ? existant.adresse.texte : null,
          choix: choixInteractif(dernier?.metadonnees),
          geocoder: options.geocoder,
          geocodage: options.geocodage,
        })
      : null;
  const auto = autoRes && !("villes" in autoRes) ? autoRes : null;
  // Rue sans ville trouvée près de plusieurs établissements : « Dans quelle
  // ville ? » avec un bouton par ville, avant tout « je ne livre pas ».
  let ambigu: { texte: string; villes: string[] } | null = autoRes && "villes" in autoRes ? autoRes : null;
  // Établissement déjà choisi et le client donne ou partage une nouvelle
  // adresse : l'établissement qui la livre est recalculé parmi ceux du
  // numéro (test réel du 29/12 à 23:19 : Toulouse gardé pour une adresse du
  // 75018 que Paris Barbès livre). Aucun ne la livre : le plus proche pour
  // un retrait, sans annonce (le client lit « je ne livre pas encore »).
  let nouvelle: AdresseMessage | null = null;
  let versId: string | null = null;
  let versLivre = false;
  // Adresse livrée par l'établissement actuel, trouvée par la recherche
  // autour des établissements ou complétée par une ville : appliquée telle
  // quelle (sinon la suite la géocoderait de nouveau sans la ville).
  let memeEtab = false;
  const choixMsg = choixInteractif(dernier?.metadonnees);
  if (candidats && !choisi && !auto && !ambigu && dejaChoisi && existant && existant.mode !== "a_emporter" && existant.mode !== "sur_place" && (!choixMsg || choixMsg.startsWith("VILLE:"))) {
    const lu = await adresseDuMessage(dernier, existant.adresse, candidats, actifs[0]?.devise ?? "EUR", { ...options, actifs });
    if (lu && "villes" in lu) ambigu = lu;
    else nouvelle = lu;
    if (nouvelle) {
      const r = etablissementLePlusProche(actifs, candidats, { latitude: nouvelle.latitude, longitude: nouvelle.longitude, texte: nouvelle.texte, code_postal: nouvelle.code_postal });
      const courantLivre = r?.livre && r.id === existant.etablissement_id;
      if (r && !courantLivre && r.id !== existant.etablissement_id) {
        versId = r.id;
        versLivre = r.livre;
      } else if (courantLivre && (nouvelle.autour || existant.adresse?.introuvable)) {
        memeEtab = true;
      }
    }
  }
  const etablissement = choisi ?? actifs.find((e) => e.id === auto?.id) ?? actifs.find((e) => e.id === versId) ?? actifs.find((e) => e.id === existant?.etablissement_id) ?? actifs[0];
  const bascule = (!!versId && etablissement.id === versId && !!existant) || memeEtab;
  // Panier ouvert avant le choix de l'établissement (« Dans quelle ville ? ») :
  // repris pour l'établissement choisi (aucun plat ne peut y être avant).
  const repris = !!existant && !existant.etablissement_choisi && existant.articles.length === 0;
  const panier: Panier = existant && (existant.etablissement_id === etablissement.id || bascule || repris) ? { ...panierVide(etablissement.id), ...existant, etablissement_id: etablissement.id } : panierVide(etablissement.id);
  if (bascule && nouvelle) {
    // Ce qui dépend de l'établissement est repris de zéro ; les plats sont
    // retrouvés dans son menu une fois lu (plus bas).
    Object.assign(panier, {
      mode: "livraison",
      table_nom: null,
      creneau: null,
      paiement: null,
      recap_empreinte: null,
      recap_le: null,
      validation_demandee: null,
      livraison_devis: null,
      vente_additionnelle: null,
      vente_detail: null,
      etape_attendue: null,
      etape_posee_le: null,
      etablissement_choisi: true,
      adresse: adresseDepuisMessage(nouvelle),
    } satisfies Partial<Panier>);
  }
  if (ambigu) {
    panier.mode = "livraison";
    panier.etape_attendue = null;
    panier.etape_posee_le = null;
    panier.adresse = { texte: ambigu.texte, quartier: null, code_postal: null, ville: null, latitude: null, longitude: null, zone: null, adresse_geocodee: null, confirmee: null, introuvable: "introuvable", villes_possibles: ambigu.villes };
  }
  if (actifs.length === 1 || choisi || auto) panier.etablissement_choisi = true;
  if (auto && panier.articles.length === 0) {
    const modes = etablissement.reglages.modes;
    if (auto.livre && auto.adresse) {
      // Le client vient d'écrire son adresse ou de partager sa position :
      // livraison à cette adresse, jamais redemandée.
      panier.mode = "livraison";
      panier.adresse = {
        texte: auto.adresse.texte,
        quartier: null,
        code_postal: auto.adresse.code_postal,
        ville: auto.adresse.ville,
        latitude: auto.adresse.latitude,
        longitude: auto.adresse.longitude,
        zone: null,
        // Position partagée : exacte. Adresse écrite : toujours confirmée
        // par le client sur la carte.
        adresse_geocodee: auto.adresse.geocodee ?? null,
        confirmee: auto.source === "position" ? true : auto.adresse.texte ? false : null,
      };
    } else if (!auto.livre) {
      panier.mode = modes.includes("a_emporter") ? "a_emporter" : modes.includes("sur_place") ? "sur_place" : null;
    }
  }
  const [creneaux, donnees, tables, adresse, recentes, gestesLus] = await Promise.all([
    chargerContexteCreneaux(supabase, entree.gestionnaireId, etablissement.id, maintenant),
    lireMenu(supabase, entree.gestionnaireId, etablissement),
    listerTables(supabase, entree.gestionnaireId, etablissement.id),
    adresseEtablissement(supabase, entree.gestionnaireId, etablissement),
    // Commande habituelle (mémoire client) : seulement pour un panier vide.
    panier.articles.length === 0
      ? dernieresCommandesValides(supabase, entree.gestionnaireId, entree.conversation.contact_id, etablissement.id, memoireContact.oubli_le).catch(() => [] as DerniereCommande[])
      : Promise.resolve([] as DerniereCommande[]),
    // Gestes accordés après une réclamation (migration 060), non expirés.
    gestesValables(supabase, entree.gestionnaireId, entree.conversation.contact_id, etablissement.id, maintenant).catch(() => [] as GesteValable[]),
  ]);
  const dernieresCommandes = commandesDistinctes(recentes, 3);
  const derniereCommande = recentes[0] ?? null;
  const evaluation = evaluerCreneaux(etablissement, creneaux, maintenant, null);
  // Pause « jusqu'à la reprise » : le menu montré est celui du moment.
  const menuDuMoment = evaluation.ouvert || (estPauseSansReprise(evaluation.pauseJusqua, maintenant) && etatCommande(etablissement, creneaux.horaires, creneaux.fermetures, maintenant, creneaux.fuseau).ouvert);
  const instantMenu = menuDuMoment ? maintenant : evaluation.premier ?? maintenant;
  const menu = construireMenuDisponible(donnees, etatCommande(etablissement, creneaux.horaires, creneaux.fermetures, instantMenu, creneaux.fuseau));
  // Panier passé à un autre établissement : plats retrouvés dans son menu
  // (par nom), prix et options du nouveau menu.
  let absentsBascule: string[] = [];
  if (bascule && panier.articles.length > 0) {
    const r = panierDepuisCommande(menu, panier.articles);
    panier.articles = r.articles;
    absentsBascule = r.absents;
  }

  // QR code de table : le dernier message du client nomme une table connue.
  const tableDetectee = etablissement.reglages.modes.includes("sur_place") ? tableDepuisMessage(dernier?.contenu, tables.map((t) => t.nom)) : null;
  if (tableDetectee) {
    panier.mode = "sur_place";
    panier.table_nom = tableDetectee;
    panier.creneau = null;
    panier.adresse = null;
    if (panier.paiement === "livraison") panier.paiement = null;
  }

  // Choix fait dans une liste ou par un bouton WhatsApp (plat P…, formule F…,
  // mode) : appliqué par le serveur avant l'IA, une seule fois par message
  // (le message doit être plus récent que la dernière activité du panier).
  const choix = choixInteractif(dernier?.metadonnees);
  const dejaTraite = !!existant && !!dernier?.created_at && Date.parse(dernier.created_at) <= Date.parse(existant.derniere_activite_le);
  // Bouton du parcours touché alors qu'aucun panier n'est en cours et qu'une
  // commande vient d'être transmise : il vient d'un message dépassé.
  const recente = enAttente as CommandeRecente | null;
  const boutonAncien = !!choix && !existant && !tableDetectee && CHOIX_PARCOURS.test(choix) && !!recente && !["refusee", "annulee"].includes(recente.statut ?? "") ? recente : null;
  let choixApplique: ContexteRestaurant["choixApplique"] = null;
  const ajoutsMessage: string[] = [];
  if (choix && !dejaTraite && !tableDetectee && !boutonAncien) {
    choixApplique = appliquerChoix(choix, panier, etablissement, menu, memoireContact);
    const ref = lireChoixPlat(choix)?.ref;
    if (choixApplique?.succes && ref) ajoutsMessage.push(ref);
  }

  const ctx: ContexteRestaurant = {
    gestionnaireId: entree.gestionnaireId,
    conversationId: entree.conversation.id,
    canal: entree.conversation.canal,
    contactId: entree.conversation.contact_id,
    contact: { ...entree.contact, memoire: memoireContact },
    dernierEntrantLe: entree.conversation.dernier_entrant_le,
    etablissement,
    creneaux,
    evaluation,
    menu,
    instantMenu,
    panier,
    tables: tables.map((t) => t.nom),
    tableDetectee,
    origine: adresse?.latitude != null && adresse.longitude != null ? { latitude: adresse.latitude, longitude: adresse.longitude } : null,
    adresseRestaurant: adresse ? `${adresse.nom}, ${adresse.adresse}` : null,
    adresseRetrait: adresse?.adresse ?? null,
    positionClient,
    interactifs: entree.conversation.canal === "whatsapp",
    choixApplique,
    dernierMessage: dernier?.contenu ?? null,
    dernierSortant,
    etablissementAuto: auto,
    bascule: bascule ? { vers: etablissement.nom, livre: versLivre && !memeEtab, absents: absentsBascule } : ambigu ? { vers: etablissement.nom, livre: false, absents: [] } : null,
    accueil: (() => {
      const h = entree.historique;
      const i = dernier ? h.lastIndexOf(dernier) : -1;
      if (i < 0) return null;
      if (!accueilDu(i > 0 ? h[i - 1].created_at : null, maintenant)) return null;
      // Démonstration (migration 081) : annonce fixe du serveur dès le
      // premier message (l'IA ne peut ni la retirer ni la reformuler).
      if (etablissement.demonstration || actifs.some((x) => x.demonstration)) return ANNONCE_DEMO;
      return texteAccueil(etablissement.reglages.experience.accueil, {
        tutoiement: etablissement.reglages.experience.ton === "tutoiement",
        prenom: prenomPlausible(entree.contact.nom?.split(/\s+/)[0]),
        nom: nomMarque(actifs.map((e) => e.nom), etablissement.nom),
      });
    })(),
    ajoutsMessage,
    panierAbandonne,
    tutoiement: etablissement.reglages.experience.ton === "tutoiement",
    premiereCommande: (passees ?? []).length === 0,
    derniereCommande,
    dernieresCommandes,
    codesUtilises: ((passees ?? []) as { remises: { type?: string; code?: string }[] | null }[]).flatMap((c) => (c.remises ?? []).filter((r) => (r.type === "code" || r.type === "geste") && r.code).map((r) => r.code as string)),
    gestes: gestesLus,
    flowId,
    channelAccountId: entree.conversation.channel_account_id,
    flowTermine,
    commandeEnAttente: (() => {
      const c = enAttente as CommandeRecente | null;
      return c && (c.statut ?? "attente_paiement") === "attente_paiement" && maintenant.getTime() - Date.parse(c.created_at ?? maintenant.toISOString()) <= EXPIRATION_PANIER_MS ? { id: c.id, numero: c.numero } : null;
    })(),
    commandeEnCours: commandeEnCoursDepuis(enAttente as CommandeRecente | null, maintenant),
    photos: Object.fromEntries([...donnees.produits, ...donnees.formules].filter((x) => x.photo_chemin).map((x) => [x.id, x.photo_chemin as string])),
    candidats,
    choix: choix && !dejaTraite && !tableDetectee ? choix : null,
    boutonAncien,
  };
  if (choisi && !choixApplique) ctx.choixApplique = { type: "etablissement", succes: true, texte: `Établissement choisi : ${choisi.nom}` };
  if (tableDetectee || choixApplique?.succes || choisi || bascule || ambigu) await sauverPanier(supabase, ctx, maintenant);
  return ctx;
}

// Établissements qui prennent les commandes sur le numéro de la conversation.
export function etablissementsPourConversation(
  etablissements: EtablissementCommande[],
  conversation: { canal: string; channel_account_id: string | null }
): EtablissementCommande[] {
  if (conversation.canal !== "whatsapp" || !conversation.channel_account_id) return [];
  return etablissements.filter((e) => e.reglages.commandes_actives && e.reglages.modes.length > 0 && !!e.reglages.channel_account_id && e.reglages.channel_account_id === conversation.channel_account_id);
}

// Identifiant d'un choix WhatsApp (« Burger Royal (P2) » → « P2 »).
export function choixInteractif(metadonnees: Record<string, unknown> | null | undefined): string | null {
  const v = typeof metadonnees?.interactif_choix === "string" ? metadonnees.interactif_choix : null;
  const id = v ? /\(([^()]+)\)\s*$/.exec(v)?.[1]?.trim() : null;
  return id || null;
}

// Applique un choix de liste ou de bouton au panier : plat ou formule
// ajouté (quantité 1, sans option obligatoire à choisir), ou mode.
export function appliquerChoix(id: string, panier: Panier, etablissement: EtablissementCommande, menu: MenuCompact, memoire: MemoireContact = {}): ContexteRestaurant["choixApplique"] {
  // Adresse habituelle (mémoire client) : reprise telle quelle, déjà
  // confirmée lors d'une commande précédente (pas de nouvelle carte).
  if (id === "ADRESSE_HABITUELLE" && memoire.adresse?.texte) {
    const h = memoire.adresse;
    if (panier.mode !== "livraison" && etablissement.reglages.modes.includes("livraison")) {
      panier.mode = "livraison";
      panier.creneau = null;
      panier.table_nom = null;
    }
    panier.adresse = { texte: h.texte, quartier: h.quartier, code_postal: h.code_postal, ville: h.ville ?? null, latitude: h.latitude, longitude: h.longitude, zone: null, confirmee: true };
    panier.recap_empreinte = null;
    panier.recap_le = null;
    return { type: "adresse", succes: true, texte: `Adresse habituelle choisie par le client : ${adresseComplete(panier.adresse)}` };
  }
  if (id === "ADRESSE_AUTRE") {
    panier.adresse_habituelle_refusee = true;
    panier.adresse = null;
    return { type: "adresse", succes: false, texte: "Le client veut être livré à une autre adresse : demande-la (numéro, rue, code postal et ville)." };
  }
  // Confirmation de l'adresse trouvée par le géocodage (carte envoyée).
  if (id === "ADRESSE_OK" && panier.adresse && panier.adresse.confirmee === false) {
    panier.adresse.confirmee = true;
    panier.recap_empreinte = null;
    panier.recap_le = null;
    return { type: "adresse", succes: true, texte: `Adresse confirmée par le client : ${adresseComplete(panier.adresse)}` };
  }
  if (id === "ADRESSE_KO" && panier.adresse) {
    panier.adresse = null;
    return { type: "adresse", succes: false, texte: "Le client veut corriger son adresse : redemande-la (numéro, rue, code postal et ville) ou propose-lui de partager sa localisation." };
  }
  const plat = lireChoixPlat(id);
  const prod = plat && /^P/.test(plat.ref) ? trouverProduit(menu, plat.ref) : null;
  if (plat && prod) {
    const o = optionsParBouton(prod, plat.choisis);
    if ("question" in o) return { type: "article", succes: false, texte: `Option « ${o.question.groupe} » à choisir pour ${prod.nom}.`, question: { prefixe: plat.prefixe, ref: plat.ref, nom: prod.nom, choisis: plat.choisis, ...o.question } };
    if (panier.articles.length >= LIMITES_COMMANDE.articles) return { type: "article", succes: false, texte: "Panier plein (30 lignes)." };
    const article: ArticlePanier = { id: idCourt(), type: "produit", ref_id: prod.id, nom: prod.nom, quantite: 1, prix_unitaire: prod.prix + o.options.reduce((s, x) => s + x.prix, 0), options: o.options, choix: [], remarque: null };
    const ligne = ajouterArticle(panier.articles, article);
    panier.recap_empreinte = null;
    panier.recap_le = null;
    return { type: "article", succes: true, texte: `1 × ${prod.nom} ajouté (ligne ${panier.articles.indexOf(ligne) + 1} : ${ligne.quantite} × ${ligne.nom})` };
  }
  const m = plat ? [id, plat.ref] : null;
  if (m) {
    const r = construireArticle(menu, { ref: m[1] });
    if ("erreur" in r) return { type: "article", succes: false, texte: r.erreur };
    if (panier.articles.length >= LIMITES_COMMANDE.articles) return { type: "article", succes: false, texte: "Panier plein (30 lignes)." };
    const ligne = ajouterArticle(panier.articles, r.article);
    panier.recap_empreinte = null;
    panier.recap_le = null;
    return { type: "article", succes: true, texte: `1 × ${r.article.nom} ajouté (ligne ${panier.articles.indexOf(ligne) + 1} : ${ligne.quantite} × ${ligne.nom})` };
  }
  const mode = /^MODE:(sur_place|a_emporter|livraison)$/i.exec(id)?.[1]?.toLowerCase() as ModeCommande | undefined;
  if (mode) {
    const r = etablissement.reglages;
    if (!r.modes.includes(mode)) return { type: "mode", succes: false, texte: "Mode non proposé." };
    if (panier.mode !== mode) {
      panier.mode = mode;
      panier.creneau = null;
      if (mode !== "livraison") panier.adresse = null;
      if (mode !== "sur_place") panier.table_nom = null;
      if (panier.paiement && !paiementsPossibles(mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison)).includes(panier.paiement)) panier.paiement = null;
      panier.recap_empreinte = null;
      panier.recap_le = null;
    }
    return { type: "mode", succes: true, texte: libelleMode(mode) };
  }
  const paiement = /^PAIEMENT:(sur_place|livraison|lien|en_ligne)$/i.exec(id)?.[1]?.toLowerCase() as ModePaiement | undefined;
  if (paiement) {
    const r = etablissement.reglages;
    if (!paiementsPossibles(panier.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison)).includes(paiement)) return { type: "paiement", succes: false, texte: "Paiement non accepté pour ce mode." };
    if (panier.paiement !== paiement) {
      panier.paiement = paiement;
      panier.recap_empreinte = null;
      panier.recap_le = null;
    }
    return { type: "paiement", succes: true, texte: libellePaiement(paiement) };
  }
  return null;
}

export async function sauverPanier(supabase: SupabaseClient, ctx: ContexteRestaurant, maintenant: Date, statut: "actif" | "valide" = "actif") {
  const p = ctx.panier;
  const ligne = {
    gestionnaire_id: ctx.gestionnaireId,
    etablissement_id: ctx.etablissement.id,
    conversation_id: ctx.conversationId,
    contact_id: ctx.contactId,
    statut,
    articles: p.articles,
    mode: p.mode,
    table_nom: p.table_nom,
    creneau: p.creneau,
    adresse: p.adresse,
    paiement: p.paiement,
    nom_client: p.nom_client,
    remarque: p.remarque,
    vente_additionnelle: p.vente_additionnelle,
    vente_detail: p.vente_detail ?? null,
    recap_empreinte: p.recap_empreinte,
    recap_le: p.recap_le,
    livraison_devis: p.livraison_devis ?? null,
    telephone_client: p.telephone_client ?? null,
    etablissement_choisi: p.etablissement_choisi ?? false,
    code_promo: p.code_promo ?? null,
    etape_attendue: p.etape_attendue ?? null,
    etape_posee_le: p.etape_posee_le ?? null,
    nom_demande_le: p.nom_demande_le ?? null,
    adresse_habituelle_refusee: p.adresse_habituelle_refusee ?? false,
    validation_demandee: p.validation_demandee ?? null,
    derniere_activite_le: maintenant.toISOString(),
    rappel_envoye_le: null,
    updated_at: maintenant.toISOString(),
  };
  if (p.id) {
    await supabase.from("restaurant_paniers").update(ligne).eq("id", p.id).eq("gestionnaire_id", ctx.gestionnaireId);
  } else {
    const { data } = await supabase.from("restaurant_paniers").insert(ligne).select("id").single();
    if (data) p.id = (data as { id: string }).id;
  }
}

// --- Analyse du panier -------------------------------------------------------------

export type AnalysePanier = {
  sousTotal: number;
  frais: number;
  zone: ZoneLivraison | null;
  creneau: Date | null;
  // Aucun créneau choisi par le client : servie dès que possible ; creneau
  // est alors la première heure possible (estimation).
  asap: boolean;
  // Dès que possible : heure estimée (maintenant + préparation + trajet,
  // arrondie aux 5 minutes), affichée dans le récapitulatif.
  estimation: Date | null;
  manquant: string[];
  paiements: ModePaiement[];
  devis: Panier["livraison_devis"] | null;
};

export function analyserPanier(ctx: ContexteRestaurant, maintenant: Date): AnalysePanier {
  const p = ctx.panier;
  const r = ctx.etablissement.reglages;
  const devise = ctx.etablissement.devise;
  const st = sousTotal(p.articles);
  const manquant: string[] = [];
  if (p.articles.length === 0) manquant.push("au moins un article");
  if (p.mode === "livraison" && p.adresse?.confirmee === false) manquant.push("la confirmation de l'adresse par le client (carte de localisation envoyée : boutons « C'est bien ça » / « Corriger »)");
  if (!p.mode) manquant.push(`le mode (${r.modes.map(libelleMode).join(", ")})`);
  let zone: ZoneLivraison | null = null;
  let creneau: Date | null = null;
  const tarifUber = fraisAuTarifPrestataire(r.livraison);
  const devis = tarifUber ? devisValable(p) : null;
  if (p.mode === "sur_place" && !ctx.evaluation.ouvert) manquant.push("commande sur place impossible pour l'instant (restaurant fermé ou en pause)");
  if (p.mode === "livraison") {
    if (!p.adresse?.texte) manquant.push(`l'adresse de livraison (${questionAdresse(r.livraison, ctx.canal).consigne})`);
    else if (p.adresse.introuvable) manquant.push("une adresse localisable (rue introuvable telle qu'écrite : demander la ville ou le code postal)");
    else if (tarifUber) {
      // Tarif du prestataire : la livraison est vérifiée par le devis du
      // récapitulatif.
    } else {
      const res = zonePour(p.adresse, r.livraison.zones, ctx.origine);
      if ("zone" in res) zone = res.zone;
      else {
        const info = res.erreur === "hors_zone" ? infoZoneManquante(p.adresse, r.livraison.zones) : null;
        manquant.push(
          res.erreur === "position_requise"
            ? "la position du client (lui demander de partager sa localisation WhatsApp)"
            : info === "code_postal"
              ? "le code postal de l'adresse de livraison"
              : info === "quartier"
                ? "le quartier de livraison"
                : `une adresse dans une zone de livraison couverte (${questionAdresse(r.livraison, ctx.canal).consigne})`
        );
      }
    }
    if (parPrestataire(r.livraison) && ctx.canal !== "whatsapp" && !p.telephone_client) manquant.push(`le numéro de téléphone du client (le livreur ${nomLivreur(r.livraison.expedition)} en a besoin)`);
    if (r.livraison.minimum > 0 && st < r.livraison.minimum) manquant.push(`le minimum de commande en livraison (${formaterPrix(r.livraison.minimum, devise)}, il manque ${formaterPrix(r.livraison.minimum - st, devise)})`);
  }
  let asap = false;
  if (p.mode === "a_emporter" || p.mode === "livraison") {
    if (!p.creneau || p.creneau === "asap") {
      asap = ctx.evaluation.ouvert;
      const ev = evaluerCreneaux(ctx.etablissement, ctx.creneaux, maintenant, p.mode);
      if (!ctx.evaluation.ouvert) manquant.push(`un créneau (le plus tôt : ${ev.premier ? libelleCreneau(ev.premier, maintenant, ctx.creneaux.fuseau) : "aucun dans les 7 jours"})`);
      else creneau = ev.premier;
      if (ctx.evaluation.ouvert && !ev.premier) manquant.push("un créneau (aucun disponible)");
    } else creneau = new Date(p.creneau);
  }
  const paiements = paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison));
  if (p.mode && !p.paiement) manquant.push(`le paiement (${paiements.map(libellePaiement).join(", ")})`);
  else if (p.paiement && !paiements.includes(p.paiement)) manquant.push(`un paiement accepté pour ce mode (${paiements.map(libellePaiement).join(", ")})`);
  const frais = p.mode !== "livraison" ? 0 : tarifUber ? (devis?.frais_client ?? 0) : fraisLivraison(zone, st, r.livraison);
  const estimation = asap && p.mode ? arrondiSuperieur(new Date(maintenant.getTime() + delaiMinimalMinutes(p.mode, r) * 60_000), 5) : null;
  return { sousTotal: st, frais, zone, creneau, asap, estimation, manquant, paiements, devis };
}

// Nom court du prestataire de l'expédition (« Uber », « Stuart »).
const nomLivreur = (expedition: string) => (estPrestataire(expedition) ? NOMS_COURTS[expedition] : "Uber");

// Devis du prestataire gardé au panier, valable pour l'adresse actuelle.
function devisValable(p: Panier) {
  if (!p.livraison_devis || !p.adresse?.texte) return null;
  return p.livraison_devis.adresse === adresseLivraisonUber(p.adresse) ? p.livraison_devis : null;
}

function etatPanier(ctx: ContexteRestaurant, maintenant: Date) {
  const a = analyserPanier(ctx, maintenant);
  const p = ctx.panier;
  const devise = ctx.etablissement.devise;
  return {
    lignes: p.articles.map((x, i) => `ligne ${i + 1} : ${ligneArticle(x, devise)}`),
    sous_total: formaterPrix(a.sousTotal, devise),
    ...(p.mode === "livraison"
      ? fraisAuTarifPrestataire(ctx.etablissement.reglages.livraison)
        ? { frais_livraison: a.devis ? (a.frais > 0 ? formaterPrix(a.frais, devise) : "offerte") : `tarif ${nomLivreur(ctx.etablissement.reglages.livraison.expedition)}, calculé au récapitulatif selon l'adresse` }
        : { frais_livraison: a.zone ? (a.frais > 0 ? formaterPrix(a.frais, devise) : "offerte") : "selon la zone", zone: a.zone?.nom ?? null }
      : {}),
    total: formaterPrix(a.sousTotal + a.frais, devise),
    mode: p.mode ? libelleMode(p.mode) : null,
    table: p.table_nom,
    creneau: a.asap ? `dès que possible${a.estimation ? ` (vers ${libelleCreneau(a.estimation, maintenant, ctx.creneaux.fuseau)})` : ""}` : a.creneau ? libelleCreneau(a.creneau, maintenant, ctx.creneaux.fuseau) : p.creneau === "asap" ? "dès que possible" : null,
    adresse: p.adresse?.texte ?? null,
    paiement: p.paiement ? libellePaiement(p.paiement) : null,
    a_completer: a.manquant,
    vente_additionnelle_faite: p.vente_additionnelle !== null,
  };
}

// --- Définitions des outils ------------------------------------------------------

const LANGUE = { type: "string", enum: ["fr", "en"], description: "Langue du client pour les libellés (fr par défaut, en pour l'anglais)." };

export function definitionsOutilsRestaurant(ctx: ContexteRestaurant): ChatCompletionTool[] {
  const r = ctx.etablissement.reglages;
  const choix: ChatCompletionTool[] = ctx.candidats && ctx.candidats.length > 1
    ? [
        {
          type: "function",
          function: {
            name: "choisir_etablissement",
            description:
              "Plusieurs restaurants sur ce numéro. Avec adresse (ou ville) du client : le serveur calcule les distances et envoie la liste, le plus proche d'abord (modes, minimum, délais). Avec ref (E1, E2…) : enregistre le restaurant choisi par le client. Sans paramètre : la liste sans distance.",
            parameters: {
              type: "object",
              properties: { adresse: { type: "string", description: "Adresse ou ville du client." }, ref: { type: "string" }, langue: LANGUE },
              additionalProperties: false,
            },
          },
        },
      ]
    : [];
  return [
    ...choix,
    {
      type: "function",
      function: {
        name: "consulter_menu",
        description:
          "Menu disponible du restaurant (plats en vente maintenant, prix, options, allergènes, formules, références P1/F1). Sans paramètre : les catégories. Avec categorie : les plats de la catégorie. Avec ref : le détail d'un plat ou d'une formule. Sur WhatsApp, une liste ou des boutons sont envoyés au client avec ton message.",
        parameters: {
          type: "object",
          properties: {
            categorie: { type: "string", description: "Nom de la catégorie (tel qu'affiché)." },
            ref: { type: "string", description: "Référence d'un plat (P3) ou d'une formule (F1)." },
            recherche: { type: "string", description: "Mot à chercher dans les noms et descriptions." },
            langue: LANGUE,
          },
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "gerer_panier",
        description:
          "Panier de la commande en cours (seule source de vérité) : ajouter (un article avec ref, ou plusieurs avec articles), modifier, retirer, vider, voir, preciser (mode, table, créneau, adresse, quartier, code postal, paiement, nom : à appeler dès que le client donne l'une de ces informations), recapitulatif (récapitulatif complet envoyé au client pour confirmation, après la vente additionnelle).",
        parameters: {
          type: "object",
          properties: {
            action: { type: "string", enum: ["ajouter", "modifier", "retirer", "vider", "voir", "preciser", "recapitulatif"] },
            ref: { type: "string", description: "ajouter (un seul article) : référence P… ou F…" },
            articles: {
              type: "array",
              maxItems: 10,
              description: "ajouter plusieurs articles en un seul appel (« 2 Burger Royal et 1 Coca »).",
              items: {
                type: "object",
                properties: {
                  ref: { type: "string" },
                  quantite: { type: "integer", minimum: 1, maximum: LIMITES_COMMANDE.quantite },
                  options: { type: "array", items: { type: "string" } },
                  choix: { type: "array", items: { type: "string" } },
                  remarque: { type: "string" },
                },
                required: ["ref"],
                additionalProperties: false,
              },
            },
            quantite: { type: "integer", minimum: 1, maximum: LIMITES_COMMANDE.quantite },
            options: { type: "array", items: { type: "string" }, description: "Noms exacts des options choisies (ex. « Poulet », « Sauce piquante »)." },
            choix: { type: "array", items: { type: "string" }, description: "Formule : références des plats choisis, étape par étape." },
            remarque: { type: "string", description: "Remarque sur l'article (sans oignon, bien cuit…)." },
            ligne: { type: "integer", minimum: 1, description: "modifier / retirer : numéro de ligne du panier." },
            mode: { type: "string", enum: r.modes },
            table: { type: "string" },
            creneau: { type: "string", description: "« asap » (dès que possible), « HH:MM » ou « AAAA-MM-JJ HH:MM », dans le fuseau du restaurant." },
            adresse: { type: "string", description: "Adresse de livraison complète." },
            quartier: { type: "string" },
            code_postal: { type: "string" },
            ville: { type: "string" },
            code_promo: { type: "string", description: "Code promo donné par le client (vérifié par le serveur)." },
            paiement: { type: "string", enum: r.paiement_connecte ? ["sur_place", "livraison", "lien", "en_ligne"] : ["sur_place", "livraison", "lien"] },
            nom_client: { type: "string" },
            ...(parPrestataire(r.livraison) && ctx.canal !== "whatsapp" ? { telephone: { type: "string", description: "Numéro de téléphone du client au format international (demandé pour le livreur)." } } : {}),
            remarque_commande: { type: "string", description: "Remarque générale sur la commande." },
            langue: LANGUE,
          },
          required: ["action"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "proposer_vente_additionnelle",
        description: "Une seule proposition par commande, juste avant le récapitulatif : renvoie quoi proposer (accompagnement suggéré, formule moins chère, livraison offerte, boisson ou dessert) ou rien.",
        parameters: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    {
      type: "function",
      function: {
        name: "noter_preference",
        description:
          "Garde sur la fiche du client une allergie ou une préférence durable qu'il vient de dire (« je suis allergique aux arachides », « toujours sans oignon », « pas trop épicé »), pour ses prochaines commandes. Pas pour une demande ponctuelle de cette commande seulement (utilise alors une remarque).",
        parameters: {
          type: "object",
          properties: {
            texte: { type: "string", description: "La préférence en quelques mots, telle que dite par le client (ex. « sans oignon »)." },
            type: { type: "string", enum: ["allergie", "preference"] },
          },
          required: ["texte", "type"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "valider_commande",
        description:
          "Enregistre et transmet la commande au restaurant. Seulement après le récapitulatif (gerer_panier action recapitulatif) ET une confirmation explicite du client dans son message suivant (« oui », « je confirme », bouton Valider).",
        parameters: {
          type: "object",
          properties: { confirmation_client: { type: "boolean", description: "true seulement si le client vient de confirmer explicitement le récapitulatif." } },
          required: ["confirmation_client"],
          additionalProperties: false,
        },
      },
    },
  ];
}

// Consignes du module Restaurant (placées AVANT les instructions de
// l'entreprise par ia.ts). Le serveur pose lui-même les questions de la
// commande, envoie menu, boutons, vente additionnelle, récapitulatif, lien
// de paiement et confirmation : ces consignes se limitent à ce que l'IA
// traite réellement (commande écrite librement, questions sur les plats et
// les allergènes, questions hors commande). Le ton (tutoiement ou
// vouvoiement) est donné une seule fois, en tête du prompt, d'après
// Restaurant → Réglages → Expérience.
export function consignesRestaurant(ctx: ContexteRestaurant, maintenant: Date, transfertActif: boolean): string[] {
  const e = ctx.etablissement;
  const r = e.reglages;
  const devise = e.devise;
  const f = ctx.creneaux.fuseau;
  const lignes: string[] = [];
  if (ctx.accueil) lignes.push("- Le message d'accueil de l'établissement est placé avant ta réponse : ne salue pas et ne te présente pas.");
  const pause = messagePauseRestaurant(ctx, maintenant);
  const etat = pause
    ? `COMMANDES EN PAUSE : ne prends et n'annonce aucune commande, n'invite pas à commander et ne donne aucune heure de reprise. Si le client veut commander, dis : « ${pause} ». Tu peux montrer le menu s'il le demande et répondre à ses questions`
    : ctx.evaluation.ouvert
    ? "Commandes ouvertes"
    : `Commandes fermées pour l'instant (${ctx.evaluation.raison ?? "fermé"}${ctx.evaluation.pauseJusqua ? ` jusqu'à ${libelleCreneau(ctx.evaluation.pauseJusqua, maintenant, f)}` : ""}) ; prochain créneau : ${ctx.evaluation.premier ? libelleCreneau(ctx.evaluation.premier, maintenant, f) : "aucun dans les 7 jours"}`;

  lignes.push(
    `Restaurant « ${e.nom} ». Le serveur pose lui-même les questions de la commande (mode, adresse, heure, paiement, nom), envoie le menu, les boutons, la proposition de boisson ou de dessert, le récapitulatif, le lien de paiement et la confirmation. Tu ne fais rien de tout cela.`,
    "",
    "Ce que tu fais :",
    "- Commande écrite librement : consulter_menu si besoin, puis gerer_panier (ajouter avec les références P…/F…, un seul appel pour plusieurs plats ; preciser pour un mode, une adresse, une heure, un paiement, un code promo ou un nom donnés sans qu'on les demande). Le serveur écrit la suite.",
    "- Questions sur les plats (composition, options, prix, disponibilité) : d'après consulter_menu seulement. N'invente jamais un plat, un prix, une option ou une disponibilité.",
    `- Allergènes : seulement ceux de la fiche du plat ; s'ils manquent, en cas d'allergie grave ou de doute, ne garantis rien et ${transfertActif ? "passe la main à l'équipe avec l'outil de transfert" : "dis que l'équipe confirmera"}. Allergie ou préférence durable : noter_preference.`,
    "- Questions sans rapport avec une commande (horaires, livraison à un endroit, paiement, délai) : en une ou deux phrases, d'après les informations ci-dessous.",
    "- Jamais : annoncer un ajout, une information notée ou une commande enregistrée sans le succès de l'outil dans ce tour ; donner des frais, une remise ou un total ; recopier le menu ; écrire un récapitulatif ou un lien de paiement.",
    "",
    "Informations :"
  );

  lignes.push(
    `- ${etat}. Modes : ${r.modes.map(libelleMode).join(", ")}. Prêt en ${r.preparation_minutes} min${r.modes.includes("livraison") ? `, livré en ${r.preparation_minutes + r.livraison.delai_minutes} min environ` : ""}.${ctx.adresseRestaurant ? ` Adresse : ${ctx.adresseRestaurant}.` : ""}`
  );
  if (r.modes.includes("livraison")) {
    const conditions = `${r.livraison.minimum > 0 ? `, minimum ${formaterPrix(r.livraison.minimum, devise)}` : ""}${r.livraison.seuil_gratuit != null ? `, offerte dès ${formaterPrix(r.livraison.seuil_gratuit, devise)}` : ""}`;
    if (fraisAuTarifPrestataire(r.livraison)) {
      const nom = estPrestataire(r.livraison.expedition) ? NOMS_PRESTATAIRES[r.livraison.expedition] : "Uber Direct";
      lignes.push(`- Livraison : frais calculés par ${nom} au récapitulatif, selon l'adresse${conditions}. Si la livraison n'est pas possible, propose le retrait.`);
    } else {
      const z = r.livraison.zones.map((x) => `${x.nom} (${x.type === "rayon" ? `${x.rayon_km} km autour du restaurant` : x.valeurs.slice(0, 15).join(", ")} : ${x.frais > 0 ? formaterPrix(x.frais, devise) : "gratuit"})`).join(" ; ");
      lignes.push(`- Livraison : zones ${z || "non renseignées"}${conditions}.`);
    }
  }
  const paiements = [r.paiement.sur_place && "sur place", r.paiement.a_la_livraison && "à la livraison", r.paiement.lien_actif && r.paiement.lien_texte && `par ${r.paiement.lien_texte}`].filter(Boolean);
  const enLigne = r.paiement_connecte && r.modes.some((m) => r.paiement.en_ligne[m] !== "non");
  lignes.push(`- Paiement : ${[...paiements, enLigne ? `en ligne (${nomFournisseur(r.paiement_connecte!)}) : lien envoyé par le serveur après la commande` : null].filter(Boolean).join(", ") || "à préciser par l'équipe"}.`);
  const exp = r.experience;
  const offres = [
    exp.offres.bienvenue.actif && ctx.premiereCommande ? "remise de bienvenue sur cette première commande" : null,
    exp.offres.produit_offert.actif ? "un plat offert à partir d'un certain montant" : null,
    exp.offres.codes.some((c) => c.actif) ? "codes promo" : null,
  ].filter(Boolean);
  if (offres.length) lignes.push(`- Offres : ${offres.join(" ; ")} (calculées par le serveur).`);
  const st = sousTotal(ctx.panier.articles);
  if (ctx.panier.articles.length > 0) lignes.push(`- Panier : ${ctx.panier.articles.map((a) => `${a.quantite} × ${a.nom}`).join(", ")} (${formaterPrix(st, devise)}).`);
  if (ctx.commandeEnCours) lignes.push(`- Commande ${numeroCourt(ctx.commandeEnCours.numero)} en cours (statut : ${ctx.commandeEnCours.statut}) : ne propose pas de recommander ; nouvelle commande seulement si le client la demande clairement.`);
  if (ctx.tableDetectee) lignes.push(`- Table ${ctx.tableDetectee} (QR code) : sur place.`);
  if (ctx.candidats && ctx.candidats.length > 1 && !ctx.panier.etablissement_choisi) lignes.push(`- Plusieurs restaurants (${ctx.candidats.map((c) => c.nom).join(", ")}) : demande l'adresse ou la ville du client, puis choisir_etablissement ; aucun plat avant ce choix.`);
  if (!ctx.interactifs) lignes.push("- Pas de boutons sur ce canal : présente les plats en liste courte numérotée.");
  else lignes.push("- Un choix fait dans une liste ou un bouton arrive sous la forme [choix WhatsApp : Nom (P2)].");
  if (ctx.choixApplique?.succes && ctx.choixApplique.type === "article") lignes.push(`- Le client vient de choisir ${ctx.choixApplique.texte} : DÉJÀ ajouté au panier par le serveur, ne l'ajoute pas une seconde fois.`);
  else if (ctx.choixApplique?.succes && ctx.choixApplique.type === "mode") lignes.push(`- Le client vient de choisir le mode « ${ctx.choixApplique.texte} » : DÉJÀ enregistré par le serveur.`);
  else if (ctx.choixApplique && !ctx.choixApplique.succes) lignes.push(`- Le choix du client n'a pas pu être ajouté automatiquement : ${ctx.choixApplique.texte} Demande-lui ce qui manque puis utilise gerer_panier.`);
  return lignes;
}

// --- Exécution ----------------------------------------------------------------------

function lireArgs(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
const sortie = (v: Record<string, unknown>) => JSON.stringify(v);
const texte = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

type ProduitMenu = MenuCompact["categories"][number]["produits"][number];

function trouverProduit(menu: MenuCompact, ref: string): ProduitMenu | null {
  for (const c of menu.categories) for (const p of c.produits) if (p.ref.toUpperCase() === ref.trim().toUpperCase()) return p;
  return null;
}

const BOUTONS: Record<Langue, Record<string, string>> = {
  fr: { ajouter: "Ajouter", autre: "Ajouter autre chose", panier: "Voir le panier", valider: "Valider la commande", menu: "Voir le menu", confirmer: "Je confirme", modifier: "Modifier", plats: "Voir les plats", categories: "Voir le menu" },
  en: { ajouter: "Add", autre: "Add something else", panier: "View cart", valider: "Place order", menu: "See the menu", confirmer: "I confirm", modifier: "Change", plats: "See dishes", categories: "See the menu" },
};

// Boutons envoyés après chaque ajout ou changement du panier : les listes
// WhatsApp ne permettent qu'un choix à la fois.
export function boutonsApresAjout(langue: Langue): Interactif {
  const b = BOUTONS[langue];
  return { type: "boutons", boutons: [{ id: "MENU", titre: b.autre }, { id: "PANIER", titre: b.panier }, { id: "VALIDER", titre: b.valider }] };
}
// Pendant une pause « jusqu'à la reprise ».
const sansValider = (i: Interactif | null): Interactif | null => (i?.type === "boutons" ? { ...i, boutons: i.boutons.filter((b) => b.id !== "VALIDER") } : i);

// --- Plat ajouté par un bouton (vente additionnelle, « + Coca »…) ----------------
//
// Identifiant : [AJOUTER:|VENTE:|NOUVELLE_AVEC:]<ref>[~i.j…], où i, j… sont
// les options déjà choisies (une par groupe obligatoire à plusieurs options,
// dans l'ordre des groupes). Test réel du 29/12 (#002) : « Ajouter ✓ » sur le
// Thé glacé pêche (taille et glaçons obligatoires) échouait sans option, l'IA
// reprenait la main et renvoyait le menu.
export const REGEX_CHOIX_PLAT = /^(AJOUTER:|VENTE:|NOUVELLE_AVEC:)?([PF]\d+)(?:~(\d+(?:\.\d+)*))?$/i;

export function lireChoixPlat(id: string | null | undefined): { prefixe: string; ref: string; choisis: number[] } | null {
  const m = id ? REGEX_CHOIX_PLAT.exec(id.trim()) : null;
  if (!m) return null;
  return { prefixe: (m[1] ?? "").toUpperCase(), ref: m[2].toUpperCase(), choisis: m[3] ? m[3].split(".").map(Number) : [] };
}

export type QuestionOption = { prefixe: string; ref: string; nom: string; choisis: number[]; groupe: string; options: { nom: string; prix: number }[] };

function choisirOptions(p: ProduitMenu, demandees: string[]): { options: OptionChoisie[] } | { erreur: string } {
  const choisies: OptionChoisie[] = [];
  const restantes = demandees.map((d) => normaliser(d)).filter(Boolean);
  for (const g of p.options ?? []) {
    const dansGroupe = g.options.filter((o) => restantes.some((d) => d === normaliser(o.nom) || normaliser(o.nom).includes(d) || d.includes(normaliser(o.nom))));
    let retenues = dansGroupe;
    if (g.choix === "unique" && retenues.length > 1) return { erreur: `Une seule option possible pour « ${g.nom} » : ${g.options.map((o) => o.nom).join(", ")}.` };
    if (retenues.length > g.max) return { erreur: `${g.max} choix au plus pour « ${g.nom} ».` };
    if (g.obligatoire && retenues.length < Math.max(1, g.min)) {
      if (g.options.length === 1) retenues = g.options;
      else return { erreur: `Option obligatoire « ${g.nom} » à demander au client : ${g.options.map((o) => (o.prix ? `${o.nom} (+${o.prix})` : o.nom)).join(", ")}.` };
    }
    for (const o of retenues) choisies.push({ groupe: g.nom, nom: o.nom, prix: o.prix });
  }
  return { options: choisies };
}

function construireFormule(menu: MenuCompact, ref: string, choix: string[]): { article: Omit<ArticlePanier, "id" | "quantite" | "remarque"> } | { erreur: string } {
  const f = menu.formules.find((x) => x.ref.toUpperCase() === ref.trim().toUpperCase());
  if (!f) return { erreur: `Formule ${ref} introuvable ou indisponible maintenant.` };
  const refs = choix.map((c) => c.trim().toUpperCase());
  const utilises = new Set<number>();
  const retenus: ArticlePanier["choix"] = [];
  let supplements = 0;
  for (const etape of f.etapes) {
    let pris = 0;
    refs.forEach((r, i) => {
      if (pris >= etape.quantite || utilises.has(i)) return;
      const c = etape.choix.find((x) => x.ref === r);
      if (!c) return;
      const p = trouverProduit(menu, r);
      if (!p) return;
      utilises.add(i);
      pris++;
      supplements += c.supplement;
      retenus.push({ etape: etape.nom, produit_id: p.id, nom: p.nom, supplement: c.supplement });
    });
    if (pris < etape.quantite) {
      const possibles = etape.choix.map((c) => `${c.ref} ${trouverProduit(menu, c.ref)?.nom ?? ""}${c.supplement ? ` (+${c.supplement})` : ""}`.trim()).join(", ");
      return { erreur: `Formule ${f.nom} : il faut ${etape.quantite} choix pour « ${etape.nom} » parmi ${possibles}. Demande au client.` };
    }
  }
  return { article: { type: "formule", ref_id: f.id, nom: f.nom, prix_unitaire: f.prix + supplements, options: [], choix: retenus } };
}

export type DemandeArticle = { ref?: unknown; quantite?: unknown; options?: unknown; choix?: unknown; remarque?: unknown };

// Article du menu prêt à mettre au panier (plat avec ses options, ou formule
// avec ses choix), ou l'erreur à dire au client.
export function construireArticle(menu: MenuCompact, d: DemandeArticle): { article: ArticlePanier } | { erreur: string } {
  const ref = texte(d.ref, 10);
  const quantite = Math.min(LIMITES_COMMANDE.quantite, Math.max(1, Number(d.quantite) || 1));
  const remarque = texte(d.remarque, LIMITES_COMMANDE.remarque) || null;
  const liste = (v: unknown) => (Array.isArray(v) ? v.filter((c): c is string => typeof c === "string") : []);
  if (/^F\d+$/i.test(ref)) {
    const r = construireFormule(menu, ref, liste(d.choix));
    if ("erreur" in r) return { erreur: r.erreur };
    return { article: { id: idCourt(), quantite, remarque, ...r.article } };
  }
  const prod = trouverProduit(menu, ref);
  if (!prod) return { erreur: `${ref || "Ce plat"} est introuvable ou n'est pas disponible maintenant. Consulte le menu.` };
  const o = choisirOptions(prod, liste(d.options));
  if ("erreur" in o) return { erreur: o.erreur };
  return { article: { id: idCourt(), type: "produit", ref_id: prod.id, nom: prod.nom, quantite, prix_unitaire: prod.prix + o.options.reduce((s, x) => s + x.prix, 0), options: o.options, choix: [], remarque } };
}

export type ContexteExecutionRestaurant = {
  supabase: SupabaseClient;
  ctx: ContexteRestaurant;
  pieces: PiecesRestaurant;
  maintenant: Date;
  deps?: { creerSessionFlow?: typeof creerSessionFlow; creer?: typeof creerCommande; devisLivraison?: typeof devisPourPanier; geocoder?: typeof geocoderAdresse; geocodage?: boolean; classerMode?: (question: string, message: string) => Promise<ReponseMode | null> };
};

function resoudreCreneau(ctx: ContexteRestaurant, valeur: string, mode: ModeCommande, maintenant: Date): { creneau: string } | { erreur: string } {
  const f = ctx.creneaux.fuseau;
  const premier = evaluerCreneaux(ctx.etablissement, ctx.creneaux, maintenant, mode).premier;
  const libellePremier = premier ? libelleCreneau(premier, maintenant, f) : null;
  const v = valeur.trim().toLowerCase();
  if (!v || v === "asap") {
    if (!ctx.evaluation.ouvert) return { erreur: `Pas de commande immédiate pour l'instant. Prochain créneau : ${libellePremier ?? "aucun dans les 7 jours"}.` };
    return { creneau: "asap" };
  }
  let date: string;
  let heure: string;
  const complet = /^(\d{4}-\d{2}-\d{2})[ t](\d{2}:\d{2})$/.exec(v);
  const court = /^(\d{1,2})[:h](\d{2})?$/.exec(v);
  if (complet) [date, heure] = [complet[1], complet[2]];
  else if (court) {
    date = utcVersLocal(maintenant, f).date;
    heure = `${court[1].padStart(2, "0")}:${court[2] ?? "00"}`;
  } else return { erreur: "Créneau illisible : « asap », « HH:MM » ou « AAAA-MM-JJ HH:MM »." };
  let instant = localVersUtc(date, heure, f);
  if (!instant) return { erreur: "Créneau illisible." };
  // « 12:30 » déjà passé aujourd'hui : demain.
  if (court && instant.getTime() < maintenant.getTime() - 60_000) instant = new Date(instant.getTime() + 86_400_000);
  const pas = (mode === "a_emporter" ? ctx.etablissement.reglages.intervalle_retrait_minutes : 15) * 60_000;
  instant = new Date(Math.ceil(instant.getTime() / pas) * pas);
  const refus = verifierCreneau(ctx.etablissement, ctx.creneaux, maintenant, mode, instant);
  if (refus === "trop_tot") return { erreur: `Trop tôt : le plus tôt possible est ${libellePremier}.` };
  if (refus === "ferme") return { erreur: `Le restaurant ne prend pas de commande pour ce moment-là. Prochain créneau : ${libellePremier ?? "aucun"}.` };
  if (refus === "plein") return { erreur: `Ce créneau est complet. Prochain créneau disponible : ${libellePremier ?? "aucun"}.` };
  if (refus) return { erreur: refus };
  return { creneau: instant.toISOString() };
}

// Récapitulatif complet écrit par le serveur et envoyé tel quel au client.
// auto : envoyé par le serveur quand le client confirme (ou que l'IA allait
// écrire son propre récapitulatif) sans récapitulatif valide ; la vente
// additionnelle non faite est alors passée.
export async function faireRecapitulatif(x: ContexteExecutionRestaurant, auto: boolean): Promise<Record<string, unknown>> {
  const { ctx, pieces, maintenant, supabase } = x;
  const p = ctx.panier;
  const devise = ctx.etablissement.devise;
  const b = BOUTONS[pieces.langue];
  // Vente additionnelle (réglage Expérience → Ventes additionnelles) : après
  // le récapitulatif (une seule proposition avant la confirmation) ou jamais
  // ici (dans le menu, ou aucune).
  const ventes = ctx.etablissement.reglages.experience.ventes;
  const venteApres = ventesApresRecap(ventes) && p.vente_additionnelle === null && p.articles.length > 0;
  if (!venteApres && p.vente_additionnelle === null && p.articles.length > 0) {
    p.vente_additionnelle = "aucune";
    p.vente_detail = { type: "aucune", ref_id: null, sous_total_avant: sousTotal(p.articles), articles_avant: p.articles.map((a) => a.id), menu_vu: p.vente_detail?.menu_vu };
  }
  // Mémoire client : nom de la fiche (profil WhatsApp ou réponse
  // précédente) et allergies connues ajoutées à la remarque de la commande.
  if (!p.nom_client && ctx.contact.nom) p.nom_client = ctx.contact.nom;
  if (ctx.contact.memoire) p.remarque = remarqueAvecAllergies(p.remarque, ctx.contact.memoire);
  let a = analyserPanier(ctx, maintenant);
  if (a.manquant.length) return { succes: false, erreur: "Panier incomplet : demande au client ce qui manque.", a_completer: a.manquant };
  if (!auto && pieces.venteCeTour && p.vente_additionnelle !== "aucune") return { succes: false, erreur: "Fais d'abord la proposition au client et attends sa réponse avant le récapitulatif." };
  // Tarif du prestataire : devis demandé à chaque récapitulatif
  // (adresse du restaurant → adresse du client), au prestataire
  // prioritaire ou aux deux (« le moins cher »). Échec : la livraison
  // n'est pas proposée, l'assistant propose le retrait.
  if (p.mode === "livraison" && fraisAuTarifPrestataire(ctx.etablissement.reglages.livraison) && p.adresse) {
    try {
      p.livraison_devis = await (x.deps?.devisLivraison ?? devisPourPanier)(supabase, {
        gestionnaireId: ctx.gestionnaireId,
        etablissement: ctx.etablissement,
        livraison: ctx.etablissement.reglages.livraison,
        adresse: p.adresse,
        telephone: ctx.canal === "whatsapp" ? ctx.contact.telephone : (p.telephone_client ?? null),
        sousTotal: a.sousTotal,
        pretLe: a.creneau,
        maintenant,
      });
    } catch (erreur) {
      p.livraison_devis = null;
      await sauverPanier(supabase, ctx, maintenant);
      const retrait = ctx.etablissement.reglages.modes.includes("a_emporter");
      const adresseRefusee = erreur instanceof ErreurLivraison && erreur.livraisonImpossible;
      console.error("[restaurant] Devis de livraison impossible", { etablissement: ctx.etablissement.id, code: erreur instanceof ErreurLivraison ? erreur.code : erreur instanceof ErreurCourse ? "configuration" : null });
      return {
        succes: false,
        erreur:
          (adresseRefusee ? `La livraison n'est pas possible à cette adresse pour le moment (${(erreur as Error).message.replace(/[.\s]+$/, "")}).` : "Le tarif de livraison n'a pas pu être calculé.") +
          (retrait ? " Dis-le simplement au client et propose-lui de venir chercher sa commande (vente à emporter), ou une autre adresse." : " Dis-le simplement au client, propose une autre adresse ou de réessayer un peu plus tard."),
      };
    }
    a = analyserPanier(ctx, maintenant);
  }
  const montants = montantsPanier(ctx, a.frais);
  const prixOffert = montants.offres.produitOffert ? (ctx.menu.categories.flatMap((c) => c.produits).find((y) => y.id === montants.offres.produitOffert!.id)?.prix ?? 0) : 0;
  // Vente « après le récapitulatif » (29/12, façon Tasty Crousty) : un
  // message à part, juste AVANT le récapitulatif final, avec la photo du
  // plat, son nom et son prix et deux boutons « Ajouter ✓ » / « Non merci » ;
  // la réponse du client (AJOUTER:<ref> ou VENTE_NON) déclenche ensuite le
  // récapitulatif seul, avec « Je confirme » / « Modifier ». Avant (25/12),
  // la proposition était noyée dans le récapitulatif et son bouton
  // « Ajouter » prêtait à confusion.
  if (venteApres) {
    const prop = propositionVente(ctx.menu, p, ctx.etablissement.reglages.livraison, ventes.suggestion_generale);
    p.vente_additionnelle = prop.type === "aucune" ? "aucune" : couper(prop.texte, 300);
    p.vente_detail = { type: prop.type, ref_id: "ref" in prop ? (ctx.menu.categories.flatMap((c) => c.produits).find((y) => y.ref === prop.ref)?.id ?? ctx.menu.formules.find((f) => f.ref === prop.ref)?.id ?? null) : null, sous_total_avant: sousTotal(p.articles), articles_avant: p.articles.map((y) => y.id), menu_vu: p.vente_detail?.menu_vu };
    const texteProp = texteVenteApres(prop, ctx, pieces.langue);
    if (texteProp) {
      pieces.venteCeTour = true;
      const non = { id: "VENTE_NON", titre: pieces.langue === "en" ? "No thanks" : "Non merci" };
      const ref = "ref" in prop && prop.ref ? prop.ref : null;
      const boutons = ref ? [{ id: `AJOUTER:${ref}`, titre: pieces.langue === "en" ? "Add ✓" : "Ajouter ✓" }, non] : [{ id: "MENU", titre: b.menu }, non];
      const repli: Interactif = { type: "boutons", boutons };
      pieces.recap = texteProp;
      pieces.actions.push("vente");
      // La réponse écrite (« oui », « vas-y », « non merci ») est lue par le
      // serveur comme celle du bouton.
      pieces.etapePosee = "vente";
      pieces.interactif = ctx.interactifs ? ((ref ? await carteVente(supabase, ctx, ref, boutons, repli) : null) ?? repli) : null;
      await sauverPanier(supabase, ctx, maintenant);
      return { succes: true, vente_proposee: true, consigne: "La proposition part telle quelle avec ses boutons : n'écris rien d'autre, attends la réponse du client avant le récapitulatif." };
    }
  }
  const delaiBase = p.mode ? (p.mode === "sur_place" ? ctx.etablissement.reglages.preparation_minutes : delaiMinimalMinutes(p.mode, ctx.etablissement.reglages)) : 0;
  const recap = texteRecapitulatif(p, {
    devise,
    frais: a.frais,
    zoneOfferte: a.frais === 0,
    creneau: a.asap ? null : a.creneau,
    estimation: a.estimation,
    delaiMinutes: p.mode && (a.asap || (p.mode === "sur_place" && !a.creneau)) ? { min: delaiBase, max: delaiBase + ecartFourchette(delaiBase) } : null,
    economie: montants.offres.remise + prixOffert,
    paiementTexte: ctx.etablissement.reglages.paiement.lien_texte,
    maintenant,
    fuseau: ctx.creneaux.fuseau,
    langue: pieces.langue,
    etablissementNom: (ctx.candidats?.length ?? 0) > 1 ? ctx.etablissement.nom : null,
    adresseRetrait: ctx.adresseRetrait ?? null,
    telephone: ctx.canal !== "whatsapp" ? (p.telephone_client ?? null) : null,
    afficherNom: !!p.nom_client && p.nom_client !== ctx.contact.nom,
    fraisService: montants.fraisService,
    remises: montants.offres.remises,
    produitOffert: montants.offres.produitOffert,
    tutoiement: ctx.tutoiement,
    vente: null,
  });
  p.recap_empreinte = empreintePanier(p);
  p.recap_le = maintenant.toISOString();
  const boutonsRecap: Interactif | null = ctx.interactifs
    ? { type: "boutons", boutons: [{ id: "CONFIRMER", titre: b.confirmer }, { id: "MODIFIER", titre: b.modifier }] }
    : null;
  pieces.recap = recap;
  pieces.actions.push("recapitulatif");
  pieces.interactif = boutonsRecap;
  await sauverPanier(supabase, ctx, maintenant);
  return { succes: true, consigne: "Le récapitulatif complet part tel quel avec des boutons : n'écris rien d'autre, attends la confirmation du client." };
}

export async function executerOutilRestaurant(nom: string, argumentsJson: string, x: ContexteExecutionRestaurant): Promise<string> {
  const args = lireArgs(argumentsJson);
  const { ctx, pieces, maintenant, supabase } = x;
  const p = ctx.panier;
  const devise = ctx.etablissement.devise;
  const prix = (v: number) => formaterPrix(v, devise);
  if (args.langue === "en" || args.langue === "fr") pieces.langue = args.langue;
  const b = BOUTONS[pieces.langue];

  // Plusieurs établissements : rien n'est commandé avant le choix du client.
  const attenteChoix = !!ctx.candidats && ctx.candidats.length > 1 && !p.etablissement_choisi;
  if (attenteChoix && (nom === "gerer_panier" || nom === "valider_commande" || nom === "proposer_vente_additionnelle")) {
    return sortie({ succes: false, erreur: "Plusieurs restaurants : demande d'abord l'adresse ou la ville du client, puis appelle choisir_etablissement." });
  }

  const enPause = messagePauseRestaurant(ctx, maintenant, pieces.langue);
  if (enPause && ((nom === "gerer_panier" && args.action !== "voir") || nom === "valider_commande" || nom === "proposer_vente_additionnelle")) {
    return sortie({ succes: false, erreur: `Commandes en pause : rien n'est enregistré. Dis seulement : « ${enPause} »` });
  }

  switch (nom) {
    case "choisir_etablissement": {
      const candidats = ctx.candidats ?? [];
      const ref = texte(args.ref, 6).toUpperCase();
      if (ref) {
        const c = candidats.find((x) => x.ref === ref);
        if (!c) return sortie({ succes: false, erreur: `${ref} inconnu.` });
        if (c.id !== ctx.etablissement.id) {
          // Le contexte (menu, réglages) est celui d'un autre établissement :
          // le client choisit dans la liste pour recharger le bon menu.
          if (ctx.interactifs) pieces.interactif = listeEtablissements(classerParDistance([c], null), pieces.langue);
          return sortie({ succes: true, consigne: `Demande au client de toucher « ${c.nom} » dans la liste envoyée pour confirmer.` });
        }
        p.etablissement_choisi = true;
        await sauverPanier(supabase, ctx, maintenant);
        return sortie({ succes: true, etablissement: c.nom, consigne: "Restaurant choisi : continue la commande." });
      }
      const brut = texte(args.adresse, 200);
      let point: { latitude: number; longitude: number } | null = ctx.positionClient;
      if (!point && brut && (x.deps?.geocodage ?? geocodageDisponible())) {
        const g = await (x.deps?.geocoder ?? geocoderAdresse)(brut, { pays: paysEtablissement(ctx.origine, devise), langue: pieces.langue });
        if (g) point = { latitude: g.latitude, longitude: g.longitude };
      }
      const classes = classerParDistance(candidats, point);
      if (ctx.interactifs) pieces.interactif = listeEtablissements(classes, pieces.langue);
      return sortie({
        succes: true,
        restaurants: classes.map((c) => ({ ref: c.ref, nom: c.nom, adresse: c.adresse, distance_km: c.distance_km, details: c.resume })),
        consigne: point
          ? "Propose le plus proche (le premier) en une phrase et laisse le client choisir dans la liste."
          : "Adresse non localisée : présente les restaurants et laisse le client choisir dans la liste.",
      });
    }
    case "consulter_menu": {
      const menu = ctx.menu;
      if (menu.categories.length === 0 && menu.formules.length === 0) return sortie({ succes: false, erreur: "Aucun plat proposé à ce moment-là." });
      const avertissement = ctx.evaluation.ouvert ? null : `Commandes fermées maintenant : menu du prochain créneau (${ctx.evaluation.premier ? libelleCreneau(ctx.evaluation.premier, maintenant, ctx.creneaux.fuseau) : "—"}).`;
      const ref = texte(args.ref, 10);
      if (ref) {
        const prod = trouverProduit(menu, ref);
        const form = menu.formules.find((f) => f.ref.toUpperCase() === ref.toUpperCase());
        if (!prod && !form) return sortie({ succes: false, erreur: `${ref} introuvable ou indisponible maintenant.`, plus_disponible: menu.ruptures });
        if (ctx.interactifs) pieces.interactif = { type: "boutons", boutons: [{ id: `AJOUTER:${prod?.ref ?? form!.ref}`, titre: b.ajouter }, { id: "PANIER", titre: b.panier }, { id: "MENU", titre: b.menu }] };
        return sortie({ succes: true, avertissement, detail: prod ?? form });
      }
      const recherche = texte(args.recherche, 40);
      const categorie = texte(args.categorie, 60);
      if (categorie || recherche) {
        const n = normaliser(categorie || recherche);
        const plats = menu.categories.flatMap((c) =>
          c.produits.filter((pr) => (categorie ? normaliser(c.nom).includes(n) || n.includes(normaliser(c.nom)) : normaliser(`${pr.nom} ${pr.description ?? ""}`).includes(n)))
        );
        if (plats.length === 0) return sortie({ succes: false, erreur: "Rien ne correspond.", categories: menu.categories.map((c) => c.nom) });
        if (ctx.interactifs) {
          pieces.interactif = { type: "liste", bouton: b.plats, items: plats.slice(0, 10).map((pr) => ({ id: pr.ref, titre: pr.nom, description: couper([prix(pr.prix), pr.description].filter(Boolean).join(" · "), 72) })) };
          pieces.listeMenu = "plats";
        }
        return sortie({ succes: true, avertissement, plats, ...(plats.length > 10 ? { note: "Seuls les 10 premiers sont dans la liste WhatsApp : cite les autres en texte." } : {}) });
      }
      if (ctx.interactifs) {
        if (menu.categories.length > 1) pieces.interactif = { type: "liste", bouton: b.categories, items: menu.categories.slice(0, 10).map((c, i) => ({ id: `CAT:${i + 1}`, titre: c.nom, description: pieces.langue === "en" ? nombreEt(c.produits.length, "item") : nombreEt(c.produits.length, "plat") })) };
        else if (menu.categories.length === 1) pieces.interactif = { type: "liste", bouton: b.plats, items: menu.categories[0].produits.slice(0, 10).map((pr) => ({ id: pr.ref, titre: pr.nom, description: prix(pr.prix) })) };
        if (pieces.interactif) pieces.listeMenu = "accueil";
        // R1-d : menu WhatsApp (Flow) quand il est configuré pour ce numéro ;
        // la liste reste le repli.
        if (ctx.flowId && pieces.interactif && ctx.channelAccountId) {
          const jeton = await (x.deps?.creerSessionFlow ?? creerSessionFlow)(supabase, { gestionnaireId: ctx.gestionnaireId, channelAccountId: ctx.channelAccountId, conversationId: ctx.conversationId, contactId: ctx.contactId, etablissementId: ctx.etablissement.id }, maintenant);
          pieces.interactif = { type: "flow", flowId: ctx.flowId, jeton, bouton: pieces.langue === "en" ? "See the menu" : "Voir le menu", repli: pieces.interactif };
        }
      }
      const textMenu = texteMenuCompact(menu);
      return sortie({ succes: true, avertissement, ...(textMenu.length <= 6000 ? { menu: textMenu } : { categories: menu.categories.map((c) => ({ nom: c.nom, plats: c.produits.length })), formules: menu.formules.map((f) => `${f.ref} ${f.nom} ${prix(f.prix)}`) }) });
    }

    case "gerer_panier": {
      const action = args.action;
      const changer = () => {
        p.recap_empreinte = null;
        p.recap_le = null;
      };
      if (action === "voir") {
        noterAction(pieces, ctx, maintenant, "voir");
        if (ctx.interactifs && p.articles.length) pieces.interactif = { type: "boutons", boutons: [{ id: "VALIDER", titre: b.valider }, { id: "MENU", titre: b.autre }] };
        return sortie({ succes: true, panier: etatPanier(ctx, maintenant) });
      }
      if (action === "ajouter") {
        // Un ou plusieurs articles en un seul appel (« 2 Burger Royal et 1
        // Coca ») : les articles valides sont ajoutés, les autres expliqués.
        const demandes: DemandeArticle[] = Array.isArray(args.articles) && args.articles.length > 0 ? (args.articles as unknown[]).slice(0, 10).map((v) => (v && typeof v === "object" ? (v as DemandeArticle) : {})) : [args];
        const ajoutes: string[] = [];
        const erreurs: string[] = [];
        const dejaAjoutes: string[] = [];
        // Quantité 1 par défaut : une quantité plus grande exige un nombre
        // écrit par le client dans son message.
        const explicite = ctx.dernierMessage == null ? true : quantiteExplicite(ctx.dernierMessage);
        const vus = ctx.ajoutsMessage ?? (ctx.ajoutsMessage = []);
        for (const d of demandes) {
          if (p.articles.length >= LIMITES_COMMANDE.articles) {
            erreurs.push("Panier plein (30 lignes).");
            break;
          }
          const ref = typeof d.ref === "string" ? d.ref.trim().toUpperCase() : "";
          // Même plat déjà ajouté pour ce message (choix de liste appliqué par
          // le serveur, ou appel précédent) : pas de second ajout.
          if (ref && vus.includes(ref) && !explicite) {
            dejaAjoutes.push(ref);
            continue;
          }
          const demande = !explicite && Number(d.quantite) > 1 ? { ...d, quantite: 1 } : d;
          const r = construireArticle(ctx.menu, demande);
          if ("erreur" in r) erreurs.push(r.erreur);
          else {
            ajouterArticle(p.articles, r.article);
            ajoutes.push(ligneArticle(r.article, devise));
            if (ref) vus.push(ref);
          }
        }
        if (ajoutes.length === 0 && dejaAjoutes.length > 0) {
          noterAction(pieces, ctx, maintenant, "ajouter");
          if (ctx.interactifs) pieces.interactif = boutonsApresAjout(pieces.langue);
          return sortie({ succes: true, deja_ajoute: dejaAjoutes, consigne: "Ce plat est déjà dans le panier pour ce message (choix de la liste) : ne l'ajoute pas une seconde fois.", panier: etatPanier(ctx, maintenant) });
        }
        if (ajoutes.length === 0) return sortie({ succes: false, erreur: erreurs.join(" "), plus_disponible: ctx.menu.ruptures });
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        noterAction(pieces, ctx, maintenant, "ajouter");
        if (ctx.interactifs) pieces.interactif = boutonsApresAjout(pieces.langue);
        return sortie({ succes: true, ajoutes, ...(erreurs.length ? { non_ajoutes: erreurs } : {}), ...(dejaAjoutes.length ? { deja_ajoute: dejaAjoutes } : {}), panier: etatPanier(ctx, maintenant) });
      }
      if (action === "modifier" || action === "retirer") {
        const i = Number(args.ligne) - 1;
        const a = p.articles[i];
        if (!a) return sortie({ succes: false, erreur: "Numéro de ligne inconnu.", panier: etatPanier(ctx, maintenant) });
        if (action === "retirer") p.articles.splice(i, 1);
        else {
          if (args.quantite !== undefined) a.quantite = Math.min(LIMITES_COMMANDE.quantite, Math.max(1, Number(args.quantite) || 1));
          if (args.remarque !== undefined) a.remarque = texte(args.remarque, LIMITES_COMMANDE.remarque) || null;
          if (Array.isArray(args.options) && a.type === "produit") {
            const prod = ctx.menu.categories.flatMap((c) => c.produits).find((x) => x.id === a.ref_id);
            if (!prod) return sortie({ succes: false, erreur: "Ce plat n'est plus disponible : retire la ligne." });
            const o = choisirOptions(prod, args.options.filter((c): c is string => typeof c === "string"));
            if ("erreur" in o) return sortie({ succes: false, erreur: o.erreur });
            a.options = o.options;
            a.prix_unitaire = prod.prix + o.options.reduce((s, x) => s + x.prix, 0);
          }
        }
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        noterAction(pieces, ctx, maintenant, action);
        if (ctx.interactifs && p.articles.length) pieces.interactif = boutonsApresAjout(pieces.langue);
        return sortie({ succes: true, panier: etatPanier(ctx, maintenant) });
      }
      if (action === "vider") {
        p.articles = [];
        p.vente_additionnelle = null;
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        noterAction(pieces, ctx, maintenant, "vider");
        return sortie({ succes: true, panier: etatPanier(ctx, maintenant) });
      }
      if (action === "preciser") {
        const r = ctx.etablissement.reglages;
        const erreurs: string[] = [];
        if (typeof args.mode === "string") {
          if (!r.modes.includes(args.mode as ModeCommande)) erreurs.push(`Mode non proposé. Modes : ${r.modes.map(libelleMode).join(", ")}.`);
          else if (p.mode !== args.mode) {
            p.mode = args.mode as ModeCommande;
            p.creneau = null;
            if (p.mode !== "livraison") p.adresse = null;
            if (p.mode !== "sur_place") p.table_nom = null;
            if (p.paiement && !paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison)).includes(p.paiement)) p.paiement = null;
          }
        }
        const table = texte(args.table, 30);
        if (table) {
          const connue = ctx.tables.find((t) => normaliser(t) === normaliser(table));
          p.table_nom = connue ?? table;
          if (!p.mode && r.modes.includes("sur_place")) p.mode = "sur_place";
        }
        if (typeof args.creneau === "string") {
          if (!p.mode || p.mode === "sur_place") erreurs.push("Le créneau concerne la vente à emporter ou la livraison : précise d'abord le mode.");
          else {
            const c = resoudreCreneau(ctx, args.creneau, p.mode, maintenant);
            if ("erreur" in c) erreurs.push(c.erreur);
            else p.creneau = c.creneau;
          }
        }
        // « 6 rue de la pomme 31000 Toulouse » : code postal et ville lus
        // par le serveur dans l'adresse.
        let brutAdresse = texte(args.adresse, 200);
        // « 75018 Paris » ou « Paris » après une adresse introuvable :
        // complète la rue déjà écrite.
        const complement = !!brutAdresse && !!p.adresse?.texte && estComplementAdresse(brutAdresse) ? separerAdresse(`${p.adresse.texte} ${brutAdresse}`) : null;
        const villeSeule = complement && !complement.code_postal ? brutAdresse : "";
        if (complement) brutAdresse = "";
        const lue = brutAdresse ? separerAdresse(brutAdresse) : null;
        const adresse = lue?.texte ?? "";
        const quartier = texte(args.quartier, 60);
        const code = texte(args.code_postal, 10) || lue?.code_postal || complement?.code_postal || "";
        const ville = texte(args.ville, 60) || lue?.ville || complement?.ville || villeSeule || "";
        if (adresse) {
          // Nouvelle rue : rien n'est repris de l'adresse précédente (ni code
          // postal, ni ville, ni position), qui fausserait la recherche (test
          // réel du 29/12 : « 7 rue de la pomme, 31000 Paris »).
          p.adresse = { texte: adresse, quartier: quartier || null, code_postal: code || null, ville: ville || null, latitude: null, longitude: null, zone: null };
        } else if (quartier || code || ville) {
          p.adresse = {
            texte: p.adresse?.texte || ctx.positionClient?.adresse || null,
            quartier: quartier || p.adresse?.quartier || null,
            code_postal: code || (ville ? null : p.adresse?.code_postal) || null,
            ville: ville || (code ? null : p.adresse?.ville) || null,
            latitude: null,
            longitude: null,
            zone: null,
          };
        } else if (p.mode === "livraison" && ctx.positionClient && p.adresse && p.adresse.latitude == null && !p.adresse.introuvable) {
          p.adresse = { ...p.adresse, latitude: ctx.positionClient.latitude, longitude: ctx.positionClient.longitude };
        }
        // R1-d : adresse saisie (sans position partagée) géocodée par le
        // serveur, puis confirmée par le client sur une carte avant le calcul
        // des frais. Position partagée : déjà exacte, rien à confirmer.
        const habituelle = ctx.contact.memoire?.adresse;
        if (p.adresse && !adresse && !code && !ville && !quartier && ctx.positionClient && p.adresse.latitude === ctx.positionClient.latitude) p.adresse.confirmee = true;
        // Adresse identique à l'adresse habituelle (déjà confirmée sur la
        // carte lors d'une commande précédente) : pas de nouvelle carte.
        else if (p.adresse && habituelle && memeAdresse(p.adresse, habituelle)) {
          p.adresse = { ...p.adresse, code_postal: p.adresse.code_postal ?? habituelle.code_postal, ville: p.adresse.ville ?? habituelle.ville ?? null, quartier: p.adresse.quartier ?? habituelle.quartier, latitude: habituelle.latitude ?? p.adresse.latitude, longitude: habituelle.longitude ?? p.adresse.longitude, confirmee: true };
        } else if (p.adresse && (adresse || code || ville) && (p.mode === "livraison" || p.mode === null) && (x.deps?.geocodage ?? geocodageDisponible())) {
          // Recherche contrôlée : rue différente de celle écrite ou résultat
          // peu sûr → refusé, le client précise la ville ou le code postal.
          const v = await geocoderAdresseVerifiee(adresseComplete(p.adresse), { pays: paysEtablissement(ctx.origine, devise), langue: pieces.langue, geocoder: x.deps?.geocoder });
          if ("refus" in v && v.refus !== "introuvable") {
            p.adresse = { ...p.adresse, latitude: null, longitude: null, confirmee: null, introuvable: v.refus };
          } else if ("ok" in v) {
            const g = v.ok;
            p.adresse = adresseGeocodee(p.adresse, g);
            pieces.localisation = { latitude: g.latitude, longitude: g.longitude, label: pieces.langue === "en" ? "Delivery address" : "Adresse de livraison", adresse: g.adresse };
            if (ctx.interactifs) pieces.interactif = { type: "boutons", boutons: [{ id: "ADRESSE_OK", titre: pieces.langue === "en" ? "That's right" : "C'est bien ça" }, { id: "ADRESSE_KO", titre: pieces.langue === "en" ? "Change it" : "Corriger" }] };
          } else {
            p.adresse = { ...p.adresse, confirmee: null };
          }
        }
        const telephone = texte(args.telephone, 30);
        if (telephone) {
          const t = normaliserTelephone(telephone);
          if (t) p.telephone_client = t;
          else erreurs.push("Numéro de téléphone invalide : demande-le au format international (ex. +33 6 12 34 56 78).");
        }
        if (p.adresse && p.mode === "livraison" && (fraisAuTarifPrestataire(r.livraison) || p.adresse.introuvable)) {
          p.adresse.zone = null;
          if (p.adresse.introuvable) erreurs.push("Adresse introuvable telle qu'écrite : demande au client la ville ou le code postal (le serveur pose la question).");
        } else if (p.adresse && p.mode === "livraison") {
          const z = zonePour(p.adresse, r.livraison.zones, ctx.origine);
          p.adresse.zone = "zone" in z ? z.zone.nom : null;
          const info = !("zone" in z) && z.erreur === "hors_zone" ? infoZoneManquante(p.adresse, r.livraison.zones) : null;
          if (!("zone" in z))
            erreurs.push(
              z.erreur === "position_requise"
                ? "Adresse enregistrée. Pour vérifier la distance, demande au client de partager sa localisation WhatsApp."
                : info === "code_postal"
                  ? "Adresse enregistrée, mais sans code postal : demande le code postal, puis appelle preciser avec code_postal (le serveur vérifiera la zone et les frais)."
                  : info === "quartier"
                    ? "Adresse enregistrée, mais sans quartier : demande le quartier, puis appelle preciser avec quartier."
                    : "Cette adresse est hors de nos zones de livraison : propose la vente à emporter si elle est proposée."
            );
        }
        if (typeof args.paiement === "string") {
          const possibles = paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison));
          if (!possibles.includes(args.paiement as ModePaiement)) erreurs.push(`Paiement non accepté pour ce mode. Possibles : ${possibles.map(libellePaiement).join(", ")}.`);
          else p.paiement = args.paiement as ModePaiement;
        }
        const possibles = paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison));
        if (p.mode && !p.paiement && possibles.length === 1) p.paiement = possibles[0];
        const nomClient = texte(args.nom_client, 80);
        if (nomClient) {
          p.nom_client = nomClient;
          // Prénom donné par le client : gardé sur sa fiche (mémoire client).
          const nom = nomDepuisReponse(nomClient) ?? nomClient;
          if (ctx.contactId && nom !== ctx.contact.nom) ctx.contact.nom = (await nommerContact(supabase, ctx.gestionnaireId, ctx.contactId, nom, "client").catch(() => null)) ?? ctx.contact.nom;
        }
        const codePromo = texte(args.code_promo, 30);
        if (codePromo) {
          const o = offresPanier(ctx, codePromo);
          if (o.erreurCode) erreurs.push(o.erreurCode);
          else p.code_promo = codePromo.toUpperCase().replace(/\s+/g, "");
        }
        if (typeof args.remarque_commande === "string") p.remarque = texte(args.remarque_commande, 300) || null;
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        // Ce qui a été réellement enregistré autorise l'annonce correspondante.
        if (p.mode && typeof args.mode === "string" && p.mode === args.mode) noterAction(pieces, ctx, maintenant, "mode");
        if (table && p.table_nom) noterAction(pieces, ctx, maintenant, "table", "mode");
        if (typeof args.creneau === "string" && p.creneau) noterAction(pieces, ctx, maintenant, "creneau");
        if ((adresse || quartier || code || ville) && p.adresse) noterAction(pieces, ctx, maintenant, "adresse");
        if (p.paiement && typeof args.paiement === "string" && p.paiement === args.paiement) noterAction(pieces, ctx, maintenant, "paiement");
        noterAction(pieces, ctx, maintenant);
        return sortie({ succes: erreurs.length === 0, ...(erreurs.length ? { erreurs } : {}), panier: etatPanier(ctx, maintenant), ...(p.paiement === "lien" ? { paiement: r.paiement.lien_texte } : {}) });
      }
      if (action === "recapitulatif") return sortie(await faireRecapitulatif(x, false));
      return sortie({ succes: false, erreur: "Action inconnue." });
    }

    case "noter_preference": {
      const t = texte(args.texte, 120);
      if (!t || !ctx.contactId) return sortie({ succes: false, erreur: "Préférence vide." });
      const type = args.type === "allergie" ? "allergie" : "preference";
      const memoire = await ajouterPreferencesContact(supabase, ctx.gestionnaireId, ctx.contactId, [{ texte: t, type }], maintenant);
      ctx.contact.memoire = memoire;
      return sortie({ succes: true, consigne: "Préférence gardée pour les prochaines commandes. Si elle concerne un plat du panier, ajoute-la aussi en remarque de la ligne." });
    }

    case "proposer_vente_additionnelle": {
      if (p.articles.length === 0) return sortie({ succes: false, erreur: "Panier vide." });
      if (p.vente_additionnelle !== null) return sortie({ succes: true, deja_faite: true, consigne: "Une proposition a déjà été faite pour cette commande : n'en fais pas d'autre." });
      const prop = propositionVente(ctx.menu, p, ctx.etablissement.reglages.livraison);
      p.vente_additionnelle = prop.type === "aucune" ? "aucune" : couper(prop.texte, 300);
      p.vente_detail = { type: prop.type, ref_id: "ref" in prop ? (ctx.menu.categories.flatMap((c) => c.produits).find((x) => x.ref === prop.ref)?.id ?? ctx.menu.formules.find((f) => f.ref === prop.ref)?.id ?? null) : null, sous_total_avant: sousTotal(p.articles), articles_avant: p.articles.map((a) => a.id), menu_vu: p.vente_detail?.menu_vu };
      pieces.venteCeTour = true;
      await sauverPanier(supabase, ctx, maintenant);
      if (prop.type !== "aucune" && "ref" in prop && ctx.interactifs) {
        const boutons = { type: "boutons" as const, boutons: [{ id: `AJOUTER:${prop.ref}`, titre: b.ajouter }, { id: "VENTE_NON", titre: pieces.langue === "en" ? "No thanks" : "Non merci" }] };
        pieces.interactif = (await carrouselVente(supabase, ctx, prop.ref, pieces.langue, boutons)) ?? boutons;
      }
      return sortie({ succes: true, proposition: prop });
    }

    case "valider_commande": {
      if (args.confirmation_client !== true) return sortie({ succes: false, erreur: "Envoie d'abord le récapitulatif et attends la confirmation explicite du client." });
      if (pieces.validee) return sortie({ succes: true, numero: pieces.commande?.numero });
      if (!p.recap_le || !p.recap_empreinte || p.recap_empreinte !== empreintePanier(p)) {
        // Le client confirme sans récapitulatif valide : le serveur l'envoie
        // lui-même et attend la confirmation (rien n'est enregistré).
        const r = await faireRecapitulatif(x, true);
        if (r.succes) return sortie({ succes: false, recap_envoye: true, consigne: "Le serveur vient d'envoyer le récapitulatif complet au client : n'écris rien d'autre, attends sa confirmation." });
        return sortie({ ...r, succes: false, erreur: "Récapitulatif impossible : il manque des informations. Demande-les au client (une question à la fois), sans écrire de récapitulatif." });
      }
      if (!pieces.validationDirecte && (!ctx.dernierEntrantLe || new Date(ctx.dernierEntrantLe).getTime() <= new Date(p.recap_le).getTime())) {
        return sortie({ succes: false, erreur: "Le client n'a pas encore répondu au récapitulatif : attends sa confirmation." });
      }
      const a = analyserPanier(ctx, maintenant);
      if (a.manquant.length) return sortie({ succes: false, erreur: "Le panier n'est plus complet.", a_completer: a.manquant });
      if (p.mode !== "sur_place" && p.creneau && p.creneau !== "asap") {
        const refus = verifierCreneau(ctx.etablissement, ctx.creneaux, maintenant, p.mode!, new Date(p.creneau));
        if (refus) return sortie({ succes: false, erreur: "Ce créneau n'est plus disponible : propose le suivant et refais le récapitulatif." });
      }
      try {
        const r = ctx.etablissement.reglages;
        const [{ data: contactLigne }, { count: humains }] = await Promise.all([
          supabase.from("contacts").select("email").eq("id", ctx.contactId).eq("gestionnaire_id", ctx.gestionnaireId).maybeSingle(),
          // Statistiques : un message de l'équipe dans la conversation depuis
          // le début du panier = commande traitée avec intervention humaine.
          supabase
            .from("messages")
            .select("id", { count: "exact", head: true })
            .eq("conversation_id", ctx.conversationId)
            .eq("auteur", "humain")
            .gte("created_at", new Date(maintenant.getTime() - EXPIRATION_PANIER_MS - 3600_000).toISOString()),
        ]);
        const email = (contactLigne as { email: string | null } | null)?.email ?? null;
        const commande = await (x.deps?.creer ?? creerCommande)(supabase, {
          gestionnaireId: ctx.gestionnaireId,
          etablissement: ctx.etablissement,
          conversation: { id: ctx.conversationId, canal: ctx.canal as never, contact_id: ctx.contactId },
          contact: ctx.contact,
          articles: p.articles,
          mode: p.mode!,
          table_nom: p.table_nom,
          // Dès que possible : pas d'heure choisie enregistrée (l'écran
          // Commandes et la caisse affichent « Dès que possible »).
          creneau: a.asap ? null : a.creneau,
          adresse: p.adresse,
          paiement: p.paiement!,
          nom_client: p.nom_client,
          remarque: p.remarque,
          frais: a.frais,
          ...(() => {
            const m = montantsPanier(ctx, a.frais);
            return { fraisService: m.fraisService, remises: m.offres.remises, produitOffert: m.offres.produitOffert };
          })(),
          telephone: p.telephone_client ?? null,
          devisLivraison: fraisAuTarifPrestataire(r.livraison) ? (a.devis ?? null) : null,
          venteAdditionnelle: resultatVente(p.vente_detail, p.articles, p.mode, r.livraison.seuil_gratuit, !!p.vente_detail?.menu_vu),
          interventionHumaine: typeof humains === "number" ? humains > 0 : null,
          email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
        });
        // Mémoire client : la dernière adresse de livraison confirmée devient
        // l'adresse habituelle du contact.
        if (p.mode === "livraison" && p.adresse?.texte && p.adresse.confirmee !== false && ctx.contactId) {
          await enregistrerAdresseHabituelle(supabase, ctx.gestionnaireId, ctx.contactId, p.adresse, maintenant).catch(() => undefined);
        }
        // R4 : commande issue d'une relance reçue dans les 7 jours.
        await attribuerRelance(supabase, { id: commande.id, gestionnaire_id: ctx.gestionnaireId, etablissement_id: ctx.etablissement.id, contact_id: ctx.contactId }, maintenant);
        await sauverPanier(supabase, ctx, maintenant, "valide");
        pieces.validee = true;
        pieces.commande = { numero: numeroCourt(commande.numero), total: prix(commande.total) };
        pieces.interactif = null;
        const lp = commande.lien_paiement;
        if (commande.lien_en_attente) {
          pieces.lienEnAttente = true;
          pieces.paiementObligatoire = true;
          await alerterLienPaiementImpossible(supabase, { gestionnaireId: ctx.gestionnaireId, etablissementId: ctx.etablissement.id, etablissementNom: ctx.etablissement.nom, conversationId: ctx.conversationId, raison: commande.lien_en_attente.raison }, maintenant).catch((e) =>
            console.error("[restaurant] Alerte lien de paiement non envoyée", { erreur: (e as Error)?.name })
          );
          return sortie({ succes: true, numero: numeroCourt(commande.numero), total: prix(commande.total), consigne: "La commande est enregistrée mais le lien de paiement n'a pas pu être créé : le serveur envoie lui-même le message au client et réessaie automatiquement. N'écris rien d'autre." });
        }
        pieces.paiementObligatoire = !!lp?.obligatoire;
        pieces.paiementId = lp?.id ?? null;
        // Bouton « Payer » : page de paiement AkilAI (code court à la fin du lien).
        pieces.paiementLien = lp?.code && lp.url.endsWith(`/${lp.code}`) ? { url: lp.url, chemin: lp.code } : null;
        if (lp) pieces.lienPaiement = texteLienPaiement({ url: lp.url, montant: prix(commande.total), minutes: lp.minutes, obligatoire: lp.obligatoire, test: lp.test, langue: pieces.langue });
        return sortie({
          succes: true,
          numero: numeroCourt(commande.numero),
          total: prix(commande.total),
          consigne: lp
            ? `Remercie le client et donne le numéro. Le lien de paiement ${lp.fournisseur} est ajouté automatiquement à la fin de ton message : ne l'écris pas et n'invente aucun lien.` +
              (lp.obligatoire ? " Dis, à la première personne, que tu lances la commande dès que le paiement est confirmé." : " Dis, à la première personne, que tu confirmes la commande très vite (le client recevra un message à l'acceptation).")
            : "Remercie le client, donne le numéro et dis, à la première personne, que tu confirmes la commande très vite (il recevra un message à l'acceptation)." + (p.paiement === "lien" ? ` Rappelle le paiement : ${r.paiement.lien_texte}.` : ""),
        });
      } catch (erreur) {
        if (erreur instanceof ErreurLienPaiement) {
          pieces.paiementIndisponible = true;
          await alerterLienPaiementImpossible(supabase, { gestionnaireId: ctx.gestionnaireId, etablissementId: ctx.etablissement.id, etablissementNom: ctx.etablissement.nom, conversationId: ctx.conversationId, raison: erreur.raison }, maintenant).catch((e) =>
            console.error("[restaurant] Alerte lien de paiement non envoyée", { erreur: (e as Error)?.name })
          );
          const autres = paiementsPossibles(p.mode, ctx.etablissement.reglages.paiement, false, parPrestataire(ctx.etablissement.reglages.livraison));
          return sortie({
            succes: false,
            erreur:
              autres.length > 0
                ? `Le paiement en ligne est momentanément indisponible et la commande n'est pas enregistrée. Propose au client un autre moyen accepté (${autres.map(libellePaiement).join(", ")}), refais le récapitulatif, puis attends sa confirmation.`
                : "Le paiement en ligne est momentanément indisponible et la commande n'est pas enregistrée. Excuse-toi et propose au client de réessayer dans quelques minutes (son panier est gardé). Ne promets aucun retour.",
            ...(autres.length > 0 ? { paiements_possibles: autres } : {}),
          });
        }
        console.error("[restaurant] Commande non enregistrée", { conversation: ctx.conversationId, erreur: (erreur as Error)?.name });
        pieces.paiementIndisponible = true;
        return sortie({ succes: false, erreur: "La commande n'a pas pu être enregistrée (problème technique). Le serveur répond lui-même au client : n'écris rien d'autre et ne promets aucun retour." });
      }
    }
    default:
      return sortie({ succes: false, erreur: "Outil inconnu." });
  }
}

// --- Garde-fous sur le texte de l'IA ----------------------------------------------

// Note une action réussie du panier (et les frais quand ils sont connus).
function noterAction(pieces: PiecesRestaurant, ctx: ContexteRestaurant, maintenant: Date, ...actions: string[]) {
  for (const a of actions) if (!pieces.actions.includes(a)) pieces.actions.push(a);
  if (ctx.panier.mode === "livraison" && !pieces.actions.includes("frais")) {
    const an = analyserPanier(ctx, maintenant);
    if (an.zone || an.devis) pieces.actions.push("frais");
  }
}

// Zones par code postal ou par quartier : l'adresse ne les nomme pas
// (information manquante, pas une adresse hors zone).
export function infoZoneManquante(adresse: { texte: string | null; quartier: string | null; code_postal: string | null }, zones: ZoneLivraison[]): "code_postal" | "quartier" | null {
  const types = new Set(zones.map((z) => z.type));
  if (types.has("rayon")) return null;
  const code = adresse.code_postal?.trim() || /\b\d{5}\b/.exec(adresse.texte ?? "")?.[0];
  if (types.has("codes_postaux") && !code) return "code_postal";
  if (types.has("quartiers") && !types.has("codes_postaux") && !adresse.quartier?.trim()) return "quartier";
  return null;
}

// Question d'adresse adaptée aux zones de livraison réglées : code postal,
// quartier ou adresse complète (rayon : position WhatsApp).
export function questionAdresse(livraison: ReglagesCommande["livraison"], canal: string, tutoiement = false): { consigne: string; question: string } {
  const r = questionAdresseVous(livraison, canal);
  return tutoiement ? { ...r, question: auTutoiement(r.question) } : r;
}

// Passe une question du serveur au tutoiement (phrases connues seulement).
export function auTutoiement(t: string): string {
  return t
    .replace(/Pouvez-vous m'indiquer/g, "Peux-tu m'indiquer")
    .replace(/Pouvez-vous partager votre localisation/g, "Peux-tu partager ta localisation")
    .replace(/Que souhaitez-vous commander \?/g, "Qu'est-ce que tu veux commander ?")
    .replace(/Souhaitez-vous votre commande/g, "Tu veux ta commande")
    .replace(/Souhaitez-vous/g, "Tu préfères")
    .replace(/Comment souhaitez-vous payer/g, "Comment veux-tu payer")
    .replace(/Pour quelle heure souhaitez-vous votre commande/g, "Pour quelle heure veux-tu ta commande")
    .replace(/Vous pouvez aussi venir chercher votre commande/g, "Tu peux aussi venir chercher ta commande")
    .replace(/Vous pouvez aussi partager votre localisation/g, "Tu peux aussi partager ta localisation")
    .replace(/Vous pouvez écrire votre commande/g, "Tu peux écrire ta commande")
    .replace(/Quelle est votre adresse/g, "Quelle est ton adresse")
    .replace(/vérifier que je livre chez vous/g, "vérifier que je livre chez toi");
}

function questionAdresseVous(livraison: ReglagesCommande["livraison"], canal: string): { consigne: string; question: string } {
  if (fraisAuTarifPrestataire(livraison)) {
    return { consigne: "adresse complète : numéro, rue, code postal et ville", question: "Quelle est l'adresse de livraison complète (numéro, rue, code postal et ville) ?" };
  }
  const types = new Set(livraison.zones.map((z) => z.type));
  const parties: string[] = [];
  if (types.has("codes_postaux")) parties.push("l'adresse complète avec le code postal");
  if (types.has("quartiers")) parties.push("le quartier et l'adresse précise");
  if (types.has("rayon")) parties.push(canal === "whatsapp" ? "l'adresse complète et le partage de sa localisation WhatsApp (pour vérifier la distance)" : "l'adresse complète");
  if (parties.length === 0) parties.push("l'adresse complète");
  const consigne = parties.join(", ou ");
  const question =
    types.size === 1 && types.has("codes_postaux")
      ? "Quelle est votre adresse de livraison complète, avec le code postal ?"
      : types.size === 1 && types.has("quartiers")
        ? "Dans quel quartier faut-il livrer, et à quelle adresse précise ?"
        : types.size === 1 && types.has("rayon")
          ? canal === "whatsapp"
            ? "Quelle est votre adresse de livraison complète ? Vous pouvez aussi partager votre localisation WhatsApp."
            : "Quelle est votre adresse de livraison complète ?"
          : `Pour la livraison, pouvez-vous m'indiquer ${consigne} ?`;
  return { consigne, question };
}

// --- Étapes de la commande -----------------------------------------------------------
// Une seule source pour la suite du parcours : la prochaine étape est
// calculée d'après l'état du panier (articles → mode → adresse →
// confirmation de l'adresse → téléphone, minimum → créneau → paiement →
// récapitulatif → confirmation). Elle sert après chaque bouton, chaque outil
// et chaque réponse de l'IA. Trois formes : la question, le rappel (« Il me
// manque juste… ») et l'explication simple (client qui ne comprend pas).
export type EtapeCommande =
  | "articles"
  | "mode"
  | "adresse"
  | "code_postal"
  | "quartier"
  | "hors_zone"
  | "adresse_habituelle"
  | "position"
  | "confirmation_adresse"
  | "telephone"
  | "minimum"
  | "creneau"
  | "sur_place_ferme"
  | "paiement"
  | "nom"
  | "recapitulatif"
  | "confirmation";
// Étape attendue gardée au panier : une étape de la commande, ou la vente
// additionnelle proposée par le serveur.
export type EtapeAttendue = EtapeCommande | "vente";
export const ETAPES_ATTENDUES: readonly EtapeAttendue[] = [
  "articles", "mode", "adresse_habituelle", "nom", "adresse", "code_postal", "quartier", "hors_zone", "position", "confirmation_adresse", "telephone", "minimum", "creneau", "sur_place_ferme", "paiement", "recapitulatif", "confirmation", "vente",
];
// Une étape posée il y a plus de 30 min n'est plus attendue.
export const ETAPE_VALIDITE_MS = 30 * 60_000;

export type QuestionEtape = {
  etape: EtapeCommande;
  texte: string;
  rappel: string;
  explication: string;
  interactif: Interactif | null;
  localisation: PiecesRestaurant["localisation"];
};

function ton(ctx: ContexteRestaurant, langue: Langue) {
  const tu = !!ctx.tutoiement;
  return (formeTu: string, formeVous: string, formeEn: string) => (langue === "en" ? formeEn : tu ? formeTu : formeVous);
}

function listeOu(mots: string[], langue: Langue) {
  if (mots.length <= 1) return mots[0] ?? "";
  return `${mots.slice(0, -1).join(", ")} ${langue === "en" ? "or" : "ou"} ${mots[mots.length - 1]}`;
}

// « Tu veux te faire livrer ou passer récupérer ? » selon les modes de
// l'établissement.
export function questionMode(modes: readonly ModeCommande[], tu: boolean, langue: Langue): string {
  if (langue === "en") {
    const en: Record<ModeCommande, string> = { livraison: "delivery", a_emporter: "pick-up", sur_place: "dine in" };
    return `Would you like ${listeOu(modes.map((m) => en[m]), langue)}?`;
  }
  const verbes: Record<ModeCommande, string> = { livraison: tu ? "te faire livrer" : "être livré", a_emporter: "passer récupérer", sur_place: "manger sur place" };
  return `${tu ? "Tu veux" : "Souhaitez-vous"} ${listeOu(modes.map((m) => verbes[m]), langue)} ?`;
}

// Adresse de livraison habituelle (mémoire client) proposée au début de la
// commande : livraison proposée, dernière commande livrée (ou aucune) et
// adresse toujours desservie.
export function adresseHabituelleProposee(ctx: ContexteRestaurant, maintenant: Date): string | null {
  const h = ctx.contact.memoire?.adresse;
  const r = ctx.etablissement.reglages;
  if (!h?.texte || !r.modes.includes("livraison") || ctx.panier.adresse_habituelle_refusee) return null;
  if (ctx.derniereCommande && ctx.derniereCommande.mode !== "livraison") return null;
  const essai: Panier = JSON.parse(JSON.stringify(ctx.panier));
  appliquerChoix("ADRESSE_HABITUELLE", essai, ctx.etablissement, ctx.menu, ctx.contact.memoire);
  const a = analyserPanier({ ...ctx, panier: essai }, maintenant);
  if (a.manquant.some((m) => /^(l'adresse|le code postal|le quartier|une adresse|la position)/.test(m))) return null;
  return h.texte;
}

export function prochaineEtape(ctx: ContexteRestaurant, maintenant: Date, langue: Langue = "fr"): QuestionEtape {
  const p = ctx.panier;
  const r = ctx.etablissement.reglages;
  const a = analyserPanier(ctx, maintenant);
  const T = ton(ctx, langue);
  const en = langue === "en";
  const b = BOUTONS[langue];
  const q = (etape: EtapeCommande, texte: string, rappel: string, explication: string, interactif: Interactif | null = null, localisation: PiecesRestaurant["localisation"] = null): QuestionEtape => ({
    etape,
    texte,
    rappel,
    explication,
    interactif: ctx.interactifs ? interactif : null,
    localisation,
  });
  const boutons = (liste: { id: string; titre: string }[]): Interactif | null => (liste.length ? { type: "boutons", boutons: liste.slice(0, 3) } : null);
  const manque = (debut: string) => a.manquant.some((m) => m.startsWith(debut));
  const retrait = r.modes.includes("a_emporter");
  const boutonRetrait = retrait ? [{ id: "MODE:a_emporter", titre: en ? "Pick up" : "À emporter" }] : [];

  // Ordre fixe : livraison, à emporter, sur place.
  const modesOrdonnes = (["livraison", "a_emporter", "sur_place"] as ModeCommande[]).filter((m) => r.modes.includes(m));
  const boutonsModes = boutons(modesOrdonnes.map((m) => ({ id: `MODE:${m}`, titre: libelleMode(m) })));
  if (!p.mode) {
    // Client déjà livré (adresse de la mémoire, desservie) : « Je te livre
    // au 6 rue de la Pomme comme d'habitude, ou tu passes la récupérer ? ».
    const habituelle = adresseHabituelleProposee(ctx, maintenant);
    if (habituelle) {
      const au = /^\d/.test(habituelle) ? `au ${habituelle}` : `à l'adresse ${habituelle}`;
      const autres = modesOrdonnes.filter((m) => m !== "livraison");
      const liste = autres.length
        ? [{ id: "ADRESSE_HABITUELLE", titre: en ? "Delivery" : "Livraison" }, ...autres.map((m) => ({ id: `MODE:${m}`, titre: libelleMode(m) }))]
        : [{ id: "ADRESSE_HABITUELLE", titre: en ? "Yes" : "Oui" }, { id: "ADRESSE_AUTRE", titre: en ? "Other address" : "Autre adresse" }];
      const ouRetrait = r.modes.includes("a_emporter");
      return q(
        "mode",
        T(`Je te livre ${au} comme d'habitude${ouRetrait ? ", ou tu passes la récupérer" : ""} ?`, `Je vous livre ${au} comme d'habitude${ouRetrait ? ", ou vous passez la récupérer" : ""} ?`, `Shall I deliver to ${habituelle} as usual${ouRetrait ? ", or will you pick it up" : ""}?`),
        T(`Il me manque juste ça : je te livre ${au}${ouRetrait ? ", ou tu passes la récupérer" : ""} ?`, `Il me manque juste ça : je vous livre ${au}${ouRetrait ? ", ou vous passez la récupérer" : ""} ?`, `I just need to know: delivery to ${habituelle}${ouRetrait ? ", or pick-up" : ""}?`),
        T(
          `Touche « Livraison » pour être livré ${au}${ouRetrait ? ", ou « À emporter » pour passer la récupérer" : ""}. Pour une autre adresse, écris-la moi simplement.`,
          `Touchez « Livraison » pour être livré ${au}${ouRetrait ? ", ou « À emporter » pour passer la récupérer" : ""}. Pour une autre adresse, écrivez-la moi simplement.`,
          `Tap "Delivery" to be delivered to ${habituelle}${ouRetrait ? ', or "Pick up" to collect it' : ""}. For another address, just type it.`
        ),
        boutons(liste)
      );
    }
    const question = questionMode(modesOrdonnes, !!ctx.tutoiement, langue);
    const modes = listeOu(modesOrdonnes.map((m) => libelleMode(m).toLowerCase()), langue);
    return q(
      "mode",
      question,
      T(`Il me manque juste ça : ${question.charAt(0).toLowerCase()}${question.slice(1)}`, `Il me manque juste ça : ${question.charAt(0).toLowerCase()}${question.slice(1)}`, `I just need to know: ${modes}?`),
      T(`Dis-moi comment tu veux récupérer ta commande : touche un des boutons ci-dessous (${modes}).`, `Dites-moi comment vous souhaitez récupérer votre commande : touchez un des boutons ci-dessous (${modes}).`, `Tell me how you want to get your order: tap one of the buttons below (${modes}).`),
      boutonsModes
    );
  }
  if (manque("commande sur place impossible")) {
    const autres = r.modes.filter((m) => m !== "sur_place");
    const modes = listeOu(autres.map((m) => libelleMode(m).toLowerCase()), langue);
    return q(
      "sur_place_ferme",
      T(`Je ne prends pas de commande sur place pour le moment. Tu préfères ${modes} ?`, `Je ne prends pas de commande sur place pour le moment. Souhaitez-vous ${modes} ?`, `We're not taking dine-in orders right now. Would you like ${modes}?`),
      T(`Il me manque juste le mode : ${modes} ?`, `Il me manque juste le mode : ${modes} ?`, `I just need to know: ${modes}?`),
      T(`La commande sur place n'est pas possible pour l'instant. Touche un des boutons ci-dessous (${modes}).`, `La commande sur place n'est pas possible pour l'instant. Touchez un des boutons ci-dessous (${modes}).`, `Dine-in isn't possible right now. Tap one of the buttons below (${modes}).`),
      boutons(autres.map((m) => ({ id: `MODE:${m}`, titre: libelleMode(m) })))
    );
  }
  if (p.mode === "livraison") {
    const exempleCp = r.livraison.zones.find((z) => z.type === "codes_postaux")?.valeurs[0] ?? null;
    // Adresse habituelle (dernière adresse confirmée, mémoire client) :
    // proposée avec deux boutons, sans nouvelle carte si le client l'accepte.
    const habituelle = ctx.contact.memoire?.adresse;
    if (!p.adresse?.texte && habituelle?.texte && !p.adresse_habituelle_refusee) {
      const adr = adresseComplete(habituelle);
      const livrer = /^\d/.test(adr) ? `Livrer au ${adr} ?` : `Livrer à l'adresse ${adr} ?`;
      return q(
        "adresse_habituelle",
        en ? `Deliver to ${adr}?` : livrer,
        T(`Il me manque juste l'adresse : ${livrer.charAt(0).toLowerCase() + livrer.slice(1)}`, `Il me manque juste l'adresse : ${livrer.charAt(0).toLowerCase() + livrer.slice(1)}`, `I just need the address: deliver to ${adr}?`),
        T(
          `La dernière fois, tu as été livré au ${adr}. Touche « Oui, livrer ici » pour la même adresse, ou « Autre adresse » pour en donner une nouvelle.`,
          `La dernière fois, vous avez été livré au ${adr}. Touchez « Oui, livrer ici » pour la même adresse, ou « Autre adresse » pour en donner une nouvelle.`,
          `Last time we delivered to ${adr}. Tap "Yes, deliver here" for the same address, or "Other address".`
        ),
        boutons([
          { id: "ADRESSE_HABITUELLE", titre: en ? "Yes, deliver here" : "Oui, livrer ici" },
          { id: "ADRESSE_AUTRE", titre: en ? "Other address" : "Autre adresse" },
          ...((r.modes as string[]).includes("a_emporter") ? [{ id: "MODE:a_emporter", titre: en ? "Takeaway" : "À emporter" }] : []),
        ])
      );
    }
    if (!p.adresse?.texte) {
      const question = questionAdresse(r.livraison, ctx.canal, !!ctx.tutoiement).question;
      return q(
        "adresse",
        en ? "What is your full delivery address (number, street, postcode and city)?" : question,
        T("Il me manque juste ton adresse de livraison : numéro, rue, code postal et ville.", "Il me manque juste votre adresse de livraison : numéro, rue, code postal et ville.", "I just need your delivery address: number, street, postcode and city."),
        T(
          `Écris ton adresse de livraison comme sur une enveloppe : numéro, rue, code postal et ville${exempleCp ? `, par exemple « 12 rue de la Paix ${exempleCp} »` : ""}.${retrait ? " Tu peux aussi passer la récupérer." : ""}`,
          `Écrivez votre adresse de livraison comme sur une enveloppe : numéro, rue, code postal et ville${exempleCp ? `, par exemple « 12 rue de la Paix ${exempleCp} »` : ""}.${retrait ? " Vous pouvez aussi passer la récupérer." : ""}`,
          `Type your delivery address like on an envelope: number, street, postcode and city.${retrait ? " You can also pick up your order." : ""}`
        )
      );
    }
    if (manque("le code postal")) {
      return q(
        "code_postal",
        T("Quel est le code postal de ton adresse de livraison ?", "Quel est le code postal de votre adresse de livraison ?", "What is the postcode of your delivery address?"),
        T("Il me manque juste le code postal de ton adresse de livraison.", "Il me manque juste le code postal de votre adresse de livraison.", "I just need the postcode of your delivery address."),
        T(`Pour vérifier que je livre chez toi, écris seulement le code postal de ton adresse${exempleCp ? `, par exemple « ${exempleCp} »` : ""}.`, `Pour vérifier que je livre chez vous, écrivez seulement le code postal de votre adresse${exempleCp ? `, par exemple « ${exempleCp} »` : ""}.`, "To check that we deliver to you, just type your postcode.")
      );
    }
    if (manque("le quartier")) {
      return q(
        "quartier",
        T("Dans quel quartier faut-il livrer ?", "Dans quel quartier faut-il livrer ?", "Which area should we deliver to?"),
        T("Il me manque juste ton quartier de livraison.", "Il me manque juste votre quartier de livraison.", "I just need your delivery area."),
        T("Pour vérifier que je livre chez toi, écris seulement le nom de ton quartier.", "Pour vérifier que je livre chez vous, écrivez seulement le nom de votre quartier.", "To check that we deliver to you, just type the name of your area.")
      );
    }
    if (manque("une adresse localisable") && p.adresse?.villes_possibles?.length) {
      const ecrite = (p.adresse.texte ?? "").trim();
      const villes = p.adresse.villes_possibles;
      const et = villes.length === 2 ? villes.join(en ? " and " : " et ") : villes.join(", ");
      return q(
        "adresse",
        T(`Dans quelle ville ? Je trouve « ${ecrite} » à ${et}.`, `Dans quelle ville ? Je trouve « ${ecrite} » à ${et}.`, `Which town? I can find "${ecrite}" in ${et}.`),
        T(`Il me manque juste la ville de ton adresse : ${et} ?`, `Il me manque juste la ville de votre adresse : ${et} ?`, `I just need the town of your address: ${et}?`),
        T(`« ${ecrite} » existe à ${et}. Touche ta ville, ou écris-la avec le code postal.`, `« ${ecrite} » existe à ${et}. Touchez votre ville, ou écrivez-la avec le code postal.`, `"${ecrite}" exists in ${et}. Tap your town, or type it with the postcode.`),
        boutons(villes.map((v) => ({ id: `VILLE:${v}`, titre: v.slice(0, 20) })))
      );
    }
    if (manque("une adresse localisable")) {
      const ecrite = (p.adresse?.texte ?? "").trim();
      return q(
        "adresse",
        T(
          `Je ne trouve pas « ${ecrite} » 🤔 Tu peux me donner la ville ou le code postal ?`,
          `Je ne trouve pas « ${ecrite} » 🤔 Pouvez-vous me donner la ville ou le code postal ?`,
          `I can't find "${ecrite}" 🤔 Could you give me the town or postcode?`
        ),
        T("Il me manque juste la ville ou le code postal de ton adresse.", "Il me manque juste la ville ou le code postal de votre adresse.", "I just need the town or postcode of your address."),
        T(
          `Je n'ai pas trouvé « ${ecrite} » sur la carte. Écris-moi la ville ou le code postal, ou l'adresse complète (numéro, rue, code postal et ville).`,
          `Je n'ai pas trouvé « ${ecrite} » sur la carte. Écrivez-moi la ville ou le code postal, ou l'adresse complète (numéro, rue, code postal et ville).`,
          `I couldn't find "${ecrite}" on the map. Type the town or postcode, or the full address (number, street, postcode and town).`
        )
      );
    }
    if (manque("une adresse dans une zone")) {
      // Plusieurs établissements : le retrait proposé est celui du plus
      // proche (l'établissement du panier a été choisi d'après l'adresse).
      const chez = (ctx.candidats?.length ?? 0) > 1 ? nomCourtEtablissement(ctx.etablissement.nom) : null;
      const venir = chez ? T(` venir la chercher à mon restaurant de ${chez}`, ` venir la chercher à mon restaurant de ${chez}`, ` pick it up at my ${chez} restaurant`) : T(" venir chercher ta commande", " venir chercher votre commande", " pick up your order");
      const texteHorsZone = retrait
        ? T(`Je ne livre pas encore à cette adresse 😔 Tu peux me donner une autre adresse, partager ta position, ou${venir}.`, `Je ne livre pas encore à cette adresse 😔 Vous pouvez me donner une autre adresse, partager votre position, ou${venir}.`, `I don't deliver to this address yet 😔 You can give me another address, share your location, or${venir}.`)
        : T("Je ne livre pas encore à cette adresse 😔 Tu peux me donner une autre adresse ou partager ta position.", "Je ne livre pas encore à cette adresse 😔 Vous pouvez me donner une autre adresse ou partager votre position.", "I don't deliver to this address yet 😔 You can give me another address or share your location.");
      return q(
        "hors_zone",
        texteHorsZone,
        texteHorsZone,
        T(
          `Ton adresse est en dehors de ma zone de livraison. Écris une autre adresse, partage ta position${retrait ? ", ou touche « À emporter » pour venir chercher ta commande" : ""}.`,
          `Votre adresse est en dehors de ma zone de livraison. Écrivez une autre adresse, partagez votre position${retrait ? ", ou touchez « À emporter » pour venir chercher votre commande" : ""}.`,
          `Your address is outside our delivery area. Type another address, share your location${retrait ? ', or tap "Pick up"' : ""}.`
        ),
        boutons(boutonRetrait)
      );
    }
    if (manque("la position du client")) {
      return q(
        "position",
        T("Peux-tu partager ta localisation WhatsApp, pour vérifier que je livre chez toi ?", "Pouvez-vous partager votre localisation WhatsApp, pour vérifier que je livre chez vous ?", "Could you share your WhatsApp location so we can check that we deliver to you?"),
        T("Il me manque juste ta localisation WhatsApp, pour vérifier la distance.", "Il me manque juste votre localisation WhatsApp, pour vérifier la distance.", "I just need your WhatsApp location to check the distance."),
        T("Touche le trombone (ou le +) en bas de WhatsApp, puis « Localisation », et envoie ta position actuelle.", "Touchez le trombone (ou le +) en bas de WhatsApp, puis « Localisation », et envoyez votre position actuelle.", 'Tap the paperclip (or +) in WhatsApp, then "Location", and send your current location.')
      );
    }
    if (p.adresse?.confirmee === false) {
      const adr = p.adresse.adresse_geocodee ?? adresseComplete(p.adresse);
      const loc = p.adresse.latitude != null && p.adresse.longitude != null ? { latitude: p.adresse.latitude, longitude: p.adresse.longitude, label: en ? "Delivery address" : "Adresse de livraison", adresse: adr } : null;
      return q(
        "confirmation_adresse",
        T(`Voici ton adresse sur la carte : ${adr}. C'est bien ça ?`, `Voici votre adresse sur la carte : ${adr}. Est-ce bien cela ?`, `Here is your address on the map: ${adr}. Is that right?`),
        T(`Il me manque juste la confirmation de ton adresse : ${adr}. C'est bien ça ?`, `Il me manque juste la confirmation de votre adresse : ${adr}. Est-ce bien cela ?`, `I just need you to confirm your address: ${adr}. Is that right?`),
        T(`J'ai trouvé ton adresse sur la carte : ${adr}. Si c'est la bonne, touche « C'est bien ça ». Sinon, touche « Corriger » et écris-la de nouveau.`, `J'ai trouvé votre adresse sur la carte : ${adr}. Si c'est la bonne, touchez « C'est bien ça ». Sinon, touchez « Corriger » et écrivez-la de nouveau.`, `I found your address on the map: ${adr}. If it's right, tap "That's right". Otherwise tap "Change it" and type it again.`),
        boutons([{ id: "ADRESSE_OK", titre: en ? "That's right" : "C'est bien ça" }, { id: "ADRESSE_KO", titre: en ? "Change it" : "Corriger" }]),
        loc
      );
    }
  }
  // Panier vide (mode et adresse déjà connus) : message de conditions avec
  // le bouton « Voir le menu » (Flow ou liste, ajouté par le serveur).
  if (p.articles.length === 0) {
    const ex = exempleCommande(ctx.menu);
    return q(
      "articles",
      joindre(T("Parfait !", "Parfait !", "Great!"), messageConditions(ctx, maintenant, langue)),
      T(`Ton panier est encore vide. Choisis un plat dans le menu ou écris ta commande, par exemple « ${ex} ».`, `Votre panier est encore vide. Choisissez un plat dans le menu ou écrivez votre commande, par exemple « ${ex} ».`, `Your cart is still empty. Choose a dish from the menu or type your order, e.g. "${ex}".`),
      T(`Pour commander, touche « ${b.menu} » et choisis un plat. Tu peux aussi écrire simplement ce que tu veux, par exemple « ${ex} ».`, `Pour commander, touchez « ${b.menu} » et choisissez un plat. Vous pouvez aussi écrire simplement ce que vous souhaitez, par exemple « ${ex} ».`, `To order, tap "${b.menu}" and choose a dish, or simply type what you want, e.g. "${ex}".`),
      boutons([{ id: "MENU", titre: b.menu }])
    );
  }
  if (p.mode === "livraison") {
    if (manque("le numéro de téléphone")) {
      return q(
        "telephone",
        T("Quel numéro de téléphone je peux donner au livreur ?", "Quel numéro de téléphone puis-je donner au livreur ?", "What phone number can we give the courier?"),
        T("Il me manque juste un numéro de téléphone pour le livreur.", "Il me manque juste un numéro de téléphone pour le livreur.", "I just need a phone number for the courier."),
        T("Le livreur peut avoir besoin de t'appeler : écris ton numéro de téléphone, par exemple « +33 6 12 34 56 78 ».", "Le livreur peut avoir besoin de vous appeler : écrivez votre numéro de téléphone, par exemple « +33 6 12 34 56 78 ».", 'The courier may need to call you: type your phone number, e.g. "+33 6 12 34 56 78".')
      );
    }
    if (manque("le minimum de commande")) {
      const m = messageMinimum(ctx);
      return q("minimum", m.texte, m.texte, m.texte, m.interactif);
    }
  }
  const creneau = a.manquant.find((m) => m.startsWith("un créneau"));
  if (creneau) {
    const detail = creneau.replace(/^un créneau \(?/, "").replace(/\)$/, "").replace(/^le plus tôt : /, en ? "Earliest: " : "Le plus tôt possible : ");
    return q(
      "creneau",
      T(`Pour quelle heure veux-tu ta commande ? ${detail}.`, `Pour quelle heure souhaitez-vous votre commande ? ${detail}.`, `For what time would you like your order? ${detail}.`),
      T(`Il me manque juste l'heure de ta commande. ${detail}.`, `Il me manque juste l'heure de votre commande. ${detail}.`, `I just need the time of your order. ${detail}.`),
      T(`Écris l'heure à laquelle tu veux ta commande, par exemple « 19h30 ». ${detail}.`, `Écrivez l'heure à laquelle vous souhaitez votre commande, par exemple « 19h30 ». ${detail}.`, `Type the time you want your order, e.g. "19:30". ${detail}.`)
    );
  }
  if (manque("le paiement") || manque("un paiement")) {
    const liste = listeOu(a.paiements.map((m) => libellePaiement(m).toLowerCase()), langue);
    return q(
      "paiement",
      T(`Comment veux-tu payer : ${liste} ?`, `Comment souhaitez-vous payer : ${liste} ?`, `How would you like to pay: ${liste}?`),
      T(`Il me manque juste le paiement : ${liste} ?`, `Il me manque juste le paiement : ${liste} ?`, `I just need the payment method: ${liste}?`),
      T(`Dis-moi comment tu vas payer ta commande : touche un des boutons ci-dessous (${liste}).`, `Dites-moi comment vous allez payer votre commande : touchez un des boutons ci-dessous (${liste}).`, `Tell me how you will pay: tap one of the buttons below (${liste}).`),
      boutons(a.paiements.map((m) => ({ id: `PAIEMENT:${m}`, titre: couper(libellePaiement(m), 20) })))
    );
  }
  // Prénom inconnu (ni profil WhatsApp plausible, ni réponse précédente) :
  // demandé une seule fois, juste avant le récapitulatif.
  if (a.manquant.length === 0 && !p.nom_client && !ctx.contact.nom && !p.nom_demande_le) {
    return q(
      "nom",
      T("À quel nom je mets la commande ?", "À quel nom dois-je mettre la commande ?", "What name should I put the order under?"),
      T("Il me manque juste ton prénom pour la commande.", "Il me manque juste votre prénom pour la commande.", "I just need your first name for the order."),
      T("Écris simplement ton prénom, par exemple « Awa » : il sera noté sur la commande.", "Écrivez simplement votre prénom, par exemple « Awa » : il sera noté sur la commande.", 'Just type your first name, e.g. "Awa": it goes on the order.')
    );
  }
  const boutonsRecap = boutons([{ id: "CONFIRMER", titre: b.confirmer }, { id: "MODIFIER", titre: b.modifier }]);
  if (a.manquant.length === 0 && p.recap_le && p.recap_empreinte && p.recap_empreinte === empreintePanier(p)) {
    return q(
      "confirmation",
      T("Je lance ta commande ?", "Je lance votre commande ?", "Shall I send your order to the kitchen?"),
      T(`Il me manque juste ta confirmation : touche « ${b.confirmer} » pour envoyer ta commande, ou « ${b.modifier} ».`, `Il me manque juste votre confirmation : touchez « ${b.confirmer} » pour envoyer votre commande, ou « ${b.modifier} ».`, `I just need your confirmation: tap "${b.confirmer}" to send your order, or "${b.modifier}".`),
      T(`Je t'ai envoyé le récapitulatif de ta commande. Si tout est correct, touche « ${b.confirmer} » et je la lance en cuisine. Sinon, touche « ${b.modifier} ».`, `Je vous ai envoyé le récapitulatif de votre commande. Si tout est correct, touchez « ${b.confirmer} » et je la lance en cuisine. Sinon, touchez « ${b.modifier} ».`, `I sent you the summary of your order. If everything is right, tap "${b.confirmer}" and I'll send it to the kitchen. Otherwise tap "${b.modifier}".`),
      boutonsRecap
    );
  }
  return q(
    "recapitulatif",
    T("Tout est prêt, voici le récapitulatif.", "Tout est prêt, voici le récapitulatif.", "Everything is ready, here is the summary."),
    T("Tout est prêt, voici le récapitulatif.", "Tout est prêt, voici le récapitulatif.", "Everything is ready, here is the summary."),
    T("Il ne manque plus rien : je t'envoie le récapitulatif de ta commande à confirmer.", "Il ne manque plus rien : je vous envoie le récapitulatif de votre commande à confirmer.", "Nothing is missing: I'm sending you the summary to confirm."),
    boutonsRecap
  );
}

// Pose une étape : boutons, carte de l'adresse à confirmer, étape attendue
// gardée au panier à la fin du tour.
export function poserEtape(pieces: PiecesRestaurant, e: QuestionEtape, forme: "texte" | "rappel" | "explication" = "texte"): string {
  pieces.interactif = e.interactif;
  if (e.localisation) pieces.localisation = e.localisation;
  pieces.etapePosee = e.etape;
  return e[forme];
}

// Compatibilité : question de la première information manquante.
export function questionPourManquant(ctx: ContexteRestaurant, maintenant: Date): { texte: string; interactif: Interactif | null } {
  const e = prochaineEtape(ctx, maintenant);
  return { texte: e.texte, interactif: e.interactif };
}

// Exemple de commande en une phrase, avec les plats du menu.
export function exempleCommande(menu: MenuCompact) {
  const plats = menu.categories.flatMap((c) => c.produits);
  if (plats.length >= 2) return `2 ${plats[0].nom} et 1 ${plats[plats.length - 1].nom}`;
  if (plats.length === 1) return `2 ${plats[0].nom}`;
  return "2 plats du jour";
}

// Texte d'accompagnement de la liste du menu : une phrase courte (jamais le
// menu recopié), avec le rappel qu'une commande peut s'écrire en une phrase.
export function texteIntroListe(contenu: string, interactif: Interactif, listeMenu: "accueil" | "plats", menu: MenuCompact, langue: Langue, tutoiement = false): string {
  const titres = interactif.type === "liste" ? interactif.items.map((i) => normaliser(i.titre)).filter((t) => t.length >= 3) : [];
  const n = normaliser(contenu);
  const recopie = titres.filter((t) => n.includes(t)).length >= 2 || contenu.split("\n").filter((l) => l.trim()).length > 3 || contenu.length > 300;
  const exemple = exempleCommande(menu);
  const tu = tutoiement;
  const rappel = langue === "en" ? `You can also type your order in one sentence, e.g. "${exemple}".` : tu ? `Tu peux aussi écrire ta commande en une phrase, par exemple « ${exemple} ».` : `Vous pouvez aussi écrire votre commande en une phrase, par exemple « ${exemple} ».`;
  const base =
    recopie || !contenu.trim()
      ? langue === "en"
        ? listeMenu === "accueil"
          ? "Pick your dishes from the menu 👇"
          : "Choose from the list below."
        : listeMenu === "accueil"
          ? tu
            ? "Choisis tes plats dans le menu 👇"
            : "Choisissez vos plats dans le menu 👇"
          : tu
            ? "Choisis dans la liste 👇"
            : "Choisissez dans la liste 👇"
      : contenu.trim();
  if (listeMenu !== "accueil" || /une phrase|one sentence/i.test(base)) return base;
  return `${base}\n${rappel}`;
}

// Annonces de changements du panier dans le texte de l'IA.
export type AnnonceRestaurant = "panier" | "mode" | "adresse" | "frais";
const ACTIONS_ANNONCE: Record<AnnonceRestaurant, string[]> = {
  panier: ["ajouter", "modifier", "retirer", "vider"],
  mode: ["mode", "table"],
  adresse: ["adresse"],
  frais: ["frais", "recapitulatif"],
};

export function annoncesRestaurant(t: string): AnnonceRestaurant[] {
  const x = t.replace(/[’']/g, "'");
  const annonces: AnnonceRestaurant[] = [];
  const action = String.raw`(?:ajout[ée]e?s?|rajout[ée]e?s?|retir[ée]e?s?|supprim[ée]e?s?|enlev[ée]e?s?|modifi[ée]e?s?|mis(?:es)?|plac[ée]e?s?|added|removed|updated|put)`;
  if (
    rx(String.raw`\b${action}\b[^.!?\n]{0,60}\b(?:panier|commande|cart|basket|order)\b`).test(x) ||
    rx(String.raw`\b(?:panier|cart|basket)\b[^.!?\n]{0,40}\b(?:a été|est|sont|ont été|has been|is)\s+(?:bien\s+)?(?:mis à jour|modifié|updated)\b`).test(x) ||
    rx(String.raw`\bj'ai\s+(?:bien\s+)?(?:ajouté|rajouté|retiré|supprimé|enlevé|modifié)\s+(?:\d+|un|une|le|la|les|vos?|votre)\b`).test(x)
  ) {
    annonces.push("panier");
  }
  const mode = String.raw`(?:livraison|livr[ée]e?|à emporter|a emporter|sur place|retrait|delivery|takeaway|pick-?up|dine-in)`;
  if (
    rx(String.raw`\b(?:not[ée]e?|enregistr[ée]e?|choisi|retenu|c'est parti pour|va pour|parfait pour|noted|selected)\b[^.!?\n]{0,40}\b${mode}\b`).test(x) ||
    rx(String.raw`\b${mode}\b[^.!?\n]{0,30}\b(?:not[ée]e?|enregistr[ée]e?|confirm[ée]e?|noted|confirmed)\b`).test(x)
  ) {
    annonces.push("mode");
  }
  if (
    rx(String.raw`\bmerci (?:pour|de) (?:votre |l'|cette )?adresse\b`).test(x) ||
    rx(String.raw`\badresse\b[^.!?\n]{0,30}\b(?:not[ée]e|enregistr[ée]e|bien reçue|prise en compte|confirm[ée]e)\b`).test(x) ||
    rx(String.raw`\b(?:not[ée]|enregistr[ée])\s+(?:votre |l')\s*adresse\b`).test(x) ||
    rx(String.raw`\b(?:thanks for (?:your|the) address|address (?:noted|saved|recorded))\b`).test(x)
  ) {
    annonces.push("adresse");
  }
  if (
    rx(String.raw`\blivraison\s+(?:est\s+|sera\s+|vous est\s+)?(?:gratuite|offerte)\b`).test(x) ||
    rx(String.raw`\b(?:zone de livraison|zone)\s+(?:gratuite|couverte)\b`).test(x) ||
    rx(String.raw`\bdans (?:la|notre|une) zone de livraison\b`).test(x) ||
    rx(String.raw`\bfrais de livraison\b[^.!?\n]{0,30}(?:\d|gratuit|offert|aucun)`).test(x) ||
    rx(String.raw`\d+(?:[.,]\d+)?\s*(?:€|eur\b|euros?\b|f\s?cfa\b|xof\b)[^.!?\n]{0,25}\blivraison\b`).test(x) ||
    rx(String.raw`\b(?:free delivery|delivery (?:fee|is free|costs?))\b`).test(x)
  ) {
    annonces.push("frais");
  }
  return annonces;
}

// Expression insensible à la casse où \b tient compte des lettres accentuées.
function rx(source: string) {
  const lettre = String.raw`[\p{L}\p{N}_]`;
  return new RegExp(source.replace(/\\b/g, `(?:(?<!${lettre})(?=${lettre})|(?<=${lettre})(?!${lettre}))`), "iu");
}

// Annonces sans l'action réussie correspondante dans ce tour.
export function annoncesSansAction(t: string, pieces: PiecesRestaurant): AnnonceRestaurant[] {
  return annoncesRestaurant(t).filter((a) => !ACTIONS_ANNONCE[a].some((x) => pieces.actions.includes(x)));
}

// L'IA a-t-elle rédigé elle-même un récapitulatif de commande ?
export function ressembleRecapitulatif(t: string): boolean {
  const x = t.replace(/[’']/g, "'");
  const mot = rx(String.raw`\b(?:r[ée]capitul\p{L}*|r[ée]cap|summary)\b`).test(x);
  const confirmer = rx(String.raw`\b(?:confirm\p{L}*|tout est (?:correct|bon|ok)|valider? (?:la|votre) commande|is everything correct)\b`).test(x);
  const lignesPrix = (x.match(/\d+\s*[×x]\s*[^\n:]{2,60}[:\-–—]?\s*\d+(?:[.,]\d{1,2})?\s*(?:€|eur|f\s?cfa|xof)/giu) ?? []).length;
  const montant = rx(String.raw`\b(?:total|montant|amount)\s*:?\s*\d`).test(x);
  return (mot && (confirmer || lignesPrix > 0 || montant)) || (confirmer && (lignesPrix > 0 || montant));
}

// La réponse annonce-t-elle une commande enregistrée ?
export function annonceCommande(t: string) {
  return /\b(?:votre\s+)?commande\s+(?:n°\s*\S+\s+|#\d+\s+)?(?:est|a été|a bien été)\s+(?:bien\s+)?(?:enregistrée|validée|confirmée|transmise|passée)/i.test(t) || /\border\s+(?:#\d+\s+)?(?:is|has been)\s+(?:placed|confirmed|registered)/i.test(t);
}

// Contenu donné à l'IA pour un message reçu par un bouton ou une liste.
export function contenuAvecChoix(contenu: string | null, metadonnees: Record<string, unknown> | null | undefined) {
  const choix = typeof metadonnees?.interactif_choix === "string" ? metadonnees.interactif_choix : null;
  if (!choix) return contenu;
  return `${contenu ?? ""} [choix WhatsApp : ${choix}]`.trim();
}


// --- Partie A du 23/12 : intention, quantités, menu recopié, formules -------------

// Panier laissé de côté depuis 20 min : une nouvelle demande de commande
// repart d'un panier vide.
export const PANIER_ABANDONNE_MS = 20 * 60_000;

// Le client veut commander ou voir le menu.
export function intentionCommande(t: string | null | undefined): boolean {
  if (!t) return false;
  const x = normaliser(t);
  // « Commande », « une commande stp », « je veux faire une commande » (test
  // du 29/12 à 16:41 : « Commande » seul partait à l'IA, qui imitait la
  // question du mode sans que l'étape soit mémorisée).
  if (/^(une |nouvelle |une nouvelle )?commande( (stp|svp|s il (te|vous) plait|please))?$/.test(x)) return true;
  if (/\bje (veux|voudrais|souhaite|aimerais|vais) (faire |passer )?(une |ma )?(nouvelle )?commande\b/.test(x) || /\b(je commande|j aimerais commander|je voulais commander)\b/.test(x)) return true;
  return /\b(commander|passer (une |ma )?commande|faire (une )?commande|je (veux|voudrais|souhaite|souhaiterais) (commander|manger)|voir (le |la |votre )?(menu|carte)|le menu|la carte|votre menu|votre carte|qu est ce que vous (avez|proposez)|vous avez quoi|order|see the menu|the menu|your menu)\b/.test(x);
}

// Demande d'affichage du menu seulement (« voir le menu », « je voudrais
// commander ») sans plat nommé : le serveur envoie lui-même le menu.
export function demandeMenuSeule(t: string | null | undefined, menu: MenuCompact): boolean {
  if (!intentionCommande(t)) return false;
  return !nommeUnPlat(t, menu) && !quantiteExplicite(t);
}

// Le client demande explicitement à voir le menu (« le menu », « la carte »),
// sans dire qu'il veut commander : le menu part tout de suite.
export function demandeMenuExplicite(t: string | null | undefined): boolean {
  if (!t) return false;
  const n = normaliser(t);
  return /\b(menu|carte)\b/.test(n) && !/\b(commander|commande)\b/.test(n);
}

export function nommeUnPlat(t: string | null | undefined, menu: MenuCompact): boolean {
  if (!t) return false;
  const x = ` ${normaliser(t)} `;
  const noms = [...menu.categories.flatMap((c) => c.produits.map((p) => p.nom)), ...menu.formules.map((f) => f.nom)];
  return noms.some((n) => {
    const mots = normaliser(n).split(" ").filter((m) => m.length >= 4);
    const complet = normaliser(n);
    return (complet.length >= 3 && x.includes(` ${complet} `)) || (mots.length > 0 && mots.every((m) => x.includes(` ${m}`)));
  });
}

// Le client a-t-il écrit une quantité (« 2 Burger », « deux », « x3 ») ?
export function quantiteExplicite(t: string | null | undefined): boolean {
  if (!t) return false;
  const x = normaliser(t);
  if (/\b\d{5}\b/.test(x) && !/\b\d{1,2}\b(?! ?\d)/.test(x.replace(/\b\d{5}\b/g, ""))) return false;
  return /(^|\s)(x ?)?\d{1,2}( ?x)?(\s|$)/.test(x.replace(/\b\d{3,}\b/g, "")) || /\b(deux|trois|quatre|cinq|six|sept|huit|neuf|dix|douze|une douzaine|two|three|four|five|six|seven|eight|nine|ten|dozen|autre|encore|un de plus|une de plus|another|one more)\b/.test(x);
}

// L'IA recopie-t-elle le menu (au moins deux plats cités, ou des prix en
// liste) au lieu de laisser le serveur envoyer le menu interactif ?
export function recopieMenu(contenu: string, menu: MenuCompact): boolean {
  if (!contenu.trim()) return false;
  const n = ` ${normaliser(contenu)} `;
  const noms = menu.categories.flatMap((c) => c.produits.map((p) => normaliser(p.nom))).filter((t) => t.length >= 3);
  const cites = noms.filter((t) => n.includes(` ${t} `)).length;
  const lignesPrix = contenu.split("\n").filter((l) => /^\s*[-•*\d]/.test(l) && /\d+(?:[.,]\d{1,2})?\s*(?:€|eur\b|f\s?cfa|xof)/i.test(l)).length;
  return cites >= 2 || lignesPrix >= 2;
}

// Formules de politesse liées à l'heure (« bonne journée ») retirées quand
// elles ne correspondent pas à l'heure locale de l'établissement.
export function retirerFormuleHoraire(texte: string, maintenant: Date, fuseau: string): string {
  const heure = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: fuseau }).formatToParts(maintenant).find((x) => x.type === "hour")?.value ?? "12") % 24;
  const formules: { rx: RegExp; ok: boolean }[] = [
    { rx: /(?:bonne|excellente|belle|agréable)\s+(?:fin de\s+)?journée/i, ok: heure >= 5 && heure < 18 },
    { rx: /(?:bonne|excellente|belle)\s+matinée/i, ok: heure >= 5 && heure < 12 },
    { rx: /(?:bon|excellent)\s+après-midi/i, ok: heure >= 12 && heure < 18 },
    { rx: /(?:bonne|excellente|belle|agréable)\s+soirée/i, ok: heure >= 17 && heure < 24 },
    { rx: /bonne\s+nuit/i, ok: heure >= 21 || heure < 5 },
    { rx: /have a (?:nice|great|good) day/i, ok: heure >= 5 && heure < 18 },
    { rx: /have a (?:nice|great|good) evening/i, ok: heure >= 17 },
  ];
  let t = texte;
  for (const f of formules) {
    if (f.ok) continue;
    // Retire la phrase qui contient la formule.
    t = t.replace(new RegExp(`[^.!?\\n]*${f.rx.source}[^.!?\\n]*[.!?]*\\s*(?:[\\p{Extended_Pictographic}\\uFE0F]\\s*)*`, "giu"), "");
  }
  return t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() || texte.trim();
}

// Message du serveur après valider_commande (jamais « confirmée » : le
// restaurant doit encore l'accepter).
// Commande non enregistrée (erreur inattendue) : réponse honnête, sans
// promesse de retour que rien ne garantit.
export function messagePaiementIndisponible(langue: Langue, tutoiement?: boolean): string {
  if (langue === "en") return "Sorry, I couldn't save your order because of a technical problem 😕 Your cart is kept: try again in a few minutes.";
  return tutoiement === false
    ? "Désolé, un problème technique m'empêche d'enregistrer votre commande 😕 Votre panier est gardé : réessayez dans quelques minutes."
    : "Désolé, un problème technique m'empêche d'enregistrer ta commande 😕 Ton panier est gardé : réessaie dans quelques minutes.";
}

// Commande enregistrée sans lien de paiement (fournisseur en erreur) : le
// serveur réessaie 1, 5 et 15 minutes plus tard (relancerLiensPaiement) et
// envoie au client le lien OU un message d'échec avec une solution : la
// promesse est toujours tenue.
export function messageLienEnAttente(numero: string, langue: Langue, tutoiement?: boolean): string {
  if (langue === "en") return `Your order ${numero} is saved, but online payment has a small hiccup 😕 I'll try again in a minute and send you the payment link here as soon as it's ready.`;
  return tutoiement === false
    ? `Votre commande ${numero} est bien enregistrée, mais le paiement en ligne a un petit souci 😕 Je réessaie dans une minute et je vous envoie le lien de paiement ici dès qu'il est prêt.`
    : `Ta commande ${numero} est bien enregistrée, mais le paiement en ligne a un petit souci 😕 Je réessaie dans une minute et je t'envoie le lien de paiement ici dès qu'il est prêt.`;
}

export function messageCommandeEnvoyee(numero: string, opts: { paiementObligatoire: boolean; langue: Langue; tutoiement?: boolean; perso?: MessagesSuiviPerso | null; mode?: ModeCommande | null }): string {
  const tu = !!opts.tutoiement;
  if (opts.langue === "en") {
    return opts.paiementObligatoire
      ? `Your order ${numero} is saved. I'll send it to the kitchen as soon as it is paid.`
      : `Your order ${numero} is in the kitchen 👨‍🍳 I'll let you know as soon as it's accepted.`;
  }
  if (opts.paiementObligatoire) {
    return tu
      ? `Ta commande ${numero} est enregistrée. Je la lance en cuisine dès que tu l'as payée.`
      : `Votre commande ${numero} est enregistrée. Je la lance en cuisine dès que vous l'avez payée.`;
  }
  // Message « envoyée » à la première personne, au ton de l'établissement
  // (texte personnalisable dans Réglages → Expérience).
  return texteMessageSuivi("envoyee", { numero, mode: opts.mode ?? "a_emporter", heure: null }, { tutoiement: tu, perso: opts.perso });
}


// --- R1-d : plusieurs établissements sur le même numéro ---------------------------

// Adresse donnée dans le dernier message du client : position partagée, ou
// adresse écrite géocodée et contrôlée (verifierGeocodage). Un code postal
// ou une ville seuls complètent l'adresse précédente restée introuvable.
export type AdresseMessage = {
  source: "position" | "texte";
  texte: string | null;
  code_postal: string | null;
  ville: string | null;
  latitude: number;
  longitude: number;
  geocodee: string | null;
  // Trouvée par la recherche autour des établissements (rue sans ville).
  autour?: boolean;
};

export async function adresseDuMessage(
  dernier: MessageHisto | undefined,
  actuelle: AdresseLivraison | null | undefined,
  candidats: CandidatEtablissement[],
  devise: string,
  options: { geocoder?: typeof geocoderAdresse; geocodage?: boolean; actifs?: EtablissementCommande[] }
): Promise<AdresseMessage | { texte: string; villes: string[] } | null> {
  if (!dernier) return null;
  const loc = dernier.metadonnees?.localisation_client as { latitude?: number; longitude?: number; adresse?: string } | undefined;
  if (loc && typeof loc.latitude === "number" && typeof loc.longitude === "number") {
    return { source: "position", texte: loc.adresse ?? null, code_postal: null, ville: null, latitude: loc.latitude, longitude: loc.longitude, geocodee: null };
  }
  // Bouton « Dans quelle ville ? » : la ville choisie complète la rue.
  const choix = choixInteractif(dernier.metadonnees);
  const t = (choix?.startsWith("VILLE:") ? choix.slice(6) : dernier.contenu)?.trim() ?? "";
  if (!t || t.length > 200 || t.includes("?") || !(options.geocodage ?? geocodageDisponible())) return null;
  let recherche: string | null = null;
  // Virgule entre la rue et son complément : la rue écrite reste comparée
  // seule à la rue trouvée (rueSaisie s'arrête à la virgule).
  if (actuelle?.introuvable && actuelle.texte && estComplementAdresse(t)) recherche = `${actuelle.texte}, ${t}`;
  else if (ressembleAdresse(t)) recherche = t.slice(Math.max(0, t.search(/\d/))).trim();
  if (!recherche) return null;
  const origine = candidats.find((c) => c.latitude != null && c.longitude != null);
  const pays = paysEtablissement(origine ? { latitude: origine.latitude!, longitude: origine.longitude! } : null, devise);
  const autour = options.actifs ? await chercherAutourEtablissements(recherche, options.actifs, candidats, pays, options.geocoder) : null;
  if (autour && "villes" in autour) return { texte: recherche, villes: autour.villes };
  let g: ResultatGeocodage;
  if (autour) {
    g = autour.ok;
  } else {
    const v = await geocoderAdresseVerifiee(recherche, { pays, geocoder: options.geocoder });
    if (!("ok" in v)) return null;
    g = v.ok;
  }
  const lue = separerAdresse(recherche);
  const n = numeroRue(g, lue.texte);
  return { source: "texte", texte: n.rue ?? lue.texte, code_postal: g.code_postal ?? lue.code_postal, ville: g.ville ?? lue.ville, latitude: g.latitude, longitude: g.longitude, geocodee: n.libelle, autour: !!autour };
}

// Villes des établissements du numéro, d'après leur adresse (« …, 31000 Toulouse »).
export function villesEtablissements(candidats: CandidatEtablissement[]): string[] {
  const vues = new Map<string, string>();
  for (const c of candidats) {
    const v = c.adresse ? separerAdresse(c.adresse).ville : null;
    if (v && !vues.has(normaliser(v))) vues.set(normaliser(v), v);
  }
  return [...vues.values()];
}

// Rue écrite sans ville ni code postal (test réel du 29/12 à 23:58 :
// « 10 rue alsace lorraine » cherchée près de Paris Barbès seulement) :
// cherchée dans la ville de CHAQUE établissement du numéro. Livrée dans une
// seule ville → ce résultat ; dans plusieurs → les villes à proposer ; dans
// aucune → null (recherche ordinaire, puis « je ne livre pas »).
export async function chercherAutourEtablissements(
  recherche: string,
  actifs: EtablissementCommande[],
  candidats: CandidatEtablissement[],
  pays: ReturnType<typeof paysEtablissement>,
  geocoder?: typeof geocoderAdresse
): Promise<{ ok: ResultatGeocodage } | { villes: string[] } | null> {
  const villes = villesEtablissements(candidats);
  if (villes.length < 2 || /\b\d{5}\b/.test(recherche) || !rueSaisie(recherche)) return null;
  const ecrit = ` ${normaliser(recherche)} `;
  if (villes.some((v) => ecrit.includes(` ${normaliser(v)} `))) return null;
  const essais = await Promise.all(
    villes.map(async (ville) => {
      const v = await geocoderAdresseVerifiee(`${recherche}, ${ville}`, { pays, geocoder });
      if (!("ok" in v) || normaliser(v.ok.ville ?? "") !== normaliser(ville)) return null;
      const r = etablissementLePlusProche(actifs, candidats, { latitude: v.ok.latitude, longitude: v.ok.longitude, texte: v.ok.adresse, code_postal: v.ok.code_postal });
      return r?.livre ? { ville, g: v.ok } : null;
    })
  );
  const livres = essais.filter((x): x is { ville: string; g: ResultatGeocodage } => !!x);
  if (livres.length === 1) return { ok: livres[0].g };
  if (livres.length > 1) return { villes: livres.map((x) => x.ville) };
  return null;
}

// Adresse du panier depuis une adresse du message : position partagée
// exacte (rien à confirmer), adresse écrite à confirmer sur la carte.
function adresseDepuisMessage(a: AdresseMessage): AdresseLivraison {
  return {
    texte: a.texte,
    quartier: null,
    code_postal: a.code_postal,
    ville: a.ville,
    latitude: a.latitude,
    longitude: a.longitude,
    zone: null,
    adresse_geocodee: a.geocodee,
    confirmee: a.source === "position",
    introuvable: null,
  };
}

// « 75018 », « 75018 Paris », « Paris », « Toulouse 31000 » : code postal
// ou ville seuls, qui complètent l'adresse déjà écrite.
export function estComplementAdresse(t: string): boolean {
  const x = t.replace(/\s+/g, " ").trim();
  if (!x || x.length > 60 || /\b(rue|avenue|av|bd|boulevard|chemin|allee|allée|impasse|place|route|quai|cours)\b/i.test(x)) return false;
  return /^\d{5}(\s+[A-Za-zÀ-ÿ'’ -]{2,50})?$/.test(x) || /^[A-Za-zÀ-ÿ'’ -]{2,50}(\s+\d{5})?$/.test(x);
}

// Résultat d'un géocodage contrôlé appliqué à l'adresse du panier : rue,
// code postal et ville viennent tous du même résultat (récapitulatif
// identique à l'adresse confirmée sur la carte).
export function adresseGeocodee(base: AdresseLivraison, g: ResultatGeocodage): AdresseLivraison {
  const n = numeroRue(g, base.texte);
  return {
    ...base,
    texte: n.rue ?? base.texte,
    code_postal: g.code_postal ?? base.code_postal,
    ville: g.ville ?? base.ville ?? null,
    latitude: g.latitude,
    longitude: g.longitude,
    adresse_geocodee: n.libelle,
    confirmee: false,
    introuvable: null,
    villes_possibles: null,
  };
}

// Rue trouvée sans numéro (le service ne connaît que la rue) : le numéro
// écrit par le client est gardé devant, sur la carte comme au récapitulatif.
export function numeroRue(g: ResultatGeocodage, saisie: string | null | undefined): { rue: string | null; libelle: string } {
  const num = /^\s*(\d+\s*(?:bis|ter|[a-z])?)\b/i.exec(saisie ?? "")?.[1]?.trim();
  if (!g.rue || /^\d/.test(g.rue) || !num) return { rue: g.rue ?? null, libelle: g.adresse };
  return { rue: `${num} ${g.rue}`, libelle: g.adresse.startsWith(g.rue) ? `${num} ${g.adresse}` : g.adresse };
}

export async function candidatsEtablissements(supabase: SupabaseClient, gestionnaireId: string, actifs: EtablissementCommande[]): Promise<CandidatEtablissement[]> {
  const adresses = await lireAdresses(supabase, gestionnaireId);
  return actifs.map((e, i) => {
    const a = adresses.find((x) => x.id === e.adresse_id) ?? null;
    const r = e.reglages;
    const details = [
      r.modes.map(libelleMode).join(", "),
      r.modes.includes("livraison") && r.livraison.minimum > 0 ? `minimum livraison ${formaterPrix(r.livraison.minimum, e.devise)}` : null,
      r.modes.includes("livraison") ? `livraison ~${r.livraison.delai_minutes + r.preparation_minutes} min` : null,
      r.modes.includes("a_emporter") ? `retrait ~${r.preparation_minutes} min` : null,
    ].filter(Boolean);
    return { ref: `E${i + 1}`, id: e.id, nom: e.nom, adresse: a ? a.adresse : null, latitude: a?.latitude ?? null, longitude: a?.longitude ?? null, resume: details.join(" · ") };
  });
}

// Question posée quand plusieurs établissements partagent le numéro et que
// rien ne permet de choisir (adresse habituelle absente ou non desservie).
export function questionPositionEtablissement(tu: boolean, langue: Langue = "fr"): string {
  if (langue === "en") return "Share your location or send me your town or address, and I'll prepare your order at my nearest restaurant.";
  return tu
    ? "Partage ta position ou écris-moi ta ville ou ton adresse, je te prépare ça depuis mon restaurant le plus proche."
    : "Partagez votre position ou écrivez-moi votre ville ou votre adresse, je vous prépare ça depuis mon restaurant le plus proche.";
}
export const questionPositionPosee = (t: string | null | undefined) => !!t && /partage(z)? (ta|votre) position|share your location/i.test(t);

// Nom de l'enseigne pour le message d'accueil : partie commune avant le
// tiret quand plusieurs établissements partagent le numéro (« AkilAI Burger »),
// sinon le nom de l'établissement.
export function nomMarque(noms: string[], nom: string): string {
  const avant = (n: string) => n.split(/\s[–—-]\s/)[0].trim();
  if (noms.length > 1 && noms.every((n) => avant(n) === avant(noms[0]))) return avant(noms[0]);
  return noms.length > 1 ? avant(nom) : nom;
}

// Nom court d'un établissement dans une phrase : « AkilAI Burger – Paris
// Barbès » → « Paris Barbès » (partie après le tiret), sinon le nom entier.
export function nomCourtEtablissement(nom: string): string {
  const m = /\s[–—-]\s(.+)$/.exec(nom);
  return (m?.[1] ?? nom).trim();
}

export type ChoixEtablissementAuto = {
  id: string;
  nom: string;
  livre: boolean;
  distanceKm: number | null;
  source: "habituelle" | "position" | "adresse";
  adresse: { texte: string | null; code_postal: string | null; ville: string | null; latitude: number; longitude: number; geocodee?: string | null } | null;
};

// Établissement le plus proche qui livre ce point (zones de chaque
// établissement, calculées depuis sa propre adresse) ; aucun ne livre : le
// plus proche pour un retrait (livre = false).
export function etablissementLePlusProche(
  actifs: EtablissementCommande[],
  candidats: CandidatEtablissement[],
  point: { latitude: number; longitude: number; texte?: string | null; code_postal?: string | null; quartier?: string | null }
): { id: string; nom: string; livre: boolean; distanceKm: number | null } | null {
  const classes = classerParDistance(candidats, point);
  const livre = (c: (typeof classes)[number]) => {
    const e = actifs.find((x) => x.id === c.id);
    if (!e || !e.reglages.modes.includes("livraison") || c.latitude == null || c.longitude == null) return false;
    const zones = e.reglages.livraison.zones;
    if (zones.length === 0) return e.reglages.livraison.frais_mode === "uber";
    const r = zonePour({ texte: point.texte ?? null, quartier: point.quartier ?? null, code_postal: point.code_postal ?? null, latitude: point.latitude, longitude: point.longitude, zone: null }, zones, { latitude: c.latitude, longitude: c.longitude });
    return "zone" in r;
  };
  const qui = classes.find(livre);
  if (qui) return { id: qui.id, nom: qui.nom, livre: true, distanceKm: qui.distance_km };
  const proche = classes.find((c) => {
    const e = actifs.find((x) => x.id === c.id);
    return !!e && (e.reglages.modes.includes("a_emporter") || e.reglages.modes.includes("sur_place"));
  });
  return proche ? { id: proche.id, nom: proche.nom, livre: false, distanceKm: proche.distance_km } : null;
}

// Choix automatique de l'établissement quand plusieurs partagent le numéro :
// 1. adresse habituelle (mémoire) desservie par l'un d'eux ;
// 2. position partagée par le client ;
// 3. réponse écrite à questionPositionEtablissement (ville ou adresse,
//    géocodée). Rien de concluant : null (la question est posée).
export async function etablissementAutomatique(args: {
  actifs: EtablissementCommande[];
  candidats: CandidatEtablissement[];
  memoire: MemoireContact;
  position: { latitude: number; longitude: number; adresse: string | null } | null;
  dernierTexte: string | null;
  dernierSortant: string | null;
  // Rue en attente de sa ville (« Dans quelle ville ? ») et choix du bouton.
  rueEnAttente?: string | null;
  choix?: string | null;
  geocoder?: typeof geocoderAdresse;
  geocodage?: boolean;
}): Promise<ChoixEtablissementAuto | { texte: string; villes: string[] } | null> {
  const { actifs, candidats } = args;
  const h = args.memoire.adresse;
  if (h?.latitude != null && h.longitude != null) {
    const r = etablissementLePlusProche(actifs, candidats, { latitude: h.latitude, longitude: h.longitude, texte: h.texte, code_postal: h.code_postal, quartier: h.quartier });
    if (r?.livre) return { ...r, source: "habituelle", adresse: null };
  }
  if (args.position) {
    const r = etablissementLePlusProche(actifs, candidats, args.position);
    if (r) return { ...r, source: "position", adresse: { texte: args.position.adresse, code_postal: null, ville: null, latitude: args.position.latitude, longitude: args.position.longitude } };
  }
  const lu = (args.choix?.startsWith("VILLE:") ? args.choix.slice(6) : args.dernierTexte)?.trim() ?? "";
  const enAttente = !!args.rueEnAttente && estComplementAdresse(lu);
  const t = enAttente ? `${args.rueEnAttente}, ${lu}` : lu;
  if (t.length >= 2 && t.length <= 200 && (enAttente || questionPositionPosee(args.dernierSortant)) && (args.geocodage ?? geocodageDisponible())) {
    const origine = candidats.find((c) => c.latitude != null && c.longitude != null);
    const devise = actifs[0]?.devise ?? "EUR";
    const pays = paysEtablissement(origine ? { latitude: origine.latitude!, longitude: origine.longitude! } : null, devise);
    const autour = await chercherAutourEtablissements(t, actifs, candidats, pays, args.geocoder);
    if (autour && "villes" in autour) return { texte: t, villes: autour.villes };
    const v = autour ?? (await geocoderAdresseVerifiee(t, { pays, geocoder: args.geocoder }));
    if ("ok" in v) {
      const g = v.ok;
      const r = etablissementLePlusProche(actifs, candidats, { latitude: g.latitude, longitude: g.longitude, texte: g.adresse, code_postal: g.code_postal });
      // Rue trouvée (adresse) : gardée et confirmée sur la carte ; ville
      // seule : l'adresse sera demandée.
      const n = numeroRue(g, t);
      if (r) return { ...r, source: "adresse", adresse: { texte: n.rue, code_postal: g.code_postal, ville: g.ville, latitude: g.latitude, longitude: g.longitude, geocodee: n.rue ? n.libelle : null } };
    }
  }
  return null;
}

// Panier passé à l'établissement qui livre la nouvelle adresse : une
// phrase, puis la suite (confirmation de l'adresse sur la carte, menu ou
// récapitulatif), sans OpenAI.
export async function suiteBascule(x: ContexteExecutionRestaurant): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant } = x;
  const b = ctx.bascule;
  if (!b) return null;
  ctx.bascule = null;
  const T = ton(ctx, pieces.langue);
  const nom = nomCourtEtablissement(b.vers);
  // Aucun établissement ne livre l'adresse : pas d'annonce, le message « je
  // ne livre pas encore » nomme le restaurant où venir la chercher.
  const phrase = joindre(
    b.livre ? T(`Je te prépare ça depuis mon restaurant de ${nom}.`, `Je vous prépare ça depuis mon restaurant de ${nom}.`, `I'll prepare it at my ${nom} restaurant.`) : "",
    b.absents.length
      ? (() => {
          const liste = listeOu(b.absents, pieces.langue).replace(/ ou ([^,]+)$/, " et $1");
          const un = b.absents.length === 1;
          return T(
            un ? `${liste} n'y est pas proposé, je l'ai retiré de ton panier.` : `${liste} n'y sont pas proposés, je les ai retirés de ton panier.`,
            un ? `${liste} n'y est pas proposé, je l'ai retiré de votre panier.` : `${liste} n'y sont pas proposés, je les ai retirés de votre panier.`,
            `${b.absents.join(", ")} ${un ? "isn't" : "aren't"} available there, so I removed ${un ? "it" : "them"} from your cart.`
          );
        })()
      : ""
  );
  const run = execution(x);
  run.outils.push("choisir_etablissement");
  const e = prochaineEtape(ctx, maintenant, pieces.langue);
  if (e.etape === "recapitulatif") return suiteCommande(x, phrase, run);
  if (e.etape === "articles") return run.fin(joindre(phrase, await poserEtapeMenu(x, run, e)));
  return run.fin(joindre(phrase, poserEtape(pieces, e)));
}

// Phrase qui annonce l'établissement choisi automatiquement.
export function phraseEtablissementAuto(choix: ChoixEtablissementAuto, tu: boolean, langue: Langue = "fr"): string {
  const nom = nomCourtEtablissement(choix.nom);
  const km = choix.distanceKm != null ? String(choix.distanceKm).replace(".", ",") : null;
  if (langue === "en") return choix.livre ? `I'll prepare it at my ${nom} restaurant.` : `I don't deliver there yet. My nearest restaurant is ${nom}${km ? ` (${km} km)` : ""}: I'll prepare your order for pickup there.`;
  if (choix.livre) return tu ? `Je te prépare ça depuis mon restaurant de ${nom}.` : `Je vous prépare ça depuis mon restaurant de ${nom}.`;
  return tu
    ? `Je ne livre pas encore à cette adresse. Mon restaurant le plus proche est celui de ${nom}${km ? ` (à ${km} km)` : ""} : je te prépare ta commande à emporter.`
    : `Je ne livre pas encore à cette adresse. Mon restaurant le plus proche est celui de ${nom}${km ? ` (à ${km} km)` : ""} : je vous prépare votre commande à emporter.`;
}

// Classe les établissements du plus proche au plus loin (distance calculée
// par le serveur ; sans coordonnées : à la fin).
export function classerParDistance(candidats: CandidatEtablissement[], point: { latitude: number; longitude: number } | null) {
  return candidats
    .map((c) => ({ ...c, distance_km: point && c.latitude != null && c.longitude != null ? Math.round(distanceKm(point, { latitude: c.latitude, longitude: c.longitude }) * 10) / 10 : null }))
    .sort((a, b) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9));
}

export function listeEtablissements(classes: ReturnType<typeof classerParDistance>, langue: Langue): Interactif {
  return {
    type: "liste",
    bouton: langue === "en" ? "Choose" : "Choisir",
    items: classes.slice(0, 10).map((c) => ({
      id: `ETAB:${c.id}`,
      titre: c.nom,
      description: [c.distance_km != null ? `${String(c.distance_km).replace(".", ",")} km` : null, c.resume].filter(Boolean).join(" · "),
    })),
  };
}


// --- R1-d : frais de service et offres (calculés par le serveur) ------------------

export function offresPanier(ctx: ContexteRestaurant, code: string | null = ctx.panier.code_promo ?? null, fraisLivraison = 0): ResultatOffres {
  const e = ctx.etablissement;
  return calculerOffres({
    sousTotal: sousTotal(ctx.panier.articles),
    exp: e.reglages.experience,
    devise: e.devise,
    premiereCommande: !!ctx.premiereCommande,
    code,
    codesUtilises: ctx.codesUtilises ?? [],
    gestes: ctx.gestes ?? [],
    fraisLivraison,
    livraison: ctx.panier.mode === "livraison",
    produits: ctx.menu.categories.flatMap((c) => c.produits.map((p) => ({ id: p.id, nom: p.nom, disponible: true }))),
  });
}

export function montantsPanier(ctx: ContexteRestaurant, fraisLivraison: number) {
  const e = ctx.etablissement;
  const st = sousTotal(ctx.panier.articles);
  const fraisService = calculerFraisService(st, ctx.panier.mode, e.reglages.experience, e.devise);
  const offres = offresPanier(ctx, ctx.panier.code_promo ?? null, ctx.panier.mode === "livraison" ? fraisLivraison : 0);
  return { sousTotal: st, fraisService, offres, total: totalCommande({ sousTotal: st, fraisLivraison: ctx.panier.mode === "livraison" ? fraisLivraison : 0, fraisService, remise: offres.remise }, e.devise) };
}

// Le client renonce (« annule », « laisse tomber »…).
export function intentionAnnulation(t: string | null | undefined): boolean {
  if (!t) return false;
  return /\b(annule|annuler|annulez|annulation|laisse tomber|laissez tomber|je ne veux plus|j abandonne|finalement non|plus besoin|cancel)\b/.test(normaliser(t));
}

export function messageAbandon(tutoiement: boolean, langue: Langue): string {
  if (langue === "en") return "No problem: your order hasn't been paid, so nothing was sent to the kitchen.";
  return tutoiement
    ? "Pas de souci, ta commande n'est pas payée, donc rien n'est parti en cuisine."
    : "Pas de souci, votre commande n'est pas payée, donc rien n'est parti en cuisine.";
}

// Minimum de livraison non atteint : montant manquant précis, petits plats
// pour l'atteindre, ou passage en retrait (R1-d).
export function messageMinimum(ctx: ContexteRestaurant): { texte: string; interactif: Interactif | null } {
  const r = ctx.etablissement.reglages;
  const devise = ctx.etablissement.devise;
  const manque = Math.max(0, r.livraison.minimum - sousTotal(ctx.panier.articles));
  const tu = !!ctx.tutoiement;
  const dans = new Set(ctx.panier.articles.map((x) => x.ref_id));
  const petits = ctx.menu.categories
    .flatMap((c) => c.produits)
    .filter((x) => !dans.has(x.id) && !(x.options ?? []).some((o) => o.obligatoire))
    .sort((x, y) => Math.abs(x.prix - manque) - Math.abs(y.prix - manque) || x.prix - y.prix)
    .slice(0, 2);
  const retrait = r.modes.includes("a_emporter");
  const idees = petits.map((x) => `${x.nom} (${formaterPrix(x.prix, devise)})`).join(" ou ");
  const texte =
    `Il manque ${formaterPrix(manque, devise)} pour la livraison (minimum ${formaterPrix(r.livraison.minimum, devise)}).` +
    (idees ? ` ${tu ? "Tu peux ajouter" : "Vous pouvez ajouter"} par exemple ${idees}` : "") +
    (retrait ? `${idees ? ", ou" : ` ${tu ? "Tu peux aussi" : "Vous pouvez aussi"}`} passer la récupérer.` : idees ? "." : "");
  const boutons = [...petits.map((x) => ({ id: `AJOUTER:${x.ref}`, titre: `+ ${x.nom}` })), ...(retrait ? [{ id: "MODE:a_emporter", titre: "Passer en retrait" }] : [])].slice(0, 3);
  return { texte, interactif: ctx.interactifs && boutons.length ? { type: "boutons", boutons } : null };
}

// Vente additionnelle en carrousel (R1-d) : le plat proposé et, s'il y en a,
// une ou deux autres idées avec photo (carrousel : 2 cartes au moins chez
// Meta). Une seule proposition par commande. Boutons « Ajouter » et « Non
// merci » sur chaque carte ; repli en boutons simples si refusé.
// Carte de la vente additionnelle proposée avant le récapitulatif : photo du
// plat (URL signée 1 h), texte du message et boutons ; null sans photo
// (boutons simples alors).
export async function carteVente(supabase: SupabaseClient, ctx: ContexteRestaurant, ref: string, boutons: { id: string; titre: string }[], repli: Interactif): Promise<Interactif | null> {
  const produit = ctx.menu.categories.flatMap((c) => c.produits).find((x) => x.ref === ref);
  const chemin = produit ? ctx.photos?.[produit.id] : null;
  if (!produit || !chemin) return null;
  void supabase;
  // Adresse stable servie par AkilAI (variable courte « <jeton>.jpg ») : voir
  // photo-publique.ts (photo absente de la carte du 29/12).
  return { type: "carte", image: urlPhotoProduit(produit.id, chemin), base_image: basePhotoProduit(), boutons, repli };
}

export async function carrouselVente(supabase: SupabaseClient, ctx: ContexteRestaurant, ref: string, langue: Langue, repli: Interactif, apresRecap = false): Promise<Interactif | null> {
  const photos = ctx.photos ?? {};
  const produits = ctx.menu.categories.flatMap((c) => c.produits);
  const premier = produits.find((x) => x.ref === ref) ?? null;
  if (!premier || !photos[premier.id]) return null;
  const dans = new Set(ctx.panier.articles.map((a) => a.ref_id));
  const autres = produits
    .filter((x) => x.id !== premier.id && photos[x.id] && !dans.has(x.id) && !(x.options ?? []).some((o) => o.obligatoire))
    .sort((x, y) => x.prix - y.prix)
    .slice(0, 2);
  const choisis = [premier, ...autres];
  if (choisis.length < 2) return null;
  void supabase;
  const urls: Record<string, string> = Object.fromEntries(choisis.map((x) => [photos[x.id], urlPhotoProduit(x.id, photos[x.id])]));
  const cartes = choisis
    .filter((x) => urls[photos[x.id]])
    .map((x) => ({
      titre: x.nom,
      corps: `${x.description ? `${couper(x.description, 90)} — ` : ""}${formaterPrix(x.prix, ctx.etablissement.devise)}`,
      image: urls[photos[x.id]],
      // Après le récapitulatif : « Ajouter » seul (VENTE:<ref>) ; avant :
      // « Ajouter » + « Non merci » (VENTE_NON, jamais VALIDER).
      boutons: apresRecap
        ? [{ id: `VENTE:${x.ref}`, titre: langue === "en" ? "Add" : "Ajouter" }]
        : [{ id: `AJOUTER:${x.ref}`, titre: langue === "en" ? "Add" : "Ajouter" }, { id: "VENTE_NON", titre: langue === "en" ? "No thanks" : "Non merci" }],
    }));
  return cartes.length >= 2 ? { type: "carrousel", cartes, repli } : null;
}

// --- Clics et choix traités par le serveur, sans l'IA ----------------------------
//
// Boutons et éléments de liste WhatsApp (« Voir le menu », un plat, « Ajouter
// autre chose », « Voir le panier », « Valider la commande », « Non merci »,
// « Je confirme », « Modifier », le mode, la confirmation d'adresse) : leur
// suite est entièrement déterminée par le panier, le serveur l'écrit et
// l'envoie sans appel à OpenAI (moins de 5 s). Renvoie null quand la suite
// demande l'IA (option obligatoire à choisir, devis de livraison refusé…).

export type ReponseServeur = { texte: string; outils: string[] };

// Vente additionnelle proposée après le récapitulatif (une seule fois),
// envoyée juste après lui avec la carte photo.
export function texteVenteApres(prop: ReturnType<typeof propositionVente>, ctx: ContexteRestaurant, langue: Langue): string | null {
  const T = ton(ctx, langue);
  const prix = (v: number) => formaterPrix(v, ctx.etablissement.devise);
  switch (prop.type) {
    case "suggestion":
    case "boisson_dessert": {
      const plat = ctx.menu.categories.flatMap((c) => c.produits.map((y) => ({ y, c: c.nom }))).find((z) => z.y.ref === prop.ref);
      const nature = natureVente(prop.nom, plat?.c ?? "");
      const accroche = nature === "boisson" ? T("Une boisson avec ça ?", "Une boisson avec cela ?", "A drink with that?") : nature === "dessert" ? T("Une petite douceur pour finir ?", "Une petite douceur pour finir ?", "Something sweet to finish?") : T("Envie d'un petit plus ?", "Envie d'un petit plus ?", "Fancy a little extra?");
      return `${accroche} ${prop.nom} (${prix(prop.prix)})`;
    }
    case "formule":
      return T(`Astuce : en formule ${prop.nom}, tu économises ${prix(prop.economie)}.`, `Astuce : en formule ${prop.nom}, vous économisez ${prix(prop.economie)}.`, `Tip: as the ${prop.nom} combo you'd save ${prix(prop.economie)}.`);
    case "livraison_offerte":
      return T(`Plus que ${prix(prop.manque)} et la livraison est offerte !`, `Plus que ${prix(prop.manque)} et la livraison est offerte !`, `Only ${prix(prop.manque)} more for free delivery!`);
    default:
      return null;
  }
}

// Résumé en une phrase des articles du panier (« 2 Burger Royal et 1
// Tiramisu »), avec le produit offert s'il y en a un.
export function resumeArticles(ctx: ContexteRestaurant, langue: Langue): string {
  const lignes = regrouperArticles(ctx.panier.articles).map((a) => `${a.quantite} ${a.nom}`);
  const et = langue === "en" ? "and" : "et";
  let t = lignes.length <= 1 ? (lignes[0] ?? "") : `${lignes.slice(0, -1).join(", ")} ${et} ${lignes[lignes.length - 1]}`;
  const offert = offresPanier(ctx).produitOffert;
  if (offert) t += langue === "en" ? `, plus a free ${offert.nom}` : `, avec ${ctx.tutoiement ? "ton" : "votre"} ${offert.nom} offert`;
  return t;
}

// Invitation à composer la commande, juste après le mode et l'adresse
// (parcours du 25/12 à 16:03) : une phrase courte avec le bouton « Voir le
// menu ». Ni délai ni frais ici (ils sont au récapitulatif) ; seuls le
// minimum de commande et les offres en cours, qui influencent le choix des
// plats, en une demi-phrase. Le restaurant n'est jamais nommé ici : il est
// annoncé une seule fois par commande, au moment où il est choisi.
export function messageConditions(ctx: ContexteRestaurant, maintenant: Date, langue: Langue = "fr"): string {
  const p = ctx.panier;
  const r = ctx.etablissement.reglages;
  const prix = (v: number) => formaterPrix(v, ctx.etablissement.devise);
  const T = ton(ctx, langue);
  const en = langue === "en";
  const parties: string[] = [];
  if (p.mode === "sur_place" && p.table_nom) parties.push(en ? `Table ${p.table_nom}, noted.` : `Table ${p.table_nom}, c'est noté.`);
  if (!ctx.evaluation.ouvert && ctx.evaluation.premier) {
    const h = libelleCreneau(ctx.evaluation.premier, maintenant, ctx.creneaux.fuseau);
    parties.push(T(`Je suis fermé pour le moment : je te la prépare pour ${h} au plus tôt.`, `Je suis fermé pour le moment : je vous la prépare pour ${h} au plus tôt.`, `We're closed right now: I'll have it ready for ${h} at the earliest.`));
  }
  // Offres en cours.
  const offres: string[] = [];
  const of = r.experience.offres;
  if (of.bienvenue.actif && ctx.premiereCommande) {
    const val = of.bienvenue.type === "pourcentage" ? `-${String(of.bienvenue.valeur).replace(".", ",")} %` : `-${prix(of.bienvenue.valeur)}`;
    offres.push(`${val} ${T("sur ta première commande", "sur votre première commande", "on your first order")}${of.bienvenue.minimum > 0 ? ` ${en ? "from" : "dès"} ${prix(of.bienvenue.minimum)}` : ""}`);
  }
  if (of.produit_offert.actif && of.produit_offert.produit_id) {
    const plat = ctx.menu.categories.flatMap((c) => c.produits).find((y) => y.id === of.produit_offert.produit_id);
    if (plat) offres.push(`${plat.nom} ${en ? "free from" : "offert dès"} ${prix(of.produit_offert.seuil)}`);
  }
  if (p.mode === "livraison" && !fraisAuTarifPrestataire(r.livraison) && r.livraison.seuil_gratuit != null && p.adresse) {
    const res = zonePour(p.adresse, r.livraison.zones, ctx.origine);
    if (res && "zone" in res && res.zone.frais > 0) offres.push(`${en ? "free delivery from" : "livraison offerte dès"} ${prix(r.livraison.seuil_gratuit)}`);
  }
  const geste = (ctx.gestes ?? []).find((g) => new Date(g.expire_le).getTime() >= maintenant.getTime() && !(ctx.codesUtilises ?? []).includes(g.code));
  if (geste) offres.push(T(`ton code ${geste.code} s'applique tout seul`, `votre code ${geste.code} s'applique tout seul`, `your code ${geste.code} applies automatically`));
  if (offres.length) {
    const t = listeEt(offres, langue);
    parties.push(`${t.charAt(0).toUpperCase()}${t.slice(1)} 🎁`);
  }
  const minimum = p.mode === "livraison" && r.livraison.minimum > 0 ? ` (minimum ${prix(r.livraison.minimum)})` : "";
  parties.push(T(`Choisis tes plats dans le menu${minimum}, ou écris-moi ta commande 👇`, `Choisissez vos plats dans le menu${minimum}, ou écrivez-moi votre commande 👇`, `Pick your dishes from the menu${minimum}, or just type your order 👇`));
  return parties.join(" ");
}

function listeEt(mots: string[], langue: Langue) {
  if (mots.length <= 1) return mots[0] ?? "";
  return `${mots.slice(0, -1).join(", ")} ${langue === "en" ? "and" : "et"} ${mots[mots.length - 1]}`;
}

// Phrase de vente additionnelle écrite par le serveur (la proposition est
// choisie par propositionVente).
export function texteVente(prop: ReturnType<typeof propositionVente>, ctx: ContexteRestaurant, langue: Langue): string | null {
  const tu = !!ctx.tutoiement;
  const devise = ctx.etablissement.devise;
  const en = langue === "en";
  switch (prop.type) {
    case "suggestion":
    case "boisson_dessert":
      return en
        ? `Would you like to add ${prop.nom} (${formaterPrix(prop.prix, devise)})?`
        : prop.type === "suggestion"
          ? `${prop.nom} (${formaterPrix(prop.prix, devise)}) va très bien avec ${tu ? "ta" : "votre"} commande. ${tu ? "Je te l'ajoute ?" : "Je vous l'ajoute ?"}`
          : `${tu ? "Tu veux" : "Souhaitez-vous"} ajouter ${prop.nom} (${formaterPrix(prop.prix, devise)}) pour accompagner ?`;
    case "formule":
      return en
        ? `Tip: as the ${prop.nom} combo you would save ${formaterPrix(prop.economie, devise)}. Shall I switch?`
        : `Bon plan : en formule ${prop.nom}, ${tu ? "tu économises" : "vous économisez"} ${formaterPrix(prop.economie, devise)}. ${tu ? "Je fais le changement ?" : "Je fais le changement ?"}`;
    case "livraison_offerte":
      return en
        ? `Only ${formaterPrix(prop.manque, devise)} more and delivery is free. Add something?`
        : `Plus que ${formaterPrix(prop.manque, devise)} et la livraison est offerte. ${tu ? "Tu veux ajouter quelque chose ?" : "Souhaitez-vous ajouter quelque chose ?"}`;
    default:
      return null;
  }
}

function joindre(...parties: (string | null | undefined)[]) {
  return parties.filter((x) => x && x.trim()).join(" ");
}

type Execution = {
  outils: string[];
  exec: (nom: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  fin: (texte: string) => ReponseServeur;
};

function execution(x: ContexteExecutionRestaurant): Execution {
  const outils: string[] = [];
  return {
    outils,
    exec: async (nom, args = {}) => {
      outils.push(nom);
      return JSON.parse(await executerOutilRestaurant(nom, JSON.stringify(args), x)) as Record<string, unknown>;
    },
    fin: (texte) => ({ texte, outils }),
  };
}

// Pose une étape ; l'étape « articles » (message de conditions) reçoit le
// menu : Flow WhatsApp, sinon la liste, avec les dernières commandes du
// client juste avant s'il en a.
export async function poserEtapeMenu(x: ContexteExecutionRestaurant, run: Execution, e: QuestionEtape, forme: "texte" | "rappel" | "explication" = "texte"): Promise<string> {
  const { ctx, pieces } = x;
  const texte = poserEtape(pieces, e, forme);
  if (e.etape !== "articles" || !ctx.interactifs) return texte;
  await run.exec("consulter_menu");
  if (!pieces.interactif) pieces.interactif = e.interactif;
  // Liste en repli du menu WhatsApp : « Comme la dernière fois » en tête
  // (les dernières commandes sont dans le menu WhatsApp lui-même).
  const ligne = ligneCommeDerniereFois(ctx, pieces.langue);
  if (ligne && pieces.interactif?.type === "liste" && !pieces.interactif.items.some((i) => i.id === ID_BOUTON_RECOMMANDER)) {
    pieces.interactif = { ...pieces.interactif, items: [ligne, ...pieces.interactif.items].slice(0, 10) };
  }
  pieces.etapePosee = "articles";
  return texte;
}

// Pause « jusqu'à la reprise » : un seul message, sans invitation à commander
// (même règle que la boutique). null : pas de pause, ou pause à durée connue,
// pendant laquelle la commande est préparée pour la reprise.
export function messagePauseRestaurant(ctx: ContexteRestaurant, maintenant: Date, langue: Langue = "fr"): string | null {
  if (!estPauseSansReprise(ctx.evaluation.pauseJusqua, maintenant)) return null;
  return ton(ctx, langue)("Je ne prends pas de commande pour le moment 🙏 Écris-moi un peu plus tard.", "Je ne prends pas de commande pour le moment 🙏 Écrivez-moi un peu plus tard.", "I'm not taking orders at the moment 🙏 Please message me a little later.");
}

// Menu demandé pendant cette pause : montré sans inviter à commander.
export function texteMenu(ctx: ContexteRestaurant, maintenant: Date, langue: Langue, texte: string): string {
  const pause = messagePauseRestaurant(ctx, maintenant, langue);
  return pause ? `${langue === "en" ? "Here is the menu" : "Voici le menu"} 👇 ${pause}` : texte;
}

// Pendant cette pause : le message du client commence ou continue-t-il une
// commande ? Le menu, le panier et les questions passent.
export function commandePendantPause(ctx: ContexteRestaurant, maintenant: Date): boolean {
  if (ctx.flowTermine) return ctx.panier.articles.length > 0;
  if (ctx.boutonAncien) return false;
  if (ctx.choix) return !/^(MENU|PANIER|CAT:|AJOUT_COMMANDE:|[PF]\d+|AJOUTER:)/i.test(ctx.choix);
  const t = ctx.dernierMessage;
  if (ctx.tableDetectee || demandePareil(t) || (intentionCommande(t) && !demandeMenuExplicite(t))) return true;
  const etape = etapeAttendueValide(ctx.panier, maintenant);
  return !!etape && etape !== "articles" && !!t && !horsEtape(t, ctx.menu) && !demandeMenuExplicite(t);
}

// Suite de la commande écrite par le serveur : la prochaine étape
// (question, ou invitation à choisir ses plats avec le menu), ou le
// récapitulatif (avec la vente additionnelle intégrée). Toujours un seul
// message : le préfixe (« Très bon choix ! 😋 ») est placé devant.
export async function suiteCommande(x: ContexteExecutionRestaurant, prefixe: string, run: Execution = execution(x)): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant } = x;
  const p = ctx.panier;
  const pause = messagePauseRestaurant(ctx, maintenant, pieces.langue);
  if (pause) {
    pieces.interactif = null;
    pieces.etapePosee = null;
    return run.fin(pause);
  }
  // Un seul moyen de paiement possible pour ce mode : choisi d'office (il
  // figure au récapitulatif que le client confirme).
  if (p.mode && !p.paiement) {
    const possibles = paiementsPossibles(p.mode, ctx.etablissement.reglages.paiement, !!ctx.etablissement.reglages.paiement_connecte, parPrestataire(ctx.etablissement.reglages.livraison));
    if (possibles.length === 1) {
      p.paiement = possibles[0];
      await sauverPanier(x.supabase, ctx, maintenant);
    }
  }
  let e = prochaineEtape(ctx, maintenant, pieces.langue);
  if (e.etape !== "recapitulatif") {
    // Invitation à choisir ses plats après une phrase : sans « Parfait ! ».
    if (e.etape === "articles" && prefixe.trim()) e = { ...e, texte: messageConditions(ctx, maintenant, pieces.langue) };
    return run.fin(joindre(prefixe, await poserEtapeMenu(x, run, e)));
  }
  if (validationDemandee(p)) return validerDirectement(x, run, prefixe);
  run.outils.push("gerer_panier");
  const r = await faireRecapitulatif(x, true);
  if (r.succes && pieces.recap) {
    // Proposition de vente envoyée avant le récapitulatif : la réponse libre
    // (« oui », « non merci ») va à l'assistant, pas à la confirmation.
    if (!r.vente_proposee) pieces.etapePosee = "confirmation";
    // Un seul message : la phrase éventuelle, puis le récapitulatif.
    return run.fin(prefixe.trim() ? `${prefixe.trim()}\n\n${pieces.recap}` : pieces.recap);
  }
  // Récapitulatif impossible (devis de livraison refusé…) : l'IA explique.
  return null;
}

// Début d'une commande (« je veux commander », QR de table, restaurant
// choisi) : un seul message, une seule question (parcours du 25/12 à
// 16:03). Client déjà livré : « Avec plaisir Mohamed ! 😊 Je te livre au
// 6 rue de la Pomme comme d'habitude, ou tu passes la récupérer ? » ;
// nouveau client : « Avec plaisir ! 😊 Tu veux te faire livrer ou passer
// récupérer ? » ; table : directement l'invitation à choisir ses plats.
export async function debutCommande(x: ContexteExecutionRestaurant, prefixeDonne?: string): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant, supabase } = x;
  const p = ctx.panier;
  if (p.articles.length > 0) return null;
  const run = execution(x);
  const pause = messagePauseRestaurant(ctx, maintenant, pieces.langue);
  if (pause) return run.fin(pause);
  const T = ton(ctx, pieces.langue);
  const prenom = prenomPlausible(ctx.contact.nom?.split(/\s+/)[0]);
  const prefixe = prefixeDonne ?? T(`Avec plaisir${prenom ? ` ${prenom}` : ""} ! 😊`, `Avec plaisir${prenom ? ` ${prenom}` : ""} ! 😊`, `With pleasure${prenom ? ` ${prenom}` : ""}! 😊`);
  await sauverPanier(supabase, ctx, maintenant);
  let e = prochaineEtape(ctx, maintenant, pieces.langue);
  // Table ou mode déjà connu : l'invitation suit la salutation, sans « Parfait ! ».
  if (e.etape === "articles") e = { ...e, texte: messageConditions(ctx, maintenant, pieces.langue) };
  const texte = await poserEtapeMenu(x, run, e);
  return run.fin(joindre(prefixe, texte));
}

// « Pareil que la dernière fois », « comme d'hab » écrit librement : la
// dernière commande refaite, puis le récapitulatif s'il ne manque rien.
export function demandePareil(t: string | null | undefined): boolean {
  if (!t || t.length > 80) return false;
  const x = normaliser(t);
  return /\b(pareil|comme (la )?(derniere|dernier) fois|comme d ?hab(itude)?|la meme (chose|commande)|meme commande|same as last time|same again|the usual)\b/.test(x);
}

// Retour du menu WhatsApp (« Valider ma commande ») : une phrase qui
// résume la commande, puis la suite (le récapitulatif si le mode et
// l'adresse sont déjà connus, sinon la prochaine question).
export async function suiteApresMenu(x: ContexteExecutionRestaurant): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant } = x;
  const T = ton(ctx, pieces.langue);
  const run = execution(x);
  if (ctx.panier.articles.length === 0) return run.fin(T("Ton panier est vide. Tu peux rouvrir le menu quand tu veux.", "Votre panier est vide. Vous pouvez rouvrir le menu quand vous voulez.", "Your cart is empty. You can open the menu again whenever you like."));
  // « Valider ma commande » du menu WhatsApp vaut confirmation, comme le
  // bouton « Valider la commande » : pas de « Je lance ta commande ? ».
  ctx.panier.validation_demandee = empreinteArticles(ctx.panier.articles);
  await sauverPanier(x.supabase, ctx, maintenant);
  const resume = resumeArticles(ctx, pieces.langue);
  const e = prochaineEtape(ctx, maintenant, pieces.langue);
  // Paiement choisi d'office par suiteCommande (un seul moyen) : le
  // récapitulatif suit directement.
  const p = ctx.panier;
  const paiementUnique =
    e.etape === "paiement" && !!p.mode && paiementsPossibles(p.mode, ctx.etablissement.reglages.paiement, !!ctx.etablissement.reglages.paiement_connecte, parPrestataire(ctx.etablissement.reglages.livraison)).length === 1;
  // Le récapitulatif liste déjà les plats : une phrase courte avant lui ;
  // sinon le résumé des plats avant la question suivante.
  const phrase = e.etape === "recapitulatif" || paiementUnique ? T("Très bon choix ! 😋", "Très bon choix ! 😋", "Great choice! 😋") : `${resume}${T(", c'est noté !", ", c'est noté !", ", noted!")}`;
  return suiteCommande(x, phrase, run);
}

// Commande habituelle (mémoire client) : le client qui a déjà commandé et
// écrit « je voudrais commander » se voit proposer sa dernière commande,
// refaite avec le menu actuel (panierDepuisCommande : plats encore
// disponibles, prix actuels). « Oui » = bouton « Recommander pareil » de la
// relance R4 (même identifiant, même traitement), « Voir le menu » = MENU.
export function propositionHabituelle(ctx: ContexteRestaurant, langue: Langue): { texte: string; interactif: Interactif } | null {
  if (ctx.panier.articles.length > 0) return null;
  const T = ton(ctx, langue);
  const en = langue === "en";
  const devise = ctx.etablissement.devise;
  // Contenu résumé, prix actuel et plats indisponibles de chaque commande.
  const refaites = (ctx.dernieresCommandes?.length ? ctx.dernieresCommandes : ctx.derniereCommande ? [ctx.derniereCommande] : [])
    .map((d) => {
      const refait = panierDepuisCommande(ctx.menu, Array.isArray(d.articles) ? (d.articles as ArticlePanier[]) : []);
      const lignes = regrouperArticles(refait.articles);
      return {
        d,
        refait,
        contenu: lignes.map((a) => `${a.quantite} × ${a.nom}${a.options.length ? ` (${a.options.map((o) => o.nom).join(", ")})` : ""}`).join(", "),
        court: lignes.map((a) => `${a.quantite > 1 ? `${a.quantite} ` : ""}${a.nom}`).join(", "),
        total: formaterPrix(sousTotal(refait.articles), devise),
      };
    })
    .filter((r) => r.refait.articles.length > 0);
  if (!refaites.length) return null;
  const absentsDe = (absents: string[]) =>
    absents.length ? T(` ${absents.join(", ")} n'est plus disponible pour l'instant.`, ` ${absents.join(", ")} n'est plus disponible pour l'instant.`, ` ${absents.join(", ")} is not available right now.`) : "";
  // Une seule commande passée : question simple, deux boutons.
  if (refaites.length === 1) {
    const r = refaites[0];
    return {
      texte: T(`Comme la dernière fois ? ${r.contenu}, soit ${r.total} au prix actuel.${absentsDe(r.refait.absents)}`, `Comme la dernière fois ? ${r.contenu}, soit ${r.total} au prix actuel.${absentsDe(r.refait.absents)}`, `Same as last time? ${r.contenu}, ${r.total} at today's prices.${absentsDe(r.refait.absents)}`),
      interactif: { type: "boutons", boutons: [{ id: ID_BOUTON_RECOMMANDER, titre: en ? "Yes" : "Oui" }, { id: "MENU", titre: en ? "See the menu" : "Voir le menu" }] },
    };
  }
  // Plusieurs commandes différentes : liste des 3 dernières + « Voir le menu ».
  // Le contenu n'est écrit qu'une fois, dans la liste (titre court avec le
  // prix, détail complet dans la description) : le texte ne la répète pas.
  return {
    texte: T("Une de tes dernières commandes ? (prix actuels)", "Une de vos dernières commandes ? (prix actuels)", "One of your recent orders? (today's prices)"),
    interactif: {
      type: "liste",
      bouton: en ? "Choose" : "Choisir",
      items: [
        ...refaites.map((r) => ({
          id: `${PREFIXE_RECOMMANDER}${r.d.id}`,
          titre: titreCommandeCourt(regrouperArticles(r.refait.articles), r.total),
          description: couperTexte(
            `${r.contenu}${r.refait.absents.length ? T(` · ${r.refait.absents.join(", ")} : plus disponible`, ` · ${r.refait.absents.join(", ")} : plus disponible`, ` · ${r.refait.absents.join(", ")}: not available`) : ""}`,
            72,
          ),
        })),
        { id: "MENU", titre: en ? "See the menu" : "Voir le menu", description: en ? "Order something else" : "Commander autre chose" },
      ],
    },
  };
}

// Ligne « Comme la dernière fois » de la liste du menu (dernière commande
// refaite au prix actuel), ou rien sans commande précédente.
export function ligneCommeDerniereFois(ctx: ContexteRestaurant, langue: Langue): { id: string; titre: string; description: string } | null {
  if (ctx.panier.articles.length > 0) return null;
  const d = ctx.derniereCommande ?? ctx.dernieresCommandes?.[0];
  if (!d) return null;
  const refait = panierDepuisCommande(ctx.menu, Array.isArray(d.articles) ? (d.articles as ArticlePanier[]) : []);
  if (!refait.articles.length) return null;
  const lignes = regrouperArticles(refait.articles);
  const contenu = lignes.map((a) => `${a.quantite} × ${a.nom}`).join(", ");
  return {
    id: ID_BOUTON_RECOMMANDER,
    titre: langue === "en" ? "Same as last time" : "Comme la dernière fois",
    description: couperTexte(`${contenu} · ${formaterPrix(sousTotal(refait.articles), ctx.etablissement.devise)}`, 72),
  };
}

// Titre d'une ligne de liste WhatsApp (24 caractères au plus) : premiers mots
// des plats reliés par « + », puis le prix (« Burger + Coca · 15,50 € ») ;
// trop long → premier plat et « +N » (« 2 Burger +2 · 31,00 € »).
export function titreCommandeCourt(lignes: { nom: string; quantite: number }[], total: string, max = 24): string {
  const court = (a: { nom: string; quantite: number }) => `${a.quantite > 1 ? `${a.quantite} ` : ""}${a.nom.trim().split(/[\s\-–,()]+/)[0] || a.nom.trim()}`;
  const fin = ` · ${total}`;
  const tous = `${lignes.map(court).join(" + ")}${fin}`;
  if (tous.length <= max) return tous;
  const reste = lignes.length > 1 ? ` +${lignes.length - 1}` : "";
  const place = max - fin.length - reste.length;
  const premier = court(lignes[0] ?? { nom: "", quantite: 1 });
  if (place >= 3) return `${premier.length <= place ? premier : `${premier.slice(0, place - 1).trimEnd()}…`}${reste}${fin}`;
  return couperTexte(tous, max);
}

const couperTexte = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`);

// Panier refait depuis la dernière commande du client : chaque plat est
// recherché dans le menu actuel (disponible maintenant, prix actuel, mêmes
// options si elles existent encore) ; les plats absents sont signalés.
export function panierDepuisCommande(menu: MenuCompact, articles: ArticlePanier[]): { articles: ArticlePanier[]; absents: string[] } {
  const retenus: ArticlePanier[] = [];
  const absents: string[] = [];
  // Par identifiant, sinon par nom (panier passé à un autre établissement :
  // mêmes plats, autres identifiants).
  const produits = menu.categories.flatMap((c) => c.produits);
  const refProduit = (id: string, nom?: string) => produits.find((p) => p.id === id)?.ref ?? (nom ? produits.find((p) => normaliser(p.nom) === normaliser(nom))?.ref : undefined);
  for (const a of articles) {
    if (a.prix_unitaire === 0 && / \(offert\)$/.test(a.nom)) continue;
    const ref = a.type === "formule" ? (menu.formules.find((f) => f.id === a.ref_id) ?? menu.formules.find((f) => normaliser(f.nom) === normaliser(a.nom)))?.ref : refProduit(a.ref_id, a.nom);
    if (!ref) {
      absents.push(a.nom);
      continue;
    }
    const r = construireArticle(menu, {
      ref,
      quantite: a.quantite,
      options: a.options.map((o) => o.nom),
      choix: a.choix.map((c) => refProduit(c.produit_id, c.nom)).filter((x): x is string => !!x),
      remarque: a.remarque,
    });
    if ("erreur" in r) absents.push(a.nom);
    else retenus.push(r.article);
  }
  return { articles: retenus, absents };
}

// « Pareil que la dernière fois » écrit librement (panier vide) : dernière
// commande refaite et, si elle était livrée à l'adresse habituelle encore
// desservie, même adresse : récapitulatif direct (le client corrige en
// l'écrivant).
export async function pareilQueLaDerniereFois(x: ContexteExecutionRestaurant): Promise<ReponseServeur | null> {
  const { ctx, maintenant } = x;
  const p = ctx.panier;
  if (p.articles.length > 0 || !ctx.derniereCommande) return null;
  const r = ctx.etablissement.reglages;
  if (!p.mode && ctx.derniereCommande.mode === "livraison" && r.modes.includes("livraison") && ctx.contact.memoire?.adresse?.texte) {
    appliquerChoix("ADRESSE_HABITUELLE", p, ctx.etablissement, ctx.menu, ctx.contact.memoire);
    const a = analyserPanier(ctx, maintenant);
    if (a.manquant.some((m) => /^(l'adresse|le code postal|le quartier|une adresse|la position)/.test(m))) {
      p.mode = null;
      p.adresse = null;
    }
  }
  return recommanderPareil(x, execution(x));
}

async function recommanderPareil(x: ContexteExecutionRestaurant, run: Execution, commandeId: string | null = null): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant, supabase } = x;
  const T = ton(ctx, pieces.langue);
  // Commande choisie dans la liste (une des 3 dernières) ou la dernière.
  const choisie = commandeId
    ? (ctx.dernieresCommandes ?? []).find((c) => c.id === commandeId) ??
      (ctx.contactId ? ((await dernieresCommandesValides(supabase, ctx.gestionnaireId, ctx.contactId, ctx.etablissement.id, ctx.contact.memoire?.oubli_le)).find((c) => c.id === commandeId) ?? null) : null)
    : null;
  const derniere = choisie ?? ctx.derniereCommande ?? (ctx.contactId ? await derniereCommandeValide(supabase, ctx.gestionnaireId, ctx.contactId, ctx.etablissement.id, ctx.contact.memoire?.oubli_le) : null);
  const articles = Array.isArray(derniere?.articles) ? (derniere!.articles as ArticlePanier[]) : [];
  const refait = panierDepuisCommande(ctx.menu, articles);
  if (!derniere || !refait.articles.length) {
    await run.exec("consulter_menu");
    return run.fin(
      derniere
        ? T("Les plats de ta dernière commande ne sont plus disponibles en ce moment. Choisis dans le menu 👇", "Les plats de votre dernière commande ne sont plus disponibles en ce moment. Choisissez dans le menu 👇", "The dishes from your last order are not available right now. Pick from the menu 👇")
        : T("Je ne retrouve pas ta dernière commande. Choisis dans le menu 👇", "Je ne retrouve pas votre dernière commande. Choisissez dans le menu 👇", "I can't find your last order. Pick from the menu 👇")
    );
  }
  const p = ctx.panier;
  p.articles = refait.articles;
  const modes = ctx.etablissement.reglages.modes;
  // Même mode que la dernière fois (sauf sur place : la table change). En
  // livraison, l'adresse est demandée de nouveau (test du 23/12, 19:36 :
  // reprise sans question) : « Livrer au … ? » avec « Oui, livrer ici »,
  // « Autre adresse » et « À emporter », avant le récapitulatif.
  // Mode (et adresse) déjà choisis au début de cette commande : gardés.
  const dejaChoisi = !!p.mode && (p.mode !== "livraison" || !!p.adresse?.texte);
  if (!dejaChoisi) {
    p.mode = derniere.mode !== "sur_place" && (modes as string[]).includes(derniere.mode) ? (derniere.mode as ModeCommande) : null;
    p.adresse = null;
    p.adresse_habituelle_refusee = false;
  }
  if (!dejaChoisi && p.mode === "livraison" && !ctx.contact.memoire?.adresse?.texte && derniere.adresse && typeof derniere.adresse === "object") {
    // Adresse de la commande reprise (mémoire vide) : proposée de la même
    // façon que l'adresse habituelle, pour ce tour seulement.
    const ad = derniere.adresse as AdresseLivraison;
    if (ad.texte) ctx.contact.memoire = { ...(ctx.contact.memoire ?? {}), adresse: { texte: ad.texte, quartier: ad.quartier ?? null, code_postal: ad.code_postal ?? null, ville: ad.ville ?? null, latitude: ad.latitude ?? null, longitude: ad.longitude ?? null, enregistree_le: maintenant.toISOString() } };
  }
  // Récapitulatif direct : pas de vente additionnelle.
  p.vente_additionnelle = "aucune";
  p.recap_empreinte = null;
  p.recap_le = null;
  await sauverPanier(supabase, ctx, maintenant);
  run.outils.push("gerer_panier");
  noterAction(pieces, ctx, maintenant, "ajouter");
  const absents = refait.absents.length
    ? T(` (${refait.absents.join(", ")} : plus disponible pour l'instant)`, ` (${refait.absents.join(", ")} : plus disponible pour l'instant)`, ` (${refait.absents.join(", ")}: not available right now)`)
    : "";
  return suiteCommande(x, T(`C'est noté, je reprends ta dernière commande${absents}.`, `C'est noté, je reprends votre dernière commande${absents}.`, `Sure, I've added your last order${absents}.`), run);
}

// Plat ajouté d'un appui (ou d'un « oui » à la proposition) : question
// d'option s'il le faut (un message à boutons), sinon « Thé glacé pêche
// ajouté ✓ » et le récapitulatif à jour pour la vente additionnelle, ou
// « Tu veux autre chose ? » pour un plat ajouté du menu.
async function reponseAjoutPlat(x: ContexteExecutionRestaurant, run: ReturnType<typeof execution>, choix: string, ap: ContexteRestaurant["choixApplique"]): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant } = x;
  const p = ctx.panier;
  const tu = !!ctx.tutoiement;
  const en = pieces.langue === "en";
  const plat = lireChoixPlat(choix);
  if (!plat) return null;
  if (ap?.question) {
    const q = ap.question;
    const devise = ctx.etablissement.devise;
    const libelle = (o: { nom: string; prix: number }) => {
      const avec = o.prix ? `${o.nom} +${formaterPrix(o.prix, devise)}` : o.nom;
      return avec.length <= LIMITES_INTERACTIF.titreBouton ? avec : couper(o.nom, LIMITES_INTERACTIF.titreBouton);
    };
    const ids = q.options.map((_, i) => `${q.prefixe}${q.ref}~${[...q.choisis, i].join(".")}`);
    if (ctx.interactifs) {
      pieces.interactif =
        q.options.length <= LIMITES_INTERACTIF.boutons
          ? { type: "boutons", boutons: q.options.map((o, i) => ({ id: ids[i], titre: libelle(o) })) }
          : { type: "liste", bouton: en ? "Choose" : "Choisir", items: q.options.slice(0, LIMITES_INTERACTIF.lignes).map((o, i) => ({ id: ids[i], titre: couper(o.nom, LIMITES_INTERACTIF.titreLigne), ...(o.prix ? { description: `+${formaterPrix(o.prix, devise)}` } : {}) })) };
    }
    // La proposition reste attendue : un « non » écrit passe toujours.
    if (p.vente_detail?.ref_id) pieces.etapePosee = "vente";
    return run.fin(en ? `${q.groupe} for your ${q.nom}?` : `${q.groupe} pour ${tu ? "ton" : "votre"} ${q.nom} ?`);
  }
  if (!ap?.succes) return null;
  run.outils.push("gerer_panier");
  noterAction(pieces, ctx, maintenant, "ajouter");
  const nom = /^1 × (.+?) ajouté/.exec(ap.texte)?.[1] ?? "";
  const refId = ctx.menu.categories.flatMap((c) => c.produits).find((y) => y.ref === plat.ref)?.id ?? ctx.menu.formules.find((f) => f.ref === plat.ref)?.id;
  // Vente additionnelle acceptée (après le récapitulatif : VENTE: ; avant :
  // AJOUTER: du plat proposé) : nouveau récapitulatif à jour.
  if (plat.prefixe === "VENTE:" || (plat.prefixe === "AJOUTER:" && p.vente_detail?.ref_id && p.vente_detail.ref_id === refId)) {
    pieces.interactif = null;
    // « Valider la commande » déjà touché : le plat proposé ne redemande pas
    // de confirmation.
    if (p.validation_demandee) p.validation_demandee = empreinteArticles(p.articles);
    return suiteCommande(x, en ? `${nom} added ✓` : `${nom} ajouté ✓`, run);
  }
  // Nouvelle commande avec le plat proposé (commande précédente déjà en
  // préparation) : la suite de la commande.
  if (plat.prefixe === "NOUVELLE_AVEC:") {
    pieces.interactif = null;
    return suiteCommande(x, en ? `${nom} is in your new order.` : `${nom} est dans ${tu ? "ta" : "votre"} nouvelle commande.`, run);
  }
  pieces.interactif = boutonsApresAjout(pieces.langue);
  const pause = messagePauseRestaurant(ctx, maintenant, pieces.langue);
  if (pause) pieces.interactif = sansValider(pieces.interactif);
  const ajout = en ? `${nom} added to your cart.` : `${nom} : c'est ajouté à ${tu ? "ton" : "votre"} panier.`;
  return run.fin(joindre(ajout, pause ? pause : en ? "Anything else?" : tu ? "Tu veux autre chose ?" : "Souhaitez-vous autre chose ?"));
}

export async function reponseChoixServeur(x: ContexteExecutionRestaurant): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant } = x;
  const choix = ctx.choix;
  if (!choix || !ctx.interactifs || /^ETAB:/i.test(choix)) return null;
  const p = ctx.panier;
  const tu = !!ctx.tutoiement;
  const en = pieces.langue === "en";
  const T = ton(ctx, pieces.langue);
  const b = BOUTONS[pieces.langue];
  const run = execution(x);
  const { exec, fin } = run;
  const continuer = (prefixe: string) => suiteCommande(x, prefixe, run);

  // Bouton d'un message dépassé : jamais de nouveau parcours.
  if (ctx.boutonAncien) return reponseBoutonAncien(x, run, choix, ctx.boutonAncien);
  // « Oui, l'ajouter » : plat ajouté à la commande pas encore acceptée.
  const ajoutCommande = /^AJOUT_COMMANDE:([PF]\d+)$/i.exec(choix)?.[1];
  if (ajoutCommande) return ajouterACommandeEnCours(x, run, ajoutCommande.toUpperCase());

  // R4 : « Recommander pareil » (bouton de la relance) : la dernière commande
  // du client, plats encore disponibles et prix actuels, puis la suite.
  if (estChoixRecommander(choix)) return recommanderPareil(x, run);
  const commandeChoisie = commandeDuChoixRecommander(choix);
  if (commandeChoisie) return recommanderPareil(x, run, commandeChoisie);
  if (choix === "MENU") {
    await exec("consulter_menu");
    if (!pieces.interactif) return null;
    return fin(texteMenu(ctx, maintenant, pieces.langue, en ? "Pick your dishes from the menu 👇" : tu ? "Choisis tes plats dans le menu 👇" : "Choisissez vos plats dans le menu 👇"));
  }
  const categorie = /^CAT:(\d+)$/i.exec(choix);
  if (categorie) {
    const c = ctx.menu.categories[Number(categorie[1]) - 1];
    if (!c) return null;
    await exec("consulter_menu", { categorie: c.nom });
    if (!pieces.interactif) return null;
    return fin(en ? `${c.nom}: pick from the list 👇` : `${c.nom} : ${tu ? "choisis" : "choisissez"} dans la liste 👇`);
  }
  const ap = ctx.choixApplique;
  if (lireChoixPlat(choix)) return reponseAjoutPlat(x, run, choix, ap);
  if (choix === "PANIER") {
    const r = await exec("gerer_panier", { action: "voir" });
    const panier = r.panier as { lignes?: string[]; sous_total?: string } | undefined;
    if (!p.articles.length || !panier?.lignes?.length) {
      pieces.interactif = { type: "boutons", boutons: [{ id: "MENU", titre: b.menu }] };
      return fin(en ? "Your cart is empty." : tu ? "Ton panier est vide." : "Votre panier est vide.");
    }
    const lignes = p.articles.map((a) => `• ${ligneArticle(a, ctx.etablissement.devise)}`);
    const pause = messagePauseRestaurant(ctx, maintenant, pieces.langue);
    if (pause) pieces.interactif = sansValider(pieces.interactif);
    return fin(`${en ? "Your cart" : tu ? "Ton panier" : "Votre panier"} :\n${lignes.join("\n")}\n${en ? "Subtotal" : "Sous-total"} : ${panier.sous_total ?? ""}${pause ? `\n\n${pause}` : ""}`);
  }
  if (choix === "VALIDER") {
    // « Valider la commande » (panier affiché, plat ajouté) vaut
    // confirmation : les informations qui manquent sont demandées, puis la
    // commande part sans « Je lance ta commande ? » (test du 29/12).
    p.validation_demandee = empreinteArticles(p.articles);
    await sauverPanier(x.supabase, ctx, maintenant);
    return continuer("");
  }
  if (choix === "RETRAIT_SUR_PLACE") {
    // Lien de paiement impossible (migration 076) : « Je passe la chercher »
    // = retrait payé sur place, commande lancée sans autre confirmation.
    if (!p.articles.length || !ctx.etablissement.reglages.modes.includes("a_emporter")) return null;
    p.mode = "a_emporter";
    p.paiement = "sur_place";
    p.creneau = null;
    p.recap_empreinte = null;
    p.recap_le = null;
    p.validation_demandee = empreinteArticles(p.articles);
    await sauverPanier(x.supabase, ctx, maintenant);
    return continuer("");
  }
  if (choix === "VENTE_NON") {
    // « Non merci » à la proposition (faite avant le récapitulatif final).
    const proposee = choix === "VENTE_NON" && p.vente_additionnelle !== null && !!p.vente_detail && p.vente_detail.type !== "aucune";
    return continuer(proposee ? T("Pas de souci !", "Pas de souci !", "No problem!") : "");
  }
  if (choix === "CONFIRMER") return confirmerCommande(x, run);
  if (choix === "MODIFIER") {
    if (p.validation_demandee) {
      p.validation_demandee = null;
      await sauverPanier(x.supabase, ctx, maintenant);
    }
    pieces.interactif = { type: "boutons", boutons: [{ id: "MENU", titre: en ? "Add a dish" : "Ajouter un plat" }, { id: "PANIER", titre: b.panier }] };
    return fin(
      T(
        "Qu'est-ce que tu veux modifier ? Tu peux ajouter ou retirer un plat, changer le mode, l'adresse ou l'heure.",
        "Que souhaitez-vous modifier ? Vous pouvez ajouter ou retirer un plat, changer le mode, l'adresse ou l'heure.",
        "What would you like to change? You can add or remove a dish, or change the mode, address or time."
      )
    );
  }
  if (/^MODE:/i.test(choix)) {
    if (!ap?.succes) return null;
    run.outils.push("gerer_panier");
    noterAction(pieces, ctx, maintenant, "mode");
    return continuer("");
  }
  if (/^PAIEMENT:/i.test(choix)) {
    if (!ap?.succes) return null;
    run.outils.push("gerer_panier");
    noterAction(pieces, ctx, maintenant, "paiement");
    return continuer("");
  }
  if (choix === "ADRESSE_OK") {
    if (!ap?.succes) return continuer("");
    run.outils.push("gerer_panier");
    noterAction(pieces, ctx, maintenant, "adresse");
    return continuer("");
  }
  if (choix === "ADRESSE_HABITUELLE") {
    if (!ap?.succes) return null;
    run.outils.push("gerer_panier");
    noterAction(pieces, ctx, maintenant, "adresse");
    return continuer("");
  }
  if (choix === "ADRESSE_AUTRE") {
    await sauverPanier(x.supabase, ctx, maintenant);
    return fin(joindre(en ? "No problem." : "Pas de souci.", poserEtape(pieces, prochaineEtape(ctx, maintenant, pieces.langue))));
  }
  if (choix === "ADRESSE_KO") {
    p.adresse = null;
    p.recap_empreinte = null;
    p.recap_le = null;
    await sauverPanier(x.supabase, ctx, maintenant);
    return fin(joindre(en ? "No problem." : "Pas de souci.", poserEtape(pieces, prochaineEtape(ctx, maintenant, pieces.langue))));
  }
  return null;
}

// Bouton touché après la transmission de la commande (récapitulatif déjà
// confirmé, proposition faite avant la confirmation) : « Ajouter » propose
// d'ajouter le plat à la commande si le restaurant ne l'a pas encore
// acceptée, sinon une nouvelle commande avec ce plat ; tout autre bouton
// reçoit simplement l'état de la commande.
async function reponseBoutonAncien(x: ContexteExecutionRestaurant, run: Execution, choix: string, c: CommandeRecente): Promise<ReponseServeur> {
  const { ctx, pieces, maintenant } = x;
  const T = ton(ctx, pieces.langue);
  const n = numeroCourt(c.numero);
  const lu = lireChoixPlat(choix);
  const ref = lu && (lu.prefixe === "AJOUTER:" || lu.prefixe === "VENTE:") ? lu.ref : undefined;
  const produit = ref ? [...ctx.menu.categories.flatMap((y) => y.produits), ...ctx.menu.formules].find((y) => y.ref === ref) : undefined;
  if (ref && produit) {
    const prix = formaterPrix(produit.prix, ctx.etablissement.devise);
    if (ajoutCommandePossible(c)) {
      pieces.interactif = ctx.interactifs ? { type: "boutons", boutons: [{ id: `AJOUT_COMMANDE:${ref}`, titre: T("Oui, l'ajouter", "Oui, l'ajouter", "Yes, add it") }] } : null;
      return run.fin(
        T(
          `Ta commande ${n} n'est pas encore acceptée : je peux encore y ajouter ${produit.nom} (${prix}). Je l'ajoute ?`,
          `Votre commande ${n} n'est pas encore acceptée : je peux encore y ajouter ${produit.nom} (${prix}). Je l'ajoute ?`,
          `Your order ${n} hasn't been accepted by the restaurant yet: I can add ${produit.nom} (${prix}). Shall I add it?`
        )
      );
    }
    pieces.interactif = ctx.interactifs ? { type: "boutons", boutons: [{ id: `NOUVELLE_AVEC:${ref}`, titre: T("Nouvelle commande", "Nouvelle commande", "New order") }] } : null;
    return run.fin(
      T(
        `Ta commande ${n} est déjà en préparation, je ne peux plus la modifier. Tu veux une nouvelle commande avec ${produit.nom} (${prix}) ?`,
        `Votre commande ${n} est déjà en préparation, je ne peux plus la modifier. Souhaitez-vous une nouvelle commande avec ${produit.nom} (${prix}) ?`,
        `Your order ${n} is already being prepared, I can't change it anymore. Would you like a new order with ${produit.nom} (${prix})?`
      )
    );
  }
  pieces.interactif = null;
  if (c.statut === "attente_paiement" || c.statut === "terminee" || c.statut === "en_livraison" || c.statut === "prete") return run.fin(texteEtatCommande(ctx, c, maintenant, pieces.langue).replace(/^(Avec plaisir|You're welcome) ! ?|^You're welcome! ?/, ""));
  return run.fin(T(`Ta commande ${n} est déjà transmise en cuisine 👨‍🍳`, `Votre commande ${n} est déjà transmise en cuisine 👨‍🍳`, `Your order ${n} has already been sent to the kitchen 👨‍🍳`));
}

async function ajouterACommandeEnCours(x: ContexteExecutionRestaurant, run: Execution, ref: string): Promise<ReponseServeur | null> {
  const { ctx, pieces, supabase } = x;
  const T = ton(ctx, pieces.langue);
  const c = ctx.commandeEnCours;
  if (!c) return null;
  const n = numeroCourt(c.numero);
  const r = construireArticle(ctx.menu, { ref });
  if ("erreur" in r) return run.fin(T(`Ce plat n'est plus disponible, ta commande ${n} reste inchangée.`, `Ce plat n'est plus disponible, votre commande ${n} reste inchangée.`, `This dish is no longer available, your order ${n} is unchanged.`));
  const res = await ajouterACommande(supabase, ctx.gestionnaireId, c.id, r.article);
  pieces.interactif = null;
  if (!res.ok) {
    if (ctx.interactifs) pieces.interactif = { type: "boutons", boutons: [{ id: `NOUVELLE_AVEC:${ref}`, titre: T("Nouvelle commande", "Nouvelle commande", "New order") }] };
    return run.fin(
      T(
        `Ta commande ${n} vient de passer en préparation, je ne peux plus la modifier. Tu veux une nouvelle commande avec ${r.article.nom} ?`,
        `Votre commande ${n} vient de passer en préparation, je ne peux plus la modifier. Souhaitez-vous une nouvelle commande avec ${r.article.nom} ?`,
        `Your order ${n} has just gone into preparation, I can't change it anymore. Would you like a new order with ${r.article.nom}?`
      )
    );
  }
  run.outils.push("ajout_commande");
  const total = formaterPrix(res.commande.total, res.commande.devise);
  return run.fin(T(`C'est ajouté : ${r.article.nom} est dans ta commande ${n}. Nouveau total : ${total}.`, `C'est ajouté : ${r.article.nom} est dans votre commande ${n}. Nouveau total : ${total}.`, `Done: ${r.article.nom} is in your order ${n}. New total: ${total}.`));
}

// « Valider la commande » demandé pour ces articles (le client n'en a pas
// ajouté ni retiré depuis).
export function empreinteArticles(articles: ArticlePanier[]): string {
  return JSON.stringify(articles.map((a) => [a.ref_id, a.quantite, (a.options ?? []).map((o) => o.nom), a.remarque ?? null]));
}
export function validationDemandee(p: Panier): boolean {
  return !!p.validation_demandee && p.articles.length > 0 && p.validation_demandee === empreinteArticles(p.articles);
}

// Récapitulatif sans sa question finale (« Je lance ta commande ? … ») :
// envoyé avec la confirmation de la commande validée directement.
export function recapSansQuestion(recap: string): string {
  const lignes = recap.split("\n");
  if (/^(Je lance |Shall I )/.test(lignes.at(-1) ?? "")) lignes.pop();
  while (lignes.length && !lignes.at(-1)!.trim()) lignes.pop();
  return lignes.join("\n");
}

// Commande validée sans seconde confirmation : récapitulatif sans question
// puis validation, dans le même message (la vente « après » reste une
// question, jamais une confirmation).
async function validerDirectement(x: ContexteExecutionRestaurant, run: Execution, prefixe: string): Promise<ReponseServeur | null> {
  const { pieces } = x;
  run.outils.push("gerer_panier");
  const r = await faireRecapitulatif(x, true);
  // Récapitulatif impossible (devis de livraison refusé…) : l'IA explique.
  if (!r.succes || !pieces.recap) return null;
  // Vente additionnelle « après » encore à proposer : une question (pas une
  // confirmation) ; la réponse « Ajouter » ou « Non merci » valide ensuite
  // directement.
  if (r.vente_proposee) return run.fin(prefixe.trim() ? `${prefixe.trim()}\n\n${pieces.recap}` : pieces.recap);
  pieces.validationDirecte = true;
  const recap = recapSansQuestion(pieces.recap);
  return confirmerCommande(x, run, prefixe.trim() ? `${prefixe.trim()}\n\n${recap}` : recap);
}

async function confirmerCommande(x: ContexteExecutionRestaurant, run: Execution, avant = ""): Promise<ReponseServeur | null> {
  const { ctx, pieces } = x;
  const r = await run.exec("valider_commande", { confirmation_client: true });
  if (pieces.paiementIndisponible) {
    pieces.etapePosee = null;
    pieces.interactif = null;
    return run.fin(messagePaiementIndisponible(pieces.langue, ctx.tutoiement));
  }
  if (pieces.validee && pieces.commande) {
    pieces.etapePosee = null;
    const message = pieces.lienEnAttente
      ? messageLienEnAttente(pieces.commande.numero, pieces.langue, ctx.tutoiement)
      : messageCommandeEnvoyee(pieces.commande.numero, { paiementObligatoire: pieces.paiementObligatoire, langue: pieces.langue, tutoiement: ctx.tutoiement, perso: ctx.etablissement.reglages.experience.messages, mode: ctx.panier.mode });
    return run.fin(avant.trim() ? `${avant.trim()}\n\n${message}` : message);
  }
  if (r.recap_envoye && pieces.recap) {
    pieces.etapePosee = "confirmation";
    return run.fin(pieces.recap);
  }
  return null;
}

// --- Réponses libres pendant une étape ------------------------------------------------

// Étape posée par le serveur et encore attendue (30 min au plus).
export function etapeAttendueValide(p: Panier, maintenant: Date): EtapeAttendue | null {
  const e = p.etape_attendue as EtapeAttendue | null | undefined;
  if (!e || !ETAPES_ATTENDUES.includes(e)) return null;
  if (p.etape_posee_le && maintenant.getTime() - Date.parse(p.etape_posee_le) > ETAPE_VALIDITE_MS) return null;
  return e;
}

// « Je comprends pas », « quoi ? », « hein » : le client est perdu.
export function incomprehension(t: string | null | undefined): boolean {
  if (!t) return false;
  if (/^[\s?!.]+$/.test(t)) return true;
  const n = normaliser(t);
  if (!n || n.length > 45) return false;
  return (
    /^(quoi|hein|comment|pardon|euh+|heu+|c est a dire|cad|comprends? pas|what|sorry|huh|pardon me)$/.test(n) ||
    /\b(comprends? pas|comprend pas|pas compris|rien compris|comprends? rien|comprend rien|pas capte|capte pas|pige pas|pas pige|je suis perdue?|c est pas clair|don ?t understand|do not understand|not sure what you mean)\b/.test(n)
  );
}

const OUI = /^(oui|ouais|ouai|ok|okay|d accord|dac|ca marche|tout est (bon|correct|ok|parfait|juste)|c est tout bon|c est (bien )?(ca|elle|celle la|la bonne|bon|correct|parfait)|exact|exactement|parfait|correct|tout a fait|yes|yep|yeah|sure|that s right|je confirme|confirme|confirmer|valide|valider|go|top|super|nickel|impeccable|bien sur|vas y|vas y stp|allez|allez y|volontiers|je veux bien|avec plaisir|pourquoi pas|carrement|ajoute|ajoute le|ajoute la|ajoute moi ca|ajouter)( (merci|c est (bien )?(ca|bon|parfait)|parfait|top|super|oui|ok|merci beaucoup|volontiers|vas y|stp|svp|s il te plait|avec plaisir|je veux bien))*$/;
const NON = /^(non|nan|no|nope|pas (ca|bon|la bonne|celle la)|c est pas (ca|bon|la bonne|celle la)|ce n est pas (ca|la bonne)|faux|erreur|mauvaise adresse|corriger|a corriger|modifier|changer)( .*)?$/;
export const reponseOui = (t: string) => OUI.test(normaliser(t));
export const reponseNon = (t: string) => NON.test(normaliser(t));

// Adresse probable : un numéro et un mot de voie, ou un code postal.
export function ressembleAdresse(t: string): boolean {
  const n = normaliser(t);
  if (/\b\d{5}\b/.test(n)) return true;
  return /\d/.test(n) && /\b(rue|avenue|av|bd|boulevard|chemin|ch|allee|impasse|place|pl|route|rte|quai|cours|square|sq|residence|res|lotissement|villa|cite|passage|voie|street|st|road|rd|lane|cite|quartier|immeuble|batiment|bat)\b/.test(n);
}

// Message sans rapport avec l'étape en cours : une question, un plat, une
// allergie, une demande de changement… L'IA répond, puis le serveur reprend
// l'étape.
export function horsEtape(t: string, menu: MenuCompact): boolean {
  const n = normaliser(t);
  if (!n) return false;
  if (t.includes("?")) return true;
  if (/\b(allergi\w*|allergene\w*|gluten|lactose|arachide\w*|noix|vegan|vegetarien\w*|halal|porc|epice\w*|piment\w*|combien|prix|coute|tarif|horaires?|ouvert|delai|attente|annule\w*|annuler|humain|conseiller|quelqu un|menu|carte|ajoute\w*|rajoute\w*|retire\w*|enleve\w*|supprime\w*|change\w*|modifi\w*|panier|commande\w*|boisson|dessert)\b/.test(n)) return true;
  return nommeUnPlat(t, menu);
}

// Réponse libre à « Je te livre au … comme d'habitude, ou tu passes la
// récupérer ? » (test du 29/12 à 16:41 : « Oui a cette adresse » n'était pas
// reconnu). null : les règles ne suffisent pas (l'IA classe en secours).
export type ReponseMode = "livraison_habituelle" | "livraison" | "a_emporter" | "sur_place" | "autre_adresse";
export function reponseModeLibre(t: string, habituelle: boolean): ReponseMode | null {
  const n = normaliser(t);
  if (!n || t.includes("?")) return null;
  if (ressembleAdresse(t)) return "autre_adresse";
  const livr = /\b(livr\w*|delivery|deliver)\b/.test(n);
  const retrait =
    /\b(je passe|passer? (la |le )?(prendre|chercher|recuperer)|je (viens|viendrai|vais venir|passerai)|venir (la |le )?(chercher|prendre|recuperer)|je (la |le )?(recupere|recupererai|prends|prendrai)|recuperer|emporter|retrait|a emporter|take ?away|pick ?up|collect|chercher)\b/.test(n);
  if (retrait && !livr) return "a_emporter";
  if (/\b(sur place|au restaurant|manger la bas|dine in|eat in)\b/.test(n) && !livr) return "sur_place";
  if (/\b(autre adresse|ailleurs|pas (a |chez )?(cette|la meme) adresse|nouvelle adresse|une autre)\b/.test(n)) return "autre_adresse";
  if (/^(non|nan|no|nope|pas)\b/.test(n)) return null;
  const habituelleTexte = /\b(meme adresse|cette adresse|a l adresse|chez moi|a la maison|domicile|comme d hab\w*|comme d habitude|comme la derniere fois|comme toujours|comme avant|pareil|la bas|la meme|ici meme)\b/.test(n);
  const accord = /^(oui|ouais|ouai|ouep|ok|okay|okey|d accord|dac|parfait|volontiers|yes|yep|yeah|sure|top|super|nickel|go|carrement|bien sur|exact|exactement|ca marche|vas y|allez|avec plaisir|stp|svp|s il te plait|merci|livre|livrez)\b/.test(n);
  if (habituelle && (habituelleTexte || (accord && n.split(" ").length <= 8))) return "livraison_habituelle";
  if (livr) return habituelle ? "livraison_habituelle" : "livraison";
  return null;
}

// Le dernier message envoyé posait la question du mode (écrite par le
// serveur ou imitée par l'IA) : la réponse libre est lue comme telle.
export function questionModePosee(texte: string | null | undefined): boolean {
  if (!texte) return false;
  const n = normaliser(texte);
  return /\b(livre|livrer)\b.*\b(recuperer|emporter|sur place)\b/.test(n) || /\bcomme d habitude\b.*\b(recuperer|emporter)\b/.test(n) || /\bte faire livrer\b|\betre livre\b/.test(n);
}

const modeDepuisTexte = (t: string): ModeCommande | null => {
  const n = normaliser(t);
  if (/\b(livr\w*|domicile|chez moi|delivery|deliver)\b/.test(n)) return "livraison";
  if (/\b(emporter|a emporter|retrait|recuperer|chercher|je passe|take ?away|pick ?up|collect)\b/.test(n)) return "a_emporter";
  if (/\b(sur place|ici|au restaurant|dine in|eat in|on site)\b/.test(n)) return "sur_place";
  return null;
};

function paiementDepuisTexte(t: string, possibles: ModePaiement[]): ModePaiement | null {
  const n = normaliser(t);
  const trouves = possibles.filter((m) => {
    if (n.includes(normaliser(libellePaiement(m)))) return true;
    if (m === "sur_place") return /\b(sur place|au restaurant|comptoir|en caisse|au retrait|cash|especes|liquide)\b/.test(n);
    if (m === "livraison") return /\b(a la livraison|au livreur|livreur|especes|cash|liquide|livraison)\b/.test(n);
    if (m === "en_ligne") return /\b(en ligne|carte|cb|online|card|lien)\b/.test(n);
    if (m === "lien") return /\b(lien|wave|orange money|om|virement|mobile money)\b/.test(n);
    return false;
  });
  return trouves.length === 1 ? trouves[0] : null;
}

function creneauDepuisTexte(t: string): string | null {
  const n = normaliser(t);
  if (/\b(maintenant|des que possible|au plus vite|asap|le plus tot|tout de suite|direct|now|as soon as possible)\b/.test(n)) return "asap";
  const h = /\b(\d{1,2})\s*(?:h|:|heures?)\s*(\d{2})?\b/.exec(t.toLowerCase());
  if (h && Number(h[1]) < 24) return `${h[1].padStart(2, "0")}:${h[2] ?? "00"}`;
  return null;
}

// Message libre du client traité par le serveur, sans l'IA : réponse à
// l'étape posée (adresse → géocodage → carte de confirmation, mode,
// paiement, heure, téléphone, confirmation…), ou explication simple de
// l'étape quand le client ne comprend pas. null : l'IA reprend (message sans
// rapport avec l'étape), le serveur reprendra l'étape après sa réponse.
// Étapes posées avant le menu, traitées par le serveur même panier vide.
const ETAPES_AVANT_MENU = ["articles", "mode", "sur_place_ferme", "adresse_habituelle", "adresse", "code_postal", "quartier", "hors_zone", "position", "confirmation_adresse"];

export async function reponseLibreServeur(x: ContexteExecutionRestaurant): Promise<ReponseServeur | null> {
  const { ctx, pieces, maintenant } = x;
  const msg = ctx.dernierMessage?.trim() ?? "";
  if (!msg || ctx.choix || ctx.choixApplique || ctx.flowTermine || ctx.tableDetectee || ctx.panierAbandonne) return null;
  if (ctx.candidats && ctx.candidats.length > 1 && !ctx.panier.etablissement_choisi) return null;
  const p = ctx.panier;
  // Étape mémorisée, sinon question du mode lue dans le dernier message
  // envoyé (une question déjà posée n'est jamais reposée).
  const etape = etapeAttendueValide(p, maintenant) ?? (!p.mode && questionModePosee(ctx.dernierSortant) ? "mode" : null);
  const run = execution(x);
  const { exec, fin } = run;
  const T = ton(ctx, pieces.langue);
  const en = pieces.langue === "en";
  const b = BOUTONS[pieces.langue];
  const rappel = async (forme: "rappel" | "explication" = "rappel") => {
    const e = prochaineEtape(ctx, maintenant, pieces.langue);
    if (e.etape === "recapitulatif") return suiteCommande(x, "", run);
    if (e.etape === "articles") return fin(await poserEtapeMenu(x, run, e, forme));
    return fin(poserEtape(pieces, e, forme));
  };
  const venteRef = () => {
    const id = p.vente_detail?.ref_id;
    return id ? (ctx.menu.categories.flatMap((c) => c.produits).find((y) => y.id === id)?.ref ?? ctx.menu.formules.find((f) => f.id === id)?.ref ?? null) : null;
  };

  // Le client ne comprend pas : l'étape en cours, expliquée simplement, avec
  // ses boutons. Jamais le menu quand le panier contient déjà des articles.
  if (incomprehension(msg) && (p.articles.length > 0 || etape)) {
    if (etape === "vente" && p.articles.length > 0) {
      const ref = venteRef();
      if (ctx.interactifs) pieces.interactif = { type: "boutons", boutons: [ref ? { id: `AJOUTER:${ref}`, titre: b.ajouter } : { id: "MENU", titre: b.autre }, { id: "VENTE_NON", titre: en ? "No thanks" : "Non merci" }] };
      pieces.etapePosee = "vente";
      return fin(
        T(
          "Je te proposais simplement d'ajouter un petit extra à ta commande. Touche « Ajouter » si ça te tente, ou « Non merci » pour continuer.",
          "Je vous proposais simplement d'ajouter un petit extra à votre commande. Touchez « Ajouter » si cela vous tente, ou « Non merci » pour continuer.",
          'I was just suggesting a little extra for your order. Tap "Add" if you like, or "No thanks" to continue.'
        )
      );
    }
    return rappel("explication");
  }
  if (!etape) return null;
  // Panier vide : seules les étapes posées avant le menu (mode, adresse,
  // depuis le parcours du 25/12) sont traitées par le serveur.
  if (p.articles.length === 0 && !ETAPES_AVANT_MENU.includes(etape)) return null;
  // Le client veut voir le menu ou ajouter un plat : géré ailleurs.
  if (demandeMenuSeule(msg, ctx.menu)) return null;

  const hors = horsEtape(msg, ctx.menu);
  const preciser = async (args: Record<string, unknown>) => {
    const r = await exec("gerer_panier", { action: "preciser", ...args });
    return r;
  };
  const apresAdresse = async () => {
    const e = prochaineEtape(ctx, maintenant, pieces.langue);
    if (["adresse", "code_postal", "quartier", "hors_zone", "position", "confirmation_adresse"].includes(e.etape)) return fin(poserEtape(pieces, e));
    return suiteCommande(x, "", run);
  };

  const retenirHabituelle = async () => {
    appliquerChoix("ADRESSE_HABITUELLE", p, ctx.etablissement, ctx.menu, ctx.contact.memoire);
    await sauverPanier(x.supabase, ctx, maintenant);
    run.outils.push("gerer_panier");
    noterAction(pieces, ctx, maintenant, "adresse");
    pieces.interactif = null;
    return suiteCommande(x, "", run);
  };

  switch (etape) {
    case "vente": {
      if (reponseNon(msg)) return suiteCommande(x, "", run);
      const ref = venteRef();
      if (reponseOui(msg) && ref) {
        // Même chemin que l'appui sur « Ajouter ✓ ».
        const choix = `AJOUTER:${ref}`;
        const ap = appliquerChoix(choix, p, ctx.etablissement, ctx.menu, ctx.contact.memoire);
        if (ap?.succes) await sauverPanier(x.supabase, ctx, maintenant);
        return reponseAjoutPlat(x, run, choix, ap);
      }
      return null;
    }
    // Conditions envoyées avec le menu (mode et adresse remis d'office) : le
    // client change le mode ou l'adresse en l'écrivant, le serveur met à
    // jour et renvoie les conditions. Une commande écrite ou une question
    // vont à l'IA.
    case "articles": {
      if (msg.includes("?") || msg.length > 120 || nommeUnPlat(msg, ctx.menu)) return null;
      const mode = modeDepuisTexte(msg);
      const adresse = ressembleAdresse(msg);
      const modes = ctx.etablissement.reglages.modes;
      if (mode && modes.includes(mode) && !(mode === "livraison" && adresse)) {
        if (mode === p.mode && !(mode === "livraison" && !p.adresse?.texte)) return null;
        if (mode === "livraison") {
          p.adresse_habituelle_refusee = false;
          p.adresse = null;
        }
        await preciser({ mode });
        if (p.mode !== mode) return null;
        pieces.interactif = null;
        pieces.localisation = null;
        return suiteCommande(x, "", run);
      }
      if (adresse && (p.mode === "livraison" || mode === "livraison") && modes.includes("livraison")) {
        const texteAdresse = msg.slice(Math.max(0, msg.search(/\d/))).trim();
        p.adresse_habituelle_refusee = true;
        p.adresse = null;
        await preciser({ mode: "livraison", adresse: texteAdresse });
        pieces.interactif = null;
        pieces.localisation = null;
        return apresAdresse();
      }
      return null;
    }
    case "mode":
    case "sur_place_ferme": {
      const mode = modeDepuisTexte(msg);
      const modes = ctx.etablissement.reglages.modes;
      // Adresse habituelle proposée : « livraison » ou « oui » la retient ;
      // une autre adresse écrite remplace l'adresse habituelle.
      if (etape === "mode" && modes.includes("livraison")) {
        const habituelle = adresseHabituelleProposee(ctx, maintenant);
        if (ressembleAdresse(msg) && (!mode || mode === "livraison")) {
          p.adresse_habituelle_refusee = true;
          p.adresse = null;
          await preciser({ mode: "livraison", adresse: msg.slice(Math.max(0, msg.search(/\d/))).trim() });
          pieces.interactif = null;
          return apresAdresse();
        }
        const libre = reponseModeLibre(msg, !!habituelle);
        if (habituelle && (mode === "livraison" || (!mode && reponseOui(msg)) || libre === "livraison_habituelle")) return retenirHabituelle();
      }
      const libre = reponseModeLibre(msg, etape === "mode" && !!adresseHabituelleProposee(ctx, maintenant));
      if (!mode && (libre === "a_emporter" || libre === "sur_place") && modes.includes(libre)) {
        await preciser({ mode: libre });
        if (p.mode === libre) {
          pieces.interactif = null;
          return suiteCommande(x, "", run);
        }
      }
      // Règles insuffisantes : l'IA classe la réponse (une seule requête
      // courte), jamais pour une question ou un message sans rapport.
      if (!mode && !libre && !hors && etape === "mode" && msg.length <= 160 && x.deps?.classerMode) {
        const question = prochaineEtape(ctx, maintenant, pieces.langue).texte;
        const choix = await x.deps.classerMode(question, msg).catch(() => null);
        const habituelle = adresseHabituelleProposee(ctx, maintenant);
        if (choix === "livraison_habituelle" && habituelle) return retenirHabituelle();
        if ((choix === "a_emporter" || choix === "sur_place" || choix === "livraison") && modes.includes(choix)) {
          await preciser({ mode: choix });
          if (p.mode === choix) {
            pieces.interactif = null;
            return suiteCommande(x, "", run);
          }
        }
        if (choix === "autre_adresse" && modes.includes("livraison")) {
          p.adresse_habituelle_refusee = true;
          p.adresse = null;
          await preciser({ mode: "livraison" });
          pieces.interactif = null;
          return apresAdresse();
        }
      }
      if (mode && ctx.etablissement.reglages.modes.includes(mode) && !(etape === "sur_place_ferme" && mode === "sur_place")) {
        // « Livré au 6 rue de la Pomme 31000 Toulouse » : mode et adresse
        // enregistrés ensemble.
        const adresse = mode === "livraison" && ressembleAdresse(msg) ? msg.slice(Math.max(0, msg.search(/\d/))).trim() : "";
        await preciser(adresse ? { mode, adresse } : { mode });
        if (p.mode === mode) {
          pieces.interactif = null;
          if (adresse) return apresAdresse();
          return suiteCommande(x, "", run);
        }
      }
      return hors ? null : rappel();
    }
    case "confirmation_adresse": {
      if (p.mode === "livraison" && p.adresse && p.adresse.confirmee === false) {
        if (reponseOui(msg)) {
          p.adresse.confirmee = true;
          p.recap_empreinte = null;
          p.recap_le = null;
          await sauverPanier(x.supabase, ctx, maintenant);
          run.outils.push("gerer_panier");
          noterAction(pieces, ctx, maintenant, "adresse");
          pieces.interactif = null;
          return suiteCommande(x, "", run);
        }
        if (reponseNon(msg) && !ressembleAdresse(msg)) {
          p.adresse = null;
          p.recap_empreinte = null;
          p.recap_le = null;
          await sauverPanier(x.supabase, ctx, maintenant);
          return fin(joindre(en ? "No problem." : "Pas de souci.", poserEtape(pieces, prochaineEtape(ctx, maintenant, pieces.langue))));
        }
      }
      if (!ressembleAdresse(msg)) return hors ? null : rappel();
      const r = await preciser({ adresse: msg });
      if (!p.adresse?.texte && !r.succes) return rappel();
      return apresAdresse();
    }
    case "adresse_habituelle": {
      if (p.mode !== "livraison") return rappel();
      const h = ctx.contact.memoire?.adresse;
      if ((reponseOui(msg) || reponseModeLibre(msg, true) === "livraison_habituelle") && h?.texte && !ressembleAdresse(msg)) {
        appliquerChoix("ADRESSE_HABITUELLE", p, ctx.etablissement, ctx.menu, ctx.contact.memoire);
        await sauverPanier(x.supabase, ctx, maintenant);
        run.outils.push("gerer_panier");
        noterAction(pieces, ctx, maintenant, "adresse");
        pieces.interactif = null;
        return suiteCommande(x, "", run);
      }
      if (ressembleAdresse(msg)) {
        p.adresse_habituelle_refusee = true;
        await preciser({ adresse: msg });
        return apresAdresse();
      }
      if (reponseNon(msg)) {
        appliquerChoix("ADRESSE_AUTRE", p, ctx.etablissement, ctx.menu, ctx.contact.memoire);
        await sauverPanier(x.supabase, ctx, maintenant);
        return fin(joindre(en ? "No problem." : "Pas de souci.", poserEtape(pieces, prochaineEtape(ctx, maintenant, pieces.langue))));
      }
      return hors ? null : rappel();
    }
    case "nom": {
      const nom = nomDepuisReponse(msg);
      if (!nom) {
        if (hors) return null;
        // Prénom demandé une seule fois : la commande continue sans.
        p.nom_demande_le = p.nom_demande_le ?? maintenant.toISOString();
        await sauverPanier(x.supabase, ctx, maintenant);
        return suiteCommande(x, "", run);
      }
      p.nom_client = nom;
      p.recap_empreinte = null;
      p.recap_le = null;
      await sauverPanier(x.supabase, ctx, maintenant);
      if (ctx.contactId) ctx.contact.nom = (await nommerContact(x.supabase, ctx.gestionnaireId, ctx.contactId, nom, "client").catch(() => null)) ?? nom;
      run.outils.push("gerer_panier");
      return suiteCommande(x, en ? `Thanks ${nom}.` : `Merci ${nom}.`, run);
    }
    case "adresse":
    case "hors_zone":
    case "position": {
      if (p.mode !== "livraison") return rappel();
      if (hors && !ressembleAdresse(msg)) return null;
      if (!/[a-z]/i.test(msg) && !/\b\d{5}\b/.test(msg)) return rappel();
      await preciser({ adresse: msg });
      return apresAdresse();
    }
    case "code_postal": {
      if (p.mode !== "livraison") return rappel();
      const cp = /\b\d{4,5}\b/.exec(msg)?.[0];
      if (ressembleAdresse(msg) && /[a-z]{3}/i.test(msg)) await preciser({ adresse: msg });
      else if (cp) await preciser({ code_postal: cp });
      else return hors ? null : rappel();
      return apresAdresse();
    }
    case "quartier": {
      if (p.mode !== "livraison") return rappel();
      if (hors || msg.length > 80) return hors ? null : rappel();
      await preciser({ quartier: msg });
      return apresAdresse();
    }
    case "telephone": {
      const t = normaliserTelephone(msg);
      if (t) {
        const r = await preciser({ telephone: msg });
        if (r.succes || p.telephone_client) return suiteCommande(x, "", run);
      }
      return hors ? null : rappel();
    }
    case "creneau": {
      const c = creneauDepuisTexte(msg);
      if (c) {
        const r = await preciser({ creneau: c });
        if (r.succes && p.creneau) return suiteCommande(x, "", run);
        const erreur = Array.isArray(r.erreurs) ? String(r.erreurs[0] ?? "") : "";
        return fin(joindre(erreur, poserEtape(pieces, prochaineEtape(ctx, maintenant, pieces.langue))));
      }
      return hors ? null : rappel();
    }
    case "paiement": {
      const a = analyserPanier(ctx, maintenant);
      const m = paiementDepuisTexte(msg, a.paiements);
      if (m) {
        const r = await preciser({ paiement: m });
        if (r.succes && p.paiement === m) return suiteCommande(x, "", run);
      }
      return hors ? null : rappel();
    }
    case "confirmation":
    case "recapitulatif": {
      if (reponseOui(msg)) return confirmerCommande(x, run);
      if (reponseNon(msg)) {
        pieces.interactif = { type: "boutons", boutons: [{ id: "MENU", titre: en ? "Add a dish" : "Ajouter un plat" }, { id: "PANIER", titre: b.panier }] };
        return fin(T("Qu'est-ce que tu veux modifier ? Tu peux ajouter ou retirer un plat, changer le mode, l'adresse ou l'heure.", "Que souhaitez-vous modifier ? Vous pouvez ajouter ou retirer un plat, changer le mode, l'adresse ou l'heure.", "What would you like to change? You can add or remove a dish, or change the mode, address or time."));
      }
      return null;
    }
    default:
      return null;
  }
}

// Après une réponse de l'IA à un message sans rapport avec l'étape (question
// sur un plat, allergie…), le serveur reprend l'étape en cours.
export function repriseEtape(ctx: ContexteRestaurant, pieces: PiecesRestaurant, maintenant: Date, contenu: string, etape: EtapeAttendue | null): string {
  if (!etape || etape === "vente" || etape === "articles" || ctx.panier.articles.length === 0) return contenu;
  if (pieces.actions.length || pieces.interactif || pieces.recap || pieces.validee || pieces.listeMenu) return contenu;
  if (/\?\s*$/.test(contenu.trim())) return contenu;
  if (messagePauseRestaurant(ctx, maintenant)) return contenu;
  const e = prochaineEtape(ctx, maintenant, pieces.langue);
  if (e.etape === "recapitulatif" || e.etape === "articles") return contenu;
  return `${contenu.trim()}\n\n${poserEtape(pieces, e, "rappel")}`;
}

// Étape attendue gardée au panier à la fin du tour (mise à jour ciblée :
// le statut du panier, validé ou non, ne change pas).
export async function memoriserEtape(supabase: SupabaseClient, ctx: ContexteRestaurant, etape: EtapeAttendue | null, maintenant: Date) {
  const p = ctx.panier;
  if (!p.id) return;
  if (!etape && !p.etape_attendue) return;
  p.etape_attendue = etape;
  p.etape_posee_le = etape ? maintenant.toISOString() : null;
  // Prénom : demandé une seule fois par commande.
  if (etape === "nom" && !p.nom_demande_le) p.nom_demande_le = maintenant.toISOString();
  await supabase
    .from("restaurant_paniers")
    .update({ etape_attendue: p.etape_attendue, etape_posee_le: p.etape_posee_le, ...(etape === "nom" ? { nom_demande_le: p.nom_demande_le } : {}) })
    .eq("id", p.id)
    .eq("gestionnaire_id", ctx.gestionnaireId);
}

// Réponse écrite par le serveur juste après les outils, sans nouvel appel à
// OpenAI, quand le résultat la détermine entièrement : récapitulatif,
// commande enregistrée, liste du menu, plats ajoutés (message sans question).
export function reponseDirecteApresOutils(ctx: ContexteRestaurant, pieces: PiecesRestaurant, appels: { nom: string; succes: boolean; action?: string }[], maintenant: Date = new Date()): string | null {
  if (pieces.recap) {
    pieces.etapePosee = "confirmation";
    return pieces.recap;
  }
  if (pieces.validee && pieces.commande) return messageCommandeEnvoyee(pieces.commande.numero, { paiementObligatoire: pieces.paiementObligatoire, langue: pieces.langue, tutoiement: ctx.tutoiement, perso: ctx.etablissement.reglages.experience.messages, mode: ctx.panier.mode });
  if (pieces.paiementIndisponible) {
    pieces.interactif = null;
    return messagePaiementIndisponible(pieces.langue, ctx.tutoiement);
  }
  if (pieces.lienEnAttente && pieces.commande) {
    pieces.interactif = null;
    return messageLienEnAttente(pieces.commande.numero, pieces.langue, ctx.tutoiement);
  }
  const question = /\?/.test(ctx.dernierMessage ?? "");
  if (question || appels.some((a) => !a.succes)) return null;
  const tu = !!ctx.tutoiement;
  const en = pieces.langue === "en";
  if (pieces.listeMenu === "accueil" && pieces.interactif && appels.every((a) => a.nom === "consulter_menu")) {
    return texteMenu(ctx, maintenant, pieces.langue, en ? "Pick your dishes from the menu 👇" : tu ? "Choisis tes plats dans le menu 👇" : "Choisissez vos plats dans le menu 👇");
  }
  if (appels.length > 0 && appels.every((a) => a.nom === "gerer_panier" && a.action === "ajouter") && ctx.panier.articles.length > 0) {
    pieces.interactif = boutonsApresAjout(pieces.langue);
    const lignes = ctx.panier.articles.map((a) => `• ${a.quantite} × ${a.nom}`).join("\n");
    return en ? `Added. Your cart:\n${lignes}\nAnything else?` : `C'est ajouté. ${tu ? "Ton" : "Votre"} panier :\n${lignes}\n${tu ? "Tu veux autre chose ?" : "Souhaitez-vous autre chose ?"}`;
  }
  // Mode, adresse, heure ou paiement enregistrés : la question suivante est
  // celle de la prochaine étape (carte de l'adresse à confirmer comprise).
  if (appels.length > 0 && appels.every((a) => a.nom === "gerer_panier" && a.action === "preciser") && ctx.panier.articles.length > 0) {
    const e = prochaineEtape(ctx, maintenant, pieces.langue);
    if (e.etape !== "recapitulatif" && e.etape !== "articles" && e.etape !== "confirmation") return poserEtape(pieces, e);
  }
  return null;
}
