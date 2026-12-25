import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  annulerCampagne,
  confirmerCampagne,
  enregistrerBrouillon,
  envoyerTest,
  ErreurCampagne,
  estimerCampagne,
  mettreEnPause,
  recapitulatif,
  reprendreCampagne,
  supprimerBrouillon,
  dupliquerCampagne,
} from "@/lib/campagnes/campagnes";
import { compterMotifs, evaluerSegment, validerFiltres, MAX_TELEPHONES_LISTE, MESSAGE_SEGMENT_AUTOMATIQUE, type FiltresSegment } from "@/lib/campagnes/segments";
import { normaliserTelephone } from "@/lib/crm/import";
import { enregistrerConfigRappel, ErreurRappel } from "@/lib/automatiques/rappels";
import { estFuseau } from "@/lib/fuseau";
import { decrireAudience, ErreurAudienceIa } from "@/lib/campagnes/audience-ia";
import { etiquettesDuCompte } from "@/lib/crm/contacts";

// ============================================================================
// Actions du dashboard pour les campagnes, les segments, les rappels de
// rendez-vous, le fuseau horaire et le seuil d'alerte des crédits
// (étape B, migration 031). Appelé par /api/dashboard/write : le
// gestionnaire vient toujours de la session, chaque requête filtre par
// gestionnaire_id.
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

export const PREFIXES_ACTIONS_CAMPAGNES = ["segment.", "campagne.", "rappel.", "parametres.setFuseau", "credits."];

export function estActionCampagnes(action: string) {
  return PREFIXES_ACTIONS_CAMPAGNES.some((p) => action.startsWith(p));
}

