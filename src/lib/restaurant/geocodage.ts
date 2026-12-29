// ============================================================================
// Géocodage des adresses de livraison (R1-d), sans Google.
//
// Service choisi selon le pays de l'établissement (`paysEtablissement`) :
// - France : API Adresse de l'État (Base Adresse Nationale, servie par la
//   Géoplateforme de l'IGN), sans clé ;
// - autres pays (dont le Sénégal) : Geoapify (clé GEOAPIFY_API_KEY, variable
//   Vercel, envoyée dans le paramètre apiKey= exigé par Geoapify, jamais dans
//   les journaux) ;
// - en dernier recours, partout : OpenStreetMap Nominatim, dans le respect de
//   sa politique d'usage (1 requête par seconde au plus pour toute
//   l'application, User-Agent qui identifie AkilAI, résultats gardés en
//   cache, jamais d'autocomplétion).
// Un service qui ne répond pas (délai, erreur, aucun résultat) passe au
// suivant ; si aucun ne répond, l'adresse est gardée telle que saisie, comme
// avant : rien n'est bloquant. Résultats (y compris « aucun résultat ») gardés
// 10 minutes en mémoire. Journaux : nom du service et statut seulement,
// jamais l'adresse.
// ============================================================================

export type ResultatGeocodage = {
  latitude: number;
  longitude: number;
  adresse: string;
  code_postal: string | null;
  ville: string | null;
  precision: "exacte" | "approximative";
  // Numéro et rue du résultat (« 10 Rue de la Chapelle ») et nom de la rue
  // seul (« Rue de la Chapelle ») : comparés à la rue écrite par le client
  // (verifierGeocodage). null : le résultat n'est pas une rue (ville,
  // lieu-dit) ; absent : service qui ne le donne pas.
  rue?: string | null;
  nom_rue?: string | null;
  // Confiance du service entre 0 et 1 (score de l'API Adresse, confidence
  // de Geoapify) ; null : non fournie (Nominatim).
  score?: number | null;
};

export type ServiceGeocodage = "ban" | "geoapify" | "nominatim";

// Code pays ISO 3166-1 alpha-2 en minuscules (« fr », « sn »…).
export type Pays = string;

const CACHE = new Map<string, { r: ResultatGeocodage | null; le: number }>();
const DUREE_CACHE_MS = 10 * 60_000;

export const URL_BAN = "https://data.geopf.fr/geocodage/search";
export const URL_GEOAPIFY = "https://api.geoapify.com/v1/geocode/search";
export const URL_NOMINATIM = "https://nominatim.openstreetmap.org/search";
// Identification exigée par la politique de Nominatim.
export const USER_AGENT_GEOCODAGE = "AkilAI/1.0 (+https://app.akilai.sn)";

// Toujours disponible (API Adresse et Nominatim sont sans clé) ; coupé dans
// les tests et si GEOCODAGE_DESACTIVE=1.
export const geocodageDisponible = () => process.env.GEOCODAGE_DESACTIVE !== "1" && !process.env.VITEST;

// Pays de l'établissement : d'après la position de son adresse si elle est
// connue, sinon d'après sa devise (XOF → Sénégal, EUR → France).
export function paysEtablissement(origine: { latitude: number; longitude: number } | null, devise: string): Pays {
  if (origine) {
    const { latitude: la, longitude: lo } = origine;
    if (la >= 41 && la <= 51.5 && lo >= -5.5 && lo <= 9.8) return "fr";
    if (la >= 12.2 && la <= 16.8 && lo >= -17.6 && lo <= -11.3) return "sn";
  }
  return devise === "XOF" ? "sn" : "fr";
}

// Services à essayer, dans l'ordre.
export function servicesPour(pays: Pays, cleGeoapify: boolean): ServiceGeocodage[] {
  const suite: ServiceGeocodage[] = cleGeoapify ? ["geoapify", "nominatim"] : ["nominatim"];
  return pays === "fr" ? ["ban", ...suite] : suite;
}

const nombre = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const texteOuNull = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

