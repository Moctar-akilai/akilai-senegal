import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { libelleMetier } from "@/lib/metiers/metiers";

// ============================================================================
// Collaboration entre les assistants d'un même compte (migration 069),
// logique pure sans dépendance serveur.
// Option du compte (parametres_compte.collaboration_assistants, désactivée
// par défaut) ; chaque assistant y participe ou non (collaboration_active)
// avec une phrase « ce qu'il gère » (collaboration_description).
// Un assistant recommande un autre assistant du compte en donnant un LIEN
// (wa.me avec message pré-rempli, m.me, ig.me) : jamais de message envoyé en
// premier par un autre numéro.
// ============================================================================

export type CanalRecommandation = "whatsapp" | "messenger" | "instagram";

export type AssistantCollaboration = {
  id: string;
  nom: string;
  metier_code: string | null;
  statut: string;
  collaboration_active: boolean;
  collaboration_description: string | null;
};

export type CompteCollaboration = {
  id: string;
  automatisation_id: string | null;
  canal: string;
  statut: string | null;
  numero_e164: string | null;
  page_id: string | null;
  ig_username: string | null;
  numero_interne?: boolean | null;
};

export type Partenaire = {
  ref: string;
  assistantId: string;
  nom: string;
  metier: string | null;
  description: string | null;
  canal: CanalRecommandation;
  compteId: string;
  // Numéro E.164 (WhatsApp), identifiant de Page (Messenger) ou nom
  // d'utilisateur (Instagram).
  cible: string;
};

export const MAX_DESCRIPTION_COLLABORATION = 200;
export const MAX_DEMANDE_RECOMMANDATION = 300;
export const NOM_OUTIL_RECOMMANDER = "recommander_assistant";
// Une conversation ouverte grâce à une recommandation est comptée si elle
// arrive dans les 7 jours.
export const DELAI_OUVERTURE_MS = 7 * 24 * 60 * 60 * 1000;

const ORDRE_CANAUX: CanalRecommandation[] = ["whatsapp", "messenger", "instagram"];

// Canal par lequel joindre un assistant : un compte en ligne relié à lui,
// WhatsApp d'abord, puis Messenger (Page Facebook), puis Instagram.
function canalDe(assistantId: string, comptes: readonly CompteCollaboration[]): { canal: CanalRecommandation; compteId: string; cible: string } | null {
  const enLigne = comptes.filter((c) => c.automatisation_id === assistantId && c.statut === "en_ligne" && !c.numero_interne);
  for (const canal of ORDRE_CANAUX) {
    for (const c of enLigne) {
      if (canal === "whatsapp" && c.canal === "whatsapp" && c.numero_e164) return { canal, compteId: c.id, cible: c.numero_e164 };
      if (canal === "messenger" && c.canal === "facebook" && c.page_id) return { canal, compteId: c.id, cible: c.page_id };
      if (canal === "instagram" && c.canal === "instagram" && c.ig_username) return { canal, compteId: c.id, cible: c.ig_username.replace(/^@/, "") };
    }
  }
  return null;
}

export function canalJoignable(assistantId: string, comptes: readonly CompteCollaboration[]) {
  return canalDe(assistantId, comptes);
}

// Assistants que `sourceId` peut recommander : actifs, participants (comme
// la source), joignables par un canal en ligne. Références R1, R2…
export function partenairesDe(sourceId: string, assistants: readonly AssistantCollaboration[], comptes: readonly CompteCollaboration[]): Partenaire[] {
  const source = assistants.find((a) => a.id === sourceId);
  if (!source || !source.collaboration_active) return [];
  const liste: Partenaire[] = [];
  for (const a of assistants) {
    if (a.id === sourceId || a.statut !== "actif" || !a.collaboration_active) continue;
    const joignable = canalDe(a.id, comptes);
    if (!joignable) continue;
    liste.push({
      ref: `R${liste.length + 1}`,
      assistantId: a.id,
      nom: a.nom,
      metier: a.metier_code,
      description: a.collaboration_description?.trim() || null,
      ...joignable,
    });
  }
  return liste;
}

const propre = (t: string, max: number) => t.replace(/\s+/g, " ").trim().slice(0, max);

export function messagePreRempli(nomSource: string, demande: string) {
  const d = propre(demande, MAX_DEMANDE_RECOMMANDATION);
  return `Bonjour, je viens de la part de ${propre(nomSource, 80)}${d ? ` : ${d}` : ""}`;
}

// Lien direct vers l'autre assistant. Messenger et Instagram n'acceptent pas
// de message pré-rempli : le client écrit lui-même.
export function lienRecommandation(p: Pick<Partenaire, "canal" | "cible">, nomSource: string, demande: string): string {
  if (p.canal === "whatsapp") return `https://wa.me/${p.cible.replace(/\D/g, "")}?text=${encodeURIComponent(messagePreRempli(nomSource, demande))}`;
  if (p.canal === "messenger") return `https://m.me/${encodeURIComponent(p.cible)}`;
  return `https://ig.me/m/${encodeURIComponent(p.cible)}`;
}

