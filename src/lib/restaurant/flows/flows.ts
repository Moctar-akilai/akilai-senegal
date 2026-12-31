import { ECRAN_SUCCES, fermerPourContinuer } from "@/lib/commandes/menu-suite";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { chiffrerCleApi, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { urlApplication } from "@/lib/url-application";
import { VERSION_GRAPH } from "@/lib/whatsapp/meta-inscription";
import { jetonGestionCompte } from "@/lib/whatsapp/jeton-compte";
import { construireArticle, panierDepuisCommande, titreCommandeCourt } from "@/lib/assistant/outils-restaurant";
import { dernieresCommandesValides } from "../fidelisation";
import { commandesDistinctes } from "../fidelisation-commun";
import { ajouterArticle, articleParDefaut, panierVide, regrouperArticles, sousTotal, type ArticlePanier, type Panier } from "../commandes-commun";
import { BUCKET_RESTAURANT, menuDisponible } from "../menu";
import { formaterPrix, type MenuCompact } from "../menu-commun";
import { lireExperience } from "../experience-commun";
import { chiffrerReponseFlow, dechiffrerRequeteFlow, ErreurDechiffrementFlow, genererClesFlow, type RequeteFlowChiffree } from "./chiffrement-flow";
import {
  construireFlowJson,
  CATEGORIE_DERNIERES,
  estRefDerniere,
  type CommandeFlow,
  demandeDepuisFormulaire,
  ecranCategories,
  ecranFin,
  ecranProduit,
  ecranProduits,
  ecranRecap,
  actionDepuisEcran,
  ecranExtra,
  extrasPanier,
  ID_ACCUEIL_DERNIERES,
  ID_ACCUEIL_FORMULES,
  ACCUEIL_PAR_DEFAUT,
  empreinteAccueil,
  type AccueilFlow,
  donneesCompletes,
  ECRAN_ACCUEIL_FLOW,
  FLOW_VERSION,
  FLOW_VERSION_CLASSIQUE,
  lireEcran,
  routePermise,
  saisieDepuisCharge,
  TOURS_FLOW,
  type Miniatures,
  type SaisieFiche,
  type VersionFlow,
} from "./flow-commun";
import * as v3 from "./flow-v3";

// Flow JSON de la version choisie : menu à listes (v5) ou menu classique (v3).
export function flowJsonVersion(version: VersionFlow, accueil: AccueilFlow = ACCUEIL_PAR_DEFAUT) {
  return version === FLOW_VERSION_CLASSIQUE ? v3.construireFlowJson() : construireFlowJson(accueil);
}

// Écran d'accueil publié (restaurant_flows.accueil) ou par défaut.
export function lireAccueil(brut: unknown): AccueilFlow {
  const o = (brut && typeof brut === "object" ? brut : {}) as Partial<AccueilFlow>;
  return {
    categories: Array.isArray(o.categories) ? o.categories.filter((x): x is string => typeof x === "string").slice(0, 20) : [],
    formules: o.formules === true,
    dernieres: o.dernieres === true,
    tutoiement: o.tutoiement !== false,
  };
}

// Écran d'accueil d'après le menu actuel de l'établissement qui prend les
// commandes sur ce numéro : catégories qui ont au moins un plat proposé
// (en vente ou en rupture), dans l'ordre du menu ; formules seulement avec un
// menu AkilAI. Plusieurs établissements sur le numéro (ou aucun) : accueil
// par défaut (« Voir le menu »), les catégories différant d'un établissement
// à l'autre.
export async function accueilActuel(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string): Promise<AccueilFlow> {
  const { data: etabs } = await supabase
    .from("restaurant_etablissements")
    .select("id, experience")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("metier", "restaurant")
    .eq("channel_account_id", channelAccountId)
    .limit(2);
  const liste = (etabs ?? []) as { id: string; experience: unknown }[];
  if (liste.length !== 1) return ACCUEIL_PAR_DEFAUT;
  const e = liste[0];
  const [{ data: cats }, { data: prods }, { data: formules }, { data: hub }] = await Promise.all([
    supabase.from("restaurant_categories").select("id, nom, position").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", e.id).order("position").limit(60),
    supabase.from("restaurant_produits").select("categorie_id, statut").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", e.id).neq("statut", "masque").limit(1000),
    supabase.from("restaurant_formules").select("id").eq("gestionnaire_id", gestionnaireId).eq("etablissement_id", e.id).limit(1),
    supabase.from("restaurant_etablissements").select("menu_source").eq("id", e.id).maybeSingle(),
  ]);
  const avecPlats = new Set(((prods ?? []) as { categorie_id: string | null }[]).map((p) => p.categorie_id));
  const tutoiement = lireExperience(e.experience).ton === "tutoiement";
  return {
    categories: ((cats ?? []) as { id: string; nom: string }[]).filter((c) => avecPlats.has(c.id)).map((c) => c.nom),
    formules: (formules ?? []).length > 0 && (hub as { menu_source?: string } | null)?.menu_source !== "hubrise",
    dernieres: true,
    tutoiement,
  };
}

// Écran d'accueil publié à republier (catégories ou ton changés depuis).
export async function accueilAPublier(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string, publie: unknown): Promise<boolean> {
  const actuel = await accueilActuel(supabase, gestionnaireId, channelAccountId);
  return empreinteAccueil(actuel) !== empreinteAccueil(lireAccueil(publie));
}

// ============================================================================
// Menu WhatsApp (Flow) côté serveur — R1-d.
//
// Configuration chez Meta (doc « Flows API » et « Implementing endpoints ») :
// 1. clé publique RSA du numéro : POST /{phone_number_id}/whatsapp_business_encryption ;
// 2. Flow créé et publié dans le WABA du client : POST /{waba_id}/flows avec
//    flow_json, endpoint_uri et publish = true ;
// 3. suggestions de départ (ice breakers, 4 au plus, 80 caractères, sans
//    emoji) : POST /{phone_number_id}/conversational_automation.
// Ces appels utilisent le jeton propre au client obtenu à l'Embedded Signup
// (utilisateur système d'intégration, whatsapp_business_management sur son
// WABA, gardé chiffré : whatsapp/jeton-compte.ts) ; à défaut, le jeton système
// d'AkilAI (META_SYSTEM_USER_TOKEN, comptes de notre portefeuille). Sans
// aucun jeton, rien n'est appelé et le menu reste la liste interactive.
//
// Envoi dans la conversation : contenu Twilio « whatsapp/flows » (possible
// en session sans approbation, flow_id et flow_token en variables), un jeton
// neuf par envoi (restaurant_flow_sessions, 2 h).
// ============================================================================

const GRAPH = "https://graph.facebook.com";
export const DUREE_SESSION_FLOW_MS = 2 * 3600_000;

export class ErreurFlow extends Error {
  code: number | null;
  constructor(message: string, code: number | null = null) {
    super(message);
    this.name = "ErreurFlow";
    this.code = code;
  }
}

export type LigneFlow = {
  id: string;
  gestionnaire_id: string;
  channel_account_id: string;
  statut: "non_configure" | "en_cours" | "actif" | "erreur";
  flow_id: string | null;
  flow_version: number | null;
  accueil?: unknown;
  erreur: string | null;
  cle_privee_chiffree: string | null;
  suggestions: string[];
  suggestions_appliquees_le: string | null;
  suggestions_erreur: string | null;
  flow_brouillon_id?: string | null;
  erreur_code?: number | null;
  meta_diagnostic?: DiagnosticFlow | null;
};

export function jetonMetaDisponible() {
  return !!process.env.META_SYSTEM_USER_TOKEN;
}

export type DepsGraph = { fetch?: typeof fetch; jeton?: string };

// Jeton de gestion du numéro : celui du client (Embedded Signup, chiffré en
// base) s'il est valide, sinon le jeton système d'AkilAI (comptes de notre
// portefeuille). Un jeton fourni (tests) l'emporte.
export async function depsDuCompte(supabase: SupabaseClient, channelAccountId: string, deps: DepsGraph): Promise<DepsGraph> {
  if (deps.jeton) return deps;
  const j = await jetonGestionCompte(supabase, channelAccountId);
  return j ? { ...deps, jeton: j.jeton } : deps;
}

export async function appelGraph(chemin: string, corps: Record<string, unknown>, deps: DepsGraph = {}): Promise<Record<string, unknown>> {
  const jeton = deps.jeton ?? process.env.META_SYSTEM_USER_TOKEN;
  if (!jeton) throw new ErreurFlow("Jeton Meta non configuré.");
  const rep = await (deps.fetch ?? fetch)(`${GRAPH}/${VERSION_GRAPH}/${chemin}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" },
    body: JSON.stringify(corps),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const json = (await rep.json().catch(() => ({}))) as Record<string, unknown>;
  if (!rep.ok) {
    const e = (json.error ?? {}) as { message?: string; code?: number; error_user_msg?: string };
    throw new ErreurFlow(`Meta a refusé la demande${e.code ? ` (code ${e.code})` : ""} : ${e.error_user_msg ?? e.message ?? rep.status}`, e.code ?? null);
  }
  return json;
}

// Remplace le Flow JSON d'un brouillon (POST /{flow}/assets, multipart).
export async function envoyerJsonFlow(flowId: string, flowJson: unknown, deps: DepsGraph = {}): Promise<void> {
  const jeton = deps.jeton ?? process.env.META_SYSTEM_USER_TOKEN;
  if (!jeton) throw new ErreurFlow("Jeton Meta non configuré.");
  const form = new FormData();
  form.set("name", "flow.json");
  form.set("asset_type", "FLOW_JSON");
  form.set("file", new Blob([JSON.stringify(flowJson)], { type: "application/json" }), "flow.json");
  const rep = await (deps.fetch ?? fetch)(`${GRAPH}/${VERSION_GRAPH}/${flowId}/assets`, {
    method: "POST",
    headers: { Authorization: `Bearer ${jeton}` },
    body: form,
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const json = (await rep.json().catch(() => ({}))) as Record<string, unknown>;
  if (!rep.ok) {
    const e = (json.error ?? {}) as { message?: string; code?: number; error_user_msg?: string };
    throw new ErreurFlow(`Meta a refusé la demande${e.code ? ` (code ${e.code})` : ""} : ${e.error_user_msg ?? e.message ?? rep.status}`, e.code ?? null);
  }
  const erreurs = Array.isArray(json.validation_errors) ? (json.validation_errors as { message?: string }[]) : [];
  if (erreurs.length) throw new ErreurFlow(messageValidationMeta(erreurs));
}

// Lecture Graph (GET), jeton en en-tête seulement.
export async function lireGraph(chemin: string, champs: string, deps: DepsGraph = {}): Promise<Record<string, unknown>> {
  const jeton = deps.jeton ?? process.env.META_SYSTEM_USER_TOKEN;
  if (!jeton) throw new ErreurFlow("Jeton Meta non configuré.");
  const url = new URL(`${GRAPH}/${VERSION_GRAPH}/${chemin}`);
  if (champs) url.searchParams.set("fields", champs);
  const rep = await (deps.fetch ?? fetch)(url.toString(), { headers: { Authorization: `Bearer ${jeton}` }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  const json = (await rep.json().catch(() => ({}))) as Record<string, unknown>;
  if (!rep.ok) {
    const e = (json.error ?? {}) as { message?: string; code?: number };
    throw new ErreurFlow(`${e.code ?? rep.status} : ${e.message ?? ""}`, e.code ?? null);
  }
  return json;
}

// --- Diagnostic chez Meta (aucun secret gardé) ------------------------------

export type DiagnosticFlow = {
  flow?: Record<string, unknown> | { erreur: string };
  waba?: Record<string, unknown> | { erreur: string };
  numero?: Record<string, unknown> | { erreur: string };
  cle_publique?: Record<string, unknown> | { erreur: string };
};

export const CHAMPS_FLOW = ["id", "name", "status", "categories", "validation_errors", "json_version", "data_api_version", "endpoint_uri", "health_status", "preview"];
const CHAMPS_WABA = ["id", "name", "account_review_status", "business_verification_status", "ownership_type", "health_status"];
const CHAMPS_NUMERO = ["display_phone_number", "verified_name", "name_status", "quality_rating", "status", "code_verification_status", "platform_type", "messaging_limit_tier", "health_status"];

// Lit les champs demandés ; un champ inconnu de cette version de l'API
// (code 100) est retiré et la lecture recommencée.
export async function lireChamps(chemin: string, champs: string[], deps: DepsGraph): Promise<Record<string, unknown> | { erreur: string }> {
  let liste = [...champs];
  for (let essai = 0; essai < 4; essai++) {
    try {
      return await lireGraph(chemin, liste.join(","), deps);
    } catch (e) {
      const err = e as ErreurFlow;
      const inconnu = err.code === 100 ? liste.find((c) => err.message.includes(`(#100) Tried accessing nonexisting field (${c})`) || err.message.includes(`field (${c})`)) : null;
      if (inconnu) {
        liste = liste.filter((c) => c !== inconnu);
        continue;
      }
      return { erreur: err.message };
    }
  }
  return { erreur: "Lecture impossible." };
}

export async function diagnostiquerFlow(supabase: SupabaseClient, channelAccountId: string, deps: DepsGraph = {}): Promise<DiagnosticFlow | null> {
  deps = await depsDuCompte(supabase, channelAccountId, deps);
  const [{ data: ligne }, { data: compte }] = await Promise.all([
    supabase.from("restaurant_flows").select("flow_id, flow_brouillon_id").eq("channel_account_id", channelAccountId).maybeSingle(),
    supabase.from("channel_accounts").select("waba_id, phone_number_id").eq("id", channelAccountId).maybeSingle(),
  ]);
  const c = compte as { waba_id: string | null; phone_number_id: string | null } | null;
  const l = ligne as { flow_id: string | null; flow_brouillon_id: string | null } | null;
  if (!c?.waba_id || !c.phone_number_id || (!deps.jeton && !jetonMetaDisponible())) return null;
  const flowId = l?.flow_id ?? l?.flow_brouillon_id ?? null;
  const [flow, waba, numero, cle] = await Promise.all([
    flowId ? lireChamps(flowId, CHAMPS_FLOW, deps) : Promise.resolve(undefined),
    lireChamps(c.waba_id, CHAMPS_WABA, deps),
    lireChamps(c.phone_number_id, CHAMPS_NUMERO, deps),
    lireGraph(`${c.phone_number_id}/whatsapp_business_encryption`, "", deps).then(
      (r) => {
        const d = (Array.isArray(r.data) ? r.data[0] : r) as Record<string, unknown> | undefined;
        // La clé elle-même n'est pas gardée : seulement son état de signature.
        return { business_public_key_signature_status: d?.business_public_key_signature_status ?? null, cle_presente: !!d?.business_public_key };
      },
      (e: ErreurFlow) => ({ erreur: e.message })
    ),
  ]);
  const diagnostic: DiagnosticFlow = { ...(flow ? { flow } : {}), waba, numero, cle_publique: cle };
  await supabase.from("restaurant_flows").update({ meta_diagnostic: diagnostic, diagnostic_le: new Date().toISOString() }).eq("channel_account_id", channelAccountId);
  return diagnostic;
}

// Refus de validation du Flow JSON : message complet de Meta, sans coupure
// (toutes les validation_errors, une par ligne, gardées dans restaurant_flows.erreur).
export const PREFIXE_REFUS_META = "Menu refusé par Meta :";
export function messageValidationMeta(erreurs: { message?: string; error?: string; line_start?: number; column_start?: number; pointers?: unknown }[]): string {
  const lignes = erreurs.map((e) => [e.error, e.message].filter(Boolean).join(" : ") || JSON.stringify(e)).filter(Boolean);
  return `${PREFIXE_REFUS_META}\n${lignes.map((l) => `- ${l}`).join("\n")}`;
}
// Détail des refus de Meta (une ligne par erreur) pour Réglages → Expérience.
export function detailRefusMeta(erreur: string | null): string[] {
  if (!erreur) return [];
  const corps = erreur.startsWith(PREFIXE_REFUS_META) ? erreur.slice(PREFIXE_REFUS_META.length) : erreur;
  return corps
    .split(/\n- |\n| ; /)
    .map((l) => l.replace(/^- /, "").trim())
    .filter(Boolean);
}

// Message affiché dans Réglages → Expérience à la place de l'erreur brute.
export function messageFlowPourClient(code: number | null | undefined, erreur: string | null): string | null {
  if (!erreur) return null;
  const liste = " En attendant, vos clients reçoivent le menu sous forme de liste cliquable : la prise de commande fonctionne normalement.";
  if (code === 139000)
    return `Meta bloque pour l'instant la publication du menu WhatsApp sur ce compte WhatsApp Business (contrôle d'intégrité du compte, souvent lié à la vérification de l'entreprise). L'équipe AkilAI suit la demande auprès de Meta.${liste}`;
  if (code === 139002)
    return `Meta n'a pas encore validé le menu WhatsApp de ce numéro (contrôle d'intégrité). L'équipe AkilAI suit la demande : vous pouvez réessayer la publication plus tard.${liste}`;
  if (code === 139001) return `Meta n'a pas pu joindre le menu d'AkilAI pendant la publication. Réessayez dans quelques minutes.${liste}`;
  if (/Menu refusé par Meta/.test(erreur)) return `Meta a refusé le contenu du menu WhatsApp. L'équipe AkilAI a été prévenue.${liste}`;
  return `La publication du menu WhatsApp n'a pas abouti. Réessayez plus tard.${liste}`;
}

export async function lireFlow(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string): Promise<LigneFlow | null> {
  const { data } = await supabase.from("restaurant_flows").select("*").eq("gestionnaire_id", gestionnaireId).eq("channel_account_id", channelAccountId).maybeSingle();
  return (data as LigneFlow | null) ?? null;
}

// Configure (ou reconfigure) le menu WhatsApp d'un numéro.
export async function configurerFlow(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string, deps: DepsGraph = {}, version: VersionFlow = FLOW_VERSION) {
  const { data: compte } = await supabase
    .from("channel_accounts")
    .select("id, waba_id, phone_number_id, canal, numero_interne")
    .eq("id", channelAccountId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  const c = compte as { id: string; waba_id: string | null; phone_number_id: string | null; canal: string; numero_interne: boolean | null } | null;
  if (!c || c.canal !== "whatsapp" || c.numero_interne) throw new ErreurFlow("Numéro WhatsApp introuvable.");
  if (!c.waba_id || !c.phone_number_id) throw new ErreurFlow("Ce numéro n'est pas encore relié à son compte WhatsApp Business chez Meta.");
  deps = await depsDuCompte(supabase, c.id, deps);
  if (!deps.jeton && !jetonMetaDisponible()) throw new ErreurFlow("Le menu WhatsApp n'est pas encore disponible : la configuration Meta d'AkilAI est en cours.");

  const { publique, privee } = genererClesFlow();
  // Écran d'accueil figé à la publication (catégories du restaurant).
  const accueil = version === FLOW_VERSION_CLASSIQUE ? ACCUEIL_PAR_DEFAUT : await accueilActuel(supabase, gestionnaireId, c.id);
  const base = { gestionnaire_id: gestionnaireId, channel_account_id: c.id, updated_at: new Date().toISOString() };
  await supabase.from("restaurant_flows").upsert({ ...base, statut: "en_cours", erreur: null }, { onConflict: "channel_account_id" });
  const { data: existante } = await supabase.from("restaurant_flows").select("flow_brouillon_id, flow_version").eq("channel_account_id", c.id).maybeSingle();
  let flowId: string | null = (existante as { flow_brouillon_id: string | null } | null)?.flow_brouillon_id ?? null;
  // La clé privée est gardée dès son envoi chez Meta : un Flow publié plus
  // tard (brouillon) déchiffre avec la même clé.
  try {
    await appelGraph(`${c.phone_number_id}/whatsapp_business_encryption`, { business_public_key: publique }, deps);
    await supabase
      .from("restaurant_flows")
      .update({ ...base, cle_publique: publique, cle_privee_chiffree: chiffrerCleApi(privee), cle_envoyee_le: new Date().toISOString() })
      .eq("channel_account_id", c.id);
    if (!flowId) {
      // Création en brouillon, puis publication séparée : un refus de
      // publication garde le brouillon, réutilisé au prochain essai.
      const cree = await appelGraph(
        `${c.waba_id}/flows`,
        {
          name: `AkilAI Menu ${c.id.slice(0, 8)} v${version}-${Date.now().toString(36)}`,
          categories: ["OTHER"],
          flow_json: JSON.stringify(flowJsonVersion(version, accueil)),
          endpoint_uri: `${urlApplication()}/api/restaurant/flow/${c.id}`,
        },
        deps
      );
      flowId = typeof cree.id === "string" ? cree.id : null;
      if (!flowId) throw new ErreurFlow("Meta n'a pas renvoyé l'identifiant du menu.");
      // flow_version reste celle du Flow publié (lue par le point de terminaison)
      // jusqu'à la publication du brouillon.
      await supabase.from("restaurant_flows").update({ flow_brouillon_id: flowId }).eq("channel_account_id", c.id);
      const erreurs = Array.isArray(cree.validation_errors) ? (cree.validation_errors as { message?: string }[]) : [];
      if (erreurs.length) throw new ErreurFlow(messageValidationMeta(erreurs));
    } else {
      // Brouillon existant : Flow JSON et adresse du point de terminaison remis à jour.
      await envoyerJsonFlow(flowId, flowJsonVersion(version, accueil), deps);
      await appelGraph(flowId, { endpoint_uri: `${urlApplication()}/api/restaurant/flow/${c.id}` }, deps);
    }
    await appelGraph(`${flowId}/publish`, {}, deps);
    await supabase
      .from("restaurant_flows")
      .update({ ...base, statut: "actif", flow_id: flowId, flow_brouillon_id: null, flow_version: version, accueil, erreur: null, erreur_code: null, publie_le: new Date().toISOString() })
      .eq("channel_account_id", c.id);
    // Diagnostic aussi après une publication réussie (statut réel du Flow,
    // santé, clé) : avant, il n'était relu qu'en cas d'échec et restait figé
    // sur l'état « DRAFT » d'un essai précédent.
    await diagnostiquerFlow(supabase, c.id, deps).catch(() => null);
    return { flowId };
  } catch (e) {
    const message = e instanceof ErreurFlow ? e.message : "Configuration du menu WhatsApp impossible pour le moment.";
    const code = e instanceof ErreurFlow ? e.code : null;
    // Flow créé par Meta malgré le refus de publication (« Flow ID: … »).
    const brouillon = flowId ?? /Flow ID:\s*(\d+)/.exec(message)?.[1] ?? null;
    console.error("[restaurant] Configuration du Flow en échec", { compte: c.id, code, erreur: (e as Error)?.name });
    await supabase
      .from("restaurant_flows")
      .update({ ...base, statut: "erreur", erreur: message, erreur_code: code, ...(brouillon ? { flow_brouillon_id: brouillon } : {}) })
      .eq("channel_account_id", c.id);
    // Diagnostic gardé pour l'équipe AkilAI (fiche du Flow, compte, numéro).
    await diagnostiquerFlow(supabase, c.id, deps).catch(() => null);
    throw new ErreurFlow(messageFlowPourClient(code, message) ?? message, code);
  }
}

// --- Suggestions de départ (ice breakers) ---------------------------------------------

export const SUGGESTIONS_DEFAUT = ["Je veux commander", "Voir le menu", "Vos horaires et adresse"];

export function validerSuggestions(v: unknown): { suggestions: string[] } | { erreur: string } {
  if (!Array.isArray(v)) return { erreur: "Suggestions invalides." };
  const liste = v.map((s) => (typeof s === "string" ? s.trim() : "")).filter(Boolean);
  if (liste.length > 4) return { erreur: "4 suggestions au plus." };
  for (const s of liste) {
    if (s.length > 80) return { erreur: "80 caractères au plus par suggestion." };
    if (/\p{Extended_Pictographic}/u.test(s)) return { erreur: "Les suggestions ne peuvent pas contenir d'emoji (règle de WhatsApp)." };
  }
  if (new Set(liste.map((s) => s.toLowerCase())).size !== liste.length) return { erreur: "Deux suggestions identiques." };
  return { suggestions: liste };
}

export async function enregistrerSuggestions(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string, suggestions: string[], deps: DepsGraph = {}) {
  const { data: compte } = await supabase.from("channel_accounts").select("id, phone_number_id, canal").eq("id", channelAccountId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const c = compte as { id: string; phone_number_id: string | null; canal: string } | null;
  if (!c || c.canal !== "whatsapp") throw new ErreurFlow("Numéro WhatsApp introuvable.");
  deps = await depsDuCompte(supabase, c.id, deps);
  const maintenant = new Date().toISOString();
  let appliquees: string | null = null;
  let erreur: string | null = null;
  if (!c.phone_number_id || (!deps.jeton && !jetonMetaDisponible())) erreur = "Enregistrées : elles seront appliquées sur WhatsApp dès que la configuration Meta d'AkilAI sera terminée.";
  else {
    try {
      await appelGraph(`${c.phone_number_id}/conversational_automation`, { enable_welcome_message: false, prompts: suggestions }, deps);
      appliquees = maintenant;
    } catch (e) {
      erreur = e instanceof ErreurFlow ? e.message : "Application sur WhatsApp impossible pour le moment.";
    }
  }
  await supabase
    .from("restaurant_flows")
    .upsert({ gestionnaire_id: gestionnaireId, channel_account_id: c.id, suggestions, suggestions_appliquees_le: appliquees, suggestions_erreur: erreur, updated_at: maintenant }, { onConflict: "channel_account_id" });
  return { appliquees: !!appliquees, erreur };
}

// --- Sessions ------------------------------------------------------------------

export async function creerSessionFlow(
  supabase: SupabaseClient,
  e: { gestionnaireId: string; channelAccountId: string; conversationId: string; contactId: string; etablissementId: string },
  maintenant = new Date()
): Promise<string> {
  const jeton = randomBytes(24).toString("base64url");
  await supabase.from("restaurant_flow_sessions").insert({
    jeton,
    gestionnaire_id: e.gestionnaireId,
    channel_account_id: e.channelAccountId,
    conversation_id: e.conversationId,
    contact_id: e.contactId,
    etablissement_id: e.etablissementId,
    expire_le: new Date(maintenant.getTime() + DUREE_SESSION_FLOW_MS).toISOString(),
  });
  return jeton;
}

type Session = { jeton: string; gestionnaire_id: string; channel_account_id: string; conversation_id: string; contact_id: string; etablissement_id: string; expire_le: string; termine_le: string | null; apercu?: boolean };

// Aperçu interactif du Gestionnaire WhatsApp (Flow Builder) : jeton
// « flows-builder-… » sans session chez nous. Menu de l'établissement qui
// prend les commandes sur ce numéro, panier vide, rien n'est enregistré.
export const PREFIXE_JETON_APERCU = "flows-builder-";

async function sessionApercu(supabase: SupabaseClient, jeton: string, channelAccountId: string, gestionnaireId: string, maintenant: Date): Promise<Session | null> {
  if (!jeton.startsWith(PREFIXE_JETON_APERCU) || jeton.length > 120) return null;
  const { data } = await supabase
    .from("restaurant_etablissements")
    .select("id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("metier", "restaurant")
    .eq("channel_account_id", channelAccountId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const etablissementId = (data as { id: string } | null)?.id;
  if (!etablissementId) return null;
  return {
    jeton,
    gestionnaire_id: gestionnaireId,
    channel_account_id: channelAccountId,
    conversation_id: "",
    contact_id: "",
    etablissement_id: etablissementId,
    expire_le: new Date(maintenant.getTime() + 60_000).toISOString(),
    termine_le: null,
    apercu: true,
  };
}

async function lireSession(supabase: SupabaseClient, jeton: string, channelAccountId: string, maintenant: Date): Promise<Session | null> {
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(jeton)) return null;
  const { data } = await supabase.from("restaurant_flow_sessions").select("*").eq("jeton", jeton).eq("channel_account_id", channelAccountId).maybeSingle();
  const s = data as Session | null;
  if (!s || s.termine_le || new Date(s.expire_le).getTime() < maintenant.getTime()) return null;
  return s;
}

// --- Panier de la conversation -----------------------------------------------------

async function lirePanierSession(supabase: SupabaseClient, s: Session): Promise<Panier> {
  if (s.apercu) return panierVide(s.etablissement_id);
  const { data } = await supabase
    .from("restaurant_paniers")
    .select("*")
    .eq("conversation_id", s.conversation_id)
    .eq("gestionnaire_id", s.gestionnaire_id)
    .eq("statut", "actif")
    .maybeSingle();
  const p = data as (Panier & { id: string }) | null;
  return p && p.etablissement_id === s.etablissement_id ? { ...panierVide(s.etablissement_id), ...p } : panierVide(s.etablissement_id);
}

async function sauverPanierSession(supabase: SupabaseClient, s: Session, p: Panier, maintenant: Date) {
  // Aperçu : le panier ne vit que le temps de la réponse (rien en base).
  if (s.apercu) return;
  const ligne = {
    gestionnaire_id: s.gestionnaire_id,
    etablissement_id: s.etablissement_id,
    conversation_id: s.conversation_id,
    contact_id: s.contact_id,
    statut: "actif",
    articles: p.articles,
    // Le panier change : le récapitulatif et la vente additionnelle sont à refaire.
    recap_empreinte: null,
    recap_le: null,
    etablissement_choisi: true,
    derniere_activite_le: maintenant.toISOString(),
    rappel_envoye_le: null,
    updated_at: maintenant.toISOString(),
    ...(p.vente_detail?.menu_vu ? { vente_detail: p.vente_detail } : {}),
  };
  if (p.id) await supabase.from("restaurant_paniers").update(ligne).eq("id", p.id).eq("gestionnaire_id", s.gestionnaire_id);
  else {
    const { data } = await supabase.from("restaurant_paniers").insert(ligne).select("id").single();
    if (data) p.id = (data as { id: string }).id;
  }
}

async function dernieresDuClient(supabase: SupabaseClient, s: Session, menu: MenuCompact): Promise<{ option: CommandeFlow; articles: ArticlePanier[] }[]> {
  const { data: c } = await supabase.from("contacts").select("memoire").eq("id", s.contact_id).eq("gestionnaire_id", s.gestionnaire_id).maybeSingle();
  const oubli = ((c as { memoire?: { oubli_le?: string | null } } | null)?.memoire?.oubli_le) ?? null;
  const commandes = commandesDistinctes(await dernieresCommandesValides(supabase, s.gestionnaire_id, s.contact_id, s.etablissement_id, oubli), 3);
  const resultat: { option: CommandeFlow; articles: ArticlePanier[] }[] = [];
  for (const cmd of commandes) {
    const refait = panierDepuisCommande(menu, Array.isArray(cmd.articles) ? (cmd.articles as ArticlePanier[]) : []);
    if (!refait.articles.length) continue;
    const lignes = regrouperArticles(refait.articles);
    const total = formaterPrix(sousTotal(refait.articles), menu.devise).replace(/\u202f|\u00a0/g, " ");
    resultat.push({
      option: {
        ref: `D${resultat.length + 1}`,
        titre: titreCommandeCourt(lignes, total, 30),
        description: `${lignes.map((a) => `${a.quantite} × ${a.nom}`).join(", ")}${refait.absents.length ? ` · ${refait.absents.join(", ")} : plus disponible` : ""}`,
      },
      articles: refait.articles,
    });
  }
  return resultat;
}

// --- Miniatures (images en base64 exigées par Meta) ------------------------------------

const cacheImages = new Map<string, { b64: string; le: number }>();

// Tailles des images du menu WhatsApp : vignette des listes (affichée en
// petit carré) et photo de la fiche du plat. Images légères pour que chaque
// réponse du point de terminaison reste rapide (mesuré par le rejeu du menu
// de démonstration : tests/restaurant-demo-burger.test.ts).
export const TAILLE_VIGNETTE_FLOW = 72;
export const TAILLE_PHOTO_FICHE_FLOW = 480;
export async function compresserImageFlow(image: Buffer, taille: number): Promise<string> {
  const jpeg = await sharp(image)
    .rotate()
    .resize(taille, taille, { fit: "cover" })
    .jpeg({ quality: taille > 200 ? 68 : 58, mozjpeg: true, chromaSubsampling: "4:2:0" })
    .toBuffer();
  return jpeg.toString("base64");
}

async function imageBase64(supabase: SupabaseClient, chemin: string, taille: number): Promise<string | null> {
  const cle = `${taille}:${chemin}`;
  const c = cacheImages.get(cle);
  if (c && Date.now() - c.le < 30 * 60_000) return c.b64;
  try {
    const { data } = await supabase.storage.from(BUCKET_RESTAURANT).download(chemin);
    if (!data) return null;
    const b64 = await compresserImageFlow(Buffer.from(await data.arrayBuffer()), taille);
    if (cacheImages.size > 500) cacheImages.clear();
    cacheImages.set(cle, { b64, le: Date.now() });
    return b64;
  } catch {
    return null;
  }
}

async function photosEtablissement(supabase: SupabaseClient, g: string, etablissementId: string): Promise<Record<string, string>> {
  const [{ data: p }, { data: f }] = await Promise.all([
    supabase.from("restaurant_produits").select("id, photo_chemin").eq("gestionnaire_id", g).eq("etablissement_id", etablissementId).not("photo_chemin", "is", null),
    supabase.from("restaurant_formules").select("id, photo_chemin").eq("gestionnaire_id", g).eq("etablissement_id", etablissementId).not("photo_chemin", "is", null),
  ]);
  return Object.fromEntries([...(p ?? []), ...(f ?? [])].map((x) => [(x as { id: string }).id, (x as { photo_chemin: string }).photo_chemin]));
}

async function miniatures(supabase: SupabaseClient, photos: Record<string, string>, ids: string[]): Promise<Miniatures> {
  const r: Miniatures = {};
  await Promise.all(
    ids.slice(0, 20).map(async (id) => {
      if (!photos[id]) return;
      const b = await imageBase64(supabase, photos[id], TAILLE_VIGNETTE_FLOW);
      if (b) r[id] = b;
    })
  );
  return r;
}

// --- Point de terminaison -------------------------------------------------------------

// motif / action : journal de la route (identifiants techniques seulement).
export type ReponseEndpoint = { statut: number; corps: string; type: "text/plain" | "application/json"; motif?: string; action?: string };

export type DepsEndpoint = { maintenant?: () => Date; menu?: (s: SupabaseClient, g: string, e: string, i: Date) => Promise<MenuCompact>; images?: boolean };

export async function traiterRequeteFlow(supabase: SupabaseClient, channelAccountId: string, corps: RequeteFlowChiffree, deps: DepsEndpoint = {}): Promise<ReponseEndpoint> {
  const { data: f } = await supabase.from("restaurant_flows").select("gestionnaire_id, cle_privee_chiffree, flow_version, accueil").eq("channel_account_id", channelAccountId).maybeSingle();
  const ligne = f as { gestionnaire_id: string; cle_privee_chiffree: string | null; flow_version?: number | null; accueil?: unknown } | null;
  if (!ligne?.cle_privee_chiffree) return { statut: 421, corps: "", type: "text/plain", motif: "sans_cle" };
  let req: ReturnType<typeof dechiffrerRequeteFlow>;
  try {
    req = dechiffrerRequeteFlow(corps, dechiffrerCleApi(ligne.cle_privee_chiffree));
  } catch (e) {
    if (e instanceof ErreurDechiffrementFlow) return { statut: 421, corps: "", type: "text/plain", motif: "dechiffrement" };
    throw e;
  }
  const d = req.donnees as { action?: string; flow_token?: string; screen?: string; data?: Record<string, unknown> };
  const version = versionDeRequete(d.screen, ligne.flow_version);
  const actionJournal = `v${version} ${d.action ?? "?"}${d.screen ? `@${d.screen}` : ""}${d.data && typeof d.data.action === "string" ? `:${d.data.action}` : ""}${d.data && typeof d.data === "object" ? ` [${Object.keys(d.data).slice(0, 12).join(",")}]` : ""}`;
  const repondre = (r: unknown): ReponseEndpoint => {
    let rep = r as { screen?: string; data?: Record<string, unknown> } | null;
    const ecran = rep?.screen;
    if (rep && ecran && ecran !== ECRAN_SUCCES) {
      // Tous les champs déclarés de l'écran, et jamais un écran hors du routing_model.
      rep = { ...rep, data: (version === FLOW_VERSION_CLASSIQUE ? v3.donneesCompletes : donneesCompletes)(ecran, rep.data ?? {}) };
      if (d.action === "data_exchange" && !(version === FLOW_VERSION_CLASSIQUE ? v3.routePermise : routePermise)(d.screen, ecran)) console.error("[restaurant] Flow : écran hors du routing_model", { de: d.screen ?? null, vers: ecran });
    }
    return { statut: 200, corps: chiffrerReponseFlow(rep, req.cle, req.iv), type: "text/plain", motif: ecran ? `ecran:${ecran}` : "ok", action: actionJournal };
  };
  if (d.action === "ping") return repondre({ data: { status: "active" } });
  // Notification d'erreur du client WhatsApp (réponse précédente refusée) :
  // accusé de réception obligatoire ; code et message techniques journalisés.
  if (d.data && typeof d.data === "object" && "error" in d.data) {
    console.error("[restaurant] Flow : erreur signalée par WhatsApp", {
      compte: channelAccountId,
      ecran: d.screen ?? null,
      erreur: String(d.data.error ?? "").slice(0, 80),
      message: String((d.data as { error_message?: unknown }).error_message ?? "").slice(0, 300),
    });
    return { ...repondre({ data: { acknowledged: true } }), motif: "erreur_signalee" };
  }

  const maintenant = (deps.maintenant ?? (() => new Date()))();
  const jetonRecu = String(d.flow_token ?? "");
  const session = (await lireSession(supabase, jetonRecu, channelAccountId, maintenant)) ?? (await sessionApercu(supabase, jetonRecu, channelAccountId, ligne.gestionnaire_id, maintenant));
  // Jeton inconnu ou expiré : 427 (WhatsApp affiche un message d'erreur générique).
  if (!session || session.gestionnaire_id !== ligne.gestionnaire_id) {
    const forme = jetonRecu.startsWith(PREFIXE_JETON_APERCU) ? "apercu_sans_etablissement" : /^[A-Za-z0-9_-]{16,80}$/.test(jetonRecu) ? "inconnu_ou_expire" : "forme_invalide";
    return { statut: 427, corps: "", type: "text/plain", motif: `jeton_${forme}`, action: actionJournal };
  }

  const [menu, panierLu, { data: etab }] = await Promise.all([
    (deps.menu ?? menuDisponible)(supabase, session.gestionnaire_id, session.etablissement_id, maintenant),
    lirePanierSession(supabase, session),
    supabase.from("restaurant_etablissements").select("experience").eq("id", session.etablissement_id).eq("gestionnaire_id", session.gestionnaire_id).maybeSingle(),
  ]);
  const panier = panierLu;
  const experience = lireExperience((etab as { experience: unknown } | null)?.experience);
  // Dernières commandes du client (3 différentes au plus), refaites avec le
  // menu actuel : catégorie « Tes dernières commandes » en tête du menu.
  // Seulement tant que le panier est vide (rien n'est lu sinon).
  const dernieres = session.apercu || !session.contact_id || panier.articles.length ? [] : await dernieresDuClient(supabase, session, menu);
  const commandesFlow = dernieres.map((d) => d.option);
  const tutoiement = experience.ton === "tutoiement";
  const ventes = experience.ventes;
  const photos = deps.images === false ? {} : await photosEtablissement(supabase, session.gestionnaire_id, session.etablissement_id);
  const vignettesCategories = async () =>
    miniatures(supabase, photos, [...menu.categories.map((c) => c.produits.find((p) => photos[p.id])?.id).filter((x): x is string => !!x), ...menu.formules.filter((x) => photos[x.id]).slice(0, 1).map((x) => x.id)]);
  const { tour, base } = lireEcran(d.screen);
  const categoriesEcran = async (t: number, message?: string | null) => repondre(ecranCategories(menu, panier, await vignettesCategories(), { tutoiement, message, dernieres: commandesFlow, tour: t }));

  // Les réponses respectent le routing_model (routes en avant seulement) :
  // un écran ne renvoie que vers lui-même ou vers un écran suivant.
  // INIT (ouverture en data_exchange, par ex. l'aperçu du Flow Builder) :
  // seul l'écran d'entrée ACCUEIL est permis par le routing_model.
  if (d.action === "INIT") return repondre({ screen: ECRAN_ACCUEIL_FLOW, data: {} });
  const charge = d.data ?? {};
  if (version === FLOW_VERSION_CLASSIQUE) {
    return reponseClassique({ supabase, session, maintenant, menu, panier, dernieres, commandesFlow, tutoiement, ventes, photos, vignettesCategories, repondre, action: d.action, ecran: d.screen, charge });
  }
  const toutesLesRefs = [...menu.categories.flatMap((c) => c.produits), ...menu.formules];
  const categorieDe = (ref: string) => (estRefDerniere(ref) ? CATEGORIE_DERNIERES : menu.formules.some((x) => x.ref === ref) ? "formules" : `c${menu.categories.findIndex((c) => c.produits.some((p) => p.ref === ref)) + 1}`);
  const listePlats = async (categorie: string, t: number, message?: string | null) => {
    if (categorie === CATEGORIE_DERNIERES) return ecranProduits(menu, categorie, {}, { message, dernieres: commandesFlow, tutoiement, tour: t });
    const ids = categorie === "formules" ? menu.formules.map((x) => x.id) : (menu.categories[Number(/^c(\d+)$/.exec(categorie)?.[1] ?? 0) - 1]?.produits.map((p) => p.id) ?? []);
    return ecranProduits(menu, categorie, await miniatures(supabase, photos, ids), { message, tutoiement, tour: t });
  };
  const ficheProduit = async (ref: string, categorie: string, t: number, opts: { erreur?: string | null; saisie?: SaisieFiche | null; ligne?: ArticlePanier | null } = {}) => {
    const id = toutesLesRefs.find((x) => x.ref === ref)?.id;
    const image = id && photos[id] ? await imageBase64(supabase, photos[id], TAILLE_PHOTO_FICHE_FLOW) : null;
    // v7 : « Un petit extra ? » n'est plus sur la fiche mais sur un écran à
    // part juste avant le résumé (versRecap).
    return ecranProduit(menu, ref, categorie, image, { ...opts, extras: [], tour: t, tutoiement });
  };
  const recapEcran = (t: number, message?: string | null) => repondre(ecranRecap(panier, menu.devise, { tutoiement, message, tour: t }));
  // Vers le résumé : d'abord « Un petit extra ? » (mode « dans le menu »),
  // une seule fois par panier ; montré = compté dans les statistiques.
  const versRecap = async (t: number, message?: string | null) => {
    const extras = panier.vente_detail?.menu_vu ? [] : extrasPanier(menu, panier, ventes);
    if (!extras.length) return recapEcran(t, message);
    panier.vente_detail = { ...(panier.vente_detail ?? { type: "menu", ref_id: null, sous_total_avant: sousTotal(panier.articles), articles_avant: panier.articles.map((a) => a.id) }), menu_vu: true };
    await sauverPanierSession(supabase, session, panier, maintenant);
    return repondre(ecranExtra(menu, extras, await miniatures(supabase, photos, extras.map((x) => x.id)), { tutoiement, message, tour: t }));
  };
  // Après un ajout : catégories du tour suivant (« Voir ma commande » à jour),
  // ou le résumé au dernier tour.
  const apresAjout = (t: number, message: string) => (t < TOURS_FLOW ? categoriesEcran(t + 1, message) : versRecap(t, message));
  const ajoute = (q: number, nom: string) => `✓ ${q} × ${nom} ajouté${q > 1 ? "s" : ""}`;
  const refArticle = (a: ArticlePanier) => (a.type === "formule" ? menu.formules.find((f) => f.id === a.ref_id)?.ref : menu.categories.flatMap((c) => c.produits).find((p) => p.id === a.ref_id)?.ref) ?? null;

  // Retour par la flèche (aucun écran en refresh_on_back) : catégories du tour.
  if (d.action === "BACK") return categoriesEcran(tour);
  if (d.action !== "data_exchange") return categoriesEcran(tour);

  switch (actionDepuisEcran(d.screen, charge)) {
    case "menu":
      return categoriesEcran(1);
    case "accueil": {
      // Écran d'accueil figé à la publication : catégorie retrouvée par son
      // nom dans le menu du moment (indisponible ou retirée → catégories).
      const choix = String(charge.accueil ?? "");
      if (choix === ID_ACCUEIL_DERNIERES) {
        if (!commandesFlow.length) return categoriesEcran(1, panier.articles.length ? null : tutoiement ? "Pas encore de commande à refaire" : "Pas encore de commande à refaire");
        const e = await listePlats(CATEGORIE_DERNIERES, 1);
        return e ? repondre(e) : categoriesEcran(1);
      }
      if (choix === ID_ACCUEIL_FORMULES) {
        const e = await listePlats("formules", 1);
        return e ? repondre(e) : categoriesEcran(1, "Formules : indisponibles pour le moment");
      }
      const nom = lireAccueil(ligne.accueil).categories[Number(/^a(\d+)$/.exec(choix)?.[1] ?? 0) - 1];
      const i = nom ? menu.categories.findIndex((c) => c.nom === nom && c.produits.length) : -1;
      if (i < 0) return categoriesEcran(1, nom ? `${nom} : indisponible pour le moment` : null);
      const e = await listePlats(`c${i + 1}`, 1);
      return e ? repondre(e) : categoriesEcran(1);
    }
    case "categorie": {
      const cat = String(charge.categorie ?? "");
      if (cat === CATEGORIE_DERNIERES && !commandesFlow.length) return categoriesEcran(tour);
      const e = await listePlats(cat, tour);
      return e ? repondre(e) : categoriesEcran(tour, tutoiement ? "Cette catégorie est vide pour l'instant" : "Cette catégorie est vide pour l'instant");
    }
    case "extra": {
      const ref = String(charge.extra ?? "");
      if (!extrasPanier(menu, { ...panier, vente_detail: null }, ventes).some((x) => x.ref === ref)) return recapEcran(tour);
      const article = articleParDefaut(menu, ref);
      if (!article) return recapEcran(tour);
      ajouterArticle(panier.articles, { ...article, vente: "menu" });
      await sauverPanierSession(supabase, session, panier, maintenant);
      return recapEcran(tour, ajoute(1, article.nom));
    }
    case "indisponible": {
      const i = Number(/^x(\d+)$/.exec(String(charge.indispo ?? ""))?.[1] ?? 0) - 1;
      const nom = menu.categories_indisponibles?.[i];
      return categoriesEcran(tour, nom ? `${nom} : indisponible pour le moment` : null);
    }
    case "recap":
      return base === "EXTRA" ? recapEcran(tour) : versRecap(tour);
    case "produit": {
      const ref = String(charge.produit ?? "");
      const categorie = String(charge.categorie ?? categorieDe(ref));
      // Une des dernières commandes : tous ses plats ajoutés en un appui.
      if (estRefDerniere(ref)) {
        const der = dernieres.find((x) => x.option.ref.toUpperCase() === ref.toUpperCase());
        if (!der) return categoriesEcran(tour);
        for (const a of der.articles) ajouterArticle(panier.articles, { ...a });
        await sauverPanierSession(supabase, session, panier, maintenant);
        return apresAjout(tour, `✓ ${tutoiement ? "Ta" : "Votre"} commande (${der.option.titre}) est dans le panier`);
      }
      const fiche = await ficheProduit(ref, categorie, tour);
      if (fiche) return repondre(fiche);
      const liste = await listePlats(categorie, tour, tutoiement ? "Ce plat n'est plus disponible, choisis-en un autre" : "Ce plat n'est plus disponible, choisissez-en un autre");
      return liste ? repondre(liste) : recapEcran(tour);
    }
    case "maj": {
      // Choix modifié sur la fiche : même fiche, total et bouton à jour.
      const ref = String(charge.ref ?? "");
      const ligne = typeof charge.ligne === "string" ? (panier.articles.find((a) => a.id === charge.ligne) ?? null) : null;
      const e = await ficheProduit(ref, String(charge.categorie ?? categorieDe(ref)), tour, { saisie: saisieDepuisCharge(charge), ligne });
      return e ? repondre(e) : recapEcran(tour);
    }
    case "ajouter": {
      const demande = demandeDepuisFormulaire(charge);
      const categorie = String(charge.categorie ?? categorieDe(demande.ref));
      const ligne = typeof charge.ligne === "string" ? (panier.articles.find((a) => a.id === charge.ligne) ?? null) : null;
      // Modification d'un article depuis le résumé : remplacé (ou retiré à 0).
      if (ligne) {
        const index = panier.articles.indexOf(ligne);
        if (Number(charge.quantite) === 0) {
          panier.articles.splice(index, 1);
          await sauverPanierSession(supabase, session, panier, maintenant);
          return recapEcran(tour, `✓ ${ligne.nom} retiré`);
        }
        const r = construireArticle(menu, demande);
        if ("erreur" in r) {
          const e = await ficheProduit(demande.ref, categorie, tour, { erreur: r.erreur, saisie: saisieDepuisCharge(charge), ligne });
          return e ? repondre(e) : recapEcran(tour);
        }
        panier.articles.splice(index, 1, { ...r.article, id: ligne.id, ...(ligne.vente ? { vente: ligne.vente } : {}) });
        await sauverPanierSession(supabase, session, panier, maintenant);
        return recapEcran(tour, `✓ ${r.article.nom} modifié`);
      }
      const r = construireArticle(menu, demande);
      if ("erreur" in r) {
        const e = await ficheProduit(demande.ref, categorie, tour, { erreur: r.erreur, saisie: saisieDepuisCharge(charge) });
        return e ? repondre(e) : recapEcran(tour);
      }
      ajouterArticle(panier.articles, r.article);
      await sauverPanierSession(supabase, session, panier, maintenant);
      return apresAjout(tour, ajoute(r.article.quantite, r.article.nom));
    }
    case "modifier": {
      const a = panier.articles.find((x) => x.id === charge.modifier);
      if (!a || tour >= TOURS_FLOW) return recapEcran(tour);
      const ref = refArticle(a);
      const e = ref ? await ficheProduit(ref, categorieDe(ref), tour + 1, { ligne: a }) : null;
      return e ? repondre(e) : recapEcran(tour, `${a.nom} n'est plus disponible : ${tutoiement ? "retire-le" : "retirez-le"} en enregistrant`);
    }
    case "continuer":
      // Dernier tour : menu fermé, un neuf est renvoyé dans la conversation.
      return tour < TOURS_FLOW ? categoriesEcran(tour + 1) : repondre(fermerPourContinuer(jetonRecu));
    case "enregistrer":
      return panier.articles.length ? repondre(ecranFin(panier, menu.devise, { tutoiement })) : recapEcran(tour);
    case "rien":
    default: {
      if (base === "PRODUITS") {
        const e = await listePlats(String(charge.categorie ?? "c1"), tour);
        if (e) return repondre(e);
      }
      if (base === "PRODUIT" && typeof charge.ref === "string") {
        const e = await ficheProduit(charge.ref, String(charge.categorie ?? categorieDe(charge.ref)), tour, { saisie: saisieDepuisCharge(charge) });
        if (e) return repondre(e);
      }
      if (base === "RECAP" || base === "PRODUITS" || base === "PRODUIT") return recapEcran(tour);
      return categoriesEcran(tour);
    }
  }
}

// Fin du Flow (« Valider ma commande », reçue dans la conversation) :
// lignes retirées, session terminée. Sans jeton lisible (réponse vide ou
// incomplète), session la plus récente de la conversation. Renvoie vrai si
// une session du menu existe pour cette conversation.
export async function terminerFlow(supabase: SupabaseClient, g: string, conversationId: string, reponse: { jeton: string; retirer: string[] } | null, maintenant = new Date()): Promise<boolean> {
  const { data } = reponse
    ? await supabase.from("restaurant_flow_sessions").select("*").eq("jeton", reponse.jeton).eq("gestionnaire_id", g).maybeSingle()
    : await supabase
        .from("restaurant_flow_sessions")
        .select("*")
        .eq("gestionnaire_id", g)
        .eq("conversation_id", conversationId)
        .gte("expire_le", new Date(maintenant.getTime() - 3600_000).toISOString())
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  const s = data as Session | null;
  if (!s || s.conversation_id !== conversationId) return false;
  if (!s.termine_le) {
    await supabase.from("restaurant_flow_sessions").update({ termine_le: maintenant.toISOString() }).eq("jeton", s.jeton).is("termine_le", null);
    const retirer = reponse?.retirer ?? [];
    if (retirer.length) {
      const p = await lirePanierSession(supabase, s);
      if (p.id) {
        p.articles = p.articles.filter((a) => !retirer.includes(a.id));
        await sauverPanierSession(supabase, s, p, maintenant);
      }
    }
  }
  return true;
}

// Flow actif pour ce numéro (identifiant Meta), ou null.
export async function flowActif(supabase: SupabaseClient, g: string, channelAccountId: string): Promise<string | null> {
  const { data } = await supabase.from("restaurant_flows").select("statut, flow_id, flow_version").eq("gestionnaire_id", g).eq("channel_account_id", channelAccountId).maybeSingle();
  const f = data as { statut: string; flow_id: string | null; flow_version: number | null } | null;
  // Un Flow d'une version antérieure (sans écran ACCUEIL) n'est plus envoyé :
  // la liste sert de repli jusqu'à la republication.
  return f?.statut === "actif" && f.flow_id && flowAJour(f.flow_version) ? f.flow_id : null;
}

export function flowAJour(version: number | null | undefined) {
  // v4 (12 tours, ne s'affichait pas) et v5 (« error_message » déclaré, fiche en
  // erreur le 29/12), v6 et v7 ne sont plus envoyées : v3 (classique) ou FLOW_VERSION et suivantes.
  return version === FLOW_VERSION_CLASSIQUE || (version ?? 0) >= FLOW_VERSION;
}

// --- Version du Flow d'une requête ------------------------------------------------

// Écran d'origine propre à une version (CATEGORIES_A = menu à listes,
// CATEGORIES = menu classique) ; ACCUEIL, INIT, ping : version publiée.
export function versionDeRequete(ecran: string | undefined, publiee: number | null | undefined): VersionFlow {
  if (ecran && /_[A-Z]$/.test(ecran)) return FLOW_VERSION;
  if (ecran && ecran !== ECRAN_ACCUEIL_FLOW && v3.ECRANS_V3.includes(ecran)) return FLOW_VERSION_CLASSIQUE;
  return publiee === FLOW_VERSION_CLASSIQUE ? FLOW_VERSION_CLASSIQUE : FLOW_VERSION;
}

// --- Menu classique (v3, 25/12) : réponses du point de terminaison ------------------

type ContexteClassique = {
  supabase: SupabaseClient;
  session: Session;
  maintenant: Date;
  menu: MenuCompact;
  panier: Panier;
  dernieres: { option: CommandeFlow; articles: ArticlePanier[] }[];
  commandesFlow: CommandeFlow[];
  tutoiement: boolean;
  ventes: ReturnType<typeof lireExperience>["ventes"];
  photos: Record<string, string>;
  vignettesCategories: () => Promise<Miniatures>;
  repondre: (r: unknown) => ReponseEndpoint;
  action: string | undefined;
  ecran: string | undefined;
  charge: Record<string, unknown>;
};

// Code de la v3 tel qu'il était publié le 25/12 (menu qui s'affichait).
async function reponseClassique(x: ContexteClassique): Promise<ReponseEndpoint> {
  const { supabase, session, maintenant, menu, dernieres, commandesFlow, tutoiement, ventes, photos, repondre, charge } = x;
  let panier = x.panier;
  const menuEcran = async (message?: string) => repondre(v3.ecranCategories(menu, panier, await x.vignettesCategories(), { tutoiement, message, dernieres: commandesFlow }));
  const toutesLesRefs = [...menu.categories.flatMap((c) => c.produits), ...menu.formules];
  const categorieDe = (ref: string) => (v3.estRefDerniere(ref) ? v3.CATEGORIE_DERNIERES : menu.formules.some((f) => f.ref === ref) ? "formules" : `c${menu.categories.findIndex((c) => c.produits.some((p) => p.ref === ref)) + 1}`);
  const listePlats = async (categorie: string, message?: string | null) => {
    if (categorie === v3.CATEGORIE_DERNIERES) return v3.ecranProduits(menu, categorie, {}, { panier, message, dernieres: commandesFlow, tutoiement });
    const ids = categorie === "formules" ? menu.formules.map((f) => f.id) : (menu.categories[Number(/^c(\d+)$/.exec(categorie)?.[1] ?? 0) - 1]?.produits.map((p) => p.id) ?? []);
    return v3.ecranProduits(menu, categorie, await miniatures(supabase, photos, ids), { panier, message });
  };
  const ficheProduit = async (ref: string, categorie: string, opts: { erreur?: string | null; message?: string | null } = {}) => {
    const id = toutesLesRefs.find((r) => r.ref === ref)?.id;
    const image = id && photos[id] ? await imageBase64(supabase, photos[id], TAILLE_PHOTO_FICHE_FLOW) : null;
    const extras = v3.extrasPour(menu, ref, ventes);
    if (extras.length && !panier.vente_detail?.menu_vu) {
      panier.vente_detail = { ...(panier.vente_detail ?? { type: "menu", ref_id: null, sous_total_avant: 0, articles_avant: [] }), menu_vu: true };
      await sauverPanierSession(supabase, session, panier, maintenant);
    }
    return v3.ecranProduit(menu, ref, categorie, image, { ...opts, panier, extras });
  };
  const ecranPanierActuel = (message?: string | null) => repondre(v3.ecranPanier(panier, menu.devise, { tutoiement, message }));
  const ajoute = (q: number, nom: string) => `✓ ${q} × ${nom} ajouté${q > 1 ? "s" : ""} au panier`;

  if (x.action === "BACK") return menuEcran();
  if (x.action !== "data_exchange") return menuEcran();

  switch (v3.actionDepuisEcran(x.ecran, charge)) {
    case "menu":
      return menuEcran();
    case "categorie": {
      const e = await listePlats(String(charge.categorie ?? ""));
      return e ? repondre(e) : menuEcran();
    }
    case "produit": {
      const ref = String(charge.produit ?? "");
      const categorie = String(charge.categorie ?? categorieDe(ref));
      if (v3.estRefDerniere(ref)) {
        const der = dernieres.find((r) => r.option.ref.toUpperCase() === ref.toUpperCase());
        if (der) {
          const fois = v3.demandeDepuisFormulaire({ ref, quantite: charge.quantite }).quantite;
          for (const a of der.articles) ajouterArticle(panier.articles, { ...a, quantite: a.quantite * fois });
          await sauverPanierSession(supabase, session, panier, maintenant);
        }
        const e = await listePlats(v3.CATEGORIE_DERNIERES, der ? `✓ ${tutoiement ? "Ta" : "Votre"} commande (${der.option.titre}) est dans le panier` : null);
        return e ? repondre(e) : menuEcran();
      }
      if (v3.ajoutDirect(menu, ref, ventes)) {
        const demande = v3.demandeDepuisFormulaire({ ref, quantite: charge.quantite });
        const r = construireArticle(menu, demande);
        if (!("erreur" in r)) {
          ajouterArticle(panier.articles, r.article);
          await sauverPanierSession(supabase, session, panier, maintenant);
          const e = await listePlats(categorie, ajoute(r.article.quantite, r.article.nom));
          return e ? repondre(e) : ecranPanierActuel();
        }
        const e = await listePlats(categorie);
        return e ? repondre({ ...e, data: { ...e.data, error_message: r.erreur } }) : ecranPanierActuel();
      }
      const fiche = await ficheProduit(ref, categorie);
      if (fiche) return repondre(fiche);
      const indisponible = tutoiement ? "Ce plat n'est plus disponible. Choisis-en un autre." : "Ce plat n'est plus disponible. Choisissez-en un autre.";
      const liste = await listePlats(categorie);
      return liste ? repondre({ ...liste, data: { ...liste.data, error_message: indisponible } }) : ecranPanierActuel();
    }
    case "ajouter": {
      const demande = v3.demandeDepuisFormulaire(charge);
      const categorie = String(charge.categorie ?? categorieDe(demande.ref));
      const r = construireArticle(menu, demande);
      if ("erreur" in r) {
        const e = await ficheProduit(demande.ref, categorie, { erreur: r.erreur });
        return e ? repondre(e) : ecranPanierActuel();
      }
      ajouterArticle(panier.articles, r.article);
      const permis = new Set(v3.extrasPour(menu, demande.ref, ventes).map((p) => p.ref.toUpperCase()));
      const extrasAjoutes: string[] = [];
      for (const ref of demande.extras.filter((e) => permis.has(e.toUpperCase()))) {
        const a = articleParDefaut(menu, ref);
        if (!a) continue;
        ajouterArticle(panier.articles, { ...a, vente: "menu" });
        extrasAjoutes.push(a.nom);
      }
      await sauverPanierSession(supabase, session, panier, maintenant);
      const e = await ficheProduit(demande.ref, categorie, { message: `${ajoute(r.article.quantite, r.article.nom)}${extrasAjoutes.length ? ` + ${extrasAjoutes.join(", ")}` : ""}. ${tutoiement ? "Reviens" : "Revenez"} en arrière pour ajouter d'autres plats.` });
      return e ? repondre(e) : ecranPanierActuel();
    }
    case "quantite": {
      const change = v3.changerQuantite(panier, charge.ligne, charge.nouvelle_quantite);
      if (!change) return ecranPanierActuel(charge.ligne || charge.nouvelle_quantite ? (tutoiement ? "Choisis un article et sa nouvelle quantité." : "Choisissez un article et sa nouvelle quantité.") : null);
      panier = change.panier;
      await sauverPanierSession(supabase, session, panier, maintenant);
      return ecranPanierActuel(change.quantite === 0 ? `✓ ${change.nom} retiré du panier` : `✓ ${change.nom} : quantité ${change.quantite}`);
    }
    case "panier":
    default:
      return ecranPanierActuel();
  }
}

// --- Aperçu Meta du Flow (lien web, 30 jours) -----------------------------------

// GET /{flow-id}?fields=preview.invalidate(true) : lien d'aperçu interactif
// régénéré (doc Meta « Flows API », preview_url valable 30 jours). Jeton en
// en-tête seulement ; le lien lui-même ne contient aucun secret.
export async function apercuFlow(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string, deps: DepsGraph = {}): Promise<{ url: string; expire_le: string | null; flow_id: string }> {
  const { data } = await supabase.from("restaurant_flows").select("flow_id, flow_brouillon_id").eq("gestionnaire_id", gestionnaireId).eq("channel_account_id", channelAccountId).maybeSingle();
  const l = data as { flow_id: string | null; flow_brouillon_id: string | null } | null;
  const flowId = l?.flow_id ?? l?.flow_brouillon_id ?? null;
  if (!flowId) throw new ErreurFlow("Aucun menu WhatsApp publié pour ce numéro.");
  deps = await depsDuCompte(supabase, channelAccountId, deps);
  if (!deps.jeton && !jetonMetaDisponible()) throw new ErreurFlow("Le menu WhatsApp n'est pas encore disponible : la configuration Meta d'AkilAI est en cours.");
  const r = await lireGraph(flowId, "preview.invalidate(true)", deps);
  const p = (r.preview ?? {}) as { preview_url?: string; expires_at?: string };
  if (!p.preview_url || !/^https:\/\//.test(p.preview_url)) throw new ErreurFlow("Meta n'a pas renvoyé de lien d'aperçu.");
  return { url: p.preview_url, expire_le: p.expires_at ?? null, flow_id: flowId };
}
