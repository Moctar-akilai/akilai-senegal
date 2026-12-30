// Établissement de démonstration (migration 081) : règles pures, sans
// dépendance serveur. Le site vitrine invite ses visiteurs à commander sur
// WhatsApp auprès du restaurant de démonstration : la commande va au bout
// sans personne. Les vrais établissements ne sont jamais concernés.

import type { ModeCommande, StatutCommande } from "./commandes-commun";

// Textes au vouvoiement : les visiteurs sont des prospects. Écrits par le
// serveur, à la première personne, sans rien dire de la mécanique interne.
export const ANNONCE_DEMO = "Bienvenue ! Ici, c'est une démonstration : je ne livre aucun repas et aucun montant n'est débité 🙂";
export const MESSAGE_LIMITE_DEMO = "Vous avez atteint la limite de la démonstration pour aujourd'hui. Pour aller plus loin, écrivez-nous à bonjour@akilai.sn 🙂";
export const RAPPEL_PAGE_DEMO = "Démonstration : aucun montant n'est débité.";
export const LIBELLE_BOUTON_DEMO = "Payer (démonstration)";
export const MOYEN_PAIEMENT_DEMO = "Démonstration";
// Livreur fictif annoncé au client (nom seulement, comme un vrai livreur).
export const LIVREUR_DEMO = "Karim";

// Phrase à ajouter à la page de confidentialité.
export const PHRASE_CONFIDENTIALITE =
  "Restaurant de démonstration : si vous essayez notre restaurant de démonstration sur WhatsApp, votre numéro, vos messages, vos commandes fictives et les fichiers que vous envoyez sont supprimés automatiquement 7 jours après votre dernier message ; aucun repas n'est livré et aucun paiement n'est encaissé.";

// Acceptation automatique quelques secondes après la commande (ou après le
// paiement simulé) ; la tâche de chaque minute prend le relais.
export const DELAI_ACCEPTATION_DEMO_MS = 5_000;
// Heure annoncée à l'acceptation, cohérente avec les étapes simulées.
export const PREPARATION_DEMO_MINUTES = 3;
export const ARRIVEE_DEMO_MINUTES = 7;

// Étapes simulées, en minutes après l'acceptation. Livraison : préparation,
// prête, en route avec un livreur fictif, livrée. À emporter et sur place :
// jusqu'à « prête » (avec son message), puis clôture silencieuse.
const ETAPES_LIVRAISON: [StatutCommande, number][] = [
  ["en_preparation", 1],
  ["prete", 3],
  ["en_livraison", 4],
  ["terminee", ARRIVEE_DEMO_MINUTES],
];
const ETAPES_RETRAIT: [StatutCommande, number][] = [
  ["en_preparation", 1],
  ["prete", 3],
  ["terminee", 60],
];

export function etapesDemo(mode: ModeCommande | string): [StatutCommande, number][] {
  return mode === "livraison" ? ETAPES_LIVRAISON : ETAPES_RETRAIT;
}

// Étape suivante due pour une commande de démonstration acceptée, ou null.
// Une seule étape à la fois : chaque passage avance d'un cran (aucun message
// sauté, aucun envoyé deux fois).
export function prochaineEtapeDemo(c: { statut: StatutCommande | string; mode: ModeCommande | string; acceptee_le: string | null }, maintenant: Date): StatutCommande | null {
  if (!c.acceptee_le) return null;
  const etapes = etapesDemo(c.mode);
  const i = etapes.findIndex(([s]) => s === c.statut);
  const suivante = c.statut === "acceptee" ? etapes[0] : i >= 0 ? etapes[i + 1] : undefined;
  if (!suivante) return null;
  return maintenant.getTime() - Date.parse(c.acceptee_le) >= suivante[1] * 60_000 ? suivante[0] : null;
}

// Commande nouvelle à accepter (secours de la tâche de chaque minute).
export function acceptationDemoDue(c: { statut: string; recue_le: string | null; created_at: string }, maintenant: Date): boolean {
  if (c.statut !== "nouvelle") return false;
  const depuis = Date.parse(c.recue_le ?? c.created_at);
  return Number.isFinite(depuis) && maintenant.getTime() - depuis >= DELAI_ACCEPTATION_DEMO_MS;
}

