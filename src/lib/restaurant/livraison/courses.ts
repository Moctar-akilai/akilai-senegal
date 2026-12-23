import type { SupabaseClient } from "@supabase/supabase-js";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { lireConversation } from "@/lib/canaux/conversations";
import { estDansFenetre24h, type DependancesEnvoi, type DependancesEnvoiModele } from "@/lib/whatsapp/envoi";
import { relayerStatutCaisse, type DependancesCaisse } from "../hubrise/commandes-caisse";
import { COLONNES_COMMANDE, numeroCourt, type Commande, type DevisPanier, type ReglagesLivraison } from "../commandes-commun";
import { texteChangementLivreur } from "../suivi-messages-commun";
import type { Devise } from "../menu-commun";
import { adresseLivraisonUber, fraisClientUber } from "../uber/uber-commun";
import { referenceStuart } from "../stuart/stuart-commun";
import {
  avanceStatutLivraison,
  ErreurLivraison,
  ESSAIS_COURSE_MINUTES,
  estPrestataire,
  NOMS_COURTS,
  NOMS_PRESTATAIRES,
  ordrePrestataires,
  PREFIXES_SUIVI,
  PRESTATAIRES,
  STATUTS_ANNULABLES,
  STATUTS_EN_COURS,
  STATUTS_FINAUX,
  TAILLES_COLIS,
  type AdresseCourse,
  type DevisCompare,
  type EtatCourse,
  type Prestataire,
  type Retrait,
  type StatutLivraison,
} from "./livraison-commun";
import { connecteursParDefaut, type CompteLivraison, type Connecteur, type Connecteurs, type DependancesPrestataire } from "./prestataires";

// ============================================================================
// Courses chez un prestataire de livraison (Uber Direct, Stuart ; migration
// 049, comportement Uber Direct identique à la migration 048) :
//   - devis au récapitulatif : prestataire prioritaire (l'autre si le
//     premier ne livre pas l'adresse) ou « le moins cher » (devis demandés
//     aux deux, le moins cher est retenu et mémorisé pour la commande) ;
//   - création à « Prête » ou N minutes avant l'heure prévue, nouveaux
//     essais (1, 2, 5 min), puis bascule vers l'autre prestataire connecté
//     (une fois par commande) avant le mode manuel ; idem si le prestataire
//     annule faute de livreur avant la récupération. Le client n'est jamais
//     refacturé : l'écart est à la charge du restaurant ;
//   - statuts par webhook et relecture espacée, messages au client dans la
//     fenêtre de 24 h, alertes au restaurant, annulation tant que la course
//     n'est pas récupérée.
// Journaux : identifiants techniques seulement.
// ============================================================================

export type DependancesCourses = DependancesPrestataire & DependancesEnvoi & DependancesEnvoiModele & { caisse?: DependancesCaisse; connecteurs?: Connecteurs };

export class ErreurCourse extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurCourse";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const connecteurs = async (deps: DependancesCourses) => deps.connecteurs ?? (await connecteursParDefaut());

// Adresse de retrait : celle de l'établissement (Paramètres → Adresses).
export async function retraitEtablissement(supabase: SupabaseClient, gestionnaireId: string, etab: { nom: string; adresse_id: string | null }, compte: Pick<CompteLivraison, "telephone_retrait">): Promise<Retrait> {
  const adresse = etab.adresse_id ? (await lireAdresses(supabase, gestionnaireId)).find((a) => a.id === etab.adresse_id) : null;
  if (!adresse) throw new ErreurCourse("L'établissement n'a pas d'adresse : choisissez-la dans Réglages → Établissements.", 409);
  return { nom: etab.nom, adresse: adresse.adresse, latitude: adresse.latitude, longitude: adresse.longitude, telephone: compte.telephone_retrait };
}

// Prestataires connectés, dans l'ordre d'essai (expédition choisie d'abord).
async function comptesDansLOrdre(supabase: SupabaseClient, cs: Connecteurs, etablissementId: string, gestionnaireId: string, expedition: string) {
  const comptes = await Promise.all((Object.keys(cs) as Prestataire[]).map(async (p) => [p, await cs[p].lireCompte(supabase, etablissementId, gestionnaireId)] as const));
  const connectes = comptes.filter(([, c]) => !!c).map(([p]) => p);
  const parPrestataire = Object.fromEntries(comptes) as Record<Prestataire, CompteLivraison | null>;
  return ordrePrestataires(expedition, connectes).map((p) => ({ p, compte: parPrestataire[p]! }));
}

// --- Devis (récapitulatif de l'assistant) --------------------------------------------

export type EntreeDevis = {
  gestionnaireId: string;
  etablissement: { id: string; nom: string; adresse_id: string | null; devise: Devise };
  livraison: ReglagesLivraison;
  adresse: AdresseCourse;
  telephone: string | null;
  sousTotal: number;
  pretLe: Date | null;
  maintenant: Date;
};