export const LIBELLES_CANAL_RECOMMANDATION: Record<CanalRecommandation, string> = { whatsapp: "WhatsApp", messenger: "Messenger", instagram: "Instagram" };

// Consigne ajoutée au prompt de l'assistant source.
export function consignesCollaboration(partenaires: readonly Partenaire[]): string {
  if (!partenaires.length) return "";
  return [
    "",
    "AUTRES ASSISTANTS DE L'ENTREPRISE :",
    ...partenaires.map(
      (p) => `- ${p.ref} : ${p.nom} (${libelleMetier(p.metier)}, sur ${LIBELLES_CANAL_RECOMMANDATION[p.canal]})${p.description ? ` : ${p.description}` : ""}`
    ),
    `Quand une demande relève clairement du métier d'un de ces assistants (et pas du tien), dis-le en une phrase et appelle ${NOM_OUTIL_RECOMMANDER} avec sa référence et la demande du client résumée : le lien direct est ajouté à ta réponse par le serveur. Ne réponds jamais à la place de l'autre assistant, n'invente aucun lien et ne recommande pas un assistant pour une demande que tu peux traiter.`,
  ].join("\n");
}

export const OUTIL_RECOMMANDER: ChatCompletionTool = {
  type: "function",
  function: {
    name: NOM_OUTIL_RECOMMANDER,
    description: "Recommande au client un autre assistant de l'entreprise pour une demande qui relève de son métier. Le serveur ajoute le lien direct à la réponse.",
    parameters: {
      type: "object",
      properties: {
        ref: { type: "string", description: "Référence de l'assistant (R1, R2…)." },
        demande: { type: "string", description: "Demande du client résumée en une phrase (sans coordonnées)." },
      },
      required: ["ref", "demande"],
      additionalProperties: false,
    },
  },
};

// Phrase qui accompagne le lien quand l'IA ne l'a pas écrit elle-même.
export function texteLien(p: Pick<Partenaire, "nom" | "canal">, lien: string) {
  return `${p.nom} (${LIBELLES_CANAL_RECOMMANDATION[p.canal]}) : ${lien}`;
}

// Ajoute à la réponse les liens recommandés absents du texte (l'IA ne
// recopie jamais un lien elle-même : le serveur le fournit).
export function ajouterLiens(texte: string, envoyees: readonly { nom: string; canal: CanalRecommandation; lien: string }[]): string {
  const manquants = envoyees.filter((e) => !texte.includes(e.lien));
  if (!manquants.length) return texte;
  // Lien recopié de travers par l'IA (wa.me tronqué…) : retiré.
  const nettoye = texte.replace(/https?:\/\/(?:wa\.me|m\.me|ig\.me)\/\S*/g, "").replace(/[ \t]+\n/g, "\n").trim();
  return [nettoye, ...manquants.map((e) => texteLien(e, e.lien))].filter(Boolean).join("\n\n");
}

const sansAccents = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Message du client qui reprend le message pré-rempli (« Bonjour, je viens
// de la part de Hôtel… ») : vrai si le nom de l'assistant source y figure.
export function viensDeLaPartDe(texte: string | null | undefined, nomSource: string): boolean {
  if (!texte || !nomSource.trim()) return false;
  const t = sansAccents(texte);
  return t.includes("de la part de") && t.includes(sansAccents(nomSource.trim()));
}

export type RecommandationOuverte = { id: string; contact_id: string | null; nom_source: string; created_at: string };

// Recommandation correspondant à un premier message reçu par l'assistant
// cible : même contact (WhatsApp : même numéro), ou message pré-rempli qui
// nomme l'assistant source (autre canal), dans les 7 jours.
export function recommandationOuverte(
  candidates: readonly RecommandationOuverte[],
  contactId: string,
  texte: string | null | undefined,
  maintenant: Date
): RecommandationOuverte | null {
  const valides = candidates.filter((r) => maintenant.getTime() - new Date(r.created_at).getTime() <= DELAI_OUVERTURE_MS);
  return valides.find((r) => r.contact_id === contactId) ?? valides.find((r) => viensDeLaPartDe(texte, r.nom_source)) ?? null;
}

export type StatistiquesRecommandations = { envoyees: number; ouvertes: number; parAssistant: { nom: string; envoyees: number; ouvertes: number }[] };

export function statistiquesRecommandations(lignes: readonly { nom_source: string; ouverte_le: string | null }[]): StatistiquesRecommandations {
  const par = new Map<string, { nom: string; envoyees: number; ouvertes: number }>();
  for (const l of lignes) {
    const e = par.get(l.nom_source) ?? { nom: l.nom_source, envoyees: 0, ouvertes: 0 };
    e.envoyees += 1;
    if (l.ouverte_le) e.ouvertes += 1;
    par.set(l.nom_source, e);
  }
  return { envoyees: lignes.length, ouvertes: lignes.filter((l) => l.ouverte_le).length, parAssistant: [...par.values()].sort((a, b) => b.envoyees - a.envoyees) };
}

export function lireDescriptionCollaboration(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const t = propre(v, MAX_DESCRIPTION_COLLABORATION + 1);
  if (t.length > MAX_DESCRIPTION_COLLABORATION) return undefined;
  return t || null;
}
