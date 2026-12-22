import OpenAI from "openai";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { debiterCredits, lireTarifs, rembourserCredits, tarifPour } from "@/lib/credits/credits";
import {
  CANAUX_SEGMENT,
  CONSENTEMENTS_SEGMENT,
  RENDEZ_VOUS_SEGMENT,
  STATUTS_SEGMENT,
  validerFiltres,
  type FiltresSegment,
} from "./segments-commun";

// ============================================================================
// « Décrire votre audience » : une description en langage naturel est
// transformée par OpenAI en conditions de segment EXISTANTES (segments-
// commun.ts), puis revalidée par validerFiltres. Rien n'est enregistré ici :
// l'écran montre les conditions et leur effectif, et le client enregistre
// lui-même le segment. Chaque appel est compté dans les crédits (action
// « ia_segment », module « ia » ; en mode mesure, jamais bloquant).
// La description n'est jamais journalisée.
// ============================================================================

export const ACTION_IA_SEGMENT = "ia_segment";
export const MAX_DESCRIPTION = 500;

export class ErreurAudienceIa extends Error {
  constructor(
    message: string,
    public statut = 400
  ) {
    super(message);
    this.name = "ErreurAudienceIa";
  }
}

export type PropositionAudience = { filtres: FiltresSegment; explication: string; nonPrisEnCompte: string[] };

// Appel du modèle (injectable pour les tests). Renvoie le texte JSON brut.
export type AppelModele = (systeme: string, description: string) => Promise<string>;

let client: OpenAI | null = null;

// Instancié au premier appel seulement (jamais au chargement du module).
const appelOpenAi: AppelModele = async (systeme, description) => {
  if (!client) client = new OpenAI();
  const reponse = await client.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0,
    response_format: { type: "json_object" },
    max_tokens: 500,
    messages: [
      { role: "system", content: systeme },
      { role: "user", content: description },
    ],
  });
  return reponse.choices[0]?.message?.content ?? "";
};

export function promptAudience(etiquettes: string[], maintenant: Date) {
  return [
    "Tu traduis la description d'une audience marketing en conditions de filtrage d'une liste de contacts.",
    `Date du jour : ${maintenant.toISOString().slice(0, 10)}.`,
    "Réponds UNIQUEMENT par un objet JSON de la forme :",
    '{ "conditions": { ... }, "explication": "phrase courte en français", "non_pris_en_compte": ["partie de la demande impossible à filtrer"] }',
    "Conditions possibles (toutes facultatives, n'utilise que celles-ci) :",
    `- "etiquettes": liste d'étiquettes, choisies UNIQUEMENT parmi : ${etiquettes.length ? etiquettes.map((e) => `"${e}"`).join(", ") : "(aucune étiquette existante : n'utilise pas cette condition)"}`,
    `- "consentement": sous-liste de ${JSON.stringify(CONSENTEMENTS_SEGMENT)} (oui = a accepté les messages marketing WhatsApp)`,
    `- "canaux": sous-liste de ${JSON.stringify(CANAUX_SEGMENT)} (canal par lequel le contact est arrivé)`,
    `- "statuts": sous-liste de ${JSON.stringify(STATUTS_SEGMENT)}`,
    '- "dernierMessage": { "mode": "moins_de" | "plus_de", "jours": entier de 1 à 3650 } (dernière interaction)',
    `- "rendezVous": une valeur parmi ${JSON.stringify(RENDEZ_VOUS_SEGMENT)}`,
    '- "importe": true (contacts importés par fichier) ou false (arrivés par une conversation)',
    '- "avecEmail": true',
    '- "nomContient": texte',
    "N'invente jamais d'étiquette ni de condition. Ce qui ne peut pas être exprimé va dans non_pris_en_compte.",
    "Ne déduis jamais le consentement : n'ajoute la condition consentement que si la description en parle.",
  ].join("\n");
}

// Lit et nettoie la réponse du modèle : seules les conditions connues
// passent, les étiquettes inconnues sont écartées et signalées.
export function lireProposition(brut: string, etiquettesConnues: string[]): PropositionAudience {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(brut) as Record<string, unknown>;
  } catch {
    throw new ErreurAudienceIa("La description n'a pas pu être interprétée. Reformulez-la plus simplement.", 502);
  }
  const conditions = (json.conditions && typeof json.conditions === "object" ? json.conditions : {}) as Record<string, unknown>;
  const nonPrisEnCompte = Array.isArray(json.non_pris_en_compte)
    ? json.non_pris_en_compte.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 120)).slice(0, 5)
    : [];
  // Jamais de liste de numéros ni de segment statique depuis l'IA.
  delete conditions.telephones;
  delete conditions.membresSegment;
  if (Array.isArray(conditions.etiquettes)) {
    const inconnues = conditions.etiquettes.filter((e) => typeof e === "string" && !etiquettesConnues.includes(e));
    conditions.etiquettes = conditions.etiquettes.filter((e) => typeof e === "string" && etiquettesConnues.includes(e));
    for (const e of inconnues) nonPrisEnCompte.push(`étiquette « ${String(e).slice(0, 30)} » inconnue`);
  }
  let filtres: FiltresSegment;
  try {
    filtres = validerFiltres(conditions);
  } catch {
    throw new ErreurAudienceIa("Les conditions proposées ne sont pas valables. Reformulez la description.", 502);
  }
  const explication = typeof json.explication === "string" ? json.explication.slice(0, 300) : "";
  return { filtres, explication, nonPrisEnCompte };
}

export async function decrireAudience(
  supabase: SupabaseClient,
  gestionnaireId: string,
  entree: { description?: unknown; etiquettes: string[] },
  deps: { appeler?: AppelModele; maintenant?: Date } = {}
): Promise<PropositionAudience & { credits: number }> {
  const description = typeof entree.description === "string" ? entree.description.trim() : "";
  if (description.length < 5) throw new ErreurAudienceIa("Décrivez votre audience en une phrase.");
  if (description.length > MAX_DESCRIPTION) throw new ErreurAudienceIa(`Description : ${MAX_DESCRIPTION} caractères au plus.`);
  const maintenant = deps.maintenant ?? new Date();

  // Crédits débités avant l'appel (en mode actif, refus propre si le solde
  // est insuffisant ; en mode mesure, toujours autorisé).
  const tarif = tarifPour(await lireTarifs(supabase, ACTION_IA_SEGMENT), null, "*");
  const montant = tarif ? Number(tarif.credits) : 0;
  const reference = randomUUID();
  const debit = await debiterCredits(supabase, {
    gestionnaireId,
    montant,
    motif: "Audience décrite en langage naturel",
    module: "ia",
    action: ACTION_IA_SEGMENT,
    referenceType: ACTION_IA_SEGMENT,
    referenceId: reference,
  });
  if (!debit.autorise) throw new ErreurAudienceIa(debit.message ?? "Solde de crédits insuffisant.", 402);

  let brut: string;
  try {
    brut = await (deps.appeler ?? appelOpenAi)(promptAudience(entree.etiquettes, maintenant), description);
  } catch (erreur) {
    console.error("[audience-ia] Appel OpenAI impossible", { erreur: (erreur as Error)?.name });
    await rembourserCredits(supabase, { gestionnaireId, referenceType: ACTION_IA_SEGMENT, referenceId: reference, motif: "Service d'IA indisponible : crédits rendus" });
    throw new ErreurAudienceIa("Le service d'IA ne répond pas pour le moment. Réessayez dans un instant ou choisissez les conditions vous-même.", 502);
  }
  return { ...lireProposition(brut, entree.etiquettes), credits: montant };
}
