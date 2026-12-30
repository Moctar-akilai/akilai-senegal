import OpenAI from "openai";
import { TAILLE_MAX_IMAGE_HUBRISE } from "./hubrise/hubrise-commun";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { debiterCredits, lireTarifs, rembourserCredits, tarifPour } from "@/lib/credits/credits";
import { lireHorairesEntreprise } from "@/lib/horaires/horaires";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { estFuseauIana, fuseauPropose } from "@/lib/fuseaux-iana";
import {
  analyserCsvMenu,
  construireMenuDisponible,
  csvMenu,
  devisePourFuseau,
  estUuid,
  etatCommande,
  LIMITES_MENU,
  normaliserBrouillon,
  pagesFacturees,
  produitsSansPrix,
  validerEtablissement,
  validerFormule,
  validerGroupe,
  validerProduit,
  type BrouillonMenu,
  type Categorie,
  type Devise,
  type DonneesMenu,
  type Etablissement,
  type Formule,
  type GroupeOptions,
  type MenuCompact,
  type Produit,
  type StatutVente,
} from "./menu-commun";

// ============================================================================
// Module Restaurant, étape R1-a : le menu (migration 044), côté serveur.
// Toujours sur les lignes du compte de la session (gestionnaire_id venu de
// getGestionnaireActuel()) ; chaque identifiant reçu du navigateur est
// revérifié (établissement, catégorie, groupes, suggestions du même compte).
// Fichiers dans le bucket privé « restaurant » ({gestionnaire}/…), lus par
// URL signée temporaire seulement.
// ============================================================================

export const BUCKET_RESTAURANT = "restaurant";
export const ACTION_IMPORT_MENU = "ia_import_menu";
export const MODELE_IMPORT = "gpt-4o";

export class ErreurMenu extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "ErreurMenu";
  }
}

let client: OpenAI | null = null;
// Instancié au premier appel seulement (jamais au chargement du module).
function openai() {
  if (!client) client = new OpenAI();
  return client;
}

const maintenantIso = () => new Date().toISOString();

// --- Menu géré par la caisse (HubRise, migration 047) ----------------------------

export const MESSAGE_GERE_CAISSE = "Géré par votre caisse : modifiez-le dans votre caisse, AkilAI se met à jour automatiquement.";

