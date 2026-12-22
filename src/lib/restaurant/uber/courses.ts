import type { SupabaseClient } from "@supabase/supabase-js";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { lireConversation } from "@/lib/canaux/conversations";
import { estDansFenetre24h, type DependancesEnvoi, type DependancesEnvoiModele } from "@/lib/whatsapp/envoi";
import { relayerStatutCaisse, type DependancesCaisse } from "../hubrise/commandes-caisse";
import { COLONNES_COMMANDE, numeroCourt, type Commande, type DevisPanier, type ReglagesLivraison } from "../commandes-commun";
import type { Devise } from "../menu-commun";
import { annulerLivraisonUber, creerLivraisonUber, devisUber, ErreurUber, lireLivraisonUber, type DependancesUber } from "./api";
import { avecJetonUber, compteUber, type CompteUber } from "./compte";
import {
  centimes,
  corpsCourse,
  corpsDevis,
  ESSAIS_COURSE_MINUTES,
  fraisClientUber,
  libelleVehicule,
  livreurDepuis,
  montantDepuisCentimes,
  adresseLivraisonUber,
  statutPlusRecent,
  STATUTS_ANNULABLES,
  STATUTS_EN_COURS,
  STATUTS_UBER,
  type AdresseCourse,
  type Retrait,
  type StatutUber,
} from "./uber-commun";

// ============================================================================
// Courses Uber Direct (migration 048) : devis au récapitulatif, création de
// la course (à « Prête » ou X minutes avant l'heure prévue), statuts reçus
// par webhook ou relus chez Uber, messages au client, annulation, et repli
// en mode manuel en cas d'échec (la commande n'est jamais perdue).
// Journaux : identifiants techniques seulement (jamais d'adresse, de nom ni
// de téléphone).
// ============================================================================

export type DependancesCourses = DependancesUber & DependancesEnvoi & DependancesEnvoiModele & { caisse?: DependancesCaisse };

export class ErreurCourse extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurCourse";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Adresse de retrait : celle de l'établissement (Paramètres → Adresses).
export async function retraitEtablissement(supabase: SupabaseClient, gestionnaireId: string, etab: { nom: string; adresse_id: string | null }, compte: CompteUber): Promise<Retrait> {
  const adresse = etab.adresse_id ? (await lireAdresses(supabase, gestionnaireId)).find((a) => a.id === etab.adresse_id) : null;
  if (!adresse) throw new ErreurCourse("L'établissement n'a pas d'adresse : choisissez-la dans Réglages → Établissements.", 409);
  return { nom: etab.nom, adresse: adresse.adresse, latitude: adresse.latitude, longitude: adresse.longitude, telephone: compte.telephone_retrait };
}

// --- Devis (récapitulatif de l'assistant) --------------------------------------------

export async function devisPourPanier(
  supabase: SupabaseClient,
  entree: {
    gestionnaireId: string;
    etablissement: { id: string; nom: string; adresse_id: string | null; devise: Devise };
    livraison: ReglagesLivraison;
    adresse: AdresseCourse;
    telephone: string | null;
    sousTotal: number;
    pretLe: Date | null;
    maintenant: Date;
  },
  deps: DependancesUber = {}
): Promise<DevisPanier> {
  const compte = await compteUber(supabase, entree.etablissement.id, entree.gestionnaireId);
  if (!compte) throw new ErreurCourse("Uber Direct n'est pas connecté pour ce restaurant.", 409);
  const retrait = await retraitEtablissement(supabase, entree.gestionnaireId, entree.etablissement, compte);
  const corps = corpsDevis(retrait, entree.adresse, { telephoneClient: entree.telephone, totalCentimes: centimes(entree.sousTotal), pretLe: entree.pretLe, maintenant: entree.maintenant });
  const r = await avecJetonUber(supabase, compte, (jeton) => devisUber(jeton, compte.customer_id, corps, deps), deps);
  const devise = String(r.currency_type ?? r.currency ?? "").toUpperCase();
  if (typeof r.id !== "string" || typeof r.fee !== "number") throw new ErreurUber(null, 500);
  if (devise !== entree.etablissement.devise) {
    console.error("[uber-direct] Devise du devis différente", { etablissement: entree.etablissement.id, devise });
    throw new ErreurCourse("Le tarif Uber n'est pas dans la devise du restaurant.", 409);
  }
  const tarif = montantDepuisCentimes(r.fee, entree.etablissement.devise);
  const offerte = entree.livraison.seuil_gratuit != null && entree.sousTotal >= entree.livraison.seuil_gratuit;
  return {
    quote_id: r.id,
    tarif,
    frais_client: offerte ? 0 : fraisClientUber(tarif, entree.livraison.uber_ajustement, entree.etablissement.devise),
    devise,
    expire_le: typeof r.expires === "string" ? r.expires : new Date(entree.maintenant.getTime() + 15 * 60_000).toISOString(),
    adresse: adresseLivraisonUber(entree.adresse),
    livraison_eta: typeof r.dropoff_eta === "string" ? r.dropoff_eta : null,
    demande_le: entree.maintenant.toISOString(),
  };
}

