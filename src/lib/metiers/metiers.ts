import type { CodeLangue, CodeSecteur } from "@/lib/entreprise/profil-commun";
import { SECTEURS } from "@/lib/entreprise/profil-commun";
import { MODELES_METIERS, type ModeleMetier, type QuestionFrequente } from "./modeles-metiers";

// ============================================================================
// Assistant pré-configuré par métier : génération de la configuration d'un
// assistant à partir d'un modèle de métier (modeles-metiers.ts), repérage des
// champs à compléter entre crochets, et fusion avec un assistant existant
// (« Appliquer un modèle de métier », jamais sans l'accord du client).
// Module sans dépendance serveur : utilisé par l'interface ET la route
// d'écriture (le serveur régénère toujours la configuration lui-même).
// ============================================================================

export type { ModeleMetier, QuestionFrequente } from "./modeles-metiers";

export type TonMetier = "formel" | "chaleureux";
export const TONS_METIER: { code: TonMetier; libelle: string; aide: string }[] = [
  { code: "formel", libelle: "Formel", aide: "Vouvoiement, phrases sobres." },
  { code: "chaleureux", libelle: "Chaleureux", aide: "Vouvoiement, ton accueillant et souriant." },
];
// Correspondance avec le réglage « ton » existant de l'assistant.
const TON_ASSISTANT: Record<TonMetier, "professionnel" | "amical"> = { formel: "professionnel", chaleureux: "amical" };

export const MAX_QUESTIONS = 30;
export const MAX_QUESTION = 200;
export const MAX_REPONSE = 1000;
export const MAX_SUJETS = 20;

export function libelleMetier(code: string | null | undefined) {
  return SECTEURS.find((s) => s.code === code)?.libelle ?? "Autre";
}

export function modeleMetier(code: string | null | undefined): ModeleMetier {
  return MODELES_METIERS.find((m) => m.code === code) ?? MODELES_METIERS.find((m) => m.code === "autre")!;
}

export function estCodeMetier(v: unknown): v is CodeSecteur {
  return typeof v === "string" && MODELES_METIERS.some((m) => m.code === v);
}

// Métier servi par un module actif du compte (« publication » n'en a pas).
const METIER_DU_MODULE: Record<string, CodeSecteur> = { restaurant: "restauration", commerce: "commerce" };

export function metiersDesModules(modules: readonly string[] | null | undefined): CodeSecteur[] {
  return [...new Set((modules ?? []).flatMap((m) => METIER_DU_MODULE[m] ?? []))];
}

// Métier présélectionné à la création : celui du module actif s'il n'y en a
// qu'un ; sinon aucun, l'entreprise choisit.
export function metierParDefaut(modules: readonly string[] | null | undefined): CodeSecteur | null {
  const metiers = metiersDesModules(modules);
  return metiers.length === 1 ? metiers[0] : null;
}

// Métiers ouverts sur le compte (migration 069) : le métier principal (le
// secteur, « autre » si aucun métier n'est ouvert), ceux ajoutés par AkilAI,
// puis ceux des modules actifs. Un nouvel assistant ne peut être
// créé que dans l'un d'eux ; chaque assistant garde ensuite SON métier.
export function metiersOuverts(secteur: string | null | undefined, supplementaires: readonly string[] | null | undefined, modules: readonly string[] | null | undefined = []): CodeSecteur[] {
  const liste: CodeSecteur[] = [];
  if (estCodeMetier(secteur)) liste.push(secteur);
  for (const m of [...(supplementaires ?? []), ...metiersDesModules(modules)]) if (estCodeMetier(m) && !liste.includes(m)) liste.push(m);
  return liste.length ? liste : ["autre"];
}

// Métier d'un nouvel assistant : toujours choisi, et ouvert sur le compte.
// null = métier absent ou non ouvert.
export function metierPourCreation(demande: unknown, ouverts: readonly CodeSecteur[]): CodeSecteur | null {
  return estCodeMetier(demande) && ouverts.includes(demande) ? demande : null;
}

export function estTonMetier(v: unknown): v is TonMetier {
  return v === "formel" || v === "chaleureux";
}

