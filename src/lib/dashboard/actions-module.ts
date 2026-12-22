import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ajouterSite,
  apercuSource,
  confirmerImportConnaissance,
  ErreurConnaissances,
  indexerSource,
  modifierSource,
  preparerImportConnaissance,
  supprimerSource,
  testerQuestion,
} from "@/lib/connaissances/connaissances";
import { csvDemandes, estStatutDemande, validerFormulaire, type ValeurDemande } from "@/lib/demandes/demandes-commun";
import { MAX_FERMETURES, MAX_MESSAGE, validerFermeture, validerPlages } from "@/lib/horaires/horaires-commun";
import { MAX_ADRESSES, validerAdresse } from "@/lib/localisation/adresses-commun";
import { lireFuseau } from "@/lib/campagnes/campagnes";

// ============================================================================
// Module général (migration 043) : base de connaissances, formulaire et
// demandes, horaires et fermetures, adresses. Toujours sur les lignes du
// compte de la session (gestionnaire_id venu de getGestionnaireActuel()).
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}
function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

const PREFIXES = ["connaissances.", "formulaire.", "demande.", "demandes.", "horaires.", "fermeture.", "adresse."];

export function estActionModule(action: string) {
  return PREFIXES.some((p) => action.startsWith(p));
}

const UUID = /^[0-9a-f-]{36}$/;

export async function traiterActionModule(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient) {
  try {
    return await traiter(action, body, gestionnaireId, supabase);
  } catch (e) {
    if (e instanceof ErreurConnaissances) return erreur(e.message, e.status);
    console.error("[module] Action en échec", { action, erreur: (e as Error)?.name });
    return erreur("Action impossible pour le moment.", 500);
  }
}