// --- Planification ------------------------------------------------------------------

// À l'acceptation d'une commande en livraison avec Uber Direct : course « à
// créer » ; avec le réglage « avance », heure de création = heure de fin de
// préparation estimée − X minutes (au plus tôt maintenant).
export async function planifierCourse(supabase: SupabaseClient, c: Commande, livraison: ReglagesLivraison, maintenant = new Date()) {
  if (c.mode !== "livraison" || livraison.expedition !== "uber_direct") return;
  if (c.uber_statut && c.uber_statut !== "a_creer") return;
  const prevue =
    livraison.uber_creation === "avance" && c.pret_estime_le
      ? new Date(Math.max(maintenant.getTime(), Date.parse(c.pret_estime_le) - livraison.uber_avance_minutes * 60_000)).toISOString()
      : null;
  await supabase.from("restaurant_commandes").update({ uber_statut: "a_creer", uber_creation_prevue_le: prevue, uber_maj_le: maintenant.toISOString() }).eq("id", c.id).or("uber_statut.is.null,uber_statut.eq.a_creer");
}

// --- Création -------------------------------------------------------------------------

async function lireCommandeUber(supabase: SupabaseClient, id: string) {
  const { data } = await supabase.from("restaurant_commandes").select(`${COLONNES_COMMANDE}, gestionnaire_id, uber_quote_id, uber_devis_expire_le, uber_annulee_par_restaurant`).eq("id", id).maybeSingle();
  if (!data) return null;
  const l = data as Record<string, unknown>;
  return { ...(l as unknown as Commande), total: Number(l.total), sous_total: Number(l.sous_total), frais_livraison: Number(l.frais_livraison), uber_frais: l.uber_frais == null ? null : Number(l.uber_frais), suivi_client: (l.suivi_client as Commande["suivi_client"]) ?? {} } as Commande & {
    gestionnaire_id: string;
    uber_quote_id: string | null;
    uber_devis_expire_le: string | null;
    uber_annulee_par_restaurant: boolean;
  };
}

