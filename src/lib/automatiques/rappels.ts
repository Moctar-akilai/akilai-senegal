import type { SupabaseClient } from "@supabase/supabase-js";
import { categorieEffective, COLONNES_MODELE, type Modele } from "@/lib/whatsapp/modeles";
import { enregistrerCout } from "@/lib/whatsapp/couts";
import {
  ACTION_MESSAGE_MODELE,
  debiterCredits,
  estimerModeles,
  lierCoutAuDebit,
  lireTarifs,
  rembourserCredits,
} from "@/lib/credits/credits";
import {
  codeDepuisErreur,
  compteUtilisable,
  envoyerUnModele,
  lireCompte,
  lireFuseau,
  type DependancesCampagne,
} from "@/lib/campagnes/campagnes";
import { lireFuseauEtablissement } from "@/lib/restaurant/fuseau-etablissement";
import { obtenirConnexionGoogleCalendar, lireEvenement, type EvenementGoogle } from "@/lib/integrations/google-calendar";
import {
  DELAI_PAR_DEFAUT,
  heureDuRappel,
  validerCorrespondancesRappel,
  validerDelai,
  valeursRappel,
  type CorrespondancesRappel,
  type DelaiRappel,
} from "./rappels-commun";

export * from "./rappels-commun";

// ============================================================================
// Rappels de rendez-vous (messages automatiques, migration 031).
//
// - Les rendez-vous pris par l'assistant (outils-rendezvous.ts) ou ajoutés
//   depuis l'agenda d'AkilAI avec un contact sont recopiés dans
//   `rendez_vous` (miroir de Google Calendar) ; chaque création ou report
//   planifie un rappel dans `envois_automatiques`.
// - Un seul rappel par rendez-vous (index unique sur les statuts prévu /
//   envoi / envoyé) : un rendez-vous déplacé annule le rappel prévu et en
//   planifie un nouveau, sauf si le rappel est déjà parti ; un rendez-vous
//   annulé annule le rappel.
// - Au moment de l'envoi (tâche planifiée /api/whatsapp/campagnes) :
//   l'événement Google est relu (supprimé → annulé ; heure changée →
//   replanifié), le contact sur la liste d'exclusion (STOP) n'est pas
//   relancé, le modèle doit être approuvé et de catégorie utilitaire, les
//   crédits sont débités (module rappel_rendez_vous) et le coût enregistré
//   (nature « rappel »).
// ============================================================================

export const TYPE_RAPPEL = "rappel_rendez_vous";
const LOT_RAPPELS = 30;
const RESERVATION_PERIMEE_MS = 10 * 60 * 1000;
const ECART_TOLERE_MS = 60 * 1000;

export class ErreurRappel extends Error {
  constructor(
    message: string,
    public statut = 400
  ) {
    super(message);
    this.name = "ErreurRappel";
  }
}

export type ConfigRappel = {
  id: string;
  gestionnaire_id: string;
  actif: boolean;
  channel_account_id: string | null;
  modele_id: string | null;
  delai: DelaiRappel;
  variables: CorrespondancesRappel;
};

const COLONNES_CONFIG = "id, gestionnaire_id, actif, channel_account_id, modele_id, delai, variables";

export async function lireConfigRappel(supabase: SupabaseClient, gestionnaireId: string): Promise<ConfigRappel | null> {
  const { data } = await supabase
    .from("messages_automatiques")
    .select(COLONNES_CONFIG)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("type", TYPE_RAPPEL)
    .maybeSingle();
  return (data as ConfigRappel | null) ?? null;
}

async function lireModeleRappel(supabase: SupabaseClient, gestionnaireId: string, id: string | null) {
  if (!id) return null;
  const { data } = await supabase.from("modeles_whatsapp").select(COLONNES_MODELE).eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return (data as Modele | null) ?? null;
}

// ---------------------------------------------------------------------------
// Réglage (écran Agenda)
// ---------------------------------------------------------------------------

export type EntreeConfigRappel = {
  actif?: unknown;
  channelAccountId?: unknown;
  modeleId?: unknown;
  delai?: unknown;
  variables?: unknown;
};

