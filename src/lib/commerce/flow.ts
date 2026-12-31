import { ECRAN_SUCCES, fermerPourContinuer } from "@/lib/commandes/menu-suite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { urlApplication } from "@/lib/url-application";
import { jetonGestionCompte } from "@/lib/whatsapp/jeton-compte";
import { idCourt, LIMITES_COMMANDE, type ArticlePanier } from "@/lib/restaurant/commandes-commun";
import { chiffrerReponseFlow, dechiffrerRequeteFlow, ErreurDechiffrementFlow, genererClesFlow, type RequeteFlowChiffree } from "@/lib/restaurant/flows/chiffrement-flow";
import { appelGraph, CHAMPS_FLOW, compresserImageFlow, creerSessionFlow, depsDuCompte, detailRefusMeta, envoyerJsonFlow, ErreurFlow, jetonMetaDisponible, lireChamps, lireGraph, messageFlowPourClient, messageValidationMeta, PREFIXE_JETON_APERCU, TAILLE_PHOTO_FICHE_FLOW, TAILLE_VIGNETTE_FLOW, type DepsGraph, type ReponseEndpoint } from "@/lib/restaurant/flows/flows";
import { ECRAN_ACCUEIL_FLOW, LIMITES_FLOW } from "@/lib/restaurant/flows/flow-commun";
import { BUCKET_COMMERCE, exigerBoutique, jourBoutique } from "./catalogue";
import { libelleVariante, type Boutique, type Photo, type Produit } from "./catalogue-commun";
import { actualiserArticles, rendreReserve, EXPIRATION_PANIER_BOUTIQUE_MS, variantesVendables, type ArticleBoutique } from "./commande-commun";
import {
  construireFlowBoutique,
  donneesEcranBoutique,
  ecranArticle,
  ecranArticles,
  ecranFinBoutique,
  ecranPanier,
  ecranRayons,
  lireAccueilBoutique,
  lireEcranBoutique,
  lireSaisieArticle,
  memeAccueil,
  PAR_ECRAN,
  photoChoisie,
  placerArticle,
  quantiteMax,
  resoudreChoix,
  routePermiseBoutique,
  TOURS_BOUTIQUE,
  VERSION_FLOW_BOUTIQUE,
  type AccueilBoutique,
  type ReponseEcran,
  type SaisieArticle,
  type Vignettes,
} from "./flow-commun";
import { exigerProduits, produitsDisponibles, rayonsDisponibles, type RayonDisponible } from "./vitrine";

// ============================================================================
// Menu WhatsApp (Flow) de la boutique, côté serveur (migration 087) : un Flow
// Meta séparé, gardé dans commerce_flows. restaurant_flows n'est que lue (clé
// du numéro) : le menu Restaurant du même numéro reste intact.
// ============================================================================

type LigneFlowBoutique = {
  gestionnaire_id: string;
  channel_account_id: string;
  statut: "en_cours" | "actif" | "erreur";
  flow_id: string | null;
  flow_version: number | null;
  flow_brouillon_id: string | null;
  accueil: unknown;
  erreur: string | null;
  erreur_code: number | null;
  cle_publique: string | null;
  cle_privee_chiffree: string | null;
  publie_le: string | null;
};

const aJour = (l: Pick<LigneFlowBoutique, "flow_id" | "flow_version"> | null) => !!l?.flow_id && (l.flow_version ?? 0) >= VERSION_FLOW_BOUTIQUE;

async function lireLigne(supabase: SupabaseClient, gestionnaireId: string, compte: string): Promise<LigneFlowBoutique | null> {
  const { data } = await supabase.from("commerce_flows").select("*").eq("gestionnaire_id", gestionnaireId).eq("channel_account_id", compte).maybeSingle();
  return (data as LigneFlowBoutique | null) ?? null;
}