export async function devisPourPanier(supabase: SupabaseClient, entree: EntreeDevis, deps: DependancesCourses = {}): Promise<DevisPanier> {
  const cs = await connecteurs(deps);
  const ordre = await comptesDansLOrdre(supabase, cs, entree.etablissement.id, entree.gestionnaireId, entree.livraison.expedition);
  if (!ordre.length) throw new ErreurCourse(`${NOMS_PRESTATAIRES[estPrestataire(entree.livraison.expedition) ? entree.livraison.expedition : "uber_direct"]} n'est pas connecté pour ce restaurant.`, 409);
  const retraitPour = (compte: CompteLivraison) => retraitEtablissement(supabase, entree.gestionnaireId, entree.etablissement, compte);

  const demander = async ({ p, compte }: { p: Prestataire; compte: CompteLivraison }) => {
    const d = await cs[p].devis(
      supabase,
      compte,
      { retrait: await retraitPour(compte), adresse: entree.adresse, telephoneClient: entree.telephone, sousTotal: entree.sousTotal, pretLe: entree.pretLe, maintenant: entree.maintenant, taille: entree.livraison.stuart_colis },
      deps
    );
    if (d.devise !== entree.etablissement.devise) {
      console.error("[livraison] Devise du devis différente", { etablissement: entree.etablissement.id, prestataire: p, devise: d.devise });
      throw new ErreurCourse(`Le tarif ${NOMS_COURTS[p]} n'est pas dans la devise du restaurant.`, 409);
    }
    return { p, d };
  };

  const compares: DevisCompare[] = [];
  const noter = (p: Prestataire, r: { tarif?: number; devise?: string; erreur?: unknown }) =>
    compares.push({ prestataire: p, tarif: r.tarif ?? null, devise: r.devise ?? null, erreur: r.erreur ? (r.erreur instanceof Error ? r.erreur.message : "Erreur").slice(0, 160) : null });
  let retenu: { p: Prestataire; d: Awaited<ReturnType<Connecteur["devis"]>> } | null = null;
  let premiereErreur: unknown = null;

  if (entree.livraison.choix_prestataire === "moins_cher" && ordre.length > 1) {
    // Devis demandés aux deux en même temps ; le moins cher est retenu (à
    // égalité, le prestataire choisi en priorité).
    const resultats = await Promise.allSettled(ordre.map(demander));
    resultats.forEach((r, i) => {
      if (r.status === "fulfilled") {
        noter(r.value.p, { tarif: r.value.d.tarif, devise: r.value.d.devise });
        if (!retenu || r.value.d.tarif < retenu.d.tarif) retenu = r.value;
      } else {
        noter(ordre[i].p, { erreur: r.reason });
        premiereErreur ??= r.reason;
      }
    });
  } else {
    // Priorité : l'autre prestataire n'est sollicité que si le premier ne
    // donne pas de tarif (adresse non livrable, erreur).
    for (const o of ordre) {
      try {
        retenu = await demander(o);
        noter(o.p, { tarif: retenu.d.tarif, devise: retenu.d.devise });
        break;
      } catch (erreur) {
        noter(o.p, { erreur });
        premiereErreur ??= erreur;
      }
    }
  }
  if (!retenu) throw premiereErreur ?? new ErreurCourse("Aucun tarif de livraison disponible.", 502);
  const choisi = retenu as { p: Prestataire; d: Awaited<ReturnType<Connecteur["devis"]>> };
  const offerte = entree.livraison.seuil_gratuit != null && entree.sousTotal >= entree.livraison.seuil_gratuit;
  if (ordre.length > 1) console.info("[livraison] Devis comparés", { etablissement: entree.etablissement.id, retenu: choisi.p, devis: compares.length });
  return {
    prestataire: choisi.p,
    quote_id: choisi.d.reference,
    tarif: choisi.d.tarif,
    frais_client: offerte ? 0 : fraisClientUber(choisi.d.tarif, entree.livraison.uber_ajustement, entree.etablissement.devise),
    devise: choisi.d.devise,
    expire_le: choisi.d.expire_le,
    adresse: adresseLivraisonUber(entree.adresse),
    livraison_eta: choisi.d.livraison_eta,
    demande_le: entree.maintenant.toISOString(),
    ...(compares.length > 1 ? { compares } : {}),
  };
}

// --- Planification ------------------------------------------------------------------

export const expeditionParPrestataire = (l: Pick<ReglagesLivraison, "expedition">) => estPrestataire(l.expedition);

// À l'acceptation d'une commande en livraison par un prestataire : course « à
// créer » chez le prestataire du devis (sinon celui de l'expédition) ; avec
// le réglage « avance », heure de création = heure de fin de préparation
// estimée − N minutes (au plus tôt maintenant).
export async function planifierCourse(supabase: SupabaseClient, c: Commande, livraison: ReglagesLivraison, maintenant = new Date()) {
  if (c.mode !== "livraison" || !estPrestataire(livraison.expedition)) return;
  if (c.livraison_statut && c.livraison_statut !== "a_creer") return;
  const prevue =
    livraison.uber_creation === "avance" && c.pret_estime_le
      ? new Date(Math.max(maintenant.getTime(), Date.parse(c.pret_estime_le) - livraison.uber_avance_minutes * 60_000)).toISOString()
      : null;
  await supabase
    .from("restaurant_commandes")
    .update({ livraison_statut: "a_creer", livraison_prestataire: c.livraison_prestataire ?? livraison.expedition, livraison_creation_prevue_le: prevue, livraison_maj_le: maintenant.toISOString() })
    .eq("id", c.id)
    .or("livraison_statut.is.null,livraison_statut.eq.a_creer");
}