export async function enregistrerConfigRappel(supabase: SupabaseClient, gestionnaireId: string, entree: EntreeConfigRappel, maintenant = new Date()) {
  const actif = entree.actif === true;
  let delai: DelaiRappel;
  try {
    delai = entree.delai === undefined ? DELAI_PAR_DEFAUT : validerDelai(entree.delai);
  } catch (e) {
    throw new ErreurRappel((e as Error).message);
  }
  const channelAccountId = typeof entree.channelAccountId === "string" && entree.channelAccountId ? entree.channelAccountId : null;
  const modeleId = typeof entree.modeleId === "string" && entree.modeleId ? entree.modeleId : null;

  let variables: CorrespondancesRappel = {};
  if (channelAccountId || modeleId || actif) {
    const compte = await lireCompte(supabase, gestionnaireId, channelAccountId);
    if (!compte || compte.canal !== "whatsapp" || compte.numero_interne) throw new ErreurRappel("Choisissez un de vos numéros WhatsApp.");
    const modele = await lireModeleRappel(supabase, gestionnaireId, modeleId);
    if (!modele) throw new ErreurRappel("Choisissez un modèle de message.");
    if (modele.channel_account_id !== compte.id) throw new ErreurRappel("Ce modèle appartient à un autre numéro.");
    if (categorieEffective(modele) !== "utilitaire") {
      throw new ErreurRappel("Un rappel de rendez-vous utilise un modèle de catégorie « Utilitaire » (approuvé comme tel par Meta).");
    }
    if (actif && modele.statut !== "approuve") throw new ErreurRappel("Ce modèle n'est pas encore approuvé par Meta : les rappels ne peuvent pas être activés.", 409);
    if (actif && !compteUtilisable(compte)) throw new ErreurRappel("Ce numéro WhatsApp n'est pas en ligne.", 409);
    try {
      variables = validerCorrespondancesRappel(modele.corps, entree.variables);
    } catch (e) {
      throw new ErreurRappel((e as Error).message);
    }
  }

  const { data, error } = await supabase
    .from("messages_automatiques")
    .upsert(
      {
        gestionnaire_id: gestionnaireId,
        type: TYPE_RAPPEL,
        declencheur: "rendez_vous_debut",
        actif,
        channel_account_id: channelAccountId,
        modele_id: modeleId,
        delai,
        variables,
        updated_at: maintenant.toISOString(),
      },
      { onConflict: "gestionnaire_id,type" }
    )
    .select(COLONNES_CONFIG)
    .single();
  if (error || !data) {
    console.error("[rappels] Enregistrement du réglage impossible", { code: error?.code });
    throw new ErreurRappel("Enregistrement impossible.", 500);
  }
  const config = data as ConfigRappel;

  // Désactivation : les rappels prévus sont annulés. Changement du moment :
  // les rappels prévus sont recalculés.
  const { data: prevus } = await supabase
    .from("envois_automatiques")
    .select("id, rendez_vous_id")
    .eq("message_automatique_id", config.id)
    .eq("statut", "prevu");
  const liste = (prevus as { id: string; rendez_vous_id: string }[] | null) ?? [];
  if (liste.length > 0) {
    await supabase
      .from("envois_automatiques")
      .update({ statut: "annule", motif: actif ? "Réglage du rappel modifié" : "Rappels désactivés", updated_at: maintenant.toISOString() })
      .eq("message_automatique_id", config.id)
      .eq("statut", "prevu");
  }
  if (actif) {
    // Rendez-vous à venir : (re)planification.
    const { data: rdvs } = await supabase
      .from("rendez_vous")
      .select(COLONNES_RDV)
      .eq("gestionnaire_id", gestionnaireId)
      .eq("statut", "prevu")
      .gt("debut", maintenant.toISOString())
      .order("debut", { ascending: true })
      .limit(500);
    const fuseau = await lireFuseau(supabase, gestionnaireId);
    for (const rdv of (rdvs as RendezVous[] | null) ?? []) {
      await planifierRappel(supabase, rdv, maintenant, { config, fuseau });
    }
  }
  return config;
}

// ---------------------------------------------------------------------------
// Miroir des rendez-vous et planification
// ---------------------------------------------------------------------------

export type RendezVous = {
  id: string;
  gestionnaire_id: string;
  contact_id: string | null;
  evenement_id: string;
  titre: string | null;
  debut: string;
  fin: string | null;
  statut: "prevu" | "annule";
  // Établissement du rendez-vous (migration 067) : son fuseau l'emporte.
  etablissement_id?: string | null;
};

