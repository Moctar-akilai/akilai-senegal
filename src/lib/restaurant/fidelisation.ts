// ============================================================================
// Module Restaurant, R4 : fidélisation (serveur).
//  * demande d'avis Google après la commande (job /api/restaurant/taches) ;
//  * clic suivi par /api/restaurant/avis/[jeton] (redirection vers le lien
//    d'avis de l'établissement) ;
//  * segments automatiques (segments dynamiques existants, repérés par
//    `segments_contacts.automatique`) ;
//  * relance « Ça fait longtemps ! » : brouillon de campagne prérempli, qui
//    suit ensuite le parcours habituel (récapitulatif, coût, test, confirmation) ;
//  * commande issue d'une relance (campagne reçue dans les 7 jours).
// ============================================================================

import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireConversation } from "@/lib/canaux/conversations";
import { estDansFenetre24h } from "@/lib/whatsapp/envoi";
import { variablesDuCorps } from "@/lib/whatsapp/modeles-commun";
import { urlApplication } from "@/lib/url-application";
import { enregistrerBrouillon, ErreurCampagne } from "@/lib/campagnes/campagnes";
import { lireFuseauEtablissement } from "./fuseau-etablissement";
import { utcVersLocal } from "@/lib/fuseau";
import { lireExperience, codeExpire, LIMITES_EXPERIENCE, type CodePromo, type TypeMontant } from "./experience-commun";
import { envoyerModeleRestaurant, envoyerTexteConversation, type DependancesSuivi } from "./commandes";
import { lireReglagesLivraison, numeroCourt } from "./commandes-commun";
import { texteMessageSuivi } from "./suivi-messages-commun";
import { assurerModeles, definitionFidelisation } from "./modeles-suivi";
import {
  avisDu,
  codeRelance,
  FENETRE_REPONSE_RECEPTION_MS,
  lienAvisPermis,
  motifSansReception,
  receptionDue,
  signaleProbleme,
  STATUTS_RECEPTION_SANS_TERMINEE,
  codeSegmentAutomatique,
  CRITERES_RESTAURANT,
  filtresAutomatiques,
  JOURS_ATTRIBUTION_RELANCE,
  LIBELLE_CRITERE,
  lireFidelisation,
  modeleAvis,
  modeleRelance,
  motifSansAvis,
  texteDemandeAvis,
  texteOffreRelance,
  validerFidelisation,
  type CritereRestaurant,
} from "./fidelisation-commun";
import type { Devise } from "./menu-commun";

export class ErreurFidelisation extends Error {
  constructor(
    message: string,
    public statut = 400
  ) {
    super(message);
    this.name = "ErreurFidelisation";
  }
}

type EtabFidelite = { id: string; gestionnaire_id: string; nom: string; devise: Devise; experience: unknown; fidelisation: unknown; channel_account_id: string | null; livraison?: unknown };
const COLONNES_ETAB = "id, gestionnaire_id, nom, devise, experience, fidelisation, channel_account_id, livraison";

async function lireEtab(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<EtabFidelite> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new ErreurFidelisation("Établissement introuvable.", 404);
  const { data } = await supabase.from("restaurant_etablissements").select(COLONNES_ETAB).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurFidelisation("Établissement introuvable.", 404);
  const e = data as EtabFidelite;
  return { ...e, devise: e.devise === "EUR" ? "EUR" : "XOF" };
}

export const lienAvisSuivi = (jeton: string) => `${urlApplication()}/api/restaurant/avis/${jeton}`;

// --- Réglages -------------------------------------------------------------------------