export function tonMetierDepuis(ton: string | null | undefined): TonMetier {
  return ton === "amical" || ton === "decontracte" ? "chaleureux" : "formel";
}

// Langues prises en charge par l'assistant (celles du questionnaire, hors « autre »).
const NOMS_LANGUES: Record<"fr" | "wo" | "en", { nom: string; reglage: string }> = {
  fr: { nom: "français", reglage: "Français" },
  wo: { nom: "wolof", reglage: "Wolof" },
  en: { nom: "anglais", reglage: "Anglais" },
};

function languesRetenues(langues: readonly (CodeLangue | string)[]): ("fr" | "wo" | "en")[] {
  const retenues = (["fr", "wo", "en"] as const).filter((l) => langues.includes(l));
  return retenues.length > 0 ? retenues : ["fr"];
}

export function phraseLangues(langues: ("fr" | "wo" | "en")[]) {
  const noms = langues.map((l) => NOMS_LANGUES[l].nom);
  if (noms.length === 1) return `Langue : réponds en ${noms[0]}.`;
  const liste = `${noms.slice(0, -1).join(", ")} ou ${noms[noms.length - 1]}`;
  return `Langues : réponds dans la langue du contact s'il écrit en ${liste} ; sinon, réponds en ${noms[0]}.`;
}

const PHRASE_TON: Record<TonMetier, string> = {
  formel: "Ton : formel. Vouvoie toujours le contact, phrases courtes et sobres.",
  chaleureux: "Ton : chaleureux. Vouvoie le contact, sois accueillant et souriant, sans familiarité.",
};

const PHRASE_TRANSFERT = "Équipe : dès que le contact demande à parler à une personne, passe-lui la main immédiatement, sans insister.";

export type ConfigurationMetier = {
  metier_code: CodeSecteur;
  metier_version: number;
  prompt: string;
  ton: "professionnel" | "amical";
  langue: string;
  questions_frequentes: QuestionFrequente[];
  sujets_sensibles: string[];
  outil_faq_actif: boolean;
  outil_infos_pratiques_actif: boolean;
  outil_transfert_humain_actif: boolean;
  // Rendez-vous : seulement si le métier s'en sert ET si Google Agenda est connecté.
  outil_prise_rdv_actif: boolean;
  // Module général (migration 043) : chaque outil ne sert que si
  // l'entreprise a rempli ce qu'il faut (documents, photos, adresses,
  // formulaire) ; sinon il reste sans effet.
  outil_connaissances_actif: boolean;
  outil_photos_actif: boolean;
  outil_localisation_actif: boolean;
  outil_demandes_actif: boolean;
};

const METIERS_PHOTOS = new Set(["commerce", "restauration", "beaute_bien_etre", "immobilier", "hotellerie_tourisme", "artisanat_btp", "agence_marketing", "evenementiel"]);
const METIERS_SANS_DEMANDES = new Set(["sante", "autre"]);

export function outilsModuleDuMetier(code: string) {
  return {
    outil_connaissances_actif: true,
    outil_photos_actif: METIERS_PHOTOS.has(code),
    outil_localisation_actif: true,
    outil_demandes_actif: !METIERS_SANS_DEMANDES.has(code),
  };
}

// Contenu du modèle selon les modules actifs du compte.
export function modeleAvecModules(modele: ModeleMetier, modules: readonly string[] | undefined): ModeleMetier {
  const a = modele.avecModule;
  if (!a || !(modules ?? []).includes(a.module)) return modele;
  return { ...modele, version: a.version, resume: a.resume, capacites: a.capacites, consignes: a.consignes, questions: a.questions, sujets: a.sujets, tonLibre: a.tonLibre };
}

