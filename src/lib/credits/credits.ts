import type { SupabaseClient } from "@supabase/supabase-js";
import { libelleCredits, paysDuNumero, type ModeCredits, type ModuleCredits } from "./credits-commun";

export { paysDuNumero };
export type { ModeCredits, ModuleCredits };

// ============================================================================
// Crédits (version 1, migration 031).
//
// - comptes_credits : solde par compte ; mouvements_credits : registre
//   (crédit, débit, remboursement) avec motif, module, référence de l'action
//   et lien vers le coût réel du fournisseur (couts_messages).
// - tarifs_credits : coût en crédits et coût fournisseur estimé de chaque
//   action (message de modèle par catégorie et par pays), réglés dans le
//   backoffice. Aucune valeur n'est figée dans le code : un tarif absent
//   coûte 0 crédit et n'a pas d'estimation.
// - credits_parametres.mode : « mesure » (par défaut : on calcule, on affiche
//   et on enregistre les débits sans jamais bloquer, le solde peut devenir
//   négatif) ou « actif » (le débit est refusé avant l'action si le solde
//   est insuffisant).
// - Un message est débité AVANT l'envoi (réservation) puis remboursé si
//   Twilio le refuse ou si Meta ne le livre pas (Meta ne facture que les
//   messages livrés).
// - Toutes les écritures passent par la fonction appliquer_mouvement_credits
//   (verrou sur le compte, un seul débit par action, un seul remboursement
//   par débit).
// ============================================================================

export const ACTION_MESSAGE_MODELE = "message_modele";

export class ErreurCredits extends Error {
  statut = 402;
  constructor(message: string) {
    super(message);
    this.name = "ErreurCredits";
  }
}

export type ParametresCredits = { mode: ModeCredits; seuilAlerteDefaut: number };

export async function lireParametresCredits(supabase: SupabaseClient): Promise<ParametresCredits> {
  const { data } = await supabase.from("credits_parametres").select("mode, seuil_alerte_defaut").eq("id", true).maybeSingle();
  const ligne = data as { mode: string; seuil_alerte_defaut: number | string } | null;
  return {
    mode: ligne?.mode === "actif" ? "actif" : "mesure",
    seuilAlerteDefaut: Number(ligne?.seuil_alerte_defaut ?? 0) || 0,
  };
}

export type Tarif = {
  id: string;
  action: string;
  categorie: string | null;
  pays: string;
  credits: number;
  cout_fournisseur_estime: number | null;
  devise: string;
};

export async function lireTarifs(supabase: SupabaseClient, action: string): Promise<Tarif[]> {
  const { data, error } = await supabase
    .from("tarifs_credits")
    .select("id, action, categorie, pays, credits, cout_fournisseur_estime, devise")
    .eq("action", action)
    .eq("actif", true);
  if (error) throw new Error(`Lecture des tarifs impossible (${error.code ?? "?"})`);
  return ((data ?? []) as Tarif[]).map((t) => ({
    ...t,
    credits: Number(t.credits) || 0,
    cout_fournisseur_estime: t.cout_fournisseur_estime === null ? null : Number(t.cout_fournisseur_estime),
  }));
}

// Tarif d'un pays, sinon celui des « autres pays » (*).
export function tarifPour(tarifs: Tarif[], categorie: string | null, pays: string): Tarif | null {
  const memeCategorie = tarifs.filter((t) => (t.categorie ?? null) === (categorie ?? null));
  return memeCategorie.find((t) => t.pays === pays) ?? memeCategorie.find((t) => t.pays === "*") ?? null;
}

export type Estimation = { credits: number; cout: number; devise: string; messages: number; sansTarif: number };

// Coût d'un lot de modèles d'une catégorie vers une liste de numéros.
export function estimerModeles(tarifs: Tarif[], categorie: string, telephones: (string | null)[]): Estimation {
  let credits = 0;
  let cout = 0;
  let sansTarif = 0;
  let devise = "USD";
  for (const tel of telephones) {
    const tarif = tarifPour(tarifs, categorie, paysDuNumero(tel));
    if (!tarif) {
      sansTarif++;
      continue;
    }
    credits += tarif.credits;
    cout += tarif.cout_fournisseur_estime ?? 0;
    devise = tarif.devise;
  }
  return { credits: arrondi(credits), cout: Math.round(cout * 100000) / 100000, devise, messages: telephones.length, sansTarif };
}

function arrondi(n: number) {
  return Math.round(n * 1000) / 1000;
}

export async function estimerModeleVers(supabase: SupabaseClient, categorie: string, telephone: string | null) {
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  return estimerModeles(tarifs, categorie, [telephone]);
}

export type CompteCredits = { solde: number; seuilAlerte: number };