// Crée la course chez Uber (idempotent : la commande est « réservée » par une
// mise à jour conditionnelle ; idempotency_key = id de la commande, gardée
// 60 min par Uber). Erreur passagère → nouvel essai (1, 2, 5 min) ; erreur
// définitive ou essais épuisés → échec, alerte au restaurant, mode manuel.
export async function creerCourseUber(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, deps: DependancesCourses = {}, manuel = false) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const depuis = manuel ? ["a_creer", "erreur", "echec", "canceled", "returned"] : ["a_creer", "erreur"];
  let reserve = supabase
    .from("restaurant_commandes")
    .update({ uber_statut: "creation", uber_maj_le: maintenant.toISOString(), ...(manuel ? { uber_tentatives: 0, uber_erreur: null, uber_annulee_par_restaurant: false, uber_delivery_id: null, uber_tracking_url: null, uber_livreur: null } : {}) })
    .eq("id", commandeId)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("mode", "livraison")
    .in("statut", ["acceptee", "en_preparation", "prete"]);
  reserve = manuel ? reserve.or(`uber_statut.is.null,uber_statut.in.(${depuis.join(",")})`) : reserve.in("uber_statut", depuis);
  const { data: pris } = await reserve.select("id");
  if (!pris?.length) {
    if (manuel) throw new ErreurCourse("Cette commande n'attend pas de course Uber (déjà en cours, terminée ou pas en livraison).", 409);
    return null;
  }
  const c = await lireCommandeUber(supabase, commandeId);
  if (!c) return null;
  try {
    const compte = await compteUber(supabase, c.etablissement_id, gestionnaireId);
    if (!compte) throw new ErreurCourse("Uber Direct n'est plus connecté pour cet établissement.");
    const { data: etab } = await supabase.from("restaurant_etablissements").select("nom, adresse_id").eq("id", c.etablissement_id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    if (!etab) throw new ErreurCourse("Établissement introuvable.");
    const e = etab as { nom: string; adresse_id: string | null };
    const retrait = await retraitEtablissement(supabase, gestionnaireId, e, compte);
    if (!c.adresse?.texte) throw new ErreurCourse("Adresse de livraison manquante.");
    if (!c.telephone_client) throw new ErreurCourse("Téléphone du client manquant : Uber l'exige pour le livreur.");
    const quoteValide = c.uber_quote_id && c.uber_devis_expire_le && Date.parse(c.uber_devis_expire_le) - maintenant.getTime() > 60_000 ? c.uber_quote_id : null;
    const corps = corpsCourse(
      { ...retrait, etablissement: e.nom },
      c.adresse,
      { id: c.id, numero: numeroCourt(c.numero), nomClient: c.nom_client, telephoneClient: c.telephone_client, articles: c.articles, total: c.total, remarque: c.remarque, pretLe: c.pret_estime_le ? new Date(c.pret_estime_le) : null },
      { quoteId: quoteValide, modeTest: compte.mode_test, maintenant }
    );
    const r = await avecJetonUber(supabase, compte, (jeton) => creerLivraisonUber(jeton, compte.customer_id, corps, deps), deps);
    if (typeof r.id !== "string") throw new ErreurUber(null, 500);
    await supabase
      .from("restaurant_commandes")
      .update({ uber_delivery_id: r.id, uber_tentatives: 0, uber_erreur: null, uber_prochain_essai_le: null, course_commandee_le: maintenant.toISOString() })
      .eq("id", c.id);
    c.uber_delivery_id = r.id;
    console.info("[uber-direct] Course créée", { commande: c.id, livraison: r.id, test: r.live_mode === false });
    const apres = await appliquerLivraison(supabase, c, compte, r, deps, true);
    await messageClientUber(supabase, apres, "uber_suivi", suiviCree(apres), deps);
    return apres;
  } catch (erreur) {
    await gererEchecCreation(supabase, c, erreur, maintenant);
    if (manuel) throw new ErreurCourse(messageErreur(erreur), 502);
    return null;
  }
}

const messageErreur = (e: unknown) => (e instanceof ErreurUber || e instanceof ErreurCourse ? e.message : "Erreur inattendue.");

async function gererEchecCreation(supabase: SupabaseClient, c: Commande & { gestionnaire_id: string }, erreur: unknown, maintenant: Date) {
  const texte = messageErreur(erreur).slice(0, 300);
  const definitif = erreur instanceof ErreurCourse || (erreur instanceof ErreurUber ? erreur.definitif : false);
  const tentatives = (c.uber_tentatives ?? 0) + 1;
  console.error("[uber-direct] Course non créée", { commande: c.id, code: erreur instanceof ErreurUber ? erreur.code : null, status: erreur instanceof ErreurUber ? erreur.status : null, tentatives });
  if (!definitif && tentatives <= ESSAIS_COURSE_MINUTES.length) {
    await supabase
      .from("restaurant_commandes")
      .update({ uber_statut: "erreur", uber_tentatives: tentatives, uber_erreur: texte, uber_prochain_essai_le: new Date(maintenant.getTime() + ESSAIS_COURSE_MINUTES[tentatives - 1] * 60_000).toISOString(), uber_maj_le: maintenant.toISOString() })
      .eq("id", c.id);
    return;
  }
  await supabase.from("restaurant_commandes").update({ uber_statut: "echec", uber_tentatives: tentatives, uber_erreur: texte, uber_prochain_essai_le: null, uber_maj_le: maintenant.toISOString() }).eq("id", c.id);
  await alerterRestaurant(supabase, c, `La course Uber n'a pas pu être commandée : ${texte.replace(/[.\s]+$/, "")}. Livrez la commande par un autre moyen ou recommandez la course depuis l'écran Commandes.`);
}

// Alerte immédiate (notification du tableau de bord) : la commande reste sur
// l'écran Commandes, en mode manuel.
async function alerterRestaurant(supabase: SupabaseClient, c: Pick<Commande, "id" | "numero" | "etablissement_id"> & { gestionnaire_id: string }, message: string) {
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: c.gestionnaire_id,
    type: "livraison_erreur",
    titre: `Livraison de la commande ${numeroCourt(c.numero)} à organiser`,
    message: message.slice(0, 500),
    lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
  });
  if (error) console.error("[uber-direct] Alerte non créée", { commande: c.id, code: error.code });
}

// --- Statuts --------------------------------------------------------------------------

