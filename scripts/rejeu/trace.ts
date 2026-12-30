import { expect as expectVitest } from "vitest";

// Journal d'un fichier de test : nom du test → valeurs observées, dans l'ordre.
type Etat = { journal: Record<string, string[]>; bases: Set<{ tables: unknown; appelsRpc: unknown }> };
const g = globalThis as unknown as { __rejeu?: Etat };
export const etat: Etat = (g.__rejeu ??= { journal: {}, bases: new Set() });

function serialiser(v: unknown): string {
  const vus = new WeakSet<object>();
  const visiter = (x: unknown): unknown => {
    if (x === undefined) return "[undefined]";
    if (typeof x === "function") return "[fonction]";
    if (typeof x === "bigint" || typeof x === "symbol") return String(x);
    if (x === null || typeof x !== "object") return x;
    if (vus.has(x)) return "[déjà vu]";
    vus.add(x);
    if (x instanceof Date) return Number.isNaN(x.getTime()) ? "[date invalide]" : x.toISOString();
    if (x instanceof RegExp) return String(x);
    if (x instanceof Error) return { erreur: x.name, message: x.message };
    if (x instanceof Promise) return "[promesse]";
    if (ArrayBuffer.isView(x)) return `[octets ${x.byteLength}]`;
    if (x instanceof Map) return { map: [...x].map(visiter) };
    if (x instanceof Set) return { set: [...x].map(visiter) };
    if (Array.isArray(x)) return x.map(visiter);
    return Object.fromEntries(Object.keys(x).sort().map((k) => [k, visiter((x as Record<string, unknown>)[k])]));
  };
  return JSON.stringify(visiter(v)) ?? "[undefined]";
}

export function noter(origine: string, v: unknown) {
  const test = expectVitest.getState().currentTestName ?? "(hors test)";
  (etat.journal[test] ??= []).push(`${origine} ${serialiser(v)}`);
}

export const expect = new Proxy(expectVitest, {
  apply(cible, _ceci, args: unknown[]) {
    noter("expect", args[0]);
    return Reflect.apply(cible, undefined, args);
  },
});