export async function lireCompteCredits(supabase: SupabaseClient, gestionnaireId: string): Promise<CompteCredits> {
  const [{ data }, parametres] = await Promise.all([
    supabase.from("comptes_credits").select("solde, seuil_alerte").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    lireParametresCredits(supabase),
  ]);
  const ligne = data as { solde: number | string; seuil_alerte: number | string | null } | null;
  return {
    solde: Number(ligne?.solde ?? 0) || 0,
    seuilAlerte: ligne?.seuil_alerte === null || ligne?.seuil_alerte === undefined ? parametres.seuilAlerteDefaut : Number(ligne.seuil_alerte),
  };
}

type ResultatRpc = { mouvement_id: string | null; solde: number | string; refuse: boolean; doublon: boolean };

async function appliquer(
  supabase: SupabaseClient,
  p: {
    gestionnaireId: string;
    type: "credit" | "debit" | "remboursement";
    montant: number;
    motif: string;
    module: ModuleCredits;
    action?: string | null;
    referenceType?: string | null;
    referenceId?: string | null;
    coutMessageId?: string | null;
    origine?: string | null;
    auteurId?: string | null;
    bloquer?: boolean;
    mode: ModeCredits;
  }
) {
  const { data, error } = await supabase.rpc("appliquer_mouvement_credits", {
    p_gestionnaire: p.gestionnaireId,
    p_type: p.type,
    p_montant: p.montant,
    p_motif: p.motif,
    p_module: p.module,
    p_action: p.action ?? null,
    p_reference_type: p.referenceType ?? null,
    p_reference_id: p.referenceId ?? null,
    p_cout_message_id: p.coutMessageId ?? null,
    p_origine: p.origine ?? null,
    p_auteur: p.auteurId ?? null,
    p_bloquer: p.bloquer ?? false,
    p_mode: p.mode,
  });
  if (error) throw new Error(`Mouvement de crédits impossible (${error.code ?? "?"})`);
  const ligne = (Array.isArray(data) ? data[0] : data) as ResultatRpc | null;
  return {
    mouvementId: ligne?.mouvement_id ?? null,
    solde: Number(ligne?.solde ?? 0) || 0,
    refuse: !!ligne?.refuse,
    doublon: !!ligne?.doublon,
  };
}

export type DemandeDebit = {
  gestionnaireId: string;
  montant: number;
  motif: string;
  module: ModuleCredits;
  action?: string;
  referenceType: string;
  referenceId: string;
};

export type ResultatDebit = { autorise: boolean; mode: ModeCredits; mouvementId: string | null; solde: number; message: string | null };

export function messageSoldeInsuffisant(montant: number, solde: number) {
  return `Solde de crédits insuffisant : cette action coûte ${formaterCredits(montant)} et votre solde est de ${formaterCredits(solde)}. Contactez AkilAI pour recharger votre compte.`;
}

export const formaterCredits = libelleCredits;