const COLONNES_RDV = "id, gestionnaire_id, contact_id, evenement_id, titre, debut, fin, statut, etablissement_id";

// Fuseau d'un rendez-vous : celui de son établissement, sinon celui du compte.
export async function fuseauRendezVous(supabase: SupabaseClient, rdv: Pick<RendezVous, "gestionnaire_id" | "etablissement_id">, fuseauCompte?: string): Promise<string> {
  if (rdv.etablissement_id) return lireFuseauEtablissement(supabase, rdv.gestionnaire_id, rdv.etablissement_id);
  return fuseauCompte ?? lireFuseau(supabase, rdv.gestionnaire_id);
}

export type EntreeRendezVous = {
  gestionnaireId: string;
  contactId: string | null;
  evenement: Pick<EvenementGoogle, "id" | "titre" | "debut" | "fin">;
  source: "assistant" | "dashboard";
  // Établissement choisi (Agenda) ou relié au numéro (assistant) ; absent =
  // inchangé lors d'une mise à jour.
  etablissementId?: string | null;
};

// Création ou report d'un rendez-vous : met à jour le miroir et (re)planifie
// le rappel. Ne lève jamais : l'agenda ne doit pas échouer à cause du rappel.
export async function enregistrerRendezVous(supabase: SupabaseClient, e: EntreeRendezVous, maintenant = new Date()) {
  try {
    const debut = new Date(e.evenement.debut);
    if (!e.evenement.id || Number.isNaN(debut.getTime()) || !e.evenement.debut.includes("T")) return null;
    const fin = e.evenement.fin && e.evenement.fin.includes("T") ? new Date(e.evenement.fin).toISOString() : null;
    const ligne: Record<string, unknown> = {
      gestionnaire_id: e.gestionnaireId,
      fournisseur: "google_calendar",
      evenement_id: e.evenement.id,
      titre: e.evenement.titre?.slice(0, 300) ?? null,
      debut: debut.toISOString(),
      fin,
      statut: "prevu",
      source: e.source,
      verifie_le: maintenant.toISOString(),
      updated_at: maintenant.toISOString(),
    };
    if (e.contactId) ligne.contact_id = e.contactId;
    if (e.etablissementId) ligne.etablissement_id = e.etablissementId;
    const { data, error } = await supabase
      .from("rendez_vous")
      .upsert(ligne, { onConflict: "gestionnaire_id,fournisseur,evenement_id" })
      .select(COLONNES_RDV)
      .single();
    if (error || !data) {
      console.error("[rappels] Enregistrement du rendez-vous impossible", { code: error?.code });
      return null;
    }
    const rdv = data as RendezVous;
    await planifierRappel(supabase, rdv, maintenant);
    return rdv;
  } catch (erreur) {
    console.error("[rappels] Enregistrement du rendez-vous impossible", { erreur: (erreur as Error)?.name });
    return null;
  }
}

// Annulation d'un rendez-vous : le miroir passe en « annulé », le rappel
// prévu est annulé. Ne lève jamais.
export async function annulerRendezVous(supabase: SupabaseClient, gestionnaireId: string, evenementId: string, maintenant = new Date()) {
  try {
    const { data } = await supabase
      .from("rendez_vous")
      .update({ statut: "annule", updated_at: maintenant.toISOString() })
      .eq("gestionnaire_id", gestionnaireId)
      .eq("fournisseur", "google_calendar")
      .eq("evenement_id", evenementId)
      .select("id");
    for (const r of (data as { id: string }[] | null) ?? []) {
      await supabase
        .from("envois_automatiques")
        .update({ statut: "annule", motif: "Rendez-vous annulé", updated_at: maintenant.toISOString() })
        .eq("rendez_vous_id", r.id)
        .eq("statut", "prevu");
    }
  } catch (erreur) {
    console.error("[rappels] Annulation du rendez-vous impossible", { erreur: (erreur as Error)?.name });
  }
}

export type ResultatPlanification = "planifie" | "deja_prevu" | "deja_envoye" | "inactif" | "sans_contact" | "trop_tard" | "annule";

