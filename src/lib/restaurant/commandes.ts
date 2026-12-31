import { lireExperience, validerExperience } from "./experience-commun";
import { motsMetier } from "@/lib/commandes/mots-metier";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { texteLienAbandon, texteLienCree, texteMessageSuivi } from "./suivi-messages-commun";
import { envoyerInteractifWhatsApp, libelleBoutonPayer, type Interactif } from "./interactifs";
import { totalCommande, type Remise } from "./experience-commun";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MESSAGE_NUMERO_AUTRE_METIER, type MetierCommande } from "@/lib/commandes/metiers-commun";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { estFuseauIana } from "@/lib/fuseaux-iana";
import { fuseauDe, lireFuseauEtablissement } from "./fuseau-etablissement";
import { lireHorairesEntreprise } from "@/lib/horaires/horaires";
import type { Fermeture, Horaires } from "@/lib/horaires/horaires-commun";
import { lireAdresses } from "@/lib/assistant/outils-module";
import type { Adresse } from "@/lib/localisation/adresses-commun";
import { lireConversation, type Conversation } from "@/lib/canaux/conversations";
import { envoyerModeleTwilio, envoyerModeleWhatsApp, envoyerTexteLibreWhatsApp, estDansFenetre24h, urlRappelStatut, type DependancesEnvoi, type DependancesEnvoiModele } from "@/lib/whatsapp/envoi";
import { envoyerMessageSocial } from "@/lib/meta-social/envoi";
import { COLONNES_MODELE, compteTwilioDuNumero, lireModeleInterne, MODELE_COURSE_LIVRAISON, nettoyerValeurVariable, type Modele } from "@/lib/whatsapp/modeles";
import { categorieEffective, remplirCorps, variablesDuCorps, variablesTwilio } from "@/lib/whatsapp/modeles-commun";
import { COMPTE_PRINCIPAL } from "@/lib/whatsapp/twilio";
import { enregistrerCout } from "@/lib/whatsapp/couts";
import { ACTION_MESSAGE_MODELE, debiterCredits, estimerModeles, lierCoutAuDebit, lireTarifs, rembourserCredits } from "@/lib/credits/credits";
import { notifierEquipeCommande, urlApplication } from "@/lib/assistant/notification-equipe";
import { exigerEtablissement } from "./menu";
import { annulerLien, journalErreurFournisseur, raisonErreurFournisseur, rembourserPaiement, type DependancesFournisseurs } from "./paiements/fournisseurs";
import { compteAvecCles, preparerLienCommande, type LienCommande } from "./paiements/paiements";
import { nomFournisseur } from "./paiements/paiements-commun";
import { genererCodePaiement, urlCheckout } from "./paiements/checkout-commun";
import { MESSAGE_LIMITE_DEMO } from "./demo-commun";
import type { Planificateur } from "./demo";
import { dureeCourte, EXPIRATION_PANIER_BOUTIQUE_MS, lireReglagesCommerce, modelesSuiviBoutique } from "@/lib/commerce/commande-commun";
import { etatCommande, formaterPrix, type Etablissement } from "./menu-commun";
import { prenomPlausible } from "@/lib/contacts/memoire-commun";
import { changementPossible, DELAI_ALERTE_NEW_MS, livraisonDepuisHubrise } from "./hubrise/hubrise-commun";
import { avanceStatutLivraison, estPrestataire } from "./livraison/livraison-commun";
import { preparerEnvoiCaisse, relayerStatutCaisse, traiterEnvoisCaisse, traiterMiseAJourCaisse, type DependancesCaisse } from "./hubrise/commandes-caisse";
import { synchronisationsDues } from "./hubrise/synchro";
import {
  cleCreneau,
  COLONNES_COMMANDE,
  COLONNES_REGLAGES,
  delaiMinimalMinutes,
  fraisAuTarifPrestataire,
  MESSAGE_CAISSE_NON_CONNECTEE,
  messageDoubleCourse,
  parPrestataire,
  paiementsPossibles,
  EXPIRATION_PANIER_MS,
  LIMITES_COMMANDE,
  adresseComplete,
  lienMaps,
  idCourt,
  lireReglages,
  messageSuivi,
  instantSuivi,
  libelleHeureSuivi as libelleCreneauSuivi,
  lireReglagesLivraison as lireReglagesLivraisonSuivi,
  MODELES_SUIVI,
  type OptionsSuivi,
  modelesPourSuivi,
  type TypeSuiviCommande,
  cheminCommandes,
  montantAEncaisser,
  numeroCourt,
  PAUSE_MANUELLE_JOURS,
  estPauseSansReprise,
  prochainCreneau,
  resumeArticles,
  SEUIL_RAPPEL_PANIER_MS,
  sousTotal,
  TRANSITIONS,
  validerLivraison,
  validerNomTable,
  validerPaiement,
  validerReglagesCommande,
  type ArticlePanier,
  type Commande,
  type DevisPanier,
  type ModeCommande,
  type ReglagesCommande,
  type StatutCommande,
  ajoutCommandePossible,
  ajouterArticle,
  classerMotifRefus,
  phraseReouverture,
  estTypeMotifRefus,
  TYPES_MOTIF_REFUS,
  type DetailsStatutCaisse,
  type TypeMotifRefus,
} from "./commandes-commun";
import { ErreurRepriseFermee, etatReprise } from "@/lib/commandes/reprise-commande";

// ============================================================================
// Module Restaurant, étape R1-b (migration 045), côté serveur : réglages de
// commande, tables, pause, créneaux, commandes (création par l'assistant,
// actions de l'écran Commandes), suivi du client, course des livreurs, tâches
// automatiques (refus des commandes non acceptées, rappel et expiration des
// paniers). Toujours filtré par compte (gestionnaire_id).
// ============================================================================

export class ErreurCommande extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurCommande";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const estUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export type EtablissementCommande = Etablissement & { reglages: ReglagesCommande };

// --- Établissements et réglages ---------------------------------------------------

