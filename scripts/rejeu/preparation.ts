import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeEach, expect, vi } from "vitest";
import { etat, noter } from "./trace";

// Hasard rendu reproductible : deux passages sur le même code donnent
// exactement le même journal (codes, jetons, identifiants, chiffrement).
const hasard = vi.hoisted(() => {
  let n = 0;
  const suivant = () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n >>> 16;
  };
  return {
    remettre: () => void (n = 0),
    octets: (taille: number) => Buffer.from(Array.from({ length: taille }, () => suivant() & 255)),
    fraction: () => ((suivant() << 8) ^ suivant()) / 2 ** 24,
  };
});
const uuid = () => {
  const h = hasard.octets(16).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
};
for (const nom of ["crypto", "node:crypto"]) {
  vi.doMock(nom, async () => {
    const vrai = await vi.importActual<typeof import("node:crypto")>("node:crypto");
    const faux = {
      ...vrai,
      randomUUID: uuid,
      randomBytes: (t: number) => hasard.octets(t),
      randomInt: (a: number, b?: number) => (b === undefined ? Math.floor(hasard.fraction() * a) : a + Math.floor(hasard.fraction() * (b - a))),
    };
    return { ...faux, default: faux };
  });
}

// Toute réponse de l'assistant est notée en entier (texte, boutons, listes,
// messages envoyés avant, carte), même si le test ne la vérifie pas.
vi.mock("@/lib/assistant/ia", async (original) => {
  const m = (await original()) as Record<string, unknown>;
  const vraie = m.genererReponseAssistant as (...a: unknown[]) => Promise<unknown>;
  return {
    ...m,
    genererReponseAssistant: async (...a: unknown[]) => {
      const r = await vraie(...a);
      noter("réponse", r);
      return r;
    },
  };
});

Object.defineProperty(globalThis.crypto, "randomUUID", { value: uuid, configurable: true });
Object.defineProperty(globalThis.crypto, "getRandomValues", {
  value: (t: Uint8Array) => {
    t.set(hasard.octets(t.length));
    return t;
  },
  configurable: true,
});

// Horloge reproductible : même départ à chaque test, 1 ms par lecture.
const VraieDate = globalThis.Date;
const DEPART = VraieDate.UTC(2026, 11, 30, 12, 0, 0);
let instant = DEPART;
class DateReproductible extends VraieDate {
  constructor(...a: unknown[]) {
    if (a.length) super(...(a as [number]));
    else super(instant++);
  }
  static now() {
    return instant++;
  }
}

// Dès le chargement du fichier de test (constantes calculées à l'import).
globalThis.Date = DateReproductible as DateConstructor;

const { BaseMemoire } = (await import(path.join(process.env.REJEU_RACINE!, "tests/base-memoire.ts"))) as {
  BaseMemoire: { prototype: { client: () => unknown; tables: unknown; appelsRpc: unknown } };
};
const client = BaseMemoire.prototype.client;
BaseMemoire.prototype.client = function (this: { tables: unknown; appelsRpc: unknown }) {
  etat.bases.add(this);
  return client.call(this);
};

beforeEach(() => {
  hasard.remettre();
  instant = DEPART;
  globalThis.Date = DateReproductible as DateConstructor;
  vi.spyOn(Math, "random").mockImplementation(hasard.fraction);
  etat.bases.clear();
});
// État final de la base : messages, notifications, commandes, paiements…
afterEach(() => {
  for (const b of etat.bases) noter("base", { tables: b.tables, rpc: b.appelsRpc });
});
afterAll(() => {
  const fichier = path.basename(expect.getState().testPath ?? "inconnu");
  mkdirSync(process.env.REJEU_SORTIE!, { recursive: true });
  writeFileSync(path.join(process.env.REJEU_SORTIE!, `${fichier}.json`), JSON.stringify(etat.journal, null, 1));
});
