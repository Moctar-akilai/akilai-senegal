import type { SupabaseClient } from "@supabase/supabase-js";
import { traiterEvenementCaisse, type DependancesSuivi } from "../commandes";
import { connexionAvecJeton } from "./connexion";
import { synchroniserLocation } from "./location";
import { appliquerInventaire, synchroniserCatalogue } from "./synchro";

// Traitement d'un callback HubRise enregistré dans webhook_events (appelé par
// traiterEvenementReserve, reprise comprise). Une erreur est relancée pour que
// la reprise réessaie.
export type ResultatCaisse = "caisse_statut" | "caisse_catalogue" | "caisse_ignore";

export async function traiterEvenementHubrise(
  supabase: SupabaseClient,
  evenement: { id: string; charge_utile: Record<string, unknown> | null },
  deps: DependancesSuivi = {}
): Promise<ResultatCaisse> {
  const e = evenement.charge_utile ?? {};
  const ressource = e.resource_type;
  const location = typeof e.location_id === "string" ? e.location_id : null;
  if (ressource === "order" && e.event_type === "update") {
    const r = await traiterEvenementCaisse(supabase, e, deps);
    console.info("[hubrise] Statut de la caisse", { evenement: evenement.id, resultat: r });
    return "caisse_statut";
  }
  // Point de vente modifié (horaires, temps de préparation, pause) : relu.
  if (ressource === "location" && location) {
    const cx = await connexionAvecJeton(supabase, { locationId: location });
    if (!cx) return "caisse_ignore";
    const r = await synchroniserLocation(supabase, cx, deps.caisse);
    if (!r.ok) throw new Error("Point de vente HubRise non lu");
    return "caisse_catalogue";
  }
  if ((ressource === "catalog" || ressource === "inventory") && location) {
    const cx = await connexionAvecJeton(supabase, { locationId: location });
    if (!cx) return "caisse_ignore";
    const { data: etab } = await supabase.from("restaurant_etablissements").select("menu_source").eq("id", cx.etablissement_id).eq("gestionnaire_id", cx.gestionnaire_id).maybeSingle();
    const menuCaisse = (etab as { menu_source?: string } | null)?.menu_source === "hubrise";
    // Ruptures : toujours suivies (inventory.read). Avec l'import automatique
    // d'un menu de la caisse, la synchronisation complète s'en charge ;
    // sinon seules les disponibilités changent.
    if (ressource === "inventory" && !(menuCaisse && cx.import_auto)) {
      await appliquerInventaire(supabase, cx, deps.caisse);
      return "caisse_catalogue";
    }
    // Import manuel choisi par le restaurant : le catalogue n'est relu qu'à sa demande.
    if (!cx.import_auto) return "caisse_ignore";
    if (ressource === "catalog" && typeof e.catalog_id === "string" && cx.catalog_id && e.catalog_id !== cx.catalog_id) return "caisse_ignore";
    const r = await synchroniserCatalogue(supabase, cx, {}, deps.caisse);
    if (!r.ok && r.erreur === "La source du menu n'est pas la caisse.") return "caisse_ignore";
    return "caisse_catalogue";
  }
  return "caisse_ignore";
}