export async function lireEtablissementCommande(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<EtablissementCommande> {
  const e = await exigerEtablissement(supabase, gestionnaireId, id);
  const { data } = await supabase.from("restaurant_etablissements").select(`devise, ${COLONNES_REGLAGES}`).eq("id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return { ...e, reglages: lireReglages((data ?? {}) as Record<string, unknown>) };
}

export async function etablissementsCommande(supabase: SupabaseClient, gestionnaireId: string, metier: MetierCommande = "restaurant"): Promise<EtablissementCommande[]> {
  const { data } = await supabase
    .from("restaurant_etablissements")
    .select(`id, nom, adresse_id, devise, horaires_mode, horaires_commande, debut_service_soir, fuseau_horaire, position, demonstration, ${COLONNES_REGLAGES}`)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("metier", metier)
    .order("position")
    .order("created_at")
    .limit(10);
  return ((data ?? []) as Record<string, unknown>[]).map((l) => ({
    id: l.id as string,
    nom: l.nom as string,
    adresse_id: (l.adresse_id as string | null) ?? null,
    devise: l.devise === "EUR" ? "EUR" : "XOF",
    horaires_mode: l.horaires_mode === "specifiques" ? "specifiques" : "ouverture",
    horaires_commande: (l.horaires_commande as Etablissement["horaires_commande"]) ?? {},
    debut_service_soir: (l.debut_service_soir as string) ?? "16:00",
    fuseau_horaire: estFuseauIana(l.fuseau_horaire) ? l.fuseau_horaire : FUSEAU_PAR_DEFAUT,
    position: Number(l.position) || 0,
    demonstration: l.demonstration === true,
    reglages: lireReglages(l),
  }));
}

// Numéros WhatsApp du compte utilisables pour les QR codes.
export async function numerosWhatsApp(supabase: SupabaseClient, gestionnaireId: string) {
  const { data } = await supabase
    .from("channel_accounts")
    .select("id, numero_e164, statut, nom")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("canal", "whatsapp")
    .eq("numero_interne", false)
    .neq("statut", "deconnecte");
  return ((data ?? []) as { id: string; numero_e164: string | null; statut: string; nom: string | null }[]).filter((n) => !!n.numero_e164);
}

export async function enregistrerReglagesCommande(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await lireEtablissementCommande(supabase, gestionnaireId, body.etablissement_id);
  const section = body.section;
  let maj: Record<string, unknown>;
  if (section === "commande") {
    const r = validerReglagesCommande(body.valeurs);
    if (typeof r === "string") throw new ErreurCommande(r);
    if (r.channel_account_id && !(await numerosWhatsApp(supabase, gestionnaireId)).some((n) => n.id === r.channel_account_id)) {
      throw new ErreurCommande("Ce numéro WhatsApp n'est pas connecté à votre compte.");
    }
    if (r.commandes_actives && r.modes.includes("livraison") && e.reglages.livraison.zones.length === 0 && !fraisAuTarifPrestataire(e.reglages.livraison)) {
      throw new ErreurCommande("Ajoutez au moins une zone de livraison (onglet Livraison) avant d'activer la livraison.");
    }
    maj = { ...r };
  } else if (section === "livraison") {
    const r = validerLivraison(body.valeurs, e.devise);
    if (typeof r === "string") throw new ErreurCommande(r);
    if (r.expedition === "caisse") {
      // La caisse gère la livraison : HubRise doit être connecté et recevoir
      // les commandes, et aucun prestataire ne doit être connecté dans AkilAI.
      const [{ data: cx }, { data: uber }, { data: stuart }] = await Promise.all([
        supabase.from("restaurant_hubrise").select("statut, envoyer_commandes").eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
        supabase.from("restaurant_uber_direct").select("id").eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
        supabase.from("restaurant_stuart").select("id").eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
      ]);
      const h = cx as { statut: string; envoyer_commandes: boolean } | null;
      if (!h || h.statut !== "connecte" || !h.envoyer_commandes) throw new ErreurCommande(MESSAGE_CAISSE_NON_CONNECTEE, 409);
      if (uber) throw new ErreurCommande(messageDoubleCourse("Uber Direct"), 409);
      if (stuart) throw new ErreurCommande(messageDoubleCourse("Stuart"), 409);
    }
    if (r.expedition === "uber_direct" || r.expedition === "stuart") {
      const table = r.expedition === "stuart" ? "restaurant_stuart" : "restaurant_uber_direct";
      const nom = r.expedition === "stuart" ? "Stuart" : "Uber Direct";
      const { data: compte } = await supabase.from(table).select("id").eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
      if (!compte) throw new ErreurCommande(`Connectez d'abord le compte ${nom} de cet établissement (plus bas sur cette page).`);
      if (e.reglages.modes.includes("livraison") && paiementsPossibles("livraison", e.reglages.paiement, !!e.reglages.paiement_connecte, true).length === 0) {
        throw new ErreurCommande(`Le livreur ${r.expedition === "stuart" ? "Stuart" : "Uber"} n'encaisse rien : proposez un autre paiement pour la livraison (onglet Paiement) avant de choisir ${nom}.`);
      }
    }
    maj = { livraison: r };
  } else if (section === "paiement") {
    const r = validerPaiement(body.valeurs);
    if (typeof r === "string") throw new ErreurCommande(r);
    if (!e.reglages.paiement_connecte && Object.values(r.en_ligne).some((c) => c !== "non")) {
      throw new ErreurCommande("Connectez d'abord un compte de paiement pour proposer le paiement en ligne.");
    }
    const sansAutre = (["sur_place", "a_emporter", "livraison"] as const).filter((m) => e.reglages.modes.includes(m) && r.en_ligne[m] === "choix" && !r.sur_place && !r.lien_actif && !(m === "livraison" && r.a_la_livraison));
    if (sansAutre.length) throw new ErreurCommande("« Au choix du client » demande un autre moyen de paiement pour ce mode : cochez-en un, ou choisissez « obligatoire ».");
    maj = { paiement: r };
  } else if (section === "experience") {
    // R1-d : ton, frais de service, offres.
    const r = validerExperience(body.valeurs, e.devise);
    if (typeof r === "string") throw new ErreurCommande(r);
    if (r.offres.produit_offert.produit_id) {
      const { data: plat } = await supabase.from("restaurant_produits").select("id").eq("id", r.offres.produit_offert.produit_id).eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
      if (!plat) throw new ErreurCommande("Produit offert : ce plat n'existe pas dans cet établissement.");
    }
    if (r.ventes.suggestion_generale) {
      const { data: plat } = await supabase.from("restaurant_produits").select("id").eq("id", r.ventes.suggestion_generale).eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
      if (!plat) throw new ErreurCommande("Ventes additionnelles : ce plat n'existe pas dans cet établissement.");
    }
    maj = { experience: r };
  } else throw new ErreurCommande("Section de réglages inconnue.");
  const { error } = await supabase
    .from("restaurant_etablissements")
    .update({ ...maj, updated_at: new Date().toISOString() })
    .eq("id", e.id)
    .eq("gestionnaire_id", gestionnaireId);
  // Déclencheur « un numéro = un métier » (migration 082).
  if (error?.code === "23514" && section === "commande") throw new ErreurCommande(MESSAGE_NUMERO_AUTRE_METIER, 409);
  if (error) throw new ErreurCommande("Enregistrement impossible.", 500);
}

// Pause des commandes : minutes, null = jusqu'à la reprise manuelle,
// « reprendre » = fin de la pause.
export async function changerPause(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, maintenant = new Date()) {
  const e = await lireEtablissementCommande(supabase, gestionnaireId, body.etablissement_id);
  let jusqua: string | null;
  if (body.minutes === "reprendre") jusqua = null;
  else if (body.minutes === null) jusqua = new Date(maintenant.getTime() + PAUSE_MANUELLE_JOURS * 86_400_000).toISOString();
  else {
    const m = Number(body.minutes);
    if (!Number.isInteger(m) || m < 5 || m > 24 * 60) throw new ErreurCommande("Durée de pause invalide.");
    jusqua = new Date(maintenant.getTime() + m * 60_000).toISOString();
  }
  const { error } = await supabase.from("restaurant_etablissements").update({ pause_jusqu_au: jusqua }).eq("id", e.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCommande("Pause impossible.", 500);
  // Boutique : les paniers gardés pendant la pause repartent pour 24 h.
  if (jusqua === null) await supabase.from("restaurant_paniers").update({ derniere_activite_le: maintenant.toISOString() }).eq("metier", "commerce").eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId).eq("statut", "actif");
  return { pause_jusqu_au: jusqua };
}

// --- Tables -----------------------------------------------------------------------

export type Table = { id: string; nom: string; position: number };

export async function listerTables(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string): Promise<Table[]> {
  const { data } = await supabase
    .from("restaurant_tables")
    .select("id, nom, position")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("etablissement_id", etablissementId)
    .order("position")
    .order("created_at")
    .limit(LIMITES_COMMANDE.tables);
  return (data ?? []) as Table[];
}

export async function ajouterTables(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  const noms = Array.isArray(body.noms) ? body.noms.map(validerNomTable).filter((n): n is string => !!n) : [];
  if (noms.length === 0) throw new ErreurCommande("Indiquez au moins un nom ou numéro de table.");
  const existantes = await listerTables(supabase, gestionnaireId, e.id);
  const deja = new Set(existantes.map((t) => t.nom.toLowerCase()));
  const nouvelles = [...new Set(noms)].filter((n) => !deja.has(n.toLowerCase()));
  if (existantes.length + nouvelles.length > LIMITES_COMMANDE.tables) throw new ErreurCommande(`${LIMITES_COMMANDE.tables} tables au plus par établissement.`);
  if (nouvelles.length === 0) return { ajoutees: 0 };
  const debut = existantes.reduce((m, t) => Math.max(m, t.position), 0) + 1;
  const { error } = await supabase
    .from("restaurant_tables")
    .insert(nouvelles.map((nom, i) => ({ gestionnaire_id: gestionnaireId, etablissement_id: e.id, nom, position: debut + i })));
  if (error) throw new ErreurCommande(error.code === "23505" ? "Une table porte déjà ce nom." : "Ajout impossible.", error.code === "23505" ? 409 : 500);
  return { ajoutees: nouvelles.length };
}

export async function renommerTable(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const nom = validerNomTable(body.nom);
  if (!estUuid(body.id) || !nom) throw new ErreurCommande("Nom de table invalide.");
  const { error } = await supabase.from("restaurant_tables").update({ nom }).eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCommande(error.code === "23505" ? "Une table porte déjà ce nom." : "Modification impossible.", error.code === "23505" ? 409 : 500);
}

export async function supprimerTable(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurCommande("Table invalide.");
  await supabase.from("restaurant_tables").delete().eq("id", id).eq("gestionnaire_id", gestionnaireId);
}

// --- Créneaux ----------------------------------------------------------------------

export type ContexteCreneaux = { fuseau: string; horaires: Horaires | null; fermetures: Fermeture[]; comptes: Map<string, number> };

export async function chargerContexteCreneaux(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string, maintenant: Date): Promise<ContexteCreneaux> {
  const [fuseau, { horaires, fermetures }, { data }] = await Promise.all([
    lireFuseauEtablissement(supabase, gestionnaireId, etablissementId),
    lireHorairesEntreprise(supabase, gestionnaireId),
    supabase
      .from("restaurant_commandes")
      .select("creneau, created_at")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("etablissement_id", etablissementId)
      .neq("statut", "refusee")
      .gte("created_at", new Date(maintenant.getTime() - 86_400_000).toISOString())
      .limit(2000),
  ]);
  const comptes = new Map<string, number>();
  for (const c of (data ?? []) as { creneau: string | null; created_at: string }[]) {
    const cle = cleCreneau(new Date(c.creneau ?? c.created_at));
    comptes.set(cle, (comptes.get(cle) ?? 0) + 1);
  }
  return { fuseau, horaires, fermetures, comptes };
}

export type EvaluationCreneaux = {
  // Peut-on commander maintenant (horaires, pause) ?
  ouvert: boolean;
  raison: string | null;
  pauseJusqua: Date | null;
  // Premier créneau où la commande peut être servie (mode donné), ou null.
  premier: Date | null;
};

export function evaluerCreneaux(e: EtablissementCommande, ctx: ContexteCreneaux, maintenant: Date, mode: ModeCommande | null): EvaluationCreneaux {
  const r = e.reglages;
  const ouvertA = (d: Date) => etatCommande(e, ctx.horaires, ctx.fermetures, d, ctx.fuseau).ouvert;
  const pleinA = (d: Date) => r.cadence_max_par_creneau != null && (ctx.comptes.get(cleCreneau(d)) ?? 0) >= r.cadence_max_par_creneau;
  const pause = !e.demonstration && r.pause_jusqu_au && new Date(r.pause_jusqu_au) > maintenant ? new Date(r.pause_jusqu_au) : null;
  const etat = etatCommande(e, ctx.horaires, ctx.fermetures, maintenant, ctx.fuseau);
  const base = new Date(Math.max(maintenant.getTime(), pause?.getTime() ?? 0) + delaiMinimalMinutes(mode, r) * 60_000);
  const pas = mode === "a_emporter" ? r.intervalle_retrait_minutes : 15;
  const premier = prochainCreneau(base, ouvertA, pleinA, pas);
  const raison = pause ? "Les commandes sont en pause" : !etat.ouvert ? etat.raison ?? "Fermé" : null;
  return { ouvert: !pause && etat.ouvert, raison, pauseJusqua: pause, premier };
}

// Le créneau demandé (instant) est-il possible ? Sinon, le message d'erreur.
export function verifierCreneau(e: EtablissementCommande, ctx: ContexteCreneaux, maintenant: Date, mode: ModeCommande, instant: Date): string | null {
  const r = e.reglages;
  const eval_ = evaluerCreneaux(e, ctx, maintenant, mode);
  if (!eval_.premier) return "Aucun créneau disponible dans les 7 prochains jours.";
  if (instant.getTime() < eval_.premier.getTime() - 60_000) return "trop_tot";
  if (!etatCommande(e, ctx.horaires, ctx.fermetures, instant, ctx.fuseau).ouvert) return "ferme";
  if (r.cadence_max_par_creneau != null && (ctx.comptes.get(cleCreneau(instant)) ?? 0) >= r.cadence_max_par_creneau) return "plein";
  return null;
}

// --- Envoi d'un message dans une conversation (sans pause de l'IA) --------------

export class ErreurHorsFenetre extends Error {
  constructor() {
    super("Fenêtre de 24 h fermée");
    this.name = "ErreurHorsFenetre";
  }
}

export async function envoyerTexteConversation(
  supabase: SupabaseClient,
  conversation: Pick<Conversation, "id" | "gestionnaire_id" | "canal" | "channel_account_id" | "contact_id" | "dernier_entrant_le">,
  texte: string,
  metadonnees: Record<string, unknown>,
  deps: DependancesEnvoi = {},
  // Bouton interactif (WhatsApp seulement, ex. « Payer ») ; repli en texte.
  interactif?: Interactif | null
) {
  const maintenant = deps.maintenant?.() ?? new Date();
  if (!estDansFenetre24h(conversation.dernier_entrant_le, maintenant)) throw new ErreurHorsFenetre();
  const texteSeul = interactif?.type === "cta" ? `${texte}\n${interactif.url}` : texte;
  const { data: contact } = await supabase.from("contacts").select("telephone, identifiant_externe").eq("id", conversation.contact_id).eq("gestionnaire_id", conversation.gestionnaire_id).maybeSingle();
  const c = contact as { telephone: string | null; identifiant_externe: string | null } | null;
  if (conversation.canal === "whatsapp") {
    const { data: compte } = conversation.channel_account_id
      ? await supabase.from("channel_accounts").select("numero_e164").eq("id", conversation.channel_account_id).maybeSingle()
      : { data: null };
    const numero = (compte as { numero_e164: string | null } | null)?.numero_e164;
    if (!numero || !c?.telephone) throw new Error("Numéro de la conversation introuvable");
    if (interactif) {
      try {
        return await envoyerInteractifWhatsApp(
          supabase,
          { gestionnaireId: conversation.gestionnaire_id, conversationId: conversation.id, from: `whatsapp:${numero}`, to: `whatsapp:${c.telephone}`, corps: texte, interactif, metadonnees },
          deps
        );
      } catch (erreur) {
        console.warn("[restaurant] Message interactif refusé : repli en texte", { conversation: conversation.id, erreur: (erreur as Error)?.name });
      }
    }
    return envoyerTexteLibreWhatsApp(
      { supabase, conversationId: conversation.id, from: `whatsapp:${numero}`, to: `whatsapp:${c.telephone}`, corps: texteSeul, auteur: "systeme", metadonnees },
      deps
    );
  }
  if (conversation.canal === "messenger" || conversation.canal === "instagram") {
    if (!c?.identifiant_externe) throw new Error("Destinataire introuvable");
    return envoyerMessageSocial({ supabase, conversationId: conversation.id, destinataire: c.identifiant_externe, corps: texteSeul, auteur: "systeme", metadonnees }, { maintenant: deps.maintenant });
  }
  throw new Error("Canal non pris en charge");
}

// --- Commandes : lecture --------------------------------------------------------------

export function lireCommande(l: Record<string, unknown>): Commande {
  return {
    ...(l as unknown as Commande),
    sous_total: Number(l.sous_total),
    frais_livraison: Number(l.frais_livraison),
    frais_service: Number(l.frais_service ?? 0),
    remise: Number(l.remise ?? 0),
    total: Number(l.total),
    livraison_frais: l.livraison_frais == null ? null : Number(l.livraison_frais),
    livraison_frais_prevus: l.livraison_frais_prevus == null ? null : Number(l.livraison_frais_prevus),
    articles: (l.articles as ArticlePanier[]) ?? [],
    suivi_client: (l.suivi_client as Commande["suivi_client"]) ?? {},
  };
}

async function exigerCommande(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<Commande> {
  if (!estUuid(id)) throw new ErreurCommande("Commande invalide.");
  const { data } = await supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurCommande("Commande introuvable.", 404);
  return lireCommande(data as Record<string, unknown>);
}

export type FiltresCommandes = { recherche?: string; statut?: string; mode?: string; jour?: string; limite?: number };

// Commandes du jour pour l'écran de cuisine (non terminées + terminées et
// refusées d'aujourd'hui), ou historique filtré.
export async function listerCommandes(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string, vue: "cuisine" | "historique", filtres: FiltresCommandes = {}, maintenant = new Date()) {
  let q = supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", etablissementId);
  if (vue === "cuisine") {
    q = q
      .neq("statut", "attente_paiement")
      .gte("created_at", new Date(maintenant.getTime() - 36 * 3600_000).toISOString())
      .order("created_at", { ascending: true })
      .limit(300);
  } else {
    if (filtres.statut && /^[a-z_]{3,20}$/.test(filtres.statut)) q = q.eq("statut", filtres.statut);
    if (filtres.mode && /^[a-z_]{3,20}$/.test(filtres.mode)) q = q.eq("mode", filtres.mode);
    if (filtres.jour && /^\d{4}-\d{2}-\d{2}$/.test(filtres.jour)) {
      const debut = new Date(`${filtres.jour}T00:00:00Z`);
      q = q.gte("created_at", new Date(debut.getTime() - 14 * 3600_000).toISOString()).lt("created_at", new Date(debut.getTime() + 38 * 3600_000).toISOString());
    }
    const r = (filtres.recherche ?? "").trim().replace(/[%,()*]/g, "").slice(0, 40);
    if (r) {
      const n = Number(r.replace(/^#/, ""));
      q = Number.isInteger(n) && n > 0 && n < 1000 ? q.eq("numero", n) : q.or(`nom_client.ilike.%${r}%,telephone_client.ilike.%${r}%`);
    }
    q = q.order("created_at", { ascending: false }).limit(Math.min(filtres.limite ?? 100, 500));
  }
  const { data } = await q;
  return ((data ?? []) as Record<string, unknown>[]).map(lireCommande);
}

// --- Création (assistant) -------------------------------------------------------------

export type EntreeCreation = {
  // Boutique : identifiant déjà utilisé pour réserver le stock.
  id?: string;
  gestionnaireId: string;
  etablissement: EtablissementCommande;
  conversation: Pick<Conversation, "id" | "canal" | "contact_id">;
  contact: { nom: string | null; telephone: string | null };
  articles: ArticlePanier[];
  mode: ModeCommande;
  table_nom: string | null;
  creneau: Date | null;
  adresse: Commande["adresse"];
  paiement: Commande["paiement_mode"];
  nom_client: string | null;
  remarque: string | null;
  frais: number;
  // R1-c : statistiques et paiement en ligne.
  venteAdditionnelle?: Commande["vente_additionnelle"];
  interventionHumaine?: boolean | null;
  email?: string | null;
  // Prestataire de livraison : téléphone donné hors WhatsApp, devis du
  // récapitulatif (prestataire retenu, coût prévu).
  telephone?: string | null;
  devisLivraison?: DevisPanier | null;
  // R1-d : frais de service, remises et produit offert (calculés par le
  // serveur, experience-commun.ts).
  fraisService?: number;
  remises?: Remise[];
  produitOffert?: { id: string; nom: string } | null;
  // Commande ni payée ni acceptée complétée par le client (migration 088),
  // relue par verifierReprise : elle est mise à jour, avec un nouveau lien.
  reprise?: Commande | null;
};

export type LienPaiementCommande = { id?: string; code?: string; url: string; expire_le: string; minutes: number; obligatoire: boolean; test: boolean; fournisseur: string };
// lien_en_attente : paiement en ligne choisi mais lien non créé (fournisseur
// en erreur) ; la commande attend, le lien est recréé par relancerLiensPaiement.
export type CommandeCreee = Commande & { lien_paiement?: LienPaiementCommande; lien_en_attente?: { raison: string | null } };

// Relance du lien de paiement (migration 076) : 1, 5 et 15 minutes après le
// premier échec, puis abandon honnête.
export const RELANCES_LIEN_MINUTES = [1, 5, 15];

// raison = message du fournisseur (sans clé ni donnée personnelle), pour
// l'alerte au restaurant.
export class ErreurLienPaiement extends ErreurCommande {
  constructor(message: string, public raison: string | null = null) {
    super(message, 502);
    this.name = "ErreurLienPaiement";
  }
}

// Lien de paiement non créé : alerte au restaurant avec la raison (une par
// conversation et par 10 minutes), le client attend une réponse.
export async function alerterLienPaiementImpossible(
  supabase: SupabaseClient,
  x: { gestionnaireId: string; etablissementId: string; etablissementNom: string; conversationId: string | null; raison: string | null; numero?: string; final?: boolean; metier?: string | null },
  maintenant = new Date()
) {
  const lien = x.conversationId ? `/dashboard/messages?c=${x.conversationId}` : `/dashboard/${x.metier === "commerce" ? "commerce" : "restaurant"}/reglages?vue=paiement&e=${x.etablissementId}`;
  const ecran = x.metier === "commerce" ? "Commerce" : "Restaurant";
  const { data } = await supabase
    .from("notifications")
    .select("id")
    .eq("gestionnaire_id", x.gestionnaireId)
    .eq("type", "paiement_lien_erreur")
    .eq("lien", lien)
    .gte("created_at", new Date(maintenant.getTime() - 10 * 60_000).toISOString())
    .limit(1);
  // La dernière alerte (échec définitif) part toujours.
  if (data?.length && !x.final) return;
  const raison = x.raison ? ` (${x.raison})` : "";
  const commande = x.numero ? `de la commande ${x.numero} ` : "";
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: x.gestionnaireId,
    type: "paiement_lien_erreur",
    titre: x.final ? `Paiement en ligne toujours impossible : ${x.etablissementNom}` : `Paiement en ligne impossible : ${x.etablissementNom}`,
    message: x.final
      ? `Le lien de paiement ${commande}n'a toujours pas pu être créé après 4 essais${raison}. La commande est annulée ; votre client a été prévenu et son panier est gardé. Vérifiez ${ecran} → Réglages → Paiement.`
      : `Le lien de paiement ${commande}n'a pas pu être créé${raison}. AkilAI réessaie automatiquement dans 1, 5 et 15 minutes et prévient votre client du résultat ; si vous lui répondez vous-même, les essais s'arrêtent. Vérifiez ${ecran} → Réglages → Paiement.`,
    lien,
  });
  if (error) console.error("[restaurant] Alerte de lien de paiement non enregistrée", { code: error.code });
}

export type DependancesCreation = {
  notifierEquipe?: typeof notifierEquipeCommande;
  preparerLien?: typeof preparerLienCommande;
  fournisseurs?: DependancesFournisseurs;
  maintenant?: () => Date;
  // Démonstration (migration 081) : lancement différé de l'acceptation.
  planifier?: Planificateur | null;
};

// Commande que le client complète, relue juste avant la mise à jour : un
// paiement arrivé sur l'ancien lien est vérifié chez le fournisseur. null :
// annulée ou refusée entre-temps (le panier devient une commande neuve).
// Lève ErreurRepriseFermee si elle est payée ou acceptée.
export async function verifierReprise(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, deps: DependancesCreation = {}): Promise<Commande | null> {
  const lire = async () => {
    const { data } = await supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("id", commandeId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    return data ? lireCommande(data as Record<string, unknown>) : null;
  };
  let c = await lire();
  if (etatReprise(c) === "ouverte" && c!.paiement_mode === "en_ligne") {
    await (await import("./paiements/suivi-paiements")).verifierPaiementsCommande(supabase, commandeId, { fournisseurs: deps.fournisseurs, maintenant: deps.maintenant });
    c = await lire();
  }
  const etat = etatReprise(c);
  if (etat === "fermee") throw new ErreurRepriseFermee();
  return etat === "ouverte" ? c : null;
}

export async function creerCommande(supabase: SupabaseClient, e: EntreeCreation, deps: DependancesCreation = {}): Promise<CommandeCreee> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const reprise = e.reprise ?? null;
  // Même commande, même numéro.
  const { data: numero, error: erreurNumero } = reprise ? { data: reprise.numero, error: null } : await supabase.rpc("restaurant_numero_commande", { p_etablissement: e.etablissement.id });
  if (erreurNumero || typeof numero !== "number") throw new ErreurCommande("Numérotation de la commande impossible.", 500);
  const st = sousTotal(e.articles);
  const frais = e.mode === "livraison" ? e.frais : 0;
  const fraisService = e.fraisService ?? 0;
  const remises = (e.remises ?? []).filter((r) => r.montant > 0 || r.type === "produit_offert");
  const remise = remises.reduce((s, r) => s + r.montant, 0);
  const total = totalCommande({ sousTotal: st, fraisLivraison: frais, fraisService, remise }, e.etablissement.devise);
  // Produit offert : ligne à 0 ajoutée à la commande (transmise à la caisse).
  const articles: ArticlePanier[] = e.produitOffert
    ? [...e.articles, { id: idCourt(), type: "produit", ref_id: e.produitOffert.id, nom: `${e.produitOffert.nom} (offert)`, quantite: 1, prix_unitaire: 0, options: [], choix: [], remarque: null }]
    : e.articles;
  const id = reprise?.id ?? e.id ?? crypto.randomUUID();
  // Établissement de démonstration (migration 081, relu en base) : plafond
  // de commandes, paiement simulé (aucun fournisseur), acceptation seule.
  const demo = e.etablissement.demonstration === true || (await import("./demo").then((m) => m.etablissementEnDemonstration(supabase, e.etablissement.id)));
  if (demo && !reprise && (await import("./demo").then((m) => m.commandesDemoBloquees(supabase, e.contact.telephone ?? null, deps)))) throw new ErreurCommande(MESSAGE_LIMITE_DEMO, 429);

  // Paiement en ligne : le lien est créé AVANT l'enregistrement. S'il ne peut
  // pas l'être, rien n'est enregistré et l'assistant propose un autre moyen.
  let lien: LienCommande | null = null;
  let echecLien: { raison: string | null } | null = null;
  const enLigne = e.paiement === "en_ligne";
  // Paiement en ligne choisi (obligatoire ou au choix du client) : la
  // commande n'arrive en cuisine et à la caisse qu'une fois payée.
  const obligatoire = enLigne;
  if (enLigne && !demo) {
    try {
      lien = await (deps.preparerLien ?? preparerLienCommande)(
        supabase,
        {
          gestionnaireId: e.gestionnaireId,
          etablissementId: e.etablissement.id,
          etablissementNom: e.etablissement.nom,
          commandeId: id,
          reference: `Commande ${numeroCourt(numero)}`,
          montant: total,
          devise: e.etablissement.devise,
          delaiMinutes: e.etablissement.reglages.paiement.delai_lien_minutes,
          client: { nom: e.nom_client ?? e.contact.nom, telephone: e.contact.telephone, email: e.email ?? null },
          maintenant,
        },
        deps.fournisseurs
      );
    } catch (erreur) {
      // La commande est quand même enregistrée (en attente de paiement, hors
      // de l'écran Commandes) : le lien est recréé automatiquement et le
      // client prévenu du résultat (relancerLiensPaiement).
      console.error("[restaurant] Lien de paiement non créé", { etablissement: e.etablissement.id, ...journalErreurFournisseur(erreur) });
      echecLien = { raison: raisonErreurFournisseur(erreur) };
    }
  }

  const statut: StatutCommande = obligatoire ? "attente_paiement" : "nouvelle";
  const ligne = {
      id,
      gestionnaire_id: e.gestionnaireId,
      etablissement_id: e.etablissement.id,
      numero,
      conversation_id: e.conversation.id,
      contact_id: e.conversation.contact_id,
      canal: e.conversation.canal,
      mode: e.mode,
      table_nom: e.mode === "sur_place" ? e.table_nom : null,
      creneau: e.creneau?.toISOString() ?? null,
      adresse: e.mode === "livraison" && e.adresse ? { ...e.adresse, lien_maps: lienMaps(e.adresse) } : null,
      articles,
      remarque: e.remarque,
      nom_client: e.nom_client ?? e.contact.nom,
      telephone_client: e.conversation.canal === "whatsapp" ? e.contact.telephone : (e.telephone ?? null),
      ...(e.mode === "livraison" && e.devisLivraison
        ? {
            livraison_prestataire: e.devisLivraison.prestataire ?? "uber_direct",
            livraison_devis_id: e.devisLivraison.quote_id,
            livraison_devis_expire_le: e.devisLivraison.expire_le,
            livraison_frais: e.devisLivraison.tarif,
            livraison_frais_prevus: e.devisLivraison.tarif,
            livraison_devise: e.devisLivraison.devise,
            livraison_devis_compares: e.devisLivraison.compares ?? null,
          }
        : {}),
      devise: e.etablissement.devise,
      sous_total: st,
      frais_livraison: frais,
      frais_service: fraisService,
      remise,
      remises: remises.length ? remises : null,
      total,
      paiement_mode: e.paiement,
      statut,
      recue_le: obligatoire ? null : maintenant.toISOString(),
      paiement_fournisseur: demo && enLigne ? "demo" : (lien?.compte.fournisseur ?? null),
      paiement_mode_test: demo ? true : (lien?.compte.mode_test ?? false),
      demonstration: demo,
      vente_additionnelle: e.venteAdditionnelle ?? null,
      intervention_humaine: e.interventionHumaine ?? null,
      ...(echecLien
        ? {
            lien_echec_le: maintenant.toISOString(),
            lien_essais: 1,
            lien_erreur: echecLien.raison,
            lien_relance_le: new Date(maintenant.getTime() + RELANCES_LIEN_MINUTES[0] * 60_000).toISOString(),
          }
        : {}),
  };
  const { data, error } = reprise
    ? await supabase
        .from("restaurant_commandes")
        .update({
          ...ligne,
          recue_le: obligatoire ? null : (reprise.recue_le ?? ligne.recue_le),
          // Statistiques d'origine gardées ; relance d'un ancien lien arrêtée.
          vente_additionnelle: reprise.vente_additionnelle ?? ligne.vente_additionnelle,
          intervention_humaine: reprise.intervention_humaine ?? ligne.intervention_humaine,
          ...(echecLien ? { lien_relance_fin: null } : { lien_relance_le: null, lien_erreur: null }),
          updated_at: maintenant.toISOString(),
        })
        .eq("id", id)
        .eq("gestionnaire_id", e.gestionnaireId)
        // Payée ou acceptée pendant la mise à jour : rien n'est changé.
        .eq("statut", reprise.statut)
        .eq("paiement_statut", "a_payer")
        .select(COLONNES_COMMANDE)
        .maybeSingle()
    : await supabase.from("restaurant_commandes").insert(ligne).select(COLONNES_COMMANDE).single();
  if (error || !data) {
    if (lien) await annulerLien(lien.compte.fournisseur, lien.compte.cles, lien.referenceExterne, deps.fournisseurs).catch(() => undefined);
    if (reprise && !error) throw new ErreurRepriseFermee();
    throw new ErreurCommande("Enregistrement de la commande impossible.", 500);
  }
  // Nouveau total : l'ancien lien ne peut plus être payé.
  if (reprise) await abandonnerLienEnAttente(supabase, e.gestionnaireId, id, deps.fournisseurs);
  const commande: CommandeCreee = lireCommande(data as Record<string, unknown>);
  if (echecLien) commande.lien_en_attente = echecLien;

  if (lien) commande.lien_paiement = await enregistrerLien(supabase, e.gestionnaireId, commande, lien, e.etablissement.reglages.paiement.delai_lien_minutes, obligatoire);
  if (demo && enLigne) commande.lien_paiement = await enregistrerLienDemo(supabase, e.gestionnaireId, commande, e.etablissement.reglages.paiement.delai_lien_minutes, maintenant);

  // Paiement obligatoire : l'équipe n'est prévenue qu'au paiement.
  if (reprise?.statut === "nouvelle") await signalerCommandeCompletee(supabase, e.gestionnaireId, reprise, commande);
  else if (!obligatoire) await annoncerCommande(supabase, e.gestionnaireId, commande, e.etablissement, deps);
  if (demo && !reprise) {
    const d = await import("./demo");
    await d.compterCommandeDemo(supabase, e.contact.telephone ?? null, deps);
    // Acceptée quelques secondes après (la tâche de chaque minute prend le relais).
    if (!obligatoire) await d.planifierAcceptationDemo(supabase, e.gestionnaireId, commande.id, deps as Record<string, unknown>);
  }
  console.info(reprise ? "[restaurant] Commande complétée" : "[restaurant] Commande enregistrée", { commande: commande.id, mode: commande.mode, statut: commande.statut, lien_en_attente: !!echecLien });
  return commande;
}

// Commande déjà sur l'écran de l'équipe (réglée à la remise) et complétée par
// le client avant son acceptation.
async function signalerCommandeCompletee(supabase: SupabaseClient, gestionnaireId: string, avant: Commande, apres: Commande) {
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: gestionnaireId,
    type: "commande_modifiee",
    titre: `Commande ${numeroCourt(apres.numero)} : complétée par le client`,
    message: `${resumeArticles(apres.articles)}. Total : ${formaterPrix(apres.total, apres.devise)} (avant : ${formaterPrix(avant.total, avant.devise)}).`,
    lien: cheminCommandes(apres.metier, apres.etablissement_id),
  });
  if (error) console.error("[restaurant] Notification d'ajout non créée", { commande: apres.id, code: error.code });
}

// Paiement du lien créé : ligne restaurant_paiements et lien envoyé au client.
async function enregistrerLien(supabase: SupabaseClient, gestionnaireId: string, commande: Commande, lien: LienCommande, minutes: number, obligatoire: boolean): Promise<LienPaiementCommande> {
  const total = commande.total;
  {
    const paiementId = crypto.randomUUID();
    const { error: erreurPaiement } = await supabase.from("restaurant_paiements").insert({
      id: paiementId,
      gestionnaire_id: gestionnaireId,
      etablissement_id: commande.etablissement_id,
      commande_id: commande.id,
      compte_id: lien.compte.id,
      fournisseur: lien.compte.fournisseur,
      mode_test: lien.compte.mode_test,
      obligatoire,
      montant: total,
      devise: commande.devise,
      reference_externe: lien.referenceExterne,
      url: lien.url,
      lien_tableau: lien.lienTableau,
      expire_le: lien.expireLe.toISOString(),
      // Page de paiement AkilAI (migration 075).
      code: lien.code,
      interface: lien.interface,
      client_secret_chiffre: lien.clientSecret ? chiffrerCleApi(lien.clientSecret) : null,
    });
    if (erreurPaiement) console.error("[restaurant] Paiement non enregistré", { commande: commande.id, code: erreurPaiement.code });
    return {
      id: erreurPaiement ? undefined : paiementId,
      code: erreurPaiement ? undefined : lien.code,
      // Lien envoyé au client : page de paiement AkilAI (jamais l'adresse du
      // fournisseur, sauf si le paiement n'a pas pu être enregistré).
      url: erreurPaiement && lien.interface === "heberge" ? lien.url : lien.urlClient,
      expire_le: lien.expireLe.toISOString(),
      minutes,
      obligatoire,
      test: lien.compte.mode_test,
      fournisseur: nomFournisseur(lien.compte.fournisseur),
    };
  }
}

// Paiement simulé (établissement de démonstration, migration 081) : même
// page de paiement AkilAI, bouton « Payer (démonstration) », aucun
// fournisseur appelé, rien n'est débité.
async function enregistrerLienDemo(supabase: SupabaseClient, gestionnaireId: string, commande: Commande, minutes: number, maintenant: Date): Promise<LienPaiementCommande> {
  const code = genererCodePaiement();
  const url = urlCheckout(code, commande.devise, urlApplication());
  const expire = new Date(maintenant.getTime() + minutes * 60_000).toISOString();
  const paiementId = crypto.randomUUID();
  const { error } = await supabase.from("restaurant_paiements").insert({
    id: paiementId,
    gestionnaire_id: gestionnaireId,
    etablissement_id: commande.etablissement_id,
    commande_id: commande.id,
    compte_id: null,
    fournisseur: "demo",
    mode_test: true,
    obligatoire: true,
    montant: commande.total,
    devise: commande.devise,
    reference_externe: `demo-${code}`,
    url,
    expire_le: expire,
    code,
    interface: "heberge",
  });
  if (error) console.error("[restaurant] Paiement simulé non enregistré", { commande: commande.id, code: error.code });
  return { id: error ? undefined : paiementId, code: error ? undefined : code, url, expire_le: expire, minutes, obligatoire: true, test: true, fournisseur: "Démonstration" };
}

// Arrivée d'une commande sur l'écran Commandes : notification du tableau de
// bord + WhatsApp de l'équipe.
export async function annoncerCommande(
  supabase: SupabaseClient,
  gestionnaireId: string,
  commande: Commande,
  e: Pick<Etablissement, "id" | "nom">,
  deps: { notifierEquipe?: typeof notifierEquipeCommande; caisse?: DependancesCaisse } = {}
) {
  const lien = `${urlApplication()}${cheminCommandes(commande.metier, e.id)}`;
  const { error: erreurNotif } = await supabase.from("notifications").insert({
    gestionnaire_id: gestionnaireId,
    type: "nouvelle_commande",
    titre: `Nouvelle commande ${numeroCourt(commande.numero)}${commande.paiement_statut === "payee" ? " (payée)" : ""}`,
    message: `${e.nom} : ${resumeArticles(commande.articles, 200)} — ${formaterPrix(commande.total, commande.devise)}.`,
    lien: cheminCommandes(commande.metier, e.id),
  });
  if (erreurNotif) console.error("[restaurant] Notification de commande non créée", { commande: commande.id, code: erreurNotif.code });
  // Démonstration : ni WhatsApp à l'équipe, ni caisse (aucun appel externe).
  if (commande.demonstration) return;
  await (deps.notifierEquipe ?? notifierEquipeCommande)(supabase, {
    gestionnaireId,
    numero: numeroCourt(commande.numero),
    restaurant: e.nom,
    articles: resumeArticles(commande.articles),
    total: formaterPrix(commande.total, commande.devise),
    lien,
  });
  // Caisse via HubRise : envoi de la commande (sans effet si l'établissement
  // n'est pas connecté). Une erreur ne bloque jamais la commande.
  try {
    await preparerEnvoiCaisse(supabase, gestionnaireId, commande.id, e.id, deps.caisse);
  } catch (erreur) {
    console.error("[restaurant] Envoi à la caisse", { commande: commande.id, erreur: (erreur as Error)?.name });
  }
}

// --- Actions de l'écran Commandes -------------------------------------------------

export type DependancesSuivi = DependancesEnvoi & DependancesEnvoiModele & { envoyerCourse?: typeof envoyerModeleTwilio; caisse?: DependancesCaisse; paiements?: DependancesFournisseurs };

// Action faite sur l'écran Commandes : renvoyée à la caisse quand la commande
// y a été transmise (jamais bloquant).
async function relayer(supabase: SupabaseClient, c: Commande, deps: DependancesSuivi) {
  if (!c.hubrise_order_id || c.demonstration) return;
  await relayerStatutCaisse(supabase, c, deps.caisse).catch(() => undefined);
}

async function majCommande(supabase: SupabaseClient, gestionnaireId: string, id: string, depuis: StatutCommande[], maj: Record<string, unknown>) {
  const { data, error } = await supabase
    .from("restaurant_commandes")
    .update({ ...maj, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("gestionnaire_id", gestionnaireId)
    .in("statut", depuis)
    .select(COLONNES_COMMANDE)
    .maybeSingle();
  if (error) throw new ErreurCommande("Mise à jour impossible.", 500);
  if (!data) throw new ErreurCommande("Cette commande a déjà changé de statut : l'écran va se mettre à jour.", 409);
  return lireCommande(data as Record<string, unknown>);
}

export async function accepterCommande(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesSuivi = {}) {
  const c = await exigerCommande(supabase, gestionnaireId, body.id);
  if (c.metier === "commerce") return accepterCommandeBoutique(supabase, gestionnaireId, c, body, deps);
  const minutes = Number(body.minutes);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 600) throw new ErreurCommande("Temps estimé invalide (0 à 600 minutes).");
  const maintenant = deps.maintenant?.() ?? new Date();
  const maj = await majCommande(supabase, gestionnaireId, c.id, ["nouvelle"], {
    statut: "acceptee",
    acceptee_le: maintenant.toISOString(),
    temps_estime_minutes: minutes,
    pret_estime_le: new Date(maintenant.getTime() + minutes * 60_000).toISOString(),
  });
  await envoyerSuiviClient(supabase, maj, "acceptee", deps);
  await relayer(supabase, maj, deps);
  await planifierCourseLivraison(supabase, gestionnaireId, maj, maintenant);
  return maj;
}

// Boutique : pas d'heure à la minute, un délai annoncé en texte libre
// (facultatif, prérempli avec celui des réglages).
async function accepterCommandeBoutique(supabase: SupabaseClient, gestionnaireId: string, c: Commande, body: Record<string, unknown>, deps: DependancesSuivi) {
  const delai = typeof body.delai === "string" ? body.delai.replace(/\s+/g, " ").trim() : "";
  if (delai.length > 80) throw new ErreurCommande("Délai annoncé : 80 caractères au plus.");
  const maj = await majCommande(supabase, gestionnaireId, c.id, ["nouvelle"], { statut: "acceptee", acceptee_le: (deps.maintenant?.() ?? new Date()).toISOString(), delai_annonce: delai || null });
  await envoyerSuiviClient(supabase, maj, "acceptee", deps);
  return maj;
}

// Acceptation automatique des commandes payées (réglage de l'établissement,
// migration 076) : heure prévue = maintenant + temps de préparation. Jamais
// pour une commande transmise à la caisse (la caisse décide).
export async function accepterSiAutomatique(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, deps: DependancesSuivi = {}): Promise<boolean> {
  const { data } = await supabase.from("restaurant_commandes").select("id, etablissement_id, statut, mode, paiement_statut, hubrise_statut, demonstration").eq("id", commandeId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const c = data as { id: string; etablissement_id: string; statut: string; mode?: string; paiement_statut: string | null; hubrise_statut: string | null; demonstration?: boolean } | null;
  // Démonstration : acceptée quelques secondes après, quel que soit le
  // paiement (la tâche de chaque minute prend le relais).
  if (c?.demonstration === true && c.statut === "nouvelle") {
    await (await import("./demo")).planifierAcceptationDemo(supabase, gestionnaireId, c.id, deps as Record<string, unknown>);
    return false;
  }
  if (!c || c.statut !== "nouvelle" || c.paiement_statut !== "payee" || c.hubrise_statut) return false;
  const { data: e } = await supabase.from("restaurant_etablissements").select("acceptation_auto_payees, preparation_minutes, metier, reglages_commerce").eq("id", c.etablissement_id).maybeSingle();
  const etab = e as { acceptation_auto_payees: boolean; preparation_minutes: number; metier?: string; reglages_commerce?: unknown } | null;
  if (!etab?.acceptation_auto_payees) return false;
  // Boutique : le délai des réglages est annoncé, pas une heure.
  const delais = etab.metier === "commerce" ? lireReglagesCommerce(etab.reglages_commerce) : null;
  try {
    await accepterCommande(supabase, gestionnaireId, delais ? { id: c.id, delai: c.mode === "livraison" ? delais.delai_livraison : delais.delai_retrait } : { id: c.id, minutes: Math.min(600, Math.max(0, etab.preparation_minutes ?? 20)) }, deps);
    await supabase.from("restaurant_commandes").update({ acceptee_auto: true }).eq("id", c.id);
    console.info("[restaurant] Commande payée acceptée automatiquement", { commande: c.id });
    return true;
  } catch (erreur) {
    if (!(erreur instanceof ErreurCommande && erreur.status === 409)) console.error("[restaurant] Acceptation automatique impossible", { commande: c.id, erreur: (erreur as Error)?.name });
    return false;
  }
}

export async function refuserCommande(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesSuivi = {}, automatique = false) {
  const c = await exigerCommande(supabase, gestionnaireId, body.id);
  const texte = typeof body.motif === "string" ? body.motif.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  // Type du motif : choisi sur l'écran Commandes, sinon déduit du texte.
  const classe = classerMotifRefus(texte, c.articles);
  const type: TypeMotifRefus = estTypeMotifRefus(body.type) ? body.type : classe.type;
  let produit: string | null = null;
  if (type === "rupture") {
    produit = typeof body.produit === "string" ? body.produit.replace(/\s+/g, " ").trim().slice(0, 120) : classe.produit;
    if (!produit) throw new ErreurCommande("Choisissez le produit en rupture.");
  }
  const libelle = TYPES_MOTIF_REFUS.find((t) => t.code === type)!.libelle;
  const motif = texte || (type === "rupture" ? `Rupture : ${produit}` : libelle);
  const maintenant = deps.maintenant?.() ?? new Date();
  let maj = await majCommande(supabase, gestionnaireId, c.id, automatique ? ["nouvelle"] : ["nouvelle", "acceptee", "en_preparation"], {
    statut: "refusee",
    refusee_le: maintenant.toISOString(),
    motif_refus: motif,
    motif_refus_type: type,
    motif_refus_produit: produit,
    refus_automatique: automatique,
    // Payée en ligne : remboursement automatique tenté juste après ; s'il
    // échoue, le restaurant rembourse depuis son compte puis clique « Remboursée ».
    ...(c.paiement_statut === "payee" && c.paiement_mode === "en_ligne" ? { paiement_statut: "a_rembourser" } : {}),
  });
  if (maj.paiement_statut === "a_rembourser") maj = await rembourserOuSignaler(supabase, maj, deps);
  else await abandonnerLienEnAttente(supabase, gestionnaireId, c.id);
  await envoyerSuiviClient(supabase, maj, "refusee", deps);
  await relayer(supabase, maj, deps);
  await annulerCourseSiActive(supabase, gestionnaireId, c, deps);
  return maj;
}

export async function changerStatutCommande(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesSuivi = {}) {
  const c = await exigerCommande(supabase, gestionnaireId, body.id);
  const statut = body.statut as StatutCommande;
  if (!TRANSITIONS[c.statut]?.includes(statut)) throw new ErreurCommande("Changement de statut impossible depuis cet état.", 409);
  if (statut === "en_livraison" && c.mode !== "livraison") throw new ErreurCommande("Seules les commandes en livraison passent « En livraison ».");
  const maintenant = (deps.maintenant?.() ?? new Date()).toISOString();
  const dates: Record<string, string> = { en_preparation: "en_preparation_le", prete: "prete_le", en_livraison: "en_livraison_le", terminee: "terminee_le" };
  const maj = await majCommande(supabase, gestionnaireId, c.id, [c.statut], { statut, [dates[statut]]: maintenant });
  if (statut === "prete" && maj.mode !== "livraison") await envoyerSuiviClient(supabase, maj, "prete", deps);
  if (statut === "prete" && maj.mode === "livraison" && !maj.livreurs_prevenus_le && !maj.demonstration) {
    const e = await lireEtablissementCommande(supabase, gestionnaireId, maj.etablissement_id);
    if (e.reglages.livraison.expedition === "livreurs") await envoyerCourseLivreurs(supabase, gestionnaireId, maj, e, deps).catch(() => undefined);
    if (parPrestataire(e.reglages.livraison)) await lancerCourse(supabase, gestionnaireId, maj, deps);
  }
  if (statut === "en_livraison") await envoyerSuiviClient(supabase, maj, "en_livraison", deps);
  // Boutique : remise au client par votre livreur (le Restaurant ne l'annonce qu'avec un prestataire).
  if (statut === "terminee" && maj.metier === "commerce" && maj.mode === "livraison") await envoyerSuiviClient(supabase, maj, "livree", deps);
  await relayer(supabase, maj, deps);
  return maj;
}

// --- Prestataires de livraison (Uber Direct, Stuart ; migration 049) ---------------
// Chargé à la demande (évite une dépendance circulaire avec livraison/courses.ts).

async function planifierCourseLivraison(supabase: SupabaseClient, gestionnaireId: string, c: Commande, maintenant: Date) {
  if (c.mode !== "livraison" || c.demonstration) return;
  try {
    const e = await lireEtablissementCommande(supabase, gestionnaireId, c.etablissement_id);
    if (!parPrestataire(e.reglages.livraison)) return;
    const { planifierCourse } = await import("./livraison/courses");
    await planifierCourse(supabase, c, e.reglages.livraison, maintenant);
  } catch (erreur) {
    console.error("[restaurant] Course non planifiée", { commande: c.id, erreur: (erreur as Error)?.name });
  }
}

// Commande « Prête » : la course est créée tout de suite si elle ne l'est pas
// encore (réglage « Prête », ou heure prévue pas encore atteinte). Jamais
// bloquant : un échec bascule la commande en mode manuel avec une alerte.
async function lancerCourse(supabase: SupabaseClient, gestionnaireId: string, c: Commande, deps: DependancesSuivi) {
  if (c.livraison_statut && !["a_creer", "erreur"].includes(c.livraison_statut)) return;
  try {
    const { creerCourse } = await import("./livraison/courses");
    if (!c.livraison_statut) {
      const e = await lireEtablissementCommande(supabase, gestionnaireId, c.etablissement_id);
      await supabase
        .from("restaurant_commandes")
        .update({ livraison_statut: "a_creer", livraison_prestataire: c.livraison_prestataire ?? e.reglages.livraison.expedition })
        .eq("id", c.id)
        .is("livraison_statut", null);
    }
    await creerCourse(supabase, gestionnaireId, c.id, deps);
  } catch (erreur) {
    console.error("[restaurant] Course non lancée", { commande: c.id, erreur: (erreur as Error)?.name });
  }
}

async function annulerCourseSiActive(supabase: SupabaseClient, gestionnaireId: string, c: Commande, deps: DependancesSuivi) {
  // Course gérée par la caisse (HubRise) : rien à annuler dans AkilAI.
  if (!estPrestataire(c.livraison_prestataire)) return;
  if (!c.livraison_statut || !["a_creer", "erreur", "recherche", "vers_restaurant"].includes(c.livraison_statut)) return;
  try {
    const { annulerCourse } = await import("./livraison/courses");
    await annulerCourse(supabase, gestionnaireId, c.id, "commande_annulee", deps);
  } catch (erreur) {
    console.error("[restaurant] Course non annulée", { commande: c.id, erreur: (erreur as Error)?.name });
  }
}

// --- Statuts venant de la caisse (HubRise) ----------------------------------------

// Applique un statut reçu de la caisse : mêmes dates et mêmes messages au
// client que les actions de l'écran Commandes, sans renvoyer le changement à
// la caisse. Une étape sautée (« Prête » reçue alors que la commande est
// nouvelle) remplit les dates intermédiaires et prévient le client de
// l'acceptation.
export async function appliquerStatutCaisse(
  supabase: SupabaseClient,
  c: Commande & { gestionnaire_id: string },
  cible: StatutCommande,
  details: DetailsStatutCaisse,
  deps: DependancesSuivi = {}
) {
  const g = c.gestionnaire_id;
  const maintenant = deps.maintenant?.() ?? new Date();
  const iso = maintenant.toISOString();
  if (cible === "refusee") {
    let maj = await majCommande(supabase, g, c.id, [c.statut], {
      statut: "refusee",
      refusee_le: iso,
      motif_refus: details.motif ?? "Annulée dans la caisse",
      motif_refus_type: details.motifType ?? "libre",
      motif_refus_produit: details.motifType === "rupture" ? details.motifProduit ?? null : null,
      refus_automatique: false,
      ...(c.paiement_statut === "payee" && c.paiement_mode === "en_ligne" ? { paiement_statut: "a_rembourser" } : {}),
    });
    if (maj.paiement_statut === "a_rembourser") maj = await rembourserOuSignaler(supabase, maj, deps);
    else await abandonnerLienEnAttente(supabase, g, c.id);
    await envoyerSuiviClient(supabase, maj, "refusee", deps);
    await annulerCourseSiActive(supabase, g, c, deps);
    return maj;
  }
  const maj: Record<string, unknown> = { statut: cible };
  const acceptation = c.statut === "nouvelle";
  if (acceptation) {
    const e = await lireEtablissementCommande(supabase, g, c.etablissement_id);
    // Heure définitive de la caisse (confirmed_time) : heure de livraison en
    // livraison (prête = livraison - trajet), sinon heure de retrait ou de
    // service ; sans elle, temps de préparation de l'établissement.
    const confirmee = details.confirmedTime && details.confirmedTime.getTime() > maintenant.getTime() ? details.confirmedTime : null;
    const pret = confirmee ? pretDepuisHeureCaisse(confirmee, c.mode, e.reglages.livraison.delai_minutes, maintenant) : new Date(maintenant.getTime() + e.reglages.preparation_minutes * 60_000);
    if (confirmee) maj.heure_confirmee_caisse = confirmee.toISOString();
    maj.acceptee_le = iso;
    maj.pret_estime_le = pret.toISOString();
    maj.temps_estime_minutes = Math.max(0, Math.min(600, Math.round((pret.getTime() - maintenant.getTime()) / 60_000)));
  } else if (cible === "acceptee" && details.confirmedTime) {
    maj.pret_estime_le = details.confirmedTime.toISOString();
  }
  const ordre: StatutCommande[] = ["acceptee", "en_preparation", "prete", "en_livraison", "terminee"];
  const dates: Partial<Record<StatutCommande, string>> = { en_preparation: "en_preparation_le", prete: "prete_le", en_livraison: "en_livraison_le", terminee: "terminee_le" };
  const depart = ordre.indexOf(c.statut as StatutCommande);
  for (let i = depart + 1; i <= ordre.indexOf(cible); i++) {
    const col = dates[ordre[i]];
    if (col && !(ordre[i] === "en_livraison" && c.mode !== "livraison")) maj[col] = iso;
  }
  const apres = await majCommande(supabase, g, c.id, [c.statut], maj);
  const franchit = (s: StatutCommande) => depart < ordre.indexOf(s) && ordre.indexOf(cible) >= ordre.indexOf(s);
  if (cible === "terminee") {
    // Commande déjà terminée : seul un message d'acceptation manquant est utile.
    if (acceptation) await envoyerSuiviClient(supabase, apres, "acceptee", deps);
    // Livraison gérée par la caisse : « Terminée » après « En livraison »
    // vaut livraison effectuée (caisse sans suivi de course détaillé).
    if (c.statut === "en_livraison" && apres.mode === "livraison" && !estPrestataire(apres.livraison_prestataire) && !apres.suivi_client?.livree) {
      const e = await lireEtablissementCommande(supabase, g, apres.etablissement_id);
      if (e.reglages.livraison.expedition === "caisse") await envoyerSuiviClient(supabase, apres, "livree", deps);
    }
    return apres;
  }
  if (acceptation) await envoyerSuiviClient(supabase, apres, "acceptee", deps);
  if (acceptation || (cible === "acceptee" && details.confirmedTime)) await planifierCourseLivraison(supabase, g, apres, maintenant);
  if (franchit("prete")) {
    if (apres.mode !== "livraison" && cible === "prete") await envoyerSuiviClient(supabase, apres, "prete", deps);
    if (apres.mode === "livraison" && !apres.livreurs_prevenus_le) {
      const e = await lireEtablissementCommande(supabase, g, apres.etablissement_id);
      if (e.reglages.livraison.expedition === "livreurs") await envoyerCourseLivreurs(supabase, g, apres, e, deps).catch(() => undefined);
      if (parPrestataire(e.reglages.livraison) && cible === "prete") await lancerCourse(supabase, g, apres, deps);
    }
  }
  if (cible === "en_livraison" && apres.mode === "livraison") await envoyerSuiviClient(supabase, apres, "en_livraison", deps);
  return apres;
}

// Heure où la commande doit être prête d'après l'heure définitive de la
// caisse : en livraison, l'heure donnée est celle de l'arrivée chez le client.
export function pretDepuisHeureCaisse(heure: Date, mode: Commande["mode"], delaiLivraisonMinutes: number, maintenant: Date) {
  const pret = mode === "livraison" ? heure.getTime() - delaiLivraisonMinutes * 60_000 : heure.getTime();
  return new Date(Math.max(maintenant.getTime(), pret));
}

// Heure définitive changée par la caisse après l'acceptation : heure prévue
// mise à jour, course replanifiée si besoin, et client prévenu dans la
// fenêtre de 24 h (« Petit changement pour ta commande… »), sauf commande
// déjà prête au retrait ou sur place, ou heure déjà passée.
export async function signalerHeureCaisse(supabase: SupabaseClient, c: Commande & { gestionnaire_id: string }, nouvelle: Date, deps: DependancesSuivi = {}) {
  const g = c.gestionnaire_id;
  const maintenant = deps.maintenant?.() ?? new Date();
  const e = await lireEtablissementCommande(supabase, g, c.etablissement_id);
  const pret = pretDepuisHeureCaisse(nouvelle, c.mode, e.reglages.livraison.delai_minutes, maintenant);
  const { data } = await supabase
    .from("restaurant_commandes")
    .update({ heure_confirmee_caisse: nouvelle.toISOString(), pret_estime_le: pret.toISOString() })
    .eq("id", c.id)
    .eq("gestionnaire_id", g)
    .select(COLONNES_COMMANDE)
    .maybeSingle();
  if (!data) return;
  const apres: Commande & { gestionnaire_id: string } = { ...lireCommande(data as Record<string, unknown>), gestionnaire_id: g };
  console.info("[restaurant] Heure confirmée par la caisse", { commande: c.id, statut: apres.statut });
  if (apres.statut === "acceptee" || apres.statut === "en_preparation") await planifierCourseLivraison(supabase, g, apres, maintenant);
  const prevenir = apres.statut === "acceptee" || apres.statut === "en_preparation" || (apres.mode === "livraison" && (apres.statut === "prete" || apres.statut === "en_livraison"));
  if (prevenir && nouvelle.getTime() > maintenant.getTime()) await envoyerSuiviClient(supabase, apres, "heure_modifiee", deps);
}

export async function traiterEvenementCaisse(supabase: SupabaseClient, evenement: Record<string, unknown>, deps: DependancesSuivi = {}) {
  return traiterMiseAJourCaisse(
    supabase,
    evenement,
    async (c, cible, details) => {
      await appliquerStatutCaisse(supabase, c, cible, details, deps);
    },
    deps.caisse,
    (c, delivery) => appliquerLivraisonCaisse(supabase, c, delivery, deps),
    (c, nouvelle) => signalerHeureCaisse(supabase, c, nouvelle, deps)
  );
}

// --- Livraison gérée par la caisse (HubRise, migration 050) ------------------------

// Champ delivery d'une commande HubRise : la course est commandée et suivie
// par la caisse ; AkilAI garde son état (statut commun, lien de suivi, nom
// du livreur, heures estimées), fait avancer la commande (« En livraison »,
// « Terminée ») et prévient le client comme pour les autres livraisons.
// Jamais pour une commande dont la course est commandée par AkilAI (Uber
// Direct, Stuart). Renvoie vrai si la commande a changé.
export async function appliquerLivraisonCaisse(
  supabase: SupabaseClient,
  c: Commande & { gestionnaire_id: string },
  delivery: Record<string, unknown>,
  deps: DependancesSuivi = {}
): Promise<boolean> {
  if (c.mode !== "livraison" || estPrestataire(c.livraison_prestataire)) return false;
  const l = livraisonDepuisHubrise(delivery);
  if (!l?.statut) return false;
  const g = c.gestionnaire_id;
  const maintenant = deps.maintenant?.() ?? new Date();
  const avance = avanceStatutLivraison(c.livraison_statut, l.statut);
  const maj: Record<string, unknown> = {
    livraison_prestataire: "caisse",
    livraison_maj_le: maintenant.toISOString(),
    ...(avance ? { livraison_statut: l.statut } : {}),
    ...(l.suivi_url ? { livraison_suivi_url: l.suivi_url } : {}),
    ...(l.livreur ? { livraison_livreur: l.livreur } : {}),
    ...(l.transporteur ? { livraison_transporteur: l.transporteur } : {}),
    ...(l.retrait_eta ? { livraison_retrait_eta: l.retrait_eta } : {}),
    ...(l.arrivee_eta ? { livraison_arrivee_eta: l.arrivee_eta } : {}),
    ...(l.frais != null && l.devise ? { livraison_frais: l.frais, livraison_devise: l.devise } : {}),
  };
  const { data: majData, error } = await supabase
    .from("restaurant_commandes")
    .update(maj)
    .eq("id", c.id)
    .eq("gestionnaire_id", g)
    .or("livraison_prestataire.is.null,livraison_prestataire.eq.caisse")
    .select(COLONNES_COMMANDE)
    .maybeSingle();
  if (error || !majData) return false;
  let apres: Commande & { gestionnaire_id: string } = { ...lireCommande(majData as Record<string, unknown>), gestionnaire_id: g };
  console.info("[restaurant] Livraison de la caisse", { commande: c.id, statut: l.statutHubrise });
  if (!avance) return true;

  const sansMotif = { confirmedTime: null, motif: null };
  if ((l.statut === "recuperee" || l.statut === "vers_client") && changementPossible(apres.statut, "en_livraison")) {
    apres = { ...(await appliquerStatutCaisse(supabase, apres, "en_livraison", sansMotif, deps)), gestionnaire_id: g };
  }
  if (l.statut === "livree") {
    if (changementPossible(apres.statut, "terminee")) apres = { ...(await appliquerStatutCaisse(supabase, apres, "terminee", sansMotif, deps)), gestionnaire_id: g };
    if (!apres.suivi_client?.livree) await envoyerSuiviClient(supabase, apres, "livree", deps);
  }
  if (l.statut === "annulee" && ["nouvelle", "acceptee", "en_preparation", "prete", "en_livraison"].includes(apres.statut)) {
    await supabase.from("notifications").insert({
      gestionnaire_id: g,
      type: "livraison_erreur",
      titre: `Commande ${numeroCourt(apres.numero)} : course annulée dans la caisse`,
      message: "La course de cette commande a été annulée dans votre caisse. Organisez la livraison depuis votre caisse ou depuis l'écran Commandes.",
      lien: `/dashboard/restaurant/commandes?e=${apres.etablissement_id}`,
    });
  }
  return true;
}

export async function marquerPayee(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const c = await exigerCommande(supabase, gestionnaireId, id);
  if (c.statut === "refusee" || c.statut === "annulee") throw new ErreurCommande("Cette commande a été refusée ou annulée.", 409);
  const { error } = await supabase
    .from("restaurant_commandes")
    .update({ paiement_statut: "payee", payee_le: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", c.id)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("paiement_statut", "a_payer");
  if (error) throw new ErreurCommande("Mise à jour impossible.", 500);
  // Payée à la main : un lien en ligne encore ouvert n'a plus lieu d'être.
  await abandonnerLienEnAttente(supabase, gestionnaireId, c.id);
}

// Remboursement fait par le restaurant depuis son compte de paiement.
export async function marquerRemboursee(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const c = await exigerCommande(supabase, gestionnaireId, id);
  if (c.paiement_statut !== "a_rembourser") throw new ErreurCommande("Cette commande n'est pas à rembourser.", 409);
  const { error } = await supabase
    .from("restaurant_commandes")
    .update({ paiement_statut: "remboursee", rembourse_le: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", c.id)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("paiement_statut", "a_rembourser");
  if (error) throw new ErreurCommande("Mise à jour impossible.", 500);
}

// Commande payée en ligne puis refusée ou annulée : remboursement automatique
// chez le fournisseur du restaurant (Stripe avec l'autorisation « Refunds :
// Écriture », Flutterwave ; PayDunya n'en propose pas). Un seul essai ; en cas
// d'échec la commande reste « À rembourser » et le restaurant est prévenu avec
// la raison. Ne lève jamais.
export async function rembourserOuSignaler(supabase: SupabaseClient, c: Commande, deps: { paiements?: DependancesFournisseurs; maintenant?: () => Date } = {}): Promise<Commande> {
  let raison = "Remboursement automatique impossible.";
  try {
    const { data: p } = await supabase
      .from("restaurant_paiements")
      .select("compte_id, fournisseur, reference_externe, montant")
      .eq("commande_id", c.id)
      .eq("statut", "payee")
      .order("payee_le", { ascending: false })
      .limit(1)
      .maybeSingle();
    const paiement = p as { compte_id: string | null; fournisseur: string; reference_externe: string; montant: number } | null;
    // Paiement simulé (démonstration) : rien n'a été débité, rien à rendre.
    if (paiement?.fournisseur === "demo" || (c.paiement_fournisseur as string | null) === "demo") {
      const le = (deps.maintenant?.() ?? new Date()).toISOString();
      const { data } = await supabase
        .from("restaurant_commandes")
        .update({ paiement_statut: "remboursee", rembourse_le: le, remboursement: { automatique: true, le, reference: "demonstration" }, updated_at: le })
        .eq("id", c.id)
        .eq("paiement_statut", "a_rembourser")
        .select(COLONNES_COMMANDE)
        .maybeSingle();
      return data ? lireCommande(data as Record<string, unknown>) : { ...c, paiement_statut: "remboursee" };
    }
    const g = (c as Commande & { gestionnaire_id?: string }).gestionnaire_id;
    const compte = paiement?.compte_id ? await compteAvecCles(supabase, { id: paiement.compte_id, ...(g ? { gestionnaireId: g } : {}) }) : null;
    if (paiement && compte) {
      const r = await rembourserPaiement(compte.fournisseur, compte.cles, paiement.reference_externe, { montant: Number(paiement.montant), idempotence: c.id }, deps.paiements);
      const le = (deps.maintenant?.() ?? new Date()).toISOString();
      if (r.ok) {
        const { data } = await supabase
          .from("restaurant_commandes")
          .update({ paiement_statut: "remboursee", rembourse_le: le, remboursement: { automatique: true, le, reference: r.reference }, updated_at: le })
          .eq("id", c.id)
          .eq("paiement_statut", "a_rembourser")
          .select(COLONNES_COMMANDE)
          .maybeSingle();
        console.info("[restaurant] Remboursement automatique", { commande: c.id, fournisseur: compte.fournisseur });
        if (data) return lireCommande(data as Record<string, unknown>);
        return { ...c, paiement_statut: "remboursee" };
      }
      raison = r.raison;
      await supabase.from("restaurant_commandes").update({ remboursement: { automatique: false, le, erreur: raison.slice(0, 200) } }).eq("id", c.id);
    } else if (!compte) raison = "Compte de paiement déconnecté.";
  } catch (erreur) {
    console.error("[restaurant] Remboursement automatique", { commande: c.id, erreur: (erreur as Error)?.name });
  }
  await signalerARembourser(supabase, c, raison).catch(() => undefined);
  return c;
}

export async function signalerARembourser(supabase: SupabaseClient, c: Commande, raison?: string) {
  const { data } = await supabase.from("restaurant_commandes").select("gestionnaire_id").eq("id", c.id).maybeSingle();
  const g = (data as { gestionnaire_id: string } | null)?.gestionnaire_id;
  if (!g) return;
  await supabase.from("notifications").insert({
    gestionnaire_id: g,
    type: "commande_a_rembourser",
    titre: `Commande ${numeroCourt(c.numero)} à rembourser`,
    message: `${formaterPrix(c.total, c.devise)} payés en ligne (${nomFournisseur(c.paiement_fournisseur)})${raison ? ` : ${raison.replace(/[.\s]+$/, "")}` : ""}. Remboursez le client depuis votre compte, puis cliquez « Remboursée ».`,
    lien: `${cheminCommandes(c.metier, c.etablissement_id)}&vue=historique&q=${c.numero}`,
  });
}

// Lien de paiement encore ouvert (paiement au choix) : il est fermé quand la
// commande est refusée ou payée autrement.
async function abandonnerLienEnAttente(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, fournisseurs?: DependancesFournisseurs) {
  const { data } = await supabase
    .from("restaurant_paiements")
    .update({ statut: "annulee", updated_at: new Date().toISOString() })
    .eq("commande_id", commandeId)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", "en_attente")
    .select("compte_id, fournisseur, reference_externe");
  for (const p of (data ?? []) as { compte_id: string | null; fournisseur: string; reference_externe: string }[]) {
    if (!p.compte_id) continue;
    const compte = await compteAvecCles(supabase, { id: p.compte_id, gestionnaireId });
    if (compte) await annulerLien(compte.fournisseur, compte.cles, p.reference_externe, fournisseurs).catch(() => undefined);
  }
}

export async function marquerCourseCommandee(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const c = await exigerCommande(supabase, gestionnaireId, id);
  if (c.mode !== "livraison") throw new ErreurCommande("Cette commande n'est pas en livraison.");
  await supabase.from("restaurant_commandes").update({ course_commandee_le: new Date().toISOString() }).eq("id", c.id).eq("gestionnaire_id", gestionnaireId);
}

// Livreur de l'établissement (facultatif) : prénom et/ou numéro donnés au
// client dans le message « en route ». Jamais pour une course Uber Direct ou
// Stuart (le prestataire donne son livreur).
export async function enregistrerLivreur(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const c = await exigerCommande(supabase, gestionnaireId, body.id);
  if (c.mode !== "livraison") throw new ErreurCommande("Cette commande n'est pas en livraison.");
  if (c.livraison_prestataire && estPrestataire(c.livraison_prestataire)) throw new ErreurCommande("Le livreur de cette course est donné par le prestataire.", 409);
  const nom = typeof body.nom === "string" ? body.nom.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  const brut = typeof body.telephone === "string" ? body.telephone.trim() : "";
  if (brut && !/^\+?[0-9 .()-]{6,20}$/.test(brut)) throw new ErreurCommande("Numéro du livreur invalide.");
  const telephone = brut.replace(/\s+/g, " ").slice(0, 20);
  await supabase.from("restaurant_commandes").update({ livreur_nom: nom || null, livreur_telephone: telephone || null }).eq("id", c.id).eq("gestionnaire_id", gestionnaireId);
}

// Course envoyée aux livreurs (accord enregistré) depuis le numéro d'AkilAI,
// modèle utilitaire « akilai_course_livraison » (envoyé seulement s'il est
// approuvé par Meta). Renvoie le nombre de livreurs prévenus.
export async function envoyerCourseLivreurs(supabase: SupabaseClient, gestionnaireId: string, c: Commande, e: EtablissementCommande, deps: DependancesSuivi = {}) {
  const livreurs = e.reglages.livraison.livreurs.filter((l) => l.accord_le);
  if (livreurs.length === 0) throw new ErreurCommande("Aucun livreur n'a donné son accord dans les réglages de livraison.", 409);
  const { compte, modele } = await lireModeleInterne(supabase, MODELE_COURSE_LIVRAISON);
  if (!compte?.numero_e164 || !modele || modele.statut !== "approuve" || !modele.twilio_content_sid) {
    throw new ErreurCommande("Le message des courses d'AkilAI attend encore l'approbation de Meta : copiez les informations de la course pour l'instant.", 409);
  }
  const valeurs = {
    restaurant: nettoyerValeurVariable(e.nom, 60) || "—",
    numero: numeroCourt(c.numero),
    adresse: nettoyerValeurVariable(adresseComplete(c.adresse), 150) || "—",
    lien: c.adresse?.lien_maps ?? lienMaps(c.adresse) ?? "—",
    telephone: c.telephone_client ?? "—",
    montant: montantAEncaisser(c) > 0 ? formaterPrix(montantAEncaisser(c), c.devise) : "rien, déjà payée",
  };
  const variables = variablesTwilio(modele.corps, valeurs);
  const envoyer = deps.envoyerCourse ?? envoyerModeleTwilio;
  let envoyes = 0;
  for (const l of livreurs) {
    try {
      const r = await envoyer(COMPTE_PRINCIPAL, { from: compte.numero_e164, to: l.telephone, contentSid: modele.twilio_content_sid, variables, statusCallback: urlRappelStatut() });
      envoyes++;
      await enregistrerCout(supabase, { gestionnaireId, modeleId: modele.id, nature: "notification_equipe", categorie: "utilitaire", messageSid: r.sid, compte: COMPTE_PRINCIPAL, telephone: l.telephone });
    } catch (erreur) {
      const code = erreur && typeof erreur === "object" && "code" in erreur ? String((erreur as { code: unknown }).code) : "inconnue";
      console.error("[restaurant] Course non envoyée à un livreur", { commande: c.id, livreur: l.id, code });
    }
  }
  if (envoyes > 0) await supabase.from("restaurant_commandes").update({ livreurs_prevenus_le: new Date().toISOString() }).eq("id", c.id).eq("gestionnaire_id", gestionnaireId);
  else throw new ErreurCommande("La course n'a pu être envoyée à aucun livreur. Vérifiez leurs numéros.", 502);
  return envoyes;
}

export async function renvoyerCourse(supabase: SupabaseClient, gestionnaireId: string, id: unknown, deps: DependancesSuivi = {}) {
  const c = await exigerCommande(supabase, gestionnaireId, id);
  if (c.mode !== "livraison" || c.statut === "refusee") throw new ErreurCommande("Cette commande n'a pas de course à envoyer.");
  const e = await lireEtablissementCommande(supabase, gestionnaireId, c.etablissement_id);
  return envoyerCourseLivreurs(supabase, gestionnaireId, c, e, deps);
}

// --- Suivi du client ------------------------------------------------------------------

type TypeSuivi = TypeSuiviCommande;

// Valeurs des variables d'un modèle de suivi ; null si une variable est inconnue.
export function valeursSuivi(corps: string, c: Commande, etablissement: string, contactNom: string | null, maintenant: Date, fuseau: string, instant: Date | null = c.pret_estime_le ? new Date(c.pret_estime_le) : null): Record<string, string> | null {
  const heure = instant ? libelleCreneauSuivi(instant, maintenant, fuseau) : "";
  const connues: Record<string, string> = {
    prenom: (contactNom ?? "").trim().split(/\s+/)[0] || "client",
    nom: contactNom?.trim() || "client",
    numero: numeroCourt(c.numero),
    reference: numeroCourt(c.numero),
    commande: numeroCourt(c.numero),
    restaurant: etablissement,
    etablissement,
    delai: c.temps_estime_minutes != null ? `${c.temps_estime_minutes} min` : "",
    heure,
    motif: c.motif_refus ?? "",
    total: formaterPrix(c.total, c.devise),
    lien_suivi: c.livraison_suivi_url && /^https:\/\//.test(c.livraison_suivi_url) ? c.livraison_suivi_url : "",
  };
  const valeurs: Record<string, string> = {};
  for (const v of variablesDuCorps(corps)) {
    const val = connues[v];
    if (!val) return null;
    valeurs[v] = nettoyerValeurVariable(val, v === "lien_suivi" ? 500 : 120);
  }
  void maintenant;
  return valeurs;
}

// Ton, textes personnalisés et délai de livraison de l'établissement.
export function optionsSuivi(ligne: { experience?: unknown; livraison?: unknown } | null): Required<Omit<OptionsSuivi, "mots">> {
  const exp = lireExperience(ligne?.experience);
  return { tutoiement: exp.ton !== "vouvoiement", perso: exp.messages, delaiLivraisonMinutes: lireReglagesLivraisonSuivi(ligne?.livraison).delai_minutes };
}

// Message au client : dans la fenêtre de 24 h en texte libre ; sinon, sur
// WhatsApp, avec le modèle utilitaire approuvé correspondant (bibliothèque :
// commande_acceptee, commande_prete, commande_en_livraison ou
// livraison_en_route avec le lien de suivi, livraison_effectuee,
// commande_refusee).
// Ne lève jamais : le résultat est gardé dans suivi_client.
// Envoi d'un modèle utilitaire approuvé du numéro de la conversation, hors
// fenêtre de 24 h (suivi de commande, demande d'avis) : STOP respecté,
// premier modèle approuvé de la liste `noms`, crédits du module Restaurant
// débités (rendus si l'envoi échoue). Lève si Twilio refuse l'envoi.
export async function envoyerModeleRestaurant(
  supabase: SupabaseClient,
  e: {
    conversation: Conversation;
    telephone: string | null;
    noms: string[];
    valeurs: (modele: Modele) => Record<string, string> | null;
    reference: string;
    motif: string;
    motifRemboursement: string;
    metadonnees: Record<string, unknown>;
    referenceType?: string;
    module?: "restaurant" | "commerce";
  },
  deps: DependancesSuivi = {}
): Promise<{ ok: true; modele: string } | { ok: false; raison: string }> {
  const { conversation, telephone: tel } = e;
  if (conversation.canal !== "whatsapp" || !e.noms.length) return { ok: false, raison: "Le client n'a pas écrit depuis plus de 24 h" };
  if (!tel || !conversation.channel_account_id) return { ok: false, raison: "Numéro introuvable" };
  const { data: exclusion } = await supabase.from("exclusions_whatsapp").select("id").eq("gestionnaire_id", conversation.gestionnaire_id).eq("telephone", tel).maybeSingle();
  if (exclusion) return { ok: false, raison: "Contact désinscrit (STOP)" };
  const { data: modeles } = await supabase
    .from("modeles_whatsapp")
    .select(COLONNES_MODELE)
    .eq("gestionnaire_id", conversation.gestionnaire_id)
    .eq("channel_account_id", conversation.channel_account_id)
    .in("nom", e.noms)
    .eq("statut", "approuve");
  const utilisables = ((modeles ?? []) as Modele[]).filter((m) => m.twilio_content_sid && categorieEffective(m) === "utilitaire");
  const modele = e.noms.map((n) => utilisables.find((m) => m.nom === n)).find(Boolean);
  if (!modele) return { ok: false, raison: `Fenêtre de 24 h fermée et aucun modèle « ${e.noms[0]} » approuvé` };
  const valeurs = e.valeurs(modele);
  if (!valeurs) return { ok: false, raison: "Une variable du modèle n'a pas de valeur" };
  const { data: compte } = await supabase.from("channel_accounts").select("id, numero_e164, twilio_sous_compte_sid, statut, canal, numero_interne, gestionnaire_id").eq("id", conversation.channel_account_id).maybeSingle();
  if (!compte || !(compte as { numero_e164: string | null }).numero_e164) return { ok: false, raison: "Numéro WhatsApp hors ligne" };
  const estimation = estimerModeles(await lireTarifs(supabase, ACTION_MESSAGE_MODELE), "utilitaire", [tel]);
  const referenceType = e.referenceType ?? "commande_restaurant";
  const debit = await debiterCredits(supabase, { gestionnaireId: conversation.gestionnaire_id, montant: estimation.credits, motif: e.motif, module: e.module ?? "restaurant", action: ACTION_MESSAGE_MODELE, referenceType, referenceId: e.reference });
  if (!debit.autorise) return { ok: false, raison: "Solde de crédits insuffisant" };
  const compteTwilio = compteTwilioDuNumero(compte as Parameters<typeof compteTwilioDuNumero>[0]);
  try {
    const r = await envoyerModeleWhatsApp(
      {
        supabase,
        compte: compteTwilio,
        conversationId: conversation.id,
        from: `whatsapp:${(compte as { numero_e164: string }).numero_e164}`,
        to: `whatsapp:${tel}`,
        contentSid: modele.twilio_content_sid!,
        variables: variablesTwilio(modele.corps, valeurs),
        contenu: remplirCorps(modele.corps, valeurs),
        auteur: "systeme",
        metadonnees: { ...e.metadonnees, modele: { id: modele.id, nom: modele.nom, categorie: "utilitaire" } },
      },
      deps
    );
    const coutId = await enregistrerCout(supabase, { gestionnaireId: conversation.gestionnaire_id, messageId: r.messageId, modeleId: modele.id, nature: "modele", categorie: "utilitaire", messageSid: r.messageSid, compte: compteTwilio, telephone: tel, estimation: { montant: estimation.cout || null, devise: estimation.devise } });
    await lierCoutAuDebit(supabase, debit.mouvementId, coutId);
    return { ok: true, modele: modele.nom };
  } catch (erreur) {
    await rembourserCredits(supabase, { gestionnaireId: conversation.gestionnaire_id, referenceType, referenceId: e.reference, motif: e.motifRemboursement }).catch(() => undefined);
    throw erreur;
  }
}

// Relance de paiement et rappel de panier (messages personnalisables de
// Réglages → Expérience) : texte libre dans la fenêtre de 24 h (avec le
// bouton éventuel), sinon premier modèle utilitaire approuvé de `noms` du
// numéro de la conversation. Renvoie le moyen utilisé ; lève si l'envoi
// échoue, ErreurHorsFenetre si aucun modèle ne peut partir.
export async function envoyerTexteOuModele(
  supabase: SupabaseClient,
  conversation: Conversation,
  texte: string,
  e: {
    metadonnees: Record<string, unknown>;
    interactif?: Interactif | null;
    noms: string[];
    valeurs: Record<string, string | null | undefined>;
    reference: string;
    motif: string;
  },
  deps: DependancesSuivi = {}
): Promise<{ moyen: "session" | "modele"; modele?: string }> {
  const maintenant = deps.maintenant?.() ?? new Date();
  if (estDansFenetre24h(conversation.dernier_entrant_le, maintenant)) {
    await envoyerTexteConversation(supabase, conversation, texte, e.metadonnees, deps, e.interactif);
    return { moyen: "session" };
  }
  if (conversation.canal !== "whatsapp" || !e.noms.length) throw new ErreurHorsFenetre();
  const { data: contact } = await supabase.from("contacts").select("telephone").eq("id", conversation.contact_id).eq("gestionnaire_id", conversation.gestionnaire_id).maybeSingle();
  const r = await envoyerModeleRestaurant(
    supabase,
    {
      conversation,
      telephone: (contact as { telephone: string | null } | null)?.telephone ?? null,
      noms: e.noms,
      valeurs: (modele) => {
        const v: Record<string, string> = {};
        for (const nom of variablesDuCorps(modele.corps)) {
          const val = e.valeurs[nom];
          if (!val) return null;
          v[nom] = nettoyerValeurVariable(val, nom.startsWith("lien") ? 500 : 200);
        }
        return v;
      },
      reference: e.reference,
      motif: e.motif,
      motifRemboursement: `${e.motif} : non envoyé, crédits rendus`,
      metadonnees: e.metadonnees,
    },
    deps
  );
  if (!r.ok) throw new ErreurHorsFenetre();
  return { moyen: "modele", modele: r.modele };
}

// Prochaine ouverture de l'établissement (commandes), en phrase pour le
// client ; null si elle n'est pas trouvée dans les 7 jours.
async function reouvertureEtablissement(supabase: SupabaseClient, g: string, etablissementId: string, maintenant: Date): Promise<string | null> {
  const e = await lireEtablissementCommande(supabase, g, etablissementId);
  const ctx = await chargerContexteCreneaux(supabase, g, etablissementId, maintenant);
  const ouvertA = (d: Date) => etatCommande(e, ctx.horaires, ctx.fermetures, d, ctx.fuseau).ouvert;
  const debut = new Date(maintenant.getTime() + 15 * 60_000);
  return phraseReouverture(prochainCreneau(debut, ouvertA, () => false, 15), maintenant, ctx.fuseau);
}

export async function envoyerSuiviClient(supabase: SupabaseClient, c: Commande, type: TypeSuivi, deps: DependancesSuivi = {}) {
  const enregistrer = async (moyen: "session" | "modele" | "aucun", erreur: string | null) => {
    const suivi = { ...c.suivi_client, [type]: { le: new Date().toISOString(), moyen, erreur } };
    c.suivi_client = suivi;
    await supabase.from("restaurant_commandes").update({ suivi_client: suivi }).eq("id", c.id);
  };
  try {
    if (!c.conversation_id) return await enregistrer("aucun", "Conversation introuvable");
    const conversation = await lireConversation(supabase, c.conversation_id);
    const maintenant = deps.maintenant?.() ?? new Date();
    const [{ data: etab }, fuseauCompte, { data: contact }] = await Promise.all([
      supabase.from("restaurant_etablissements").select("nom, experience, livraison, fuseau_horaire").eq("id", c.etablissement_id).maybeSingle(),
      lireFuseau(supabase, conversation.gestionnaire_id),
      supabase.from("contacts").select("nom, telephone").eq("id", conversation.contact_id).maybeSingle(),
    ]);
    const ligneEtab = etab as { nom: string; experience?: unknown; livraison?: unknown; fuseau_horaire?: unknown } | null;
    const boutique = c.metier === "commerce";
    const fuseau = fuseauDe(ligneEtab, fuseauCompte);
    const nomEtab = ligneEtab?.nom ?? "Le restaurant";
    const options = optionsSuivi(ligneEtab);
    const refus = type === "refusee";
    const horaires = !boutique && refus && c.motif_refus_type === "fermeture" ? await reouvertureEtablissement(supabase, conversation.gestionnaire_id, c.etablissement_id, maintenant).catch(() => null) : null;
    const prenom = prenomPlausible((contact as { nom: string | null } | null)?.nom?.trim().split(/\s+/)[0] ?? null);
    // Boutique : délai en texte libre à l'acceptation, aucune heure calculée.
    const texte = messageSuivi(type, c, nomEtab, maintenant, fuseau, { ...options, ...(boutique ? { mots: motsMetier(c.metier), delaiLivraisonMinutes: null } : {}), prenom, horaires });
    const metadonnees = { restaurant: { commande_id: c.id, suivi: type } };
    if (estDansFenetre24h(conversation.dernier_entrant_le, maintenant)) {
      // Rupture : « Tu veux que je te propose autre chose ? » + bouton du menu.
      const interactif: Interactif | null =
        refus && c.motif_refus_type === "rupture" && c.motif_refus_produit && conversation.canal === "whatsapp"
          ? { type: "boutons", boutons: [{ id: "MENU", titre: motsMetier(c.metier).voir }] }
          : null;
      await envoyerTexteConversation(supabase, conversation, texte, metadonnees, deps, interactif);
      return await enregistrer("session", null);
    }
    if (conversation.canal !== "whatsapp") return await enregistrer("aucun", "Le client n'a pas écrit depuis plus de 24 h");
    const noms = boutique ? modelesSuiviBoutique(type, c) : modelesPourSuivi(type, c, options.tutoiement);
    if (boutique ? !noms.length : !MODELES_SUIVI[type].length && !noms.length) return await enregistrer("aucun", "Le client n'a pas écrit depuis plus de 24 h");
    const tel = (contact as { nom: string | null; telephone: string | null } | null)?.telephone ?? null;
    const r = await envoyerModeleRestaurant(
      supabase,
      {
        conversation,
        telephone: tel,
        noms,
        valeurs: (modele) => valeursSuivi(modele.corps, c, nomEtab, (contact as { nom: string | null } | null)?.nom ?? null, maintenant, fuseau, instantSuivi(type, c, maintenant, options.delaiLivraisonMinutes) ?? (c.pret_estime_le ? new Date(c.pret_estime_le) : null)),
        reference: `${c.id}:${type}`,
        motif: `Suivi de commande ${numeroCourt(c.numero)}`,
        ...(boutique ? { module: "commerce" as const } : {}),
        motifRemboursement: "Suivi de commande non envoyé : crédits rendus",
        metadonnees,
      },
      deps
    );
    return await enregistrer(r.ok ? "modele" : "aucun", r.ok ? null : r.raison);
  } catch (erreur) {
    console.error("[restaurant] Suivi client non envoyé", { commande: c.id, type, erreur: (erreur as Error)?.name });
    await enregistrer("aucun", "Envoi impossible").catch(() => undefined);
  }
}

// --- Tâches automatiques (pg_cron « akilai-restaurant ») -------------------------

export const MOTIF_REFUS_AUTO = "Non acceptée dans le délai";

export async function traiterTachesRestaurant(supabase: SupabaseClient, deps: DependancesSuivi = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan = { refusees: 0, rappels: 0, expires: 0, alertesCaisse: 0, liensCrees: 0, alertesAcceptation: 0, accepteesAuto: 0, demo: { acceptees: 0, etapes: 0 } };

  // 0. Démonstration (migration 081) : acceptation en secours et étapes
  // simulées ; ces commandes ne passent jamais par les alertes ni le refus
  // automatique ci-dessous.
  try {
    bilan.demo = await (await import("./demo")).avancerCommandesDemo(supabase, deps as Record<string, unknown>);
  } catch (erreur) {
    console.error("[demo] Étapes simulées impossibles", { erreur: (erreur as Error)?.name });
  }

  // 1. Commandes non acceptées dans le délai : refus automatique.
  const { data: nouvelles } = await supabase
    .from("restaurant_commandes")
    .select("id, gestionnaire_id, etablissement_id, numero, created_at, recue_le, hubrise_statut, hubrise_alerte_le, paiement_statut, alerte_acceptation_le, alerte_finale_le, demonstration")
    .eq("statut", "nouvelle")
    .eq("metier", "restaurant")
    .lt("created_at", new Date(maintenant.getTime() - 30_000).toISOString())
    .order("created_at")
    .limit(50);
  const etabs = new Map<string, { delai: number; auto: boolean; nom: string }>();
  for (const c of (nouvelles ?? []) as {
    id: string;
    gestionnaire_id: string;
    etablissement_id: string;
    numero: number;
    created_at: string;
    recue_le: string | null;
    hubrise_statut: string | null;
    hubrise_alerte_le: string | null;
    paiement_statut: string | null;
    alerte_acceptation_le: string | null;
    alerte_finale_le: string | null;
    demonstration?: boolean;
  }[]) {
    if (c.demonstration === true) continue;
    if (!etabs.has(c.etablissement_id)) {
      const { data } = await supabase.from("restaurant_etablissements").select("nom, delai_acceptation_minutes, acceptation_auto_payees").eq("id", c.etablissement_id).maybeSingle();
      const l = data as { nom: string; delai_acceptation_minutes: number; acceptation_auto_payees: boolean } | null;
      etabs.set(c.etablissement_id, { delai: l?.delai_acceptation_minutes ?? 10, auto: !!l?.acceptation_auto_payees, nom: l?.nom ?? "" });
    }
    const etab = etabs.get(c.etablissement_id)!;
    // Commande payée et acceptation automatique réglée (rattrapage si
    // l'acceptation au paiement n'a pas eu lieu).
    if (etab.auto && c.paiement_statut === "payee" && !c.hubrise_statut) {
      if (await accepterSiAutomatique(supabase, c.gestionnaire_id, c.id, deps)) {
        bilan.accepteesAuto++;
        continue;
      }
    }
    const age = maintenant.getTime() - new Date(c.recue_le ?? c.created_at).getTime();
    const delaiMs = etab.delai * 60_000;
    if (age < delaiMs) {
      // Alertes avant le refus automatique (migration 076) : à mi-délai,
      // puis 2 minutes avant (délai de plus de 4 minutes). L'écran Commandes
      // fait aussi sonner plus fort, d'après les mêmes seuils.
      if (c.hubrise_statut && !["rejetee", "echec"].includes(c.hubrise_statut)) continue;
      const finale = etab.delai > 4 && age >= delaiMs - 2 * 60_000;
      const colonne = finale ? "alerte_finale_le" : age >= delaiMs / 2 ? "alerte_acceptation_le" : null;
      if (!colonne || c[colonne]) continue;
      const { data: marque } = await supabase.from("restaurant_commandes").update({ [colonne]: maintenant.toISOString(), ...(finale ? { alerte_acceptation_le: c.alerte_acceptation_le ?? maintenant.toISOString() } : {}) }).eq("id", c.id).is(colonne, null).select("id");
      if (!marque?.length) continue;
      const restantes = Math.max(1, Math.round((delaiMs - age) / 60_000));
      await supabase.from("notifications").insert({
        gestionnaire_id: c.gestionnaire_id,
        type: "commande_a_accepter",
        titre: finale ? `Dernier rappel : commande ${numeroCourt(c.numero)} à accepter` : `Commande ${numeroCourt(c.numero)} toujours à accepter`,
        message: `${etab.nom ? `${etab.nom} : ` : ""}sans action de votre part, elle sera refusée automatiquement dans ${restantes} min${c.paiement_statut === "payee" ? " et votre client remboursé" : ""}. Acceptez-la sur l'écran Commandes.`,
        lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
      });
      bilan.alertesAcceptation++;
      continue;
    }
    // Rejetée par la caisse ou jamais transmise : la caisse ne l'a pas, le
    // refus automatique s'applique comme sans caisse (le client n'attend pas
    // indéfiniment une réponse).
    if (c.hubrise_statut && !["rejetee", "echec"].includes(c.hubrise_statut)) {
      // Commande transmise (ou en cours de transmission) à la caisse : la
      // caisse décide, jamais de refus automatique ; une alerte unique.
      if (c.hubrise_alerte_le) continue;
      const { data: alerte } = await supabase.from("restaurant_commandes").update({ hubrise_alerte_le: maintenant.toISOString() }).eq("id", c.id).is("hubrise_alerte_le", null).select("id");
      if (alerte?.length) {
        await supabase.from("notifications").insert({
          gestionnaire_id: c.gestionnaire_id,
          type: "commande_caisse_attente",
          titre: `Commande ${numeroCourt(c.numero)} toujours en attente`,
          message: "Elle n'a pas encore été acceptée dans votre caisse. Vérifiez votre caisse ou traitez-la depuis l'écran Commandes.",
          lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
        });
      }
      continue;
    }
    try {
      await refuserCommande(supabase, c.gestionnaire_id, { id: c.id, motif: MOTIF_REFUS_AUTO }, deps, true);
      bilan.refusees++;
      await supabase.from("notifications").insert({
        gestionnaire_id: c.gestionnaire_id,
        type: "commande_refusee_auto",
        titre: `Commande ${numeroCourt(c.numero)} refusée automatiquement`,
        message: "Elle n'a pas été acceptée dans le délai réglé : le client a été prévenu.",
        lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}&vue=historique`,
      });
    } catch (erreur) {
      if (!(erreur instanceof ErreurCommande && erreur.status === 409)) console.error("[restaurant] Refus automatique impossible", { commande: c.id, erreur: (erreur as Error)?.name });
    }
  }

  // 1 bis. Commande transmise à la caisse et toujours au statut « new » chez
  // HubRise 5 minutes après l'envoi, pendant les heures d'ouverture : alerte
  // unique au restaurant (Integration Guide HubRise). Hors ouverture, l'alerte
  // attend l'ouverture.
  bilan.alertesCaisse = await alerterCommandesCaisseNonRecues(supabase, maintenant);

  // Boutiques (module Commerce) : refus après le délai réglé, rappels,
  // réservations oubliées.
  const boutiques = await traiterTachesBoutiques(supabase, deps).catch((erreur) => {
    console.error("[commerce] Tâches impossibles", { erreur: (erreur as Error)?.name });
    return null;
  });
  if (boutiques) {
    bilan.refusees += boutiques.refusees;
    bilan.alertesAcceptation += boutiques.rappels;
  }

  // 1 ter. Liens de paiement à recréer (migration 076).
  const liens = await relancerLiensPaiement(supabase, deps).catch((erreur) => {
    console.error("[restaurant] Relance des liens de paiement impossible", { erreur: (erreur as Error)?.name });
    return null;
  });
  if (liens) bilan.liensCrees = liens.crees;

  // 2. Paniers : rappel unique après 1 h d'inactivité, expiration après 2 h.
  const { data: paniers } = await supabase
    .from("restaurant_paniers")
    .select("id, conversation_id, etablissement_id, articles, derniere_activite_le, rappel_envoye_le, commande_reprise_id")
    .eq("statut", "actif")
    .eq("metier", "restaurant")
    .lt("derniere_activite_le", new Date(maintenant.getTime() - SEUIL_RAPPEL_PANIER_MS).toISOString())
    .limit(100);
  const etabsRappel = new Map<string, { devise: Etablissement["devise"]; options: Required<Omit<OptionsSuivi, "mots">>; pause: Date | null }>();
  for (const p of (paniers ?? []) as { id: string; conversation_id: string; etablissement_id: string; articles: ArticlePanier[]; derniere_activite_le: string; rappel_envoye_le: string | null; commande_reprise_id?: string | null }[]) {
    const inactif = maintenant.getTime() - new Date(p.derniere_activite_le).getTime();
    if (inactif >= EXPIRATION_PANIER_MS) {
      await supabase.from("restaurant_paniers").update({ statut: "expire", updated_at: maintenant.toISOString() }).eq("id", p.id).eq("statut", "actif");
      bilan.expires++;
      continue;
    }
    // Commande en train d'être complétée : elle a sa propre relance de paiement.
    if (p.rappel_envoye_le || p.commande_reprise_id || !Array.isArray(p.articles) || p.articles.length === 0) continue;
    await supabase.from("restaurant_paniers").update({ rappel_envoye_le: maintenant.toISOString() }).eq("id", p.id);
    try {
      const conversation = await lireConversation(supabase, p.conversation_id);
      if (!conversation.ia_active) continue;
      let etab = etabsRappel.get(p.etablissement_id);
      if (!etab) {
        const { data } = await supabase.from("restaurant_etablissements").select("devise, experience, livraison, pause_jusqu_au").eq("id", p.etablissement_id).maybeSingle();
        const ligne = data as { devise: Etablissement["devise"]; experience?: unknown; livraison?: unknown; pause_jusqu_au?: string | null } | null;
        etab = { devise: ligne?.devise ?? "XOF", options: optionsSuivi(ligne), pause: ligne?.pause_jusqu_au ? new Date(ligne.pause_jusqu_au) : null };
        etabsRappel.set(p.etablissement_id, etab);
      }
      // Pause « jusqu'à la reprise » : aucune invitation à commander.
      if (estPauseSansReprise(etab.pause, maintenant)) continue;
      const articles = p.articles.map((a) => `${a.quantite} × ${a.nom}`).join(", ");
      const montant = formaterPrix(sousTotal(p.articles), etab.devise);
      const texte = texteMessageSuivi("rappel_panier", { numero: "", mode: "a_emporter", heure: null, articles, montant }, { tutoiement: etab.options.tutoiement, perso: etab.options.perso });
      await envoyerTexteOuModele(
        supabase,
        conversation,
        texte,
        { metadonnees: { restaurant: { rappel_panier: p.id } }, noms: MODELES_SUIVI.rappel_panier, valeurs: { articles, montant }, reference: `panier:${p.id}`, motif: "Rappel de panier" },
        deps
      );
      bilan.rappels++;
    } catch (erreur) {
      if (!(erreur instanceof ErreurHorsFenetre)) console.error("[restaurant] Rappel de panier impossible", { panier: p.id, erreur: (erreur as Error)?.name });
    }
  }

  // 3. Caisse via HubRise : nouveaux essais d'envoi, menus à synchroniser.
  const caisse = { envois: 0, synchros: 0 };
  try {
    caisse.envois = await traiterEnvoisCaisse(supabase, deps.caisse);
    caisse.synchros = await synchronisationsDues(supabase, deps.caisse);
  } catch (erreur) {
    console.error("[restaurant] Tâches HubRise", { erreur: (erreur as Error)?.name });
  }

  // 4. Prestataires de livraison (Uber Direct, Stuart) : courses à créer, à
  // réessayer, à relire.
  let livraison = { creees: 0, verifiees: 0 };
  try {
    const { traiterCourses } = await import("./livraison/courses");
    livraison = await traiterCourses(supabase, deps);
  } catch (erreur) {
    console.error("[restaurant] Tâches de livraison", { erreur: (erreur as Error)?.name });
  }
  return { ...bilan, caisse, livraison };
}

// Boutiques : une commande attend jusqu'à 48 h (24 h par défaut). Rappels à
// mi-délai puis à 90 % du délai, refus automatique ensuite (client prévenu,
// remboursé s'il a payé, stock rendu par le déclencheur de la commande).
export async function traiterTachesBoutiques(supabase: SupabaseClient, deps: DependancesSuivi = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan = { refusees: 0, rappels: 0 };
  const { data: etabs } = await supabase.from("restaurant_etablissements").select("id, nom, delai_acceptation_minutes, acceptation_auto_payees, pause_jusqu_au").eq("metier", "commerce");
  const boutiques = new Map(((etabs ?? []) as { id: string; nom: string; delai_acceptation_minutes: number; acceptation_auto_payees?: boolean; pause_jusqu_au?: string | null }[]).map((e) => [e.id, e]));
  if (!boutiques.size) return bilan;
  // Réservation posée sans commande enregistrée (panne entre les deux).
  const { error } = await supabase.rpc("commerce_expirer_reservations", {});
  if (error) console.error("[commerce] Réservations oubliées non rendues", { code: error.code });
  // Paniers oubliés, sauf dans une boutique en pause (gardés jusqu'à la reprise).
  const ouvertes = [...boutiques.values()].filter((e) => !(e.pause_jusqu_au && Date.parse(e.pause_jusqu_au) > maintenant.getTime())).map((e) => e.id);
  if (ouvertes.length) await supabase.from("restaurant_paniers").update({ statut: "expire", updated_at: maintenant.toISOString() }).eq("metier", "commerce").in("etablissement_id", ouvertes).eq("statut", "actif").lt("derniere_activite_le", new Date(maintenant.getTime() - EXPIRATION_PANIER_BOUTIQUE_MS).toISOString());
  const { data } = await supabase
    .from("restaurant_commandes")
    .select("id, gestionnaire_id, etablissement_id, numero, metier, created_at, recue_le, paiement_statut, alerte_acceptation_le, alerte_finale_le")
    .eq("metier", "commerce")
    .eq("statut", "nouvelle")
    .order("created_at")
    .limit(500);
  type Ligne = { id: string; gestionnaire_id: string; etablissement_id: string; numero: number; created_at: string; recue_le: string | null; paiement_statut: string | null; alerte_acceptation_le: string | null; alerte_finale_le: string | null };
  for (const c of (data ?? []) as Ligne[]) {
    const e = boutiques.get(c.etablissement_id);
    if (!e) continue;
    // Payée mais pas acceptée au moment du paiement (option de la boutique).
    if (e.acceptation_auto_payees && c.paiement_statut === "payee" && (await accepterSiAutomatique(supabase, c.gestionnaire_id, c.id, deps))) continue;
    const delaiMs = e.delai_acceptation_minutes * 60_000;
    const age = maintenant.getTime() - Date.parse(c.recue_le ?? c.created_at);
    if (age >= delaiMs) {
      try {
        await refuserCommande(supabase, c.gestionnaire_id, { id: c.id, motif: MOTIF_REFUS_AUTO }, deps, true);
        bilan.refusees++;
        await supabase.from("notifications").insert({
          gestionnaire_id: c.gestionnaire_id,
          type: "commande_refusee_auto",
          titre: `Commande ${numeroCourt(c.numero)} refusée automatiquement`,
          message: "Elle n'a pas été acceptée dans le délai réglé : votre client a été prévenu et les articles sont de nouveau en vente.",
          lien: `${cheminCommandes("commerce", c.etablissement_id)}&vue=historique`,
        });
      } catch (erreur) {
        if (!(erreur instanceof ErreurCommande && erreur.status === 409)) console.error("[commerce] Refus automatique impossible", { commande: c.id, erreur: (erreur as Error)?.name });
      }
      continue;
    }
    const finale = age >= delaiMs * 0.9;
    const colonne = finale ? "alerte_finale_le" : age >= delaiMs / 2 ? "alerte_acceptation_le" : null;
    if (!colonne || c[colonne]) continue;
    const { data: marque } = await supabase.from("restaurant_commandes").update({ [colonne]: maintenant.toISOString(), ...(finale ? { alerte_acceptation_le: c.alerte_acceptation_le ?? maintenant.toISOString() } : {}) }).eq("id", c.id).is(colonne, null).select("id");
    if (!marque?.length) continue;
    await supabase.from("notifications").insert({
      gestionnaire_id: c.gestionnaire_id,
      type: "commande_a_accepter",
      titre: finale ? `Dernier rappel : commande ${numeroCourt(c.numero)} à accepter` : `Commande ${numeroCourt(c.numero)} toujours à accepter`,
      message: `${e.nom} : sans action de votre part, elle sera refusée automatiquement dans ${dureeCourte((delaiMs - age) / 60_000)}${c.paiement_statut === "payee" ? " et votre client remboursé" : ""}.`,
      lien: cheminCommandes("commerce", c.etablissement_id),
    });
    bilan.rappels++;
  }
  return bilan;
}

// Adresse de l'établissement (pour la course et le rayon de livraison).
export async function adresseEtablissement(supabase: SupabaseClient, gestionnaireId: string, e: Pick<Etablissement, "adresse_id">): Promise<Adresse | null> {
  if (!e.adresse_id) return null;
  return (await lireAdresses(supabase, gestionnaireId)).find((a) => a.id === e.adresse_id) ?? null;
}

export async function alerterCommandesCaisseNonRecues(supabase: SupabaseClient, maintenant: Date) {
  const { data } = await supabase
    .from("restaurant_commandes")
    .select("id, gestionnaire_id, etablissement_id, numero")
    .eq("hubrise_statut", "envoyee")
    .eq("hubrise_statut_caisse", "new")
    .eq("statut", "nouvelle")
    .is("hubrise_alerte_le", null)
    .lte("hubrise_envoyee_le", new Date(maintenant.getTime() - DELAI_ALERTE_NEW_MS).toISOString())
    .gt("hubrise_envoyee_le", new Date(maintenant.getTime() - 12 * 3600_000).toISOString())
    .limit(50);
  const ouverts = new Map<string, boolean>();
  let n = 0;
  for (const c of (data ?? []) as { id: string; gestionnaire_id: string; etablissement_id: string; numero: number }[]) {
    if (!ouverts.has(c.etablissement_id)) {
      const { data: e } = await supabase.from("restaurant_etablissements").select("horaires_mode, horaires_commande, debut_service_soir").eq("id", c.etablissement_id).eq("gestionnaire_id", c.gestionnaire_id).maybeSingle();
      const ctx = e ? await chargerContexteCreneaux(supabase, c.gestionnaire_id, c.etablissement_id, maintenant) : null;
      ouverts.set(c.etablissement_id, !!(e && ctx && etatCommande(e as Etablissement, ctx.horaires, ctx.fermetures, maintenant, ctx.fuseau).ouvert));
    }
    if (!ouverts.get(c.etablissement_id)) continue;
    const { data: pris } = await supabase.from("restaurant_commandes").update({ hubrise_alerte_le: maintenant.toISOString() }).eq("id", c.id).is("hubrise_alerte_le", null).select("id");
    if (!pris?.length) continue;
    await supabase.from("notifications").insert({
      gestionnaire_id: c.gestionnaire_id,
      type: "commande_caisse_attente",
      titre: `Commande ${numeroCourt(c.numero)} pas encore reçue par la caisse`,
      message: "Elle a été transmise à HubRise il y a plus de 5 minutes mais votre caisse ne l'a pas encore prise en compte. Vérifiez votre caisse ou traitez-la depuis l'écran Commandes.",
      lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
    });
    n++;
  }
  return n;
}

// Plat ajouté à une commande pas encore acceptée (vente additionnelle touchée
// après la confirmation) : ligne ajoutée, sous-total et total mis à jour
// (remises et frais inchangés), équipe prévenue sur le tableau de bord. La
// mise à jour est conditionnelle : une commande acceptée entre-temps n'est
// pas modifiée.
export async function ajouterACommande(
  supabase: SupabaseClient,
  gestionnaireId: string,
  commandeId: string,
  article: ArticlePanier
): Promise<{ ok: true; commande: Commande } | { ok: false; raison: "introuvable" | "impossible" }> {
  const { data } = await supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("id", commandeId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) return { ok: false, raison: "introuvable" };
  const c = lireCommande(data as Record<string, unknown>);
  if (!ajoutCommandePossible(c)) return { ok: false, raison: "impossible" };
  const articles = [...c.articles];
  ajouterArticle(articles, article);
  const ajout = article.prix_unitaire * article.quantite;
  const arrondi = (v: number) => Math.round(v * 100) / 100;
  const { data: maj } = await supabase
    .from("restaurant_commandes")
    .update({ articles, sous_total: arrondi(c.sous_total + ajout), total: arrondi(c.total + ajout) })
    .eq("id", c.id)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", "nouvelle")
    .select(COLONNES_COMMANDE)
    .maybeSingle();
  if (!maj) return { ok: false, raison: "impossible" };
  const commande = lireCommande(maj as Record<string, unknown>);
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: gestionnaireId,
    type: "commande_modifiee",
    titre: `Commande ${numeroCourt(c.numero)} : un article ajouté`,
    message: `Ajouté par le client : ${article.quantite} × ${article.nom} (+${formaterPrix(ajout, c.devise)}). Nouveau total : ${formaterPrix(commande.total, commande.devise)}.${c.hubrise_statut === "erreur" || c.hubrise_statut === "echec" ? " La commande n'est pas encore à la caisse : vérifiez-la avant de la renvoyer." : ""}`,
    lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
  });
  if (error) console.error("[restaurant] Notification d'ajout non créée", { commande: c.id, code: error.code });
  console.info("[restaurant] Article ajouté à une commande", { commande: c.id });
  return { ok: true, commande };
}

// --- Relance du lien de paiement (migration 076) ---------------------------------------
// Commande enregistrée sans lien (fournisseur en erreur) : nouvel essai 1, 5
// et 15 minutes après le premier échec. Réussite → « C'est réglé ! » + bouton
// « Payer » ; dernier échec → commande annulée, panier rendu, message honnête
// avec une solution, alerte au restaurant. L'équipe qui répond elle-même au
// client entre-temps arrête les essais.

export const MOTIF_ANNULATION_LIEN = "Lien de paiement impossible à créer";

type CommandeRelance = Commande & { gestionnaire_id: string; lien_essais: number; lien_echec_le: string | null; lien_relance_le: string | null };

export async function relancerLiensPaiement(
  supabase: SupabaseClient,
  deps: DependancesSuivi & { preparerLien?: typeof preparerLienCommande } = {}
): Promise<{ crees: number; echecs: number; abandons: number; arretes: number }> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan = { crees: 0, echecs: 0, abandons: 0, arretes: 0 };
  const { data } = await supabase
    .from("restaurant_commandes")
    .select(`${COLONNES_COMMANDE}, gestionnaire_id, lien_essais, lien_echec_le, lien_relance_le`)
    .eq("statut", "attente_paiement")
    .not("lien_relance_le", "is", null)
    .lte("lien_relance_le", maintenant.toISOString())
    .limit(20);
  for (const brut of (data ?? []) as Record<string, unknown>[]) {
    const c = { ...lireCommande(brut), gestionnaire_id: brut.gestionnaire_id, lien_essais: Number(brut.lien_essais ?? 1), lien_echec_le: brut.lien_echec_le, lien_relance_le: brut.lien_relance_le } as CommandeRelance;
    // Réservation : un seul passage traite cette commande.
    const { data: pris } = await supabase.from("restaurant_commandes").update({ lien_relance_le: null }).eq("id", c.id).eq("lien_relance_le", c.lien_relance_le!).eq("statut", "attente_paiement").select("id");
    if (!pris?.length) continue;
    try {
      // L'équipe a répondu elle-même au client depuis l'échec : elle a la main.
      if (c.conversation_id && c.lien_echec_le) {
        const { count } = await supabase.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", c.conversation_id).eq("auteur", "humain").gt("created_at", c.lien_echec_le);
        if ((count ?? 0) > 0) {
          await supabase.from("restaurant_commandes").update({ lien_relance_fin: "equipe" }).eq("id", c.id);
          bilan.arretes++;
          console.info("[restaurant] Relance du lien arrêtée : l'équipe a répondu", { commande: c.id });
          continue;
        }
      }
      await relancerUnLien(supabase, c, deps, maintenant, bilan);
    } catch (erreur) {
      console.error("[restaurant] Relance du lien de paiement impossible", { commande: c.id, erreur: (erreur as Error)?.name });
      // Nouvel essai au passage suivant plutôt qu'une promesse oubliée.
      await supabase.from("restaurant_commandes").update({ lien_relance_le: new Date(maintenant.getTime() + 60_000).toISOString() }).eq("id", c.id).eq("statut", "attente_paiement");
    }
  }
  return bilan;
}

async function relancerUnLien(supabase: SupabaseClient, c: CommandeRelance, deps: DependancesSuivi & { preparerLien?: typeof preparerLienCommande }, maintenant: Date, bilan: { crees: number; echecs: number; abandons: number }) {
  const e = await lireEtablissementCommande(supabase, c.gestionnaire_id, c.etablissement_id);
  const [{ data: contact }, conversation] = await Promise.all([
    c.contact_id ? supabase.from("contacts").select("nom, telephone, email").eq("id", c.contact_id).eq("gestionnaire_id", c.gestionnaire_id).maybeSingle() : Promise.resolve({ data: null }),
    c.conversation_id ? lireConversation(supabase, c.conversation_id) : Promise.resolve(null),
  ]);
  const ct = contact as { nom: string | null; telephone: string | null; email: string | null } | null;
  const experience = lireExperience((e as unknown as { experience?: unknown }).experience ?? e.reglages.experience);
  const tu = experience.ton !== "vouvoiement";
  const numero = numeroCourt(c.numero);
  let lien: LienCommande | null = null;
  let raison: string | null = null;
  try {
    lien = await (deps.preparerLien ?? preparerLienCommande)(
      supabase,
      {
        gestionnaireId: c.gestionnaire_id,
        etablissementId: e.id,
        etablissementNom: e.nom,
        commandeId: c.id,
        reference: `Commande ${numero}`,
        montant: c.total,
        devise: c.devise,
        delaiMinutes: e.reglages.paiement.delai_lien_minutes,
        client: { nom: c.nom_client ?? ct?.nom ?? null, telephone: ct?.telephone ?? null, email: ct?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ct.email) ? ct.email : null },
        maintenant,
      },
      deps.paiements
    );
  } catch (erreur) {
    raison = raisonErreurFournisseur(erreur);
    console.error("[restaurant] Relance du lien : nouvel échec", { commande: c.id, essai: c.lien_essais + 1, ...journalErreurFournisseur(erreur) });
  }
  if (lien) {
    const lp = await enregistrerLien(supabase, c.gestionnaire_id, c, lien, e.reglages.paiement.delai_lien_minutes, true);
    await supabase.from("restaurant_commandes").update({ lien_relance_fin: "cree", lien_erreur: null, paiement_fournisseur: lien.compte.fournisseur, paiement_mode_test: lien.compte.mode_test }).eq("id", c.id);
    bilan.crees++;
    console.info("[restaurant] Relance du lien : lien créé", { commande: c.id, essai: c.lien_essais + 1 });
    if (conversation) {
      const montant = formaterPrix(c.total, c.devise);
      const interactif: Interactif = { type: "cta", bouton: libelleBoutonPayer(montant), chemin: lp.code ?? lp.id ?? c.id, url: lp.url };
      await envoyerTexteConversation(supabase, conversation, texteLienCree(numero, tu), { restaurant: { commande_id: c.id, suivi: "lien_relance" } }, deps, interactif).catch((erreur) =>
        console.error("[restaurant] Lien relancé non envoyé", { commande: c.id, erreur: (erreur as Error)?.name })
      );
    }
    return;
  }
  const essais = c.lien_essais + 1;
  if (essais <= RELANCES_LIEN_MINUTES.length) {
    const depuis = new Date(c.lien_echec_le ?? maintenant.toISOString()).getTime();
    const prochain = Math.max(maintenant.getTime() + 30_000, depuis + RELANCES_LIEN_MINUTES[essais - 1] * 60_000);
    await supabase.from("restaurant_commandes").update({ lien_essais: essais, lien_erreur: raison, lien_relance_le: new Date(prochain).toISOString() }).eq("id", c.id).eq("statut", "attente_paiement");
    bilan.echecs++;
    return;
  }
  // Dernier essai en échec : commande annulée, panier rendu, client prévenu.
  const { data: annulee } = await supabase
    .from("restaurant_commandes")
    .update({ statut: "annulee", annulee_le: maintenant.toISOString(), motif_annulation: MOTIF_ANNULATION_LIEN, lien_essais: essais, lien_erreur: raison, lien_relance_fin: "echec", updated_at: maintenant.toISOString() })
    .eq("id", c.id)
    .eq("statut", "attente_paiement")
    .select("id");
  if (!annulee?.length) return;
  bilan.abandons++;
  await rendrePanier(supabase, c, maintenant);
  const possibles = e.reglages.modes.includes("a_emporter") ? paiementsPossibles("a_emporter", e.reglages.paiement, !!e.reglages.paiement_connecte, parPrestataire(e.reglages.livraison)) : [];
  const retraitSurPlace = possibles.includes("sur_place");
  if (conversation) {
    const prenom = prenomPlausible(ct?.nom?.trim().split(/\s+/)[0] ?? null);
    const boutons = [...(retraitSurPlace ? [{ id: "RETRAIT_SUR_PLACE", titre: "Je passe la chercher" }] : []), { id: "VALIDER", titre: "Réessayer" }];
    await envoyerTexteConversation(
      supabase,
      conversation,
      texteLienAbandon(numero, tu, { retraitSurPlace, prenom }),
      { restaurant: { commande_id: c.id, suivi: "lien_abandon" } },
      deps,
      conversation.canal === "whatsapp" ? { type: "boutons", boutons } : null
    ).catch((erreur) => console.error("[restaurant] Message d'échec du lien non envoyé", { commande: c.id, erreur: (erreur as Error)?.name }));
  }
  await alerterLienPaiementImpossible(supabase, { gestionnaireId: c.gestionnaire_id, etablissementId: e.id, etablissementNom: e.nom, conversationId: c.conversation_id, raison, numero, final: true, metier: c.metier }, maintenant);
}

// Panier rendu au client après l'abandon (sauf s'il en a déjà commencé un
// autre) : mêmes plats, mode, adresse ; paiement à rechoisir.
async function rendrePanier(supabase: SupabaseClient, c: CommandeRelance, maintenant: Date) {
  if (!c.conversation_id) return;
  const { data: actif } = await supabase.from("restaurant_paniers").select("id").eq("conversation_id", c.conversation_id).eq("gestionnaire_id", c.gestionnaire_id).eq("statut", "actif").maybeSingle();
  if (actif) return;
  const articles = (c.articles ?? []).filter((a) => !(a.prix_unitaire === 0 && / \(offert\)$/.test(a.nom)));
  const { error } = await supabase.from("restaurant_paniers").insert({
    gestionnaire_id: c.gestionnaire_id,
    etablissement_id: c.etablissement_id,
    conversation_id: c.conversation_id,
    contact_id: c.contact_id,
    ...(c.metier === "commerce" ? { metier: "commerce" } : {}),
    statut: "actif",
    articles,
    mode: c.mode,
    table_nom: c.table_nom,
    adresse: c.adresse,
    paiement: null,
    nom_client: c.nom_client,
    remarque: c.remarque,
    vente_additionnelle: "aucune",
    etablissement_choisi: true,
    derniere_activite_le: maintenant.toISOString(),
    // Pas de « Tu as oublié quelque chose ? » : le client vient d'être prévenu.
    rappel_envoye_le: maintenant.toISOString(),
    updated_at: maintenant.toISOString(),
  });
  if (error) console.error("[restaurant] Panier non rendu après l'échec du lien", { commande: c.id, code: error.code });
}