export async function sourceMenu(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string): Promise<"akilai" | "hubrise"> {
  const { data } = await supabase.from("restaurant_etablissements").select("menu_source").eq("id", etablissementId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return (data as { menu_source?: string } | null)?.menu_source === "hubrise" ? "hubrise" : "akilai";
}

async function exigerMenuAkilai(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string) {
  if ((await sourceMenu(supabase, gestionnaireId, etablissementId)) === "hubrise") throw new ErreurMenu(MESSAGE_GERE_CAISSE, 409);
}

// Colonnes d'un plat correspondant aux champs gérés par la caisse.
const COLONNES_GEREES: Record<string, string[]> = {
  nom: ["nom"],
  prix: ["prix"],
  categorie: ["categorie_id"],
  options: ["groupes_options"],
  tva: ["taux_tva"],
  description: ["description"],
  allergenes: ["allergenes"],
};

// --- Lecture --------------------------------------------------------------------

function lireEtablissement(l: Record<string, unknown>): Etablissement {
  return {
    id: l.id as string,
    nom: l.nom as string,
    adresse_id: (l.adresse_id as string | null) ?? null,
    devise: l.devise === "EUR" ? "EUR" : "XOF",
    horaires_mode: l.horaires_mode === "specifiques" ? "specifiques" : "ouverture",
    horaires_commande: (l.horaires_commande as Etablissement["horaires_commande"]) ?? {},
    debut_service_soir: (l.debut_service_soir as string) ?? "16:00",
    fuseau_horaire: estFuseauIana(l.fuseau_horaire) ? l.fuseau_horaire : FUSEAU_PAR_DEFAUT,
    position: Number(l.position) || 0,
    demonstration: l.demonstration === true,
  };
}

const COLONNES_PRODUIT = "id, categorie_id, nom, description, photo_chemin, prix, taux_tva, position, mentions, allergenes, service, jours, statut, groupes_options, suggestions, geres_par_caisse, ref_caisse";
const COLONNES_FORMULE = "id, nom, description, photo_chemin, prix, taux_tva, etapes, service, jours, statut, position, ref_caisse";

function lireProduit(l: Record<string, unknown>): Produit {
  return {
    ...(l as unknown as Produit),
    prix: Number(l.prix),
    taux_tva: l.taux_tva === null || l.taux_tva === undefined ? null : Number(l.taux_tva),
    jours: ((l.jours as number[]) ?? []).map(Number),
  };
}

function lireFormule(l: Record<string, unknown>): Formule {
  return {
    ...(l as unknown as Formule),
    prix: Number(l.prix),
    taux_tva: l.taux_tva === null || l.taux_tva === undefined ? null : Number(l.taux_tva),
    jours: ((l.jours as number[]) ?? []).map(Number),
    etapes: ((l.etapes as Formule["etapes"]) ?? []).map((e) => ({ ...e, produits: (e.produits ?? []).map((c) => ({ ...c, supplement: Number(c.supplement) || 0 })) })),
  };
}

function lireGroupe(l: Record<string, unknown>): GroupeOptions {
  const { hubrise_cle, ...reste } = l;
  return {
    ...(reste as unknown as GroupeOptions),
    caisse: !!hubrise_cle,
    options: ((l.options as GroupeOptions["options"]) ?? []).map((o) => ({ ...o, prix: Number(o.prix) || 0, rupture: o.rupture === true })),
  };
}

export async function lireEtablissements(supabase: SupabaseClient, gestionnaireId: string): Promise<Etablissement[]> {
  const { data } = await supabase
    .from("restaurant_etablissements")
    .select("id, nom, adresse_id, devise, horaires_mode, horaires_commande, debut_service_soir, fuseau_horaire, position, demonstration")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("metier", "restaurant")
    .order("position")
    .order("created_at")
    .limit(LIMITES_MENU.etablissements);
  return ((data ?? []) as Record<string, unknown>[]).map(lireEtablissement);
}

export async function exigerEtablissement(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<Etablissement> {
  if (!estUuid(id)) throw new ErreurMenu("Établissement invalide.");
  const { data } = await supabase
    .from("restaurant_etablissements")
    .select("id, nom, adresse_id, devise, horaires_mode, horaires_commande, debut_service_soir, fuseau_horaire, position, demonstration")
    .eq("id", id)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (!data) throw new ErreurMenu("Établissement introuvable.", 404);
  return lireEtablissement(data as Record<string, unknown>);
}

export async function lireMenu(supabase: SupabaseClient, gestionnaireId: string, etablissement: Etablissement): Promise<DonneesMenu> {
  const [{ data: categories }, { data: produits }, { data: groupes }, { data: formules }, source] = await Promise.all([
    supabase.from("restaurant_categories").select("id, nom, description, position").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", etablissement.id).order("position").limit(LIMITES_MENU.categories),
    supabase.from("restaurant_produits").select(COLONNES_PRODUIT).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", etablissement.id).order("position").limit(LIMITES_MENU.produits),
    supabase
      .from("restaurant_groupes_options")
      .select("id, nom, choix, obligatoire, minimum, maximum, options, position, hubrise_cle")
      .eq("gestionnaire_id", gestionnaireId)
      .or(`etablissement_id.is.null,etablissement_id.eq.${etablissement.id}`)
      .order("position")
      .order("created_at")
      .limit(LIMITES_MENU.groupes * 2),
    supabase.from("restaurant_formules").select(COLONNES_FORMULE).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", etablissement.id).order("position").limit(LIMITES_MENU.formules),
    sourceMenu(supabase, gestionnaireId, etablissement.id),
  ]);
  return {
    etablissement,
    categories: (categories ?? []) as Categorie[],
    produits: ((produits ?? []) as Record<string, unknown>[]).map(lireProduit),
    groupes: ((groupes ?? []) as Record<string, unknown>[]).map(lireGroupe),
    formules: ((formules ?? []) as Record<string, unknown>[]).map(lireFormule),
    source,
  };
}

// URL signées (1 h) des photos, créées côté serveur.
export async function urlsPhotos(supabase: SupabaseClient, chemins: (string | null)[]): Promise<Record<string, string>> {
  const liste = [...new Set(chemins.filter((c): c is string => !!c))];
  if (!liste.length) return {};
  const { data } = await supabase.storage.from(BUCKET_RESTAURANT).createSignedUrls(liste, 3600);
  const r: Record<string, string> = {};
  for (const d of data ?? []) if (d.path && d.signedUrl) r[d.path] = d.signedUrl;
  return r;
}

// --- Établissements -----------------------------------------------------------

async function verifierAdresse(supabase: SupabaseClient, gestionnaireId: string, adresseId: string | null) {
  if (!adresseId) return null;
  const { data } = await supabase.from("adresses_entreprise").select("id").eq("id", adresseId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurMenu("Adresse introuvable : choisissez-en une du Profil de l'entreprise.");
  return adresseId;
}

export async function enregistrerEtablissement(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const v = validerEtablissement(body);
  if (typeof v === "string") throw new ErreurMenu(v);
  v.adresse_id = await verifierAdresse(supabase, gestionnaireId, v.adresse_id);
  if (body.id !== undefined) {
    const e = await exigerEtablissement(supabase, gestionnaireId, body.id);
    if (e.devise !== v.devise) {
      const { count } = await supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("etablissement_id", e.id);
      if ((count ?? 0) > 0) throw new ErreurMenu("La devise ne peut plus changer une fois des plats ajoutés : les prix seraient faux.", 409);
    }
    const { error } = await supabase.from("restaurant_etablissements").update({ ...v, updated_at: maintenantIso() }).eq("id", e.id).eq("gestionnaire_id", gestionnaireId);
    if (error) throw new ErreurMenu("Enregistrement impossible.", 500);
    return { id: e.id };
  }
  const existants = await lireEtablissements(supabase, gestionnaireId);
  if (existants.length >= LIMITES_MENU.etablissements) throw new ErreurMenu(`${LIMITES_MENU.etablissements} établissements au plus.`);
  const { data, error } = await supabase
    .from("restaurant_etablissements")
    .insert({ ...v, gestionnaire_id: gestionnaireId, position: existants.length })
    .select("id")
    .single();
  if (error || !data) throw new ErreurMenu("Création impossible.", 500);
  return { id: (data as { id: string }).id };
}

export async function supprimerEtablissement(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const e = await exigerEtablissement(supabase, gestionnaireId, id);
  const [{ data: produits }, { data: formules }] = await Promise.all([
    supabase.from("restaurant_produits").select("photo_chemin").eq("etablissement_id", e.id),
    supabase.from("restaurant_formules").select("photo_chemin").eq("etablissement_id", e.id),
  ]);
  const photos = [...(produits ?? []), ...(formules ?? [])].map((p) => (p as { photo_chemin: string | null }).photo_chemin).filter((c): c is string => !!c);
  const { error } = await supabase.from("restaurant_etablissements").delete().eq("id", e.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurMenu("Suppression impossible.", 500);
  if (photos.length) await supabase.storage.from(BUCKET_RESTAURANT).remove(photos);
}

// Premier établissement créé automatiquement (nom de l'entreprise, première
// adresse, devise selon le fuseau) quand le module est ouvert pour la
// première fois.
export async function etablissementParDefaut(supabase: SupabaseClient, gestionnaireId: string): Promise<Etablissement[]> {
  const existants = await lireEtablissements(supabase, gestionnaireId);
  if (existants.length) return existants;
  const [{ data: profil }, { data: adresse }, fuseau] = await Promise.all([
    supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle(),
    supabase.from("adresses_entreprise").select("id, adresse, latitude, longitude").eq("gestionnaire_id", gestionnaireId).order("position").limit(1).maybeSingle(),
    lireFuseau(supabase, gestionnaireId),
  ]);
  const nom = ((profil as { nom?: string } | null)?.nom ?? "").trim().slice(0, 80) || "Mon restaurant";
  await supabase.from("restaurant_etablissements").insert({
    gestionnaire_id: gestionnaireId,
    nom,
    adresse_id: (adresse as { id: string } | null)?.id ?? null,
    devise: devisePourFuseau(fuseau),
    fuseau_horaire: adresse ? fuseauPropose({ ...(adresse as { adresse: string; latitude: number | null; longitude: number | null }), devise: devisePourFuseau(fuseau) }) : fuseau,
  });
  return lireEtablissements(supabase, gestionnaireId);
}

// --- Catégories ------------------------------------------------------------------

async function exigerCategorie(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurMenu("Catégorie invalide.");
  const { data } = await supabase.from("restaurant_categories").select("id").eq("id", id).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", etablissementId).maybeSingle();
  if (!data) throw new ErreurMenu("Catégorie introuvable.", 404);
  return id;
}

export async function enregistrerCategorie(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  const nom = typeof body.nom === "string" ? body.nom.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nom) throw new ErreurMenu("Donnez un nom à la catégorie.");
  const description = typeof body.description === "string" && body.description.trim() ? body.description.trim().slice(0, 300) : null;
  if (body.id !== undefined) {
    const id = await exigerCategorie(supabase, gestionnaireId, e.id, body.id);
    await supabase.from("restaurant_categories").update({ nom, description, updated_at: maintenantIso() }).eq("id", id);
    return { id };
  }
  const { count } = await supabase.from("restaurant_categories").select("id", { count: "exact", head: true }).eq("etablissement_id", e.id);
  if ((count ?? 0) >= LIMITES_MENU.categories) throw new ErreurMenu(`${LIMITES_MENU.categories} catégories au plus.`);
  const { data, error } = await supabase
    .from("restaurant_categories")
    .insert({ gestionnaire_id: gestionnaireId, etablissement_id: e.id, nom, description, position: count ?? 0 })
    .select("id")
    .single();
  if (error || !data) throw new ErreurMenu("Création impossible.", 500);
  return { id: (data as { id: string }).id };
}

export async function supprimerCategorie(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  const id = await exigerCategorie(supabase, gestionnaireId, e.id, body.id);
  const { count } = await supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("categorie_id", id);
  if ((count ?? 0) > 0) throw new ErreurMenu("Cette catégorie contient encore des plats : déplacez-les ou supprimez-les d'abord.", 409);
  await supabase.from("restaurant_categories").delete().eq("id", id).eq("gestionnaire_id", gestionnaireId);
}

// Nouvel ordre : seulement des identifiants du compte, dans le même parent.
async function ordonner(supabase: SupabaseClient, table: string, gestionnaireId: string, filtre: Record<string, string>, ids: unknown) {
  if (!Array.isArray(ids) || !ids.every(estUuid) || ids.length > LIMITES_MENU.produits) throw new ErreurMenu("Ordre invalide.");
  let requete = supabase.from(table).select("id").eq("gestionnaire_id", gestionnaireId);
  for (const [k, v] of Object.entries(filtre)) requete = requete.eq(k, v);
  const { data } = await requete;
  const permis = new Set(((data ?? []) as { id: string }[]).map((l) => l.id));
  const liste = (ids as string[]).filter((id) => permis.has(id));
  await Promise.all(liste.map((id, position) => supabase.from(table).update({ position }).eq("id", id).eq("gestionnaire_id", gestionnaireId)));
}

export async function ordonnerCategories(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  await ordonner(supabase, "restaurant_categories", gestionnaireId, { etablissement_id: e.id }, body.ids);
}

export async function ordonnerProduits(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  const categorie = await exigerCategorie(supabase, gestionnaireId, e.id, body.categorieId);
  await ordonner(supabase, "restaurant_produits", gestionnaireId, { categorie_id: categorie }, body.ids);
}

export async function ordonnerGroupes(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  await ordonner(supabase, "restaurant_groupes_options", gestionnaireId, {}, body.ids);
}

export async function ordonnerFormules(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  await ordonner(supabase, "restaurant_formules", gestionnaireId, { etablissement_id: e.id }, body.ids);
}

// --- Plats -----------------------------------------------------------------------

async function idsDuCompte(supabase: SupabaseClient, table: string, gestionnaireId: string, ids: string[], filtre?: Record<string, string>) {
  if (!ids.length) return [];
  let requete = supabase.from(table).select("id").eq("gestionnaire_id", gestionnaireId).in("id", ids);
  for (const [k, v] of Object.entries(filtre ?? {})) requete = requete.eq(k, v);
  const { data } = await requete;
  const permis = new Set(((data ?? []) as { id: string }[]).map((l) => l.id));
  return ids.filter((id) => permis.has(id));
}

export async function enregistrerProduit(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  const id = body.id === undefined ? null : body.id;
  // Menu géré par la caisse : pas de création ; les champs fournis par la
  // caisse gardent leur valeur (photos, mentions, service, suggestions,
  // statut et ce que la caisse ne fournit pas restent modifiables).
  let verrouille: Record<string, unknown> | null = null;
  if ((await sourceMenu(supabase, gestionnaireId, e.id)) === "hubrise") {
    if (id === null || !estUuid(id)) throw new ErreurMenu(MESSAGE_GERE_CAISSE, 409);
    const { data } = await supabase
      .from("restaurant_produits")
      .select("nom, prix, categorie_id, groupes_options, taux_tva, description, allergenes, geres_par_caisse")
      .eq("id", id)
      .eq("gestionnaire_id", gestionnaireId)
      .eq("etablissement_id", e.id)
      .maybeSingle();
    if (!data) throw new ErreurMenu("Plat introuvable.", 404);
    verrouille = data as Record<string, unknown>;
  }
  const brut = verrouille && body.produit && typeof body.produit === "object" ? { ...(body.produit as Record<string, unknown>) } : body.produit;
  if (verrouille && brut && typeof brut === "object") {
    const b = brut as Record<string, unknown>;
    for (const champ of (verrouille.geres_par_caisse as string[]) ?? []) for (const col of COLONNES_GEREES[champ] ?? []) b[col] = verrouille[col];
  }
  const v = validerProduit(brut, e.devise);
  if (typeof v === "string") throw new ErreurMenu(v);
  if (verrouille) {
    for (const champ of (verrouille.geres_par_caisse as string[]) ?? []) for (const col of COLONNES_GEREES[champ] ?? []) (v as Record<string, unknown>)[col] = verrouille[col];
  }
  await exigerCategorie(supabase, gestionnaireId, e.id, v.categorie_id);
  if (!verrouille || !((verrouille.geres_par_caisse as string[]) ?? []).includes("options")) {
    v.groupes_options = await idsDuCompte(supabase, "restaurant_groupes_options", gestionnaireId, v.groupes_options);
  }
  v.suggestions = await idsDuCompte(supabase, "restaurant_produits", gestionnaireId, v.suggestions.filter((s) => s !== id), { etablissement_id: e.id });
  if (id !== null) {
    if (!estUuid(id)) throw new ErreurMenu("Plat invalide.");
    const { data: avant } = await supabase.from("restaurant_produits").select("categorie_id").eq("id", id).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", e.id).maybeSingle();
    if (!avant) throw new ErreurMenu("Plat introuvable.", 404);
    const maj: Record<string, unknown> = { ...v, updated_at: maintenantIso() };
    if ((avant as { categorie_id: string }).categorie_id !== v.categorie_id) {
      const { count } = await supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("categorie_id", v.categorie_id);
      maj.position = count ?? 0;
    }
    const { error } = await supabase.from("restaurant_produits").update(maj).eq("id", id).eq("gestionnaire_id", gestionnaireId);
    if (error) throw new ErreurMenu("Enregistrement impossible.", 500);
    return { id };
  }
  const [{ count: total }, { count: dansCategorie }] = await Promise.all([
    supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("etablissement_id", e.id),
    supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("categorie_id", v.categorie_id),
  ]);
  if ((total ?? 0) >= LIMITES_MENU.produits) throw new ErreurMenu(`${LIMITES_MENU.produits} plats au plus par établissement.`);
  const { data, error } = await supabase
    .from("restaurant_produits")
    .insert({ ...v, gestionnaire_id: gestionnaireId, etablissement_id: e.id, position: dansCategorie ?? 0 })
    .select("id")
    .single();
  if (error || !data) throw new ErreurMenu("Création impossible.", 500);
  return { id: (data as { id: string }).id };
}

export async function changerStatut(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const table = body.type === "formule" ? "restaurant_formules" : body.type === "option" ? null : "restaurant_produits";
  const statut = body.statut as StatutVente;
  if (body.type === "option") {
    // Rupture d'une option dans un groupe.
    if (!estUuid(body.groupeId) || typeof body.optionId !== "string") throw new ErreurMenu("Option invalide.");
    const { data } = await supabase.from("restaurant_groupes_options").select("options").eq("id", body.groupeId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    if (!data) throw new ErreurMenu("Groupe introuvable.", 404);
    // rupture_manuelle : gardée par la synchronisation de la caisse (HubRise).
    const options = ((data as { options: GroupeOptions["options"] }).options ?? []).map((o) => (o.id === body.optionId ? { ...o, rupture: body.rupture === true, rupture_manuelle: body.rupture === true } : o));
    await supabase.from("restaurant_groupes_options").update({ options, updated_at: maintenantIso() }).eq("id", body.groupeId).eq("gestionnaire_id", gestionnaireId);
    return;
  }
  if (!estUuid(body.id) || !["en_vente", "rupture", "masque"].includes(statut)) throw new ErreurMenu("Requête invalide.");
  const { data, error } = await supabase
    .from(table as string)
    .update({ statut, updated_at: maintenantIso() })
    .eq("id", body.id)
    .eq("gestionnaire_id", gestionnaireId)
    .select("id");
  if (error) throw new ErreurMenu("Enregistrement impossible.", 500);
  if (!data?.length) throw new ErreurMenu("Élément introuvable.", 404);
}

export async function supprimerProduit(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurMenu("Plat invalide.");
  const { data } = await supabase.from("restaurant_produits").select("id, etablissement_id, photo_chemin").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurMenu("Plat introuvable.", 404);
  const p = data as { id: string; etablissement_id: string; photo_chemin: string | null };
  await exigerMenuAkilai(supabase, gestionnaireId, p.etablissement_id);
  // Retiré des suggestions des autres plats et des étapes des formules.
  const [{ data: avecSuggestion }, { data: formules }] = await Promise.all([
    supabase.from("restaurant_produits").select("id, suggestions").eq("etablissement_id", p.etablissement_id).contains("suggestions", [p.id]),
    supabase.from("restaurant_formules").select("id, etapes").eq("etablissement_id", p.etablissement_id),
  ]);
  for (const l of (avecSuggestion ?? []) as { id: string; suggestions: string[] }[]) {
    await supabase.from("restaurant_produits").update({ suggestions: l.suggestions.filter((s) => s !== p.id) }).eq("id", l.id);
  }
  for (const f of (formules ?? []) as { id: string; etapes: Formule["etapes"] }[]) {
    if (!f.etapes.some((e) => e.produits.some((c) => c.produit_id === p.id))) continue;
    const etapes = f.etapes.map((e) => ({ ...e, produits: e.produits.filter((c) => c.produit_id !== p.id) }));
    await supabase.from("restaurant_formules").update({ etapes, updated_at: maintenantIso() }).eq("id", f.id);
  }
  await supabase.from("restaurant_produits").delete().eq("id", p.id).eq("gestionnaire_id", gestionnaireId);
  if (p.photo_chemin) await supabase.storage.from(BUCKET_RESTAURANT).remove([p.photo_chemin]);
}

// --- Groupes d'options -----------------------------------------------------------

export async function enregistrerGroupe(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const etablissements = await lireEtablissements(supabase, gestionnaireId);
  if (body.id !== undefined) await exigerGroupeAkilai(supabase, gestionnaireId, body.id);
  const devise: Devise = (etablissements.find((e) => e.id === body.etablissementId) ?? etablissements[0])?.devise ?? "XOF";
  const v = validerGroupe(body.groupe, devise);
  if (typeof v === "string") throw new ErreurMenu(v);
  if (body.id !== undefined) {
    if (!estUuid(body.id)) throw new ErreurMenu("Groupe invalide.");
    const { data, error } = await supabase.from("restaurant_groupes_options").update({ ...v, updated_at: maintenantIso() }).eq("id", body.id).eq("gestionnaire_id", gestionnaireId).select("id");
    if (error) throw new ErreurMenu("Enregistrement impossible.", 500);
    if (!data?.length) throw new ErreurMenu("Groupe introuvable.", 404);
    return { id: body.id };
  }
  const { count } = await supabase.from("restaurant_groupes_options").select("id", { count: "exact", head: true }).eq("gestionnaire_id", gestionnaireId).is("hubrise_cle", null);
  if ((count ?? 0) >= LIMITES_MENU.groupes) throw new ErreurMenu(`${LIMITES_MENU.groupes} groupes d'options au plus.`);
  const { data, error } = await supabase.from("restaurant_groupes_options").insert({ ...v, gestionnaire_id: gestionnaireId, position: count ?? 0 }).select("id").single();
  if (error || !data) throw new ErreurMenu("Création impossible.", 500);
  return { id: (data as { id: string }).id };
}

async function exigerGroupeAkilai(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) return;
  const { data } = await supabase.from("restaurant_groupes_options").select("hubrise_cle").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if ((data as { hubrise_cle: string | null } | null)?.hubrise_cle) throw new ErreurMenu(MESSAGE_GERE_CAISSE, 409);
}

export async function supprimerGroupe(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurMenu("Groupe invalide.");
  await exigerGroupeAkilai(supabase, gestionnaireId, id);
  const { data: produits } = await supabase.from("restaurant_produits").select("id, groupes_options").eq("gestionnaire_id", gestionnaireId).contains("groupes_options", [id]);
  for (const p of (produits ?? []) as { id: string; groupes_options: string[] }[]) {
    await supabase.from("restaurant_produits").update({ groupes_options: p.groupes_options.filter((g) => g !== id) }).eq("id", p.id);
  }
  await supabase.from("restaurant_groupes_options").delete().eq("id", id).eq("gestionnaire_id", gestionnaireId);
}

// --- Formules --------------------------------------------------------------------

export async function enregistrerFormule(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  const v = validerFormule(body.formule, e.devise);
  if (typeof v === "string") throw new ErreurMenu(v);
  const tous = [...new Set(v.etapes.flatMap((x) => x.produits.map((c) => c.produit_id)))];
  const permis = new Set(await idsDuCompte(supabase, "restaurant_produits", gestionnaireId, tous, { etablissement_id: e.id }));
  for (const etape of v.etapes) {
    etape.produits = etape.produits.filter((c) => permis.has(c.produit_id));
    if (etape.produits.length < etape.quantite) throw new ErreurMenu(`« ${etape.nom} » : choisissez des plats de cet établissement.`);
  }
  if (body.id !== undefined) {
    if (!estUuid(body.id)) throw new ErreurMenu("Formule invalide.");
    const { data, error } = await supabase.from("restaurant_formules").update({ ...v, updated_at: maintenantIso() }).eq("id", body.id).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", e.id).select("id");
    if (error) throw new ErreurMenu("Enregistrement impossible.", 500);
    if (!data?.length) throw new ErreurMenu("Formule introuvable.", 404);
    return { id: body.id };
  }
  const { count } = await supabase.from("restaurant_formules").select("id", { count: "exact", head: true }).eq("etablissement_id", e.id);
  if ((count ?? 0) >= LIMITES_MENU.formules) throw new ErreurMenu(`${LIMITES_MENU.formules} formules au plus.`);
  const { data, error } = await supabase.from("restaurant_formules").insert({ ...v, gestionnaire_id: gestionnaireId, etablissement_id: e.id, position: count ?? 0 }).select("id").single();
  if (error || !data) throw new ErreurMenu("Création impossible.", 500);
  return { id: (data as { id: string }).id };
}

export async function supprimerFormule(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurMenu("Formule invalide.");
  const { data } = await supabase.from("restaurant_formules").select("photo_chemin").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurMenu("Formule introuvable.", 404);
  await supabase.from("restaurant_formules").delete().eq("id", id).eq("gestionnaire_id", gestionnaireId);
  const chemin = (data as { photo_chemin: string | null }).photo_chemin;
  if (chemin) await supabase.storage.from(BUCKET_RESTAURANT).remove([chemin]);
}

// --- Photos des plats ---------------------------------------------------------------

const TYPES_PHOTO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// URL d'envoi signées pour plusieurs photos (dossier temporaire du compte).
export async function preparerPhotos(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const fichiers = Array.isArray(body.fichiers) ? body.fichiers : [];
  if (!fichiers.length || fichiers.length > LIMITES_MENU.photosParEnvoi) throw new ErreurMenu(`De 1 à ${LIMITES_MENU.photosParEnvoi} photos à la fois.`);
  const envois = [];
  for (const f of fichiers) {
    const x = (f ?? {}) as Record<string, unknown>;
    const ext = TYPES_PHOTO[String(x.typeMime)];
    if (!ext) throw new ErreurMenu("Photos JPEG, PNG ou WebP seulement.");
    if (!(Number(x.taille) > 0 && Number(x.taille) <= LIMITES_MENU.octetsPhoto)) throw new ErreurMenu("Photo trop lourde : 10 Mo au plus.");
    const chemin = `${gestionnaireId}/temp/${randomUUID()}.${ext}`;
    const { data, error } = await supabase.storage.from(BUCKET_RESTAURANT).createSignedUploadUrl(chemin);
    if (error || !data) throw new ErreurMenu("Préparation de l'envoi impossible.", 500);
    envois.push({ chemin: data.path, jeton: data.token });
  }
  return { bucket: BUCKET_RESTAURANT, envois };
}

// Recadrage carré (sujet principal gardé, 800 × 800, JPEG), puis rattachement
// au plat ou à la formule ; l'ancienne photo et le fichier temporaire sont effacés.
export async function attribuerPhoto(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const table = body.cible === "formule" ? "restaurant_formules" : "restaurant_produits";
  if (!estUuid(body.id)) throw new ErreurMenu("Élément invalide.");
  const chemin = typeof body.chemin === "string" ? body.chemin : "";
  if (!chemin.startsWith(`${gestionnaireId}/temp/`) || chemin.includes("..")) throw new ErreurMenu("Fichier invalide.");
  const { data: ligne } = await supabase.from(table).select("id, photo_chemin").eq("id", body.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!ligne) throw new ErreurMenu("Élément introuvable.", 404);
  const { data: fichier, error } = await supabase.storage.from(BUCKET_RESTAURANT).download(chemin);
  if (error || !fichier) throw new ErreurMenu("Photo non reçue : recommencez.");
  const sharp = (await import("sharp")).default;
  let jpeg: Buffer;
  try {
    jpeg = await sharp(Buffer.from(await fichier.arrayBuffer()), { failOn: "error" })
      .rotate()
      .resize({ width: 800, height: 800, fit: "cover", position: "attention" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85 })
      .toBuffer();
    // Plafond de 1 Mo (limite des images de HubRise et des envois WhatsApp
    // légers) : qualité réduite si besoin.
    for (const q of [75, 65, 55]) {
      if (jpeg.length <= TAILLE_MAX_IMAGE_HUBRISE) break;
      jpeg = await sharp(jpeg).jpeg({ quality: q }).toBuffer();
    }
  } catch {
    await supabase.storage.from(BUCKET_RESTAURANT).remove([chemin]);
    throw new ErreurMenu("Image illisible : choisissez une photo JPEG, PNG ou WebP.");
  }
  const destination = `${gestionnaireId}/produits/${body.id}-${randomUUID().slice(0, 8)}.jpg`;
  const { error: errUp } = await supabase.storage.from(BUCKET_RESTAURANT).upload(destination, jpeg, { contentType: "image/jpeg" });
  if (errUp) throw new ErreurMenu("Enregistrement de la photo impossible.", 500);
  await supabase.from(table).update({ photo_chemin: destination, updated_at: maintenantIso() }).eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
  const ancien = (ligne as { photo_chemin: string | null }).photo_chemin;
  await supabase.storage.from(BUCKET_RESTAURANT).remove([chemin, ...(ancien ? [ancien] : [])]);
  const urls = await urlsPhotos(supabase, [destination]);
  return { chemin: destination, url: urls[destination] ?? null };
}

export async function retirerPhoto(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const table = body.cible === "formule" ? "restaurant_formules" : "restaurant_produits";
  if (!estUuid(body.id)) throw new ErreurMenu("Élément invalide.");
  const { data } = await supabase.from(table).select("photo_chemin").eq("id", body.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurMenu("Élément introuvable.", 404);
  const chemin = (data as { photo_chemin: string | null }).photo_chemin;
  await supabase.from(table).update({ photo_chemin: null, updated_at: maintenantIso() }).eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
  if (chemin) await supabase.storage.from(BUCKET_RESTAURANT).remove([chemin]);
}

// --- CSV ---------------------------------------------------------------------------

export async function exporterCsv(supabase: SupabaseClient, gestionnaireId: string, etablissementId: unknown) {
  const e = await exigerEtablissement(supabase, gestionnaireId, etablissementId);
  const menu = await lireMenu(supabase, gestionnaireId, e);
  return { csv: csvMenu(menu.categories, menu.produits, e.devise) };
}

async function categoriesParNom(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string) {
  const { data } = await supabase.from("restaurant_categories").select("id, nom, position").eq("etablissement_id", etablissementId).eq("gestionnaire_id", gestionnaireId);
  const lignes = (data ?? []) as { id: string; nom: string; position: number }[];
  return { map: new Map(lignes.map((c) => [c.nom.toLowerCase(), c.id])), position: lignes.length };
}

async function categoriePour(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string, nom: string, cache: Awaited<ReturnType<typeof categoriesParNom>>) {
  const cle = nom.toLowerCase();
  const existante = cache.map.get(cle);
  if (existante) return existante;
  if (cache.map.size >= LIMITES_MENU.categories) throw new ErreurMenu(`${LIMITES_MENU.categories} catégories au plus.`);
  const { data, error } = await supabase
    .from("restaurant_categories")
    .insert({ gestionnaire_id: gestionnaireId, etablissement_id: etablissementId, nom: nom.slice(0, 60), position: cache.position++ })
    .select("id")
    .single();
  if (error || !data) throw new ErreurMenu("Création d'une catégorie impossible.", 500);
  cache.map.set(cle, (data as { id: string }).id);
  return (data as { id: string }).id;
}

async function placesRestantes(supabase: SupabaseClient, etablissementId: string) {
  const { count } = await supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("etablissement_id", etablissementId);
  return LIMITES_MENU.produits - (count ?? 0);
}

// Ajout des plats d'un fichier CSV (les plats existants ne sont pas touchés).
export async function importerCsv(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  if (typeof body.texte !== "string" || body.texte.length > 1_000_000) throw new ErreurMenu("Fichier CSV invalide (1 Mo au plus).");
  const { lignes, erreurs } = analyserCsvMenu(body.texte, e.devise);
  if (!lignes.length) throw new ErreurMenu(erreurs[0] ?? "Aucun plat lisible dans le fichier.");
  if (lignes.length > (await placesRestantes(supabase, e.id))) throw new ErreurMenu(`${LIMITES_MENU.produits} plats au plus par établissement.`);
  const cache = await categoriesParNom(supabase, gestionnaireId, e.id);
  const positions = new Map<string, number>();
  const aInserer = [];
  for (const l of lignes) {
    const categorie_id = await categoriePour(supabase, gestionnaireId, e.id, l.categorie, cache);
    if (!positions.has(categorie_id)) {
      const { count } = await supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("categorie_id", categorie_id);
      positions.set(categorie_id, count ?? 0);
    }
    const position = positions.get(categorie_id) as number;
    positions.set(categorie_id, position + 1);
    const { categorie: _c, ...produit } = l;
    void _c;
    aInserer.push({ ...produit, categorie_id, gestionnaire_id: gestionnaireId, etablissement_id: e.id, position });
  }
  const { error } = await supabase.from("restaurant_produits").insert(aInserer);
  if (error) {
    console.error("[restaurant] Import CSV en échec", { code: error.code });
    throw new ErreurMenu("Import impossible.", 500);
  }
  return { ajoutes: aInserer.length, erreurs };
}

// --- Import par l'IA (photo ou PDF du menu) ---------------------------------------

const TYPES_IMPORT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

type FichierImport = { chemin: string; type_mime: string; nom: string | null };

export async function preparerImport(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const e = await exigerEtablissement(supabase, gestionnaireId, body.etablissementId);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  const fichiers = Array.isArray(body.fichiers) ? body.fichiers : [];
  if (!fichiers.length || fichiers.length > LIMITES_MENU.fichiersImport) throw new ErreurMenu(`De 1 à ${LIMITES_MENU.fichiersImport} fichiers.`);
  const pdfs = fichiers.filter((f) => (f as Record<string, unknown>)?.typeMime === "application/pdf").length;
  if (pdfs > 1 || (pdfs === 1 && fichiers.length > 1)) throw new ErreurMenu("Importez un seul PDF, ou des photos (10 au plus).");
  const id = randomUUID();
  const lignes: FichierImport[] = [];
  const envois = [];
  for (const [i, f] of fichiers.entries()) {
    const x = (f ?? {}) as Record<string, unknown>;
    const ext = TYPES_IMPORT[String(x.typeMime)];
    if (!ext) throw new ErreurMenu("Photos (JPEG, PNG, WebP) ou PDF seulement.");
    if (!(Number(x.taille) > 0 && Number(x.taille) <= LIMITES_MENU.octetsImport)) throw new ErreurMenu("Fichier trop lourd : 10 Mo au plus.");
    const chemin = `${gestionnaireId}/imports/${id}/${i}.${ext}`;
    const { data, error } = await supabase.storage.from(BUCKET_RESTAURANT).createSignedUploadUrl(chemin);
    if (error || !data) throw new ErreurMenu("Préparation de l'envoi impossible.", 500);
    lignes.push({ chemin, type_mime: String(x.typeMime), nom: typeof x.nom === "string" ? x.nom.slice(0, 120) : null });
    envois.push({ chemin: data.path, jeton: data.token });
  }
  const { error } = await supabase.from("restaurant_imports").insert({ id, gestionnaire_id: gestionnaireId, etablissement_id: e.id, fichiers: lignes });
  if (error) throw new ErreurMenu("Préparation de l'import impossible.", 500);
  return { id, bucket: BUCKET_RESTAURANT, envois };
}

async function lireImport(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurMenu("Import invalide.");
  const { data } = await supabase.from("restaurant_imports").select("id, etablissement_id, statut, fichiers, brouillon, nb_pages").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurMenu("Import introuvable.", 404);
  return data as { id: string; etablissement_id: string; statut: string; fichiers: FichierImport[]; brouillon: unknown; nb_pages: number | null };
}

export async function lancerImport(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const imp = await lireImport(supabase, gestionnaireId, id);
  if (imp.statut !== "en_attente") throw new ErreurMenu("Cet import est déjà lancé.", 409);
  await supabase.from("restaurant_imports").update({ statut: "en_cours", updated_at: maintenantIso() }).eq("id", imp.id);
  return imp.id;
}

const CONSIGNE_IMPORT = `Tu lis le menu d'un restaurant (photos ou PDF) et tu le recopies fidèlement en JSON, sans rien inventer.
Réponds UNIQUEMENT avec un objet JSON de la forme :
{"categories":[{"nom":"Entrées","produits":[{"nom":"…","description":"…","prix":2500,"options":["Cuisson"]}]}],
 "groupes":[{"nom":"Cuisson","choix":"unique","options":[{"nom":"Saignant","prix":0}]}],
 "remarques":["…"]}
Règles :
- Garde l'ordre et les noms de catégories du menu (Entrées, Plats, Desserts, Boissons…). Sans catégorie visible, utilise « Plats ».
- prix : nombre seul, sans devise ni espace (2500, 12.5). Prix illisible ou absent : null. N'invente jamais un prix.
- description : texte du menu sous le plat, sinon null. Ne rédige pas de description toi-même.
- options : noms des groupes d'options qui s'appliquent au plat (cuisson, sauce, accompagnement, suppléments…), repris dans "groupes".
- groupes : seulement les choix écrits sur le menu ; "choix" vaut "multiple" pour des suppléments à cumuler, sinon "unique" ; prix 0 si l'option est sans supplément.
- remarques : ce qui est illisible ou ambigu (prix douteux, plat coupé…), en français, phrases courtes.`;

export type LectureMenu = (contenus: { type_mime: string; base64: string; nom: string }[]) => Promise<unknown>;

export const lireMenuParIa: LectureMenu = async (contenus) => {
  const parties: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [{ type: "text", text: "Voici le menu à recopier." }];
  for (const c of contenus) {
    if (c.type_mime === "application/pdf") parties.push({ type: "file", file: { filename: c.nom || "menu.pdf", file_data: `data:application/pdf;base64,${c.base64}` } });
    else parties.push({ type: "image_url", image_url: { url: `data:${c.type_mime};base64,${c.base64}`, detail: "high" } });
  }
  const reponse = await openai().chat.completions.create(
    {
      model: MODELE_IMPORT,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: CONSIGNE_IMPORT },
        { role: "user", content: parties },
      ],
    },
    { timeout: 55_000 }
  );
  return JSON.parse(reponse.choices[0]?.message?.content ?? "{}");
};

async function compterPages(contenu: Buffer, typeMime: string) {
  if (typeMime !== "application/pdf") return 1;
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(contenu));
  return pdf.numPages;
}

// Lecture du menu par l'IA, lancée en tâche de fond (after()). Débit en
// crédits (mode mesure : jamais bloquant) par photo ou page de PDF,
// remboursé si la lecture échoue. Rien n'est ajouté au menu : le brouillon
// attend la relecture du client.
export async function analyserImport(supabase: SupabaseClient, gestionnaireId: string, id: string, lecture: LectureMenu = lireMenuParIa) {
  const marquer = (maj: Record<string, unknown>) => supabase.from("restaurant_imports").update({ ...maj, updated_at: maintenantIso() }).eq("id", id).eq("gestionnaire_id", gestionnaireId);
  let debite = false;
  try {
    const imp = await lireImport(supabase, gestionnaireId, id);
    const e = await exigerEtablissement(supabase, gestionnaireId, imp.etablissement_id);
    const contenus: { type_mime: string; base64: string; nom: string }[] = [];
    let pages = 0;
    for (const f of imp.fichiers) {
      const { data, error } = await supabase.storage.from(BUCKET_RESTAURANT).download(f.chemin);
      if (error || !data) throw new ErreurMenu("Fichier non reçu : recommencez l'import.");
      const contenu = Buffer.from(await data.arrayBuffer());
      pages += await compterPages(contenu, f.type_mime);
      contenus.push({ type_mime: f.type_mime, base64: contenu.toString("base64"), nom: f.nom ?? "menu" });
    }
    if (pages > LIMITES_MENU.pagesImport) throw new ErreurMenu(`${LIMITES_MENU.pagesImport} pages au plus : découpez le PDF ou importez des photos des pages.`);
    const tarif = tarifPour(await lireTarifs(supabase, ACTION_IMPORT_MENU), null, "*");
    const montant = Math.round((tarif?.credits ?? 0) * pagesFacturees(pages) * 100) / 100;
    const debit = await debiterCredits(supabase, {
      gestionnaireId,
      montant,
      motif: `Lecture d'un menu par l'IA (${pages} page${pages > 1 ? "s" : ""})`,
      module: "ia",
      action: ACTION_IMPORT_MENU,
      referenceType: "restaurant_import",
      referenceId: id,
    });
    if (!debit.autorise) throw new ErreurMenu(debit.message ?? "Solde de crédits insuffisant.", 402);
    debite = montant > 0;
    const brut = await lecture(contenus);
    const brouillon = normaliserBrouillon(brut, e.devise);
    if (!brouillon.categories.length) throw new ErreurMenu("Aucun plat lisible : essayez une photo plus nette, bien éclairée et prise de face.");
    await marquer({ statut: "pret", brouillon, nb_pages: pages, erreur: null });
    console.info("[restaurant] Menu lu par l'IA", { import: id, pages, produits: brouillon.categories.reduce((t, c) => t + c.produits.length, 0) });
  } catch (err) {
    const message = err instanceof ErreurMenu ? err.message : "Lecture du menu impossible pour le moment : réessayez dans quelques minutes.";
    if (!(err instanceof ErreurMenu)) console.error("[restaurant] Lecture du menu en échec", { import: id, erreur: (err as Error)?.name });
    await marquer({ statut: "erreur", erreur: message.slice(0, 300) });
    if (debite) await rembourserCredits(supabase, { gestionnaireId, referenceType: "restaurant_import", referenceId: id, motif: "Lecture du menu en échec : crédits rendus" });
  }
}

// Validation du brouillon relu : catégories reprises par nom, groupes
// d'options créés, plats ajoutés (les plats existants ne sont pas touchés).
export async function validerImport(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const imp = await lireImport(supabase, gestionnaireId, body.id);
  if (imp.statut !== "pret") throw new ErreurMenu("Cet import n'est pas prêt à être validé.", 409);
  const e = await exigerEtablissement(supabase, gestionnaireId, imp.etablissement_id);
  await exigerMenuAkilai(supabase, gestionnaireId, e.id);
  const brouillon: BrouillonMenu = normaliserBrouillon(body.brouillon ?? imp.brouillon, e.devise);
  const sansPrix = produitsSansPrix(brouillon);
  if (sansPrix.length) throw new ErreurMenu(`Indiquez le prix de : ${sansPrix.slice(0, 5).join(", ")}${sansPrix.length > 5 ? "…" : ""} (ou décochez ces plats).`);
  const retenus = brouillon.categories.map((c) => ({ ...c, produits: c.produits.filter((p) => p.inclure) })).filter((c) => c.produits.length);
  const nb = retenus.reduce((t, c) => t + c.produits.length, 0);
  if (!nb) throw new ErreurMenu("Cochez au moins un plat à ajouter.");
  if (nb > (await placesRestantes(supabase, e.id))) throw new ErreurMenu(`${LIMITES_MENU.produits} plats au plus par établissement.`);

  // Groupes d'options : repris par nom s'ils existent déjà dans le compte.
  const { data: existants } = await supabase.from("restaurant_groupes_options").select("id, nom").eq("gestionnaire_id", gestionnaireId);
  const groupes = new Map(((existants ?? []) as { id: string; nom: string }[]).map((g) => [g.nom.toLowerCase(), g.id]));
  let positionGroupe = groupes.size;
  for (const g of brouillon.groupes.filter((x) => x.inclure)) {
    if (groupes.has(g.nom.toLowerCase()) || groupes.size >= LIMITES_MENU.groupes) continue;
    const v = validerGroupe({ nom: g.nom, choix: g.choix, obligatoire: false, minimum: 0, maximum: g.choix === "multiple" ? g.options.length : 1, options: g.options }, e.devise);
    if (typeof v === "string") continue;
    const { data } = await supabase.from("restaurant_groupes_options").insert({ ...v, gestionnaire_id: gestionnaireId, position: positionGroupe++ }).select("id").single();
    if (data) groupes.set(g.nom.toLowerCase(), (data as { id: string }).id);
  }

  const cache = await categoriesParNom(supabase, gestionnaireId, e.id);
  const aInserer: Record<string, unknown>[] = [];
  for (const c of retenus) {
    const categorie_id = await categoriePour(supabase, gestionnaireId, e.id, c.nom, cache);
    const { count } = await supabase.from("restaurant_produits").select("id", { count: "exact", head: true }).eq("categorie_id", categorie_id);
    c.produits.forEach((p, i) => {
      aInserer.push({
        gestionnaire_id: gestionnaireId,
        etablissement_id: e.id,
        categorie_id,
        nom: p.nom,
        description: p.description,
        prix: p.prix ?? 0,
        position: (count ?? 0) + i,
        groupes_options: [...new Set(p.options.map((o) => groupes.get(o.toLowerCase())).filter((x): x is string => !!x))].slice(0, 10),
      });
    });
  }
  const { error } = await supabase.from("restaurant_produits").insert(aInserer);
  if (error) {
    console.error("[restaurant] Validation de l'import en échec", { code: error.code });
    throw new ErreurMenu("Ajout des plats impossible.", 500);
  }
  await supabase.from("restaurant_imports").update({ statut: "valide", brouillon, valide_le: maintenantIso(), updated_at: maintenantIso() }).eq("id", imp.id);
  await supabase.storage.from(BUCKET_RESTAURANT).remove(imp.fichiers.map((f) => f.chemin));
  return { ajoutes: aInserer.length };
}

export async function enregistrerBrouillon(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const imp = await lireImport(supabase, gestionnaireId, body.id);
  if (imp.statut !== "pret") throw new ErreurMenu("Cet import n'est plus modifiable.", 409);
  const e = await exigerEtablissement(supabase, gestionnaireId, imp.etablissement_id);
  await supabase.from("restaurant_imports").update({ brouillon: normaliserBrouillon(body.brouillon, e.devise), updated_at: maintenantIso() }).eq("id", imp.id);
}

export async function abandonnerImport(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const imp = await lireImport(supabase, gestionnaireId, id);
  if (imp.statut === "valide") throw new ErreurMenu("Cet import est déjà validé.", 409);
  await supabase.from("restaurant_imports").update({ statut: "abandonne", updated_at: maintenantIso() }).eq("id", imp.id);
  await supabase.storage.from(BUCKET_RESTAURANT).remove(imp.fichiers.map((f) => f.chemin));
}

// --- Menu disponible (préparé pour R1-b, pas encore utilisé par l'assistant) -----

// Menu proposé par un établissement à un instant donné (horaires de commande
// ou d'ouverture, service midi/soir, jours, ruptures, options), au format
// compact de construireMenuDisponible. Toujours filtré par compte.
export async function menuDisponible(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string, instant: Date = new Date()): Promise<MenuCompact> {
  const e = await exigerEtablissement(supabase, gestionnaireId, etablissementId);
  const [donnees, { horaires, fermetures }] = await Promise.all([
    lireMenu(supabase, gestionnaireId, e),
    lireHorairesEntreprise(supabase, gestionnaireId),
  ]);
  const fuseau = e.fuseau_horaire;
  // Menu géré par la caisse : les formules d'AkilAI ne sont pas proposées
  // (les formules de la caisse ne sont pas encore importées).
  if ((await sourceMenu(supabase, gestionnaireId, e.id)) === "hubrise") donnees.formules = [];
  return construireMenuDisponible(donnees, etatCommande(e, horaires, fermetures, instant, fuseau));
}