// Clé du numéro : celle du menu Restaurant d'abord (la dernière envoyée à
// Meta, qui n'en garde qu'une), sinon celle de la boutique.
async function lireCle(supabase: SupabaseClient, compte: string): Promise<{ gestionnaire_id: string; publique: string | null; privee: string } | null> {
  for (const table of ["restaurant_flows", "commerce_flows"]) {
    const { data } = await supabase.from(table).select("gestionnaire_id, cle_publique, cle_privee_chiffree").eq("channel_account_id", compte).maybeSingle();
    const l = data as { gestionnaire_id: string; cle_publique: string | null; cle_privee_chiffree: string | null } | null;
    if (l?.cle_privee_chiffree) return { gestionnaire_id: l.gestionnaire_id, publique: l.cle_publique, privee: l.cle_privee_chiffree };
  }
  return null;
}

// --- Envoi dans la conversation -----------------------------------------------------

// Menu publié sur ce numéro : identifiant et jeton neuf (2 h) ; null : liste.
export async function ouvrirFlowBoutique(supabase: SupabaseClient, e: { gestionnaireId: string; conversation: { id: string; contact_id: string; channel_account_id: string | null }; maintenant: Date }, boutiqueId: string): Promise<{ flowId: string; jeton: string } | null> {
  const compte = e.conversation.channel_account_id;
  const l = compte ? await lireLigne(supabase, e.gestionnaireId, compte) : null;
  if (!compte || !l?.flow_id || !aJour(l)) return null;
  const jeton = await creerSessionFlow(supabase, { gestionnaireId: e.gestionnaireId, channelAccountId: compte, conversationId: e.conversation.id, contactId: e.conversation.contact_id, etablissementId: boutiqueId }, e.maintenant);
  return { flowId: l.flow_id, jeton };
}

// --- Publication ----------------------------------------------------------------------

// Rayons affichés sur le premier écran : ceux qui ont un article en vente,
// dans l'ordre choisi. Plusieurs boutiques sur le numéro : aucun (leurs rayons
// diffèrent), le menu s'ouvre sur la liste du moment.
export async function accueilBoutiqueActuel(supabase: SupabaseClient, gestionnaireId: string, compte: string): Promise<AccueilBoutique> {
  const { data: boutiques } = await supabase.from("restaurant_etablissements").select("id").eq("gestionnaire_id", gestionnaireId).eq("metier", "commerce").eq("channel_account_id", compte).limit(2);
  const ids = ((boutiques ?? []) as { id: string }[]).map((b) => b.id);
  if (ids.length !== 1) return { rayons: [] };
  const [{ data: rayons }, { data: produits }] = await Promise.all([
    supabase.from("commerce_rayons").select("id, nom").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", ids[0]).order("position").order("id"),
    supabase.from("commerce_produits").select("rayon_id").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", ids[0]).eq("statut", "en_vente").limit(3000),
  ]);
  const remplis = new Set(((produits ?? []) as { rayon_id: string | null }[]).map((p) => p.rayon_id));
  const noms = [...((rayons ?? []) as { id: string; nom: string }[]).filter((r) => remplis.has(r.id)).map((r) => r.nom), ...(remplis.has(null) ? [SANS_RAYON] : [])];
  return { rayons: noms.slice(0, LIMITES_FLOW.options) };
}
const SANS_RAYON = "Autres articles";

export type EtatMenuBoutique = { statut: "non_configure" | "en_cours" | "actif" | "erreur"; enLigne: boolean; erreur: string | null; detail: string[]; publie_le: string | null; aRepublier: boolean; metaDisponible: boolean };

export async function etatMenuBoutique(supabase: SupabaseClient, gestionnaireId: string, compte: string): Promise<EtatMenuBoutique> {
  const [l, actuel, jeton] = await Promise.all([lireLigne(supabase, gestionnaireId, compte), accueilBoutiqueActuel(supabase, gestionnaireId, compte), jetonMetaDisponible() ? true : jetonGestionCompte(supabase, compte).then((j) => !!j, () => false)]);
  const enLigne = aJour(l);
  return {
    statut: !l ? "non_configure" : l.statut,
    enLigne,
    erreur: l?.statut === "erreur" ? messageCatalogue(l.erreur_code, l.erreur) : null,
    detail: l?.statut === "erreur" ? detailRefusMeta(l.erreur) : [],
    publie_le: l?.publie_le ?? null,
    aRepublier: !!l?.flow_id && (!enLigne || !memeAccueil(actuel, lireAccueilBoutique(l.accueil))),
    metaDisponible: jeton,
  };
}

