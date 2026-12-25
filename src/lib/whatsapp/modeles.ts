import type { SupabaseClient } from "@supabase/supabase-js";
import { enTeteBasic, identifiantsPrincipaux, lireAuthTokenSousCompte, type LecteurJetonSousCompte } from "./sous-comptes";
import { COMPTE_PRINCIPAL, type CompteTwilio } from "./twilio";
import {
  aBoutonDesinscription,
  categorieEffective,
  corpsNumerote,
  ID_BOUTON_DESINSCRIPTION,
  LIBELLE_CATEGORIE,
  MODELES_DE_DEPART,
  nettoyerValeurVariable,
  remplirCorps,
  variablesDuCorps,
  variablesTwilio,
  type Bouton,
  type Categorie,
  type DefinitionModele,
  type StatutModele,
  type VariableModele,
} from "./modeles-commun";

export {
  categorieEffective,
  corpsNumerote,
  LIBELLE_CATEGORIE,
  MODELES_DE_DEPART,
  nettoyerValeurVariable,
  remplirCorps,
  variablesDuCorps,
  variablesTwilio,
};
export type { Bouton, Categorie, DefinitionModele, StatutModele, VariableModele };

// ============================================================================
// Modèles de messages WhatsApp (Twilio Content API + approbation Meta).
//
// - Chaque modèle appartient à un numéro (channel_accounts) : il est créé
//   dans le sous-compte Twilio du client, donc approuvé pour son WABA. Le
//   modèle de notification d'AkilAI est créé sur le compte principal.
// - L'API Content (content.twilio.com) n'a pas de chemin /Accounts/{sid} :
//   c'est l'identifiant d'authentification qui désigne le compte. Pour un
//   sous-compte : SID du sous-compte + son jeton, lu à la demande avec les
//   identifiants principaux (lireAuthTokenSousCompte, 5 min en mémoire,
//   jamais stocké ni journalisé).
// - Variables : le client écrit des noms lisibles ({{prenom}}) ; WhatsApp
//   exige hors fenêtre des variables numérotées et consécutives, donc le
//   corps est converti en {{1}}, {{2}}… à l'envoi à Twilio, dans l'ordre de
//   première apparition (même ordre que la colonne variables).
// - Statut : pas de webhook d'approbation documenté côté Twilio, le job de
//   reprise relit les demandes en cours (toutes les 10 min) et les modèles
//   approuvés (toutes les 6 h : pause, désactivation, recatégorisation).
// ============================================================================

const URL_CONTENT = "https://content.twilio.com/v1";
const MOTIF_VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;
const MOTIF_NOM_VARIABLE = /^[a-z][a-z0-9_]{0,29}$/;

export type Modele = DefinitionModele & {
  id: string;
  gestionnaire_id: string;
  channel_account_id: string;
  origine: "client" | "depart" | "interne";
  categorie_meta: Categorie | null;
  twilio_content_sid: string | null;
  statut: StatutModele;
  motif_refus: string | null;
  erreur: string | null;
  soumis_le: string | null;
  approuve_le: string | null;
  statut_le: string | null;
  derniere_verification_le: string | null;
  created_at: string;
};

export const COLONNES_MODELE =
  "id, gestionnaire_id, channel_account_id, nom, langue, categorie, categorie_meta, corps, variables, entete, pied, boutons, origine, twilio_content_sid, statut, motif_refus, erreur, soumis_le, approuve_le, statut_le, derniere_verification_le, created_at";

export const CATEGORIE_TWILIO: Record<Categorie, string> = {
  utilitaire: "UTILITY",
  marketing: "MARKETING",
  authentification: "AUTHENTICATION",
};

export class ErreurModele extends Error {
  constructor(message: string, public statut = 400) {
    super(message);
    this.name = "ErreurModele";
  }
}

// ---------------------------------------------------------------------------
// Variables et validation
// ---------------------------------------------------------------------------

