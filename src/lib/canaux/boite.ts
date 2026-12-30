// ============================================================================
// Boîte de réception : filtres et tri des conversations (fonctions pures,
// partagées par la page serveur et les tests).
// ============================================================================

export const MESSAGE_HORS_FENETRE =
  "Le client n'a pas écrit depuis plus de 24 h : WhatsApp n'autorise qu'un modèle de message approuvé. Les modèles arrivent bientôt.";

export const MESSAGE_HORS_FENETRE_META =
  "Le client n'a pas écrit depuis plus de 24 h : Messenger et Instagram n'autorisent plus de réponse avant son prochain message.";

export function messageHorsFenetre(canal: string) {
  return canal === "messenger" || canal === "instagram" ? MESSAGE_HORS_FENETRE_META : MESSAGE_HORS_FENETRE;
}

export type ConversationListe = {
  id: string;
  canal: string;
  contact_id: string;
  statut: string;
  ia_active: boolean;
  ia_pause_raison: string | null;
  dernier_message_apercu: string | null;
  dernier_message_le: string | null;
  non_lus: number;
  etiquettes: string[];
  publication_id?: string | null;
  dernier_entrant_le?: string | null;
  // WhatsApp : fenêtre de 24 h fermée (calculé côté serveur).
  fenetre_fermee?: boolean;
  contact: { nom: string | null; telephone: string | null; nom_utilisateur?: string | null; photo_url?: string | null } | null;
};

export type FiltresBoite = {
  q: string;
  canal: string;
  statut: string;
  pause: boolean;
  nonLus: boolean;
  etiquette: string;
  // Vue du sous-menu (refonte, étape 4) : toutes, en attente d'un humain,
  // non lues, traitées. Les anciens paramètres (pause, nonlus, statut)
  // restent compris.
  vue: VueBoite;
  // Nombre de conversations chargées (chargement progressif).
  nombre: number;
};

export const VUES_BOITE = ["toutes", "humain", "nonlues", "traitees"] as const;
export type VueBoite = (typeof VUES_BOITE)[number];
export const LIBELLES_VUES: Record<VueBoite, string> = {
  toutes: "Toutes",
  humain: "En attente d'un humain",
  nonlues: "Non lues",
  traitees: "Traitées",
};

// Canaux du sous-menu : un fil de commentaires (Facebook, ou Instagram avec
// publication) est rangé sous « Commentaires ».
export const CANAUX_BOITE = ["whatsapp", "messenger", "instagram", "commentaires"] as const;
export type CanalBoite = (typeof CANAUX_BOITE)[number];
export const LIBELLES_CANAUX_BOITE: Record<CanalBoite, string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram",
  commentaires: "Commentaires",
};

export function canalBoite(canal: string, publicationId: string | null | undefined): CanalBoite | null {
  if (canal === "facebook" || (canal === "instagram" && publicationId)) return "commentaires";
  return (CANAUX_BOITE as readonly string[]).includes(canal) ? (canal as CanalBoite) : null;
}

// Canaux affichés : seulement ceux d'un compte connecté (ligne
// channel_accounts non déconnectée). Une Page Facebook apporte Messenger et
// les commentaires ; un compte Instagram, le Direct et les commentaires.
export function canauxConnectes(comptes: { canal: string }[]): CanalBoite[] {
  const presents = new Set(comptes.map((c) => c.canal));
  return CANAUX_BOITE.filter((c) =>
    c === "whatsapp"
      ? presents.has("whatsapp")
      : c === "messenger"
        ? presents.has("facebook")
        : c === "instagram"
          ? presents.has("instagram")
          : presents.has("facebook") || presents.has("instagram")
  );
}

// Non lus par canal du sous-menu.
export function nonLusParCanal(lignes: { canal: string; publication_id: string | null; non_lus: number }[]) {
  const total: Record<CanalBoite | "tous", number> = { tous: 0, whatsapp: 0, messenger: 0, instagram: 0, commentaires: 0 };
  for (const l of lignes) {
    const c = canalBoite(l.canal, l.publication_id);
    if (!c || l.non_lus <= 0) continue;
    total[c] += l.non_lus;
    total.tous += l.non_lus;
  }
  return total;
}

// En attente d'un humain : transférée par l'assistant ou IA en pause, et pas
// encore traitée.
export function attendUnHumain(c: Pick<ConversationListe, "ia_active" | "statut">) {
  return !c.ia_active && c.statut !== "resolu";
}

export type EtatAssistant = "active" | "pause" | "transferee";
export function etatAssistant(c: Pick<ConversationListe, "ia_active" | "ia_pause_raison" | "statut">): EtatAssistant {
  if (c.ia_active) return "active";
  return estTransfereeNonTraitee(c) ? "transferee" : "pause";
}

export const PAS_CONVERSATIONS = 50;
export const MAX_CONVERSATIONS = 500;

function texte(v: string | string[] | undefined) {
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}

export function lireFiltres(params: Record<string, string | string[] | undefined>): FiltresBoite {
  const statut = texte(params.statut);
  const pause = texte(params.pause) === "1";
  const nonLus = texte(params.nonlus) === "1";
  const vueBrute = texte(params.vue);
  const vue: VueBoite = (VUES_BOITE as readonly string[]).includes(vueBrute)
    ? (vueBrute as VueBoite)
    : pause
      ? "humain"
      : nonLus
        ? "nonlues"
        : statut === "resolu"
          ? "traitees"
          : "toutes";
  const canal = texte(params.canal);
  const nombre = Number.parseInt(texte(params.n), 10);
  return {
    q: texte(params.q).slice(0, 100),
    // « facebook » (ancien filtre) = commentaires Facebook.
    canal: canal === "facebook" ? "commentaires" : (CANAUX_BOITE as readonly string[]).includes(canal) ? canal : "",
    statut: ["ouvert", "en_attente", "resolu"].includes(statut) ? statut : "",
    pause,
    nonLus,
    etiquette: texte(params.etiquette).slice(0, 30),
    vue,
    nombre: Number.isFinite(nombre) ? Math.min(MAX_CONVERSATIONS, Math.max(PAS_CONVERSATIONS, nombre)) : PAS_CONVERSATIONS,
  };
}

// Transférée à l'équipe par l'assistant et pas encore prise en charge : un
// humain qui répond fait passer la pause en « echo_humain », une conversation
// résolue reprend l'IA.
export function estTransfereeNonTraitee(c: Pick<ConversationListe, "ia_active" | "ia_pause_raison" | "statut">) {
  return !c.ia_active && c.ia_pause_raison === "transfert_outil" && c.statut !== "resolu";
}

// Les transferts non traités d'abord, puis la plus récente en premier.
export function trierConversations<T extends ConversationListe>(liste: T[]): T[] {
  const date = (c: T) => (c.dernier_message_le ? new Date(c.dernier_message_le).getTime() : 0);
  return [...liste].sort((a, b) => {
    const ta = estTransfereeNonTraitee(a) ? 1 : 0;
    const tb = estTransfereeNonTraitee(b) ? 1 : 0;
    if (ta !== tb) return tb - ta;
    return date(b) - date(a);
  });
}

// Échappe un terme pour un filtre PostgREST `ilike` dans un `or(...)`.
export function motifRecherche(q: string) {
  return `%${q.replace(/[%_\\]/g, (c) => `\\${c}`).replace(/[,()"]/g, " ")}%`;
}