// --- Création -------------------------------------------------------------------------

export type CommandeLivraison = Commande & {
  gestionnaire_id: string;
  livraison_devis_id: string | null;
  livraison_devis_expire_le: string | null;
  livraison_annulee_par_restaurant: boolean;
};

async function lireCommandeLivraison(supabase: SupabaseClient, id: string): Promise<CommandeLivraison | null> {
  const { data } = await supabase
    .from("restaurant_commandes")
    .select(`${COLONNES_COMMANDE}, gestionnaire_id, livraison_devis_id, livraison_devis_expire_le, livraison_annulee_par_restaurant`)
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  return normaliser(data as Record<string, unknown>) as CommandeLivraison;
}

function normaliser(l: Record<string, unknown>) {
  return {
    ...l,
    total: Number(l.total),
    sous_total: Number(l.sous_total),
    frais_livraison: Number(l.frais_livraison),
    livraison_frais: l.livraison_frais == null ? null : Number(l.livraison_frais),
    livraison_frais_prevus: l.livraison_frais_prevus == null ? null : Number(l.livraison_frais_prevus),
    suivi_client: (l.suivi_client as Commande["suivi_client"]) ?? {},
  };
}

const messageErreur = (e: unknown) => (e instanceof ErreurLivraison || e instanceof ErreurCourse ? e.message : "Erreur inattendue.");

// Crée la course chez le prestataire de la commande (idempotent : la commande
// est « réservée » par une mise à jour conditionnelle ; Uber :
// idempotency_key = id de la commande ; Stuart : référence stable, course
// recherchée par sa référence après un résultat ambigu). Erreur passagère →
// nouvel essai (1, 2, 5 min) ; erreur définitive ou essais épuisés → bascule
// vers l'autre prestataire s'il est connecté, sinon échec, alerte, mode
// manuel. « manuel » : bouton « Recommander une course » de l'écran.
export async function creerCourse(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, deps: DependancesCourses = {}, manuel = false): Promise<CommandeLivraison | null> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const avant = await lireCommandeLivraison(supabase, commandeId);
  if (!avant || avant.gestionnaire_id !== gestionnaireId) {
    if (manuel) throw new ErreurCourse("Commande introuvable.", 404);
    return null;
  }
  const depuis = manuel ? ["a_creer", "erreur", "echec", "annulee", "retournee"] : ["a_creer", "erreur"];
  // Nouvelle course après une précédente (recommandée, bascule) : nouvelle
  // référence (une référence active est unique chez Stuart).
  const nouvelle = !!avant.livraison_id;
  const creations = (avant.livraison_creations ?? 0) + (nouvelle && avant.livraison_reference ? 1 : 0);
  const reference = nouvelle || !avant.livraison_reference ? referenceStuart(avant.numero, avant.id, creations) : avant.livraison_reference;
  // Prestataire du devis du récapitulatif (aucun après une bascule).
  const prestataireDevis = avant.livraison_bascule_de ? null : avant.livraison_prestataire;
  const remise = manuel || nouvelle ? { livraison_id: null, livraison_job_id: null, livraison_suivi_url: null, livraison_livreur: null, livraison_retrait_eta: null, livraison_arrivee_eta: null } : {};
  let reserve = supabase
    .from("restaurant_commandes")
    .update({
      livraison_statut: "creation",
      livraison_maj_le: maintenant.toISOString(),
      livraison_reference: reference,
      livraison_creations: creations,
      ...remise,
      ...(manuel ? { livraison_tentatives: 0, livraison_erreur: null, livraison_annulee_par_restaurant: false } : {}),
    })
    .eq("id", commandeId)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("mode", "livraison")
    .in("statut", ["acceptee", "en_preparation", "prete"]);
  reserve = manuel ? reserve.or(`livraison_statut.is.null,livraison_statut.in.(${depuis.join(",")})`) : reserve.in("livraison_statut", depuis);
  const { data: pris } = await reserve.select("id");
  if (!pris?.length) {
    if (manuel) throw new ErreurCourse("Cette commande n'attend pas de course (déjà en cours, terminée ou pas en livraison).", 409);
    return null;
  }
  const c = await lireCommandeLivraison(supabase, commandeId);
  if (!c) return null;
  const cs = await connecteurs(deps);
  const { data: etab } = await supabase.from("restaurant_etablissements").select("nom, adresse_id, livraison").eq("id", c.etablissement_id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const e = etab as { nom: string; adresse_id: string | null; livraison: Record<string, unknown> | null } | null;
  const expedition = typeof e?.livraison?.expedition === "string" ? e.livraison.expedition : "uber_direct";
  const taille = TAILLES_COLIS.find((t) => t === e?.livraison?.stuart_colis) ?? "small";
  let p: Prestataire = estPrestataire(c.livraison_prestataire) ? c.livraison_prestataire : estPrestataire(expedition) ? expedition : "uber_direct";
  // Recommandée à la main : prestataire actuel s'il est connecté, sinon
  // l'autre.
  let compte = await cs[p].lireCompte(supabase, c.etablissement_id, gestionnaireId);
  if (!compte && manuel) {
    const autre = (Object.keys(cs) as Prestataire[]).find((x) => x !== p);
    const compteAutre = autre ? await cs[autre].lireCompte(supabase, c.etablissement_id, gestionnaireId) : null;
    if (autre && compteAutre) {
      p = autre;
      compte = compteAutre;
    }
  }
  if (c.livraison_prestataire !== p) {
    await supabase.from("restaurant_commandes").update({ livraison_prestataire: p }).eq("id", c.id);
    c.livraison_prestataire = p;
  }
  try {
    if (!compte) throw new ErreurLivraison(`${NOMS_PRESTATAIRES[p]} n'est plus connecté pour cet établissement.`, { definitif: true });
    if (!e) throw new ErreurCourse("Établissement introuvable.");
    const retrait = await retraitEtablissement(supabase, gestionnaireId, e, compte);
    if (!c.adresse?.texte) throw new ErreurCourse("Adresse de livraison manquante.");
    if (!c.telephone_client) throw new ErreurCourse(`Téléphone du client manquant : ${NOMS_COURTS[p]} l'exige pour le livreur.`);
    // Devis du récapitulatif : utilisé seulement chez le même prestataire et
    // encore valable.
    const devisId = p === prestataireDevis && c.livraison_devis_id && c.livraison_devis_expire_le && Date.parse(c.livraison_devis_expire_le) - maintenant.getTime() > 60_000 ? c.livraison_devis_id : null;
    const etat = await cs[p].creer(
      supabase,
      compte,
      {
        retrait: { ...retrait, etablissement: e.nom },
        adresse: c.adresse,
        commande: { id: c.id, numero: numeroCourt(c.numero), numeroBrut: c.numero, nomClient: c.nom_client, telephoneClient: c.telephone_client, articles: c.articles, total: c.total, remarque: c.remarque, pretLe: c.pret_estime_le ? new Date(c.pret_estime_le) : null },
        devisId,
        reference,
        taille,
        maintenant,
      },
      deps
    );
    if (!etat.id) throw new ErreurLivraison(`${NOMS_COURTS[p]} n'a pas renvoyé la course.`, { definitif: false, status: 500 });
    await supabase
      .from("restaurant_commandes")
      .update({ livraison_id: etat.id, livraison_job_id: etat.job_id ?? null, livraison_tentatives: 0, livraison_erreur: null, livraison_prochain_essai_le: null, course_commandee_le: maintenant.toISOString() })
      .eq("id", c.id);
    c.livraison_id = etat.id;
    c.livraison_job_id = etat.job_id ?? null;
    console.info("[livraison] Course créée", { commande: c.id, prestataire: p, livraison: etat.id, test: compte.mode_test });
    const apres = await appliquerEtat(supabase, c, cs[p], compte, etat, deps, true);
    await messageClient(supabase, apres, `${PREFIXES_SUIVI[p]}_suivi`, (tu) => suiviCree(apres, p, tu), deps);
    return apres;
  } catch (erreur) {
    const bascule = await gererEchecCreation(supabase, c, p, erreur, maintenant, cs, deps);
    if (bascule) return bascule;
    if (manuel) throw new ErreurCourse(messageErreur(erreur), 502);
    return null;
  }
}