// Meta garde une seule clé par numéro. Une clé existe déjà (menu Restaurant ou
// publication précédente) : elle est réutilisée, et renvoyée à l'identique
// seulement si Meta ne l'a plus.
async function assurerCle(supabase: SupabaseClient, compte: string, phoneNumberId: string, deps: DepsGraph): Promise<void> {
  const cle = await lireCle(supabase, compte);
  if (cle) {
    if (!cle.publique) return;
    const r = await lireGraph(`${phoneNumberId}/whatsapp_business_encryption`, "", deps).catch(() => null);
    if (!r) return;
    const d = (Array.isArray(r.data) ? r.data[0] : r) as { business_public_key?: string } | undefined;
    const sansBlanc = (t: string) => t.replace(/\s/g, "");
    if (sansBlanc(d?.business_public_key ?? "") !== sansBlanc(cle.publique)) await appelGraph(`${phoneNumberId}/whatsapp_business_encryption`, { business_public_key: cle.publique }, deps);
    return;
  }
  const { publique, privee } = genererClesFlow();
  await appelGraph(`${phoneNumberId}/whatsapp_business_encryption`, { business_public_key: publique }, deps);
  await supabase.from("commerce_flows").update({ cle_publique: publique, cle_privee_chiffree: chiffrerCleApi(privee) }).eq("channel_account_id", compte);
}

export async function publierFlowBoutique(supabase: SupabaseClient, gestionnaireId: string, compte: string, deps: DepsGraph = {}): Promise<{ flowId: string }> {
  const { data } = await supabase.from("channel_accounts").select("id, waba_id, phone_number_id, canal, numero_interne").eq("id", compte).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const c = data as { id: string; waba_id: string | null; phone_number_id: string | null; canal: string; numero_interne: boolean | null } | null;
  if (!c || c.canal !== "whatsapp" || c.numero_interne) throw new ErreurFlow("Numéro WhatsApp introuvable.");
  if (!c.waba_id || !c.phone_number_id) throw new ErreurFlow("Ce numéro n'est pas encore relié à son compte WhatsApp Business chez Meta.");
  deps = await depsDuCompte(supabase, c.id, deps);
  if (!deps.jeton && !jetonMetaDisponible()) throw new ErreurFlow("Le catalogue WhatsApp n'est pas encore disponible : la configuration Meta d'AkilAI est en cours.");

  const accueil = await accueilBoutiqueActuel(supabase, gestionnaireId, c.id);
  const json = construireFlowBoutique(accueil);
  const endpoint_uri = `${urlApplication()}/api/commerce/flow/${c.id}`;
  const maj = async (v: Record<string, unknown>) => {
    const { error } = await supabase.from("commerce_flows").upsert({ gestionnaire_id: gestionnaireId, channel_account_id: c.id, updated_at: new Date().toISOString(), ...v }, { onConflict: "channel_account_id" });
    if (error) throw new Error(`commerce_flows ${error.code}`);
  };
  await maj({ statut: "en_cours", erreur: null, erreur_code: null });
  let flowId = (await lireLigne(supabase, gestionnaireId, c.id))?.flow_brouillon_id ?? null;
  try {
    await assurerCle(supabase, c.id, c.phone_number_id, deps);
    if (flowId) {
      await envoyerJsonFlow(flowId, json, deps);
      await appelGraph(flowId, { endpoint_uri }, deps);
    } else {
      const cree = await appelGraph(`${c.waba_id}/flows`, { name: `AkilAI Boutique ${c.id.slice(0, 8)} v${VERSION_FLOW_BOUTIQUE}-${Date.now().toString(36)}`, categories: ["OTHER"], flow_json: JSON.stringify(json), endpoint_uri }, deps);
      flowId = typeof cree.id === "string" ? cree.id : null;
      if (!flowId) throw new ErreurFlow("Meta n'a pas renvoyé l'identifiant du catalogue.");
      await maj({ flow_brouillon_id: flowId });
      const erreurs = Array.isArray(cree.validation_errors) ? (cree.validation_errors as { message?: string }[]) : [];
      if (erreurs.length) throw new ErreurFlow(messageValidationMeta(erreurs));
    }
    await appelGraph(`${flowId}/publish`, {}, deps);
    await maj({ statut: "actif", flow_id: flowId, flow_brouillon_id: null, flow_version: VERSION_FLOW_BOUTIQUE, accueil, publie_le: new Date().toISOString() });
    return { flowId };
  } catch (e) {
    const message = e instanceof ErreurFlow ? e.message : "Configuration du catalogue WhatsApp impossible pour le moment.";
    const code = e instanceof ErreurFlow ? e.code : null;
    const brouillon = flowId ?? /Flow ID:\s*(\d+)/.exec(message)?.[1] ?? null;
    console.error("[commerce] Publication du menu WhatsApp en échec", { compte: c.id, code, erreur: (e as Error)?.name });
    // Le menu déjà publié (flow_id) continue d'être envoyé.
    await maj({ statut: "erreur", erreur: message, erreur_code: code, ...(brouillon ? { flow_brouillon_id: brouillon } : {}) });
    throw new ErreurFlow(messageCatalogue(code, message) ?? message, code);
  } finally {
    // État réel chez Meta (statut, erreurs de validation, santé).
    if (flowId) await supabase.from("commerce_flows").update({ meta_diagnostic: await lireChamps(flowId, CHAMPS_FLOW.filter((x) => x !== "preview"), deps).catch(() => null) }).eq("channel_account_id", c.id);
  }
}