export function configurationDepuisMetier(
  code: string | null | undefined,
  options: { ton: TonMetier; langues: readonly string[]; googleAgendaConnecte: boolean; modules?: readonly string[] }
): ConfigurationMetier {
  const modele = modeleAvecModules(modeleMetier(code), options.modules);
  const langues = languesRetenues(options.langues);
  // Questions qui n'ont de sens que sans le module (le module fournit déjà
  // ces informations : menu, livraison, horaires…).
  const sansModule = modele.questionsSansModule && !(options.modules ?? []).includes(modele.questionsSansModule.module) ? modele.questionsSansModule.questions : [];
  return {
    metier_code: modele.code,
    metier_version: modele.version,
    // Ton libre : le métier n'impose ni tutoiement ni vouvoiement (pour la
    // restauration, il vient de Restaurant → Réglages → Expérience).
    prompt: [modele.consignes, "", ...(modele.tonLibre ? [] : [PHRASE_TON[options.ton]]), phraseLangues(langues), PHRASE_TRANSFERT].join("\n"),
    ton: TON_ASSISTANT[options.ton],
    langue: NOMS_LANGUES[langues[0]].reglage,
    questions_frequentes: [...modele.questions, ...sansModule].map((q) => ({ ...q })),
    sujets_sensibles: [...modele.sujets],
    outil_faq_actif: true,
    outil_infos_pratiques_actif: true,
    outil_transfert_humain_actif: true,
    outil_prise_rdv_actif: modele.rendezVous && options.googleAgendaConnecte,
    ...outilsModuleDuMetier(modele.code),
  };
}

// ---------------------------------------------------------------------------
// Champs à compléter entre crochets
// ---------------------------------------------------------------------------

const MOTIF_CROCHETS = /\[([^\[\]\n]{1,80})\]/g;

export function contientCrochets(texte: string | null | undefined) {
  return !!texte && new RegExp(MOTIF_CROCHETS.source).test(texte);
}

// Crochets encore présents, sans doublon, dans l'ordre d'apparition.
export function champsACompleter(textes: (string | null | undefined)[]): string[] {
  const vus: string[] = [];
  for (const t of textes) {
    for (const m of (t ?? "").matchAll(MOTIF_CROCHETS)) {
      const champ = `[${m[1].trim()}]`;
      if (!vus.includes(champ)) vus.push(champ);
    }
  }
  return vus;
}

export function champsACompleterAssistant(a: { prompt: string; questions_frequentes: QuestionFrequente[] }) {
  return champsACompleter([a.prompt, ...a.questions_frequentes.flatMap((q) => [q.question, q.reponse])]);
}

// ---------------------------------------------------------------------------
// Questions fréquentes : validation (serveur) et texte donné à l'IA
// ---------------------------------------------------------------------------

function nettoyer(v: unknown, max: number) {
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "";
}

// null si la valeur est invalide ; les lignes vides sont ignorées.
export function validerQuestionsFrequentes(v: unknown): QuestionFrequente[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_QUESTIONS) return null;
  const resultat: QuestionFrequente[] = [];
  for (const brut of v) {
    if (!brut || typeof brut !== "object") return null;
    const { question, reponse } = brut as { question?: unknown; reponse?: unknown };
    if ((typeof question === "string" && question.length > MAX_QUESTION + 50) || (typeof reponse === "string" && reponse.length > MAX_REPONSE + 50)) return null;
    const q = nettoyer(question, MAX_QUESTION);
    const r = nettoyer(reponse, MAX_REPONSE);
    if (!q && !r) continue;
    if (!q || !r) return null;
    resultat.push({ question: q, reponse: r });
  }
  return resultat;
}

export function lireQuestionsFrequentes(v: unknown): QuestionFrequente[] {
  return validerQuestionsFrequentes(v) ?? [];
}

// Questions données à l'assistant : seulement celles dont la réponse est
// complète (une réponse avec des crochets n'est pas une information).
export function questionsPourAssistant(questions: QuestionFrequente[]): QuestionFrequente[] {
  return questions.filter((q) => !contientCrochets(q.reponse) && !contientCrochets(q.question));
}

// ---------------------------------------------------------------------------
// Appliquer un modèle à un assistant existant
// ---------------------------------------------------------------------------

export type EtatAssistant = {
  prompt: string;
  ton: string;
  questions_frequentes: QuestionFrequente[];
  sujets_sensibles: string[];
  outil_faq_actif: boolean;
  outil_infos_pratiques_actif: boolean;
  outil_transfert_humain_actif: boolean;
  outil_prise_rdv_actif: boolean;
  outil_connaissances_actif?: boolean | null;
  outil_photos_actif?: boolean | null;
  outil_localisation_actif?: boolean | null;
  outil_demandes_actif?: boolean | null;
};

