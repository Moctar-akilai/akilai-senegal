import type { SupabaseClient } from "@supabase/supabase-js";

// Faux client Supabase minimal pour les tests : chaque requête construite
// avec from(...)… est enregistrée, puis résolue par la fonction `repondre`
// fournie par le test.

export type AppelSupabase = {
  table?: string;
  rpc?: string;
  args?: unknown;
  operation: "select" | "insert" | "upsert" | "update" | "delete" | "rpc";
  valeurs?: unknown;
  options?: unknown;
  filtres: [string, ...unknown[]][];
  unique?: "single" | "maybeSingle";
};

export type ReponseSupabase = { data?: unknown; error?: { code?: string; message?: string } | null; count?: number };

export function creerFauxSupabase(repondre: (appel: AppelSupabase) => ReponseSupabase | undefined) {
  const appels: AppelSupabase[] = [];

  function resoudre(appel: AppelSupabase) {
    appels.push(appel);
    const r = repondre(appel) ?? {};
    return Promise.resolve({ data: r.data ?? null, error: r.error ?? null, count: r.count ?? null });
  }

  function constructeur(table: string) {
    const appel: AppelSupabase = { table, operation: "select", filtres: [] };
    let operationFixee = false;
    const b: Record<string, unknown> = {};
    const filtre =
      (nom: string) =>
      (...args: unknown[]) => {
        appel.filtres.push([nom, ...args]);
        return b;
      };
    b.select = (...args: unknown[]) => {
      if (!operationFixee) {
        appel.operation = "select";
        appel.options = args[1];
        operationFixee = true;
      }
      return b;
    };
    for (const op of ["insert", "upsert", "update", "delete"] as const) {
      b[op] = (valeurs?: unknown, options?: unknown) => {
        appel.operation = op;
        appel.valeurs = valeurs;
        appel.options = options;
        operationFixee = true;
        return b;
      };
    }
    for (const nom of ["eq", "neq", "in", "is", "gte", "lt", "lte", "or", "order", "limit"]) b[nom] = filtre(nom);
    b.single = () => {
      appel.unique = "single";
      return resoudre(appel);
    };
    b.maybeSingle = () => {
      appel.unique = "maybeSingle";
      return resoudre(appel);
    };
    b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => resoudre(appel).then(ok, ko);
    return b;
  }

  const client = {
    from: (table: string) => constructeur(table),
    rpc: (nom: string, args: unknown) => resoudre({ rpc: nom, args, operation: "rpc", filtres: [] }),
    storage: { from: () => ({ upload: async () => ({ data: null, error: null }) }) },
  };

  return { client: client as unknown as SupabaseClient, appels };
}