// Même explication que pour le Restaurant, avec les mots de la boutique.
const messageCatalogue = (code: number | null, erreur: string | null) => messageFlowPourClient(code, erreur)?.replace(/reçoivent le menu/g, "reçoivent vos articles").replace(/\bmenu\b/g, "catalogue") ?? null;

// Numéro de la boutique, pour les actions du tableau de bord.
export async function numeroBoutique(supabase: SupabaseClient, gestionnaireId: string, boutiqueId: unknown): Promise<string> {
  const b = await exigerBoutique(supabase, gestionnaireId, boutiqueId);
  const { data } = await supabase.from("restaurant_etablissements").select("channel_account_id").eq("id", b.id).maybeSingle();
  const compte = (data as { channel_account_id: string | null } | null)?.channel_account_id;
  if (!compte) throw new ErreurFlow("Choisissez d'abord le numéro WhatsApp de la boutique (onglet Commandes).");
  return compte;
}

export async function apercuFlowBoutique(supabase: SupabaseClient, gestionnaireId: string, compte: string, deps: DepsGraph = {}): Promise<{ url: string }> {
  const l = await lireLigne(supabase, gestionnaireId, compte);
  const flowId = l?.flow_id ?? l?.flow_brouillon_id;
  if (!flowId) throw new ErreurFlow("Aucun catalogue WhatsApp publié pour cette boutique.");
  const r = await lireGraph(flowId, "preview.invalidate(true)", await depsDuCompte(supabase, compte, deps));
  const url = (r.preview as { preview_url?: string } | undefined)?.preview_url;
  if (!url || !/^https:\/\//.test(url)) throw new ErreurFlow("Meta n'a pas renvoyé de lien d'aperçu.");
  return { url };
}

// --- Images ---------------------------------------------------------------------------

const images = new Map<string, { b64: string; le: number }>();
async function image(supabase: SupabaseClient, chemin: string, taille: number): Promise<string | null> {
  const cle = `${taille}:${chemin}`;
  const c = images.get(cle);
  if (c && Date.now() - c.le < 30 * 60_000) return c.b64;
  try {
    const { data } = await supabase.storage.from(BUCKET_COMMERCE).download(chemin);
    if (!data) return null;
    const b64 = await compresserImageFlow(Buffer.from(await data.arrayBuffer()), taille);
    if (images.size > 500) images.clear();
    images.set(cle, { b64, le: Date.now() });
    return b64;
  } catch {
    return null;
  }
}
async function vignettes(supabase: SupabaseClient, chemins: [string, string | undefined][]): Promise<Vignettes> {
  const r: Vignettes = {};
  await Promise.all(
    chemins.map(async ([id, chemin]) => {
      const b = chemin ? await image(supabase, chemin, TAILLE_VIGNETTE_FLOW) : null;
      if (b) r[id] = b;
    })
  );
  return r;
}

// --- Session et panier ------------------------------------------------------------------

type Session = { gestionnaire_id: string; conversation_id: string; contact_id: string | null; boutique: Boutique; apercu: boolean };

async function lireSession(supabase: SupabaseClient, jeton: string, compte: string, gestionnaireId: string, maintenant: Date): Promise<Session | null> {
  // Boutique qui prend les commandes sur ce numéro en ce moment seulement.
  const boutiques = () => supabase.from("restaurant_etablissements").select("id, nom, adresse_id, devise, fuseau_horaire, pause_jusqu_au").eq("gestionnaire_id", gestionnaireId).eq("metier", "commerce").eq("channel_account_id", compte).eq("commandes_actives", true);
  if (jeton.startsWith(PREFIXE_JETON_APERCU) && jeton.length <= 120) {
    // Aperçu du Gestionnaire WhatsApp : panier vide, rien n'est enregistré.
    const { data } = await boutiques().order("created_at").limit(1).maybeSingle();
    return data ? { gestionnaire_id: gestionnaireId, conversation_id: "", contact_id: null, boutique: data as Boutique, apercu: true } : null;
  }
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(jeton)) return null;
  const { data } = await supabase.from("restaurant_flow_sessions").select("*").eq("jeton", jeton).eq("channel_account_id", compte).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const s = data as { conversation_id: string; contact_id: string | null; etablissement_id: string; expire_le: string; termine_le: string | null } | null;
  if (!s || s.termine_le || Date.parse(s.expire_le) < maintenant.getTime()) return null;
  const { data: b } = await boutiques().eq("id", s.etablissement_id).maybeSingle();
  return b ? { gestionnaire_id: gestionnaireId, conversation_id: s.conversation_id, contact_id: s.contact_id, boutique: b as Boutique, apercu: false } : null;
}