export type PartiesModele = { consignes: boolean; questions: boolean; sujets: boolean; outils: boolean; ton: boolean };
export const TOUTES_LES_PARTIES: PartiesModele = { consignes: true, questions: true, sujets: true, outils: true, ton: true };

const LIBELLES_OUTILS: Record<
  | "outil_faq_actif"
  | "outil_infos_pratiques_actif"
  | "outil_transfert_humain_actif"
  | "outil_prise_rdv_actif"
  | "outil_connaissances_actif"
  | "outil_photos_actif"
  | "outil_localisation_actif"
  | "outil_demandes_actif",
  string
> = {
  outil_faq_actif: "Questions fréquentes",
  outil_infos_pratiques_actif: "Infos pratiques",
  outil_transfert_humain_actif: "Transfert vers un humain",
  outil_prise_rdv_actif: "Prise de rendez-vous",
  outil_connaissances_actif: "Base de connaissances",
  outil_photos_actif: "Envoi de photos",
  outil_localisation_actif: "Envoi de la localisation",
  outil_demandes_actif: "Demandes qualifiées",
};

export type ChangementsModele = {
  consignes: { avant: string; apres: string } | null;
  questionsAjoutees: QuestionFrequente[];
  sujetsAjoutes: string[];
  outilsActives: string[];
  ton: { avant: string; apres: string } | null;
};

const cle = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Ce que l'application d'un modèle changerait, pour chacune des parties.
// Rien n'est retiré : les questions et les sujets sont ajoutés à ceux qui
// existent, les outils sont seulement activés ; seules les consignes et le
// ton sont remplacés (le client le voit dans l'aperçu avant de confirmer).
export function changementsModele(actuel: EtatAssistant, config: ConfigurationMetier): ChangementsModele {
  const questionsConnues = new Set(actuel.questions_frequentes.map((q) => cle(q.question)));
  const place = Math.max(0, MAX_QUESTIONS - actuel.questions_frequentes.length);
  const sujetsConnus = new Set(actuel.sujets_sensibles.map(cle));
  const placeSujets = Math.max(0, MAX_SUJETS - actuel.sujets_sensibles.length);
  const outils = (Object.keys(LIBELLES_OUTILS) as (keyof typeof LIBELLES_OUTILS)[]).filter((o) => config[o] && !actuel[o]);
  return {
    consignes: actuel.prompt.trim() === config.prompt.trim() ? null : { avant: actuel.prompt, apres: config.prompt },
    questionsAjoutees: config.questions_frequentes.filter((q) => !questionsConnues.has(cle(q.question))).slice(0, place),
    sujetsAjoutes: config.sujets_sensibles.filter((s) => !sujetsConnus.has(cle(s))).slice(0, placeSujets),
    outilsActives: outils.map((o) => LIBELLES_OUTILS[o]),
    ton: actuel.ton === config.ton ? null : { avant: actuel.ton, apres: config.ton },
  };
}

// Valeurs à enregistrer pour les parties acceptées par le client.
export function fusionnerModele(actuel: EtatAssistant, config: ConfigurationMetier, parties: PartiesModele) {
  const c = changementsModele(actuel, config);
  const maj: Partial<EtatAssistant> & { metier_code: string; metier_version: number } = {
    metier_code: config.metier_code,
    metier_version: config.metier_version,
  };
  if (parties.consignes && c.consignes) maj.prompt = config.prompt;
  if (parties.ton && c.ton) maj.ton = config.ton;
  if (parties.questions && c.questionsAjoutees.length > 0) maj.questions_frequentes = [...actuel.questions_frequentes, ...c.questionsAjoutees];
  if (parties.sujets && c.sujetsAjoutes.length > 0) maj.sujets_sensibles = [...actuel.sujets_sensibles, ...c.sujetsAjoutes];
  if (parties.outils) {
    for (const o of Object.keys(LIBELLES_OUTILS) as (keyof typeof LIBELLES_OUTILS)[]) {
      if (config[o] && !actuel[o]) maj[o] = true;
    }
  }
  return maj;
}