async function gererEchecCreation(supabase: SupabaseClient, c: CommandeLivraison, p: Prestataire, erreur: unknown, maintenant: Date, cs: Connecteurs, deps: DependancesCourses): Promise<CommandeLivraison | null> {
  const texte = messageErreur(erreur).slice(0, 300);
  const definitif = erreur instanceof ErreurCourse || (erreur instanceof ErreurLivraison ? erreur.definitif : false);
  const tentatives = (c.livraison_tentatives ?? 0) + 1;
  console.error("[livraison] Course non créée", { commande: c.id, prestataire: p, code: erreur instanceof ErreurLivraison ? erreur.code : null, status: erreur instanceof ErreurLivraison ? erreur.status : null, tentatives });
  if (!definitif && tentatives <= ESSAIS_COURSE_MINUTES.length) {
    await supabase
      .from("restaurant_commandes")
      .update({
        livraison_statut: "erreur",
        livraison_tentatives: tentatives,
        livraison_erreur: texte,
        livraison_prochain_essai_le: new Date(maintenant.getTime() + ESSAIS_COURSE_MINUTES[tentatives - 1] * 60_000).toISOString(),
        livraison_maj_le: maintenant.toISOString(),
      })
      .eq("id", c.id);
    return null;
  }
  // Erreurs propres à la commande (adresse, téléphone) : inutile d'essayer
  // l'autre prestataire.
  if (!(erreur instanceof ErreurCourse)) {
    const bascule = await basculer(supabase, c, p, `${NOMS_COURTS[p]} : ${texte.replace(/[.\s]+$/, "")}`, maintenant, cs, deps);
    if (bascule !== false) return bascule;
  }
  await supabase
    .from("restaurant_commandes")
    .update({ livraison_statut: "echec", livraison_tentatives: tentatives, livraison_erreur: texte, livraison_prochain_essai_le: null, livraison_maj_le: maintenant.toISOString() })
    .eq("id", c.id);
  await alerterRestaurant(
    supabase,
    c,
    "livraison_erreur",
    `La course ${NOMS_COURTS[p]} n'a pas pu être commandée : ${texte.replace(/[.\s]+$/, "")}. Livrez la commande par un autre moyen ou recommandez la course depuis l'écran Commandes.`
  );
  return null;
}

