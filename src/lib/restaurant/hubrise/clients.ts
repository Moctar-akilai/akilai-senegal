import type { SupabaseClient } from "@supabase/supabase-js";
import { anonymiserClientHubrise, creerClientHubrise, ErreurHubrise, modifierClientHubrise, type DependancesHubrise } from "./api";
import { connexionAvecJeton, noterLimiteHubrise, type ConnexionAvecJeton } from "./connexion";

// ============================================================================
// Clients HubRise (migration 062, Integration Guide « Online Ordering
// Solutions » → Customers). Un client par contact AkilAI et par liste de
// clients : créé à la première commande, mis à jour juste avant chaque
// commande (coordonnées et adresse de la commande), puis la commande le
// référence par customer_id. Anonymisé (POST …/anonymise) quand le client
// demande « oublie mes informations ». Sans liste de clients, ou si HubRise
// refuse (connexion antérieure sans customer_list.write), la commande part
// en « invité » avec le client décrit dans la commande.
// ============================================================================

const MESSAGE_PORTEE = "Les clients ne sont pas transmis à HubRise : reconnectez HubRise pour autoriser la liste de clients.";

// Identifiant du client HubRise à mettre dans la commande, ou null (invité).
export async function clientPourCommande(
  supabase: SupabaseClient,
  cx: Pick<ConnexionAvecJeton, "id" | "jeton" | "gestionnaire_id" | "etablissement_id" | "customer_list_id" | "clients_erreur">,
  contactId: string | null,
  client: Record<string, unknown>,
  deps: DependancesHubrise = {}
): Promise<string | null> {
  if (!cx.customer_list_id || !contactId) return null;
  const corps = { ...client, private_ref: contactId, email_marketing: false, sms_marketing: false };
  const { data } = await supabase
    .from("restaurant_hubrise_clients")
    .select("id, customer_id, anonymise_le")
    .eq("customer_list_id", cx.customer_list_id)
    .eq("contact_id", contactId)
    .eq("gestionnaire_id", cx.gestionnaire_id)
    .maybeSingle();
  const ligne = data as { id: string; customer_id: string; anonymise_le: string | null } | null;
  try {
    if (ligne && !ligne.anonymise_le) {
      await modifierClientHubrise(cx.jeton, cx.customer_list_id, ligne.customer_id, corps, deps);
      await supabase.from("restaurant_hubrise_clients").update({ maj_le: new Date().toISOString() }).eq("id", ligne.id);
      if (cx.clients_erreur) await supabase.from("restaurant_hubrise").update({ clients_erreur: null }).eq("id", cx.id);
      return ligne.customer_id;
    }
    // Premier envoi, ou client anonymisé puis revenu : nouvelle fiche.
    const id = await creerClientHubrise(cx.jeton, cx.customer_list_id, corps, deps);
    await supabase.from("restaurant_hubrise_clients").upsert(
      { gestionnaire_id: cx.gestionnaire_id, etablissement_id: cx.etablissement_id, contact_id: contactId, customer_list_id: cx.customer_list_id, customer_id: id, anonymise_le: null, maj_le: new Date().toISOString() },
      { onConflict: "customer_list_id,contact_id" }
    );
    if (cx.clients_erreur) await supabase.from("restaurant_hubrise").update({ clients_erreur: null }).eq("id", cx.id);
    return id;
  } catch (erreur) {
    const status = erreur instanceof ErreurHubrise ? erreur.status : undefined;
    // 429 et 401 : remontés (nouvel essai de l'envoi, ou reconnexion).
    if (status === 429) {
      await noterLimiteHubrise(supabase, cx.id, erreur);
      throw erreur;
    }
    if (status === 401) throw erreur;
    // Portée absente (403), fiche supprimée chez HubRise (404) ou autre refus :
    // commande « invité », la commande part quand même.
    if (status === 403) await supabase.from("restaurant_hubrise").update({ clients_erreur: MESSAGE_PORTEE }).eq("id", cx.id);
    if (status === 404 && ligne) await supabase.from("restaurant_hubrise_clients").delete().eq("id", ligne.id);
    console.error("[hubrise] Client non transmis, commande invité", { connexion: cx.id, status });
    return null;
  }
}

// « Oublie mes informations » : chaque fiche HubRise du contact est anonymisée
// (définitif chez HubRise, commandes comprises). Une fiche qui ne peut pas
// l'être tout de suite garde anonymise_le à null et sera retentée au prochain
// oubli ; le lien est effacé dès que HubRise a confirmé.
// Renvoie le nombre de fiches anonymisées ; `echecs` (fiches restées chez
// HubRise après une erreur) est lu par la suppression d'un contact, qui
// n'efface rien tant qu'une fiche n'a pas été anonymisée.
export async function anonymiserClientsHubrise(supabase: SupabaseClient, gestionnaireId: string, contactId: string, deps: DependancesHubrise = {}, bilan?: { echecs: number }) {
  const { data } = await supabase
    .from("restaurant_hubrise_clients")
    .select("id, etablissement_id, customer_list_id, customer_id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .is("anonymise_le", null);
  let faits = 0;
  for (const l of (data ?? []) as { id: string; etablissement_id: string; customer_list_id: string; customer_id: string }[]) {
    const cx = await connexionAvecJeton(supabase, { etablissementId: l.etablissement_id, gestionnaireId });
    if (!cx) continue;
    try {
      await anonymiserClientHubrise(cx.jeton, l.customer_list_id, l.customer_id, deps);
      await supabase.from("restaurant_hubrise_clients").delete().eq("id", l.id);
      faits++;
    } catch (erreur) {
      const status = erreur instanceof ErreurHubrise ? erreur.status : undefined;
      if (status === 404) {
        await supabase.from("restaurant_hubrise_clients").delete().eq("id", l.id);
        continue;
      }
      await noterLimiteHubrise(supabase, cx.id, erreur);
      if (bilan) bilan.echecs++;
      console.error("[hubrise] Anonymisation impossible", { connexion: cx.id, status });
    }
  }
  return faits;
}
