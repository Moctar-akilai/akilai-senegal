import type { SupabaseClient } from "@supabase/supabase-js";

// Base en mémoire pour les tests de bout en bout (campagnes, rappels,
// crédits) : un sous-ensemble du client Supabase suffisant pour le code
// serveur (filtres PostgREST courants, insert / upsert / update / delete,
// count, single / maybeSingle) et des fonctions RPC fournies par le test.

type Ligne = Record<string, unknown>;
type Filtre = (l: Ligne) => boolean;

export type ContrainteUnique = { colonnes: string[]; si?: (l: Ligne) => boolean };

export type Rpc = (args: Record<string, unknown>, base: BaseMemoire) => { data?: unknown; error?: { code?: string; message?: string } | null };

let compteurId = 0;
export function nouvelId() {
  compteurId++;
  return `00000000-0000-4000-8000-${String(compteurId).padStart(12, "0")}`;
}

function comparer(a: unknown, b: unknown) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number" || typeof b === "number") return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function valeurTexte(v: string): unknown {
  if (v === "null") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return v;
}

function egal(a: unknown, b: unknown) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return String(a) === String(b);
}

function filtreOperateur(col: string, op: string, val: unknown): Filtre {
  switch (op) {
    case "eq":
      return (l) => egal(l[col], val);
    case "neq":
      return (l) => l[col] !== null && l[col] !== undefined && !egal(l[col], val);
    case "is":
      return (l) => (val === null ? l[col] === null || l[col] === undefined : l[col] === val);
    case "in": {
      const liste = Array.isArray(val) ? val : String(val).replace(/^\(|\)$/g, "").split(",").map((x) => valeurTexte(x.trim().replace(/^"|"$/g, "")));
      return (l) => liste.some((x) => egal(l[col], x));
    }
    case "gt":
      return (l) => l[col] !== null && l[col] !== undefined && comparer(l[col], val) > 0;
    case "gte":
      return (l) => l[col] !== null && l[col] !== undefined && comparer(l[col], val) >= 0;
    case "lt":
      return (l) => l[col] !== null && l[col] !== undefined && comparer(l[col], val) < 0;
    case "lte":
      return (l) => l[col] !== null && l[col] !== undefined && comparer(l[col], val) <= 0;
    case "contains":
      return (l) => Array.isArray(l[col]) && (val as unknown[]).every((x) => (l[col] as unknown[]).includes(x));
    case "overlaps":
      return (l) => Array.isArray(l[col]) && (val as unknown[]).some((x) => (l[col] as unknown[]).includes(x));
    case "ilike": {
      const re = new RegExp(`^${String(val).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "i");
      return (l) => typeof l[col] === "string" && re.test(l[col] as string);
    }
    default:
      throw new Error(`Opérateur non pris en charge : ${op}`);
  }
}

// Découpe « a.is.null,b.in.(x,y) » au niveau supérieur.
function decouper(expr: string) {
  const parties: string[] = [];
  let profondeur = 0;
  let courant = "";
  for (const c of expr) {
    if (c === "(") profondeur++;
    if (c === ")") profondeur--;
    if (c === "," && profondeur === 0) {
      parties.push(courant);
      courant = "";
    } else courant += c;
  }
  if (courant) parties.push(courant);
  return parties;
}

function filtreOu(expr: string): Filtre {
  const filtres = decouper(expr).map((p) => {
    const [col, ...reste] = p.split(".");
    let negation = false;
    if (reste[0] === "not") {
      negation = true;
      reste.shift();
    }
    const op = reste.shift()!;
    const val = reste.join(".");
    const f = filtreOperateur(col, op, op === "in" ? val : valeurTexte(val));
    return negation ? (l: Ligne) => !f(l) : f;
  });
  return (l) => filtres.some((f) => f(l));
}

// Valeurs par défaut des colonnes sur lesquelles le code filtre.
const DEFAUTS: Record<string, Ligne> = {
  restaurant_etablissements: { metier: "restaurant" },
  restaurant_commandes: { metier: "restaurant" },
  restaurant_paniers: { metier: "restaurant" },
};

export class BaseMemoire {
  tables: Record<string, Ligne[]> = {};
  appelsRpc: { nom: string; args: Record<string, unknown> }[] = [];
  fichiers = new Map<string, Buffer>();
  private horloge = 0;
  // Date des lignes insérées sans created_at (1er janvier 2026 par défaut).
  origineDates = Date.UTC(2026, 0, 1);

  constructor(
    private uniques: Record<string, ContrainteUnique[]> = {},
    private rpcs: Record<string, Rpc> = {}
  ) {}

  table(nom: string) {
    return (this.tables[nom] ??= []);
  }

  inserer(nom: string, ligne: Ligne) {
    this.horloge++;
    const complete = { id: nouvelId(), created_at: new Date(this.origineDates + this.horloge).toISOString(), ...DEFAUTS[nom], ...ligne };
    this.table(nom).push(complete);
    return complete;
  }

  private violation(nom: string, ligne: Ligne, ignorer?: Ligne) {
    for (const u of this.uniques[nom] ?? []) {
      if (u.si && !u.si(ligne)) continue;
      const autre = this.table(nom).find(
        (l) => l !== ignorer && (!u.si || u.si(l)) && u.colonnes.every((c) => l[c] !== null && l[c] !== undefined && egal(l[c], ligne[c]))
      );
      if (autre) return true;
    }
    return false;
  }

  client(): SupabaseClient {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- capturé par les fermetures du faux client
    const base = this;
    const constructeur = (nomTable: string) => {
      let operation: "select" | "insert" | "upsert" | "update" | "delete" = "select";
      let valeurs: unknown;
      let options: Record<string, unknown> = {};
      let compter = false;
      let tete = false;
      const filtres: Filtre[] = [];
      const tri: { col: string; asc: boolean }[] = [];
      let limite: number | null = null;
      let plage: [number, number] | null = null;
      let unique: "single" | "maybeSingle" | null = null;

      const executer = () => {
        const lignes = base.table(nomTable);
        const correspond = (l: Ligne) => filtres.every((f) => f(l));
        let resultat: Ligne[] = [];
        if (operation === "select") {
          resultat = lignes.filter(correspond);
        } else if (operation === "update") {
          for (const l of lignes.filter(correspond)) {
            const nouvelle = { ...l, ...(valeurs as Ligne) };
            if (base.violation(nomTable, nouvelle, l)) return { data: null, error: { code: "23505", message: "doublon" }, count: null };
            Object.assign(l, valeurs as Ligne);
            resultat.push(l);
          }
        } else if (operation === "delete") {
          const garder = lignes.filter((l) => !correspond(l));
          resultat = lignes.filter(correspond);
          base.tables[nomTable] = garder;
        } else {
          const liste = (Array.isArray(valeurs) ? valeurs : [valeurs]) as Ligne[];
          const conflit = typeof options.onConflict === "string" ? options.onConflict.split(",").map((c) => c.trim()) : null;
          for (const v of liste) {
            if (operation === "upsert" && conflit) {
              const existante = lignes.find((l) => conflit.every((c) => egal(l[c], v[c])));
              if (existante) {
                if (!options.ignoreDuplicates) {
                  Object.assign(existante, v);
                  resultat.push(existante);
                }
                continue;
              }
            }
            if (base.violation(nomTable, v)) return { data: null, error: { code: "23505", message: "doublon" }, count: null };
            resultat.push(base.inserer(nomTable, v));
          }
        }
        for (const t of [...tri].reverse()) resultat = [...resultat].sort((a, b) => (t.asc ? 1 : -1) * comparerTri(a[t.col], b[t.col]));
        if (plage) resultat = resultat.slice(plage[0], plage[1] + 1);
        if (limite !== null) resultat = resultat.slice(0, limite);
        const count = compter ? resultat.length : null;
        const copies = resultat.map((l) => ({ ...l }));
        if (unique === "single") {
          if (copies.length !== 1) return { data: null, error: { code: "PGRST116", message: "aucune ligne" }, count };
          return { data: copies[0], error: null, count };
        }
        if (unique === "maybeSingle") return { data: copies[0] ?? null, error: null, count };
        return { data: tete ? null : copies, error: null, count };
      };

      const b: Record<string, unknown> = {};
      b.select = (_colonnes?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count) compter = true;
        if (opts?.head) tete = true;
        return b;
      };
      for (const op of ["insert", "upsert", "update", "delete"] as const) {
        b[op] = (v?: unknown, o?: Record<string, unknown>) => {
          operation = op;
          valeurs = v;
          options = o ?? {};
          return b;
        };
      }
      for (const op of ["eq", "neq", "is", "in", "gt", "gte", "lt", "lte", "overlaps", "contains", "ilike"]) {
        b[op] = (col: string, val: unknown) => {
          filtres.push(filtreOperateur(col, op, val));
          return b;
        };
      }
      b.not = (col: string, op: string, val: unknown) => {
        const f = filtreOperateur(col, op, val);
        filtres.push((l) => !f(l));
        return b;
      };
      b.or = (expr: string) => {
        filtres.push(filtreOu(expr));
        return b;
      };
      b.order = (col: string, o?: { ascending?: boolean }) => {
        tri.push({ col, asc: o?.ascending !== false });
        return b;
      };
      b.limit = (n: number) => {
        limite = n;
        return b;
      };
      b.range = (a: number, z: number) => {
        plage = [a, z];
        return b;
      };
      b.single = () => {
        unique = "single";
        return Promise.resolve(executer());
      };
      b.maybeSingle = () => {
        unique = "maybeSingle";
        return Promise.resolve(executer());
      };
      b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(executer()).then(ok, ko);
      void tri;
      return b;
    };
    // Stockage minimal (fichiers en mémoire, clé « bucket/chemin »).
    const stockage = (bucket: string) => ({
      download: async (chemin: string) => {
        const f = base.fichiers.get(`${bucket}/${chemin}`);
        return f ? { data: new Blob([new Uint8Array(f)]), error: null } : { data: null, error: { message: "introuvable" } };
      },
      upload: async (chemin: string, contenu: Buffer | Uint8Array) => {
        base.fichiers.set(`${bucket}/${chemin}`, Buffer.from(contenu));
        return { data: { path: chemin }, error: null };
      },
      remove: async (chemins: string[]) => {
        for (const c of chemins) base.fichiers.delete(`${bucket}/${c}`);
        return { data: null, error: null };
      },
      createSignedUploadUrl: async (chemin: string) => ({ data: { path: chemin, token: "jeton" }, error: null }),
      createSignedUrls: async (chemins: string[]) => ({ data: chemins.map((c) => ({ path: c, signedUrl: `https://signe.invalid/${c}` })), error: null }),
    });
    const client = {
      storage: { from: stockage },
      from: (nom: string) => constructeur(nom),
      rpc: (nom: string, args: Record<string, unknown>) => {
        base.appelsRpc.push({ nom, args });
        const f = base.rpcs[nom];
        if (!f) return Promise.resolve({ data: null, error: null });
        const r = f(args, base);
        return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
      },
    };
    return client as unknown as SupabaseClient;
  }
}

