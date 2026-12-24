// ============================================================================
// Fuseaux horaires IANA (liste complète) et proposition d'un fuseau d'après
// l'adresse d'un établissement (migration 066). Sans dépendance serveur :
// utilisé par les Réglages (navigateur) et la validation (serveur). Les
// conversions (heure d'été/d'hiver comprises) passent par Intl, dans
// src/lib/fuseau.ts.
// ============================================================================

// Repli si Intl.supportedValuesOf n'existe pas (anciens navigateurs).
const REPLI = [
  "Africa/Abidjan", "Africa/Accra", "Africa/Algiers", "Africa/Bamako", "Africa/Brazzaville", "Africa/Casablanca", "Africa/Conakry", "Africa/Dakar",
  "Africa/Douala", "Africa/Kinshasa", "Africa/Lagos", "Africa/Libreville", "Africa/Lome", "Africa/Lubumbashi", "Africa/Nouakchott", "Africa/Ouagadougou",
  "Africa/Porto-Novo", "Africa/Niamey", "Africa/Tunis", "America/Cayenne", "America/Guadeloupe", "America/Martinique", "America/Montreal", "America/New_York",
  "America/Toronto", "Europe/Brussels", "Europe/Lisbon", "Europe/London", "Europe/Luxembourg", "Europe/Madrid", "Europe/Paris", "Europe/Zurich",
  "Indian/Mayotte", "Indian/Reunion", "Pacific/Noumea", "Pacific/Tahiti", "UTC",
];

export function listeFuseaux(): string[] {
  try {
    const liste = (Intl as unknown as { supportedValuesOf?: (cle: string) => string[] }).supportedValuesOf?.("timeZone");
    if (liste?.length) return liste.includes("UTC") ? liste : [...liste, "UTC"];
  } catch {
    // Repli plus bas.
  }
  return REPLI;
}

// Fuseau reconnu par Intl (donc par toutes les conversions de la plateforme).
export function estFuseauIana(v: unknown): v is string {
  if (typeof v !== "string" || !v || v.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(v)) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: v }).format(0);
    return true;
  } catch {
    return false;
  }
}

// « Europe/Paris » → « Paris », « America/Argentina/Buenos_Aires » → « Buenos Aires ».
export function villeDuFuseau(f: string) {
  return (f.split("/").pop() ?? f).replace(/_/g, " ");
}

// Décalage actuel, « UTC+1 », « UTC+5:30 », « UTC » (change avec l'heure d'été).
export function decalageFuseau(f: string, instant: Date = new Date()) {
  try {
    const nom = new Intl.DateTimeFormat("en-GB", { timeZone: f, timeZoneName: "shortOffset" }).formatToParts(instant).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
    return nom.replace(/^GMT/, "UTC").replace(/^UTC$/, "UTC");
  } catch {
    return "";
  }
}

