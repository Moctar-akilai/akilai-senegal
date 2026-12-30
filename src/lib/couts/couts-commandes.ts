import type { SupabaseClient } from "@supabase/supabase-js";
import type { MetierCommande } from "@/lib/commandes/metiers-commun";
import { lireConsommation, type LigneCoutCommande, type TarifsCoutsReels } from "./couts-commandes-commun";

// ============================================================================
// Coût réel par commande — lecture serveur (backoffice seulement).
// Commandes de plus de 6 h : consommation figée par le job pg_cron
// (figer_consommation_commandes) ; plus récentes : calculée à la demande
// (calculer_consommation_commande), sans être enregistrée.
// ============================================================================

// Commandes comptées : celles qui ont réellement été prises (pas les
// paniers abandonnés au paiement).
const STATUTS_EXCLUS = ["attente_paiement"];
const MAX_COMMANDES = 5000;
const MAX_CALCULS_DIRECTS = 100;

export async function lireTarifsCoutsReels(supabase: SupabaseClient): Promise<TarifsCoutsReels> {
  const { data, error } = await supabase
    .from("tarifs_couts_reels")
    .select("twilio_entrant_usd, twilio_sortant_usd, openai_usd_par_million, taux_usd_eur, reference_commande_eur, reference_commande_xof")
    .eq("id", true)
    .maybeSingle();
  if (error || !data) throw new Error("Tarifs des coûts réels illisibles.");
  return {
    twilio_entrant_usd: Number(data.twilio_entrant_usd),
    twilio_sortant_usd: Number(data.twilio_sortant_usd),
    openai_usd_par_million: (data.openai_usd_par_million ?? {}) as TarifsCoutsReels["openai_usd_par_million"],
    taux_usd_eur: Number(data.taux_usd_eur),
    reference_commande_eur: Number(data.reference_commande_eur),
    reference_commande_xof: Number(data.reference_commande_xof),
  };
}

export type CommandeAvecCout = LigneCoutCommande & { id: string; gestionnaireId: string; statut: string; createdAt: string; figee: boolean };

export async function lireCoutsCommandes(supabase: SupabaseClient, depuis: Date, jusqua: Date, metier: MetierCommande = "restaurant"): Promise<{ lignes: CommandeAvecCout[]; nonCalculees: number; tronque: boolean }> {
  const lignes: CommandeAvecCout[] = [];
  const brutes: { id: string; gestionnaire_id: string; etablissement_id: string; devise: string; statut: string; created_at: string; consommation: unknown; conversation_id: string | null }[] = [];
  for (let debut = 0; debut < MAX_COMMANDES; debut += 1000) {
    const { data, error } = await supabase
      .from("restaurant_commandes")
      .select("id, gestionnaire_id, etablissement_id, devise, statut, created_at, consommation, conversation_id, demonstration")
      .eq("metier", metier)
      .gte("created_at", depuis.toISOString())
      .lt("created_at", jusqua.toISOString())
      .not("statut", "in", `(${STATUTS_EXCLUS.join(",")})`)
      .order("created_at", { ascending: false })
      .range(debut, debut + 999);
    if (error) {
      console.error("[couts] Lecture des commandes impossible", error.message);
      break;
    }
    // Commandes du restaurant de démonstration (migration 081) : hors coûts.
    brutes.push(...((data ?? []) as (typeof brutes[number] & { demonstration?: boolean })[]).filter((c) => c.demonstration !== true));
    if ((data ?? []).length < 1000) break;
  }
  let calculs = 0;
  let nonCalculees = 0;
  for (const c of brutes) {
    if (!c.conversation_id) continue;
    let conso = lireConsommation(c.consommation);
    const figee = !!conso;
    if (!conso) {
      if (calculs >= MAX_CALCULS_DIRECTS) {
        nonCalculees += 1;
        continue;
      }
      calculs += 1;
      const { data } = await supabase.rpc("calculer_consommation_commande", { p_commande: c.id });
      conso = lireConsommation(data);
      if (!conso) continue;
    }
    lignes.push({ id: c.id, gestionnaireId: c.gestionnaire_id, etablissementId: c.etablissement_id, devise: c.devise, statut: c.statut, createdAt: c.created_at, conso, figee });
  }
  return { lignes, nonCalculees, tronque: brutes.length >= MAX_COMMANDES };
}