function comparerTri(a: unknown, b: unknown) {
  const vide = (x: unknown) => x === null || x === undefined;
  if (vide(a) && vide(b)) return 0;
  if (vide(a)) return -1;
  if (vide(b)) return 1;
  return comparer(a, b);
}

// Fonction appliquer_mouvement_credits (migration 031), en mémoire.
export const rpcMouvementCredits: Rpc = (args, base) => {
  const g = args.p_gestionnaire as string;
  let compte = base.table("comptes_credits").find((c) => c.gestionnaire_id === g);
  if (!compte) compte = base.inserer("comptes_credits", { gestionnaire_id: g, solde: 0, seuil_alerte: null, alerte_le: null });
  const solde = Number(compte.solde);
  const montant = Number(args.p_montant);
  if (args.p_type === "debit" && args.p_bloquer && solde < montant) return { data: [{ mouvement_id: null, solde, refuse: true, doublon: false }] };
  const nouveau = solde + (args.p_type === "debit" ? -montant : montant);
  const doublon =
    args.p_reference_id &&
    base.table("mouvements_credits").some(
      (m) =>
        (args.p_type === "debit" && m.type === "debit" && m.reference_type === args.p_reference_type && m.reference_id === args.p_reference_id) ||
        (args.p_type === "remboursement" && m.type === "remboursement" && args.p_origine && m.mouvement_origine_id === args.p_origine)
    );
  if (doublon) return { data: [{ mouvement_id: null, solde, refuse: false, doublon: true }] };
  const m = base.inserer("mouvements_credits", {
    gestionnaire_id: g,
    type: args.p_type,
    montant,
    solde_apres: nouveau,
    motif: args.p_motif,
    module: args.p_module,
    action: args.p_action,
    reference_type: args.p_reference_type,
    reference_id: args.p_reference_id,
    cout_message_id: args.p_cout_message_id,
    mouvement_origine_id: args.p_origine,
    mode: args.p_mode,
  });
  compte.solde = nouveau;
  return { data: [{ mouvement_id: m.id, solde: nouveau, refuse: false, doublon: false }] };
};
