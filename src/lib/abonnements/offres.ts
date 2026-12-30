import type { SupabaseClient } from "@supabase/supabase-js";
import { estMetierCommande } from "@/lib/commandes/metiers-commun";
import type { FormuleEnPlus, Offre } from "./offres-commun";
import type { Emetteur, RegleTva } from "./fiscalite-commun";

// Formules d'abonnement (migration 078), lues côté serveur seulement.
export async function lireOffres(supabase: SupabaseClient): Promise<Offre[]> {
  const { data, error } = await supabase
    .from("offres_abonnement")
    .select("code, nom, famille, description, prix_mensuel_xof, prix_mensuel_eur, prix_commande_xof, prix_commande_eur, actif, ordre")
    .order("ordre")
    .order("code");
  if (error) {
    console.error("[abonnements] Lecture des formules impossible", error.message);
    return [];
  }
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return (data ?? []).map((o) => ({
    code: o.code,
    nom: o.nom,
    famille: estMetierCommande(o.famille) ? o.famille : "assistant",
    description: o.description,
    prix_mensuel_xof: n(o.prix_mensuel_xof),
    prix_mensuel_eur: n(o.prix_mensuel_eur),
    prix_commande_xof: Number(o.prix_commande_xof ?? 0),
    prix_commande_eur: Number(o.prix_commande_eur ?? 0),
    actif: !!o.actif,
    ordre: Number(o.ordre ?? 0),
  }));
}


// Formules des autres métiers (migration 084) : d'un compte, ou de tous.
export async function lireFormulesSupplementaires(supabase: SupabaseClient, gestionnaireId?: string): Promise<FormuleEnPlus[]> {
  let q = supabase.from("formules_supplementaires").select("gestionnaire_id, offre_code, famille, ajoutee_le");
  if (gestionnaireId) q = q.eq("gestionnaire_id", gestionnaireId);
  const { data, error } = await q.order("ajoutee_le");
  if (error) throw new Error(`formules_supplementaires : ${error.code}`);
  return (data ?? []) as FormuleEnPlus[];
}

export async function lireEmetteur(supabase: SupabaseClient): Promise<Emetteur | null> {
  const { data } = await supabase
    .from("emetteur_facturation")
    .select("raison_sociale, forme_juridique, adresse, pays, identifiants, email, telephone, conditions_paiement, mentions_pied")
    .maybeSingle();
  if (!data) return null;
  return { ...data, identifiants: Array.isArray(data.identifiants) ? (data.identifiants as Emetteur["identifiants"]) : [] };
}

export async function lireReglesTva(supabase: SupabaseClient): Promise<RegleTva[]> {
  const { data } = await supabase
    .from("regles_tva")
    .select("id, pays, type_client, libelle, taux, autoliquidation, exige_numero_tva, mention, actif")
    .order("pays")
    .order("type_client");
  return (data ?? []).map((r) => ({ ...r, type_client: r.type_client as RegleTva["type_client"], taux: Number(r.taux) }));
}
