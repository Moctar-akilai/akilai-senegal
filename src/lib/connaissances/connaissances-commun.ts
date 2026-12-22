// ============================================================================
// Base de connaissances (migration 043) : limites, libellés, découpage du
// texte en passages et extraction du texte d'une page web. Module sans
// dépendance serveur (écran ET serveur).
// ============================================================================

export type TypeSource = "document" | "site" | "photo";
export type StatutSource = "en_attente" | "en_cours" | "pret" | "erreur";

export const LIMITES_CONNAISSANCES = {
  documents: 30, // documents et sites
  photos: 60,
  octetsDocument: 10 * 1024 * 1024,
  octetsPhoto: 5 * 1024 * 1024,
  caracteresDocument: 200_000,
  caracteresTotal: 1_000_000,
  pagesSite: 10,
  photosParReponse: 3,
} as const;

export const TYPES_DOCUMENT: Record<string, { extension: string; libelle: string }> = {
  "application/pdf": { extension: "pdf", libelle: "PDF" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { extension: "docx", libelle: "Word (DOCX)" },
  "text/plain": { extension: "txt", libelle: "Texte (TXT)" },
};
export const TYPES_PHOTO: Record<string, { extension: string }> = {
  "image/jpeg": { extension: "jpg" },
  "image/png": { extension: "png" },
  "image/webp": { extension: "webp" },
};

export const LIBELLE_STATUT_SOURCE: Record<StatutSource, string> = {
  en_attente: "En attente",
  en_cours: "Indexation en cours",
  pret: "Prêt",
  erreur: "Erreur",
};
export const TON_STATUT_SOURCE: Record<StatutSource, "neutre" | "attention" | "succes" | "erreur"> = {
  en_attente: "neutre",
  en_cours: "attention",
  pret: "succes",
  erreur: "erreur",
};

// Tranche facturée à l'indexation (tarif ia_indexation).
export const CARACTERES_PAR_TRANCHE = 20_000;
export function tranchesIndexation(caracteres: number) {
  return Math.max(1, Math.ceil(caracteres / CARACTERES_PAR_TRANCHE));
}

export const TAILLE_PASSAGE = 1200;
export const CHEVAUCHEMENT = 150;

// Nettoyage : espaces multiples, lignes vides répétées, caractères de contrôle.
export function nettoyerTexte(texte: string) {
  return texte
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Découpe en passages d'environ TAILLE_PASSAGE caractères, en respectant les
// paragraphes puis les phrases, avec un léger chevauchement pour ne pas
// couper une information en deux.
export function decouperTexte(texte: string, taille = TAILLE_PASSAGE, chevauchement = CHEVAUCHEMENT): string[] {
  const propre = nettoyerTexte(texte);
  if (!propre) return [];
  const morceaux: string[] = [];
  const unites = propre.split(/\n{2,}/).flatMap((p) => (p.length <= taille ? [p] : p.split(/(?<=[.!?;:])\s+|\n/)));
  let courant = "";
  const pousser = () => {
    const t = courant.trim();
    if (t) morceaux.push(t);
  };
  for (const brut of unites) {
    // Une phrase plus longue que la taille est coupée net.
    const parts = brut.length > taille ? brut.match(new RegExp(`[\\s\\S]{1,${taille}}`, "g")) ?? [] : [brut];
    for (const u of parts) {
      if (courant && courant.length + u.length + 1 > taille) {
        pousser();
        const reprise = courant.slice(-chevauchement);
        const debutMot = reprise.indexOf(" ");
        courant = debutMot >= 0 ? reprise.slice(debutMot + 1) : "";
      }
      courant = courant ? `${courant}\n${u}` : u;
    }
  }
  pousser();
  return morceaux;
}

const ENTITES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ecirc: "ê", ocirc: "ô", ucirc: "û", icirc: "î", rsquo: "’", lsquo: "‘", hellip: "…", euro: "€" };

function decoderEntites(t: string) {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    }
    return ENTITES[e.toLowerCase()] ?? m;
  });
}

// Texte lisible d'une page HTML : sans scripts, styles, menus, pieds de page
// ni formulaires ; titres et paragraphes séparés.
export function texteDepuisHtml(html: string): { titre: string | null; texte: string } {
  const titre = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  let corps = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  corps = corps
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|table|ul|ol|blockquote)>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, " ");
  return { titre: titre ? nettoyerTexte(decoderEntites(titre)).slice(0, 120) || null : null, texte: nettoyerTexte(decoderEntites(corps)) };
}

// Liens internes d'une page (même hôte), sans fichiers ni ancres.
export function liensInternes(html: string, base: URL): string[] {
  const vus = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1], base);
      if (u.hostname !== base.hostname || !/^https?:$/.test(u.protocol)) continue;
      if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4|mp3|docx?|xlsx?|css|js)$/i.test(u.pathname)) continue;
      if (/(login|connexion|panier|cart|checkout|compte|account|wp-admin|feed|tag\/|page\/\d)/i.test(u.pathname)) continue;
      u.hash = "";
      u.search = "";
      vus.add(u.toString());
    } catch {
      // lien illisible
    }
  }
  vus.delete(base.toString());
  // Pages principales d'abord : les chemins les plus courts.
  return [...vus].sort((a, b) => new URL(a).pathname.split("/").filter(Boolean).length - new URL(b).pathname.split("/").filter(Boolean).length || a.length - b.length);
}

// Adresse de site saisie par le client : https (ou http), domaine public.
export function adresseSiteValide(saisie: string): URL | null {
  const brut = saisie.trim();
  if (!brut || brut.length > 500) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(brut) ? brut : `https://${brut}`);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    if (u.port && u.port !== "443" && u.port !== "80") return null;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return null;
    if (/(^|\.)(localhost|local|internal|invalid|test)$/i.test(u.hostname)) return null;
    u.hash = "";
    return u;
  } catch {
    return null;
  }
}

export function validerEtiquettes(v: unknown): string[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 10) return null;
  const e = v.map((x) => (typeof x === "string" ? x.trim().toLowerCase().slice(0, 30) : "")).filter(Boolean);
  return [...new Set(e)];
}

export function libelleTaille(octets: number | null | undefined) {
  if (!octets) return "—";
  if (octets < 1024 * 1024) return `${Math.max(1, Math.round(octets / 1024))} Ko`;
  return `${(octets / 1024 / 1024).toFixed(1).replace(".", ",")} Mo`;
}