// Bascule (une fois par commande) vers l'autre prestataire connecté. Le
// client garde les frais annoncés ; le coût prévu (devis du premier) est
// gardé pour afficher l'écart à la charge du restaurant. Renvoie false si
// aucune bascule n'est possible.
async function basculer(supabase: SupabaseClient, c: CommandeLivraison, de: Prestataire, raison: string, maintenant: Date, cs: Connecteurs, deps: DependancesCourses): Promise<CommandeLivraison | null | false> {
  if (c.livraison_bascule_de) return false;
  const vers = (Object.keys(cs) as Prestataire[]).find((x) => x !== de);
  if (!vers || !(await cs[vers].lireCompte(supabase, c.etablissement_id, c.gestionnaire_id))) return false;
  const { data: pris } = await supabase
    .from("restaurant_commandes")
    .update({
      livraison_prestataire: vers,
      livraison_bascule_de: de,
      livraison_bascule_le: maintenant.toISOString(),
      livraison_frais_prevus: c.livraison_frais_prevus ?? c.livraison_frais ?? null,
      livraison_statut: "a_creer",
      livraison_creation_prevue_le: maintenant.toISOString(),
      livraison_tentatives: 0,
      livraison_erreur: null,
      livraison_prochain_essai_le: null,
      livraison_frais: null,
      livraison_maj_le: maintenant.toISOString(),
    })
    .eq("id", c.id)
    .is("livraison_bascule_de", null)
    .select("id");
  if (!pris?.length) return false;
  console.info("[livraison] Bascule vers l'autre prestataire", { commande: c.id, de, vers });
  await alerterRestaurant(
    supabase,
    c,
    "livraison_bascule",
    `${raison}. AkilAI commande la course chez ${NOMS_PRESTATAIRES[vers]}. Le client n'est pas refacturé : un éventuel écart de prix est à votre charge (affiché sur la commande).`,
    `Livraison de la commande ${numeroCourt(c.numero)} confiée à ${NOMS_PRESTATAIRES[vers]}`
  );
  return creerCourse(supabase, c.gestionnaire_id, c.id, deps);
}

// Alerte immédiate (notification du tableau de bord) : la commande reste sur
// l'écran Commandes.
async function alerterRestaurant(supabase: SupabaseClient, c: Pick<Commande, "id" | "numero" | "etablissement_id"> & { gestionnaire_id: string }, type: "livraison_erreur" | "livraison_bascule", message: string, titre?: string) {
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: c.gestionnaire_id,
    type,
    titre: titre ?? `Livraison de la commande ${numeroCourt(c.numero)} à organiser`,
    message: message.slice(0, 500),
    lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
  });
  if (error) console.error("[livraison] Alerte non créée", { commande: c.id, code: error.code });
}

// --- Statuts --------------------------------------------------------------------------

// Messages au client, à la première personne, au ton de l'établissement.
const textePour = (c: Pick<Commande, "livraison_suivi_url">, tu: boolean) =>
  c.livraison_suivi_url && /^https:\/\//.test(c.livraison_suivi_url) ? `\n${tu ? "Suis ton livreur en direct" : "Suivez votre livreur en direct"} : ${c.livraison_suivi_url}` : "";
export const suiviCree = (c: Commande, p: Prestataire, tu: boolean) =>
  (tu ? `On a réservé un livreur ${NOMS_COURTS[p]} pour ta commande ${numeroCourt(c.numero)}.` : `Nous avons réservé un livreur ${NOMS_COURTS[p]} pour votre commande ${numeroCourt(c.numero)}.`) + textePour(c, tu);
export const suiviAssigne = (c: Commande, p: Prestataire, tu: boolean) => {
  const nom = c.livraison_livreur?.nom?.trim();
  const qui = nom
    ? tu ? `${nom}, ton livreur ${NOMS_COURTS[p]}, arrive chez nous pour récupérer ta commande.` : `${nom}, votre livreur ${NOMS_COURTS[p]}, arrive chez nous pour récupérer votre commande.`
    : tu ? `Un livreur ${NOMS_COURTS[p]} arrive chez nous pour récupérer ta commande.` : `Un livreur ${NOMS_COURTS[p]} arrive chez nous pour récupérer votre commande.`;
  return qui + textePour(c, tu);
};

// Le prestataire a changé de livreur ou de lien de suivi (nouvelle course,
// réaffectation) : le client reçoit le nouveau livreur et le nouveau lien.
export function changementLivreur(avant: Pick<Commande, "livraison_suivi_url" | "livraison_livreur">, etat: Pick<EtatCourse, "suivi_url" | "livreur">): string | null {
  const nomAvant = avant.livraison_livreur?.nom?.trim() || null;
  const nomApres = etat.livreur?.nom?.trim() || null;
  const lienChange = !!avant.livraison_suivi_url && !!etat.suivi_url && etat.suivi_url !== avant.livraison_suivi_url;
  const livreurChange = !!nomAvant && !!nomApres && nomAvant !== nomApres;
  if (!lienChange && !livreurChange) return null;
  return `${nomApres ?? ""}|${etat.suivi_url ?? avant.livraison_suivi_url ?? ""}`;
}