type PanierFlow = { id: string | null; articles: ArticlePanier[]; autre: string | null; siens?: ArticlePanier[] };
async function lirePanier(supabase: SupabaseClient, s: Session, maintenant: Date): Promise<PanierFlow> {
  if (s.apercu) return { id: null, articles: [], autre: null };
  // Pendant une pause des commandes, le panier est gardé jusqu'à la reprise.
  const enPause = !!s.boutique.pause_jusqu_au && Date.parse(s.boutique.pause_jusqu_au) > maintenant.getTime();
  const { data } = await supabase.from("restaurant_paniers").select("id, etablissement_id, articles, derniere_activite_le, commande_reprise_id").eq("conversation_id", s.conversation_id).eq("gestionnaire_id", s.gestionnaire_id).eq("statut", "actif").maybeSingle();
  const p = data as { id: string; etablissement_id: string; articles: ArticlePanier[] | null; derniere_activite_le: string; commande_reprise_id?: string | null } | null;
  if (!p) return { id: null, articles: [], autre: null };
  // Panier d'une autre boutique ou trop ancien : remplacé au premier ajout.
  if (p.etablissement_id !== s.boutique.id || (!enPause && maintenant.getTime() - Date.parse(p.derniere_activite_le) >= EXPIRATION_PANIER_BOUTIQUE_MS)) return { id: null, articles: [], autre: p.id };
  // Commande complétée : son stock réservé reste disponible pour ce client.
  const { data: c } = p.commande_reprise_id ? await supabase.from("restaurant_commandes").select("articles, statut").eq("id", p.commande_reprise_id).maybeSingle() : { data: null };
  const commande = c as { articles: ArticlePanier[]; statut: string } | null;
  return { id: p.id, articles: p.articles ?? [], autre: null, siens: commande && ["attente_paiement", "nouvelle"].includes(commande.statut) ? commande.articles : [] };
}