export async function enregistrerFidelisation(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await lireEtab(supabase, gestionnaireId, body.etablissement_id);
  const f = validerFidelisation(body.fidelisation, e.devise);
  if (typeof f === "string") throw new ErreurFidelisation(f);
  const { error } = await supabase.from("restaurant_etablissements").update({ fidelisation: f }).eq("id", e.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurFidelisation("Enregistrement impossible.", 500);
  await assurerSegmentsRestaurant(supabase, gestionnaireId);
  return { etablissement: e, fidelisation: f };
}

// --- Segments automatiques --------------------------------------------------------------

// Quatre segments dynamiques par établissement, créés ou mis à jour (nom,
// seuils). Leur contenu est recalculé à chaque usage (aperçu, campagne,
// chaque envoi) : il est donc toujours à jour.
export async function assurerSegmentsRestaurant(supabase: SupabaseClient, gestionnaireId: string): Promise<Record<string, Record<CritereRestaurant, string>>> {
  const [{ data: etabs }, { data: existants }] = await Promise.all([
    supabase.from("restaurant_etablissements").select("id, nom, devise, fidelisation").eq("gestionnaire_id", gestionnaireId).eq("metier", "restaurant").order("position").limit(10),
    supabase.from("segments_contacts").select("id, automatique, nom, filtres, description").eq("gestionnaire_id", gestionnaireId).not("automatique", "is", null).limit(200),
  ]);
  const parCode = new Map(((existants ?? []) as { id: string; automatique: string; nom: string; filtres: unknown; description: string | null }[]).map((s) => [s.automatique, s]));
  const ids: Record<string, Record<CritereRestaurant, string>> = {};
  const maintenant = new Date().toISOString();
  for (const e of (etabs ?? []) as { id: string; nom: string; devise: string; fidelisation: unknown }[]) {
    const devise: Devise = e.devise === "EUR" ? "EUR" : "XOF";
    const filtres = filtresAutomatiques(e.id, lireFidelisation(e.fidelisation), devise);
    ids[e.id] = {} as Record<CritereRestaurant, string>;
    for (const critere of CRITERES_RESTAURANT) {
      const code = codeSegmentAutomatique(critere, e.id);
      const f = filtres[critere];
      const libelle = LIBELLE_CRITERE[critere];
      const ligne = {
        nom: `${e.nom} · ${libelle.titre}`.slice(0, 80),
        description: `Segment automatique du module Restaurant : ${libelle.description(f).toLowerCase()}.`.slice(0, 500),
        type: "dynamique",
        filtres: { restaurant: f },
      };
      const actuel = parCode.get(code);
      if (actuel) {
        ids[e.id][critere] = actuel.id;
        if (actuel.nom !== ligne.nom || actuel.description !== ligne.description || JSON.stringify(actuel.filtres) !== JSON.stringify(ligne.filtres)) {
          await supabase.from("segments_contacts").update({ ...ligne, updated_at: maintenant }).eq("id", actuel.id).eq("gestionnaire_id", gestionnaireId);
        }
      } else {
        const { data } = await supabase.from("segments_contacts").insert({ ...ligne, gestionnaire_id: gestionnaireId, automatique: code }).select("id").single();
        if (data) ids[e.id][critere] = (data as { id: string }).id;
      }
    }
  }
  return ids;
}

// Comptes dont le module Restaurant est actif : segments créés par la reprise.
export async function assurerSegmentsTous(supabase: SupabaseClient) {
  const { data } = await supabase.from("parametres_compte").select("gestionnaire_id").contains("modules_actifs", ["restaurant"]).limit(200);
  for (const c of (data ?? []) as { gestionnaire_id: string }[]) {
    await assurerSegmentsRestaurant(supabase, c.gestionnaire_id).catch((erreur) => console.error("[restaurant] Segments automatiques impossibles", { erreur: (erreur as Error)?.name }));
  }
}

// --- Demande d'avis Google ---------------------------------------------------------------

type CommandeATraiter = {
  id: string;
  gestionnaire_id: string;
  etablissement_id: string;
  numero: number;
  conversation_id: string | null;
  contact_id: string | null;
  statut: string;
  mode: string;
  created_at: string;
  terminee_le: string | null;
  reclamation_le: string | null;
  paiement_statut: string | null;
  pret_estime_le: string | null;
  livraison_arrivee_eta: string | null;
};

const COLONNES_COMMANDE_AVIS =
  "id, gestionnaire_id, etablissement_id, numero, conversation_id, contact_id, statut, mode, created_at, terminee_le, reclamation_le, paiement_statut, pret_estime_le, livraison_arrivee_eta, demonstration";

// Job /api/restaurant/taches : message de bonne réception (s'il est activé)
// ou, sinon, demande d'avis seule (R4).
export async function traiterAvis(supabase: SupabaseClient, deps: DependancesSuivi = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan = { envoyes: 0, ignores: 0, echecs: 0, receptions: 0 };
  const depuis = new Date(maintenant.getTime() - 3 * 86_400_000).toISOString();
  const [{ data: terminees }, { data: enCours }] = await Promise.all([
    supabase
      .from("restaurant_commandes")
      .select(COLONNES_COMMANDE_AVIS)
      .eq("metier", "restaurant")
      .eq("statut", "terminee")
      .gte("terminee_le", depuis)
      .lte("terminee_le", new Date(maintenant.getTime() - 10 * 60_000).toISOString())
      .order("terminee_le")
      .limit(100),
    // Commandes jamais passées en terminée : message après l'heure d'arrivée
    // estimée (bonne réception seulement).
    supabase
      .from("restaurant_commandes")
      .select(COLONNES_COMMANDE_AVIS)
      .eq("metier", "restaurant")
      .in("statut", STATUTS_RECEPTION_SANS_TERMINEE)
      .gte("created_at", depuis)
      .order("created_at")
      .limit(100),
  ]);
  const commandes = [...((terminees ?? []) as CommandeATraiter[]), ...((enCours ?? []) as CommandeATraiter[])];
  if (!commandes.length) return bilan;
  const { data: deja } = await supabase.from("restaurant_avis").select("commande_id").in("commande_id", commandes.map((c) => c.id));
  const traitees = new Set(((deja ?? []) as { commande_id: string }[]).map((a) => a.commande_id));
  const etabs = new Map<string, EtabFidelite>();
  for (const c of commandes) {
    // Démonstration (migration 081) : ni avis Google ni bonne réception.
    if (traitees.has(c.id) || (c as { demonstration?: boolean }).demonstration === true) continue;
    if (!etabs.has(c.etablissement_id)) {
      const { data: e } = await supabase.from("restaurant_etablissements").select(COLONNES_ETAB).eq("id", c.etablissement_id).maybeSingle();
      if (e) etabs.set(c.etablissement_id, e as EtabFidelite);
    }
    const etab = etabs.get(c.etablissement_id);
    if (!etab) continue;
    const fid = lireFidelisation(etab.fidelisation);
    if (fid.reception.actif) {
      if (!receptionDue(c, fid.reception, lireReglagesLivraison(etab.livraison).delai_minutes, maintenant)) continue;
      const r = await envoyerReception(supabase, c, etab, maintenant, deps);
      if (r === "envoye") bilan.receptions++;
      else if (r !== "deja") bilan[r === "ignore" ? "ignores" : "echecs"]++;
      continue;
    }
    if (c.statut !== "terminee" || !fid.avis.actif || !avisDu(c, fid.avis, maintenant)) continue;
    const r = await demanderAvis(supabase, c, etab, maintenant, deps);
    bilan[r === "envoye" ? "envoyes" : r === "ignore" ? "ignores" : "echecs"]++;
  }
  return bilan;
}

async function dernierAvisContact(supabase: SupabaseClient, c: CommandeATraiter) {
  if (!c.contact_id) return null;
  const { data } = await supabase
    .from("restaurant_avis")
    .select("envoye_le")
    .eq("gestionnaire_id", c.gestionnaire_id)
    .eq("contact_id", c.contact_id)
    .eq("statut", "envoye")
    .not("jeton", "is", null)
    .order("envoye_le", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { envoye_le: string | null } | null)?.envoye_le ?? null;
}

// Message de bonne réception : un seul par commande (ligne réservée avant
// l'envoi), identique pour tous, au ton de l'établissement, avec le lien
// d'avis suivi s'il est configuré et qu'aucun avis n'a été demandé à ce
// client depuis 30 jours. Hors fenêtre de 24 h : le modèle d'avis R4 s'il
// est permis, sinon rien (aucun modèle sans lien).
export async function envoyerReception(supabase: SupabaseClient, c: CommandeATraiter, etab: EtabFidelite, maintenant: Date, deps: DependancesSuivi = {}): Promise<"envoye" | "ignore" | "echec" | "deja"> {
  const fid = lireFidelisation(etab.fidelisation);
  const base = { gestionnaire_id: c.gestionnaire_id, etablissement_id: c.etablissement_id, commande_id: c.id, contact_id: c.contact_id, nature: "reception", conversation_id: c.conversation_id };
  const ignorer = async (motif: string) => {
    const { error } = await supabase.from("restaurant_avis").insert({ ...base, statut: "ignore", motif });
    return error ? "deja" : "ignore";
  };
  const motif = motifSansReception(c, { transfertApresCommande: await transfertApres(supabase, c) });
  if (motif) return ignorer(motif);
  if (!c.conversation_id) return ignorer("Conversation introuvable");
  const avecLien = fid.avis.actif && lienAvisPermis(fid.avis, await dernierAvisContact(supabase, c), maintenant);
  const jeton = avecLien ? randomBytes(18).toString("base64url") : null;
  const { data: reserve, error } = await supabase.from("restaurant_avis").insert({ ...base, statut: "echec", motif: "Envoi en cours", jeton }).select("id").single();
  if (error || !reserve) return "deja";
  const id = (reserve as { id: string }).id;
  const terminer = async (statut: "envoye" | "echec" | "ignore", motifFinal: string | null, moyen: "session" | "modele" | null, garderJeton = true) => {
    await supabase
      .from("restaurant_avis")
      .update({ statut, motif: motifFinal, moyen, envoye_le: statut === "envoye" ? maintenant.toISOString() : null, ...(garderJeton ? {} : { jeton: null }) })
      .eq("id", id);
    return statut;
  };
  try {
    const conversation = await lireConversation(supabase, c.conversation_id);
    const experience = lireExperience(etab.experience);
    const tutoiement = experience.ton !== "vouvoiement";
    const lien = jeton ? lienAvisSuivi(jeton) : null;
    const metadonnees = { restaurant: { commande_id: c.id, reception: true, avis: !!lien } };
    if (estDansFenetre24h(conversation.dernier_entrant_le, maintenant)) {
      const texte = texteMessageSuivi(
        "reception",
        { numero: numeroCourt(c.numero), mode: (c.mode as "sur_place" | "a_emporter" | "livraison") ?? "a_emporter", heure: null, lienAvis: lien },
        { tutoiement, perso: experience.messages }
      );
      await envoyerTexteConversation(supabase, conversation, texte, metadonnees, deps);
      return terminer("envoye", null, "session");
    }
    if (!lien) return terminer("ignore", "Client hors de la fenêtre de 24 h (pas de modèle sans lien d'avis)", null, false);
    const { data: contact } = await supabase.from("contacts").select("telephone").eq("id", conversation.contact_id).maybeSingle();
    const valeursAvis: Record<string, string> = { numero: numeroCourt(c.numero), restaurant: etab.nom, lien_avis: lien };
    const r = await envoyerModeleRestaurant(
      supabase,
      {
        conversation,
        telephone: (contact as { telephone: string | null } | null)?.telephone ?? null,
        noms: [modeleAvis(tutoiement).nom],
        valeurs: (modele) => {
          const v: Record<string, string> = {};
          for (const n of variablesDuCorps(modele.corps)) {
            if (!valeursAvis[n]) return null;
            v[n] = valeursAvis[n];
          }
          return v;
        },
        reference: `${c.id}:avis`,
        motif: `Demande d'avis ${numeroCourt(c.numero)}`,
        motifRemboursement: "Demande d'avis non envoyée : crédits rendus",
        metadonnees,
      },
      deps
    );
    return r.ok ? terminer("envoye", null, "modele") : terminer("echec", r.raison.slice(0, 200), null);
  } catch (erreur) {
    console.error("[restaurant] Message de bonne réception non envoyé", { commande: c.id, erreur: (erreur as Error)?.name });
    return terminer("echec", "Envoi impossible", null);
  }
}

// Réponse du client au message de bonne réception (48 h) : un problème
// signalé marque la commande « Réclamation » et transfère la conversation à
// l'équipe. Renvoie le numéro de la commande si c'est le cas.
export async function lireReponseReception(
  supabase: SupabaseClient,
  entree: { gestionnaireId: string; conversationId: string; texte: string | null; maintenant: Date }
): Promise<{ commandeId: string; numero: string; tutoiement: boolean } | null> {
  const { data } = await supabase
    .from("restaurant_avis")
    .select("id, commande_id")
    .eq("gestionnaire_id", entree.gestionnaireId)
    .eq("conversation_id", entree.conversationId)
    .eq("nature", "reception")
    .eq("statut", "envoye")
    .is("reponse_le", null)
    .gte("envoye_le", new Date(entree.maintenant.getTime() - FENETRE_REPONSE_RECEPTION_MS).toISOString())
    .order("envoye_le", { ascending: false })
    .limit(1)
    .maybeSingle();
  const a = data as { id: string; commande_id: string } | null;
  if (!a) return null;
  const probleme = signaleProbleme(entree.texte);
  await supabase.from("restaurant_avis").update({ reponse_le: entree.maintenant.toISOString(), probleme_signale: probleme }).eq("id", a.id);
  if (!probleme) return null;
  // Commande marquée « Réclamation » (bloque la demande d'avis) ; la suite
  // (équipe, mode mixte, geste) est décidée par reclamations.ts.
  const { data: commande } = await supabase
    .from("restaurant_commandes")
    .update({ reclamation_le: entree.maintenant.toISOString() })
    .eq("id", a.commande_id)
    .eq("gestionnaire_id", entree.gestionnaireId)
    .is("reclamation_le", null)
    .select("numero, etablissement_id")
    .maybeSingle();
  const c = commande as { numero: number; etablissement_id: string } | null;
  if (!c) return null;
  console.info("[restaurant] Réclamation après le message de bonne réception", { commande: a.commande_id });
  const { data: e } = await supabase.from("restaurant_etablissements").select("experience").eq("id", c.etablissement_id).maybeSingle();
  return { commandeId: a.commande_id, numero: numeroCourt(c.numero), tutoiement: lireExperience((e as { experience?: unknown } | null)?.experience).ton !== "vouvoiement" };
}

async function transfertApres(supabase: SupabaseClient, c: CommandeATraiter) {
  if (!c.conversation_id) return false;
  const [{ data: conv }, { count }] = await Promise.all([
    supabase.from("conversations").select("ia_pause_raison, ia_pause_le").eq("id", c.conversation_id).maybeSingle(),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("gestionnaire_id", c.gestionnaire_id)
      .eq("type", "transfert_humain")
      .eq("lien", `/dashboard/messages?c=${c.conversation_id}`)
      .gte("created_at", c.created_at),
  ]);
  const v = conv as { ia_pause_raison: string | null; ia_pause_le: string | null } | null;
  return (count ?? 0) > 0 || (v?.ia_pause_raison === "transfert_outil" && !!v.ia_pause_le && v.ia_pause_le >= c.created_at);
}

// Une demande pour une commande, jamais deux : la ligne restaurant_avis est
// réservée (commande_id unique) avant l'envoi.
export async function demanderAvis(supabase: SupabaseClient, c: CommandeATraiter, etab: EtabFidelite, maintenant: Date, deps: DependancesSuivi = {}): Promise<"envoye" | "ignore" | "echec" | "deja"> {
  const reglages = lireFidelisation(etab.fidelisation).avis;
  const ignorer = async (motif: string) => {
    const { error } = await supabase.from("restaurant_avis").insert({ gestionnaire_id: c.gestionnaire_id, etablissement_id: c.etablissement_id, commande_id: c.id, contact_id: c.contact_id, statut: "ignore", motif });
    return error ? "deja" : "ignore";
  };
  let dernier: string | null = null;
  if (c.contact_id) {
    const { data } = await supabase
      .from("restaurant_avis")
      .select("envoye_le")
      .eq("gestionnaire_id", c.gestionnaire_id)
      .eq("contact_id", c.contact_id)
      .eq("statut", "envoye")
      .order("envoye_le", { ascending: false })
      .limit(1)
      .maybeSingle();
    dernier = (data as { envoye_le: string | null } | null)?.envoye_le ?? null;
  }
  const motif = motifSansAvis(c, { reglages, dernierAvisContact: dernier, transfertApresCommande: await transfertApres(supabase, c), maintenant });
  if (motif) return ignorer(motif);
  if (!c.conversation_id) return ignorer("Conversation introuvable");

  const jeton = randomBytes(18).toString("base64url");
  const { data: reserve, error } = await supabase
    .from("restaurant_avis")
    .insert({ gestionnaire_id: c.gestionnaire_id, etablissement_id: c.etablissement_id, commande_id: c.id, contact_id: c.contact_id, statut: "echec", motif: "Envoi en cours", jeton })
    .select("id")
    .single();
  if (error || !reserve) return "deja";
  const id = (reserve as { id: string }).id;
  const terminer = async (statut: "envoye" | "echec", motifFinal: string | null, moyen: "session" | "modele" | null) => {
    await supabase.from("restaurant_avis").update({ statut, motif: motifFinal, moyen, envoye_le: statut === "envoye" ? maintenant.toISOString() : null }).eq("id", id);
    return statut;
  };
  try {
    const conversation = await lireConversation(supabase, c.conversation_id);
    const tutoiement = lireExperience(etab.experience).ton !== "vouvoiement";
    const lien = lienAvisSuivi(jeton);
    const metadonnees = { restaurant: { commande_id: c.id, avis: true } };
    if (estDansFenetre24h(conversation.dernier_entrant_le, maintenant)) {
      await envoyerTexteConversation(supabase, conversation, texteDemandeAvis(etab.nom, lien, tutoiement), metadonnees, deps);
      return terminer("envoye", null, "session");
    }
    const { data: contact } = await supabase.from("contacts").select("telephone").eq("id", conversation.contact_id).maybeSingle();
    const valeursAvis: Record<string, string> = { numero: numeroCourt(c.numero), restaurant: etab.nom, lien_avis: lien };
    const r = await envoyerModeleRestaurant(
      supabase,
      {
        conversation,
        telephone: (contact as { telephone: string | null } | null)?.telephone ?? null,
        noms: [modeleAvis(tutoiement).nom],
        valeurs: (modele) => {
          const v: Record<string, string> = {};
          for (const n of variablesDuCorps(modele.corps)) {
            if (!valeursAvis[n]) return null;
            v[n] = valeursAvis[n];
          }
          return v;
        },
        reference: `${c.id}:avis`,
        motif: `Demande d'avis ${numeroCourt(c.numero)}`,
        motifRemboursement: "Demande d'avis non envoyée : crédits rendus",
        metadonnees,
      },
      deps
    );
    return r.ok ? terminer("envoye", null, "modele") : terminer("echec", r.raison.slice(0, 200), null);
  } catch (erreur) {
    console.error("[restaurant] Demande d'avis non envoyée", { commande: c.id, erreur: (erreur as Error)?.name });
    return terminer("echec", "Envoi impossible", null);
  }
}

// Clic sur le lien suivi : compté, puis redirection vers le lien d'avis
// actuel de l'établissement (null : jeton inconnu ou lien retiré).
export async function enregistrerClicAvis(supabase: SupabaseClient, jeton: string, maintenant = new Date()): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(jeton)) return null;
  const { data } = await supabase.from("restaurant_avis").select("id, etablissement_id, clic_le, nb_clics").eq("jeton", jeton).maybeSingle();
  const a = data as { id: string; etablissement_id: string; clic_le: string | null; nb_clics: number } | null;
  if (!a) return null;
  const { data: e } = await supabase.from("restaurant_etablissements").select("fidelisation").eq("id", a.etablissement_id).maybeSingle();
  const lien = lireFidelisation((e as { fidelisation: unknown } | null)?.fidelisation).avis.lien;
  await supabase
    .from("restaurant_avis")
    .update({ nb_clics: Math.min((a.nb_clics ?? 0) + 1, 1_000_000), ...(a.clic_le ? {} : { clic_le: maintenant.toISOString() }) })
    .eq("id", a.id);
  return lien;
}

