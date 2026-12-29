import { enLigneParDefaut, paiementFrance } from "@/lib/restaurant/commandes-commun";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { urlApplication } from "@/lib/url-application";
import { exigerEtablissement } from "../menu";
import {
  creerLien,
  creerWebhookStripe,
  ErreurFournisseur,
  supprimerWebhookStripe,
  verifierCles,
  type Cles,
  type DependancesFournisseurs,
  type LienCree,
} from "./fournisseurs";
import { apercuCle, DEFINITIONS_PAIEMENT, FOURNISSEURS_PAIEMENT, modeTestDepuisCles, validerClesForme, type Fournisseur, type ModeNotification } from "./paiements-commun";

// ============================================================================
// Module Restaurant, R1-c (migration 046) : comptes de paiement des
// établissements (connexion, vérification, déconnexion) et création des liens
// de paiement. Les clés sont chiffrées (AES-256-GCM) dans
// restaurant_comptes_paiement, table sans accès client ; elles ne sont jamais
// renvoyées au navigateur ni écrites dans les journaux.
// ============================================================================

export type ComptePublic = {
  id: string;
  fournisseur: Fournisseur;
  mode_test: boolean;
  cle_apercu: string | null;
  notification: ModeNotification;
  statut: "connecte" | "erreur";
  derniere_erreur: string | null;
  verifie_le: string | null;
  created_at: string;
  url_notification: string;
};

export type CompteAvecCles = ComptePublic & { gestionnaire_id: string; etablissement_id: string; cles: Cles & { webhook_secret?: string }; webhook_id: string | null };

const COLONNES_PUBLIQUES = "id, gestionnaire_id, etablissement_id, fournisseur, mode_test, cle_apercu, notification, statut, derniere_erreur, verifie_le, created_at, webhook_id";

export const urlNotificationPaiement = (f: Fournisseur, etablissementId: string) => `${urlApplication()}/api/restaurant/paiement/${f}/${etablissementId}`;
export const urlRetourPaiement = () => `${urlApplication()}/paiement/merci`;

function publier(l: Record<string, unknown>): ComptePublic {
  const f = l.fournisseur as Fournisseur;
  return {
    id: l.id as string,
    fournisseur: f,
    mode_test: l.mode_test === true,
    cle_apercu: (l.cle_apercu as string | null) ?? null,
    notification: (l.notification as ModeNotification) ?? "verification",
    statut: l.statut === "erreur" ? "erreur" : "connecte",
    derniere_erreur: (l.derniere_erreur as string | null) ?? null,
    verifie_le: (l.verifie_le as string | null) ?? null,
    created_at: l.created_at as string,
    url_notification: urlNotificationPaiement(f, l.etablissement_id as string),
  };
}

// Informations affichables (sans clé) des comptes du gestionnaire, par établissement.
export async function comptesPaiement(supabase: SupabaseClient, gestionnaireId: string): Promise<Record<string, ComptePublic>> {
  const { data } = await supabase.from("restaurant_comptes_paiement").select(COLONNES_PUBLIQUES).eq("gestionnaire_id", gestionnaireId).limit(20);
  const r: Record<string, ComptePublic> = {};
  for (const l of (data ?? []) as Record<string, unknown>[]) r[l.etablissement_id as string] = publier(l);
  return r;
}

function avecCles(l: Record<string, unknown>): CompteAvecCles | null {
  try {
    const cles = JSON.parse(dechiffrerCleApi(l.cles_chiffrees as string)) as Cles;
    return { ...publier(l), gestionnaire_id: l.gestionnaire_id as string, etablissement_id: l.etablissement_id as string, webhook_id: (l.webhook_id as string | null) ?? null, cles };
  } catch {
    console.error("[restaurant] Clés de paiement illisibles", { compte: l.id });
    return null;
  }
}

export async function compteAvecCles(supabase: SupabaseClient, filtre: { id?: string; etablissementId?: string; gestionnaireId?: string }): Promise<CompteAvecCles | null> {
  let q = supabase.from("restaurant_comptes_paiement").select(`${COLONNES_PUBLIQUES}, cles_chiffrees`);
  if (filtre.id) q = q.eq("id", filtre.id);
  if (filtre.etablissementId) q = q.eq("etablissement_id", filtre.etablissementId);
  if (filtre.gestionnaireId) q = q.eq("gestionnaire_id", filtre.gestionnaireId);
  const { data } = await q.maybeSingle();
  return data ? avecCles(data as Record<string, unknown>) : null;
}

