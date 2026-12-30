import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Configuration du rejeu comparé (scripts/rejeu/comparer.mjs) : les tests de
// la version de référence sont joués sur le code indiqué par REJEU_SRC, et
// tout ce qu'ils observent est noté dans REJEU_SORTIE.
const ici = path.dirname(fileURLToPath(import.meta.url));
const racine = process.env.REJEU_RACINE!;

export default defineConfig({
  root: racine,
  resolve: { alias: { "@": process.env.REJEU_SRC! } },
  plugins: [
    {
      name: "rejeu-expect",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith(".test.ts")) return null;
        // Chaque valeur passée à expect() est notée (textes complets, même
        // quand le test n'en vérifie qu'une partie).
        const r = code.replace(/import \{([^}]*)\} from "vitest";/, (_t, noms: string) => {
          const reste = noms.split(",").map((n) => n.trim()).filter((n) => n && n !== "expect");
          return `import { ${reste.join(", ")} } from "vitest"; import { expect } from ${JSON.stringify(path.join(ici, "trace.ts"))};`;
        });
        // Durée réelle mesurée : incompatible avec l'horloge figée.
        return { code: r.replace('it("Nominatim : jamais plus d', 'it.skip("Nominatim : jamais plus d'), map: null };
      },
    },
  ],
  test: {
    include: ["tests/**/*.test.ts"],
    // Mesure de durées réelles, sans message : incompatible avec l'horloge figée.
    exclude: ["tests/performance.test.ts"],
    environment: "node",
    setupFiles: [path.join(ici, "preparation.ts")],
    server: { deps: { inline: [/scripts\/rejeu/] } },
  },
});
