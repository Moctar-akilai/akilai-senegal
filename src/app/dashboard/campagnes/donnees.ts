import type { SupabaseClient } from "@supabase/supabase-js";
import { categorieEffective, type Bouton, type Categorie } from "@/lib/whatsapp/modeles-commun";
import type { FiltresSegment } from "@/lib/campagnes/segments-commun";
import type { Correspondances } from "@/lib/campagnes/campagnes-commun";
import { etiquettesDuCompte } from "@/lib/crm/contacts";

// Lectures communes aux écrans Campagnes (serveur uniquement).

export type NumeroCampagne = { id: string; numero: string | null; enLigne: boolean };
export type ModeleCampagne = {
  id: string;
  numeroId: string;
  nom: string;
  corps: string;
  categorie: Categorie;
  entete: string | null;
  pied: string | null;
  boutons: Bouton[];
};
export type SegmentVue = {
  id: string;
  nom: string;
  type: "dynamique" | "statique";
  description: string | null;
  filtres: FiltresSegment;
  nbContacts: number | null;
  calculeLe: string | null;
  creeLe: string;
};
export type CampagneFormulaire = {
  id: string;
  nom: string;
  channelAccountId: string | null;
  modeleId: string | null;
  segmentId: string | null;
  variables: Correspondances;
  programmeeLe: string | null;
};

export async function lireDonneesFormulaire(supabase: SupabaseClient, gestionnaireId: string) {
  const [{ data: numeros }, { data: segments }, { data: parametres }] = await Promise.all([
    supabase
      .from("channel_accounts")
      .select("id, numero_e164, statut")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("canal", "whatsapp")
      .eq("numero_interne", false)
      .neq("statut", "deconnecte")
      .order("created_at", { ascending: true }),
    supabase
      .from("segments_contacts")
      .select("id, nom, type, description, filtres, nb_contacts, calcule_le, created_at")
      .eq("gestionnaire_id", gestionnaireId)
      .order("created_at", { ascending: false }),
    supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
  ]);
  const ids = (numeros ?? []).map((n) => n.id);
  const { data: modeles } = ids.length
    ? await supabase
        .from("modeles_whatsapp")
        .select("id, channel_account_id, nom, corps, categorie, categorie_meta, entete, pied, boutons")
        .eq("gestionnaire_id", gestionnaireId)
        .in("channel_account_id", ids)
        .neq("origine", "interne")
        .eq("statut", "approuve")
        .order("created_at", { ascending: false })
    : { data: [] };

  return {
    fuseau: (parametres?.fuseau_horaire as string | undefined) ?? "Africa/Dakar",
    numeros: (numeros ?? []).map((n): NumeroCampagne => ({ id: n.id, numero: n.numero_e164, enLigne: n.statut === "en_ligne" })),
    modeles: (modeles ?? []).map(
      (m): ModeleCampagne => ({
        id: m.id,
        numeroId: m.channel_account_id,
        nom: m.nom,
        corps: m.corps,
        categorie: categorieEffective({ categorie: m.categorie as Categorie, categorie_meta: (m.categorie_meta as Categorie | null) ?? null }),
        entete: (m.entete as string | null) ?? null,
        pied: (m.pied as string | null) ?? null,
        boutons: (Array.isArray(m.boutons) ? m.boutons : []) as Bouton[],
      })
    ),
    segments: (segments ?? []).map(
      (s): SegmentVue => ({
        id: s.id,
        nom: s.nom,
        type: s.type === "statique" ? "statique" : "dynamique",
        description: s.description ?? null,
        filtres: (s.filtres ?? {}) as FiltresSegment,
        nbContacts: s.nb_contacts,
        calculeLe: s.calcule_le,
        creeLe: s.created_at,
      })
    ),
  };
}

// Étiquettes utilisées (fiches et conversations) pour les filtres de segment.
export async function lireEtiquettesUtilisees(supabase: SupabaseClient, gestionnaireId: string) {
  return etiquettesDuCompte(supabase, gestionnaireId);
}