export class ErreurPaiement extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurPaiement";
  }
}

// --- Connexion ----------------------------------------------------------------------

export async function connecterComptePaiement(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesFournisseurs = {}): Promise<ComptePublic> {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  const fournisseur = body.fournisseur as Fournisseur;
  if (!FOURNISSEURS_PAIEMENT.includes(fournisseur)) throw new ErreurPaiement("Fournisseur de paiement inconnu.");
  const def = DEFINITIONS_PAIEMENT[fournisseur];
  if (!def.devises.includes(e.devise)) throw new ErreurPaiement(`${def.nom} n'accepte pas la devise de cet établissement (${e.devise === "EUR" ? "euro" : "franc CFA"}).`);
  const cles = validerClesForme(fournisseur, body.cles);
  if (typeof cles === "string") throw new ErreurPaiement(cles);
  const test = modeTestDepuisCles(fournisseur, cles);

  try {
    await verifierCles(fournisseur, cles, test, deps);
  } catch (erreur) {
    if (erreur instanceof ErreurFournisseur) throw new ErreurPaiement(erreur.message, erreur.status === 502 ? 502 : 400);
    throw erreur;
  }

  // Un seul compte par établissement : l'ancien est retiré (adresse de
  // notification Stripe supprimée, clés effacées).
  const ancien = await compteAvecCles(supabase, { etablissementId: e.id, gestionnaireId });
  if (ancien?.fournisseur === "stripe" && ancien.webhook_id) await supprimerWebhookStripe(ancien.cles, ancien.webhook_id, deps.fetch);
  if (ancien) await supabase.from("restaurant_comptes_paiement").delete().eq("id", ancien.id).eq("gestionnaire_id", gestionnaireId);

  const id = randomUUID();
  let notification: ModeNotification = fournisseur === "stripe" ? "verification" : "signature";
  let webhookId: string | null = null;
  const stockees: Cles = { ...cles };
  if (fournisseur === "stripe") {
    const webhook = await creerWebhookStripe(cles, urlNotificationPaiement("stripe", e.id), deps.fetch).catch(() => null);
    if (webhook) {
      notification = "webhook";
      webhookId = webhook.id;
      stockees.webhook_secret = webhook.secret;
    }
  }
  const maintenant = new Date().toISOString();
  const { data, error } = await supabase
    .from("restaurant_comptes_paiement")
    .insert({
      id,
      gestionnaire_id: gestionnaireId,
      etablissement_id: e.id,
      fournisseur,
      mode_test: test,
      cles_chiffrees: chiffrerCleApi(JSON.stringify(stockees)),
      cle_apercu: apercuCle(fournisseur === "paydunya" ? cles.prive : cles.cle),
      notification,
      webhook_id: webhookId,
      statut: "connecte",
      verifie_le: maintenant,
    })
    .select(COLONNES_PUBLIQUES)
    .single();
  if (error || !data) {
    if (webhookId) await supprimerWebhookStripe(cles, webhookId, deps.fetch);
    console.error("[restaurant] Compte de paiement non enregistré", { etablissement: e.id, code: error?.code });
    throw new ErreurPaiement("Enregistrement impossible. Réessayez.", 500);
  }
  // Règles du pays appliquées à la connexion : paiement en ligne jamais
  // réglé → valeurs par défaut (France : livraison payée en ligne avant
  // l'envoi) ; exception temporaire de démonstration (paiement à la
  // livraison en France sans paiement en ligne) retirée.
  const { data: ligne } = await supabase.from("restaurant_etablissements").select("devise, paiement").eq("id", e.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const actuel = ((ligne as { paiement?: Record<string, unknown> } | null)?.paiement ?? {}) as Record<string, unknown>;
  const devise = (ligne as { devise?: string } | null)?.devise ?? null;
  const paiement: Record<string, unknown> = { ...actuel };
  if (paiement.en_ligne === undefined) paiement.en_ligne = enLigneParDefaut(devise);
  if (paiement.exception_livraison === true) {
    paiement.exception_livraison = false;
    if (paiementFrance(devise)) paiement.a_la_livraison = false;
  }
  await supabase.from("restaurant_etablissements").update({ paiement_connecte: fournisseur, paiement }).eq("id", e.id).eq("gestionnaire_id", gestionnaireId);
  console.info("[restaurant] Compte de paiement connecté", { etablissement: e.id, fournisseur, test, notification });
  return publier(data as Record<string, unknown>);
}

export async function deconnecterComptePaiement(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>, deps: DependancesFournisseurs = {}) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissement_id);
  const compte = await compteAvecCles(supabase, { etablissementId: e.id, gestionnaireId });
  if (compte?.fournisseur === "stripe" && compte.webhook_id) await supprimerWebhookStripe(compte.cles, compte.webhook_id, deps.fetch);
  // Les clés sont effacées avec la ligne ; l'historique des paiements reste.
  await supabase.from("restaurant_comptes_paiement").delete().eq("etablissement_id", e.id).eq("gestionnaire_id", gestionnaireId);
  await supabase.from("restaurant_etablissements").update({ paiement_connecte: null }).eq("id", e.id).eq("gestionnaire_id", gestionnaireId);
  console.info("[restaurant] Compte de paiement déconnecté", { etablissement: e.id });
}