// --- Réclamation ----------------------------------------------------------------------------

export async function signalerReclamation(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  if (typeof body.id !== "string") throw new ErreurFidelisation("Requête invalide.");
  const valeur = body.reclamation === false ? null : new Date().toISOString();
  const { data, error } = await supabase.from("restaurant_commandes").update({ reclamation_le: valeur }).eq("id", body.id).eq("gestionnaire_id", gestionnaireId).select("id");
  if (error) throw new ErreurFidelisation("Enregistrement impossible.", 500);
  if (!data?.length) throw new ErreurFidelisation("Commande introuvable.", 404);
}

// --- Relance « Ça fait longtemps ! » -------------------------------------------------------

export type ResultatRelance =
  | { etat: "brouillon"; campagneId: string; code: string | null }
  | { etat: "modele_soumis"; modele: string }
  | { etat: "modele_en_attente"; modele: string; statut: string };

// Prépare la relance des clients inactifs d'un établissement : modèle
// marketing (créé et soumis à Meta s'il manque), code promo facultatif à
// usage unique et à durée limitée, puis brouillon de campagne vers le
// segment « clients inactifs ». Le client passe ensuite par le parcours des
// campagnes : récapitulatif (exclus sans accord ou STOP), coût en crédits,
// test obligatoire, confirmation.
export async function preparerRelance(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, maintenant = new Date()): Promise<ResultatRelance> {
  const e = await lireEtab(supabase, gestionnaireId, body.etablissement_id);
  if (!e.channel_account_id) throw new ErreurFidelisation("Choisissez d'abord le numéro WhatsApp des commandes de cet établissement (Réglages → Commandes).", 409);
  const exp = lireExperience(e.experience);
  const tutoiement = exp.ton !== "vouvoiement";
  const def = modeleRelance(tutoiement);

  const { data: modele } = await supabase
    .from("modeles_whatsapp")
    .select("id, statut")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("channel_account_id", e.channel_account_id)
    .eq("nom", def.nom)
    .maybeSingle();
  if (!modele) {
    await assurerModeles(supabase, { gestionnaireId, channelAccountId: e.channel_account_id }, [definitionFidelisation(def)]);
    return { etat: "modele_soumis", modele: def.nom };
  }
  const m = modele as { id: string; statut: string };
  if (m.statut !== "approuve") return { etat: "modele_en_attente", modele: def.nom, statut: m.statut };

  // Offre facultative : code à usage unique, valable N jours.
  const offre = body.offre && typeof body.offre === "object" ? (body.offre as Record<string, unknown>) : null;
  let code: CodePromo | null = null;
  let dateFin = "";
  if (offre) {
    const type: TypeMontant = offre.type === "montant" ? "montant" : "pourcentage";
    const valeur = Number(String(offre.valeur ?? "").replace(",", "."));
    const jours = Number(offre.jours ?? 14);
    if (!Number.isFinite(valeur) || valeur <= 0 || (type === "pourcentage" && valeur > LIMITES_EXPERIENCE.pourcentage)) throw new ErreurFidelisation("Offre : remise invalide.");
    if (!Number.isInteger(jours) || jours < 1 || jours > 60) throw new ErreurFidelisation("Offre : durée entre 1 et 60 jours.");
    const fuseau = await lireFuseauEtablissement(supabase, gestionnaireId, e.id);
    const fin = new Date(maintenant.getTime() + jours * 86_400_000);
    const codes = exp.offres.codes.filter((c) => !(c.relance && codeExpire(c, maintenant)));
    if (codes.length >= LIMITES_EXPERIENCE.codes) throw new ErreurFidelisation(`${LIMITES_EXPERIENCE.codes} codes promo au plus : supprimez-en un dans Réglages → Expérience.`, 409);
    let nouveau = codeRelance();
    while (codes.some((c) => c.code === nouveau)) nouveau = codeRelance();
    code = { code: nouveau, type, valeur: e.devise === "XOF" && type === "montant" ? Math.round(valeur) : Math.round(valeur * 100) / 100, minimum: 0, actif: true, usage_unique: true, expire_le: fin.toISOString(), relance: true };
    const experience = { ...exp, offres: { ...exp.offres, codes: [...codes, code] } };
    const { error } = await supabase.from("restaurant_etablissements").update({ experience }).eq("id", e.id).eq("gestionnaire_id", gestionnaireId);
    if (error) throw new ErreurFidelisation("Création du code promo impossible.", 500);
    const local = utcVersLocal(fin, fuseau).date;
    dateFin = `${local.slice(8, 10)}/${local.slice(5, 7)}`;
  }

  const segments = await assurerSegmentsRestaurant(supabase, gestionnaireId);
  const segmentId = segments[e.id]?.inactifs;
  if (!segmentId) throw new ErreurFidelisation("Segment des clients inactifs introuvable.", 500);
  const texteOffre = texteOffreRelance(
    code ? { code: code.code, type: code.type, valeur: code.valeur, expireLe: code.expire_le ?? "" } : null,
    e.devise,
    tutoiement,
    dateFin
  );
  try {
    const campagneId = await enregistrerBrouillon(
      supabase,
      gestionnaireId,
      {
        nom: `Ça fait longtemps ! · ${e.nom}`.slice(0, 120),
        channelAccountId: e.channel_account_id,
        modeleId: m.id,
        segmentId,
        variables: {
          prenom: { champ: "prenom", defaut: def.defautPrenom ?? "à vous" },
          restaurant: { champ: "texte", texte: e.nom },
          offre: { champ: "texte", texte: texteOffre },
        },
        immediat: true,
      },
      maintenant
    );
    await supabase.from("campagnes").update({ origine: "relance_restaurant", etablissement_id: e.id }).eq("id", campagneId).eq("gestionnaire_id", gestionnaireId);
    return { etat: "brouillon", campagneId, code: code?.code ?? null };
  } catch (erreur) {
    if (erreur instanceof ErreurCampagne) throw new ErreurFidelisation(erreur.message, erreur.statut);
    throw erreur;
  }
}