const textePour = (c: Pick<Commande, "uber_tracking_url">) => (c.uber_tracking_url ? ` Suivez la livraison ici : ${c.uber_tracking_url}` : "");
const suiviCree = (c: Commande) => `Votre commande ${numeroCourt(c.numero)} sera livrée par un livreur Uber.${textePour(c)}`;

// Applique l'état d'une course renvoyé par Uber (création, webhook, relecture).
export async function appliquerLivraison(
  supabase: SupabaseClient,
  c: Commande & { gestionnaire_id: string; uber_annulee_par_restaurant?: boolean },
  compte: Pick<CompteUber, "id" | "mode_test" | "signature">,
  d: Record<string, unknown>,
  deps: DependancesCourses = {},
  creation = false
): Promise<Commande & { gestionnaire_id: string }> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const statut = (STATUTS_UBER as string[]).includes(String(d.status)) ? (d.status as StatutUber) : null;
  const actuel = creation ? null : c.uber_statut;
  const avance = statut && statutPlusRecent(actuel, statut);
  const devise = typeof d.currency === "string" ? d.currency.toUpperCase() : c.uber_devise;
  const maj: Record<string, unknown> = {
    uber_maj_le: maintenant.toISOString(),
    uber_prochaine_verif_le: new Date(maintenant.getTime() + (compte.signature ? 10 : 1) * 60_000).toISOString(),
  };
  if (avance) maj.uber_statut = statut;
  if (typeof d.tracking_url === "string" && /^https:\/\//.test(d.tracking_url)) maj.uber_tracking_url = d.tracking_url.slice(0, 500);
  if (typeof d.fee === "number" && (devise === "EUR" || devise === "XOF")) {
    maj.uber_frais = montantDepuisCentimes(d.fee, devise);
    maj.uber_devise = devise;
  }
  if (typeof d.live_mode === "boolean") maj.uber_mode_test = !d.live_mode;
  const livreur = livreurDepuis(d.courier);
  if (livreur) maj.uber_livreur = { ...livreur, vehicule: libelleVehicule(livreur.vehicule) };
  if (typeof d.pickup_eta === "string") maj.uber_retrait_eta = d.pickup_eta;
  if (typeof d.dropoff_eta === "string") maj.uber_livraison_eta = d.dropoff_eta;
  if (statut && STATUTS_UBER.includes(statut) && !STATUTS_EN_COURS.includes(statut)) maj.uber_prochaine_verif_le = null;

  // Statut de la commande : récupérée → « En livraison », livrée → « Terminée ».
  const dates: Record<string, string> = {};
  if (avance && (statut === "pickup_complete" || statut === "dropoff") && ["acceptee", "en_preparation", "prete"].includes(c.statut)) {
    maj.statut = "en_livraison";
    dates.en_livraison_le = maintenant.toISOString();
    if (!c.prete_le) dates.prete_le = maintenant.toISOString();
  }
  if (avance && statut === "delivered" && ["acceptee", "en_preparation", "prete", "en_livraison"].includes(c.statut)) {
    maj.statut = "terminee";
    dates.terminee_le = maintenant.toISOString();
    if (!c.en_livraison_le) dates.en_livraison_le = maintenant.toISOString();
  }
  const { data } = await supabase.from("restaurant_commandes").update({ ...maj, ...dates, updated_at: maintenant.toISOString() }).eq("id", c.id).select(COLONNES_COMMANDE).maybeSingle();
  const apres = { ...c, ...((data as Record<string, unknown> | null) ?? maj), gestionnaire_id: c.gestionnaire_id } as Commande & { gestionnaire_id: string };
  apres.uber_frais = apres.uber_frais == null ? null : Number(apres.uber_frais);
  apres.total = Number(apres.total);

  // Mode test constaté (live_mode) différent de celui déclaré : corrigé.
  if (typeof d.live_mode === "boolean" && compte.mode_test === d.live_mode) {
    await supabase.from("restaurant_uber_direct").update({ mode_test: !d.live_mode, updated_at: maintenant.toISOString() }).eq("id", compte.id);
  }
  if (!avance) return apres;

  if (maj.statut && apres.hubrise_order_id) await relayerStatutCaisse(supabase, apres, deps.caisse).catch(() => undefined);
  if (statut === "pickup") {
    const qui = apres.uber_livreur?.nom ? `${apres.uber_livreur.nom}, livreur Uber,` : "Un livreur Uber";
    await messageClientUber(supabase, apres, "uber_assigne", `${qui} va récupérer votre commande ${numeroCourt(apres.numero)}.${textePour(apres)}`, deps);
  } else if ((statut === "pickup_complete" || statut === "dropoff") && maj.statut === "en_livraison") {
    const { envoyerSuiviClient } = await import("../commandes");
    await envoyerSuiviClient(supabase, apres, "en_livraison", deps);
  } else if (statut === "delivered") {
    await messageClientUber(supabase, apres, "uber_livree", `Votre commande ${numeroCourt(apres.numero)} a été livrée. Bon appétit !`, deps);
  } else if ((statut === "canceled" || statut === "returned") && !c.uber_annulee_par_restaurant && !["terminee", "refusee", "annulee"].includes(apres.statut)) {
    const raison = typeof d.undeliverable_reason === "string" && d.undeliverable_reason ? ` (${d.undeliverable_reason.slice(0, 120)})` : "";
    await supabase.from("restaurant_commandes").update({ uber_erreur: statut === "canceled" ? `Course annulée par Uber${raison}.` : `Commande rapportée au restaurant${raison}.` }).eq("id", c.id);
    await alerterRestaurant(
      supabase,
      apres,
      statut === "canceled"
        ? `Uber a annulé la course${raison}. Livrez la commande par un autre moyen ou recommandez une course depuis l'écran Commandes.`
        : `Le livreur Uber n'a pas pu livrer et rapporte la commande${raison}. Contactez le client.`
    );
  }
  return apres;
}