// --- Lien de paiement d'une commande -----------------------------------------------

export type EntreeLienCommande = {
  gestionnaireId: string;
  etablissementId: string;
  etablissementNom: string;
  commandeId: string;
  reference: string;
  montant: number;
  devise: "XOF" | "EUR";
  delaiMinutes: number;
  client: { nom: string | null; telephone: string | null; email: string | null };
  maintenant: Date;
};

export type LienCommande = LienCree & { compte: CompteAvecCles; expireLe: Date };

export async function preparerLienCommande(supabase: SupabaseClient, e: EntreeLienCommande, deps: DependancesFournisseurs = {}): Promise<LienCommande> {
  const compte = await compteAvecCles(supabase, { etablissementId: e.etablissementId, gestionnaireId: e.gestionnaireId });
  if (!compte) throw new ErreurPaiement("Aucun compte de paiement connecté pour cet établissement.", 409);
  const expireLe = new Date(e.maintenant.getTime() + e.delaiMinutes * 60_000);
  const lien = await creerLien(
    compte.fournisseur,
    compte.cles,
    {
      commandeId: e.commandeId,
      reference: e.reference,
      restaurant: e.etablissementNom,
      montant: e.montant,
      devise: e.devise,
      expireLe,
      maintenant: e.maintenant,
      urlRetour: urlRetourPaiement(),
      urlNotification: urlNotificationPaiement(compte.fournisseur, compte.etablissement_id),
      client: e.client,
      test: compte.mode_test,
    },
    deps
  );
  return { ...lien, compte, expireLe };
}

// Erreur technique du compte (clé révoquée…) : visible dans les réglages,
// une notification au plus par jour.
export async function signalerErreurCompte(supabase: SupabaseClient, compte: Pick<CompteAvecCles, "id" | "gestionnaire_id" | "etablissement_id" | "fournisseur">, message: string) {
  const { data } = await supabase.from("restaurant_comptes_paiement").select("statut, updated_at").eq("id", compte.id).maybeSingle();
  const l = data as { statut: string; updated_at: string } | null;
  await supabase.from("restaurant_comptes_paiement").update({ statut: "erreur", derniere_erreur: message.slice(0, 300), updated_at: new Date().toISOString() }).eq("id", compte.id);
  if (l?.statut === "erreur" && Date.now() - Date.parse(l.updated_at) < 24 * 3600_000) return;
  await supabase.from("notifications").insert({
    gestionnaire_id: compte.gestionnaire_id,
    type: "paiement_compte_erreur",
    titre: `Paiement en ligne : ${DEFINITIONS_PAIEMENT[compte.fournisseur].nom} refuse la connexion`,
    message: `${message} Vérifiez la connexion dans Restaurant → Réglages → Paiement.`,
    lien: `/dashboard/restaurant/reglages?vue=paiement&e=${compte.etablissement_id}`,
  });
}

export async function marquerCompteFonctionnel(supabase: SupabaseClient, compteId: string) {
  await supabase.from("restaurant_comptes_paiement").update({ statut: "connecte", derniere_erreur: null, verifie_le: new Date().toISOString() }).eq("id", compteId).eq("statut", "erreur");
}
