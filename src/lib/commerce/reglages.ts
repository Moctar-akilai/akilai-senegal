import type { SupabaseClient } from "@supabase/supabase-js";
import { MESSAGE_NUMERO_AUTRE_METIER } from "@/lib/commandes/metiers-commun";
import { enregistrerReglagesCommande, ErreurCommande, lireCommande, lireEtablissementCommande, numerosWhatsApp } from "@/lib/restaurant/commandes";
import { COLONNES_COMMANDE, MESSAGE_LIVRAISON_SANS_PAIEMENT, paiementsPossibles, type Commande } from "@/lib/restaurant/commandes-commun";
import { assurerModelesBoutique } from "@/lib/restaurant/modeles-suivi";
import { exigerBoutique } from "./catalogue";
import { validerReglagesBoutique } from "./commande-commun";

// Réglages de commande d'une boutique. Renvoie le numéro WhatsApp dont les
// modèles de suivi sont à soumettre, sinon null.
export async function enregistrerReglagesBoutique(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>): Promise<string | null> {
  const b = await exigerBoutique(supabase, gestionnaireId, body.etablissement_id);
  const valeurs = body.valeurs && typeof body.valeurs === "object" ? (body.valeurs as Record<string, unknown>) : {};
  if (body.section === "livraison") {
    // Livraison par vos livreurs ou organisée par vous (étape C2).
    if (!["livreurs", "prestataire"].includes(String(valeurs.expedition))) throw new ErreurCommande("Mode d'expédition invalide.");
    await enregistrerReglagesCommande(supabase, gestionnaireId, { etablissement_id: b.id, section: "livraison", valeurs: { ...valeurs, frais_mode: "zones" } });
    return null;
  }
  if (body.section === "paiement") {
    await enregistrerReglagesCommande(supabase, gestionnaireId, { etablissement_id: b.id, section: "paiement", valeurs });
    return null;
  }
  if (body.section !== "commande") throw new ErreurCommande("Section de réglages inconnue.");
  const r = validerReglagesBoutique(valeurs);
  if (typeof r === "string") throw new ErreurCommande(r);
  if (r.channel_account_id && !(await numerosWhatsApp(supabase, gestionnaireId)).some((n) => n.id === r.channel_account_id)) throw new ErreurCommande("Ce numéro WhatsApp n'est pas connecté à votre compte.");
  if (r.commandes_actives) {
    const { reglages } = await lireEtablissementCommande(supabase, gestionnaireId, b.id);
    if (r.modes.includes("livraison") && !reglages.livraison.zones.length) throw new ErreurCommande("Ajoutez au moins une zone de livraison (onglet Livraison) avant d'activer la livraison.");
    const payables = r.modes.filter((m) => paiementsPossibles(m, reglages.paiement, !!reglages.paiement_connecte).length);
    if (!payables.length) throw new ErreurCommande(r.modes.includes("livraison") && b.devise === "EUR" ? MESSAGE_LIVRAISON_SANS_PAIEMENT.replace("ci-dessous", "dans l'onglet Paiement") : "Choisissez un moyen de paiement (onglet Paiement) avant d'activer les commandes.");
  }
  const { error } = await supabase
    .from("restaurant_etablissements")
    .update({ ...r, updated_at: new Date().toISOString() })
    .eq("id", b.id)
    .eq("gestionnaire_id", gestionnaireId);
  if (error?.code === "23514") throw new ErreurCommande(MESSAGE_NUMERO_AUTRE_METIER, 409);
  if (error) throw new ErreurCommande("Enregistrement impossible.", 500);
  return r.commandes_actives ? r.channel_account_id : null;
}

export async function soumettreModelesBoutique(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string) {
  await assurerModelesBoutique(supabase, { gestionnaireId, channelAccountId }).catch((erreur) => console.error("[commerce] Modèles de suivi non soumis", { erreur: (erreur as Error)?.name }));
}

// Commandes en cours, quel que soit leur âge (un envoi peut durer plusieurs
// jours), remboursements à faire et commandes terminées depuis 24 h.
export async function commandesEnCours(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: string, maintenant = new Date()): Promise<Commande[]> {
  const base = () => supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", boutiqueId).eq("metier", "commerce");
  const [actives, finies, rembourser] = await Promise.all([
    base().in("statut", ["nouvelle", "acceptee", "en_preparation", "prete", "en_livraison"]).order("created_at").limit(500),
    base().eq("statut", "terminee").gte("terminee_le", new Date(maintenant.getTime() - 86_400_000).toISOString()).order("terminee_le", { ascending: false }).limit(50),
    base().eq("paiement_statut", "a_rembourser").in("statut", ["refusee", "annulee"]).order("created_at").limit(50),
  ]);
  return [...(rembourser.data ?? []), ...(actives.data ?? []), ...(finies.data ?? [])].map((l) => lireCommande(l as unknown as Record<string, unknown>));
}