async function debitExistant(supabase: SupabaseClient, referenceType: string, referenceId: string) {
  const { data } = await supabase
    .from("mouvements_credits")
    .select("id")
    .eq("type", "debit")
    .eq("reference_type", referenceType)
    .eq("reference_id", referenceId)
    .maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

// Débit avant l'action. En mode actif, refus propre si le solde est
// insuffisant ; en mode mesure, toujours autorisé.
export async function debiterCredits(supabase: SupabaseClient, demande: DemandeDebit): Promise<ResultatDebit> {
  const { mode } = await lireParametresCredits(supabase);
  if (!(demande.montant > 0)) return { autorise: true, mode, mouvementId: null, solde: 0, message: null };
  const existant = await debitExistant(supabase, demande.referenceType, demande.referenceId);
  if (existant) return { autorise: true, mode, mouvementId: existant, solde: 0, message: null };
  const r = await appliquer(supabase, { ...demande, type: "debit", bloquer: mode === "actif", mode });
  if (r.refuse) return { autorise: false, mode, mouvementId: null, solde: r.solde, message: messageSoldeInsuffisant(demande.montant, r.solde) };
  if (r.doublon) {
    // Déjà débité (nouvel essai du même envoi) : pas de second débit.
    return { autorise: true, mode, mouvementId: await debitExistant(supabase, demande.referenceType, demande.referenceId), solde: r.solde, message: null };
  }
  await verifierAlerteSolde(supabase, demande.gestionnaireId, r.solde);
  return { autorise: true, mode, mouvementId: r.mouvementId, solde: r.solde, message: null };
}

// Vérification sans écriture (affichage, récapitulatif de campagne).
export async function soldeSuffisant(supabase: SupabaseClient, gestionnaireId: string, montant: number) {
  const [{ mode }, compte] = await Promise.all([lireParametresCredits(supabase), lireCompteCredits(supabase, gestionnaireId)]);
  return { mode, solde: compte.solde, suffisant: mode === "mesure" || compte.solde >= montant };
}

// Remboursement du débit d'une action (une seule fois).
export async function rembourserCredits(
  supabase: SupabaseClient,
  p: { gestionnaireId: string; referenceType: string; referenceId: string; motif: string }
) {
  const { data } = await supabase
    .from("mouvements_credits")
    .select("id, montant, module, mode")
    .eq("gestionnaire_id", p.gestionnaireId)
    .eq("type", "debit")
    .eq("reference_type", p.referenceType)
    .eq("reference_id", p.referenceId)
    .maybeSingle();
  const debit = data as { id: string; montant: number | string; module: ModuleCredits; mode: ModeCredits } | null;
  if (!debit) return false;
  const r = await appliquer(supabase, {
    gestionnaireId: p.gestionnaireId,
    type: "remboursement",
    montant: Number(debit.montant),
    motif: p.motif,
    module: debit.module,
    referenceType: p.referenceType,
    referenceId: p.referenceId,
    origine: debit.id,
    mode: debit.mode,
  });
  if (!r.doublon) await verifierAlerteSolde(supabase, p.gestionnaireId, r.solde);
  return !r.doublon;
}

// Rappel de statut Twilio « échec / non livré » : rembourse le débit lié à
// ce message (via couts_messages).
export async function rembourserParMessageSid(supabase: SupabaseClient, messageSid: string, codeErreur: string | null) {
  const { data: cout } = await supabase
    .from("couts_messages")
    .select("id, gestionnaire_id")
    .eq("identifiant_fournisseur", messageSid)
    .maybeSingle();
  const ligne = cout as { id: string; gestionnaire_id: string } | null;
  if (!ligne) return false;
  const { data } = await supabase
    .from("mouvements_credits")
    .select("reference_type, reference_id")
    .eq("cout_message_id", ligne.id)
    .eq("type", "debit")
    .maybeSingle();
  const debit = data as { reference_type: string | null; reference_id: string | null } | null;
  if (!debit?.reference_type || !debit.reference_id) return false;
  return rembourserCredits(supabase, {
    gestionnaireId: ligne.gestionnaire_id,
    referenceType: debit.reference_type,
    referenceId: debit.reference_id,
    motif: `Message non livré${codeErreur ? ` (code ${codeErreur})` : ""} : crédits rendus`,
  });
}

export async function lierCoutAuDebit(supabase: SupabaseClient, mouvementId: string | null, coutMessageId: string | null) {
  if (!mouvementId || !coutMessageId) return;
  const { error } = await supabase.from("mouvements_credits").update({ cout_message_id: coutMessageId }).eq("id", mouvementId);
  if (error) console.error("[credits] Lien coût / débit impossible", { mouvement: mouvementId, code: error.code });
}

// Ajout manuel depuis le backoffice.
export async function crediterManuellement(
  supabase: SupabaseClient,
  p: { gestionnaireId: string; montant: number; motif: string; auteurId: string }
) {
  const { mode } = await lireParametresCredits(supabase);
  const r = await appliquer(supabase, {
    gestionnaireId: p.gestionnaireId,
    type: p.montant > 0 ? "credit" : "debit",
    montant: Math.abs(p.montant),
    motif: p.motif,
    module: "manuel",
    auteurId: p.auteurId,
    mode,
  });
  await verifierAlerteSolde(supabase, p.gestionnaireId, r.solde);
  return r.solde;
}

// Alerte de solde faible : une notification quand le solde passe sous le
// seuil, réarmée quand il remonte au-dessus.
export async function verifierAlerteSolde(supabase: SupabaseClient, gestionnaireId: string, solde: number) {
  try {
    const [{ data }, parametres] = await Promise.all([
      supabase.from("comptes_credits").select("seuil_alerte, alerte_le").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
      lireParametresCredits(supabase),
    ]);
    const compte = data as { seuil_alerte: number | string | null; alerte_le: string | null } | null;
    if (!compte) return;
    const seuil = compte.seuil_alerte === null ? parametres.seuilAlerteDefaut : Number(compte.seuil_alerte);
    if (solde < seuil && !compte.alerte_le) {
      await supabase.from("comptes_credits").update({ alerte_le: new Date().toISOString() }).eq("gestionnaire_id", gestionnaireId);
      await supabase.from("notifications").insert({
        gestionnaire_id: gestionnaireId,
        type: "credits_faibles",
        titre: "Solde de crédits faible",
        message: `Il vous reste ${formaterCredits(solde)}. ${
          parametres.mode === "actif"
            ? "Les envois payants seront refusés quand le solde sera épuisé."
            : "Pensez à recharger votre compte."
        }`,
        lien: "/dashboard/credits",
      });
    } else if (solde >= seuil && compte.alerte_le) {
      await supabase.from("comptes_credits").update({ alerte_le: null }).eq("gestionnaire_id", gestionnaireId);
    }
  } catch (erreur) {
    console.error("[credits] Vérification du seuil impossible", { erreur: (erreur as Error)?.name });
  }
}
