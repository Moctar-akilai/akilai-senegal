import type { SupabaseClient } from "@supabase/supabase-js";
import { connecteurPublication } from "@/lib/canaux/publication";
import type { ConnecteurPublication, ContexteConnecteur, Reseau, ResultatPublication } from "@/lib/canaux/publication/types";
import { notifierEquipePublication, urlApplication } from "@/lib/assistant/notification-equipe";
import { lireReglagesPublication, type ReglagesPublication } from "./modules";
import { mediasPourVerification } from "./medias";
import { COLONNES_VERSION, notifierPublication, recalculerStatut, titrePublication, type Publication, type Version, COLONNES_PUBLICATION } from "./publications";
import { LIBELLE_RESEAU } from "./regles";

// ============================================================================
// Planificateur des publications : appelé chaque minute par pg_cron (job
// « akilai-publications », migration 033) via /api/publication/planificateur,
// seulement quand publications_a_traiter() le signale.
//
// 1. Versions restées « en cours » plus de 10 min (fonction interrompue) :
//    échec, jamais republiées automatiquement (elles ont pu partir).
// 2. Versions « planifié » arrivées à échéance : réservation (planifie →
//    en_cours, une seule exécution), publication via le connecteur du réseau
//    (simulation seulement pour un compte admin ou de test qui l'a activée),
//    puis :
//    - succès → « publié » (lien, identifiant, premières statistiques) ;
//    - TikTok → « en attente de confirmation » + notification (dashboard et
//      WhatsApp de l'équipe si configuré) ;
//    - échec temporaire → 3 nouvelles tentatives à 1, 5 et 15 min ;
//    - échec définitif ou 4e échec → « échec » avec la raison en clair et
//      notification ;
//    - travail en plusieurs passages (envoi par morceaux, traitement chez le
//      réseau, attente de l'heure prévue, quota du jour) → de nouveau
//      « planifié » plus tard, sans compter de tentative.
// 3. Brouillons TikTok en attente de confirmation (non simulés) : état relu
//    toutes les 15 min pendant 7 jours ; publiés depuis l'app → « publié ».
// 4. Statistiques des versions publiées (non simulées) : relevées toutes les
//    6 h pendant 30 jours, en respectant les quotas.
// Budget de temps : 40 s par passage (fonction limitée à 60 s) ; ce qui
// reste attend le passage suivant.
// ============================================================================

export const MAX_PAR_PASSAGE = 8;
export const BUDGET_PASSAGE_MS = 40_000;
export const INTERVALLE_CONFIRMATION_MS = 15 * 60 * 1000;
export const INTERVALLE_STATISTIQUES_MS = 6 * 60 * 60 * 1000;
export const DUREE_STATISTIQUES_MS = 30 * 24 * 60 * 60 * 1000;
export const DUREE_CONFIRMATION_MS = 7 * 24 * 60 * 60 * 1000;
export const DELAIS_NOUVELLES_TENTATIVES_MIN = [1, 5, 15];
export const DELAI_INTERRUPTION_MS = 10 * 60 * 1000;

export type DependancesPlanificateur = {
  maintenant?: () => Date;
  connecteur?: (reseau: Reseau, options: { simulation: boolean }) => ConnecteurPublication;
  attenteSimulationMs?: number;
  notifierEquipe?: typeof notifierEquipePublication;
  requete?: ContexteConnecteur["requete"];
  // Horloge réelle du budget de temps (tests : avancée à la main).
  horloge?: () => number;
};

export type BilanPlanificateur = {
  publiees: number;
  a_confirmer: number;
  nouvelles_tentatives: number;
  echecs: number;
  interrompues: number;
  en_cours: number;
  confirmees: number;
  statistiques: number;
};