export async function planifierRappel(
  supabase: SupabaseClient,
  rdv: RendezVous,
  maintenant = new Date(),
  contexte?: { config?: ConfigRappel | null; fuseau?: string }
): Promise<ResultatPlanification> {
  if (rdv.statut !== "prevu") return "annule";
  const config = contexte?.config !== undefined ? contexte.config : await lireConfigRappel(supabase, rdv.gestionnaire_id);
  if (!config || !config.actif) return "inactif";
  if (!rdv.contact_id) return "sans_contact";

  const { data: existants } = await supabase
    .from("envois_automatiques")
    .select("id, statut, debut_reference")
    .eq("message_automatique_id", config.id)
    .eq("rendez_vous_id", rdv.id)
    .in("statut", ["prevu", "envoi", "envoye"]);
  const liste = (existants as { id: string; statut: string; debut_reference: string }[] | null) ?? [];
  // Un seul rappel par rendez-vous : déjà parti (ou en cours) → rien.
  if (liste.some((e) => e.statut !== "prevu")) return "deja_envoye";
  const debut = new Date(rdv.debut);
  const prevu = liste.find((e) => e.statut === "prevu");
  if (prevu) {
    if (Math.abs(new Date(prevu.debut_reference).getTime() - debut.getTime()) < ECART_TOLERE_MS) return "deja_prevu";
    await supabase
      .from("envois_automatiques")
      .update({ statut: "annule", motif: "Rendez-vous déplacé", updated_at: maintenant.toISOString() })
      .eq("id", prevu.id)
      .eq("statut", "prevu");
  }

  const fuseau = await fuseauRendezVous(supabase, rdv, contexte?.fuseau);
  const heure = heureDuRappel(debut, validerDelaiSur(config.delai), fuseau);
  // Rendez-vous pris après l'heure du rappel : pas de rappel (il serait
  // envoyé juste après la prise de rendez-vous).
  if (!heure || heure.getTime() <= maintenant.getTime() || debut.getTime() <= maintenant.getTime()) return "trop_tard";

  const { error } = await supabase.from("envois_automatiques").insert({
    gestionnaire_id: rdv.gestionnaire_id,
    message_automatique_id: config.id,
    rendez_vous_id: rdv.id,
    contact_id: rdv.contact_id,
    prevu_le: heure.toISOString(),
    debut_reference: debut.toISOString(),
    statut: "prevu",
  });
  if (error) {
    // 23505 : planifié au même instant par un autre appel.
    if (error.code === "23505") return "deja_prevu";
    console.error("[rappels] Planification impossible", { code: error.code });
    return "annule";
  }
  return "planifie";
}

function validerDelaiSur(d: unknown): DelaiRappel {
  try {
    return validerDelai(d);
  } catch {
    return DELAI_PAR_DEFAUT;
  }
}

// ---------------------------------------------------------------------------
// Envoi (tâche planifiée)
// ---------------------------------------------------------------------------

export type LecteurEvenement = (gestionnaireId: string, evenementId: string) => Promise<{ existe: boolean; debut: string | null } | "inconnu">;

// Relit l'événement dans Google Calendar ; « inconnu » si Google n'est pas
// joignable ou plus connecté (le miroir, tenu à jour par AkilAI, fait foi).
export const lireEvenementGoogle: LecteurEvenement = async (gestionnaireId, evenementId) => {
  try {
    const connexion = await obtenirConnexionGoogleCalendar(gestionnaireId);
    if (!connexion) return "inconnu";
    const evenement = await lireEvenement(connexion.accessToken, connexion.calendarId, evenementId);
    return evenement ? { existe: true, debut: evenement.debut } : { existe: false, debut: null };
  } catch (erreur) {
    console.error("[rappels] Lecture de l'événement Google impossible", { erreur: (erreur as Error)?.name });
    return "inconnu";
  }
};

export type DependancesRappels = DependancesCampagne & { lireEvenement?: LecteurEvenement };

export type BilanRappels = { envoyes: number; annules: number; ignores: number; echecs: number; replanifies: number };

type EnvoiAuto = {
  id: string;
  gestionnaire_id: string;
  message_automatique_id: string;
  rendez_vous_id: string;
  contact_id: string | null;
  prevu_le: string;
  debut_reference: string;
};