// --- Commande issue d'une relance ------------------------------------------------------------

// Relance reçue dans les 7 jours, depuis le même établissement : la commande
// est rattachée à la campagne. Ne lève jamais.
export async function attribuerRelance(supabase: SupabaseClient, c: { id: string; gestionnaire_id: string; etablissement_id: string; contact_id: string | null }, maintenant = new Date()) {
  try {
    if (!c.contact_id) return null;
    const { data: envois } = await supabase
      .from("envois_campagne")
      .select("campagne_id, envoye_le, statut")
      .eq("gestionnaire_id", c.gestionnaire_id)
      .eq("contact_id", c.contact_id)
      .not("envoye_le", "is", null)
      .gte("envoye_le", new Date(maintenant.getTime() - JOURS_ATTRIBUTION_RELANCE * 86_400_000).toISOString())
      .order("envoye_le", { ascending: false })
      .limit(10);
    const liste = ((envois ?? []) as { campagne_id: string; statut: string }[]).filter((x) => x.statut !== "echec");
    if (!liste.length) return null;
    const { data: campagnes } = await supabase
      .from("campagnes")
      .select("id")
      .eq("gestionnaire_id", c.gestionnaire_id)
      .eq("origine", "relance_restaurant")
      .eq("etablissement_id", c.etablissement_id)
      .in("id", [...new Set(liste.map((x) => x.campagne_id))]);
    const ids = new Set(((campagnes ?? []) as { id: string }[]).map((x) => x.id));
    const campagne = liste.find((x) => ids.has(x.campagne_id))?.campagne_id;
    if (!campagne) return null;
    await supabase.from("restaurant_commandes").update({ campagne_id: campagne }).eq("id", c.id).eq("gestionnaire_id", c.gestionnaire_id);
    return campagne;
  } catch (erreur) {
    console.error("[restaurant] Relance non rattachée", { commande: c.id, erreur: (erreur as Error)?.name });
    return null;
  }
}