// Applique l'état d'une course renvoyé par un prestataire (création, webhook,
// relecture).
export async function appliquerEtat(
  supabase: SupabaseClient,
  c: CommandeLivraison,
  connecteur: Connecteur,
  compte: CompteLivraison,
  etat: EtatCourse,
  deps: DependancesCourses = {},
  creation = false
): Promise<CommandeLivraison> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const p = connecteur.prestataire;
  const statut = etat.statut;
  const actuel = creation ? null : c.livraison_statut;
  const avance = !!statut && avanceStatutLivraison(actuel, statut);
  const maj: Record<string, unknown> = {
    livraison_maj_le: maintenant.toISOString(),
    livraison_prochaine_verif_le: new Date(maintenant.getTime() + (compte.notifications ? 10 : 1) * 60_000).toISOString(),
  };
  if (avance) maj.livraison_statut = statut;
  if (etat.suivi_url) maj.livraison_suivi_url = etat.suivi_url;
  if (etat.frais != null && etat.devise) {
    maj.livraison_frais = etat.frais;
    maj.livraison_devise = etat.devise;
  }
  if (typeof etat.mode_test === "boolean") maj.livraison_mode_test = etat.mode_test;
  else if (creation) maj.livraison_mode_test = compte.mode_test;
  if (etat.livreur) maj.livraison_livreur = { ...(c.livraison_livreur ?? {}), ...Object.fromEntries(Object.entries(etat.livreur).filter(([, v]) => v != null)) };
  if (etat.retrait_eta) maj.livraison_retrait_eta = etat.retrait_eta;
  if (etat.arrivee_eta) maj.livraison_arrivee_eta = etat.arrivee_eta;
  const etatFinal = (avance ? statut : actuel) as StatutLivraison | null;
  if (etatFinal && STATUTS_FINAUX.includes(etatFinal)) maj.livraison_prochaine_verif_le = null;

  // Statut de la commande : récupérée → « En livraison », livrée → « Terminée ».
  const dates: Record<string, string> = {};
  if (avance && (statut === "recuperee" || statut === "vers_client") && ["acceptee", "en_preparation", "prete"].includes(c.statut)) {
    maj.statut = "en_livraison";
    dates.en_livraison_le = maintenant.toISOString();
    if (!c.prete_le) dates.prete_le = maintenant.toISOString();
  }
  if (avance && statut === "livree" && ["acceptee", "en_preparation", "prete", "en_livraison"].includes(c.statut)) {
    maj.statut = "terminee";
    dates.terminee_le = maintenant.toISOString();
    if (!c.en_livraison_le) dates.en_livraison_le = maintenant.toISOString();
  }
  const { data } = await supabase.from("restaurant_commandes").update({ ...maj, ...dates, updated_at: maintenant.toISOString() }).eq("id", c.id).select(COLONNES_COMMANDE).maybeSingle();
  const apres = { ...c, ...normaliser({ ...c, ...((data as Record<string, unknown> | null) ?? maj) }), gestionnaire_id: c.gestionnaire_id } as CommandeLivraison;

  // Mode test constaté différent de celui déclaré (Uber : live_mode) : corrigé.
  if (typeof etat.mode_test === "boolean" && compte.mode_test !== etat.mode_test) {
    await supabase.from(connecteur.table).update({ mode_test: etat.mode_test, updated_at: maintenant.toISOString() }).eq("id", compte.id);
  }
  // Nouveau livreur ou nouveau lien de suivi pendant la course : renvoyé au
  // client (une fois par livreur et lien).
  const changement = creation ? null : changementLivreur(c, etat);
  if (changement && !["terminee", "refusee", "annulee"].includes(apres.statut) && !(etatFinal && STATUTS_FINAUX.includes(etatFinal))) {
    const cle = `${PREFIXES_SUIVI[p]}_changement_${empreinteCourte(changement)}`;
    await messageClient(supabase, apres, cle, (tu) => texteChangementLivreur({ livreur: apres.livraison_livreur?.nom ?? null, lienSuivi: apres.livraison_suivi_url }, tu), deps);
  }
  if (!avance) return apres;

  if (maj.statut && apres.hubrise_order_id) await relayerStatutCaisse(supabase, apres, deps.caisse).catch(() => undefined);
  const prefixe = PREFIXES_SUIVI[p];
  if (statut === "vers_restaurant") {
    await messageClient(supabase, apres, `${prefixe}_assigne`, (tu) => suiviAssigne(apres, p, tu), deps);
  } else if ((statut === "recuperee" || statut === "vers_client") && maj.statut === "en_livraison") {
    const { envoyerSuiviClient } = await import("../commandes");
    await envoyerSuiviClient(supabase, apres, "en_livraison", deps);
  } else if (statut === "livree") {
    // Dans la fenêtre de 24 h en texte ; sinon modèle « livraison_effectuee ».
    const { envoyerSuiviClient } = await import("../commandes");
    if (!apres.suivi_client?.livree) await envoyerSuiviClient(supabase, apres, "livree", deps);
  } else if ((statut === "annulee" || statut === "retournee") && !c.livraison_annulee_par_restaurant && !["terminee", "refusee", "annulee"].includes(apres.statut)) {
    const raison = etat.raison ? ` (${etat.raison.slice(0, 120)})` : "";
    // Annulée par le prestataire avant la récupération (pas de livreur, refus) :
    // l'autre prestataire connecté prend la course.
    const avantRecuperation = !actuel || ["recherche", "vers_restaurant", "a_creer", "creation", "erreur"].includes(actuel);
    if (statut === "annulee" && avantRecuperation && etat.annulee_par_prestataire !== false) {
      const cs = await connecteurs(deps);
      const bascule = await basculer(supabase, apres, p, `${NOMS_COURTS[p]} a annulé la course${raison}`, maintenant, cs, deps);
      if (bascule !== false) return bascule ?? apres;
    }
    await supabase
      .from("restaurant_commandes")
      .update({ livraison_erreur: statut === "annulee" ? `Course annulée par ${NOMS_COURTS[p]}${raison}.` : `Commande rapportée au restaurant${raison}.` })
      .eq("id", c.id);
    await alerterRestaurant(
      supabase,
      apres,
      "livraison_erreur",
      statut === "annulee"
        ? `${NOMS_COURTS[p]} a annulé la course${raison}. Livrez la commande par un autre moyen ou recommandez une course depuis l'écran Commandes.`
        : `Le livreur ${NOMS_COURTS[p]} n'a pas pu livrer et rapporte la commande${raison}. Contactez le client.`
    );
  }
  return apres;
}

