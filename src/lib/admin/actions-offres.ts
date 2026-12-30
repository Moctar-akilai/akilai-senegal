import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireFormulesSupplementaires, lireOffres } from "@/lib/abonnements/offres";
import { DEVISES_FACTURATION, prixMensuel, refusFormuleEnPlus, validerOffre, type DeviseFacturation } from "@/lib/abonnements/offres-commun";
import { validerEmetteur, validerRegleTva } from "@/lib/abonnements/fiscalite-commun";

// ============================================================================
// Actions du backoffice pour les formules d'abonnement (migration 078) :
// créer / modifier une formule, la supprimer (refusé si un compte l'utilise :
// la désactiver), changer la formule et la devise de facturation d'un compte.
// Appelé par /api/admin/write après getAdminActuel().
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };
const erreur = (message: string, status = 400) => NextResponse.json<Reponse>({ ok: false, error: message }, { status });
const ok = <T,>(data: T) => NextResponse.json<Reponse<T>>({ ok: true, data });

export const estActionOffres = (action: string) =>
  action.startsWith("offre.") || action.startsWith("fiscalite.") || ["client.changerOffre", "client.ajouterFormule", "client.retirerFormule"].includes(action) || action === "client.facturation";

async function journaliser(supabase: SupabaseClient, gestionnaireId: string, adminId: string, action: string) {
  await supabase.from("journal_activite").insert({ gestionnaire_id: gestionnaireId, utilisateur_id: adminId, role: "administrateur", action: action.slice(0, 60), cible_type: "parametres_compte", cible_id: gestionnaireId });
}