// Jour de la démonstration (heure de Paris), clé des compteurs.
export function jourDemo(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

export type ReglagesDemo = {
  commandes_par_numero: number;
  messages_par_numero: number;
  messages_par_jour: number;
  commandes_par_jour: number;
  conservation_jours: number;
  purge_active: boolean;
  alerte_80_le: string | null;
  alerte_100_le: string | null;
};

export const REGLAGES_DEMO_DEFAUT: ReglagesDemo = {
  commandes_par_numero: 3,
  messages_par_numero: 60,
  messages_par_jour: 1000,
  commandes_par_jour: 60,
  conservation_jours: 7,
  purge_active: false,
  alerte_80_le: null,
  alerte_100_le: null,
};

export function lireReglagesDemo(l: Record<string, unknown> | null | undefined): ReglagesDemo {
  const o = l ?? {};
  const n = (k: keyof ReglagesDemo) => (typeof o[k] === "number" ? (o[k] as number) : (REGLAGES_DEMO_DEFAUT[k] as number));
  return {
    commandes_par_numero: n("commandes_par_numero"),
    messages_par_numero: n("messages_par_numero"),
    messages_par_jour: n("messages_par_jour"),
    commandes_par_jour: n("commandes_par_jour"),
    conservation_jours: n("conservation_jours"),
    purge_active: o.purge_active === true,
    alerte_80_le: typeof o.alerte_80_le === "string" ? o.alerte_80_le : null,
    alerte_100_le: typeof o.alerte_100_le === "string" ? o.alerte_100_le : null,
  };
}

const BORNES: Record<"commandes_par_numero" | "messages_par_numero" | "messages_par_jour" | "commandes_par_jour" | "conservation_jours", [number, number]> = {
  commandes_par_numero: [1, 50],
  messages_par_numero: [5, 1000],
  messages_par_jour: [50, 100000],
  commandes_par_jour: [5, 10000],
  conservation_jours: [1, 90],
};

export function validerReglagesDemo(v: Record<string, unknown>): { ok: Omit<ReglagesDemo, "alerte_80_le" | "alerte_100_le"> } | { erreur: string } {
  const sortie: Record<string, number | boolean> = {};
  for (const [k, [min, max]] of Object.entries(BORNES)) {
    const x = Number(v[k]);
    if (!Number.isInteger(x) || x < min || x > max) return { erreur: `Valeur invalide pour « ${k} » (${min} à ${max}).` };
    sortie[k] = x;
  }
  sortie.purge_active = v.purge_active === true;
  return { ok: sortie as Omit<ReglagesDemo, "alerte_80_le" | "alerte_100_le"> };
}

export type CompteursDemo = { messages: number; commandes: number; limite_annoncee_le: string | null; messages_jour: number; commandes_jour: number };

// Décision après le comptage d'un message reçu d'un visiteur : limite
// atteinte (par numéro, ou plafond global du jour) → message de limite une
// seule fois, puis plus aucune réponse ; alerte aux administrateurs à 80 %
// puis à 100 % du plafond global (une fois par jour chacune).
export function decisionLimiteDemo(c: CompteursDemo, r: ReglagesDemo, jour: string): { limite: boolean; annoncer: boolean; alerte: "80" | "100" | null } {
  // Seuls les messages reçus rendent la démonstration muette ; le plafond de
  // commandes bloque seulement une nouvelle commande (commandesBloquees).
  const limite = c.messages > r.messages_par_numero || c.messages_jour > r.messages_par_jour;
  const ratio = Math.max(c.messages_jour / r.messages_par_jour, c.commandes_jour / r.commandes_par_jour);
  const alerte = ratio >= 1 && r.alerte_100_le !== jour ? "100" : ratio >= 0.8 && r.alerte_80_le !== jour && r.alerte_100_le !== jour ? "80" : null;
  return { limite, annoncer: limite && !c.limite_annoncee_le, alerte };
}

// Estimation du coût d'une journée au plafond (affichée dans le backoffice).
// Par message reçu : Twilio entrant + environ 1,3 message sortant, et
// l'IA quand elle répond (gpt-4o-mini le plus souvent, gpt-4o parfois).
export function estimationCoutJourDemo(messagesParJour: number, tarifs: { twilio_entrant_usd: number; twilio_sortant_usd: number; taux_usd_eur: number }, openaiParMessageUsd = 0.006) {
  const parMessageUsd = tarifs.twilio_entrant_usd + 1.3 * tarifs.twilio_sortant_usd + openaiParMessageUsd;
  const eur = messagesParJour * parMessageUsd * tarifs.taux_usd_eur;
  return { parMessageEur: parMessageUsd * tarifs.taux_usd_eur, jourEur: eur, moisEur: eur * 30 };
}
