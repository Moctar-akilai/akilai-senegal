import type { SupabaseClient } from "@supabase/supabase-js";
import { connecteurPublication } from "@/lib/canaux/publication";
import type { ConnecteurPublication, Reseau } from "@/lib/canaux/publication/types";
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
//      notification.
// ============================================================================

export const MAX_PAR_PASSAGE = 8;
export const DELAIS_NOUVELLES_TENTATIVES_MIN = [1, 5, 15];
export const DELAI_INTERRUPTION_MS = 10 * 60 * 1000;

export type DependancesPlanificateur = {
  maintenant?: () => Date;
  connecteur?: (reseau: Reseau, options: { simulation: boolean }) => ConnecteurPublication;
  attenteSimulationMs?: number;
  notifierEquipe?: typeof notifierEquipePublication;
};

export type BilanPlanificateur = { publiees: number; a_confirmer: number; nouvelles_tentatives: number; echecs: number; interrompues: number };

export async function traiterPublications(supabase: SupabaseClient, deps: DependancesPlanificateur = {}): Promise<BilanPlanificateur> {
  const maintenant = () => (deps.maintenant ?? (() => new Date()))();
  const bilan: BilanPlanificateur = { publiees: 0, a_confirmer: 0, nouvelles_tentatives: 0, echecs: 0, interrompues: 0 };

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
    const fabrique = deps.connecteur ?? ((r: Reseau, o: { simulation: boolean }) => connecteurPublication(r, { ...o, attenteMs: deps.attenteSimulationMs }));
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
        [...medias.values()]
      );
    } catch (erreur) {
      console.error("[publication] Connecteur en erreur", { version: version.id, reseau: version.reseau, erreur: (erreur as Error)?.name });
      resultat = { ok: false as const, code: "erreur_inattendue", message: `${LIBELLE_RESEAU[version.reseau]} n'a pas répondu correctement.`, definitif: false };
    }

    const date = maintenant().toISOString();
    if (resultat.ok) {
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
            erreur: null,
            code_erreur: null,
            reserve_le: null,
            updated_at: date,
          })
          .eq("id", version.id);
        bilan.publiees++;
        // Premier relevé de statistiques (simulation : valeurs fictives).
        try {
          const stats = await connecteur.releverStatistiques({ identifiantExterne: resultat.identifiantExterne, publieLe: date });
          await supabase.from("publication_statistiques").insert({ version_id: version.id, gestionnaire_id: version.gestionnaire_id, ...stats, simulation: connecteur.simulation, releve_le: date });
        } catch {
          // Les statistiques seront relevées plus tard (phase 2b).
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
  return bilan;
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