async function traiter(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient) {
  switch (action) {
    // --- Base de connaissances ---------------------------------------------
    case "connaissances.preparerImport":
      return ok(await preparerImportConnaissance(supabase, gestionnaireId, body));
    case "connaissances.confirmerImport": {
      const r = await confirmerImportConnaissance(supabase, gestionnaireId, body.id);
      if (r.type === "document") {
        const id = body.id as string;
        const contenu = r.contenu;
        after(() => indexerSource(supabase, gestionnaireId, id, { contenu }));
      }
      return ok({ statut: r.statut });
    }
    case "connaissances.ajouterSite": {
      const r = await ajouterSite(supabase, gestionnaireId, body);
      after(() => indexerSource(supabase, gestionnaireId, r.id));
      return ok({ id: r.id });
    }
    case "connaissances.supprimer":
      await supprimerSource(supabase, gestionnaireId, body.id);
      return ok(undefined);
    case "connaissances.modifier":
      await modifierSource(supabase, gestionnaireId, body);
      return ok(undefined);
    case "connaissances.apercu":
      return ok(await apercuSource(supabase, gestionnaireId, body.id));
    case "connaissances.tester":
      return ok(await testerQuestion(supabase, gestionnaireId, body.question));

    // --- Formulaire de demande ----------------------------------------------
    case "formulaire.enregistrer": {
      const f = validerFormulaire(body.formulaire);
      if (typeof f === "string") return erreur(f);
      const metier = typeof body.metier_code === "string" ? body.metier_code.slice(0, 40) : null;
      const { error } = await supabase
        .from("formulaires_demande")
        .upsert({ gestionnaire_id: gestionnaireId, ...f, metier_code: metier, updated_at: new Date().toISOString() }, { onConflict: "gestionnaire_id" });
      if (error) {
        console.error("[module] Formulaire non enregistré", { code: error.code });
        return erreur("Enregistrement impossible pour le moment.", 500);
      }
      return ok(undefined);
    }

    // --- Demandes -------------------------------------------------------------
    case "demande.modifier": {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return erreur("Requête invalide.");
      const maj: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.statut !== undefined) {
        if (!estStatutDemande(body.statut)) return erreur("Statut invalide.");
        maj.statut = body.statut;
        maj.traitee_le = body.statut === "traitee" ? new Date().toISOString() : null;
      }
      if (body.notes !== undefined) {
        if (typeof body.notes !== "string" || body.notes.length > 4000) return erreur("Notes : 4000 caractères au plus.");
        maj.notes = body.notes.trim() || null;
      }
      const { data, error } = await supabase.from("demandes").update(maj).eq("id", body.id).eq("gestionnaire_id", gestionnaireId).select("id").maybeSingle();
      if (error) return erreur("Enregistrement impossible pour le moment.", 500);
      if (!data) return erreur("Demande introuvable.", 404);
      return ok(undefined);
    }
    case "demandes.exporter": {
      let requete = supabase
        .from("demandes")
        .select("reference, created_at, statut, canal, resume, valeurs, notes, contacts(nom, telephone)")
        .eq("gestionnaire_id", gestionnaireId)
        .order("created_at", { ascending: false })
        .limit(5000);
      if (estStatutDemande(body.statut)) requete = requete.eq("statut", body.statut);
      const { data, error } = await requete;
      if (error) return erreur("Export impossible pour le moment.", 500);
      const fuseau = await lireFuseau(supabase, gestionnaireId);
      const format = (iso: string) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: fuseau }).format(new Date(iso));
      type Ligne = { reference: string; created_at: string; statut: string; canal: string | null; resume: string | null; valeurs: ValeurDemande[]; notes: string | null; contacts: { nom: string | null; telephone: string | null } | null };
      const csv = csvDemandes(
        ((data as unknown as Ligne[] | null) ?? []).map((l) => ({ ...l, contact: l.contacts?.nom || l.contacts?.telephone || "" })),
        format
      );
      return ok({ csv, nom: `demandes-${new Date().toISOString().slice(0, 10)}.csv` });
    }

    // --- Horaires ---------------------------------------------------------------
    case "horaires.enregistrer": {
      const plages = validerPlages(body.plages);
      if (typeof plages === "string") return erreur(plages);
      const message = typeof body.message_hors_horaires === "string" ? body.message_hors_horaires.trim() : "";
      if (message.length > MAX_MESSAGE) return erreur(`Message : ${MAX_MESSAGE} caractères au plus.`);
      const { error } = await supabase.from("horaires_entreprise").upsert(
        {
          gestionnaire_id: gestionnaireId,
          actif: body.actif === true,
          plages,
          mode_hors_horaires: body.mode_hors_horaires === "assistant" ? "assistant" : "message",
          message_hors_horaires: message || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "gestionnaire_id" }
      );
      if (error) {
        console.error("[module] Horaires non enregistrés", { code: error.code });
        return erreur("Enregistrement impossible pour le moment.", 500);
      }
      return ok(undefined);
    }
    case "fermeture.ajouter": {
      const f = validerFermeture(body);
      if (typeof f === "string") return erreur(f);
      const { count } = await supabase.from("fermetures_entreprise").select("id", { count: "exact", head: true }).eq("gestionnaire_id", gestionnaireId);
      if ((count ?? 0) >= MAX_FERMETURES) return erreur(`${MAX_FERMETURES} fermetures au plus : supprimez les anciennes.`);
      const { data, error } = await supabase.from("fermetures_entreprise").insert({ gestionnaire_id: gestionnaireId, ...f }).select("id").single();
      if (error || !data) return erreur("Enregistrement impossible pour le moment.", 500);
      return ok({ id: data.id as string });
    }
    case "fermeture.supprimer": {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return erreur("Requête invalide.");
      const { error } = await supabase.from("fermetures_entreprise").delete().eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
      if (error) return erreur("Suppression impossible pour le moment.", 500);
      return ok(undefined);
    }

    // --- Adresses -----------------------------------------------------------------
    case "adresse.enregistrer": {
      const a = validerAdresse(body);
      if (typeof a === "string") return erreur(a);
      const maj = { ...a, contenus_localisation: {}, updated_at: new Date().toISOString() };
      if (typeof body.id === "string") {
        if (!UUID.test(body.id)) return erreur("Requête invalide.");
        const { data, error } = await supabase.from("adresses_entreprise").update(maj).eq("id", body.id).eq("gestionnaire_id", gestionnaireId).select("id").maybeSingle();
        if (error) return erreur("Enregistrement impossible pour le moment.", 500);
        if (!data) return erreur("Adresse introuvable.", 404);
        return ok({ id: body.id, lien_maps: a.lien_maps, latitude: a.latitude, longitude: a.longitude });
      }
      const { count } = await supabase.from("adresses_entreprise").select("id", { count: "exact", head: true }).eq("gestionnaire_id", gestionnaireId);
      if ((count ?? 0) >= MAX_ADRESSES) return erreur(`${MAX_ADRESSES} adresses au plus.`);
      const { data, error } = await supabase
        .from("adresses_entreprise")
        .insert({ gestionnaire_id: gestionnaireId, ...maj, position: count ?? 0 })
        .select("id")
        .single();
      if (error || !data) return erreur("Enregistrement impossible pour le moment.", 500);
      return ok({ id: data.id as string, lien_maps: a.lien_maps, latitude: a.latitude, longitude: a.longitude });
    }
    case "adresse.supprimer": {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return erreur("Requête invalide.");
      const { error } = await supabase.from("adresses_entreprise").delete().eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
      if (error) return erreur("Suppression impossible pour le moment.", 500);
      return ok(undefined);
    }
  }
  return erreur("Action inconnue.");
}