function texteOptionnel(v: unknown, max: number, champ: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") throw new ErreurModele(`${champ} invalide.`);
  const t = v.trim();
  if (!t) return null;
  if (t.length > max) throw new ErreurModele(`${champ} : ${max} caractères au plus.`);
  if (/\{\{/.test(t)) throw new ErreurModele(`${champ} : les variables ne sont acceptées que dans le texte du message.`);
  return t;
}

// Vérifie un modèle saisi par le client (règles Twilio et Meta connues) et
// renvoie sa forme propre. Lève ErreurModele avec un message en français.
export function validerDefinition(entree: Record<string, unknown>): DefinitionModele {
  const nom = typeof entree.nom === "string" ? entree.nom.trim() : "";
  if (!/^[a-z0-9_]{1,100}$/.test(nom)) {
    throw new ErreurModele("Nom du modèle : lettres minuscules sans accent, chiffres et « _ » seulement (100 caractères au plus).");
  }
  const langue = entree.langue === "en" ? "en" : entree.langue === "fr" || entree.langue === undefined ? "fr" : null;
  if (!langue) throw new ErreurModele("Langue non prise en charge par Meta : français ou anglais.");
  const categorie = entree.categorie;
  if (categorie !== "utilitaire" && categorie !== "marketing") {
    // Authentification : codes à usage unique seulement, hors de notre usage.
    throw new ErreurModele("Catégorie : utilitaire ou marketing.");
  }

  const corps = typeof entree.corps === "string" ? entree.corps.trim() : "";
  if (!corps) throw new ErreurModele("Le texte du message est vide.");
  const boutonsBruts = Array.isArray(entree.boutons) ? entree.boutons : [];
  const maxCorps = boutonsBruts.length > 0 ? 640 : 1024;
  if (corps.length > maxCorps) throw new ErreurModele(`Texte du message : ${maxCorps} caractères au plus.`);

  // Variables : noms simples, au moins un mot entre deux variables, jamais
  // au tout début ni à la toute fin (refus de Meta sinon).
  const occurrences = [...corps.matchAll(MOTIF_VARIABLE)];
  for (const m of occurrences) {
    if (!MOTIF_NOM_VARIABLE.test(m[1])) {
      throw new ErreurModele(`Variable « ${m[1] || "vide"} » : lettres minuscules, chiffres et « _ », en commençant par une lettre (ex. {{prenom}}).`);
    }
  }
  if (/\{\{|\}\}/.test(corps.replace(MOTIF_VARIABLE, ""))) {
    throw new ErreurModele("Accolades mal fermées : écrivez les variables ainsi : {{prenom}}.");
  }
  if (occurrences.length > 0) {
    if (corps.replace(/[\s.,;:!?]+$/, "").endsWith("}}") || /^\s*\{\{/.test(corps)) {
      throw new ErreurModele("Le message ne peut pas commencer ni finir par une variable : ajoutez quelques mots avant ou après.");
    }
    for (let i = 1; i < occurrences.length; i++) {
      const precedente = occurrences[i - 1];
      const entre = corps.slice((precedente.index ?? 0) + precedente[0].length, occurrences[i].index ?? 0);
      if (!/[\p{L}\p{N}]/u.test(entre)) {
        throw new ErreurModele("Deux variables ne peuvent pas se suivre : mettez au moins un mot entre elles.");
      }
    }
  }
  const noms = variablesDuCorps(corps);
  if (noms.length > 10) throw new ErreurModele("10 variables au plus.");
  const motsHorsVariables = corps.replace(MOTIF_VARIABLE, " ").split(/\s+/).filter(Boolean).length;
  if (noms.length > 0 && motsHorsVariables < noms.length * 2 + 1) {
    throw new ErreurModele("Trop de variables pour la longueur du texte : Meta refuse ce type de modèle.");
  }

  const exemplesBruts = Array.isArray(entree.variables) ? (entree.variables as unknown[]) : [];
  const variables: VariableModele[] = noms.map((n) => {
    const trouve = exemplesBruts.find(
      (v): v is { nom: string; exemple: unknown } =>
        !!v && typeof v === "object" && (v as { nom?: unknown }).nom === n
    );
    const exemple = nettoyerValeurVariable(trouve?.exemple, 100);
    if (!exemple) throw new ErreurModele(`Donnez un exemple pour la variable {{${n}}} (Meta l'exige pour l'examen).`);
    return { nom: n, exemple };
  });

  const entete = texteOptionnel(entree.entete, 60, "En-tête");
  const pied = texteOptionnel(entree.pied, 60, "Pied de message");

  if (boutonsBruts.length > 3) throw new ErreurModele("3 boutons au plus.");
  const boutons: Bouton[] = boutonsBruts.map((b) => {
    const bouton = (b ?? {}) as { type?: unknown; titre?: unknown; url?: unknown };
    const titre = typeof bouton.titre === "string" ? bouton.titre.trim() : "";
    if (!titre || titre.length > 20) throw new ErreurModele("Texte de bouton : 1 à 20 caractères.");
    if (bouton.type === "reponse_rapide") return { type: "reponse_rapide", titre };
    if (bouton.type === "url") {
      const url = typeof bouton.url === "string" ? bouton.url.trim() : "";
      let valide = false;
      try {
        valide = new URL(url).protocol === "https:" && url.length <= 2000;
      } catch {
        valide = false;
      }
      if (!valide || url.includes("{{")) throw new ErreurModele("Lien du bouton : une adresse https:// complète, sans variable.");
      return { type: "url", titre, url };
    }
    throw new ErreurModele("Type de bouton inconnu.");
  });
  if (boutons.filter((b) => b.type === "url").length > 2) throw new ErreurModele("2 boutons lien au plus.");

  return { nom, langue, categorie, corps, variables, entete, pied, boutons };
}

// Corps Twilio (types de contenu) d'un modèle.
// - texte seul → twilio/text ;
// - réponses rapides seules → twilio/quick-reply ;
// - au moins un lien → twilio/call-to-action ;
// - en-tête ou pied de message → whatsapp/card.
export function contenuTwilio(def: DefinitionModele) {
  const corps = corpsNumerote(def.corps);
  const variables: Record<string, string> = {};
  def.variables.forEach((v, i) => {
    variables[String(i + 1)] = v.exemple;
  });
  const actions = def.boutons.map((b) =>
    b.type === "url"
      ? { type: "URL", title: b.titre, url: b.url }
      : {
          type: "QUICK_REPLY",
          title: b.titre,
          id: aBoutonDesinscription([b])
            ? ID_BOUTON_DESINSCRIPTION
            : b.titre
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .slice(0, 100) || "reponse",
        }
  );
  const mixte = def.boutons.some((b) => b.type === "url") && def.boutons.some((b) => b.type === "reponse_rapide");

  let types: Record<string, unknown>;
  // Liens et réponses rapides mélangés : seul whatsapp/card accepte les deux.
  if (def.entete || def.pied || mixte) {
    types = {
      "whatsapp/card": {
        body: corps,
        ...(def.entete ? { header_text: def.entete } : {}),
        ...(def.pied ? { footer: def.pied } : {}),
        ...(actions.length ? { actions } : {}),
      },
    };
  } else if (def.boutons.some((b) => b.type === "url")) {
    types = { "twilio/call-to-action": { body: corps, actions } };
  } else if (def.boutons.length > 0) {
    types = {
      "twilio/quick-reply": {
        body: corps,
        actions: actions.map((a) => ({ title: a.title, id: (a as { id: string }).id })),
      },
    };
  } else {
    types = { "twilio/text": { body: corps } };
  }
  return { friendly_name: def.nom, language: def.langue, variables, types };
}

// ---------------------------------------------------------------------------
// Appels à l'API Content
// ---------------------------------------------------------------------------

export type DependancesContent = {
  fetch?: typeof fetch;
  lireJeton?: LecteurJetonSousCompte;
};

export class ErreurContentTwilio extends Error {
  constructor(message: string, public statutHttp: number, public code?: number) {
    super(message);
    this.name = "ErreurContentTwilio";
  }
}

async function identifiantsCompte(compte: CompteTwilio, deps: DependancesContent) {
  if (compte.type === "principal") {
    const { accountSid, authToken } = identifiantsPrincipaux();
    return enTeteBasic(accountSid, authToken);
  }
  const jeton = await (deps.lireJeton ?? lireAuthTokenSousCompte)(compte.accountSid);
  return enTeteBasic(compte.accountSid, jeton);
}

async function appelContent(
  compte: CompteTwilio,
  chemin: string,
  init: { method: string; corps?: unknown },
  deps: DependancesContent
): Promise<Record<string, unknown>> {
  const autorisation = await identifiantsCompte(compte, deps);
  const reponse = await (deps.fetch ?? fetch)(`${URL_CONTENT}${chemin}`, {
    method: init.method,
    headers: {
      Authorization: autorisation,
      ...(init.corps !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(init.corps !== undefined ? { body: JSON.stringify(init.corps) } : {}),
    cache: "no-store",
  });
  if (reponse.status === 204) return {};
  const json = (await reponse.json().catch(() => ({}))) as Record<string, unknown>;
  if (!reponse.ok) {
    const message = typeof json.message === "string" ? json.message : `HTTP ${reponse.status}`;
    throw new ErreurContentTwilio(message.slice(0, 300), reponse.status, typeof json.code === "number" ? json.code : undefined);
  }
  return json;
}

// Création d'un contenu Twilio quelconque (ex. « twilio/location » pour une
// carte de localisation envoyée dans la fenêtre de 24 h, sans approbation).
export async function creerContenuBrut(compte: CompteTwilio, corps: Record<string, unknown>, deps: DependancesContent = {}) {
  const json = await appelContent(compte, "/Content", { method: "POST", corps }, deps);
  const sid = typeof json.sid === "string" ? json.sid : "";
  if (!/^HX[0-9a-f]{32}$/.test(sid)) throw new ErreurContentTwilio("Réponse Twilio sans identifiant de contenu.", 502);
  return sid;
}

export async function creerContenuTwilio(compte: CompteTwilio, def: DefinitionModele, deps: DependancesContent = {}) {
  const json = await appelContent(compte, "/Content", { method: "POST", corps: contenuTwilio(def) }, deps);
  const sid = typeof json.sid === "string" ? json.sid : "";
  if (!/^HX[0-9a-f]{32}$/.test(sid)) throw new ErreurContentTwilio("Réponse Twilio sans identifiant de contenu.", 502);
  return sid;
}

export async function demanderApprobationWhatsApp(
  compte: CompteTwilio,
  contentSid: string,
  def: Pick<DefinitionModele, "nom" | "categorie">,
  deps: DependancesContent = {}
) {
  return appelContent(
    compte,
    `/Content/${contentSid}/ApprovalRequests/whatsapp`,
    { method: "POST", corps: { name: def.nom, category: CATEGORIE_TWILIO[def.categorie] } },
    deps
  );
}

export type EtatApprobation = {
  statut: StatutModele;
  statutTwilio: string;
  motifRefus: string | null;
  categorie: Categorie | null;
};

const STATUTS_TWILIO: Record<string, StatutModele> = {
  unsubmitted: "brouillon",
  received: "soumis",
  pending: "en_attente",
  approved: "approuve",
  rejected: "refuse",
  paused: "en_pause",
  disabled: "desactive",
};

const CATEGORIES_DEPUIS_TWILIO: Record<string, Categorie> = {
  UTILITY: "utilitaire",
  MARKETING: "marketing",
  AUTHENTICATION: "authentification",
};

// Lit l'objet « whatsapp » de la réponse ApprovalRequests.
export function etatDepuisApprobation(json: Record<string, unknown>): EtatApprobation | null {
  const wa = (json.whatsapp ?? json.WhatsApp) as Record<string, unknown> | undefined;
  if (!wa || typeof wa !== "object") return null;
  const statutTwilio = String(wa.status ?? "").toLowerCase();
  const statut = STATUTS_TWILIO[statutTwilio];
  if (!statut) return null;
  const motif = typeof wa.rejection_reason === "string" && wa.rejection_reason.trim() ? wa.rejection_reason.trim() : null;
  const categorie = CATEGORIES_DEPUIS_TWILIO[String(wa.category ?? "").toUpperCase()] ?? null;
  return { statut, statutTwilio, motifRefus: motif, categorie };
}

export async function lireApprobation(compte: CompteTwilio, contentSid: string, deps: DependancesContent = {}) {
  const json = await appelContent(compte, `/Content/${contentSid}/ApprovalRequests`, { method: "GET" }, deps);
  return etatDepuisApprobation(json);
}

export async function supprimerContenuTwilio(compte: CompteTwilio, contentSid: string, deps: DependancesContent = {}) {
  try {
    await appelContent(compte, `/Content/${contentSid}`, { method: "DELETE" }, deps);
  } catch (erreur) {
    if (erreur instanceof ErreurContentTwilio && erreur.statutHttp === 404) return;
    throw erreur;
  }
}

// ---------------------------------------------------------------------------
// Motifs de refus en mots simples
// ---------------------------------------------------------------------------

const MOTIFS: { motif: RegExp; texte: string }[] = [
  {
    motif: /tag_content_mismatch|category|catégorie|mismatch/i,
    texte: "le contenu ne correspond pas à la catégorie choisie (un message qui fait la promotion d'une offre doit être en Marketing).",
  },
  { motif: /promotional|promotion/i, texte: "Meta y voit un message promotionnel : choisissez la catégorie Marketing ou retirez l'offre." },
  { motif: /invalid_format|format|parameter|variable/i, texte: "le format n'est pas accepté (variables mal placées, trop nombreuses ou exemples manquants)." },
  { motif: /abusive|scam|threat|policy|politique/i, texte: "le texte enfreint les règles de Meta sur le contenu (menace, contenu trompeur ou interdit)." },
  { motif: /duplicate|already exists|existe/i, texte: "un modèle identique existe déjà : changez le nom ou le texte." },
  { motif: /language|langue/i, texte: "la langue du texte ne correspond pas à la langue choisie." },
];

export function motifRefusEnClair(motif: string | null | undefined): string {
  const brut = (motif ?? "").trim();
  if (!brut || brut.toUpperCase() === "NONE") return "Meta n'a pas donné de motif précis. Relisez le texte (catégorie, variables, ton) puis créez un nouveau modèle.";
  const connu = MOTIFS.find((m) => m.motif.test(brut));
  return connu ? `Motif : ${connu.texte}` : `Motif donné par Meta : ${brut.slice(0, 300)}`;
}

// ---------------------------------------------------------------------------
// Compte Twilio d'un numéro
// ---------------------------------------------------------------------------

export type CompteNumero = {
  id: string;
  gestionnaire_id: string;
  canal: string;
  numero_e164: string | null;
  statut: string;
  numero_interne: boolean | null;
  twilio_sous_compte_sid: string | null;
};

export const COLONNES_COMPTE_NUMERO = "id, gestionnaire_id, canal, numero_e164, statut, numero_interne, twilio_sous_compte_sid";

// Le numéro d'AkilAI est sur le compte principal ; un numéro client DOIT
// avoir son sous-compte (règle 6 : jamais de modèle client sur le principal).
export function compteTwilioDuNumero(compte: CompteNumero): CompteTwilio {
  if (compte.numero_interne) return COMPTE_PRINCIPAL;
  if (!compte.twilio_sous_compte_sid) {
    throw new ErreurModele("Ce numéro n'a pas encore de compte WhatsApp prêt : terminez sa connexion avant de créer des modèles.", 409);
  }
  return { type: "sous_compte", accountSid: compte.twilio_sous_compte_sid };
}

// ---------------------------------------------------------------------------
// Création, soumission, suppression (actions du dashboard)
// ---------------------------------------------------------------------------

async function lireCompteNumero(supabase: SupabaseClient, gestionnaireId: string, channelAccountId: string) {
  const { data, error } = await supabase
    .from("channel_accounts")
    .select(COLONNES_COMPTE_NUMERO)
    .eq("id", channelAccountId)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("canal", "whatsapp")
    .maybeSingle();
  if (error) throw new ErreurModele("Lecture du numéro impossible.", 500);
  if (!data) throw new ErreurModele("Numéro introuvable.", 404);
  return data as CompteNumero;
}

export type ResultatSoumission = { id: string; statut: StatutModele; erreur: string | null };

// Crée le modèle chez Twilio puis demande l'approbation de Meta.
// Enregistré d'abord en brouillon : une erreur Twilio laisse une ligne
// « erreur » visible (avec le message) que le client peut supprimer.
export async function creerEtSoumettreModele(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; channelAccountId: string; definition: Record<string, unknown>; origine?: "client" | "depart" | "interne" },
  deps: DependancesContent & { maintenant?: () => Date } = {}
): Promise<ResultatSoumission> {
  const def = validerDefinition(demande.definition);
  const compteNumero = await lireCompteNumero(supabase, demande.gestionnaireId, demande.channelAccountId);
  if (compteNumero.numero_interne && demande.origine !== "interne") throw new ErreurModele("Numéro introuvable.", 404);
  if (compteNumero.statut === "deconnecte") throw new ErreurModele("Ce numéro est déconnecté.", 409);
  const compte = compteTwilioDuNumero(compteNumero);
  const maintenant = (deps.maintenant ?? (() => new Date()))().toISOString();

  const { data: ligne, error } = await supabase
    .from("modeles_whatsapp")
    .insert({
      gestionnaire_id: demande.gestionnaireId,
      channel_account_id: compteNumero.id,
      ...def,
      origine: demande.origine ?? "client",
      statut: "brouillon",
      statut_le: maintenant,
    })
    .select("id")
    .single();
  if (error?.code === "23505") throw new ErreurModele("Un modèle porte déjà ce nom dans cette langue pour ce numéro.", 409);
  if (error || !ligne) throw new ErreurModele("Enregistrement du modèle impossible.", 500);
  const id = (ligne as { id: string }).id;
  return soumettreModeleEnregistre(supabase, id, def, compte, deps);
}

export async function soumettreModeleEnregistre(
  supabase: SupabaseClient,
  id: string,
  def: DefinitionModele,
  compte: CompteTwilio,
  deps: DependancesContent & { maintenant?: () => Date } = {},
  contentSidExistant: string | null = null
): Promise<ResultatSoumission> {
  const maintenant = (deps.maintenant ?? (() => new Date()))().toISOString();
  let contentSid = contentSidExistant;
  try {
    if (!contentSid) {
      contentSid = await creerContenuTwilio(compte, def, deps);
      await supabase.from("modeles_whatsapp").update({ twilio_content_sid: contentSid, updated_at: maintenant }).eq("id", id);
    }
    const reponse = await demanderApprobationWhatsApp(compte, contentSid, def, deps);
    const etat = etatDepuisApprobation(reponse);
    const statut: StatutModele = etat && etat.statut !== "brouillon" ? etat.statut : "soumis";
    await supabase
      .from("modeles_whatsapp")
      .update({
        statut,
        erreur: null,
        motif_refus: etat?.motifRefus ?? null,
        soumis_le: maintenant,
        statut_le: maintenant,
        derniere_verification_le: maintenant,
        updated_at: maintenant,
      })
      .eq("id", id);
    console.info("[modeles] Modèle soumis à Meta", { modele: id, statut });
    return { id, statut, erreur: null };
  } catch (erreur) {
    const message =
      erreur instanceof ErreurContentTwilio
        ? `Twilio a refusé la demande : ${erreur.message}`
        : "La demande n'a pas pu être envoyée à Twilio. Réessayez dans un instant.";
    console.error("[modeles] Soumission impossible", {
      modele: id,
      http: erreur instanceof ErreurContentTwilio ? erreur.statutHttp : undefined,
      code: erreur instanceof ErreurContentTwilio ? erreur.code : (erreur as Error)?.name,
    });
    await supabase
      .from("modeles_whatsapp")
      .update({ statut: "erreur", erreur: message.slice(0, 500), statut_le: maintenant, updated_at: maintenant })
      .eq("id", id);
    return { id, statut: "erreur", erreur: message };
  }
}

// Nouvel essai pour un modèle resté en erreur (même contenu).
export async function resoumettreModele(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; modeleId: string },
  deps: DependancesContent & { maintenant?: () => Date } = {}
) {
  const modele = await lireModeleDuGestionnaire(supabase, demande.gestionnaireId, demande.modeleId);
  if (modele.statut !== "erreur" && modele.statut !== "brouillon") throw new ErreurModele("Ce modèle a déjà été soumis.", 409);
  const compteNumero = await lireCompteNumero(supabase, demande.gestionnaireId, modele.channel_account_id);
  return soumettreModeleEnregistre(supabase, modele.id, modele, compteTwilioDuNumero(compteNumero), deps, modele.twilio_content_sid);
}

export async function lireModeleDuGestionnaire(supabase: SupabaseClient, gestionnaireId: string, modeleId: string) {
  const { data, error } = await supabase
    .from("modeles_whatsapp")
    .select(COLONNES_MODELE)
    .eq("id", modeleId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (error) throw new ErreurModele("Lecture du modèle impossible.", 500);
  if (!data) throw new ErreurModele("Modèle introuvable.", 404);
  return data as Modele;
}

// Supprime le modèle chez Twilio (le contenu seulement, pas dans le WABA)
// puis dans AkilAI. Les messages déjà envoyés restent dans l'historique.
export async function supprimerModele(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; modeleId: string },
  deps: DependancesContent = {}
) {
  const modele = await lireModeleDuGestionnaire(supabase, demande.gestionnaireId, demande.modeleId);
  if (modele.origine === "interne") throw new ErreurModele("Modèle introuvable.", 404);
  // Refus si une campagne en préparation ou en cours, ou un rappel de
  // rendez-vous actif, s'en sert encore.
  const [{ count: campagnes }, { count: rappels }] = await Promise.all([
    supabase
      .from("campagnes")
      .select("id", { count: "exact", head: true })
      .eq("gestionnaire_id", demande.gestionnaireId)
      .eq("modele_id", modele.id)
      .in("statut", ["brouillon", "programmee", "en_cours", "en_pause"]),
    supabase
      .from("messages_automatiques")
      .select("id", { count: "exact", head: true })
      .eq("gestionnaire_id", demande.gestionnaireId)
      .eq("modele_id", modele.id)
      .eq("actif", true),
  ]);
  if ((campagnes ?? 0) > 0) throw new ErreurModele("Ce modèle est utilisé par une campagne en préparation ou en cours : il ne peut pas être supprimé.", 409);
  if ((rappels ?? 0) > 0) throw new ErreurModele("Ce modèle est utilisé par les rappels de rendez-vous : choisissez-en un autre ou désactivez les rappels avant de le supprimer.", 409);
  if (modele.twilio_content_sid) {
    const { data: compteNumero } = await supabase
      .from("channel_accounts")
      .select(COLONNES_COMPTE_NUMERO)
      .eq("id", modele.channel_account_id)
      .maybeSingle();
    if (compteNumero && (compteNumero as CompteNumero).twilio_sous_compte_sid) {
      try {
        await supprimerContenuTwilio(compteTwilioDuNumero(compteNumero as CompteNumero), modele.twilio_content_sid, deps);
      } catch (erreur) {
        console.error("[modeles] Suppression Twilio impossible", {
          modele: modele.id,
          http: erreur instanceof ErreurContentTwilio ? erreur.statutHttp : undefined,
        });
        throw new ErreurModele("Twilio n'a pas pu supprimer ce modèle. Réessayez dans un instant.", 502);
      }
    }
  }
  const { error } = await supabase
    .from("modeles_whatsapp")
    .delete()
    .eq("id", modele.id)
    .eq("gestionnaire_id", demande.gestionnaireId);
  if (error) throw new ErreurModele("Suppression impossible.", 500);
}

// ---------------------------------------------------------------------------
// Suivi des statuts (job de reprise)
// ---------------------------------------------------------------------------

const INTERVALLE_EN_COURS_MS = 10 * 60 * 1000;
const INTERVALLE_APPROUVE_MS = 6 * 60 * 60 * 1000;
const LOT_SUIVI = 20;

export function verificationModeleDue(
  modele: Pick<Modele, "statut" | "derniere_verification_le">,
  maintenant: Date = new Date()
) {
  const intervalle =
    modele.statut === "soumis" || modele.statut === "en_attente"
      ? INTERVALLE_EN_COURS_MS
      : modele.statut === "approuve" || modele.statut === "en_pause"
        ? INTERVALLE_APPROUVE_MS
        : null;
  if (intervalle === null) return false;
  if (!modele.derniere_verification_le) return true;
  return maintenant.getTime() - new Date(modele.derniere_verification_le).getTime() >= intervalle;
}

export type Notification = { type: "modele_approuve" | "modele_refuse" | "modele_en_pause"; titre: string; message: string };

// Notification à créer pour un changement de statut (null si rien à dire).
export function notificationChangement(
  modele: Pick<Modele, "nom" | "categorie" | "statut" | "origine">,
  etat: EtatApprobation
): Notification | null {
  if (etat.statut === modele.statut || modele.origine === "interne") return null;
  const nom = `« ${modele.nom} »`;
  if (etat.statut === "approuve" && modele.statut !== "en_pause") {
    const recategorise = etat.categorie && etat.categorie !== modele.categorie;
    return {
      type: "modele_approuve",
      titre: "Modèle de message approuvé",
      message: recategorise
        ? `Meta a approuvé le modèle ${nom} mais l'a classé en ${LIBELLE_CATEGORIE[etat.categorie!]}. ${
            etat.categorie === "marketing"
              ? "Il ne pourra être envoyé qu'aux contacts qui ont donné leur accord."
              : ""
          }`.trim()
        : `Meta a approuvé le modèle ${nom}. Vous pouvez l'envoyer depuis la boîte de réception.`,
    };
  }
  if (etat.statut === "approuve" && modele.statut === "en_pause") {
    return { type: "modele_approuve", titre: "Modèle de message réactivé", message: `Le modèle ${nom} peut de nouveau être envoyé.` };
  }
  if (etat.statut === "refuse") {
    return { type: "modele_refuse", titre: "Modèle de message refusé", message: `Meta a refusé le modèle ${nom}. ${motifRefusEnClair(etat.motifRefus)}` };
  }
  if (etat.statut === "en_pause" || etat.statut === "desactive") {
    return {
      type: "modele_en_pause",
      titre: etat.statut === "en_pause" ? "Modèle de message en pause" : "Modèle de message désactivé",
      message:
        etat.statut === "en_pause"
          ? `Meta a mis le modèle ${nom} en pause : trop de destinataires l'ont signalé ou bloqué. Il ne peut pas être envoyé pendant quelques heures.`
          : `Meta a désactivé le modèle ${nom} après plusieurs mises en pause. Créez-en un nouveau, plus utile pour vos contacts.`,
    };
  }
  return null;
}

// Relit le statut d'un modèle chez Twilio, met la ligne à jour et notifie le
// client en cas de changement (approuvé, refusé, en pause). Utilisée par le
// suivi périodique et, plus souvent, par les campagnes en cours.
export async function verifierUnModele(
  supabase: SupabaseClient,
  modele: Modele,
  compteNumero: CompteNumero | null,
  maintenant: Date,
  deps: DependancesContent = {}
): Promise<{ verifie: boolean; changement: boolean; statut: StatutModele }> {
  const date = maintenant.toISOString();
  let etat: EtatApprobation | null = null;
  try {
    if (!compteNumero) throw new ErreurModele("Numéro introuvable.");
    etat = await lireApprobation(compteTwilioDuNumero(compteNumero), modele.twilio_content_sid!, deps);
  } catch (erreur) {
    console.error("[modeles] Lecture du statut impossible", {
      modele: modele.id,
      http: erreur instanceof ErreurContentTwilio ? erreur.statutHttp : undefined,
      erreur: (erreur as Error)?.name,
    });
    await supabase.from("modeles_whatsapp").update({ derniere_verification_le: date }).eq("id", modele.id);
    return { verifie: false, changement: false, statut: modele.statut };
  }
  if (!etat || etat.statut === "brouillon") {
    await supabase.from("modeles_whatsapp").update({ derniere_verification_le: date }).eq("id", modele.id);
    return { verifie: true, changement: false, statut: modele.statut };
  }

  const categorieMeta = etat.categorie && etat.categorie !== modele.categorie ? etat.categorie : modele.categorie_meta;
  const change = etat.statut !== modele.statut || categorieMeta !== modele.categorie_meta;
  await supabase
    .from("modeles_whatsapp")
    .update({
      derniere_verification_le: date,
      ...(change
        ? {
            statut: etat.statut,
            categorie_meta: categorieMeta,
            motif_refus: etat.statut === "refuse" ? etat.motifRefus : null,
            statut_le: date,
            updated_at: date,
            ...(etat.statut === "approuve" && !modele.approuve_le ? { approuve_le: date } : {}),
          }
        : {}),
    })
    .eq("id", modele.id);
  if (!change) return { verifie: true, changement: false, statut: modele.statut };
  console.info("[modeles] Statut du modèle changé", { modele: modele.id, avant: modele.statut, apres: etat.statut });

  const notification = notificationChangement(modele, etat);
  if (notification) {
    const { error: erreurNotif } = await supabase.from("notifications").insert({
      gestionnaire_id: modele.gestionnaire_id,
      ...notification,
      lien: "/dashboard/modeles",
    });
    if (erreurNotif) console.error("[modeles] Notification non créée", { modele: modele.id, code: erreurNotif.code });
  }
  return { verifie: true, changement: true, statut: etat.statut };
}

export async function suivreModeles(
  supabase: SupabaseClient,
  deps: DependancesContent & { maintenant?: () => Date } = {}
): Promise<{ verifies: number; changements: number }> {
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  const { data, error } = await supabase
    .from("modeles_whatsapp")
    .select(COLONNES_MODELE)
    .in("statut", ["soumis", "en_attente", "approuve", "en_pause"])
    .not("twilio_content_sid", "is", null)
    .order("derniere_verification_le", { ascending: true, nullsFirst: true })
    .limit(LOT_SUIVI * 3);
  if (error) throw new Error(`Lecture des modèles impossible (${error.code ?? "?"})`);

  const aVerifier = ((data ?? []) as Modele[]).filter((m) => verificationModeleDue(m, maintenant)).slice(0, LOT_SUIVI);
  if (aVerifier.length === 0) return { verifies: 0, changements: 0 };

  const idsComptes = [...new Set(aVerifier.map((m) => m.channel_account_id))];
  const { data: comptes } = await supabase.from("channel_accounts").select(COLONNES_COMPTE_NUMERO).in("id", idsComptes);
  const parId = new Map(((comptes ?? []) as CompteNumero[]).map((c) => [c.id, c]));

  let verifies = 0;
  let changements = 0;
  for (const modele of aVerifier) {
    const r = await verifierUnModele(supabase, modele, parId.get(modele.channel_account_id) ?? null, maintenant, deps);
    if (r.verifie) verifies++;
    if (r.changement) changements++;
  }
  return { verifies, changements };
}

// ---------------------------------------------------------------------------
// Modèle de notification d'AkilAI (numéro interne, compte principal)
// ---------------------------------------------------------------------------

// Écart avec le texte demandé : Meta refuse un modèle qui se termine par une
// variable (d'où la courte phrase finale) et deux variables séparées par la
// seule ponctuation (d'où « Son message : » entre {{canal}} et {{extrait}}).
export const MODELE_NOTIFICATION_EQUIPE: DefinitionModele = {
  nom: "akilai_transfert_equipe",
  langue: "fr",
  categorie: "utilitaire",
  corps:
    "Un client attend une réponse de votre équipe sur {{canal}}. Son message : {{extrait}}. Ouvrir la conversation : {{lien}} (message automatique AkilAI).",
  variables: [
    { nom: "canal", exemple: "WhatsApp" },
    { nom: "extrait", exemple: "Bonjour, je voudrais modifier ma commande de demain" },
    { nom: "lien", exemple: "https://app.akilai.sn/dashboard/messages?c=4f9c2b1e" },
  ],
  entete: null,
  pied: null,
  boutons: [],
};

// Publication TikTok à confirmer dans l'application (module de publication,
// migration 033) : même numéro, mêmes destinataires que la notification de
// transfert, modèle distinct pour que son texte corresponde à son usage.
export const MODELE_PUBLICATION_A_CONFIRMER: DefinitionModele = {
  nom: "akilai_publication_a_confirmer",
  langue: "fr",
  categorie: "utilitaire",
  corps:
    "Votre publication {{titre}} est prête sur {{reseau}} et attend votre confirmation dans l'application. Voir la publication : {{lien}} (message automatique AkilAI).",
  variables: [
    { nom: "titre", exemple: "Promo de Noël" },
    { nom: "reseau", exemple: "TikTok" },
    { nom: "lien", exemple: "https://app.akilai.sn/dashboard/publication/4f9c2b1e" },
  ],
  entete: null,
  pied: null,
  boutons: [],
};

// Module Restaurant (migration 045) : nouvelle commande, pour les numéros de
// l'équipe déjà configurés pour la notification de transfert.
export const MODELE_NOUVELLE_COMMANDE: DefinitionModele = {
  nom: "akilai_nouvelle_commande",
  langue: "fr",
  categorie: "utilitaire",
  corps:
    "Nouvelle commande {{numero}} chez {{restaurant}}, articles : {{articles}}. Total : {{total}}. Ouvrir l'écran des commandes : {{lien}} (message automatique AkilAI).",
  variables: [
    { nom: "numero", exemple: "#042" },
    { nom: "restaurant", exemple: "Chez Awa" },
    { nom: "articles", exemple: "2 Thiéboudienne, 1 Bissap" },
    { nom: "total", exemple: "7 500 F CFA" },
    { nom: "lien", exemple: "https://app.akilai.sn/dashboard/restaurant/commandes" },
  ],
  entete: null,
  pied: null,
  boutons: [],
};

// Module Restaurant : course envoyée aux livreurs du restaurant (accord de
// chaque livreur enregistré dans les réglages de livraison).
export const MODELE_COURSE_LIVRAISON: DefinitionModele = {
  nom: "akilai_course_livraison",
  langue: "fr",
  categorie: "utilitaire",
  corps:
    "Nouvelle course pour {{restaurant}}, commande {{numero}}. Adresse : {{adresse}}. Itinéraire : {{lien}}. Téléphone du client : {{telephone}}. À encaisser : {{montant}}. Merci (message automatique AkilAI).",
  variables: [
    { nom: "restaurant", exemple: "Chez Awa" },
    { nom: "numero", exemple: "#042" },
    { nom: "adresse", exemple: "Rue 10, Médina, Dakar" },
    { nom: "lien", exemple: "https://www.google.com/maps/search/?api=1&query=14.68,-17.45" },
    { nom: "telephone", exemple: "+221770000000" },
    { nom: "montant", exemple: "7 500 F CFA" },
  ],
  entete: null,
  pied: null,
  boutons: [],
};

// Module Restaurant (migration 059) : allergie ou contrainte alimentaire
// signalée par le client après sa commande, même destinataires que la
// nouvelle commande.
export const MODELE_ALERTE_ALLERGIE: DefinitionModele = {
  nom: "akilai_alerte_allergie",
  langue: "fr",
  categorie: "utilitaire",
  corps:
    // Deux variables ne se suivent jamais sans un mot entre elles (règle Meta,
    // validerDefinition) : « {{restaurant}} : {{allergie}} » était refusé.
    "Allergie signalée après la commande {{numero}} chez {{restaurant}}. Le client indique {{allergie}}. Vérifiez la préparation avant l'envoi : {{lien}} (message automatique AkilAI).",
  variables: [
    { nom: "numero", exemple: "#004" },
    { nom: "restaurant", exemple: "Chez Awa" },
    { nom: "allergie", exemple: "arachides (Pad thaï en contient d'après sa fiche)" },
    { nom: "lien", exemple: "https://app.akilai.sn/dashboard/restaurant/commandes" },
  ],
  entete: null,
  pied: null,
  boutons: [],
};

export const MODELES_INTERNES = [MODELE_NOTIFICATION_EQUIPE, MODELE_PUBLICATION_A_CONFIRMER, MODELE_NOUVELLE_COMMANDE, MODELE_COURSE_LIVRAISON, MODELE_ALERTE_ALLERGIE];

const INTERVALLE_ESSAI_INTERNE_MS = 30 * 60 * 1000;

export async function lireCompteInterne(supabase: SupabaseClient) {
  const { data } = await supabase
    .from("channel_accounts")
    .select(COLONNES_COMPTE_NUMERO)
    .eq("canal", "whatsapp")
    .eq("numero_interne", true)
    .neq("statut", "deconnecte")
    .limit(1)
    .maybeSingle();
  return (data as CompteNumero | null) ?? null;
}

export async function lireModeleInterne(supabase: SupabaseClient, definition: DefinitionModele = MODELE_NOTIFICATION_EQUIPE) {
  const compte = await lireCompteInterne(supabase);
  if (!compte) return { compte: null, modele: null };
  const { data } = await supabase
    .from("modeles_whatsapp")
    .select(COLONNES_MODELE)
    .eq("channel_account_id", compte.id)
    .eq("nom", definition.nom)
    .eq("langue", definition.langue)
    .maybeSingle();
  return { compte, modele: (data as Modele | null) ?? null };
}

// Crée et soumet le modèle de notification d'AkilAI s'il n'existe pas (ou
// réessaie toutes les 30 min s'il est en erreur). Appelée par le job de
// reprise : le serveur seul joint Twilio.
export async function assurerModeleInterne(
  supabase: SupabaseClient,
  deps: DependancesContent & { maintenant?: () => Date } = {},
  definition: DefinitionModele = MODELE_NOTIFICATION_EQUIPE
): Promise<StatutModele | null> {
  const { compte, modele } = await lireModeleInterne(supabase, definition);
  if (!compte) return null;
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  if (!modele) {
    const resultat = await creerEtSoumettreModele(
      supabase,
      {
        gestionnaireId: compte.gestionnaire_id,
        channelAccountId: compte.id,
        definition: definition as unknown as Record<string, unknown>,
        origine: "interne",
      },
      deps
    );
    return resultat.statut;
  }
  if (modele.statut === "erreur" || modele.statut === "brouillon") {
    const depuis = modele.statut_le ? maintenant.getTime() - new Date(modele.statut_le).getTime() : Infinity;
    if (depuis < INTERVALLE_ESSAI_INTERNE_MS) return modele.statut;
    const resultat = await soumettreModeleEnregistre(supabase, modele.id, modele, COMPTE_PRINCIPAL, deps, modele.twilio_content_sid);
    return resultat.statut;
  }
  return modele.statut;
}