// Heure actuelle dans le fuseau (« 14:05 »).
export function heureDansFuseau(f: string, instant: Date = new Date()) {
  try {
    return new Intl.DateTimeFormat("fr-FR", { timeZone: f, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
  } catch {
    return "";
  }
}

// Pays → fuseau (pays à un seul fuseau, ou fuseau de la capitale par défaut).
// Les mots-clés servent à reconnaître le pays dans le texte de l'adresse.
const PAYS: { fuseau: string; mots: RegExp }[] = [
  { fuseau: "Africa/Dakar", mots: /\b(senegal|dakar|thies|saint[- ]louis|ziguinchor|mbour|touba|kaolack|rufisque|pikine|guediawaye|saly)\b/ },
  { fuseau: "Africa/Abidjan", mots: /\b(cote d'ivoire|ivory coast|abidjan|yamoussoukro|bouake|cocody|plateau, abidjan|san[- ]pedro)\b/ },
  { fuseau: "Africa/Bamako", mots: /\b(mali|bamako)\b/ },
  { fuseau: "Africa/Ouagadougou", mots: /\b(burkina|ouagadougou|bobo[- ]dioulasso)\b/ },
  { fuseau: "Africa/Conakry", mots: /\b(guinee|guinea|conakry)\b/ },
  { fuseau: "Africa/Nouakchott", mots: /\b(mauritanie|mauritania|nouakchott)\b/ },
  { fuseau: "Africa/Lome", mots: /\b(togo|lome)\b/ },
  { fuseau: "Africa/Porto-Novo", mots: /\b(benin|cotonou|porto[- ]novo)\b/ },
  { fuseau: "Africa/Niamey", mots: /\b(niger|niamey)\b/ },
  { fuseau: "Africa/Douala", mots: /\b(cameroun|cameroon|douala|yaounde)\b/ },
  { fuseau: "Africa/Libreville", mots: /\b(gabon|libreville)\b/ },
  { fuseau: "Africa/Brazzaville", mots: /\b(congo[- ]brazzaville|brazzaville|pointe[- ]noire)\b/ },
  { fuseau: "Africa/Kinshasa", mots: /\b(kinshasa)\b/ },
  { fuseau: "Africa/Lubumbashi", mots: /\b(lubumbashi|goma|bukavu)\b/ },
  { fuseau: "Africa/Casablanca", mots: /\b(maroc|morocco|casablanca|rabat|marrakech|tanger|fes)\b/ },
  { fuseau: "Africa/Algiers", mots: /\b(algerie|algeria|alger|oran)\b/ },
  { fuseau: "Africa/Tunis", mots: /\b(tunisie|tunisia|tunis|sfax)\b/ },
  { fuseau: "Indian/Reunion", mots: /\b(reunion|saint[- ]denis 974|974\d\d)\b/ },
  { fuseau: "Indian/Mayotte", mots: /\b(mayotte|mamoudzou|976\d\d)\b/ },
  { fuseau: "America/Martinique", mots: /\b(martinique|fort[- ]de[- ]france|972\d\d)\b/ },
  { fuseau: "America/Guadeloupe", mots: /\b(guadeloupe|pointe[- ]a[- ]pitre|971\d\d)\b/ },
  { fuseau: "America/Cayenne", mots: /\b(guyane|cayenne|973\d\d)\b/ },
  { fuseau: "Pacific/Noumea", mots: /\b(nouvelle[- ]caledonie|noumea|988\d\d)\b/ },
  { fuseau: "Pacific/Tahiti", mots: /\b(polynesie|tahiti|papeete|987\d\d)\b/ },
  { fuseau: "Europe/Brussels", mots: /\b(belgique|belgium|bruxelles|brussels|liege|anvers|namur|charleroi)\b/ },
  { fuseau: "Europe/Zurich", mots: /\b(suisse|switzerland|geneve|lausanne|zurich|berne)\b/ },
  { fuseau: "Europe/Luxembourg", mots: /\b(luxembourg)\b/ },
  { fuseau: "Europe/London", mots: /\b(royaume[- ]uni|united kingdom|uk|england|london|londres)\b/ },
  { fuseau: "Europe/Madrid", mots: /\b(espagne|spain|madrid|barcelone|barcelona)\b/ },
  { fuseau: "Europe/Lisbon", mots: /\b(portugal|lisbonne|lisboa|porto)\b/ },
  { fuseau: "America/Toronto", mots: /\b(canada|quebec|montreal|toronto|ottawa)\b/ },
  { fuseau: "America/New_York", mots: /\b(etats[- ]unis|united states|usa|new york)\b/ },
  { fuseau: "Europe/Paris", mots: /\b(france|paris|lyon|marseille|toulouse|bordeaux|lille|nantes|nice|strasbourg|montpellier|rennes)\b/ },
];

// Zones par position (lat/lon), des plus précises aux plus larges : utile
// pour les pays à plusieurs fuseaux (France et outre-mer, RDC, Canada,
// États-Unis, Brésil…).
// `large` : zone approximative (Europe, Amérique du Nord) qui déborde sur les
// pays voisins ; le pays écrit dans l'adresse passe avant.
type Zone = { fuseau: string; la: [number, number]; lo: [number, number]; large?: boolean };
const ZONES: Zone[] = [
  { fuseau: "Indian/Reunion", la: [-21.5, -20.8], lo: [55.1, 55.9] },
  { fuseau: "Indian/Mayotte", la: [-13.1, -12.6], lo: [45, 45.4] },
  { fuseau: "America/Martinique", la: [14.3, 14.95], lo: [-61.3, -60.8] },
  { fuseau: "America/Guadeloupe", la: [15.8, 16.6], lo: [-61.9, -61] },
  { fuseau: "America/Cayenne", la: [2, 6], lo: [-54.7, -51.5] },
  { fuseau: "Pacific/Noumea", la: [-23, -19.5], lo: [163.5, 168.2] },
  { fuseau: "Pacific/Tahiti", la: [-18, -17.4], lo: [-149.7, -149] },
  { fuseau: "Atlantic/Canary", la: [27.5, 29.5], lo: [-18.3, -13.3] },
  { fuseau: "Africa/Dakar", la: [12.2, 16.8], lo: [-17.6, -11.3] },
  { fuseau: "Africa/Abidjan", la: [4.3, 10.8], lo: [-8.7, -2.4] },
  { fuseau: "Africa/Conakry", la: [7.1, 12.7], lo: [-15.1, -7.6] },
  { fuseau: "Africa/Ouagadougou", la: [9.4, 15.1], lo: [-5.6, 2.4] },
  { fuseau: "Africa/Bamako", la: [10.1, 25], lo: [-12.3, 4.3] },
  { fuseau: "Africa/Lome", la: [6, 11.2], lo: [-0.2, 1.8] },
  { fuseau: "Africa/Porto-Novo", la: [6.1, 12.5], lo: [0.7, 3.9] },
  { fuseau: "Africa/Douala", la: [1.6, 13.1], lo: [8.4, 16.2] },
  { fuseau: "Africa/Libreville", la: [-4, 2.3], lo: [8.6, 14.5] },
  { fuseau: "Africa/Kinshasa", la: [-13.5, 5.4], lo: [12.2, 20] },
  { fuseau: "Africa/Lubumbashi", la: [-13.5, 5.4], lo: [20, 31.4] },
  { fuseau: "Africa/Casablanca", la: [27.6, 35.95], lo: [-13.2, -1] },
  { fuseau: "Africa/Tunis", la: [30.2, 37.6], lo: [7.5, 11.6] },
  { fuseau: "Europe/Paris", la: [41.3, 51.1], lo: [-5.2, 9.6], large: true },
  { fuseau: "Europe/Lisbon", la: [36.9, 42.2], lo: [-9.6, -6.2], large: true },
  { fuseau: "Europe/Madrid", la: [36, 43.8], lo: [-9.3, 3.3], large: true },
  { fuseau: "Europe/Brussels", la: [49.5, 51.5], lo: [2.5, 6.4], large: true },
  { fuseau: "Europe/London", la: [49.9, 58.7], lo: [-8.2, 1.8], large: true },
  { fuseau: "America/Toronto", la: [41.6, 56], lo: [-90, -74.3], large: true },
  { fuseau: "America/Montreal", la: [44.9, 62.6], lo: [-79.8, -57], large: true },
  { fuseau: "America/New_York", la: [24.5, 47.5], lo: [-85, -66.9], large: true },
  { fuseau: "America/Chicago", la: [25.8, 49.4], lo: [-104, -85], large: true },
  { fuseau: "America/Denver", la: [31.3, 49], lo: [-114, -104], large: true },
  { fuseau: "America/Los_Angeles", la: [32.5, 49], lo: [-124.8, -114], large: true },
];

export const normaliserAdresse = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "'");

// Fuseau proposé pour un établissement : position de son adresse d'abord
// (précis pour les pays à plusieurs fuseaux), puis pays ou ville écrits dans
// l'adresse, puis code postal français à 5 chiffres, puis devise.
export function fuseauPropose(e: { adresse?: string | null; latitude?: number | null; longitude?: number | null; devise?: string | null }): string {
  const { latitude: la, longitude: lo } = e;
  const position = typeof la === "number" && typeof lo === "number" && Number.isFinite(la) && Number.isFinite(lo);
  const dans = (z: Zone) => position && la! >= z.la[0] && la! <= z.la[1] && lo! >= z.lo[0] && lo! <= z.lo[1];
  const precise = ZONES.find((z) => !z.large && dans(z));
  if (precise) return precise.fuseau;
  const texte = normaliserAdresse(e.adresse ?? "");
  const pays = texte.trim() ? PAYS.find((p) => p.mots.test(texte)) : null;
  if (pays) return pays.fuseau;
  const large = ZONES.find((z) => z.large && dans(z));
  if (large) return large.fuseau;
  if (/\b(0[1-9]|[1-8]\d|9[0-5])\d{3}\b/.test(texte)) return "Europe/Paris";
  return e.devise === "EUR" ? "Europe/Paris" : "Africa/Dakar";
}

// Pays (en français) des fuseaux, pour la recherche par pays. Les fuseaux
// absents restent trouvables par leur ville ou leur nom IANA.
const PAYS_DES_FUSEAUX: Record<string, string> = {
  "Africa/Dakar": "Sénégal", "Africa/Abidjan": "Côte d'Ivoire", "Africa/Bamako": "Mali", "Africa/Ouagadougou": "Burkina Faso",
  "Africa/Conakry": "Guinée", "Africa/Nouakchott": "Mauritanie", "Africa/Lome": "Togo", "Africa/Porto-Novo": "Bénin",
  "Africa/Niamey": "Niger", "Africa/Douala": "Cameroun", "Africa/Libreville": "Gabon", "Africa/Brazzaville": "Congo",
  "Africa/Kinshasa": "RD Congo", "Africa/Lubumbashi": "RD Congo", "Africa/Casablanca": "Maroc", "Africa/Algiers": "Algérie",
  "Africa/Tunis": "Tunisie", "Africa/Banjul": "Gambie", "Africa/Bissau": "Guinée-Bissau", "Africa/Freetown": "Sierra Leone",
  "Africa/Monrovia": "Liberia", "Africa/Accra": "Ghana", "Africa/Lagos": "Nigeria", "Africa/Ndjamena": "Tchad",
  "Africa/Bangui": "Centrafrique", "Africa/Malabo": "Guinée équatoriale", "Africa/Kigali": "Rwanda", "Africa/Bujumbura": "Burundi",
  "Africa/Cairo": "Égypte", "Africa/Nairobi": "Kenya", "Africa/Johannesburg": "Afrique du Sud", "Africa/Djibouti": "Djibouti",
  "Indian/Antananarivo": "Madagascar", "Indian/Comoro": "Comores", "Indian/Mauritius": "Maurice", "Indian/Reunion": "La Réunion (France)",
  "Indian/Mayotte": "Mayotte (France)", "Atlantic/Cape_Verde": "Cap-Vert", "Europe/Paris": "France", "Europe/Brussels": "Belgique",
  "Europe/Zurich": "Suisse", "Europe/Luxembourg": "Luxembourg", "Europe/Monaco": "Monaco", "Europe/London": "Royaume-Uni",
  "Europe/Madrid": "Espagne", "Atlantic/Canary": "Espagne (Canaries)", "Europe/Lisbon": "Portugal", "Europe/Rome": "Italie",
  "Europe/Berlin": "Allemagne", "Europe/Amsterdam": "Pays-Bas", "Europe/Dublin": "Irlande", "Europe/Vienna": "Autriche",
  "Europe/Istanbul": "Turquie", "America/Martinique": "Martinique (France)", "America/Guadeloupe": "Guadeloupe (France)",
  "America/Cayenne": "Guyane (France)", "America/Port-au-Prince": "Haïti", "Pacific/Noumea": "Nouvelle-Calédonie (France)",
  "Pacific/Tahiti": "Polynésie française", "America/Toronto": "Canada", "America/Montreal": "Canada", "America/Vancouver": "Canada",
  "America/New_York": "États-Unis", "America/Chicago": "États-Unis", "America/Denver": "États-Unis", "America/Los_Angeles": "États-Unis",
  "America/Sao_Paulo": "Brésil", "America/Mexico_City": "Mexique", "Asia/Dubai": "Émirats arabes unis", "Asia/Riyadh": "Arabie saoudite",
  "Asia/Beirut": "Liban", "Asia/Shanghai": "Chine", "Asia/Tokyo": "Japon", "Asia/Kolkata": "Inde", "Australia/Sydney": "Australie",
  UTC: "Temps universel",
};

export const paysDuFuseau = (f: string) => PAYS_DES_FUSEAUX[f] ?? null;

// Libellé d'un fuseau : « Paris — France (Europe/Paris) ».
export function libelleFuseauIana(f: string) {
  const pays = paysDuFuseau(f);
  return `${villeDuFuseau(f)}${pays ? ` — ${pays}` : ""} (${f})`;
}

// Recherche par ville, pays ou nom IANA, sans accents ni casse.
export function chercherFuseaux(recherche: string, liste: string[] = listeFuseaux(), max = 50): string[] {
  const q = normaliserAdresse(recherche).trim().replace(/[\s_]+/g, " ");
  if (!q) return liste.slice(0, max);
  const r: string[] = [];
  for (const f of liste) {
    const texte = normaliserAdresse(`${f.replace(/_/g, " ")} ${paysDuFuseau(f) ?? ""}`);
    if (texte.includes(q)) r.push(f);
    if (r.length >= max) break;
  }
  return r;
}

// --- Pays du compte (migration 067) -------------------------------------------
// Code ISO, nom, indicatif téléphonique et fuseaux (le premier est proposé ;
// pour un pays à plusieurs fuseaux, celui du navigateur l'emporte s'il en fait
// partie).
export type PaysCompte = { code: string; nom: string; indicatif: string; fuseaux: string[] };
export const PAYS_COMPTE: PaysCompte[] = [
  { code: "SN", nom: "Sénégal", indicatif: "221", fuseaux: ["Africa/Dakar"] },
  { code: "FR", nom: "France", indicatif: "33", fuseaux: ["Europe/Paris"] },
  { code: "CI", nom: "Côte d'Ivoire", indicatif: "225", fuseaux: ["Africa/Abidjan"] },
  { code: "ML", nom: "Mali", indicatif: "223", fuseaux: ["Africa/Bamako"] },
  { code: "BF", nom: "Burkina Faso", indicatif: "226", fuseaux: ["Africa/Ouagadougou"] },
  { code: "GN", nom: "Guinée", indicatif: "224", fuseaux: ["Africa/Conakry"] },
  { code: "MR", nom: "Mauritanie", indicatif: "222", fuseaux: ["Africa/Nouakchott"] },
  { code: "GM", nom: "Gambie", indicatif: "220", fuseaux: ["Africa/Banjul"] },
  { code: "GW", nom: "Guinée-Bissau", indicatif: "245", fuseaux: ["Africa/Bissau"] },
  { code: "CV", nom: "Cap-Vert", indicatif: "238", fuseaux: ["Atlantic/Cape_Verde"] },
  { code: "TG", nom: "Togo", indicatif: "228", fuseaux: ["Africa/Lome"] },
  { code: "BJ", nom: "Bénin", indicatif: "229", fuseaux: ["Africa/Porto-Novo"] },
  { code: "NE", nom: "Niger", indicatif: "227", fuseaux: ["Africa/Niamey"] },
  { code: "GH", nom: "Ghana", indicatif: "233", fuseaux: ["Africa/Accra"] },
  { code: "NG", nom: "Nigeria", indicatif: "234", fuseaux: ["Africa/Lagos"] },
  { code: "CM", nom: "Cameroun", indicatif: "237", fuseaux: ["Africa/Douala"] },
  { code: "GA", nom: "Gabon", indicatif: "241", fuseaux: ["Africa/Libreville"] },
  { code: "CG", nom: "Congo", indicatif: "242", fuseaux: ["Africa/Brazzaville"] },
  { code: "CD", nom: "RD Congo", indicatif: "243", fuseaux: ["Africa/Kinshasa", "Africa/Lubumbashi"] },
  { code: "TD", nom: "Tchad", indicatif: "235", fuseaux: ["Africa/Ndjamena"] },
  { code: "CF", nom: "Centrafrique", indicatif: "236", fuseaux: ["Africa/Bangui"] },
  { code: "RW", nom: "Rwanda", indicatif: "250", fuseaux: ["Africa/Kigali"] },
  { code: "BI", nom: "Burundi", indicatif: "257", fuseaux: ["Africa/Bujumbura"] },
  { code: "DJ", nom: "Djibouti", indicatif: "253", fuseaux: ["Africa/Djibouti"] },
  { code: "MG", nom: "Madagascar", indicatif: "261", fuseaux: ["Indian/Antananarivo"] },
  { code: "KM", nom: "Comores", indicatif: "269", fuseaux: ["Indian/Comoro"] },
  { code: "MU", nom: "Maurice", indicatif: "230", fuseaux: ["Indian/Mauritius"] },
  { code: "MA", nom: "Maroc", indicatif: "212", fuseaux: ["Africa/Casablanca"] },
  { code: "DZ", nom: "Algérie", indicatif: "213", fuseaux: ["Africa/Algiers"] },
  { code: "TN", nom: "Tunisie", indicatif: "216", fuseaux: ["Africa/Tunis"] },
  { code: "BE", nom: "Belgique", indicatif: "32", fuseaux: ["Europe/Brussels"] },
  { code: "CH", nom: "Suisse", indicatif: "41", fuseaux: ["Europe/Zurich"] },
  { code: "LU", nom: "Luxembourg", indicatif: "352", fuseaux: ["Europe/Luxembourg"] },
  { code: "MC", nom: "Monaco", indicatif: "377", fuseaux: ["Europe/Monaco"] },
  { code: "GB", nom: "Royaume-Uni", indicatif: "44", fuseaux: ["Europe/London"] },
  { code: "ES", nom: "Espagne", indicatif: "34", fuseaux: ["Europe/Madrid", "Atlantic/Canary"] },
  { code: "PT", nom: "Portugal", indicatif: "351", fuseaux: ["Europe/Lisbon", "Atlantic/Azores"] },
  { code: "IT", nom: "Italie", indicatif: "39", fuseaux: ["Europe/Rome"] },
  { code: "DE", nom: "Allemagne", indicatif: "49", fuseaux: ["Europe/Berlin"] },
  { code: "NL", nom: "Pays-Bas", indicatif: "31", fuseaux: ["Europe/Amsterdam"] },
  { code: "CA", nom: "Canada", indicatif: "1", fuseaux: ["America/Toronto", "America/Halifax", "America/Winnipeg", "America/Edmonton", "America/Vancouver"] },
  { code: "US", nom: "États-Unis", indicatif: "1", fuseaux: ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"] },
  { code: "HT", nom: "Haïti", indicatif: "509", fuseaux: ["America/Port-au-Prince"] },
  { code: "AE", nom: "Émirats arabes unis", indicatif: "971", fuseaux: ["Asia/Dubai"] },
  { code: "LB", nom: "Liban", indicatif: "961", fuseaux: ["Asia/Beirut"] },
];

// Départements et collectivités d'outre-mer : pays FR, fuseau propre.
const OUTRE_MER: Record<string, string> = { "262": "Indian/Reunion", "590": "America/Guadeloupe", "594": "America/Cayenne", "596": "America/Martinique", "687": "Pacific/Noumea", "689": "Pacific/Tahiti" };

export const paysCompte = (code: string | null | undefined) => PAYS_COMPTE.find((p) => p.code === code) ?? null;

// Fuseau proposé pour un compte d'après son pays (et le fuseau du navigateur
// quand il appartient à ce pays : Canada, États-Unis, RDC, outre-mer…).
export function fuseauPourPays(code: string | null | undefined, navigateur?: string | null): string | null {
  const p = paysCompte(code);
  if (!p) return navigateur && estFuseauIana(navigateur) ? navigateur : null;
  if (navigateur && (p.fuseaux.includes(navigateur) || (p.code === "FR" && Object.values(OUTRE_MER).includes(navigateur)))) return navigateur;
  return p.fuseaux[0];
}

// Pays d'après un numéro de téléphone international (+33…, 00221…).
export function paysDepuisTelephone(tel: string | null | undefined): { pays: string; fuseau: string } | null {
  const chiffres = (tel ?? "").replace(/[\s.()-]/g, "").replace(/^00/, "+");
  if (!chiffres.startsWith("+")) return null;
  const n = chiffres.slice(1);
  for (const [ind, fuseau] of Object.entries(OUTRE_MER)) if (n.startsWith(ind)) return { pays: "FR", fuseau };
  // Indicatif le plus long d'abord (« 1 » en dernier).
  const p = [...PAYS_COMPTE].sort((a, b) => b.indicatif.length - a.indicatif.length).find((x) => n.startsWith(x.indicatif));
  return p ? { pays: p.code, fuseau: p.fuseaux[0] } : null;
}

// Fuseau proposé pour un compte : pays déclaré, sinon téléphone, sinon
// navigateur, sinon Dakar.
export function fuseauProposeCompte(e: { pays?: string | null; telephone?: string | null; navigateur?: string | null }): string {
  const pays = paysCompte(e.pays) ? e.pays : paysDepuisTelephone(e.telephone)?.pays;
  if (pays) return fuseauPourPays(pays, e.navigateur) ?? "Africa/Dakar";
  return estFuseauIana(e.navigateur) ? e.navigateur! : "Africa/Dakar";
}
