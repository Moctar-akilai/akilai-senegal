import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ErreurHubrise, lireCatalogue, lireInventaire, type DependancesHubrise } from "./api";
import { connexionAvecJeton, enPauseLimite, marquerHubriseFonctionnel, noterLimiteHubrise, signalerEchecHubrise, type ConnexionAvecJeton } from "./connexion";
import { changementsRuptures, elementsSansReference, type ElementSansRef, ErreurCatalogue, INTERVALLE_MIN_CATALOGUE_MS, INTERVALLE_SYNCHRO_MS, optionsAvecRuptures, planDepuisCatalogue, type ChampGere, type PlanCatalogue } from "./hubrise-commun";
import type { Devise } from "../menu-commun";

// ============================================================================
// Synchronisation du menu depuis la caisse (HubRise → tables du menu), pour
// les établissements dont la source du menu est « Caisse via HubRise ».
// Déclenchée par un callback catalog/inventory, par « Synchroniser
// maintenant » et toutes les 15 minutes par la tâche du module Restaurant.
// Les clés hubrise_cle gardent la correspondance des références pour
// renvoyer les commandes. Ce que la caisse ne fournit pas (photos,
// mentions, suggestions, service, et description / allergènes absents)
// reste modifiable dans AkilAI et n'est jamais écrasé.
// ============================================================================

type Brut = Record<string, unknown>;
export type ResultatSynchro = { ok: true; inchange: boolean; categories: number; produits: number; groupes: number; avertissements: string[] } | { ok: false; erreur: string };

const empreinte = (v: unknown) => createHash("sha256").update(JSON.stringify(v ?? null)).digest("hex");

