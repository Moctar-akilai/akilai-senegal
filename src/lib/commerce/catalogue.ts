import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { utcVersLocal } from "@/lib/fuseau";
import { fuseauPropose } from "@/lib/fuseaux-iana";
import { devisePourFuseau } from "@/lib/restaurant/menu-commun";
import {
  estUuid,
  LIMITES_CATALOGUE,
  lireQuantite,
  memeTexte,
  normaliser,
  TYPES_AJUSTEMENT,
  TYPES_PHOTO,
  validerBoutique,
  validerProduit,
  type Boutique,
  type FiltreCatalogue,
  type Photo,
  type Produit,
  type ProduitSaisi,
  type Rayon,
  type Variante,
  ordonnerValeurs,
  type Axe,
} from "./catalogue-commun";
import { DELAI_ACCEPTATION_BOUTIQUE } from "./commande-commun";
import { analyserImport, csvCatalogue, lireCorrespondance, lireTableau } from "./import-commun";

// ============================================================================
// Module Commerce, étape C1 (migration 083) : lecture et écriture du catalogue.
// Une boutique = un établissement de métier « commerce ». Chaque requête est
// filtrée par gestionnaire_id ; le stock ne change que par les fonctions SQL
// de la migration (jamais par un update direct).
// ============================================================================

export const BUCKET_COMMERCE = "commerce";

export class ErreurCatalogue extends Error {
  constructor(
    message: string,
    public statut = 400,
    public champ?: string
  ) {
    super(message);
  }
}

const iso = () => new Date().toISOString();
const COLONNES_BOUTIQUE = "id, nom, adresse_id, devise, fuseau_horaire";
const COLONNES_PRODUIT = "id, rayon_id, nom, description, marque, matiere, guide_tailles, axes, prix, prix_barre, promotion, photos, statut, suivi_stock, seuil_stock_bas";
const COLONNES_VARIANTE = "id, valeurs, cle, sku, code_barres, prix, stock, reserve, actif, position";

export const jourBoutique = (b: Pick<Boutique, "fuseau_horaire">, instant = new Date()) => utcVersLocal(instant, b.fuseau_horaire).date;

// --- Boutiques ---------------------------------------------------------------------

export async function lireBoutiques(supabase: SupabaseClient, gestionnaireId: string): Promise<Boutique[]> {
  const { data } = await supabase.from("restaurant_etablissements").select(COLONNES_BOUTIQUE).eq("gestionnaire_id", gestionnaireId).eq("metier", "commerce").order("position").order("created_at");
  return (data ?? []) as Boutique[];
}