export async function traiterPublications(supabase: SupabaseClient, deps: DependancesPlanificateur = {}): Promise<BilanPlanificateur> {
  const maintenant = () => (deps.maintenant ?? (() => new Date()))();
  const bilan: BilanPlanificateur = { publiees: 0, a_confirmer: 0, nouvelles_tentatives: 0, echecs: 0, interrompues: 0, en_cours: 0, confirmees: 0, statistiques: 0 };
  const horloge = deps.horloge ?? Date.now;
  const finPassage = horloge() + BUDGET_PASSAGE_MS;
  const contexte = (prevueLe: string | null): ContexteConnecteur => ({ supabase, prevueLe, finPassage, maintenant: () => maintenant().getTime(), horloge, requete: deps.requete });
  const fabrique = deps.connecteur ?? ((r: Reseau, o: { simulation: boolean }) => connecteurPublication(r, { ...o, attenteMs: deps.attenteSimulationMs }));

  // 1. Versions interrompues.
  const limite = new Date(maintenant().getTime() - DELAI_INTERRUPTION_MS).toISOString();
  const { data: bloquees } = await supabase.from("publication_versions").select(COLONNES_VERSION).eq("statut", "en_cours").lt("reserve_le", limite).limit(50);
  for (const v of (bloquees ?? []) as Version[]) {
    const message = "Publication interrompue : vérifiez sur le réseau si elle est partie avant de la relancer.";
    const { data: ok } = await supabase
      .from("publication_versions")
      .update({ statut: "echec", erreur: message, code_erreur: "interrompue", reserve_le: null, updated_at: maintenant().toISOString() })
      .eq("id", v.id)
      .eq("statut", "en_cours")
      .select("id");
    if (!ok || ok.length === 0) continue;
    bilan.interrompues++;
    await apresEchec(supabase, v, message, maintenant);
  }

  // 2. Versions dues.
  const { data: dues } = await supabase
    .from("publication_versions")
    .select(COLONNES_VERSION)
    .eq("statut", "planifie")
    .lte("prochain_essai_le", maintenant().toISOString())
    .order("prochain_essai_le", { ascending: true })
    .limit(MAX_PAR_PASSAGE);

  const reglagesParCompte = new Map<string, ReglagesPublication>();
  for (const version of (dues ?? []) as Version[]) {
    // Budget épuisé : la version attend le passage suivant (toujours « planifié »).
    if (horloge() > finPassage - 10_000) break;
    // Réservation : une seule exécution par version.
    const { data: reservee } = await supabase
      .from("publication_versions")
      .update({ statut: "en_cours", reserve_le: maintenant().toISOString(), updated_at: maintenant().toISOString() })
      .eq("id", version.id)
      .eq("statut", "planifie")
      .select("id");
    if (!reservee || reservee.length === 0) continue;

    const { data: p } = await supabase.from("publications").select(COLONNES_PUBLICATION).eq("id", version.publication_id).maybeSingle();
    const publication = p as Publication | null;
    if (!publication || publication.statut === "annule") {
      await supabase.from("publication_versions").update({ statut: "annule", reserve_le: null }).eq("id", version.id);
      continue;
    }
    if (publication.statut === "planifie") {
      await supabase.from("publications").update({ statut: "en_cours", updated_at: maintenant().toISOString() }).eq("id", publication.id).eq("statut", "planifie");
    }

    let reglages = reglagesParCompte.get(version.gestionnaire_id);
    if (!reglages) {
      reglages = await lireReglagesPublication(supabase, version.gestionnaire_id);
      reglagesParCompte.set(version.gestionnaire_id, reglages);
    }
    // Simulation : compte admin ou de test ET réglage du backoffice, revérifiés ici.
    const simulation = reglages.simulation;
    const connecteur = fabrique(version.reseau, { simulation });
    const ids = [...new Set(version.medias.map((m) => m.media_id).concat(typeof version.options.miniature_id === "string" ? [version.options.miniature_id] : []))];
    const medias = await mediasPourVerification(supabase, version.gestionnaire_id, ids);

    let resultat;
    try {
      resultat = await connecteur.publier(
        {
          id: version.id,
          publicationId: version.publication_id,
          gestionnaireId: version.gestionnaire_id,
          reseau: version.reseau,
          format: version.format,
          channelAccountId: version.channel_account_id,
          texte: version.texte,
          hashtags: version.hashtags,
          medias: version.medias,
          options: version.options,
          simulationEchec: simulation && version.simulation_echec,
        },
        [...medias.values()],
        contexte(publication.prevue_le)
      );
    } catch (erreur) {
      console.error("[publication] Connecteur en erreur", { version: version.id, reseau: version.reseau, erreur: (erreur as Error)?.name });
      resultat = { ok: false as const, code: "erreur_inattendue", message: `${LIBELLE_RESEAU[version.reseau]} n'a pas répondu correctement.`, definitif: false };
    }

    const date = maintenant().toISOString();
    if (resultat.ok === "continuer") {
      await supabase
        .from("publication_versions")
        .update({
          statut: "planifie",
          prochain_essai_le: new Date(maintenant().getTime() + resultat.reprendreDansMs).toISOString(),
          erreur: resultat.message?.slice(0, 500) ?? null,
          code_erreur: resultat.message ? "report" : null,
          reserve_le: null,
          updated_at: date,
        })
        .eq("id", version.id);
      bilan.en_cours++;
    } else if (resultat.ok) {
      if (resultat.attenteConfirmation) {
        await supabase
          .from("publication_versions")
          .update({
            statut: "attente_confirmation",
            identifiant_externe: resultat.identifiantExterne,
            attente_confirmation_le: date,
            simulation: connecteur.simulation,
            erreur: null,
            code_erreur: null,
            reserve_le: null,
            updated_at: date,
          })
          .eq("id", version.id);
        bilan.a_confirmer++;
        const titre = titrePublication(publication);
        await notifierPublication(
          supabase,
          version.gestionnaire_id,
          "publication_a_confirmer",
          `${LIBELLE_RESEAU[version.reseau]} : confirmez votre publication`,
          `« ${titre} » est prête dans l'application ${LIBELLE_RESEAU[version.reseau]} : ouvrez-la pour confirmer la publication.`,
          publication.id
        );
        await (deps.notifierEquipe ?? notifierEquipePublication)(supabase, {
          gestionnaireId: version.gestionnaire_id,
          titre,
          reseau: LIBELLE_RESEAU[version.reseau],
          lien: `${urlApplication()}/dashboard/publication/${publication.id}`,
        });
      } else {
        await supabase
          .from("publication_versions")
          .update({
            statut: "publie",
            identifiant_externe: resultat.identifiantExterne,
            lien_publie: resultat.lien,
            publie_le: date,
            simulation: connecteur.simulation,
            // Publiée avec une réserve (ex. miniature refusée).
            erreur: resultat.avertissement?.slice(0, 500) ?? null,
            code_erreur: resultat.avertissement ? "avertissement" : null,
            reserve_le: null,
            // Vrais réseaux : premier relevé dans 6 h (rien à compter tout de suite).
            stats_relevees_le: connecteur.simulation ? date : null,
            updated_at: date,
          })
          .eq("id", version.id);
        bilan.publiees++;
        // Simulation : valeurs fictives tout de suite.
        if (connecteur.simulation) {
          try {
            const stats = await connecteur.releverStatistiques({ identifiantExterne: resultat.identifiantExterne, publieLe: date });
            if (stats) await supabase.from("publication_statistiques").insert({ version_id: version.id, gestionnaire_id: version.gestionnaire_id, ...stats, simulation: true, releve_le: date });
          } catch {
            // Sans conséquence.
          }
        }
      }
    } else {
      const tentatives = version.tentatives + 1;
      const delai = DELAIS_NOUVELLES_TENTATIVES_MIN[tentatives - 1];
      if (!resultat.definitif && delai !== undefined) {
        await supabase
          .from("publication_versions")
          .update({
            statut: "planifie",
            tentatives,
            prochain_essai_le: new Date(maintenant().getTime() + delai * 60_000).toISOString(),
            erreur: resultat.message.slice(0, 500),
            code_erreur: resultat.code.slice(0, 60),
            reserve_le: null,
            updated_at: date,
          })
          .eq("id", version.id);
        bilan.nouvelles_tentatives++;
      } else {
        await supabase
          .from("publication_versions")
          .update({
            statut: "echec",
            tentatives,
            erreur: resultat.message.slice(0, 500),
            code_erreur: resultat.code.slice(0, 60),
            reserve_le: null,
            updated_at: date,
          })
          .eq("id", version.id);
        bilan.echecs++;
        await apresEchec(supabase, version, resultat.message, maintenant);
        continue;
      }
    }
    await recalculerStatut(supabase, version.publication_id, { maintenant });
  }

  // 3. Brouillons TikTok : publiés depuis l'application ?
  if (horloge() < finPassage - 10_000) {
    const { data: enAttente } = await supabase
      .from("publication_versions")
      .select(COLONNES_VERSION)
      .eq("statut", "attente_confirmation")
      .eq("simulation", false)
      .lt("updated_at", new Date(maintenant().getTime() - INTERVALLE_CONFIRMATION_MS).toISOString())
      .gt("attente_confirmation_le", new Date(maintenant().getTime() - DUREE_CONFIRMATION_MS).toISOString())
      .order("updated_at", { ascending: true })
      .limit(10);
    for (const version of (enAttente ?? []) as Version[]) {
      if (horloge() > finPassage - 10_000) break;
      const connecteur = fabrique(version.reseau, { simulation: false });
      if (!connecteur.verifierConfirmation || !version.identifiant_externe) continue;
      const date = maintenant().toISOString();
      let resultat: ResultatPublication;
      try {
        resultat = await connecteur.verifierConfirmation(versionAPublier(version, version.identifiant_externe), contexte(null));
      } catch {
        resultat = { ok: "continuer", reprendreDansMs: 0, message: null };
      }
      // Erreur passagère pendant la vérification (réseau injoignable, limite
      // de requêtes) : on réessaie au passage suivant, sans échec.
      if (resultat.ok === "continuer" || (resultat.ok === false && !resultat.definitif)) {
        await supabase.from("publication_versions").update({ updated_at: date }).eq("id", version.id).eq("statut", "attente_confirmation");
      } else if (resultat.ok) {
        await supabase
          .from("publication_versions")
          .update({ statut: "publie", identifiant_externe: resultat.identifiantExterne, lien_publie: resultat.lien, publie_le: date, erreur: null, code_erreur: null, updated_at: date })
          .eq("id", version.id)
          .eq("statut", "attente_confirmation");
        bilan.confirmees++;
        await recalculerStatut(supabase, version.publication_id, { maintenant });
      } else {
        await supabase
          .from("publication_versions")
          .update({ statut: "echec", erreur: resultat.message.slice(0, 500), code_erreur: resultat.code.slice(0, 60), updated_at: date })
          .eq("id", version.id)
          .eq("statut", "attente_confirmation");
        bilan.echecs++;
        await apresEchec(supabase, version, resultat.message, maintenant);
      }
    }
  }

  // 4. Statistiques des vraies publications (toutes les 6 h pendant 30 jours).
  if (horloge() < finPassage - 10_000) {
    const m = maintenant().getTime();
    const { data: publiees } = await supabase
      .from("publication_versions")
      .select(`${COLONNES_VERSION}, stats_relevees_le`)
      .eq("statut", "publie")
      .eq("simulation", false)
      .gt("publie_le", new Date(m - DUREE_STATISTIQUES_MS).toISOString())
      .lt("publie_le", new Date(m).toISOString())
      .order("publie_le", { ascending: false })
      .limit(40);
    const aRelever = ((publiees ?? []) as (Version & { stats_relevees_le: string | null })[]).filter(
      (v) => new Date(v.stats_relevees_le ?? v.publie_le!).getTime() < m - INTERVALLE_STATISTIQUES_MS
    );
    for (const version of aRelever.slice(0, 15)) {
      if (horloge() > finPassage - 10_000) break;
      const date = maintenant().toISOString();
      // Marqué d'abord : une erreur ne fait pas boucler le relevé.
      await supabase.from("publication_versions").update({ stats_relevees_le: date }).eq("id", version.id);
      if (!version.identifiant_externe) continue;
      try {
        const stats = await fabrique(version.reseau, { simulation: false }).releverStatistiques(
          {
            identifiantExterne: version.identifiant_externe,
            publieLe: version.publie_le,
            gestionnaireId: version.gestionnaire_id,
            channelAccountId: version.channel_account_id,
            format: version.format,
          },
          contexte(null)
        );
        if (stats) {
          await supabase.from("publication_statistiques").insert({ version_id: version.id, gestionnaire_id: version.gestionnaire_id, ...stats, simulation: false, releve_le: date });
          bilan.statistiques++;
        }
      } catch (erreur) {
        console.warn("[publication] Relevé des statistiques impossible", { version: version.id, reseau: version.reseau, erreur: (erreur as Error)?.name });
      }
    }
  }
  return bilan;
}

function versionAPublier(version: Version, identifiantExterne: string) {
  return {
    id: version.id,
    publicationId: version.publication_id,
    gestionnaireId: version.gestionnaire_id,
    reseau: version.reseau,
    format: version.format,
    channelAccountId: version.channel_account_id,
    texte: version.texte,
    hashtags: version.hashtags,
    medias: version.medias,
    options: version.options,
    identifiantExterne,
  };
}

async function apresEchec(supabase: SupabaseClient, version: Version, message: string, maintenant: () => Date) {
  const statut = await recalculerStatut(supabase, version.publication_id, { maintenant });
  const { data: p } = await supabase.from("publications").select(COLONNES_PUBLICATION).eq("id", version.publication_id).maybeSingle();
  if (!p) return;
  const publication = p as Publication;
  await notifierPublication(
    supabase,
    version.gestionnaire_id,
    "publication_echec",
    `Échec de publication sur ${LIBELLE_RESEAU[version.reseau]}`,
    `« ${titrePublication(publication)} » : ${message}`,
    publication.id
  );
  return statut;
}
