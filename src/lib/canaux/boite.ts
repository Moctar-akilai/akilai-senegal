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
  contact: { nom: string | null; telephone: string | null; nom_utilisateur?: string | null } | null;
};

export type FiltresBoite = {
  q: string;
  canal: string;
  statut: string;
  pause: boolean;
  nonLus: boolean;
  etiquette: string;
};

function texte(v: string | string[] | undefined) {
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}

export function lireFiltres(params: Record<string, string | string[] | undefined>): FiltresBoite {
  const statut = texte(params.statut);
  return {
    q: texte(params.q).slice(0, 100),
    canal: texte(params.canal),
    statut: ["ouvert", "en_attente", "resolu"].includes(statut) ? statut : "",
    pause: texte(params.pause) === "1",
    nonLus: texte(params.nonlus) === "1",
    etiquette: texte(params.etiquette).slice(0, 30),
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
