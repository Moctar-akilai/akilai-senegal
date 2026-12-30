// Rejeu comparé, mot à mot : les tests de la version de référence sont joués
// deux fois, sur le code de référence puis sur le code actuel. Toutes les
// réponses de l'assistant, toutes les valeurs observées et l'état final de la
// base (messages, notifications, commandes…) doivent être identiques.
//
//   node scripts/rejeu/comparer.mjs [référence, origin/main par défaut] [--ignorer=colonne,colonne] [--paquets]
//
// --ignorer : colonnes ajoutées par l'étape (absentes de la référence).
// --paquets : la référence est jouée avec SES dépendances (npm ci de son
// package-lock.json). Obligatoire pour une mise à jour de paquets : sans cette
// option, les deux côtés utilisent les paquets installés ici.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const depot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const ref = args.find((a) => !a.startsWith("--")) ?? "origin/main";
// Paire de clés RSA générée par OpenSSL : jamais identique d'un passage à l'autre.
const ignorer = new Set(["cle_privee_chiffree", "cle_publique"].concat((args.find((a) => a.startsWith("--ignorer="))?.slice(10) ?? "").split(",").filter(Boolean)));
const tmp = mkdtempSync(path.join(tmpdir(), "rejeu-"));
const racine = path.join(tmp, "reference");
const paquets = args.includes("--paquets");
// Avec --paquets : une deuxième copie des tests, pour les paquets actuels.
const racineActuelle = paquets ? path.join(tmp, "actuelle") : racine;
const git = (...a) => execFileSync("git", ["-C", depot, ...a], { encoding: "utf8" }).trim();

function jouer(racine, src, sortie) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [path.join(depot, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(depot, "scripts/rejeu/vitest.trace.config.ts"), "--silent", "--reporter=dot"], {
      cwd: racine,
      env: { ...process.env, REJEU_RACINE: racine, REJEU_SRC: src, REJEU_SORTIE: sortie },
    });
    let texte = "";
    p.stdout.on("data", (d) => (texte += d));
    p.stderr.on("data", (d) => (texte += d));
    p.on("close", (code) => ok({ code, texte }));
  });
}

const nettoyer = (v) => {
  if (Array.isArray(v)) return v.map(nettoyer);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !ignorer.has(k)).map(([k, x]) => [k, nettoyer(x)]));
  return v;
};
const normaliser = (ligne) => {
  const i = ligne.indexOf(" ");
  try {
    return `${ligne.slice(0, i)} ${JSON.stringify(nettoyer(JSON.parse(ligne.slice(i + 1))))}`;
  } catch {
    return ligne;
  }
};
const lire = (dossier) => Object.fromEntries(readdirSync(dossier).sort().map((f) => [f, JSON.parse(readFileSync(path.join(dossier, f), "utf8"))]));

let echec = false;
try {
  git("worktree", "add", "--detach", racine, ref);
  if (paquets) {
    git("worktree", "add", "--detach", racineActuelle, ref);
    execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: racine, stdio: ["ignore", "ignore", "inherit"] });
  }
  symlinkSync(path.join(depot, "node_modules"), path.join(racineActuelle, "node_modules"));
  // Base en mémoire actuelle (valeurs par défaut des nouvelles colonnes), la même des deux côtés.
  for (const r of new Set([racine, racineActuelle])) cpSync(path.join(depot, "tests/base-memoire.ts"), path.join(r, "tests/base-memoire.ts"));
  if (paquets) {
    const version = (r, n) => JSON.parse(readFileSync(path.join(r, "node_modules", n, "package.json"), "utf8")).version;
    for (const n of ["next", "axios", "zod", "qs"]) console.log(`${n} : ${version(racine, n)} → ${version(racineActuelle, n)}`);
  }
  const [avant, apres] = await Promise.all([jouer(racine, path.join(racine, "src"), path.join(tmp, "avant")), jouer(racineActuelle, path.join(depot, "src"), path.join(tmp, "apres"))]);
  for (const [nom, r] of [["référence", avant], ["code actuel", apres]]) if (r.code) {
    console.log(`Tests en échec (${nom}) :\n${r.texte.slice(-3000)}`);
    echec = true;
  }
  const [a, b] = [lire(path.join(tmp, "avant")), lire(path.join(tmp, "apres"))];
  const bilan = { fichiers: 0, tests: 0, valeurs: 0, reponses: 0, bases: 0, ecarts: 0 };
  // Tous les écarts comptés par test, même au-delà des 15 affichés.
  const parTest = new Map();
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    bilan.fichiers++;
    for (const t of new Set([...Object.keys(a[f] ?? {}), ...Object.keys(b[f] ?? {})])) {
      bilan.tests++;
      const [x, y] = [a[f]?.[t] ?? [], b[f]?.[t] ?? []];
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        bilan.valeurs++;
        if (x[i]?.startsWith("réponse ")) bilan.reponses++;
        if (x[i]?.startsWith("base ")) bilan.bases++;
        const [u, v] = [normaliser(x[i] ?? "(absent)"), normaliser(y[i] ?? "(absent)")];
        if (u === v) continue;
        echec = true;
        const cle = `${f} > ${t} : ${/^(réponse|base) /.exec(x[i] ?? y[i] ?? "")?.[1] ?? "valeur"}`;
        parTest.set(cle, (parTest.get(cle) ?? 0) + 1);
        if (++bilan.ecarts > 15) continue;
        let k = 0;
        while (u[k] === v[k]) k++;
        console.log(`\n✗ ${f} > ${t} (valeur ${i + 1})\n  avant : …${u.slice(Math.max(0, k - 80), k + 160)}\n  après : …${v.slice(Math.max(0, k - 80), k + 160)}`);
      }
    }
  }
  for (const [t, n] of parTest) console.log(`${n} écart(s) : ${t}`);
  console.log(`\nRéférence ${git("rev-parse", "--short", ref)} : ${bilan.fichiers} fichiers, ${bilan.tests} tests, ${bilan.valeurs} valeurs comparées (dont ${bilan.reponses} réponses complètes de l'assistant et ${bilan.bases} états de base), ${bilan.ecarts} écart(s).`);
} finally {
  for (const r of new Set([racine, racineActuelle])) git("worktree", "remove", "--force", r);
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(echec ? 1 : 0);