// API Adresse : GeoJSON (FeatureCollection), coordonnées [longitude, latitude].
export function lireReponseBan(json: unknown): ResultatGeocodage | null {
  const f = (json as { features?: { geometry?: { coordinates?: unknown[] }; properties?: Record<string, unknown> }[] })?.features?.[0];
  if (!f) return null;
  const [lon, lat] = (f.geometry?.coordinates ?? []).map(nombre);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const p = f.properties ?? {};
  const score = nombre(p.score);
  const estRue = p.type === "housenumber" || p.type === "street";
  return {
    latitude: lat,
    longitude: lon,
    adresse: String(p.label ?? "").slice(0, 300),
    code_postal: texteOuNull(p.postcode),
    ville: texteOuNull(p.city),
    precision: p.type === "housenumber" && Number.isFinite(score) && score >= 0.7 ? "exacte" : "approximative",
    rue: estRue ? texteOuNull(p.name) : null,
    nom_rue: estRue ? (texteOuNull(p.street) ?? texteOuNull(p.name)) : null,
    score: Number.isFinite(score) ? score : null,
  };
}

// Geoapify, format=json : results[].
export function lireReponseGeoapify(json: unknown): ResultatGeocodage | null {
  const r = (json as { results?: Record<string, unknown>[] })?.results?.[0];
  if (!r) return null;
  const lat = nombre(r.lat);
  const lon = nombre(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const confiance = nombre((r.rank as { confidence?: unknown } | undefined)?.confidence);
  return {
    latitude: lat,
    longitude: lon,
    adresse: String(r.formatted ?? "").slice(0, 300),
    code_postal: texteOuNull(r.postcode),
    ville: texteOuNull(r.city) ?? texteOuNull(r.county),
    precision: (r.result_type === "building" || r.result_type === "amenity") && Number.isFinite(confiance) && confiance >= 0.8 ? "exacte" : "approximative",
    rue: texteOuNull(r.street) ? [texteOuNull(r.housenumber), texteOuNull(r.street)].filter(Boolean).join(" ") : null,
    nom_rue: texteOuNull(r.street),
    score: Number.isFinite(confiance) ? confiance : null,
  };
}

// Nominatim, format=jsonv2 avec addressdetails=1 : tableau, lat/lon en texte.
export function lireReponseNominatim(json: unknown): ResultatGeocodage | null {
  const r = (Array.isArray(json) ? json[0] : null) as Record<string, unknown> | null;
  if (!r) return null;
  const lat = nombre(r.lat);
  const lon = nombre(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const a = (r.address ?? {}) as Record<string, unknown>;
  const rang = nombre(r.place_rank);
  return {
    latitude: lat,
    longitude: lon,
    adresse: String(r.display_name ?? "").slice(0, 300),
    code_postal: texteOuNull(a.postcode),
    ville: texteOuNull(a.city) ?? texteOuNull(a.town) ?? texteOuNull(a.village) ?? texteOuNull(a.municipality),
    precision: Number.isFinite(rang) && rang >= 30 ? "exacte" : "approximative",
    rue: texteOuNull(a.road) ? [texteOuNull(a.house_number), texteOuNull(a.road)].filter(Boolean).join(" ") : null,
    nom_rue: texteOuNull(a.road),
    score: null,
  };
}

// Nominatim : une requête par seconde au plus depuis cette instance. Si le
// créneau suivant est trop loin, la requête n'est pas faite (rien n'attend
// plus d'environ une seconde).
let prochainNominatim = 0;
function reserverNominatim(maintenant = Date.now()): number | null {
  const attente = Math.max(0, prochainNominatim - maintenant);
  if (attente > 1200) return null;
  prochainNominatim = maintenant + attente + 1100;
  return attente;
}
export const _reinitialiserNominatim = () => {
  prochainNominatim = 0;
};

type Demande = { adresse: string; pays: Pays; langue: "fr" | "en" };
type Reponse = { statut: number; json: unknown };
export type RequeteHttp = (url: URL, init: { headers: Record<string, string>; delaiMs: number }) => Promise<Reponse>;

const requeteParDefaut: RequeteHttp = async (url, { headers, delaiMs }) => {
  const rep = await fetch(url, { headers, signal: AbortSignal.timeout(delaiMs) });
  return { statut: rep.status, json: rep.ok ? await rep.json() : null };
};

async function interroger(service: ServiceGeocodage, d: Demande, requete: RequeteHttp): Promise<ResultatGeocodage | null> {
  if (service === "ban") {
    const url = new URL(URL_BAN);
    url.searchParams.set("q", d.adresse);
    url.searchParams.set("index", "address");
    url.searchParams.set("limit", "1");
    const r = await requete(url, { headers: { Accept: "application/json" }, delaiMs: 3000 });
    if (r.statut !== 200) throw Object.assign(new Error("http"), { statut: r.statut });
    return lireReponseBan(r.json);
  }
  if (service === "geoapify") {
    const url = new URL(URL_GEOAPIFY);
    url.searchParams.set("text", d.adresse);
    url.searchParams.set("filter", `countrycode:${d.pays}`);
    url.searchParams.set("lang", d.langue);
    url.searchParams.set("limit", "1");
    url.searchParams.set("format", "json");
    url.searchParams.set("apiKey", process.env.GEOAPIFY_API_KEY ?? "");
    const r = await requete(url, { headers: { Accept: "application/json" }, delaiMs: 4000 });
    if (r.statut !== 200) throw Object.assign(new Error("http"), { statut: r.statut });
    return lireReponseGeoapify(r.json);
  }
  const attente = reserverNominatim();
  if (attente === null) throw Object.assign(new Error("limite"), { statut: 0 });
  if (attente > 0) await new Promise((ok) => setTimeout(ok, attente));
  const url = new URL(URL_NOMINATIM);
  url.searchParams.set("q", d.adresse);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", d.pays);
  url.searchParams.set("accept-language", d.langue);
  const r = await requete(url, { headers: { Accept: "application/json", "User-Agent": USER_AGENT_GEOCODAGE, Referer: "https://app.akilai.sn" }, delaiMs: 4000 });
  if (r.statut !== 200) throw Object.assign(new Error("http"), { statut: r.statut });
  return lireReponseNominatim(r.json);
}

export async function geocoderAdresse(
  texte: string,
  opts: { pays?: Pays; langue?: "fr" | "en"; requete?: RequeteHttp; sansCache?: boolean } = {}
): Promise<ResultatGeocodage | null> {
  const adresse = texte.replace(/\s+/g, " ").trim().slice(0, 200);
  if (adresse.length < 3) return null;
  const pays = (opts.pays ?? "fr").toLowerCase();
  const k = `${pays}|${adresse.toLowerCase()}`;
  const c = opts.sansCache ? null : CACHE.get(k);
  if (c && Date.now() - c.le < DUREE_CACHE_MS) return c.r;
  const demande: Demande = { adresse, pays, langue: opts.langue ?? "fr" };
  let resultat: ResultatGeocodage | null = null;
  let repondu = false;
  for (const service of servicesPour(pays, !!process.env.GEOAPIFY_API_KEY)) {
    try {
      resultat = await interroger(service, demande, opts.requete ?? requeteParDefaut);
      repondu = true;
      if (resultat) break;
    } catch (erreur) {
      const e = erreur as Error & { statut?: number };
      console.error("[restaurant] Géocodage : service indisponible, service suivant", { service, statut: e.statut ?? null, erreur: e.name });
    }
  }
  // « Aucun résultat » n'est gardé que si un service a vraiment répondu.
  if (repondu && !opts.sansCache) {
    CACHE.set(k, { r: resultat, le: Date.now() });
    if (CACHE.size > 500) CACHE.delete(CACHE.keys().next().value as string);
  }
  return resultat;
}

// --- Contrôle du résultat (test réel du 29/12 à 23:19) ---------------------
// « 10 rue de la pomme » était devenu « 10 Rue de la Chapelle 75018 Paris »
// et accepté : un résultat n'est gardé que si sa rue est celle que le client
// a écrite (comparaison souple : accents, majuscules, type de voie, articles,
// une ou deux fautes de frappe) et si le service est assez sûr de lui.

export const SCORE_MINIMUM = 0.5;

const TYPES_VOIE =
  "rue|r|avenue|av|ave|boulevard|bd|blvd|bld|chemin|ch|che|allee|all|impasse|imp|place|pl|route|rte|quai|cours|crs|passage|pass|square|sq|villa|cite|residence|res|sentier|voie|rond point|rond-point|esplanade|parvis|promenade|faubourg|fg|hameau|lotissement|lot|montee|chaussee|corniche|traverse|ruelle|venelle|mail|street|st|road|rd|lane|ln|drive|dr";
const REGEX_TYPE_VOIE = new RegExp(`\\b(${TYPES_VOIE})\\b\\.?`, "i");

const sansAccents = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Nom de rue réduit à ses mots utiles : « Rue de la Pomme » → « pomme »,
// « av. Jean-Jaurès » → « jean jaures ».
export function nomRueNormalise(t: string): string {
  return sansAccents(t)
    .replace(/[’'`]/g, " ")
    .replace(/[-.,;:/]/g, " ")
    .split(/\s+/)
    .filter((m) => m && !new RegExp(`^(${TYPES_VOIE})$`).test(m) && !/^(de|du|des|la|le|les|l|d|a|au|aux|et|of|the)$/.test(m) && !/^\d+[a-z]?$/.test(m) && !/^(bis|ter|quater)$/.test(m))
    .join(" ")
    .trim();
}

// Rue écrite par le client : partie avant le code postal, sans le numéro ;
// null quand le texte ne nomme pas de rue (ville seule, code postal seul).
export function rueSaisie(texte: string): string | null {
  const t = texte.replace(/\s+/g, " ").trim();
  const avantCp = t.split(/\b\d{5}\b/)[0].split(",")[0].trim();
  const typeVoie = REGEX_TYPE_VOIE.test(sansAccents(avantCp));
  const numero = /^\d+\s*(bis|ter|[a-z])?\b/i.test(avantCp);
  if (!typeVoie && !numero) return null;
  const nom = nomRueNormalise(avantCp);
  return nom.length >= 2 ? nom : null;
}

function distanceEdition(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prec = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prec + (a[i - 1] === b[j - 1] ? 0 : 1));
      prec = tmp;
    }
  }
  return d[b.length];
}

// Même rue, à une faute de frappe près (une par tranche de 5 lettres, deux
// au plus) ; jamais un autre nom (« pomme » ≠ « chapelle »).
export function memeRue(saisie: string, trouvee: string): boolean {
  const a = nomRueNormalise(saisie);
  const b = nomRueNormalise(trouvee);
  if (!a || !b) return false;
  if (a === b) return true;
  const sa = a.replace(/\s/g, "");
  const sb = b.replace(/\s/g, "");
  if (sa === sb) return true;
  // « jaures » écrit pour « jean jaures » : mots écrits tous présents.
  const mb = b.split(" ");
  if (a.split(" ").every((m) => m.length >= 3 && mb.includes(m))) return true;
  return distanceEdition(sa, sb) <= Math.min(2, Math.floor(Math.max(sa.length, sb.length) / 5));
}

export type RefusGeocodage = "introuvable" | "rue_differente" | "confiance_faible";

// Résultat accepté, ou raison du refus.
export function verifierGeocodage(texte: string, g: ResultatGeocodage | null): { ok: ResultatGeocodage } | { refus: RefusGeocodage } {
  if (!g) return { refus: "introuvable" };
  if (typeof g.score === "number" && g.score < SCORE_MINIMUM) return { refus: "confiance_faible" };
  const rue = rueSaisie(texte);
  if (rue && g.nom_rue !== undefined) {
    if (g.nom_rue === null || !memeRue(rue, g.nom_rue)) return { refus: "rue_differente" };
  }
  return { ok: g };
}

// Géocodage contrôlé : à utiliser pour toute adresse écrite par un client.
export async function geocoderAdresseVerifiee(
  texte: string,
  opts: { pays?: Pays; langue?: "fr" | "en"; requete?: RequeteHttp; sansCache?: boolean; geocoder?: typeof geocoderAdresse } = {}
): Promise<{ ok: ResultatGeocodage } | { refus: RefusGeocodage }> {
  const { geocoder, ...reste } = opts;
  const g = await (geocoder ?? geocoderAdresse)(texte, reste).catch(() => null);
  return verifierGeocodage(texte, g);
}
