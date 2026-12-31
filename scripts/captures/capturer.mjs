// Captures des vraies pages du tableau de bord avec des données fictives.
//
//   node scripts/captures/capturer.mjs <dossier de sortie> [référence, origin/main par défaut] [--ecrans=nom,nom]
//
// 1. Restaurant avant (référence git) et après (code actuel), comparés pixel
//    à pixel : le Restaurant ne doit pas changer.
// 2. Restaurant et Commerce côte à côte (code actuel) : mêmes écrans, seul le
//    contenu du métier change.
// Rien n'est modifié dans le dépôt : deux copies temporaires sont construites,
// face à un faux Supabase local (aucune base réelle, aucun appel externe).
// La version de référence construite est gardée dans le dossier temporaire du
// système (une par commit) pour les passages suivants, comme le code actuel
// tant qu'il ne change pas.
// Un nouvel écran partagé = une ligne dans PAIRES ou RESTAURANT_SEUL.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { MAINTENANT, RPC, tables, UTILISATEUR } from "./donnees.mjs";
import { lancerFauxSupabase } from "./faux-supabase.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ici = path.dirname(fileURLToPath(import.meta.url));
const depot = path.resolve(ici, "../..");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!args[0]) throw new Error("Dossier de sortie manquant.");
const sortie = path.resolve(args[0]);
const ref = args[1] ?? "origin/main";
const choisis = process.argv.find((a) => a.startsWith("--ecrans="))?.slice(9).split(",");
const garder = ([nom]) => !choisis || choisis.includes(nom);
const SUPABASE = 54399;

const accepter = async (p) => p.getByRole("button", { name: /^Accepter$/ }).first().click();
const refuser = async (p) => p.getByRole("button", { name: /^Refuser$/ }).first().click();
const pauser = async (p) => p.getByRole("button", { name: /pause/i }).first().click();
// [nom, page Restaurant, page Commerce, action, { pause, seul : un seul module actif }]
const PAIRES = [
  ["commandes", "/restaurant/commandes", "/commerce/commandes"],
  ["commandes-accepter", "/restaurant/commandes", "/commerce/commandes", accepter],
  ["commandes-refuser", "/restaurant/commandes", "/commerce/commandes", refuser],
  ["commandes-historique", "/restaurant/commandes?vue=historique", "/commerce/commandes?vue=historique"],
  ["pause-fenetre", "/restaurant/commandes", "/commerce/commandes", pauser],
  ["pause-active", "/restaurant/commandes", "/commerce/commandes", null, { pause: true }],
  ["reglages-lieux", "/restaurant/reglages", "/commerce/reglages"],
  ["reglages-commandes", "/restaurant/reglages?vue=commandes", "/commerce/reglages?vue=commandes"],
  ["reglages-livraison", "/restaurant/reglages?vue=livraison", "/commerce/reglages?vue=livraison"],
  ["reglages-paiement", "/restaurant/reglages?vue=paiement", "/commerce/reglages?vue=paiement"],
  ["accueil", "", "", null, { seul: true }],
  ["menu-catalogue", "/restaurant/menu", "/commerce/catalogue"],
];
const RESTAURANT_SEUL = [
  ["apercu", "/restaurant"],
  ["reglages-experience", "/restaurant/reglages?vue=experience"],
];
const FORMATS = [
  ["ordinateur", { width: 1366, height: 768 }],
  ["telephone", { width: 390, height: 844 }],
];

const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${SUPABASE}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "x",
  SUPABASE_SERVICE_ROLE_KEY: "x",
  APP_URL: "https://app.akilai.sn",
  ENCRYPTION_KEY: "0".repeat(64),
  NEXT_TELEMETRY_DISABLED: "1",
  CAPTURES_MAINTENANT: MAINTENANT,
};
const jouer = (cmd, a, o) =>
  new Promise((ok, ko) => {
    const p = spawn(cmd, a, o);
    let t = "";
    p.stdout.on("data", (d) => (t += d));
    p.stderr.on("data", (d) => (t += d));
    p.on("close", (c) => (c ? ko(new Error(t.slice(-3000))) : ok(t)));
  });