export async function traiterRappels(supabase: SupabaseClient, deps: DependancesRappels = {}): Promise<BilanRappels> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan: BilanRappels = { envoyes: 0, annules: 0, ignores: 0, echecs: 0, replanifies: 0 };

  // Envoi interrompu en cours de route : jamais renvoyé (pas de doublon).
  await supabase
    .from("envois_automatiques")
    .update({ statut: "echec", motif: "Envoi interrompu (non renvoyé pour éviter un doublon)", updated_at: maintenant.toISOString() })
    .eq("statut", "envoi")
    .lt("updated_at", new Date(maintenant.getTime() - RESERVATION_PERIMEE_MS).toISOString());

  const { data } = await supabase
    .from("envois_automatiques")
    .select("id, gestionnaire_id, message_automatique_id, rendez_vous_id, contact_id, prevu_le, debut_reference")
    .eq("statut", "prevu")
    .lte("prevu_le", maintenant.toISOString())
    .order("prevu_le", { ascending: true })
    .limit(LOT_RAPPELS);
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  for (const envoi of (data as EnvoiAuto[] | null) ?? []) {
    try {
      const r = await envoyerUnRappel(supabase, envoi, tarifs, maintenant, deps);
      if (r === "envoye") bilan.envoyes++;
      else if (r === "annule") bilan.annules++;
      else if (r === "replanifie") bilan.replanifies++;
      else if (r === "echec") bilan.echecs++;
      else bilan.ignores++;
    } catch (erreur) {
      bilan.echecs++;
      console.error("[rappels] Envoi du rappel impossible", { envoi: envoi.id, erreur: (erreur as Error)?.name });
    }
  }
  return bilan;
}

async function finir(supabase: SupabaseClient, id: string, statut: "annule" | "ignore" | "echec", motif: string, maintenant: Date) {
  await supabase.from("envois_automatiques").update({ statut, motif, updated_at: maintenant.toISOString() }).eq("id", id);
}

