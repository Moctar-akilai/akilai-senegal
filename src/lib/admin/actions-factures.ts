import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  changerPaiement,
  changerSuspension,
  creerAvoir,
  emettreFacture,
  lireCompteFacture,
  lireFacture,
  preparerBrouillon,
  preparerBrouillonTest,
  recalculerRestriction,
  traiterTachesAbonnements,
} from "@/lib/abonnements/factures";
import { periodeCourante } from "@/lib/abonnements/factures-commun";

// ============================================================================
// Actions du backoffice pour les factures d'abonnement (migration 079).
// Appelé par /api/admin/write après getAdminActuel().
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };
const erreur = (message: string, status = 400) => NextResponse.json<Reponse>({ ok: false, error: message }, { status });
const ok = <T,>(data: T) => NextResponse.json<Reponse<T>>({ ok: true, data });
const texte = (v: unknown) => (typeof v === "string" ? v : "");

export const estActionFactures = (action: string) => action.startsWith("facture.") || action.startsWith("factures.") || action === "client.facturationActive";

export async function traiterActionFactures(action: string, body: Record<string, unknown>, adminId: string, supabase: SupabaseClient): Promise<NextResponse> {
  switch (action) {
    case "factures.parametres": {
      const delai = Number(body.delaiPaiementJours);
      if (!Number.isInteger(delai) || delai < 0 || delai > 60) return erreur("Délai de paiement invalide (0 à 60 jours).");
      const { error } = await supabase
        .from("parametres_abonnements")
        .update({ generation_auto: body.generationAuto !== false, relances_actives: body.relancesActives === true, delai_paiement_jours: delai, prorata_premier_mois: body.prorataPremierMois !== false, updated_at: new Date().toISOString(), updated_by: adminId })
        .eq("id", true);
      if (error) return erreur("Enregistrement impossible.", 500);
      // Activer ou couper les relances change aussitôt les restrictions.
      const { data: comptes } = await supabase.from("parametres_compte").select("gestionnaire_id");
      for (const c of comptes ?? []) await recalculerRestriction(supabase, c.gestionnaire_id as string);
      return ok(undefined);
    }

    // Passage immédiat de la tâche horaire (factures du mois, relances).
    case "factures.generer": {
      const bilan = await traiterTachesAbonnements(supabase);
      return ok(bilan);
    }

    case "facture.brouillon": {
      const gestionnaireId = texte(body.gestionnaireId);
      if (!gestionnaireId) return erreur("Compte requis.");
      const compte = await lireCompteFacture(supabase, gestionnaireId);
      if (!compte) return erreur("Compte introuvable.", 404);
      const periode = /^\d{4}-\d{2}-01$/.test(texte(body.periode)) ? texte(body.periode) : periodeCourante(new Date(), compte.fuseau);
      const f = await preparerBrouillon(supabase, gestionnaireId, periode);
      if (!f) return erreur("Brouillon impossible.", 500);
      return ok({ id: f.id, statut: f.statut });
    }

    // Brouillon de TEST : formule, devise et établissements choisis, jamais émis.
    case "factures.test": {
      const gestionnaireId = texte(body.gestionnaireId);
      if (!gestionnaireId) return erreur("Compte requis.");
      const compte = await lireCompteFacture(supabase, gestionnaireId);
      if (!compte) return erreur("Compte introuvable.", 404);
      const devise = body.devise === "EUR" ? "EUR" : "XOF";
      const etablissements = Array.isArray(body.etablissements) ? body.etablissements.filter((e): e is string => typeof e === "string").slice(0, 50) : null;
      const periode = /^\d{4}-\d{2}-01$/.test(texte(body.periode)) ? texte(body.periode) : periodeCourante(new Date(), compte.fuseau);
      const f = await preparerBrouillonTest(supabase, gestionnaireId, periode, { offreCode: texte(body.offreCode) || compte.plan, devise, etablissements: etablissements?.length ? etablissements : null });
      if (!f) return erreur("Brouillon de test impossible.", 500);
      return ok({ id: f.id });
    }

    case "facture.recalculer": {
      const f = await lireFacture(supabase, texte(body.id));
      if (!f || f.statut !== "brouillon") return erreur("Seul un brouillon se recalcule.");
      if (f.test) return erreur("Brouillon de TEST : refaites-le depuis le formulaire de test.");
      await preparerBrouillon(supabase, f.gestionnaire_id, f.periode);
      return ok(undefined);
    }

    case "facture.emettre": {
      const r = await emettreFacture(supabase, texte(body.id), { manuelle: true });
      return r.ok ? ok({ numero: r.numero }) : erreur(r.erreur, 409);
    }

    case "facture.supprimerBrouillon": {
      const f = await lireFacture(supabase, texte(body.id));
      if (!f || f.statut !== "brouillon") return erreur("Seul un brouillon se supprime.");
      await supabase.from("commandes_facturees").delete().eq("facture_id", f.id);
      const { error } = await supabase.from("factures_abonnement").delete().eq("id", f.id).eq("statut", "brouillon");
      if (error) return erreur("Suppression impossible.", 500);
      return ok(undefined);
    }

    case "facture.payee":
    case "facture.nonPayee": {
      const r = await changerPaiement(supabase, texte(body.id), action === "facture.payee");
      return r.ok ? ok(undefined) : erreur(r.erreur, 409);
    }

    case "facture.avoir": {
      const motif = texte(body.motif).trim();
      if (motif.length < 3) return erreur("Indiquez le motif de l'avoir.");
      const r = await creerAvoir(supabase, texte(body.id), motif);
      return r.ok ? ok({ numero: r.numero }) : erreur(r.erreur, 409);
    }

    // « Suspendre la suspension » : la prise de commande n'est pas coupée à
    // J+30 pour cette facture (rétablissable).
    case "facture.suspendreSuspension":
    case "facture.retablirSuspension": {
      const r = await changerSuspension(supabase, texte(body.id), action === "facture.suspendreSuspension", adminId);
      return r.ok ? ok(undefined) : erreur(r.erreur, 409);
    }

    case "client.facturationActive": {
      const gestionnaireId = texte(body.gestionnaireId);
      const adresse = texte(body.adresseFacturation).trim();
      if (!gestionnaireId) return erreur("Compte requis.");
      if (adresse.length > 300) return erreur("Adresse trop longue (300 caractères).");
      const active = body.facturationActive === true;
      const { data: avant } = await supabase.from("parametres_compte").select("facturation_active, facturation_active_le").eq("gestionnaire_id", gestionnaireId).maybeSingle();
      // Date d'activation (prorata du premier mois) : posée à la première
      // activation, gardée si la facturation reste active.
      const activeLe = active ? (avant?.facturation_active && avant.facturation_active_le ? avant.facturation_active_le : new Date().toISOString()) : null;
      const { data, error } = await supabase
        .from("parametres_compte")
        .update({ facturation_active: active, facturation_active_le: activeLe, adresse_facturation: adresse || null })
        .eq("gestionnaire_id", gestionnaireId)
        .select("gestionnaire_id");
      if (error) return erreur("Enregistrement impossible.", 500);
      if (!data?.length) return erreur("Compte introuvable.", 404);
      return ok(undefined);
    }
  }
  return erreur("Action inconnue.");
}