// Message au client dans la fenêtre de 24 h (texte libre) ; hors fenêtre,
// rien n'est envoyé et la raison est gardée dans suivi_client. Ne lève jamais.
async function messageClientUber(supabase: SupabaseClient, c: Commande, cle: string, texte: string, deps: DependancesCourses) {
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
    const { envoyerTexteConversation } = await import("../commandes");
    await envoyerTexteConversation(supabase, conversation, texte, { restaurant: { commande_id: c.id, suivi: cle } }, deps);
    await enregistrer("session", null);
  } catch (erreur) {
    console.error("[uber-direct] Message au client non envoyé", { commande: c.id, cle, erreur: (erreur as Error)?.name });
    await enregistrer("aucun", "Envoi impossible").catch(() => undefined);
  }
}

// --- Annulation -----------------------------------------------------------------------

// Annule la course chez Uber (seulement avant la récupération, sinon Uber
// répond noncancelable_delivery). La commande reste : mode manuel.
export async function annulerCourseUber(supabase: SupabaseClient, gestionnaireId: string, commandeId: unknown, motif: "restaurant" | "commande_annulee", deps: DependancesCourses = {}) {
  if (typeof commandeId !== "string" || !UUID.test(commandeId)) throw new ErreurCourse("Commande invalide.");
  const c = await lireCommandeUber(supabase, commandeId);
  if (!c || c.gestionnaire_id !== gestionnaireId) throw new ErreurCourse("Commande introuvable.", 404);
  if (!c.uber_delivery_id || !c.uber_statut || !STATUTS_ANNULABLES.includes(c.uber_statut)) {
    if (c.uber_statut === "a_creer" || c.uber_statut === "erreur") {
      await supabase.from("restaurant_commandes").update({ uber_statut: null, uber_creation_prevue_le: null, uber_prochain_essai_le: null }).eq("id", c.id).in("uber_statut", ["a_creer", "erreur"]);
      return;
    }
    throw new ErreurCourse("Cette course ne peut plus être annulée : le livreur a déjà récupéré la commande.", 409);
  }
  const compte = await compteUber(supabase, c.etablissement_id, gestionnaireId);
  if (!compte) throw new ErreurCourse("Uber Direct n'est plus connecté : annulez la course depuis direct.uber.com.", 409);
  await supabase.from("restaurant_commandes").update({ uber_annulee_par_restaurant: true }).eq("id", c.id);
  try {
    const corps = { cancelation_reason: "other", additional_description: motif === "commande_annulee" ? "Commande annulée par le restaurant" : "Livraison organisée autrement par le restaurant" };
    const r = await avecJetonUber(supabase, compte, (jeton) => annulerLivraisonUber(jeton, compte.customer_id, c.uber_delivery_id!, corps, deps), deps);
    await appliquerLivraison(supabase, { ...c, uber_annulee_par_restaurant: true }, compte, { ...r, status: "canceled" }, deps);
    await supabase.from("restaurant_commandes").update({ uber_erreur: null }).eq("id", c.id);
    console.info("[uber-direct] Course annulée", { commande: c.id });
  } catch (erreur) {
    await supabase.from("restaurant_commandes").update({ uber_annulee_par_restaurant: false }).eq("id", c.id);
    throw new ErreurCourse(messageErreur(erreur), erreur instanceof ErreurUber && erreur.code === "noncancelable_delivery" ? 409 : 502);
  }
}

