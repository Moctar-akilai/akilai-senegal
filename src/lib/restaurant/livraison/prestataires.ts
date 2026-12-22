import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdresseCourse, ArticleCourse, DevisPrestataire, EtatCourse, Prestataire, Retrait, TailleColis } from "./livraison-commun";

// ============================================================================
// Interface commune des prestataires de livraison (migration 049). Chaque
// prestataire (Uber Direct : ../uber/connecteur.ts, Stuart :
// ../stuart/connecteur.ts) fournit son compte, le devis, la création, la
// lecture et l'annulation d'une course, et la lecture de ses webhooks, en
// renvoyant les statuts communs. Le reste (frais au client, planification,
// bascule vers l'autre prestataire, messages au client, alertes, mode
// manuel) est dans ./courses.ts.
// ============================================================================

export type CompteLivraison = {
  id: string;
  gestionnaire_id: string;
  etablissement_id: string;
  mode_test: boolean;
  telephone_retrait: string;
  // Notifications authentifiées configurées (relecture espacée).
  notifications: boolean;
};

export type DependancesPrestataire = { fetch?: typeof fetch; maintenant?: () => Date };

export type DemandeDevis = { retrait: Retrait; adresse: AdresseCourse; telephoneClient: string | null; sousTotal: number; pretLe: Date | null; maintenant: Date; taille: TailleColis };

export type DemandeCourse = {
  retrait: Retrait & { etablissement: string };
  adresse: AdresseCourse;
  commande: { id: string; numero: string; numeroBrut: number; nomClient: string | null; telephoneClient: string; articles: ArticleCourse[]; total: number; remarque: string | null; pretLe: Date | null };
  devisId: string | null;
  reference: string;
  taille: TailleColis;
  maintenant: Date;
};

export type CourseExistante = { id: string; job_id: string | null };

export type Connecteur<C extends CompteLivraison = CompteLivraison> = {
  prestataire: Prestataire;
  // Table du compte (correction du mode test constaté, dernier webhook).
  table: "restaurant_uber_direct" | "restaurant_stuart";
  lireCompte: (supabase: SupabaseClient, etablissementId: string, gestionnaireId?: string) => Promise<C | null>;
  devis: (supabase: SupabaseClient, compte: C, d: DemandeDevis, deps: DependancesPrestataire) => Promise<DevisPrestataire>;
  creer: (supabase: SupabaseClient, compte: C, d: DemandeCourse, deps: DependancesPrestataire) => Promise<EtatCourse>;
  lire: (supabase: SupabaseClient, compte: C, course: CourseExistante, deps: DependancesPrestataire) => Promise<EtatCourse>;
  annuler: (supabase: SupabaseClient, compte: C, course: CourseExistante, motif: "restaurant" | "commande_annulee", deps: DependancesPrestataire) => Promise<EtatCourse>;
  // Événement enregistré par la réception signée → course concernée et son
  // état ; null si l'événement ne concerne pas ce compte.
  lireEvenement: (charge: Record<string, unknown>, compte: C) => { livraisonId: string; etat: EtatCourse } | null;
};

export type Connecteurs = Record<Prestataire, Connecteur>;

// Chargés à la demande (évite les dépendances circulaires).
export async function connecteursParDefaut(): Promise<Connecteurs> {
  const [{ connecteurUber }, { connecteurStuart }] = await Promise.all([import("../uber/connecteur"), import("../stuart/connecteur")]);
  return { uber_direct: connecteurUber as unknown as Connecteur, stuart: connecteurStuart as unknown as Connecteur };
}

// Prestataires connectés d'un établissement (compte présent).
export async function prestatairesConnectes(supabase: SupabaseClient, etablissementId: string, gestionnaireId: string) {
  const [u, s] = await Promise.all([
    supabase.from("restaurant_uber_direct").select("id").eq("etablissement_id", etablissementId).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    supabase.from("restaurant_stuart").select("id").eq("etablissement_id", etablissementId).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
  ]);
  const r: Prestataire[] = [];
  if (u.data) r.push("uber_direct");
  if (s.data) r.push("stuart");
  return r;
}