// Applique un plan de catalogue aux tables du menu d'un établissement.
export async function appliquerPlan(supabase: SupabaseClient, g: string, etablissementId: string, plan: PlanCatalogue) {
  const maintenant = new Date().toISOString();

  // 1. Catégories
  const { data: catsAvant } = await supabase.from("restaurant_categories").select("id, hubrise_cle").eq("gestionnaire_id", g).eq("etablissement_id", etablissementId);
  const idCategorie = new Map<string, string>();
  const catsExistantes = new Map(((catsAvant ?? []) as { id: string; hubrise_cle: string | null }[]).filter((c) => c.hubrise_cle).map((c) => [c.hubrise_cle as string, c.id]));
  for (const c of plan.categories) {
    const champs = { nom: c.nom, description: c.description, position: c.position, updated_at: maintenant };
    const id = catsExistantes.get(c.cle);
    if (id) {
      await supabase.from("restaurant_categories").update(champs).eq("id", id);
      idCategorie.set(c.cle, id);
    } else {
      const { data } = await supabase.from("restaurant_categories").insert({ ...champs, gestionnaire_id: g, etablissement_id: etablissementId, hubrise_cle: c.cle }).select("id").single();
      if (data) idCategorie.set(c.cle, (data as { id: string }).id);
    }
  }

  // 2. Groupes d'options (propres à l'établissement)
  const { data: grpAvant } = await supabase.from("restaurant_groupes_options").select("id, hubrise_cle, options").eq("gestionnaire_id", g).eq("etablissement_id", etablissementId);
  const grpExistants = new Map(((grpAvant ?? []) as { id: string; hubrise_cle: string | null; options: Brut[] }[]).filter((x) => x.hubrise_cle).map((x) => [x.hubrise_cle as string, x]));
  const idGroupe = new Map<string, string>();
  for (const gr of plan.groupes) {
    const avant = grpExistants.get(gr.cle);
    // Rupture d'une option posée à la main dans AkilAI : gardée.
    const manuelles = new Set(((avant?.options ?? []) as { id?: string; rupture_manuelle?: boolean }[]).filter((o) => o.rupture_manuelle === true).map((o) => o.id));
    const options = gr.options.map((o) => (manuelles.has(o.id) ? { ...o, rupture: true, rupture_manuelle: true } : o));
    const champs = { nom: gr.nom, choix: gr.choix, obligatoire: gr.obligatoire, minimum: gr.minimum, maximum: gr.maximum, options, position: 1000 + gr.position, updated_at: maintenant };
    if (avant) {
      await supabase.from("restaurant_groupes_options").update(champs).eq("id", avant.id);
      idGroupe.set(gr.cle, avant.id);
    } else {
      const { data } = await supabase.from("restaurant_groupes_options").insert({ ...champs, gestionnaire_id: g, etablissement_id: etablissementId, hubrise_cle: gr.cle }).select("id").single();
      if (data) idGroupe.set(gr.cle, (data as { id: string }).id);
    }
  }

  // 3. Produits
  const { data: prodAvant } = await supabase
    .from("restaurant_produits")
    .select("id, hubrise_cle, statut, rupture_par_caisse, suggestions")
    .eq("gestionnaire_id", g)
    .eq("etablissement_id", etablissementId);
  const prodExistants = new Map(
    ((prodAvant ?? []) as { id: string; hubrise_cle: string | null; statut: string; rupture_par_caisse: boolean }[]).filter((p) => p.hubrise_cle).map((p) => [p.hubrise_cle as string, p])
  );
  const gardes = new Set<string>();
  let produits = 0;
  for (const p of plan.produits) {
    const categorieId = idCategorie.get(p.categorie_cle);
    if (!categorieId) continue;
    const geres: ChampGere[] = ["nom", "prix", "categorie", "options", "tva"];
    const champs: Record<string, unknown> = {
      categorie_id: categorieId,
      nom: p.nom,
      prix: p.prix,
      taux_tva: p.taux_tva,
      position: p.position,
      groupes_options: p.groupes_cles.map((k) => idGroupe.get(k)).filter(Boolean),
      hubrise_produit_ref: p.produit_ref,
      hubrise_produit_nom: p.produit_nom.slice(0, 200),
      hubrise_sku_ref: p.sku_ref,
      hubrise_sku_nom: p.sku_nom,
      updated_at: maintenant,
    };
    if (p.description !== null) {
      champs.description = p.description;
      geres.push("description");
    }
    if (p.allergenes !== null) {
      champs.allergenes = p.allergenes;
      geres.push("allergenes");
    }
    if (p.jours) champs.jours = p.jours;
    champs.geres_par_caisse = geres;

    const avant = prodExistants.get(p.cle);
    // Statut : masqué par la caisse, rupture de l'inventaire ; une rupture
    // posée à la main dans AkilAI n'est jamais levée par la synchronisation.
    let statut: string | undefined;
    let ruptureCaisse = avant?.rupture_par_caisse ?? false;
    if (p.masque) statut = "masque";
    else if (p.rupture) {
      if (!avant || avant.statut === "en_vente" || avant.rupture_par_caisse || avant.statut === "masque") {
        statut = "rupture";
        ruptureCaisse = true;
      }
    } else if (avant?.rupture_par_caisse) {
      statut = "en_vente";
      ruptureCaisse = false;
    } else if (avant?.statut === "masque") statut = "en_vente";
    if (statut) champs.statut = statut;
    champs.rupture_par_caisse = ruptureCaisse;

    if (avant) {
      const { error } = await supabase.from("restaurant_produits").update(champs).eq("id", avant.id);
      if (!error) gardes.add(avant.id);
    } else {
      const { data, error } = await supabase
        .from("restaurant_produits")
        .insert({ ...champs, statut: champs.statut ?? "en_vente", gestionnaire_id: g, etablissement_id: etablissementId, hubrise_cle: p.cle })
        .select("id")
        .single();
      if (error) console.error("[hubrise] Plat non importé", { etablissement: etablissementId, code: error.code });
      if (data) gardes.add((data as { id: string }).id);
    }
    produits++;
  }

  // 4. Retraits : tout ce qui ne vient plus de la caisse est supprimé (les
  // plats créés dans AkilAI avant le passage à la caisse aussi : le menu est
  // désormais celui de la caisse).
  const aSupprimer = ((prodAvant ?? []) as { id: string }[]).map((p) => p.id).filter((id) => !gardes.has(id));
  if (aSupprimer.length) {
    const { data: avecSuggestions } = await supabase.from("restaurant_produits").select("id, suggestions").eq("etablissement_id", etablissementId).overlaps("suggestions", aSupprimer);
    for (const l of (avecSuggestions ?? []) as { id: string; suggestions: string[] }[]) {
      await supabase.from("restaurant_produits").update({ suggestions: l.suggestions.filter((s) => !aSupprimer.includes(s)) }).eq("id", l.id);
    }
    await supabase.from("restaurant_produits").delete().eq("etablissement_id", etablissementId).eq("gestionnaire_id", g).in("id", aSupprimer);
  }
  const catsGardees = new Set(idCategorie.values());
  const catsASupprimer = ((catsAvant ?? []) as { id: string }[]).map((c) => c.id).filter((id) => !catsGardees.has(id));
  if (catsASupprimer.length) await supabase.from("restaurant_categories").delete().eq("etablissement_id", etablissementId).eq("gestionnaire_id", g).in("id", catsASupprimer);
  const grpGardes = new Set(idGroupe.values());
  const grpASupprimer = ((grpAvant ?? []) as { id: string }[]).map((x) => x.id).filter((id) => !grpGardes.has(id));
  if (grpASupprimer.length) await supabase.from("restaurant_groupes_options").delete().eq("etablissement_id", etablissementId).eq("gestionnaire_id", g).in("id", grpASupprimer);

  return { categories: idCategorie.size, produits, groupes: idGroupe.size };
}

