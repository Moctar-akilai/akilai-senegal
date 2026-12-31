// Faux Supabase local (session, lecture des tables par l'API REST, images),
// rempli de données fictives : les vraies pages de l'application tournent
// dessus sans aucune modification du code. Les écritures sont ignorées.
import { createServer } from "node:http";

const PIXEL = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#c9d6ea"/></svg>');
const decouper = (s) => {
  const r = [];
  let n = 0;
  let mot = "";
  for (const c of s) {
    if (c === "(") n++;
    if (c === ")") n--;
    if (c === "," && !n) {
      r.push(mot);
      mot = "";
    } else mot += c;
  }
  return mot ? [...r, mot] : r;
};
const comparer = (a, b) => (typeof a === "number" ? a - Number(b) : /^\d{4}-\d\d-\d\dT/.test(String(a)) ? Date.parse(a) - Date.parse(b) : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const dans = (v) => decouper(v.slice(1, -1)).map((x) => x.replace(/^"|"$/g, ""));

function verifie(ligne, colonne, expression) {
  const [, op, valeur] = /^(\w+)\.(.*)$/s.exec(expression) ?? [];
  const v = ligne[colonne] ?? null;
  switch (op) {
    case "not":
      return !verifie(ligne, colonne, valeur);
    case "eq":
      return v !== null && String(v) === valeur;
    case "neq":
      return v !== null && String(v) !== valeur;
    case "is":
      return String(v) === valeur;
    case "in":
      return v !== null && dans(valeur).includes(String(v));
    case "gt":
      return v !== null && comparer(v, valeur) > 0;
    case "gte":
      return v !== null && comparer(v, valeur) >= 0;
    case "lt":
      return v !== null && comparer(v, valeur) < 0;
    case "lte":
      return v !== null && comparer(v, valeur) <= 0;
    case "ilike":
    case "like":
      return String(v ?? "").toLowerCase().includes(valeur.replace(/[%*]/g, "").toLowerCase());
    default:
      return true;
  }
}
const ou = (ligne, texte) =>
  dans(texte).some((c) => {
    const m = /^(\w+)\.(.*)$/s.exec(c);
    return m[1] === "and" || c.startsWith("and(") ? true : verifie(ligne, m[1], m[2]);
  });

export function lancerFauxSupabase({ port, utilisateur, tables, rpc = {} }) {
  const inconnues = new Set();
  const projeter = (ligne, select) => {
    if (!select || select === "*") return ligne;
    const r = {};
    for (const brut of decouper(select.replace(/\s+/g, ""))) {
      const m = /^(?:(\w+):)?(\w+)(?:!\w+)?\((.*)\)$/.exec(brut);
      if (!m) {
        if (brut === "*") Object.assign(r, ligne);
        else {
          const [alias, nom] = brut.includes(":") ? brut.split(":") : [brut, brut];
          r[alias] = ligne[nom] ?? null;
        }
        continue;
      }
      const [, alias, nom, colonnes] = m;
      const cle = { contacts: "contact_id", automatisations: "automatisation_id" }[nom];
      const liee = cle ? (tables[nom] ?? []).find((l) => l.id === ligne[cle]) : null;
      r[alias ?? nom] = cle ? (liee ? projeter(liee, colonnes) : null) : (ligne[nom] ?? []);
    }
    return r;
  };
  const serveur = createServer((req, res) => {
    const url = new URL(req.url, "http://local");
    const json = (corps, statut = 200, entetes = {}) => {
      res.writeHead(statut, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*", ...entetes });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify(corps));
    };
    if (req.method === "OPTIONS") return json({});
    if (url.pathname === "/auth/v1/user") return json(utilisateur);
    if (url.pathname.startsWith("/storage/")) {
      if (url.pathname.includes("/object/sign/") && req.method === "POST") {
        let corps = "";
        req.on("data", (d) => (corps += d));
        req.on("end", () => {
          const { paths } = JSON.parse(corps || "{}");
          const signe = (p) => ({ path: p, error: null, signedURL: "/object/image.svg", signedUrl: "/object/image.svg" });
          json(paths ? paths.map(signe) : signe(""));
        });
        return;
      }
      res.writeHead(200, { "content-type": "image/svg+xml" });
      return res.end(PIXEL);
    }
    const nom = url.pathname.replace("/rest/v1/", "");
    if (nom.startsWith("rpc/")) return json(rpc[nom.slice(4)] ?? null);
    if (req.method !== "GET" && req.method !== "HEAD") return json([]);
    if (!tables[nom]) inconnues.add(nom);
    let lignes = tables[nom] ?? [];
    for (const [k, v] of url.searchParams) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
      lignes = lignes.filter((l) => (k === "or" ? ou(l, v) : verifie(l, k, v)));
    }
    const tri = (url.searchParams.get("order") ?? "").split(",").filter(Boolean).map((t) => t.split("."));
    lignes = [...lignes].sort((a, b) => {
      for (const [c, sens] of tri) {
        const x = a[c] ?? null;
        const y = b[c] ?? null;
        const d = x === null || y === null ? (x === y ? 0 : x === null ? 1 : -1) : comparer(x, y);
        if (d) return sens === "desc" ? -d : d;
      }
      return 0;
    });
    const total = lignes.length;
    const debut = Number(url.searchParams.get("offset") ?? 0);
    lignes = lignes.slice(debut, debut + Number(url.searchParams.get("limit") ?? 1000)).map((l) => projeter(l, url.searchParams.get("select")));
    if (/pgrst\.object/.test(req.headers.accept ?? "")) return lignes.length ? json(lignes[0]) : json({ code: "PGRST116", message: "aucune ligne", details: "The result contains 0 rows" }, 406);
    return json(lignes, 200, { "content-range": `0-${Math.max(0, lignes.length - 1)}/${total}` });
  });
  return new Promise((ok) => serveur.listen(port, "127.0.0.1", () => ok({ fermer: () => serveur.close(), inconnues })));
}
