import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { crediterManuellement } from "@/lib/credits/credits";

// ============================================================================
// Actions du backoffice pour les crédits (migration 031) : mode global,
// seuil d'alerte par défaut, table des coûts et ajout manuel. Appelé par
// /api/admin/write après getAdminActuel().
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

export function estActionCredits(action: string) {
  return action.startsWith("credits.") || action.startsWith("tarif.");
}

function nombre(v: unknown) {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

export async function traiterActionCredits(
  action: string,
  body: Record<string, unknown>,
  adminId: string,
  supabase: SupabaseClient
): Promise<NextResponse> {
  const maintenant = new Date().toISOString();
  switch (action) {
    case "credits.setMode": {
      if (body.mode !== "mesure" && body.mode !== "actif") return erreur("Mode invalide.");
      const { error } = await supabase.from("credits_parametres").update({ mode: body.mode, updated_at: maintenant, updated_by: adminId }).eq("id", true);
      if (error) return erreur("Enregistrement impossible.", 500);
      return ok(undefined);
    }

    case "credits.setSeuilDefaut": {
      const seuil = nombre(body.seuil);
      if (seuil === null || seuil < 0 || seuil > 1_000_000) return erreur("Seuil invalide.");
      const { error } = await supabase
        .from("credits_parametres")
        .update({ seuil_alerte_defaut: seuil, updated_at: maintenant, updated_by: adminId })
        .eq("id", true);
      if (error) return erreur("Enregistrement impossible.", 500);
      return ok(undefined);
    }

    case "credits.crediter": {
      if (typeof body.gestionnaireId !== "string" || !body.gestionnaireId) return erreur("Compte requis.");
      const montant = nombre(body.montant);
      if (montant === null || montant === 0 || Math.abs(montant) > 1_000_000) return erreur("Montant invalide (positif pour ajouter, négatif pour retirer).");
      const motif = typeof body.motif === "string" ? body.motif.trim() : "";
      if (motif.length < 3 || motif.length > 200) return erreur("Indiquez un motif (3 à 200 caractères).");
      const { data: profil } = await supabase.from("profils").select("id").eq("id", body.gestionnaireId).maybeSingle();
      if (!profil) return erreur("Compte introuvable.", 404);
      try {
        const solde = await crediterManuellement(supabase, { gestionnaireId: body.gestionnaireId, montant, motif, auteurId: adminId });
        return ok({ solde });
      } catch (e) {
        console.error("[admin/write] credits.crediter", { erreur: (e as Error)?.name });
        return erreur("Opération impossible.", 500);
      }
    }

    case "tarif.enregistrer": {
      const act = typeof body.tarifAction === "string" ? body.tarifAction.trim() : "message_modele";
      const categorie = typeof body.categorie === "string" && body.categorie.trim() ? body.categorie.trim() : null;
      const pays = typeof body.pays === "string" ? body.pays.trim().toUpperCase() : "";
      const credits = nombre(body.credits);
      const cout = body.cout === null || body.cout === "" || body.cout === undefined ? null : nombre(body.cout);
      if (!/^[a-z0-9_]{1,60}$/.test(act)) return erreur("Action invalide (minuscules, chiffres et _).");
      if (categorie && !/^[a-z0-9_]{1,60}$/.test(categorie)) return erreur("Catégorie invalide.");
      if (pays !== "*" && !/^[A-Z]{2}$/.test(pays)) return erreur("Pays : code à deux lettres (SN, FR…) ou « * ».");
      if (credits === null || credits < 0 || credits > 100_000) return erreur("Nombre de crédits invalide.");
      if (cout !== null && (cout < 0 || cout > 100)) return erreur("Coût fournisseur invalide.");
      const ligne = {
        action: act,
        categorie,
        pays,
        credits,
        cout_fournisseur_estime: cout,
        libelle: typeof body.libelle === "string" ? body.libelle.trim().slice(0, 120) || null : null,
        actif: body.actif !== false,
        updated_at: maintenant,
        updated_by: adminId,
      };
      if (typeof body.id === "string" && body.id) {
        const { error } = await supabase.from("tarifs_credits").update(ligne).eq("id", body.id);
        if (error) return erreur(error.code === "23505" ? "Ce tarif existe déjà." : "Enregistrement impossible.", error.code === "23505" ? 409 : 500);
        return ok(undefined);
      }
      const { error } = await supabase.from("tarifs_credits").insert(ligne);
      if (error) return erreur(error.code === "23505" ? "Ce tarif existe déjà." : "Enregistrement impossible.", error.code === "23505" ? 409 : 500);
      return ok(undefined);
    }

    case "tarif.supprimer": {
      if (typeof body.id !== "string") return erreur("Requête invalide.");
      const { error } = await supabase.from("tarifs_credits").delete().eq("id", body.id);
      if (error) return erreur("Suppression impossible.", 500);
      return ok(undefined);
    }

    default:
      return erreur("Action inconnue.");
  }
}