export async function synchroniserCatalogue(
  supabase: SupabaseClient,
  cx: ConnexionAvecJeton,
  options: { forcer?: boolean } = {},
  deps: DependancesHubrise = {}
): Promise<ResultatSynchro> {
  const maintenant = new Date();
  // Import manuel : aucune relecture programmée.
  const prochaine = cx.import_auto ? new Date(maintenant.getTime() + INTERVALLE_SYNCHRO_MS).toISOString() : null;
  const { data: e } = await supabase.from("restaurant_etablissements").select("id, devise, menu_source").eq("id", cx.etablissement_id).eq("gestionnaire_id", cx.gestionnaire_id).maybeSingle();
  if (!e || (e as { menu_source: string }).menu_source !== "hubrise") {
    await supabase.from("restaurant_hubrise").update({ prochaine_synchro_le: null }).eq("id", cx.id);
    return { ok: false, erreur: "La source du menu n'est pas la caisse." };
  }
  // Limites d'appels : GET /catalogs/:id est une requête lourde (10 par
  // minute chez HubRise). Pas d'appel pendant la pause qui suit un 429, et au
  // plus une relecture par minute.
  if (enPauseLimite(cx, maintenant)) {
    if (!options.forcer) await supabase.from("restaurant_hubrise").update({ prochaine_synchro_le: cx.limite_jusqu_au }).eq("id", cx.id);
    return { ok: false, erreur: "HubRise limite le nombre de demandes : réessayez dans une minute." };
  }
  const derniere = cx.derniere_synchro_le ? Date.parse(cx.derniere_synchro_le) : 0;
  if (maintenant.getTime() - derniere < INTERVALLE_MIN_CATALOGUE_MS) {
    if (options.forcer) return { ok: false, erreur: "Le catalogue vient d'être importé : réessayez dans une minute." };
    if (cx.import_auto) await supabase.from("restaurant_hubrise").update({ prochaine_synchro_le: new Date(derniere + INTERVALLE_MIN_CATALOGUE_MS).toISOString() }).eq("id", cx.id);
    return { ok: false, erreur: "Synchronisation reportée d'une minute." };
  }
  if (!cx.catalog_id) {
    const erreur = "Aucun catalogue n'a été choisi dans HubRise : reconnectez HubRise.";
    await supabase.from("restaurant_hubrise").update({ synchro_statut: "erreur", synchro_erreur: erreur, prochaine_synchro_le: prochaine }).eq("id", cx.id);
    return { ok: false, erreur };
  }
  try {
    const [catalogue, inventaire] = await Promise.all([lireCatalogue(cx.jeton, cx.catalog_id, deps), lireInventaire(cx.jeton, deps)]);
    await marquerHubriseFonctionnel(supabase, cx.id);
    const empCat = empreinte((catalogue as Brut | null)?.data);
    const empInv = empreinte(inventaire);
    if (!options.forcer && empCat === cx.catalogue_empreinte && empInv === cx.inventaire_empreinte && cx.synchro_statut === "ok") {
      await supabase.from("restaurant_hubrise").update({ derniere_synchro_le: maintenant.toISOString(), prochaine_synchro_le: prochaine }).eq("id", cx.id);
      const r = cx.synchro_resume ?? {};
      return { ok: true, inchange: true, categories: r.categories ?? 0, produits: r.produits ?? 0, groupes: r.groupes ?? 0, avertissements: r.avertissements ?? [] };
    }
    const plan = planDepuisCatalogue(catalogue, (e as { devise: Devise }).devise, inventaire, maintenant);
    const totaux = await appliquerPlan(supabase, cx.gestionnaire_id, cx.etablissement_id, plan);
    const resume = { ...totaux, avertissements: plan.avertissements };
    await supabase
      .from("restaurant_hubrise")
      .update({
        synchro_statut: "ok",
        synchro_erreur: null,
        synchro_resume: resume,
        derniere_synchro_le: maintenant.toISOString(),
        prochaine_synchro_le: prochaine,
        catalogue_empreinte: empCat,
        inventaire_empreinte: empInv,
        charge_livraison_ref: plan.charge_livraison?.ref ?? null,
        charge_livraison_nom: plan.charge_livraison?.nom ?? null,
        charge_service_ref: plan.charge_service?.ref ?? null,
        charge_service_nom: plan.charge_service?.nom ?? null,
        updated_at: maintenant.toISOString(),
      })
      .eq("id", cx.id);
    console.info("[hubrise] Catalogue synchronisé", { etablissement: cx.etablissement_id, ...totaux });
    return { ok: true, inchange: false, ...resume };
  } catch (erreur) {
    const message = erreur instanceof ErreurCatalogue || erreur instanceof ErreurHubrise ? erreur.message : "Synchronisation impossible pour le moment.";
    const limite = await noterLimiteHubrise(supabase, cx.id, erreur, maintenant);
    if (erreur instanceof ErreurHubrise) await signalerEchecHubrise(supabase, cx, erreur);
    else if (!(erreur instanceof ErreurCatalogue)) console.error("[hubrise] Synchronisation", { etablissement: cx.etablissement_id }, erreur);
    const suite = !cx.import_auto ? null : limite && erreur instanceof ErreurHubrise ? new Date(maintenant.getTime() + (erreur.reessayerApresMs ?? 60_000)).toISOString() : prochaine;
    await supabase.from("restaurant_hubrise").update({ synchro_statut: "erreur", synchro_erreur: message.slice(0, 300), prochaine_synchro_le: suite }).eq("id", cx.id);
    return { ok: false, erreur: message };
  }
}