async function sauverPanier(supabase: SupabaseClient, s: Session, p: PanierFlow, articles: ArticleBoutique[], maintenant: Date) {
  p.articles = articles;
  if (s.apercu) return;
  const iso = maintenant.toISOString();
  // Le panier change : le récapitulatif est à refaire.
  const ligne = { articles, recap_empreinte: null, recap_le: null, produit_en_cours: null, derniere_activite_le: iso, updated_at: iso };
  if (p.id) {
    // Jamais un panier déjà confirmé entre-temps.
    const { data, error } = await supabase.from("restaurant_paniers").update(ligne).eq("id", p.id).eq("gestionnaire_id", s.gestionnaire_id).eq("statut", "actif").select("id");
    if (error) throw new Error(`panier ${error.code}`);
    if (data?.length) return;
  }
  if (p.autre) await supabase.from("restaurant_paniers").update({ statut: "expire" }).eq("id", p.autre).eq("gestionnaire_id", s.gestionnaire_id).eq("statut", "actif");
  const { data, error } = await supabase
    .from("restaurant_paniers")
    .insert({ ...ligne, gestionnaire_id: s.gestionnaire_id, etablissement_id: s.boutique.id, conversation_id: s.conversation_id, contact_id: s.contact_id, metier: "commerce", statut: "actif", etablissement_choisi: true })
    .select("id")
    .single();
  if (error || !data) throw new Error(`panier ${error?.code}`);
  Object.assign(p, { id: (data as { id: string }).id, autre: null });
}

// --- Point de terminaison ------------------------------------------------------------------

export async function traiterRequeteFlowBoutique(supabase: SupabaseClient, compte: string, corps: RequeteFlowChiffree, deps: { maintenant?: () => Date } = {}): Promise<ReponseEndpoint> {
  const vide = (statut: number, motif: string): ReponseEndpoint => ({ statut, corps: "", type: "text/plain", motif });
  const cle = await lireCle(supabase, compte);
  if (!cle) return vide(421, "sans_cle");
  let req: ReturnType<typeof dechiffrerRequeteFlow>;
  try {
    req = dechiffrerRequeteFlow(corps, dechiffrerCleApi(cle.privee));
  } catch (e) {
    if (e instanceof ErreurDechiffrementFlow) return vide(421, "dechiffrement");
    throw e;
  }
  const d = req.donnees as { action?: string; flow_token?: string; screen?: string; data?: Record<string, unknown> };
  const charge = d.data ?? {};
  const action = `${d.action ?? "?"}${d.screen ? `@${d.screen}` : ""} [${Object.keys(charge).slice(0, 12).join(",")}]`;
  const chiffrer = (r: unknown, motif: string): ReponseEndpoint => ({ statut: 200, corps: chiffrerReponseFlow(r, req.cle, req.iv), type: "text/plain", motif, action });
  if (d.action === "ping") return chiffrer({ data: { status: "active" } }, "ok");
  if ("error" in charge) {
    // Réponse précédente refusée par WhatsApp : code et message techniques.
    console.error("[commerce] Menu WhatsApp : erreur signalée par WhatsApp", { compte, ecran: d.screen ?? null, erreur: String(charge.error ?? "").slice(0, 80), message: String(charge.error_message ?? "").slice(0, 300) });
    return chiffrer({ data: { acknowledged: true } }, "erreur_signalee");
  }
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  const session = await lireSession(supabase, String(d.flow_token ?? ""), compte, cle.gestionnaire_id, maintenant);
  if (!session) return { ...vide(427, "jeton_inconnu_ou_expire"), action };
  const r = d.action === "INIT" ? { screen: ECRAN_ACCUEIL_FLOW, data: {} } : await repondre(supabase, session, compte, d.screen, d.action === "data_exchange" ? charge : {}, maintenant);
  if (r.screen === ECRAN_SUCCES) return chiffrer(fermerPourContinuer(String(d.flow_token)), "continuer");
  if (!routePermiseBoutique(d.screen, r.screen)) console.error("[commerce] Menu WhatsApp : écran hors du routing_model", { de: d.screen ?? null, vers: r.screen });
  return chiffrer({ screen: r.screen, data: donneesEcranBoutique(r.screen, r.data) }, `ecran:${r.screen}`);
}