// Liste de numéros collée ou lue dans un fichier CSV : un numéro par ligne
// (ou dans une colonne), au format international.
export function lireListeNumeros(texte: string): { telephones: string[]; invalides: number } {
  const telephones = new Set<string>();
  let invalides = 0;
  const lignes = texte.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  for (const ligne of lignes) {
    const cellules = ligne.split(/[;,\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    const numero = cellules.map((c) => normaliserTelephone(c)).find(Boolean);
    if (numero) telephones.add(numero);
    else if (!/t[ée]l[ée]phone|phone|num[ée]ro|nom|name/i.test(ligne)) invalides++;
  }
  return { telephones: [...telephones], invalides };
}

function filtresDepuis(body: Record<string, unknown>): { filtres: FiltresSegment; invalides: number } {
  const filtres = validerFiltres(body.filtres);
  let invalides = 0;
  if (typeof body.listeTexte === "string" && body.listeTexte.trim()) {
    if (body.listeTexte.length > 200_000) throw new Error("Liste trop longue (200 Ko au plus).");
    const liste = lireListeNumeros(body.listeTexte);
    if (liste.telephones.length === 0) throw new Error("Aucun numéro valide dans la liste (format international, par exemple +221771234567).");
    if (liste.telephones.length > MAX_TELEPHONES_LISTE) throw new Error(`Liste : ${MAX_TELEPHONES_LISTE} numéros au plus.`);
    filtres.telephones = liste.telephones;
    invalides = liste.invalides;
  }
  return { filtres, invalides };
}

async function apercuSegment(supabase: SupabaseClient, gestionnaireId: string, filtres: FiltresSegment) {
  const r = await evaluerSegment(supabase, gestionnaireId, filtres);
  const connus = new Set([...r.retenus, ...r.exclus.map((e) => e.contact)].map((c) => c.telephone));
  const inconnus = filtres.telephones ? filtres.telephones.filter((t) => !connus.has(t)).length : 0;
  return {
    retenus: r.retenus.length,
    exclus: compterMotifs(r.exclus),
    total: r.total,
    tronque: r.tronque,
    inconnus,
    exemplesRetenus: r.retenus.slice(0, 5).map((c) => ({ nom: c.nom, telephone: c.telephone })),
    exemplesExclus: r.exclus.slice(0, 10).map((e) => ({ nom: e.contact.nom, telephone: e.contact.telephone, motif: e.motif })),
  };
}

export async function traiterActionCampagnes(
  action: string,
  body: Record<string, unknown>,
  gestionnaireId: string,
  supabase: SupabaseClient
): Promise<NextResponse> {
  try {
    switch (action) {
      // --- Fuseau horaire de l'entreprise --------------------------------------
      case "parametres.setFuseau": {
        if (!estFuseau(body.fuseau)) return erreur("Fuseau horaire inconnu : choisissez-le dans la liste.");
        const { error } = await supabase.from("parametres_compte").update({ fuseau_horaire: body.fuseau, fuseau_confirme_le: new Date().toISOString() }).eq("gestionnaire_id", gestionnaireId);
        if (error) return erreur("Enregistrement impossible.", 500);
        return ok(undefined);
      }

      // --- Seuil d'alerte des crédits -------------------------------------------
      case "credits.setSeuil": {
        const seuil = Number(body.seuil);
        if (!Number.isInteger(seuil) || seuil < 0 || seuil > 1_000_000) return erreur("Seuil invalide.");
        const { error } = await supabase
          .from("comptes_credits")
          .upsert({ gestionnaire_id: gestionnaireId, seuil_alerte: seuil, alerte_le: null }, { onConflict: "gestionnaire_id" });
        if (error) return erreur("Enregistrement impossible.", 500);
        return ok(undefined);
      }

      // --- Segments ---------------------------------------------------------------
      case "segment.apercu": {
        let f;
        try {
          f = filtresDepuis(body);
        } catch (e) {
          return erreur((e as Error).message);
        }
        return ok({ ...(await apercuSegment(supabase, gestionnaireId, f.filtres)), invalides: f.invalides });
      }

      // Audience décrite en langage naturel : conditions proposées par l'IA,
      // jamais enregistrées ici (le client valide ensuite avec
      // segment.enregistrer).
      case "segment.decrire": {
        const proposition = await decrireAudience(supabase, gestionnaireId, {
          description: body.description,
          etiquettes: await etiquettesDuCompte(supabase, gestionnaireId),
        });
        return ok({ ...proposition, apercu: await apercuSegment(supabase, gestionnaireId, proposition.filtres) });
      }

      case "segment.enregistrer": {
        const nom = typeof body.nom === "string" ? body.nom.trim() : "";
        if (!nom || nom.length > 80) return erreur("Donnez un nom au segment (80 caractères au plus).");
        const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) || null : null;
        // Segment statique : seuls le nom et la description changent ; ses
        // contacts sont ajoutés depuis la liste des contacts.
        if (typeof body.id === "string" && body.id) {
          const { data: existant } = await supabase.from("segments_contacts").select("type, automatique").eq("id", body.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
          if (!existant) return erreur("Segment introuvable.", 404);
          if (existant.automatique) return erreur(MESSAGE_SEGMENT_AUTOMATIQUE, 409);
          if (existant.type === "statique") {
            const { error } = await supabase
              .from("segments_contacts")
              .update({ nom, description, updated_at: new Date().toISOString() })
              .eq("id", body.id)
              .eq("gestionnaire_id", gestionnaireId);
            if (error) return erreur("Enregistrement impossible.", 500);
            return ok({ id: body.id, apercu: await apercuSegment(supabase, gestionnaireId, { membresSegment: body.id }) });
          }
        }
        let f;
        try {
          f = filtresDepuis(body);
        } catch (e) {
          return erreur((e as Error).message);
        }
        // Modification d'un segment existant : la liste importée est gardée si
        // aucune nouvelle liste n'est fournie.
        if (typeof body.id === "string" && body.id && !f.filtres.telephones && body.garderListe === true) {
          const { data: ancien } = await supabase.from("segments_contacts").select("filtres").eq("id", body.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
          const tels = (ancien?.filtres as FiltresSegment | null)?.telephones;
          if (tels?.length) f.filtres.telephones = tels;
        }
        const apercu = await apercuSegment(supabase, gestionnaireId, f.filtres);
        const maintenant = new Date().toISOString();
        const ligne = { nom, description, type: "dynamique", filtres: f.filtres, nb_contacts: apercu.retenus, calcule_le: maintenant, updated_at: maintenant };
        if (typeof body.id === "string" && body.id) {
          const { data, error } = await supabase.from("segments_contacts").update(ligne).eq("id", body.id).eq("gestionnaire_id", gestionnaireId).select("id");
          if (error) return erreur("Enregistrement impossible.", 500);
          if (!data?.length) return erreur("Segment introuvable.", 404);
          return ok({ id: body.id, apercu });
        }
        const { data, error } = await supabase
          .from("segments_contacts")
          .insert({ ...ligne, gestionnaire_id: gestionnaireId })
          .select("id")
          .single();
        if (error || !data) return erreur("Création du segment impossible.", 500);
        return ok({ id: data.id as string, apercu });
      }

      case "segment.supprimer": {
        if (typeof body.id !== "string") return erreur("Requête invalide.");
        const { data: auto } = await supabase.from("segments_contacts").select("automatique").eq("id", body.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
        if (auto?.automatique) return erreur(MESSAGE_SEGMENT_AUTOMATIQUE, 409);
        const { count } = await supabase
          .from("campagnes")
          .select("id", { count: "exact", head: true })
          .eq("gestionnaire_id", gestionnaireId)
          .eq("segment_id", body.id)
          .in("statut", ["brouillon", "programmee", "en_cours", "en_pause"]);
        if ((count ?? 0) > 0) return erreur("Ce segment est utilisé par une campagne en préparation ou en cours.", 409);
        const { error } = await supabase.from("segments_contacts").delete().eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
        if (error) return erreur("Suppression impossible.", 500);
        return ok(undefined);
      }

      // --- Campagnes ----------------------------------------------------------------
      case "campagne.enregistrer":
        return ok({ id: await enregistrerBrouillon(supabase, gestionnaireId, body) });
      case "campagne.estimer":
        return ok(await estimerCampagne(supabase, gestionnaireId, { segmentId: body.segmentId, modeleId: body.modeleId }));
      case "campagne.recapitulatif":
        return ok(await recapitulatif(supabase, gestionnaireId, body.id));
      case "campagne.tester":
        return ok(await envoyerTest(supabase, gestionnaireId, body.id, body.numero));
      case "campagne.confirmer":
        return ok(await confirmerCampagne(supabase, gestionnaireId, body.id, body.confirmation));
      case "campagne.pause":
        await mettreEnPause(supabase, gestionnaireId, body.id);
        return ok(undefined);
      case "campagne.reprendre":
        await reprendreCampagne(supabase, gestionnaireId, body.id);
        return ok(undefined);
      case "campagne.annuler":
        await annulerCampagne(supabase, gestionnaireId, body.id);
        return ok(undefined);
      case "campagne.dupliquer":
        return ok({ id: await dupliquerCampagne(supabase, gestionnaireId, body.id) });
      case "campagne.supprimer":
        await supprimerBrouillon(supabase, gestionnaireId, body.id);
        return ok(undefined);

      // --- Rappel de rendez-vous -------------------------------------------------------
      case "rappel.enregistrer": {
        const config = await enregistrerConfigRappel(supabase, gestionnaireId, body);
        return ok({ id: config.id, actif: config.actif });
      }

      default:
        return erreur("Action inconnue.");
    }
  } catch (e) {
    if (e instanceof ErreurCampagne || e instanceof ErreurRappel || e instanceof ErreurAudienceIa) return erreur(e.message, e.statut);
    console.error("[dashboard/write] campagnes", { action, erreur: (e as Error)?.name });
    return erreur("Une erreur est survenue. Réessayez dans un instant.", 500);
  }
}