// Synchronisations dues (tâche du module Restaurant, chaque minute).
export async function synchronisationsDues(supabase: SupabaseClient, deps: DependancesHubrise = {}, limite = 3) {
  const { data } = await supabase
    .from("restaurant_hubrise")
    .select("etablissement_id")
    .eq("statut", "connecte")
    .eq("import_auto", true)
    .lte("prochaine_synchro_le", new Date().toISOString())
    .order("prochaine_synchro_le")
    .limit(limite);
  let n = 0;
  for (const l of (data ?? []) as { etablissement_id: string }[]) {
    const cx = await connexionAvecJeton(supabase, { etablissementId: l.etablissement_id });
    if (!cx) continue;
    await synchroniserCatalogue(supabase, cx, {}, deps);
    n++;
  }
  return n;
}

export async function synchroniserMaintenant(supabase: SupabaseClient, g: string, etablissementId: unknown, deps: DependancesHubrise = {}) {
  if (typeof etablissementId !== "string") return { ok: false as const, erreur: "Établissement invalide." };
  const cx = await connexionAvecJeton(supabase, { etablissementId, gestionnaireId: g });
  if (!cx) return { ok: false as const, erreur: "Connectez d'abord HubRise." };
  return synchroniserCatalogue(supabase, cx, { forcer: true }, deps);
}