// --- Webhooks et tâches -----------------------------------------------------------------

// Événement event.delivery_status enregistré par la réception signée.
export async function traiterEvenementUber(supabase: SupabaseClient, evenement: { compte_fournisseur?: string | null; charge_utile: Record<string, unknown> | null }, deps: DependancesCourses = {}) {
  const corps = evenement.charge_utile ?? {};
  const data = (corps.data && typeof corps.data === "object" ? corps.data : {}) as Record<string, unknown>;
  const livraisonId = typeof corps.delivery_id === "string" ? corps.delivery_id : typeof data.id === "string" ? data.id : null;
  const etablissementId = evenement.compte_fournisseur ?? null;
  if (!livraisonId || !etablissementId) return "ignore";
  const { data: ligne } = await supabase.from("restaurant_commandes").select("id").eq("uber_delivery_id", livraisonId).eq("etablissement_id", etablissementId).maybeSingle();
  if (!ligne) return "inconnue";
  const c = await lireCommandeUber(supabase, (ligne as { id: string }).id);
  if (!c) return "inconnue";
  const compte = await compteUber(supabase, etablissementId, c.gestionnaire_id);
  if (!compte) return "sans_compte";
  if (typeof corps.customer_id === "string" && corps.customer_id !== compte.customer_id) {
    console.error("[uber-direct] Webhook d'une autre organisation ignoré", { commande: c.id });
    return "ignore";
  }
  await appliquerLivraison(supabase, c, compte, { ...data, status: data.status ?? corps.status }, deps);
  return "applique";
}

// Job /api/restaurant/taches : courses à créer à l'heure prévue ou à
// réessayer, courses en cours relues (filet de sécurité si un webhook manque
// ou si la clé de signature n'est pas configurée).
export async function traiterCoursesUber(supabase: SupabaseClient, deps: DependancesCourses = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const iso = maintenant.toISOString();
  const bilan = { creees: 0, verifiees: 0 };

  // Réservation restée bloquée (traitement interrompu) : nouvel essai.
  await supabase.from("restaurant_commandes").update({ uber_statut: "erreur", uber_prochain_essai_le: iso }).eq("uber_statut", "creation").lt("uber_maj_le", new Date(maintenant.getTime() - 5 * 60_000).toISOString());

  const { data: aCreer } = await supabase
    .from("restaurant_commandes")
    .select("id, gestionnaire_id")
    .or(`and(uber_statut.eq.a_creer,uber_creation_prevue_le.lte.${iso}),and(uber_statut.eq.erreur,uber_prochain_essai_le.lte.${iso})`)
    .limit(20);
  for (const l of (aCreer ?? []) as { id: string; gestionnaire_id: string }[]) {
    if (await creerCourseUber(supabase, l.gestionnaire_id, l.id, deps)) bilan.creees++;
  }

  const { data: enCours } = await supabase
    .from("restaurant_commandes")
    .select("id")
    .in("uber_statut", STATUTS_EN_COURS)
    .or(`uber_prochaine_verif_le.is.null,uber_prochaine_verif_le.lte.${iso}`)
    .limit(30);
  for (const l of (enCours ?? []) as { id: string }[]) {
    const c = await lireCommandeUber(supabase, l.id);
    if (!c?.uber_delivery_id) continue;
    const compte = await compteUber(supabase, c.etablissement_id, c.gestionnaire_id);
    if (!compte) {
      await supabase.from("restaurant_commandes").update({ uber_prochaine_verif_le: null }).eq("id", c.id);
      continue;
    }
    try {
      const d = await avecJetonUber(supabase, compte, (jeton) => lireLivraisonUber(jeton, compte.customer_id, c.uber_delivery_id!, deps), deps);
      await appliquerLivraison(supabase, c, compte, d, deps);
      bilan.verifiees++;
    } catch (erreur) {
      console.error("[uber-direct] Relecture de la course impossible", { commande: c.id, code: erreur instanceof ErreurUber ? erreur.code : null });
      await supabase.from("restaurant_commandes").update({ uber_prochaine_verif_le: new Date(maintenant.getTime() + 5 * 60_000).toISOString() }).eq("id", c.id);
    }
  }
  return bilan;
}