export type DerniereCommande = { id: string; numero: number; articles: unknown; mode: string; adresse: unknown; table_nom: string | null };

// Dernière commande valide du contact dans l'établissement (bouton
// « Recommander pareil » de la relance, commande habituelle proposée dans la
// conversation). depuis : dernière demande « oublie mes informations » du
// contact (contacts.memoire.oubli_le) : les commandes antérieures restent pour
// l'entreprise mais ne servent plus de commande habituelle.
export async function derniereCommandeValide(supabase: SupabaseClient, gestionnaireId: string, contactId: string, etablissementId: string, depuis?: string | null): Promise<DerniereCommande | null> {
  let q = supabase
    .from("restaurant_commandes")
    .select("id, numero, articles, mode, adresse, table_nom")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .eq("etablissement_id", etablissementId)
    .in("statut", ["acceptee", "en_preparation", "prete", "en_livraison", "terminee"]);
  if (depuis) q = q.gt("created_at", depuis);
  const { data } = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data as DerniereCommande | null) ?? null;
}

// Dernières commandes valides du contact (10 au plus), pour la liste « Une de
// tes dernières commandes ? » (les doublons sont fusionnés ensuite par
// commandesDistinctes).
export async function dernieresCommandesValides(supabase: SupabaseClient, gestionnaireId: string, contactId: string, etablissementId: string, depuis?: string | null): Promise<DerniereCommande[]> {
  let q = supabase
    .from("restaurant_commandes")
    .select("id, numero, articles, mode, adresse, table_nom")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .eq("etablissement_id", etablissementId)
    .in("statut", ["acceptee", "en_preparation", "prete", "en_livraison", "terminee"]);
  if (depuis) q = q.gt("created_at", depuis);
  const { data } = await q.order("created_at", { ascending: false }).limit(10);
  return (data ?? []) as DerniereCommande[];
}