async function envoyerUnRappel(
  supabase: SupabaseClient,
  envoi: EnvoiAuto,
  tarifs: Awaited<ReturnType<typeof lireTarifs>>,
  maintenant: Date,
  deps: DependancesRappels
): Promise<"envoye" | "annule" | "ignore" | "echec" | "replanifie" | "non_reserve"> {
  const gestionnaireId = envoi.gestionnaire_id;
  const { data: reserve } = await supabase
    .from("envois_automatiques")
    .update({ statut: "envoi", updated_at: maintenant.toISOString() })
    .eq("id", envoi.id)
    .eq("statut", "prevu")
    .select("id");
  if (!reserve || (Array.isArray(reserve) && reserve.length === 0)) return "non_reserve";

  const { data: rdvBrut } = await supabase.from("rendez_vous").select(COLONNES_RDV).eq("id", envoi.rendez_vous_id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const rdv = rdvBrut as RendezVous | null;
  if (!rdv || rdv.statut !== "prevu") {
    await finir(supabase, envoi.id, "annule", "Rendez-vous annulé", maintenant);
    return "annule";
  }
  const config = await lireConfigRappel(supabase, gestionnaireId);
  if (!config || !config.actif || config.id !== envoi.message_automatique_id) {
    await finir(supabase, envoi.id, "annule", "Rappels désactivés", maintenant);
    return "annule";
  }

  // L'événement est relu dans Google Calendar : supprimé → annulé ; heure
  // changée → replanifié (le rendez-vous a pu être modifié hors d'AkilAI).
  const lu = await (deps.lireEvenement ?? lireEvenementGoogle)(gestionnaireId, rdv.evenement_id);
  if (lu !== "inconnu") {
    if (!lu.existe) {
      await supabase.from("rendez_vous").update({ statut: "annule", verifie_le: maintenant.toISOString(), updated_at: maintenant.toISOString() }).eq("id", rdv.id);
      await finir(supabase, envoi.id, "annule", "Rendez-vous supprimé de l'agenda", maintenant);
      return "annule";
    }
    const debutGoogle = lu.debut ? new Date(lu.debut) : null;
    if (debutGoogle && !Number.isNaN(debutGoogle.getTime()) && Math.abs(debutGoogle.getTime() - new Date(envoi.debut_reference).getTime()) >= ECART_TOLERE_MS) {
      await finir(supabase, envoi.id, "annule", "Rendez-vous déplacé", maintenant);
      const { data: maj } = await supabase
        .from("rendez_vous")
        .update({ debut: debutGoogle.toISOString(), verifie_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
        .eq("id", rdv.id)
        .select(COLONNES_RDV)
        .single();
      if (maj) await planifierRappel(supabase, maj as RendezVous, maintenant, { config });
      return "replanifie";
    }
    await supabase.from("rendez_vous").update({ verifie_le: maintenant.toISOString() }).eq("id", rdv.id);
  }
  if (new Date(rdv.debut).getTime() <= maintenant.getTime()) {
    await finir(supabase, envoi.id, "ignore", "Rendez-vous déjà passé", maintenant);
    return "ignore";
  }

  const [modele, compte, contactRes, fuseau] = await Promise.all([
    lireModeleRappel(supabase, gestionnaireId, config.modele_id),
    lireCompte(supabase, gestionnaireId, config.channel_account_id),
    supabase.from("contacts").select("id, nom, telephone").eq("id", rdv.contact_id ?? envoi.contact_id ?? "").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    fuseauRendezVous(supabase, rdv),
  ]);
  const contact = contactRes.data as { id: string; nom: string | null; telephone: string | null } | null;
  if (!contact?.telephone) {
    await finir(supabase, envoi.id, "ignore", "Contact sans numéro WhatsApp", maintenant);
    return "ignore";
  }
  const { data: exclusion } = await supabase
    .from("exclusions_whatsapp")
    .select("id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("telephone", contact.telephone)
    .maybeSingle();
  if (exclusion) {
    await finir(supabase, envoi.id, "ignore", "Contact désinscrit (STOP)", maintenant);
    return "ignore";
  }
  if (!modele || modele.statut !== "approuve" || !modele.twilio_content_sid || categorieEffective(modele) !== "utilitaire") {
    await finir(supabase, envoi.id, "echec", "Modèle non approuvé, mis en pause ou recatégorisé par Meta", maintenant);
    return "echec";
  }
  if (!compteUtilisable(compte) || modele.channel_account_id !== compte.id) {
    await finir(supabase, envoi.id, "echec", "Numéro WhatsApp hors ligne", maintenant);
    return "echec";
  }
  const valeurs = valeursRappel(modele.corps, config.variables, { nom: contact.nom, debut: new Date(rdv.debut), titre: rdv.titre, fuseau });
  if (!valeurs) {
    await finir(supabase, envoi.id, "echec", "Une variable du modèle n'a pas de valeur", maintenant);
    return "echec";
  }

  const estimation = estimerModeles(tarifs, "utilitaire", [contact.telephone]);
  const debit = await debiterCredits(supabase, {
    gestionnaireId,
    montant: estimation.credits,
    motif: "Rappel de rendez-vous",
    module: "rappel_rendez_vous",
    action: ACTION_MESSAGE_MODELE,
    referenceType: "envoi_automatique",
    referenceId: envoi.id,
  });
  if (!debit.autorise) {
    await finir(supabase, envoi.id, "echec", "Solde de crédits insuffisant", maintenant);
    return "echec";
  }

  let resultat;
  try {
    resultat = await envoyerUnModele(
      supabase,
      {
        gestionnaireId,
        compte,
        modele,
        contactId: contact.id,
        telephone: contact.telephone,
        valeurs,
        metadonnees: {
          source: "rappel_rendez_vous",
          rendez_vous: { id: rdv.id, debut: rdv.debut },
          modele: { id: modele.id, nom: modele.nom, categorie: "utilitaire" },
        },
      },
      deps
    );
  } catch (erreur) {
    const code = codeDepuisErreur(erreur);
    await rembourserCredits(supabase, { gestionnaireId, referenceType: "envoi_automatique", referenceId: envoi.id, motif: `Rappel refusé (code ${code}) : crédits rendus` }).catch(() => undefined);
    await finir(supabase, envoi.id, "echec", `Envoi refusé (code ${code})`, maintenant);
    return "echec";
  }

  const coutId = await enregistrerCout(supabase, {
    gestionnaireId,
    messageId: resultat.messageId,
    modeleId: modele.id,
    nature: "rappel",
    categorie: "utilitaire",
    messageSid: resultat.messageSid,
    compte: resultat.compteTwilio,
    telephone: contact.telephone,
    estimation: { montant: estimation.cout || null, devise: estimation.devise },
  });
  await lierCoutAuDebit(supabase, debit.mouvementId, coutId);
  await supabase
    .from("envois_automatiques")
    .update({
      statut: "envoye",
      envoye_le: maintenant.toISOString(),
      message_id: resultat.messageId,
      identifiant_fournisseur: resultat.messageSid,
      updated_at: maintenant.toISOString(),
    })
    .eq("id", envoi.id);
  return "envoye";
}