// Message au client dans la fenêtre de 24 h (texte libre) ; hors fenêtre,
// rien n'est envoyé et la raison est gardée dans suivi_client. Ne lève jamais.
const empreinteCourte = (t: string) => {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

async function messageClient(supabase: SupabaseClient, c: Commande, cle: string, texte: (tutoiement: boolean) => string, deps: DependancesCourses) {
  const enregistrer = async (moyen: "session" | "aucun", erreur: string | null) => {
    const suivi = { ...c.suivi_client, [cle]: { le: new Date().toISOString(), moyen, erreur } };
    c.suivi_client = suivi;
    await supabase.from("restaurant_commandes").update({ suivi_client: suivi }).eq("id", c.id);
  };
  try {
    if (c.suivi_client?.[cle]?.moyen === "session") return;
    if (!c.conversation_id) return await enregistrer("aucun", "Conversation introuvable");
    const conversation = await lireConversation(supabase, c.conversation_id);
    if (!estDansFenetre24h(conversation.dernier_entrant_le, deps.maintenant?.() ?? new Date())) return await enregistrer("aucun", "Le client n'a pas écrit depuis plus de 24 h");
    const { envoyerTexteConversation, optionsSuivi } = await import("../commandes");
    const { data: etab } = await supabase.from("restaurant_etablissements").select("experience, livraison").eq("id", c.etablissement_id).maybeSingle();
    const tu = optionsSuivi(etab as { experience?: unknown; livraison?: unknown } | null).tutoiement;
    await envoyerTexteConversation(supabase, conversation, texte(tu), { restaurant: { commande_id: c.id, suivi: cle } }, deps);
    await enregistrer("session", null);
  } catch (erreur) {
    console.error("[livraison] Message au client non envoyé", { commande: c.id, cle, erreur: (erreur as Error)?.name });
    await enregistrer("aucun", "Envoi impossible").catch(() => undefined);
  }
}

// --- Annulation -----------------------------------------------------------------------

// Annule la course chez le prestataire (seulement avant la récupération). La
// commande reste : mode manuel.
export async function annulerCourse(supabase: SupabaseClient, gestionnaireId: string, commandeId: unknown, motif: "restaurant" | "commande_annulee", deps: DependancesCourses = {}) {
  if (typeof commandeId !== "string" || !UUID.test(commandeId)) throw new ErreurCourse("Commande invalide.");
  const c = await lireCommandeLivraison(supabase, commandeId);
  if (!c || c.gestionnaire_id !== gestionnaireId) throw new ErreurCourse("Commande introuvable.", 404);
  if (!c.livraison_id || !c.livraison_statut || !STATUTS_ANNULABLES.includes(c.livraison_statut)) {
    if (c.livraison_statut === "a_creer" || c.livraison_statut === "erreur") {
      await supabase
        .from("restaurant_commandes")
        .update({ livraison_statut: null, livraison_creation_prevue_le: null, livraison_prochain_essai_le: null })
        .eq("id", c.id)
        .in("livraison_statut", ["a_creer", "erreur"]);
      return;
    }
    throw new ErreurCourse("Cette course ne peut plus être annulée : le livreur a déjà récupéré la commande.", 409);
  }
  const p: Prestataire = estPrestataire(c.livraison_prestataire) ? c.livraison_prestataire : "uber_direct";
  const cs = await connecteurs(deps);
  const compte = await cs[p].lireCompte(supabase, c.etablissement_id, gestionnaireId);
  if (!compte) throw new ErreurCourse(`${NOMS_PRESTATAIRES[p]} n'est plus connecté : annulez la course depuis ${p === "stuart" ? "dashboard.stuart.com" : "direct.uber.com"}.`, 409);
  await supabase.from("restaurant_commandes").update({ livraison_annulee_par_restaurant: true }).eq("id", c.id);
  try {
    const etat = await cs[p].annuler(supabase, compte, { id: c.livraison_id, job_id: c.livraison_job_id }, motif, deps);
    await appliquerEtat(supabase, { ...c, livraison_annulee_par_restaurant: true }, cs[p], compte, { ...etat, statut: "annulee" }, deps);
    await supabase.from("restaurant_commandes").update({ livraison_erreur: null }).eq("id", c.id);
    console.info("[livraison] Course annulée", { commande: c.id, prestataire: p });
  } catch (erreur) {
    await supabase.from("restaurant_commandes").update({ livraison_annulee_par_restaurant: false }).eq("id", c.id);
    const refus = erreur instanceof ErreurLivraison && (erreur.code === "noncancelable_delivery" || erreur.code === "CANCELLATION_ERROR");
    throw new ErreurCourse(messageErreur(erreur), refus ? 409 : 502);
  }
}

// --- Webhooks et tâches -----------------------------------------------------------------

// Événement enregistré par la réception authentifiée d'un prestataire.
export async function traiterEvenementLivraison(
  supabase: SupabaseClient,
  prestataire: Prestataire,
  evenement: { compte_fournisseur?: string | null; charge_utile: Record<string, unknown> | null },
  deps: DependancesCourses = {}
) {
  const etablissementId = evenement.compte_fournisseur ?? null;
  if (!etablissementId) return "ignore";
  const cs = await connecteurs(deps);
  const connecteur = cs[prestataire];
  const compte = await connecteur.lireCompte(supabase, etablissementId);
  if (!compte) return "sans_compte";
  const lu = connecteur.lireEvenement(evenement.charge_utile ?? {}, compte);
  if (!lu) {
    console.info("[livraison] Événement ignoré", { prestataire });
    return "ignore";
  }
  const { data: ligne } = await supabase
    .from("restaurant_commandes")
    .select("id")
    .eq("livraison_prestataire", prestataire)
    .eq("livraison_id", lu.livraisonId)
    .eq("etablissement_id", etablissementId)
    .eq("gestionnaire_id", compte.gestionnaire_id)
    .maybeSingle();
  if (!ligne) return "inconnue";
  const c = await lireCommandeLivraison(supabase, (ligne as { id: string }).id);
  if (!c) return "inconnue";
  await appliquerEtat(supabase, c, connecteur, compte, lu.etat, deps);
  return "applique";
}

// Job /api/restaurant/taches : courses à créer à l'heure prévue ou à
// réessayer, courses en cours relues (filet de sécurité si un webhook manque
// ou si les notifications ne sont pas configurées).
export async function traiterCourses(supabase: SupabaseClient, deps: DependancesCourses = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const iso = maintenant.toISOString();
  const bilan = { creees: 0, verifiees: 0 };
  const cs = await connecteurs(deps);

  // Réservation restée bloquée (traitement interrompu) : nouvel essai.
  await supabase
    .from("restaurant_commandes")
    .update({ livraison_statut: "erreur", livraison_prochain_essai_le: iso })
    .eq("livraison_statut", "creation")
    .lt("livraison_maj_le", new Date(maintenant.getTime() - 5 * 60_000).toISOString());

  const { data: aCreer } = await supabase
    .from("restaurant_commandes")
    .select("id, gestionnaire_id")
    .or(`and(livraison_statut.eq.a_creer,livraison_creation_prevue_le.lte.${iso}),and(livraison_statut.eq.erreur,livraison_prochain_essai_le.lte.${iso})`)
    .limit(20);
  for (const l of (aCreer ?? []) as { id: string; gestionnaire_id: string }[]) {
    if (await creerCourse(supabase, l.gestionnaire_id, l.id, deps)) bilan.creees++;
  }

  const { data: enCours } = await supabase
    .from("restaurant_commandes")
    .select("id")
    .in("livraison_prestataire", PRESTATAIRES) // jamais les livraisons gérées par la caisse
    .in("livraison_statut", STATUTS_EN_COURS)
    .or(`livraison_prochaine_verif_le.is.null,livraison_prochaine_verif_le.lte.${iso}`)
    .limit(30);
  for (const l of (enCours ?? []) as { id: string }[]) {
    const c = await lireCommandeLivraison(supabase, l.id);
    if (!c?.livraison_id) continue;
    const p: Prestataire = estPrestataire(c.livraison_prestataire) ? c.livraison_prestataire : "uber_direct";
    const compte = await cs[p].lireCompte(supabase, c.etablissement_id, c.gestionnaire_id);
    if (!compte) {
      await supabase.from("restaurant_commandes").update({ livraison_prochaine_verif_le: null }).eq("id", c.id);
      continue;
    }
    try {
      const etat = await cs[p].lire(supabase, compte, { id: c.livraison_id, job_id: c.livraison_job_id }, deps);
      await appliquerEtat(supabase, c, cs[p], compte, etat, deps);
      bilan.verifiees++;
    } catch (erreur) {
      console.error("[livraison] Relecture de la course impossible", { commande: c.id, prestataire: p, code: erreur instanceof ErreurLivraison ? erreur.code : null });
      await supabase.from("restaurant_commandes").update({ livraison_prochaine_verif_le: new Date(maintenant.getTime() + 5 * 60_000).toISOString() }).eq("id", c.id);
    }
  }
  return bilan;
}