export async function exigerBoutique(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<Boutique> {
  if (!estUuid(id)) throw new ErreurCatalogue("Boutique invalide.");
  const { data } = await supabase.from("restaurant_etablissements").select(COLONNES_BOUTIQUE).eq("id", id).eq("gestionnaire_id", gestionnaireId).eq("metier", "commerce").maybeSingle();
  if (!data) throw new ErreurCatalogue("Boutique introuvable.", 404);
  return data as Boutique;
}

// Première boutique créée à l'ouverture du module (nom de l'entreprise,
// première adresse, devise selon le fuseau). Aucun numéro WhatsApp relié.
export async function boutiqueParDefaut(supabase: SupabaseClient, gestionnaireId: string): Promise<Boutique[]> {
  const existantes = await lireBoutiques(supabase, gestionnaireId);
  if (existantes.length) return existantes;
  const [{ data: profil }, { data: entreprise }, { data: adresse }, fuseau] = await Promise.all([
    supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle(),
    supabase.from("profils_entreprise").select("nom_entreprise").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    supabase.from("adresses_entreprise").select("id, adresse, latitude, longitude").eq("gestionnaire_id", gestionnaireId).order("position").limit(1).maybeSingle(),
    lireFuseau(supabase, gestionnaireId),
  ]);
  const devise = devisePourFuseau(fuseau);
  const nom = ((entreprise?.nom_entreprise as string | null) || (profil?.nom as string | null) || "").trim().slice(0, 80) || "Ma boutique";
  await supabase.from("restaurant_etablissements").insert({
    gestionnaire_id: gestionnaireId,
    metier: "commerce",
    delai_acceptation_minutes: DELAI_ACCEPTATION_BOUTIQUE,
    nom,
    adresse_id: adresse?.id ?? null,
    devise,
    fuseau_horaire: adresse ? fuseauPropose({ ...adresse, devise }) : fuseau,
  });
  return lireBoutiques(supabase, gestionnaireId);
}

export async function enregistrerBoutique(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const v = validerBoutique(body);
  if ("erreur" in v) throw new ErreurCatalogue(v.erreur);
  if (v.ok.adresse_id) {
    const { data } = await supabase.from("adresses_entreprise").select("id").eq("id", v.ok.adresse_id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
    if (!data) throw new ErreurCatalogue("Adresse introuvable.", 404);
  }
  if (body.id !== undefined) {
    const b = await exigerBoutique(supabase, gestionnaireId, body.id);
    if (b.devise !== v.ok.devise && (await compterProduits(supabase, b.id)) > 0) throw new ErreurCatalogue("La devise ne peut plus changer une fois des produits ajoutés : les prix seraient faux.", 409);
    const { error } = await supabase.from("restaurant_etablissements").update({ ...v.ok, updated_at: iso() }).eq("id", b.id).eq("gestionnaire_id", gestionnaireId);
    if (error) throw new ErreurCatalogue("Enregistrement impossible.", 500);
    return { id: b.id };
  }
  const existantes = await lireBoutiques(supabase, gestionnaireId);
  if (existantes.length >= LIMITES_CATALOGUE.boutiques) throw new ErreurCatalogue(`${LIMITES_CATALOGUE.boutiques} boutiques au plus.`);
  const { data, error } = await supabase.from("restaurant_etablissements").insert({ ...v.ok, gestionnaire_id: gestionnaireId, metier: "commerce", delai_acceptation_minutes: DELAI_ACCEPTATION_BOUTIQUE, position: existantes.length }).select("id").single();
  if (error || !data) throw new ErreurCatalogue("Création impossible.", 500);
  return { id: data.id as string };
}

export async function supprimerBoutique(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  const b = await exigerBoutique(supabase, gestionnaireId, id);
  if ((await lireBoutiques(supabase, gestionnaireId)).length < 2) throw new ErreurCatalogue("Gardez au moins une boutique.", 409);
  const { count } = await supabase.from("commerce_variantes").select("id", { count: "exact", head: true }).eq("etablissement_id", b.id).gt("reserve", 0);
  if (count) throw new ErreurCatalogue("Des articles de cette boutique sont réservés par des commandes en cours : terminez-les d'abord.", 409);
  const produits = await tout<{ photos: Photo[] }>((de, a) => supabase.from("commerce_produits").select("photos").eq("etablissement_id", b.id).order("id").range(de, a));
  const { error } = await supabase.from("restaurant_etablissements").delete().eq("id", b.id).eq("gestionnaire_id", gestionnaireId).eq("metier", "commerce");
  if (error) throw new ErreurCatalogue("Suppression impossible.", 500);
  await effacerPhotos(supabase, produits.flatMap((p) => p.photos.map((f) => f.chemin)));
}

// --- Lecture --------------------------------------------------------------------------

// Supabase renvoie 1 000 lignes au plus par requête.
async function tout<T>(lire: (de: number, a: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const lignes: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await lire(de, de + 999);
    if (error) throw new ErreurCatalogue("Lecture du catalogue impossible.", 500);
    lignes.push(...((data ?? []) as T[]));
    if (((data ?? []) as T[]).length < 1000) return lignes;
  }
}

async function compterProduits(supabase: SupabaseClient, etablissementId: string) {
  const { count } = await supabase.from("commerce_produits").select("id", { count: "exact", head: true }).eq("etablissement_id", etablissementId);
  return count ?? 0;
}

export async function lireRayons(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string): Promise<Rayon[]> {
  const { data } = await supabase.from("commerce_rayons").select("id, nom, description, position").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", etablissementId).order("position").order("nom");
  return (data ?? []) as Rayon[];
}

const nombre = (v: unknown) => (v === null || v === undefined ? null : Number(v));
function versProduit(l: Record<string, unknown>, variantes: Variante[]): Produit {
  const axes = ((l.axes ?? []) as Axe[]).map((a) => ({ ...a, valeurs: ordonnerValeurs(a.valeurs) }));
  // Même ordre pour les variantes : celui des valeurs, caractéristique par caractéristique.
  const rangs = (v: Variante) => axes.map((a, i) => a.valeurs.findIndex((x) => memeTexte(x, v.valeurs[i] ?? "")));
  const comparer = (a: Variante, b: Variante) => {
    const rb = rangs(b);
    return rangs(a).map((r, i) => r - rb[i]).find((d) => d !== 0) ?? a.position - b.position;
  };
  return {
    ...(l as unknown as Produit),
    axes,
    prix: Number(l.prix),
    prix_barre: nombre(l.prix_barre),
    variantes: variantes.map((v) => ({ ...v, prix: nombre(v.prix) })).sort(comparer),
  };
}

export async function lireProduits(supabase: SupabaseClient, gestionnaireId: string, ids: string[]): Promise<Produit[]> {
  if (!ids.length) return [];
  const [{ data: produits, error }, variantes] = await Promise.all([
    supabase.from("commerce_produits").select(COLONNES_PRODUIT).eq("gestionnaire_id", gestionnaireId).in("id", ids),
    tout<Variante & { produit_id: string }>((de, a) => supabase.from("commerce_variantes").select(`produit_id, ${COLONNES_VARIANTE}`).eq("gestionnaire_id", gestionnaireId).in("produit_id", ids).order("id").range(de, a)),
  ]);
  if (error) throw new ErreurCatalogue("Lecture du catalogue impossible.", 500);
  const parId = new Map(((produits ?? []) as Record<string, unknown>[]).map((p) => [p.id as string, p]));
  return ids.filter((id) => parId.has(id)).map((id) => versProduit(parId.get(id)!, variantes.filter((v) => v.produit_id === id)));
}

export async function lireProduit(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: string, id: string): Promise<Produit | null> {
  if (!estUuid(id)) return null;
  const { data } = await supabase.from("commerce_produits").select("id").eq("id", id).eq("etablissement_id", boutiqueId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return data ? ((await lireProduits(supabase, gestionnaireId, [id]))[0] ?? null) : null;
}

export async function listerProduits(
  supabase: SupabaseClient,
  gestionnaireId: string,
  boutiqueId: string,
  o: { recherche?: string; rayon?: string | null; filtre: FiltreCatalogue; page: number; parPage: number }
): Promise<{ produits: Produit[]; total: number }> {
  const { data, error } = await supabase.rpc("commerce_lister_produits", {
    p_gestionnaire: gestionnaireId,
    p_etablissement: boutiqueId,
    p_mots: normaliser(o.recherche ?? "").split(" ").filter(Boolean).slice(0, 8),
    p_rayon: estUuid(o.rayon) ? o.rayon : null,
    p_sans_rayon: o.rayon === "aucun",
    p_filtre: o.filtre,
    p_limite: o.parPage,
    p_decalage: (o.page - 1) * o.parPage,
  });
  if (error) throw new ErreurCatalogue("Lecture du catalogue impossible.", 500);
  const lignes = (data ?? []) as { produit_id: string; total: number }[];
  return { produits: await lireProduits(supabase, gestionnaireId, lignes.map((l) => l.produit_id)), total: Number(lignes[0]?.total ?? 0) };
}

export async function lireCatalogue(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: string): Promise<Produit[]> {
  const [produits, variantes] = await Promise.all([
    tout<Record<string, unknown>>((de, a) => supabase.from("commerce_produits").select(COLONNES_PRODUIT).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", boutiqueId).order("position").order("id").range(de, a)),
    tout<Variante & { produit_id: string }>((de, a) => supabase.from("commerce_variantes").select(`produit_id, ${COLONNES_VARIANTE}`).eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", boutiqueId).order("id").range(de, a)),
  ]);
  const parProduit = new Map<string, Variante[]>();
  for (const v of variantes) parProduit.set(v.produit_id, [...(parProduit.get(v.produit_id) ?? []), v]);
  return produits.map((p) => versProduit(p, parProduit.get(p.id as string) ?? []));
}

export type Mouvement = { id: string; libelle: string; type: string; delta: number; stock_apres: number; motif: string | null; produit_id: string | null; created_at: string };
export async function lireMouvements(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: string, produitId?: string, limite = 100): Promise<Mouvement[]> {
  let q = supabase.from("commerce_mouvements_stock").select("id, libelle, type, delta, stock_apres, motif, produit_id, created_at").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", boutiqueId);
  if (produitId) q = q.eq("produit_id", produitId);
  const { data } = await q.order("created_at", { ascending: false }).limit(limite);
  return (data ?? []) as Mouvement[];
}

// --- Rayons ------------------------------------------------------------------------------

export async function enregistrerRayon(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const b = await exigerBoutique(supabase, gestionnaireId, body.boutiqueId);
  const nom = typeof body.nom === "string" ? body.nom.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nom) throw new ErreurCatalogue("Donnez un nom au rayon.");
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 300) || null : null;
  const rayons = await lireRayons(supabase, gestionnaireId, b.id);
  if (rayons.some((r) => r.id !== body.id && memeTexte(r.nom, nom))) throw new ErreurCatalogue("Un rayon porte déjà ce nom.", 409);
  if (body.id !== undefined) {
    if (!rayons.some((r) => r.id === body.id)) throw new ErreurCatalogue("Rayon introuvable.", 404);
    const { error } = await supabase.from("commerce_rayons").update({ nom, description, updated_at: iso() }).eq("id", body.id as string).eq("gestionnaire_id", gestionnaireId);
    if (error) throw new ErreurCatalogue("Enregistrement impossible.", 500);
    return { id: body.id as string };
  }
  if (rayons.length >= LIMITES_CATALOGUE.rayons) throw new ErreurCatalogue(`${LIMITES_CATALOGUE.rayons} rayons au plus.`);
  const { data, error } = await supabase.from("commerce_rayons").insert({ gestionnaire_id: gestionnaireId, etablissement_id: b.id, nom, description, position: (rayons.at(-1)?.position ?? -1) + 1 }).select("id").single();
  if (error || !data) throw new ErreurCatalogue(error?.code === "23505" ? "Un rayon porte déjà ce nom." : "Création impossible.", error?.code === "23505" ? 409 : 500);
  return { id: data.id as string };
}

export async function supprimerRayon(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurCatalogue("Rayon invalide.");
  const { data, error } = await supabase.from("commerce_rayons").delete().eq("id", id).eq("gestionnaire_id", gestionnaireId).select("id");
  if (error) throw new ErreurCatalogue("Suppression impossible.", 500);
  if (!data?.length) throw new ErreurCatalogue("Rayon introuvable.", 404);
}

export async function ordonnerRayons(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const b = await exigerBoutique(supabase, gestionnaireId, body.boutiqueId);
  const rayons = await lireRayons(supabase, gestionnaireId, b.id);
  const ids = Array.isArray(body.ids) ? body.ids : [];
  if (ids.length !== rayons.length || new Set(ids).size !== ids.length || !rayons.every((r) => ids.includes(r.id))) throw new ErreurCatalogue("La liste des rayons a changé : rechargez la page.", 409);
  await Promise.all(rayons.map((r) => supabase.from("commerce_rayons").update({ position: ids.indexOf(r.id), updated_at: iso() }).eq("id", r.id).eq("gestionnaire_id", gestionnaireId)));
}

// --- Produits ------------------------------------------------------------------------------

function erreurSql(e: { code?: string; message?: string }): ErreurCatalogue {
  const m = e.message ?? "";
  if (e.code === "23505") {
    const sku = /\(etablissement_id, sku\)=\([^,]+, (.+)\)/.exec((e as { details?: string }).details ?? "")?.[1];
    return new ErreurCatalogue(sku ? `La référence « ${sku} » est déjà utilisée par un autre produit.` : "Une référence est déjà utilisée par un autre produit.", 409, "variantes");
  }
  if (m.includes("VARIANTE_RESERVEE")) return new ErreurCatalogue("Des pièces sont réservées par une commande en cours : attendez qu'elle soit terminée.", 409);
  if (m.includes("STOCK_INSUFFISANT")) return new ErreurCatalogue("Le stock ne peut pas descendre sous 0, ni sous les pièces réservées par des commandes.", 409);
  if (m.includes("INTROUVABLE")) return new ErreurCatalogue("Produit, variante ou rayon introuvable : rechargez la page.", 404);
  console.error("[commerce] Écriture du catalogue", { code: e.code });
  return new ErreurCatalogue("Enregistrement impossible.", 500);
}

async function ecrireProduits(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: string, produits: ProduitSaisi[], o: { remplacer: boolean; type: "inventaire" | "import"; auteur: string }) {
  const { data, error } = await supabase.rpc("commerce_enregistrer_produits", { p_gestionnaire: gestionnaireId, p_etablissement: boutiqueId, p_produits: produits, p_remplacer: o.remplacer, p_type: o.type, p_auteur: o.auteur });
  if (error) throw erreurSql(error);
  return (data ?? []) as { produit_id: string; cree: boolean; stock_limite: boolean }[];
}

export async function enregistrerProduit(supabase: SupabaseClient, gestionnaireId: string, auteur: string, body: Record<string, unknown>) {
  const b = await exigerBoutique(supabase, gestionnaireId, body.boutiqueId);
  const v = validerProduit(body.produit, b.devise);
  if ("erreur" in v) throw new ErreurCatalogue(v.erreur, 400, v.champ);
  if (!v.ok.id && (await compterProduits(supabase, b.id)) >= LIMITES_CATALOGUE.produits) throw new ErreurCatalogue(`${LIMITES_CATALOGUE.produits} produits au plus par boutique.`);
  const [r] = await ecrireProduits(supabase, gestionnaireId, b.id, [v.ok], { remplacer: true, type: "inventaire", auteur });
  // Photos associées à une couleur retirée : elles redeviennent communes.
  const { data } = await supabase.from("commerce_produits").select("photos").eq("id", r.produit_id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const photos = (data?.photos ?? []) as Photo[];
  const connues = v.ok.axes.flatMap((a) => a.valeurs);
  if (photos.some((p) => p.valeur && !connues.includes(p.valeur))) {
    await supabase.from("commerce_produits").update({ photos: photos.map((p) => ({ ...p, valeur: p.valeur && connues.includes(p.valeur) ? p.valeur : null })) }).eq("id", r.produit_id).eq("gestionnaire_id", gestionnaireId);
  }
  const [produit] = await lireProduits(supabase, gestionnaireId, [r.produit_id]);
  return { id: r.produit_id, stockLimite: r.stock_limite, produit };
}

export async function changerStatut(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  if (!estUuid(body.id) || (body.statut !== "en_vente" && body.statut !== "masque")) throw new ErreurCatalogue("Requête invalide.");
  const { data, error } = await supabase.from("commerce_produits").update({ statut: body.statut, updated_at: iso() }).eq("id", body.id).eq("gestionnaire_id", gestionnaireId).select("id");
  if (error) throw new ErreurCatalogue("Enregistrement impossible.", 500);
  if (!data?.length) throw new ErreurCatalogue("Produit introuvable.", 404);
}

export async function supprimerProduit(supabase: SupabaseClient, gestionnaireId: string, auteur: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurCatalogue("Produit invalide.");
  const { data: p } = await supabase.from("commerce_produits").select("photos").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!p) throw new ErreurCatalogue("Produit introuvable.", 404);
  const { error } = await supabase.rpc("commerce_supprimer_produit", { p_gestionnaire: gestionnaireId, p_produit: id, p_auteur: auteur });
  if (error) throw erreurSql(error);
  await effacerPhotos(supabase, ((p.photos ?? []) as Photo[]).map((f) => f.chemin));
}

export async function ajusterStock(supabase: SupabaseClient, gestionnaireId: string, auteur: string, body: Record<string, unknown>) {
  const type = TYPES_AJUSTEMENT.find((t) => t.code === body.type)?.code;
  const quantite = lireQuantite(body.quantite);
  if (!estUuid(body.varianteId) || !type) throw new ErreurCatalogue("Requête invalide.");
  if (quantite === null || (type !== "inventaire" && quantite === 0)) throw new ErreurCatalogue("Indiquez un nombre entier de pièces.");
  const motif = typeof body.motif === "string" ? body.motif.trim().slice(0, 200) || null : null;
  const { data, error } = await supabase.rpc("commerce_ajuster_stock", { p_gestionnaire: gestionnaireId, p_variante: body.varianteId, p_type: type, p_quantite: quantite, p_motif: motif, p_auteur: auteur });
  if (error) throw erreurSql(error);
  return (data as { stock: number; reserve: number }[])[0];
}

// --- Photos -----------------------------------------------------------------------------------

// Chaque photo est gardée entière (1 200 px au plus) avec une vignette carrée
// pour les listes ; rien n'est lisible sans URL signée.
const vignette = (chemin: string) => chemin.replace("/produits/", "/vignettes/");

async function effacerPhotos(supabase: SupabaseClient, chemins: string[]) {
  const fichiers = chemins.flatMap((c) => [c, vignette(c)]);
  for (let i = 0; i < fichiers.length; i += 500) await supabase.storage.from(BUCKET_COMMERCE).remove(fichiers.slice(i, i + 500));
}

export async function urlsPhotos(supabase: SupabaseClient, chemins: string[], taille: "vignette" | "grande"): Promise<Record<string, string>> {
  const uniques = [...new Set(chemins)];
  if (!uniques.length) return {};
  const { data } = await supabase.storage.from(BUCKET_COMMERCE).createSignedUrls(taille === "vignette" ? uniques.map(vignette) : uniques, 3600);
  const urls: Record<string, string> = {};
  (data ?? []).forEach((d, i) => {
    if (d.signedUrl) urls[uniques[i]] = d.signedUrl;
  });
  return urls;
}

export async function preparerPhotos(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const fichiers = Array.isArray(body.fichiers) ? body.fichiers : [];
  if (!fichiers.length || fichiers.length > LIMITES_CATALOGUE.photos) throw new ErreurCatalogue(`De 1 à ${LIMITES_CATALOGUE.photos} photos à la fois.`);
  const envois = [];
  for (const f of fichiers) {
    const x = (f ?? {}) as Record<string, unknown>;
    const ext = TYPES_PHOTO[String(x.typeMime)];
    if (!ext) throw new ErreurCatalogue("Photos JPEG, PNG ou WebP seulement.");
    if (!(Number(x.taille) > 0 && Number(x.taille) <= LIMITES_CATALOGUE.octetsPhoto)) throw new ErreurCatalogue("Photo trop lourde : 10 Mo au plus.");
    const { data, error } = await supabase.storage.from(BUCKET_COMMERCE).createSignedUploadUrl(`${gestionnaireId}/temp/${randomUUID()}.${ext}`);
    if (error || !data) throw new ErreurCatalogue("Préparation de l'envoi impossible.", 500);
    envois.push({ chemin: data.path, jeton: data.token });
  }
  return { bucket: BUCKET_COMMERCE, envois };
}

async function photosProduit(supabase: SupabaseClient, gestionnaireId: string, id: unknown) {
  if (!estUuid(id)) throw new ErreurCatalogue("Produit invalide.");
  const { data } = await supabase.from("commerce_produits").select("photos, axes").eq("id", id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!data) throw new ErreurCatalogue("Produit introuvable.", 404);
  return { id, photos: (data.photos ?? []) as Photo[], valeurs: ((data.axes ?? []) as { valeurs: string[] }[]).flatMap((a) => a.valeurs) };
}

export async function ajouterPhoto(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const p = await photosProduit(supabase, gestionnaireId, body.produitId);
  if (p.photos.length >= LIMITES_CATALOGUE.photos) throw new ErreurCatalogue(`${LIMITES_CATALOGUE.photos} photos au plus par produit.`);
  const temp = typeof body.chemin === "string" ? body.chemin : "";
  if (!temp.startsWith(`${gestionnaireId}/temp/`) || temp.includes("..")) throw new ErreurCatalogue("Fichier invalide.");
  const stockage = supabase.storage.from(BUCKET_COMMERCE);
  const { data: fichier, error } = await stockage.download(temp);
  if (error || !fichier) throw new ErreurCatalogue("Photo non reçue : recommencez.");
  const sharp = (await import("sharp")).default;
  let grande: Buffer;
  let petite: Buffer;
  try {
    const source = sharp(Buffer.from(await fichier.arrayBuffer()), { failOn: "error" }).rotate().flatten({ background: "#ffffff" });
    [grande, petite] = await Promise.all([
      source.clone().resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer(),
      source.clone().resize({ width: 240, height: 240, fit: "cover", position: "attention" }).jpeg({ quality: 72 }).toBuffer(),
    ]);
  } catch {
    await stockage.remove([temp]);
    throw new ErreurCatalogue("Image illisible : choisissez une photo JPEG, PNG ou WebP.");
  }
  const chemin = `${gestionnaireId}/produits/${p.id}-${randomUUID().slice(0, 8)}.jpg`;
  const envois = await Promise.all([stockage.upload(chemin, grande, { contentType: "image/jpeg" }), stockage.upload(vignette(chemin), petite, { contentType: "image/jpeg" })]);
  await stockage.remove([temp]);
  // Relue juste avant l'écriture : une autre photo a pu être ajoutée pendant la conversion.
  const actuelles = envois.some((e) => e.error) ? null : (await photosProduit(supabase, gestionnaireId, p.id)).photos;
  if (!actuelles || actuelles.length >= LIMITES_CATALOGUE.photos) {
    await effacerPhotos(supabase, [chemin]);
    throw new ErreurCatalogue("Enregistrement de la photo impossible.", 500);
  }
  const photo: Photo = { chemin, valeur: null };
  const { error: erreurMaj } = await supabase.from("commerce_produits").update({ photos: [...actuelles, photo], updated_at: iso() }).eq("id", p.id).eq("gestionnaire_id", gestionnaireId);
  if (erreurMaj) {
    await effacerPhotos(supabase, [chemin]);
    throw new ErreurCatalogue("Enregistrement de la photo impossible.", 500);
  }
  return { ...photo, url: (await urlsPhotos(supabase, [chemin], "grande"))[chemin] ?? null };
}

// Ordre, valeur associée et retrait : seules les photos déjà au produit sont acceptées.
export async function enregistrerPhotos(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const p = await photosProduit(supabase, gestionnaireId, body.produitId);
  const connues = new Set(p.photos.map((f) => f.chemin));
  const photos: Photo[] = [];
  for (const brut of Array.isArray(body.photos) ? body.photos : []) {
    const f = (brut ?? {}) as Record<string, unknown>;
    if (typeof f.chemin !== "string" || !connues.delete(f.chemin)) throw new ErreurCatalogue("Les photos ont changé : rechargez la page.", 409);
    photos.push({ chemin: f.chemin, valeur: typeof f.valeur === "string" && p.valeurs.includes(f.valeur) ? f.valeur : null });
  }
  const { error } = await supabase.from("commerce_produits").update({ photos, updated_at: iso() }).eq("id", p.id).eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCatalogue("Enregistrement impossible.", 500);
  await effacerPhotos(supabase, [...connues]);
}

// --- Import et export ---------------------------------------------------------------------------

async function analyser(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const b = await exigerBoutique(supabase, gestionnaireId, body.boutiqueId);
  const t = lireTableau(body.tableau);
  if ("erreur" in t) throw new ErreurCatalogue(t.erreur);
  const roles = lireCorrespondance(body.roles, t.entete.length);
  if (!roles) throw new ErreurCatalogue("Chaque colonne du catalogue ne peut être choisie qu'une fois (3 caractéristiques au plus).");
  if (!roles.includes("nom") && !roles.includes("sku")) throw new ErreurCatalogue("Indiquez la colonne qui contient le nom du produit, ou sa référence.");
  const [rayons, existants] = await Promise.all([lireRayons(supabase, gestionnaireId, b.id), lireCatalogue(supabase, gestionnaireId, b.id)]);
  return { b, rayons, existants, analyse: analyserImport({ ...t, roles, devise: b.devise, rayons, existants }) };
}

export async function apercuImport(supabase: SupabaseClient, gestionnaireId: string, body: Record<string, unknown>) {
  const { analyse: a } = await analyser(supabase, gestionnaireId, body);
  return {
    nouveaux: a.produits.filter((p) => p.nouveau).length,
    misAJour: a.produits.filter((p) => !p.nouveau).length,
    variantes: a.produits.reduce((t, p) => t + p.variantes, 0),
    rayonsCrees: a.rayonsCrees,
    sansStock: a.sansStock,
    erreurs: a.erreurs.slice(0, 50),
    nbErreurs: a.erreurs.length,
    produits: a.produits.slice(0, 20).map((p) => ({ nom: p.saisie.nom, nouveau: p.nouveau, rayon: p.rayon, prix: p.saisie.prix, variantes: p.variantes, axes: p.saisie.axes.map((x) => `${x.nom} : ${x.valeurs.join(", ")}`).join(" · ") })),
  };
}
export type ApercuImport = Awaited<ReturnType<typeof apercuImport>>;

export async function validerImport(supabase: SupabaseClient, gestionnaireId: string, auteur: string, body: Record<string, unknown>) {
  const { b, rayons, existants, analyse: a } = await analyser(supabase, gestionnaireId, body);
  if (!a.produits.length) throw new ErreurCatalogue("Aucun produit à importer.");
  if (existants.length + a.produits.filter((p) => p.nouveau).length > LIMITES_CATALOGUE.produits) throw new ErreurCatalogue(`${LIMITES_CATALOGUE.produits} produits au plus par boutique.`);
  if (rayons.length + a.rayonsCrees.length > LIMITES_CATALOGUE.rayons) throw new ErreurCatalogue(`${LIMITES_CATALOGUE.rayons} rayons au plus : regroupez les rayons du fichier.`);
  let tous = rayons;
  if (a.rayonsCrees.length) {
    const depart = (rayons.at(-1)?.position ?? -1) + 1;
    const { error } = await supabase.from("commerce_rayons").insert(a.rayonsCrees.map((nom, i) => ({ gestionnaire_id: gestionnaireId, etablissement_id: b.id, nom, position: depart + i })));
    if (error) throw new ErreurCatalogue("Création des rayons impossible.", 500);
    tous = await lireRayons(supabase, gestionnaireId, b.id);
  }
  // Une seule transaction : tout le fichier est importé, ou rien.
  const saisies = a.produits.map((p) => (p.rayon ? { ...p.saisie, rayon_id: tous.find((r) => memeTexte(r.nom, p.rayon!))?.id ?? null } : p.saisie));
  const r = await ecrireProduits(supabase, gestionnaireId, b.id, saisies, { remplacer: false, type: "import", auteur });
  return { nouveaux: r.filter((x) => x.cree).length, misAJour: r.filter((x) => !x.cree).length, ignores: a.erreurs.length, stockLimite: r.filter((x) => x.stock_limite).length };
}

export async function exporterCatalogue(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: unknown) {
  const b = await exigerBoutique(supabase, gestionnaireId, boutiqueId);
  const [rayons, produits] = await Promise.all([lireRayons(supabase, gestionnaireId, b.id), lireCatalogue(supabase, gestionnaireId, b.id)]);
  return { csv: csvCatalogue(produits, rayons, b.devise) };
}
