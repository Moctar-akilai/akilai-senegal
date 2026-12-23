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
  return {
    latitude: lat,
    longitude: lon,
    adresse: String(p.label ?? "").slice(0, 300),
    code_postal: texteOuNull(p.postcode),
    ville: texteOuNull(p.city),
    precision: p.type === "housenumber" && Number.isFinite(score) && score >= 0.7 ? "exacte" : "approximative",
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