const commit = execFileSync("git", ["-C", depot, "rev-parse", ref], { encoding: "utf8" }).trim();
// Empreinte du code actuel : une nouvelle construction seulement s'il a changé.
const empreinte = execFileSync("bash", ["-c", "git ls-files -co --exclude-standard -- src public package-lock.json next.config.ts postcss.config.mjs tsconfig.json | sort | xargs -d '\\n' sha1sum 2>/dev/null | sha1sum"], { cwd: depot, encoding: "utf8" });
const dossiers = { avant: path.join(tmpdir(), `captures-reference-${commit.slice(0, 12)}`), apres: path.join(tmpdir(), `captures-actuel-${empreinte.slice(0, 12)}`) };
const construit = (d) => existsSync(path.join(d, ".next", "BUILD_ID"));
const serveurs = [];
let faux;
let echec = false;
try {
  const aConstruire = Object.values(dossiers).filter((d) => !construit(d));
  if (!construit(dossiers.avant)) {
    rmSync(dossiers.avant, { recursive: true, force: true });
    mkdirSync(dossiers.avant);
    execFileSync("bash", ["-c", `git -C "${depot}" archive ${ref} | tar -x -C "${dossiers.avant}"`]);
  }
  if (!construit(dossiers.apres)) {
    rmSync(dossiers.apres, { recursive: true, force: true });
    cpSync(depot, dossiers.apres, { recursive: true, filter: (f) => !/^(node_modules|\.next|\.git)$/.test(path.relative(depot, f)) });
  }
  // Liens physiques : copie immédiate, sans place supplémentaire.
  for (const d of aConstruire) execFileSync("cp", ["-al", path.join(depot, "node_modules"), path.join(d, "node_modules")]);
  console.log(`Construction (${aConstruire.length} version(s))…`);
  await Promise.all(aConstruire.map((d) => jouer(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: d, env })));
  const donnees = tables();
  faux = await lancerFauxSupabase({ port: SUPABASE, utilisateur: UTILISATEUR, tables: donnees, rpc: RPC });
  const ports = { avant: 3121, apres: 3122 };
  for (const [v, d] of Object.entries(dossiers))
    serveurs.push(spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(ports[v])], { cwd: d, env: { ...env, NODE_OPTIONS: `--require ${path.join(ici, "horloge.cjs")}` }, stdio: ["ignore", "ignore", process.env.CAPTURES_JOURNAL ? "inherit" : "ignore"] }));
  for (const p of Object.values(ports)) for (let i = 0; i < 60 && !(await fetch(`http://127.0.0.1:${p}/login`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 500));

  const navigateur = await chromium.launch();
  const session = { access_token: "jeton", refresh_token: "x", token_type: "bearer", expires_in: 9e8, expires_at: 9e9, user: UTILISATEUR };
  const cookie = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  const contextes = {};
  for (const [f, viewport] of FORMATS)
    for (const v of Object.keys(ports)) {
      const c = await navigateur.newContext({ viewport, deviceScaleFactor: 2, locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce" });
      // Heure figée dans la page, minuteries intactes.
      await c.addInitScript((t) => {
        const Reelle = Date;
        window.Date = class extends Reelle {
          constructor(...a) {
            if (a.length) super(...a);
            else super(t);
          }
          static now() {
            return t;
          }
        };
      }, Date.parse(MAINTENANT));
      await c.addCookies([{ name: "sb-127-auth-token", value: cookie, url: `http://127.0.0.1:${ports[v]}` }]);
      contextes[f + v] = c;
    }
  const photo = async (fichier, format, version, chemin, action) => {
    const page = await contextes[format + version].newPage();
    page.setDefaultTimeout(8_000);
    const erreurs = [];
    page.on("pageerror", (e) => erreurs.push(e.message));
    const r = await page.goto(`http://127.0.0.1:${ports[version]}/dashboard${chemin}`, { waitUntil: "load" });
    // La page défile dans <main> : la fenêtre est agrandie à la hauteur du contenu.
    const hauteur = await page.evaluate(() => {
      const m = document.querySelector("main");
      return m ? m.scrollHeight - m.clientHeight : 0;
    });
    const v = page.viewportSize();
    if (hauteur > 0 && !action) await page.setViewportSize({ width: v.width, height: Math.min(v.height + hauteur, 4000) });
    await page.waitForTimeout(400);
    if (action) {
      await action(page).catch((e) => erreurs.push(e.message.split("\n")[0]));
      await page.waitForTimeout(400);
    }
    const deborde = await page.evaluate(() => document.querySelector("main")?.scrollWidth > document.querySelector("main")?.clientWidth + 1);
    // Zone « En direct » : dépend de la connexion temps réel, absente ici.
    await page.screenshot({ path: fichier, animations: "disabled" });
    if (r.status() !== 200 || erreurs.length || deborde) {
      echec = true;
      console.log(`✗ ${path.basename(fichier)} (${chemin}) : statut ${r.status()}${deborde ? ", déborde en largeur" : ""} ${erreurs.join(" | ")}`);
    }
    await page.close();
  };
  for (const d of ["avant-apres", "cote-a-cote", "vues"]) mkdirSync(path.join(sortie, d), { recursive: true });
  const vue = (n) => path.join(sortie, "vues", `${n}.png`);
  const taches = [];
  // Une étape par état de la base ; les captures d'une étape sont simultanées.
  for (const etat of ["normal", "pause", "restaurant", "commerce"]) {
    const seul = etat === "restaurant" || etat === "commerce";
    Object.assign(donnees, tables({ pause: etat === "pause", modules: seul ? [etat] : undefined }));
    const lot = [];
    for (const [format] of FORMATS) {
      for (const [nom, r, c, action, o] of PAIRES.filter(garder)) {
        if (seul !== !!o?.seul || (!seul && !!o?.pause !== (etat === "pause"))) continue;
        if (etat !== "commerce") {
        lot.push(() => photo(vue(`${nom}-${format}-restaurant-avant`), format, "avant", r, action));
        lot.push(() => photo(vue(`${nom}-${format}-restaurant-apres`), format, "apres", r, action));
        taches.push([nom, format, true]);
        }
        if (etat !== "restaurant") lot.push(() => photo(vue(`${nom}-${format}-commerce`), format, "apres", c, action));
      }
      if (etat === "normal")
        for (const [nom, r] of RESTAURANT_SEUL.filter(garder)) {
          lot.push(() => photo(vue(`${nom}-${format}-restaurant-avant`), format, "avant", r));
          lot.push(() => photo(vue(`${nom}-${format}-restaurant-apres`), format, "apres", r));
          taches.push([nom, format, false]);
        }
    }
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let t; (t = lot.shift()); ) await t();
    }));
  }
  await navigateur.close();

  const planche = async (gauche, droite, titres, fichier) => {
    const [a, b] = await Promise.all([gauche, droite].map((f) => sharp(f).metadata()));
    const l = Math.max(a.width, b.width);
    const h = Math.max(a.height, b.height);
    const bande = 72;
    const titre = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${2 * l + 32}" height="${bande}">${titres.map((t, i) => `<text x="${i * (l + 32) + 24}" y="48" font-family="sans-serif" font-size="34" font-weight="700" fill="#111">${t}</text>`).join("")}</svg>`);
    await sharp({ create: { width: 2 * l + 32, height: h + bande, channels: 3, background: "#e5e7eb" } })
      .composite([{ input: titre, left: 0, top: 0 }, { input: gauche, left: 0, top: bande }, { input: droite, left: l + 32, top: bande }])
      .png({ palette: true })
      .toFile(fichier);
  };
  for (const [nom, format, paire] of taches) {
    const [avant, apres] = [vue(`${nom}-${format}-restaurant-avant`), vue(`${nom}-${format}-restaurant-apres`)];
    const [a, b] = await Promise.all([avant, apres].map((f) => sharp(f).raw().toBuffer({ resolveWithObject: true })));
    let differents = a.info.width === b.info.width && a.info.height === b.info.height ? 0 : -1;
    if (!differents) for (let i = 0; i < a.data.length; i += a.info.channels) if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) differents++;
    if (differents) echec = true;
    console.log(`${differents ? "✗" : "✓"} Restaurant ${nom} (${format}) : ${differents < 0 ? "taille différente" : `${differents} pixel(s) différent(s)`}`);
    await planche(avant, apres, ["Restaurant avant", "Restaurant après"], path.join(sortie, "avant-apres", `${nom}-${format}.png`));
    if (paire) await planche(apres, vue(`${nom}-${format}-commerce`), ["Restaurant", "Commerce"], path.join(sortie, "cote-a-cote", `${nom}-${format}.png`));
  }
  if (process.env.CAPTURES_JOURNAL) console.log("Tables sans données :", [...faux.inconnues].join(", "));
} finally {
  for (const s of serveurs) s.kill();
  faux?.fermer();
}
process.exit(echec ? 1 : 0);