async function repondre(supabase: SupabaseClient, s: Session, compte: string, ecran: string | undefined, charge: Record<string, unknown>, maintenant: Date): Promise<ReponseEcran> {
  const g = s.gestionnaire_id;
  const b = s.boutique;
  const jour = jourBoutique(b, maintenant);
  const { base, tour } = lireEcranBoutique(ecran);
  const texte = (cle: string) => (typeof charge[cle] === "string" && charge[cle] ? (charge[cle] as string) : null);
  const panier = await lirePanier(supabase, s, maintenant);
  // Prix et disponibilités du panier relus à chaque appel.
  const exiger = async (ids: string[]) => (await exigerProduits(supabase, g, b.id, ids)).map((p) => rendreReserve(p, panier.siens));
  const du = panier.articles.length ? await exiger([...new Set(panier.articles.map((a) => a.ref_id))]) : [];
  const { articles: lus, avis } = actualiserArticles(panier.articles, new Map(du.map((p) => [p.id, p])), jour, b.devise);
  let articles = lus;
  if (avis.length) await sauverPanier(supabase, s, panier, articles, maintenant);
  const annonce = (m?: string | null) => avis[0] ?? m ?? null;

  const lireRayons = () => rayonsDisponibles(supabase, g, b.id);
  const voirRayons = async (t: number, rayons: RayonDisponible[], message?: string | null, page = 1) => {
    // Une photo par rayon : celle de son premier article illustré.
    const { data } = await supabase.from("commerce_produits").select("rayon_id, photos").eq("gestionnaire_id", g).eq("etablissement_id", b.id).eq("statut", "en_vente").order("position").order("id").limit(500);
    const photos = new Map<string, string>();
    for (const p of (data ?? []) as { rayon_id: string | null; photos: Photo[] | null }[]) if (p.photos?.[0] && !photos.has(p.rayon_id ?? "aucun")) photos.set(p.rayon_id ?? "aucun", p.photos[0].chemin);
    return ecranRayons(rayons, articles, b.devise, { tour: t, page, message: annonce(message), vignettes: await vignettes(supabase, rayons.slice((page - 1) * PAR_ECRAN, page * PAR_ECRAN).map((r) => [r.id ?? "aucun", photos.get(r.id ?? "aucun")])) });
  };
  const voirRayon = async (id: string, t: number, message?: string | null, page = 1, rayons?: RayonDisponible[]) => {
    const r = (rayons ?? (await lireRayons())).find((x) => (x.id ?? "aucun") === id);
    if (!r) return null;
    const { produits, total } = await produitsDisponibles(supabase, g, b.id, { rayon: r.id, sansRayon: !r.id, limite: PAR_ECRAN, decalage: (page - 1) * PAR_ECRAN });
    if (!produits.length) return null;
    return ecranArticles({ id, nom: r.nom }, produits, total, articles, b.devise, jour, { tour: t, page, message: annonce(message), vignettes: await vignettes(supabase, produits.map((p) => [p.id, p.photos[0]?.chemin])) });
  };
  // Boutique à un seul rayon : ses articles directement.
  const boutique = async (t: number, message?: string | null) => {
    const rayons = await lireRayons();
    const seul = rayons.length === 1 ? await voirRayon(rayons[0].id ?? "aucun", t, message, 1, rayons) : null;
    return seul ?? voirRayons(t, rayons, message);
  };
  const voirPanier = (t: number, message?: string | null) => ecranPanier(articles, b.devise, { tour: t, message: annonce(message) });
  const produitVendable = async (id: string | null) => {
    const [p] = id ? await exiger([id]) : [];
    return p?.statut === "en_vente" && variantesVendables(p).length ? p : null;
  };
  const voirArticle = async (p: Produit, rayon: string, t: number, o: { saisie?: SaisieArticle; ligne?: ArticleBoutique | null } = {}) => {
    const { choix } = resoudreChoix(p, o.saisie?.valeurs ?? o.ligne?.options.map((x) => x.nom) ?? []);
    const chemin = photoChoisie(p, choix);
    return ecranArticle(p, rayon, articles, b.devise, jour, { tour: t, ...o, image: chemin ? await image(supabase, chemin, TAILLE_PHOTO_FICHE_FLOW) : null });
  };

  switch (base) {
    case null: {
      // Accueil figé à la publication : rayon retrouvé par son nom.
      const n = Number(/^r(\d+)$/.exec(texte("accueil") ?? "")?.[1] ?? 0);
      if (!n) return boutique(1);
      const { data } = await supabase.from("commerce_flows").select("accueil").eq("channel_account_id", compte).maybeSingle();
      const nom = lireAccueilBoutique((data as { accueil: unknown } | null)?.accueil).rayons[n - 1];
      const rayons = await lireRayons();
      const r = nom ? rayons.find((x) => x.nom === nom) : undefined;
      return (r && (await voirRayon(r.id ?? "aucun", 1, null, 1, rayons))) ?? voirRayons(1, rayons, nom ? `${nom} : rien de disponible pour le moment` : null);
    }
    case "RAYONS": {
      if (texte("vers_panier")) return voirPanier(tour);
      const rayon = texte("rayon");
      return (rayon && (await voirRayon(rayon, tour))) || voirRayons(tour, await lireRayons(), rayon ? "Ce rayon est vide pour le moment" : null, Number(texte("page_rayons")) || 1);
    }
    case "ARTICLES": {
      if (texte("vers_panier")) return voirPanier(tour);
      const rayon = texte("rayon") ?? "aucun";
      const id = texte("article");
      const p = await produitVendable(id);
      if (p) return voirArticle(p, rayon, tour);
      return (await voirRayon(rayon, tour, id ? "Cet article n'est plus disponible" : null, Number(texte("page")) || 1)) ?? voirPanier(tour, "Cet article n'est plus disponible");
    }
    case "ARTICLE": {
      const p = await produitVendable(texte("article"));
      const ligne = articles.find((a) => a.id === texte("ligne")) ?? null;
      if (!p) return voirPanier(tour, "Cet article n'est plus disponible");
      const saisie = lireSaisieArticle(charge);
      const rayon = texte("rayon") ?? "aucun";
      if (!texte("ajout")) return voirArticle(p, rayon, tour, { saisie, ligne });
      if (ligne && saisie.quantite === 0) {
        articles = articles.filter((a) => a !== ligne);
        await sauverPanier(supabase, s, panier, articles, maintenant);
        return voirPanier(tour, `✓ ${ligne.nom} retiré`);
      }
      const { variante } = resoudreChoix(p, saisie.valeurs);
      if (!variante || quantiteMax(p, variante, articles, ligne?.id ?? null) < 1) return voirArticle(p, rayon, tour, { saisie, ligne });
      if (!ligne && articles.length >= LIMITES_COMMANDE.articles) return voirPanier(tour, "Ton panier est plein");
      articles = placerArticle(articles, p, variante, saisie.quantite || 1, ligne?.id ?? null, jour, b.devise, idCourt);
      await sauverPanier(supabase, s, panier, articles, maintenant);
      const nom = `${p.nom}${variante.valeurs.length ? ` (${libelleVariante(variante.valeurs)})` : ""}`;
      return ligne || tour >= TOURS_BOUTIQUE ? voirPanier(tour, `✓ ${nom} ${ligne ? "modifié" : "ajouté"}`) : boutique(tour + 1, `✓ ${nom} ajouté`);
    }
    case "PANIER": {
      const ligne = articles.find((a) => a.id === texte("modifier"));
      if (ligne && tour < TOURS_BOUTIQUE) {
        const p = await produitVendable(ligne.ref_id);
        return p ? voirArticle(p, p.rayon_id ?? "aucun", tour + 1, { ligne }) : voirPanier(tour);
      }
      // Dernier tour : catalogue fermé, un neuf est renvoyé dans la conversation.
      if (texte("continuer")) return tour < TOURS_BOUTIQUE ? boutique(tour + 1) : { screen: ECRAN_SUCCES, data: {} };
      if (texte("valider") && articles.length && !avis.length) return ecranFinBoutique(articles, b.devise);
      return voirPanier(tour);
    }
  }
}