export async function traiterActionOffres(action: string, body: Record<string, unknown>, adminId: string, supabase: SupabaseClient): Promise<NextResponse> {
  const maintenant = new Date().toISOString();
  switch (action) {
    case "offre.enregistrer": {
      const v = validerOffre((body.offre ?? {}) as Record<string, unknown>);
      if ("erreur" in v) return erreur(v.erreur);
      const nouvelle = body.nouvelle === true;
      if (nouvelle) {
        const { data: existe } = await supabase.from("offres_abonnement").select("code").ilike("code", v.ok.code).maybeSingle();
        if (existe) return erreur("Une formule porte déjà ce code.", 409);
        const { error } = await supabase.from("offres_abonnement").insert({ ...v.ok, updated_by: adminId });
        if (error) return erreur("Enregistrement impossible.", 500);
        return ok(undefined);
      }
      const { code, ...reste } = v.ok;
      const { count: enPlus } = await supabase.from("formules_supplementaires").select("gestionnaire_id", { count: "exact", head: true }).eq("offre_code", code).neq("famille", reste.famille);
      if (enPlus) return erreur("Des comptes utilisent cette formule pour leur deuxième métier : sa famille ne peut plus changer.", 409);
      const { data, error } = await supabase
        .from("offres_abonnement")
        .update({ ...reste, updated_at: maintenant, updated_by: adminId })
        .eq("code", code)
        .select("code");
      if (error) return erreur("Enregistrement impossible.", 500);
      if (!data?.length) return erreur("Formule introuvable.", 404);
      return ok(undefined);
    }

    case "offre.supprimer": {
      const code = typeof body.code === "string" ? body.code : "";
      if (!code) return erreur("Formule requise.");
      const [{ count: principaux }, { count: enPlus }] = await Promise.all([
        supabase.from("parametres_compte").select("gestionnaire_id", { count: "exact", head: true }).eq("plan", code),
        supabase.from("formules_supplementaires").select("gestionnaire_id", { count: "exact", head: true }).eq("offre_code", code),
      ]);
      const count = (principaux ?? 0) + (enPlus ?? 0);
      if (count) return erreur(`${count} compte(s) utilisent cette formule : désactivez-la plutôt.`, 409);
      const { error } = await supabase.from("offres_abonnement").delete().eq("code", code);
      if (error) return erreur("Suppression impossible.", 500);
      return ok(undefined);
    }

    case "client.changerOffre": {
      const gestionnaireId = typeof body.gestionnaireId === "string" ? body.gestionnaireId : "";
      const plan = typeof body.plan === "string" ? body.plan : "";
      const devise = body.devise as DeviseFacturation;
      if (!gestionnaireId || !plan || !DEVISES_FACTURATION.includes(devise)) return erreur("Requête invalide.");
      const { data: offre } = await supabase.from("offres_abonnement").select("code, famille, actif, prix_mensuel_xof, prix_mensuel_eur").eq("code", plan).maybeSingle();
      if (!offre) return erreur("Formule introuvable.", 404);
      const prix = devise === "EUR" ? offre.prix_mensuel_eur : offre.prix_mensuel_xof;
      if (prix === null) return erreur(`Cette formule n'a pas de prix en ${devise === "EUR" ? "euros" : "F CFA"}.`);
      const { data: actuel } = await supabase.from("parametres_compte").select("plan").eq("gestionnaire_id", gestionnaireId).maybeSingle();
      if (!actuel) return erreur("Compte introuvable.", 404);
      if (!offre.actif && actuel.plan !== plan) return erreur("Formule désactivée.");
      // Formules des autres métiers : même devise, jamais deux fois le même métier.
      const enPlus = await lireFormulesSupplementaires(supabase, gestionnaireId);
      if (enPlus.some((f) => f.famille === offre.famille)) return erreur("Ce métier a déjà une formule en plus : retirez-la d'abord.", 409);
      if (enPlus.length) {
        const offres = await lireOffres(supabase);
        const sansPrix = enPlus.map((f) => offres.find((o) => o.code === f.offre_code)).find((o) => o && prixMensuel(o, devise) === null);
        if (sansPrix) return erreur(`La formule ${sansPrix.nom} n'a pas de prix en ${devise === "EUR" ? "euros" : "F CFA"}.`);
      }
      const { error } = await supabase.from("parametres_compte").update({ plan, devise_facturation: devise }).eq("gestionnaire_id", gestionnaireId);
      if (error) return erreur("Enregistrement impossible.", 500);
      await journaliser(supabase, gestionnaireId, adminId, `abonnement.changer_offre:${plan}:${devise}`);
      return ok(undefined);
    }

    // Formule d'un autre métier (migration 084) : même facture mensuelle.
    case "client.ajouterFormule": {
      const gestionnaireId = typeof body.gestionnaireId === "string" ? body.gestionnaireId : "";
      const code = typeof body.offreCode === "string" ? body.offreCode : "";
      if (!gestionnaireId || !code) return erreur("Requête invalide.");
      const [offres, enPlus, { data: compte }] = await Promise.all([
        lireOffres(supabase),
        lireFormulesSupplementaires(supabase, gestionnaireId),
        supabase.from("parametres_compte").select("plan, devise_facturation").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
      ]);
      if (!compte) return erreur("Compte introuvable.", 404);
      const offre = offres.find((o) => o.code === code);
      const actuelle = enPlus.find((f) => f.famille === offre?.famille);
      const refus = refusFormuleEnPlus(offre, offres.find((o) => o.code === compte.plan), compte.devise_facturation === "EUR" ? "EUR" : "XOF", null);
      if (refus) return erreur(refus);
      if (actuelle) return erreur("Ce compte a déjà une formule pour ce métier : retirez-la d'abord.", 409);
      const { error } = await supabase.from("formules_supplementaires").insert({ gestionnaire_id: gestionnaireId, offre_code: code, famille: offre!.famille, ajoutee_par: adminId });
      if (error) return erreur(error.code === "23505" ? "Ce compte a déjà une formule pour ce métier." : "Enregistrement impossible.", error.code === "23505" ? 409 : 500);
      await journaliser(supabase, gestionnaireId, adminId, `abonnement.ajouter_formule:${code}`);
      return ok(undefined);
    }

    case "client.retirerFormule": {
      const gestionnaireId = typeof body.gestionnaireId === "string" ? body.gestionnaireId : "";
      const code = typeof body.offreCode === "string" ? body.offreCode : "";
      if (!gestionnaireId || !code) return erreur("Requête invalide.");
      const { data, error } = await supabase.from("formules_supplementaires").delete().eq("gestionnaire_id", gestionnaireId).eq("offre_code", code).select("offre_code");
      if (error) return erreur("Enregistrement impossible.", 500);
      if (!data?.length) return erreur("Formule introuvable.", 404);
      await journaliser(supabase, gestionnaireId, adminId, `abonnement.retirer_formule:${code}`);
      return ok(undefined);
    }

    // Émetteur des factures (NEOSEN GROUP SAS, identifiants légaux libres).
    case "fiscalite.emetteur": {
      const v = validerEmetteur((body.emetteur ?? {}) as Record<string, unknown>);
      if ("erreur" in v) return erreur(v.erreur);
      const { error } = await supabase.from("emetteur_facturation").upsert({ id: true, ...v.ok, updated_at: maintenant, updated_by: adminId });
      if (error) return erreur("Enregistrement impossible.", 500);
      return ok(undefined);
    }

    case "fiscalite.regle": {
      const v = validerRegleTva((body.regle ?? {}) as Record<string, unknown>);
      if ("erreur" in v) return erreur(v.erreur);
      const id = typeof body.id === "string" ? body.id : null;
      const ligne = { ...v.ok, updated_at: maintenant, updated_by: adminId };
      const { error } = id ? await supabase.from("regles_tva").update(ligne).eq("id", id) : await supabase.from("regles_tva").insert(ligne);
      if (error) return erreur(error.code === "23505" ? "Une règle existe déjà pour ce pays et ce type de client." : "Enregistrement impossible.", error.code === "23505" ? 409 : 500);
      return ok(undefined);
    }

    case "fiscalite.supprimerRegle": {
      const id = typeof body.id === "string" ? body.id : "";
      if (!id) return erreur("Règle requise.");
      const { error } = await supabase.from("regles_tva").delete().eq("id", id);
      if (error) return erreur("Suppression impossible.", 500);
      return ok(undefined);
    }

    // Type de client et numéro de TVA d'un compte (pour la règle de TVA).
    case "client.facturation": {
      const gestionnaireId = typeof body.gestionnaireId === "string" ? body.gestionnaireId : "";
      const type = body.typeClient === "particulier" || body.typeClient === "professionnel" ? body.typeClient : body.typeClient === null || body.typeClient === "" ? null : undefined;
      const numero = typeof body.numeroTva === "string" ? body.numeroTva.replace(/\s/g, "").toUpperCase() : "";
      if (!gestionnaireId || type === undefined) return erreur("Requête invalide.");
      if (numero && !/^[A-Z0-9]{4,20}$/.test(numero)) return erreur("Numéro de TVA invalide (4 à 20 lettres ou chiffres).");
      const { data, error } = await supabase
        .from("parametres_compte")
        .update({ type_client_facturation: type, numero_tva: numero || null })
        .eq("gestionnaire_id", gestionnaireId)
        .select("gestionnaire_id");
      if (error) return erreur("Enregistrement impossible.", 500);
      if (!data?.length) return erreur("Compte introuvable.", 404);
      return ok(undefined);
    }
  }
  return erreur("Action inconnue.");
}