// Ruptures seules (callback inventory) : import manuel du catalogue, ou menu
// géré dans AkilAI dont les plats et options ont une référence caisse.
// Lecture de l'inventaire (GET /location/inventory, requête légère).
export async function appliquerInventaire(supabase: SupabaseClient, cx: ConnexionAvecJeton, deps: DependancesHubrise = {}, maintenant = new Date()) {
  if (enPauseLimite(cx, maintenant)) return { produits: 0, groupes: 0 };
  let inventaire;
  try {
    inventaire = await lireInventaire(cx.jeton, deps);
  } catch (erreur) {
    await noterLimiteHubrise(supabase, cx.id, erreur, maintenant);
    if (erreur instanceof ErreurHubrise) await signalerEchecHubrise(supabase, cx, erreur);
    throw erreur;
  }
  const { data } = await supabase
    .from("restaurant_produits")
    .select("id, hubrise_sku_ref, ref_caisse, statut, rupture_par_caisse, groupes_options")
    .eq("gestionnaire_id", cx.gestionnaire_id)
    .eq("etablissement_id", cx.etablissement_id);
  const produits = (data ?? []) as { id: string; hubrise_sku_ref: string | null; ref_caisse: string | null; statut: string; rupture_par_caisse: boolean; groupes_options: string[] | null }[];
  const changements = changementsRuptures(
    produits.map((p) => ({ id: p.id, ref: p.hubrise_sku_ref ?? p.ref_caisse, statut: p.statut, rupture_par_caisse: !!p.rupture_par_caisse })),
    inventaire,
    maintenant
  );
  for (const c of changements) {
    await supabase.from("restaurant_produits").update({ statut: c.statut, rupture_par_caisse: c.rupture_par_caisse, updated_at: maintenant.toISOString() }).eq("id", c.id).eq("gestionnaire_id", cx.gestionnaire_id);
  }
  const idsGroupes = [...new Set(produits.flatMap((p) => p.groupes_options ?? []))];
  let groupes = 0;
  if (idsGroupes.length) {
    const { data: gr } = await supabase.from("restaurant_groupes_options").select("id, options, hubrise_cle").eq("gestionnaire_id", cx.gestionnaire_id).in("id", idsGroupes);
    for (const g of (gr ?? []) as { id: string; hubrise_cle: string | null; options: { id: string; ref?: string | null; rupture: boolean; rupture_manuelle?: boolean; rupture_caisse?: boolean }[] }[]) {
      const r = optionsAvecRuptures(g.options ?? [], inventaire, maintenant, !!g.hubrise_cle);
      if (!r.change) continue;
      await supabase.from("restaurant_groupes_options").update({ options: r.options, updated_at: maintenant.toISOString() }).eq("id", g.id).eq("gestionnaire_id", cx.gestionnaire_id);
      groupes++;
    }
  }
  await marquerHubriseFonctionnel(supabase, cx.id);
  return { produits: changements.length, groupes };
}

// Éléments sans référence caisse d'un établissement (menu géré dans AkilAI).
export async function lireElementsSansReference(supabase: SupabaseClient, g: string, etablissementId: string): Promise<ElementSansRef[]> {
  const [{ data: produits }, { data: formules }] = await Promise.all([
    supabase.from("restaurant_produits").select("nom, statut, ref_caisse, hubrise_sku_ref, groupes_options").eq("gestionnaire_id", g).eq("etablissement_id", etablissementId).order("position"),
    supabase.from("restaurant_formules").select("nom, statut, ref_caisse").eq("gestionnaire_id", g).eq("etablissement_id", etablissementId).order("position"),
  ]);
  const liste = (produits ?? []) as { nom: string; statut: string; ref_caisse: string | null; hubrise_sku_ref: string | null; groupes_options: string[] | null }[];
  const ids = [...new Set(liste.flatMap((p) => p.groupes_options ?? []))];
  const { data: groupes } = ids.length ? await supabase.from("restaurant_groupes_options").select("id, nom, options").eq("gestionnaire_id", g).in("id", ids) : { data: [] };
  return elementsSansReference(liste, (groupes ?? []) as { id: string; nom: string; options: { nom: string; ref?: string | null }[] }[], (formules ?? []) as { nom: string; statut: string; ref_caisse: string | null }[]);
}
