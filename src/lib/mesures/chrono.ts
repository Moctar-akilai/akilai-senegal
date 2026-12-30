import { AsyncLocalStorage } from "node:async_hooks";

// ============================================================================
// Chronométrage du traitement d'un message (réception du webhook → envois).
// Un « chrono » est attaché au traitement par AsyncLocalStorage : les
// requêtes Supabase (fetch instrumenté du client service_role), les appels
// OpenAI, les outils et les envois Twilio y ajoutent leurs étapes sans
// paramètre supplémentaire. Hors traitement chronométré, rien n'est mesuré.
// Journaux et metadonnees : noms d'étapes et durées seulement (jamais de
// contenu, de numéro ni de jeton).
// ============================================================================

export type EtapeMesuree = {
  // Nom technique : « supabase:messages », « openai:gpt-4o-mini », « outil:gerer_panier », « twilio:envoi »…
  etape: string;
  // Début, en ms depuis la réception du webhook.
  debut: number;
  duree: number;
};

export type ResumeMesures = {
  total_ms: number;
  // Réception du webhook → début du traitement (after()).
  attente_ms: number | null;
  premier_envoi_ms: number | null;
  supabase: { requetes: number; total_ms: number };
  // jetons : par modèle (entrée, sortie, appels), pour le coût réel par commande (migration 077).
  openai: { appels: number; total_ms: number; modeles: string[]; jetons?: Record<string, JetonsModele> };
  outils: { nom: string; duree: number }[];
  twilio: { appels: number; total_ms: number };
  etapes: EtapeMesuree[];
};

export type JetonsModele = { entree: number; sortie: number; appels: number };

export class Chrono {
  readonly jetons: Record<string, JetonsModele> = {};
  readonly origine: number;
  readonly debutTraitement: number;
  readonly etapes: EtapeMesuree[] = [];
  premierEnvoi: number | null = null;
  // Message reçu dont on mesure la réponse (ses metadonnees reçoivent les mesures).
  messageEntrant: { id: string; metadonnees: Record<string, unknown> | null } | null = null;
  // Chemin suivi : « serveur:VALIDER », « ia:gpt-4o-mini »…
  chemin: string | null = null;

  constructor(origine?: number | null, maintenant = Date.now()) {
    this.origine = origine ?? maintenant;
    this.debutTraitement = maintenant;
  }

  noter(etape: string, debut: number, fin = Date.now()) {
    if (this.etapes.length >= 200) return;
    this.etapes.push({ etape, debut: debut - this.origine, duree: fin - debut });
  }

  async mesurer<T>(etape: string, f: () => Promise<T>): Promise<T> {
    const debut = Date.now();
    try {
      return await f();
    } finally {
      this.noter(etape, debut);
    }
  }

  noterJetons(modele: string, entree: number, sortie: number) {
    const j = (this.jetons[modele] ??= { entree: 0, sortie: 0, appels: 0 });
    j.entree += Math.max(0, Math.round(entree) || 0);
    j.sortie += Math.max(0, Math.round(sortie) || 0);
    j.appels += 1;
  }

  envoiFait() {
    if (this.premierEnvoi == null) this.premierEnvoi = Date.now() - this.origine;
  }

  resume(fin = Date.now()): ResumeMesures {
    const somme = (pref: string) => this.etapes.filter((e) => e.etape.startsWith(pref));
    const sb = somme("supabase:");
    const oa = somme("openai:");
    const tw = somme("twilio:");
    const total = (l: EtapeMesuree[]) => l.reduce((s, e) => s + e.duree, 0);
    return {
      total_ms: fin - this.origine,
      attente_ms: this.debutTraitement > this.origine ? this.debutTraitement - this.origine : this.debutTraitement === this.origine ? 0 : null,
      premier_envoi_ms: this.premierEnvoi,
      supabase: { requetes: sb.length, total_ms: total(sb) },
      openai: { appels: oa.length, total_ms: total(oa), modeles: [...new Set(oa.map((e) => e.etape.slice(7)))], ...(Object.keys(this.jetons).length ? { jetons: { ...this.jetons } } : {}) },
      outils: somme("outil:").map((e) => ({ nom: e.etape.slice(6), duree: e.duree })),
      twilio: { appels: tw.length, total_ms: total(tw) },
      // Étapes significatives (> 40 ms) ou non Supabase, pour garder la trace courte.
      etapes: this.etapes.filter((e) => !e.etape.startsWith("supabase:") || e.duree >= 40).slice(0, 60),
    };
  }
}

const stockage = new AsyncLocalStorage<Chrono>();

export function chronoActuel(): Chrono | undefined {
  return stockage.getStore();
}

export function avecChrono<T>(chrono: Chrono, f: () => Promise<T>): Promise<T> {
  return stockage.run(chrono, f);
}

// Mesure une étape si un chrono est actif (sinon exécute simplement).
export function mesurer<T>(etape: string, f: () => Promise<T>): Promise<T> {
  const c = stockage.getStore();
  return c ? c.mesurer(etape, f) : f();
}

// Jetons d'une réponse OpenAI (champ usage), notés si un chrono est actif.
export function noterJetonsOpenAI(modele: string | null | undefined, usage: { prompt_tokens?: number | null; completion_tokens?: number | null } | null | undefined) {
  const c = stockage.getStore();
  if (!c || !modele || !usage) return;
  c.noterJetons(modele, usage.prompt_tokens ?? 0, usage.completion_tokens ?? 0);
}

// Nom court d'une requête Supabase : table, rpc ou stockage.
export function nomRequeteSupabase(url: string, methode: string): string {
  try {
    const u = new URL(url);
    const m = /\/rest\/v1\/(rpc\/)?([^/?]+)/.exec(u.pathname);
    if (m) return `supabase:${m[1] ? "rpc:" : ""}${m[2]}:${methode.toLowerCase()}`;
    if (u.pathname.includes("/storage/")) return `supabase:storage:${methode.toLowerCase()}`;
    return `supabase:autre:${methode.toLowerCase()}`;
  } catch {
    return "supabase:autre";
  }
}

// fetch instrumenté pour le client Supabase service_role.
export const fetchMesure: typeof fetch = async (entree, init) => {
  const c = stockage.getStore();
  if (!c) return fetch(entree, init);
  const url = typeof entree === "string" ? entree : entree instanceof URL ? entree.toString() : entree.url;
  const methode = init?.method ?? (typeof entree === "object" && "method" in entree ? entree.method : "GET");
  const debut = Date.now();
  try {
    return await fetch(entree, init);
  } finally {
    c.noter(nomRequeteSupabase(url, methode), debut);
  }
};
