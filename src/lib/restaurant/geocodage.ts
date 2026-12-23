// ============================================================================
// Géocodage des adresses de livraison (R1-d) : Google Geocoding API.
//
// Clé : GOOGLE_GEOCODING_API_KEY (variable Vercel, jamais côté navigateur ni
// dans les journaux ; l'API Google la reçoit dans le paramètre key=). Sans
// clé, aucun géocodage : l'adresse est gardée telle que saisie (comportement
// d'avant R1-d). Tarif (page « Usage and billing » de Google, SKU Geocoding,
// catégorie Essentials) : 10 000 demandes gratuites par mois et par compte de
// facturation, puis 5 USD les 1 000 (dégressif). Les résultats sont gardés
// 10 minutes en mémoire pour ne pas payer deux fois la même adresse.
// ============================================================================

export type ResultatGeocodage = {
  latitude: number;
  longitude: number;
  adresse: string;
  code_postal: string | null;
  ville: string | null;
  precision: "exacte" | "approximative";
};

const CACHE = new Map<string, { r: ResultatGeocodage | null; le: number }>();
const DUREE_CACHE_MS = 10 * 60_000;

export const geocodageDisponible = () => !!process.env.GOOGLE_GEOCODING_API_KEY;

type Composant = { long_name: string; short_name: string; types: string[] };

export function lireReponseGoogle(json: unknown): ResultatGeocodage | null {
  const o = json as { status?: string; results?: { formatted_address?: string; address_components?: Composant[]; geometry?: { location?: { lat?: number; lng?: number }; location_type?: string }; partial_match?: boolean }[] };
  if (o?.status !== "OK" || !o.results?.length) return null;
  const r = o.results[0];
  const lat = r.geometry?.location?.lat;
  const lng = r.geometry?.location?.lng;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  const comp = (type: string) => r.address_components?.find((c) => c.types.includes(type))?.long_name ?? null;
  const exacte = (r.geometry?.location_type === "ROOFTOP" || r.geometry?.location_type === "RANGE_INTERPOLATED") && !r.partial_match;
  return {
    latitude: lat,
    longitude: lng,
    adresse: (r.formatted_address ?? "").slice(0, 300),
    code_postal: comp("postal_code"),
    ville: comp("locality") ?? comp("postal_town") ?? comp("administrative_area_level_2"),
    precision: exacte ? "exacte" : "approximative",
  };
}

// region : biais de pays (« sn », « fr ») déduit de la devise de
// l'établissement ; pas de restriction stricte.
export async function geocoderAdresse(texte: string, opts: { region?: "sn" | "fr"; langue?: "fr" | "en" } = {}): Promise<ResultatGeocodage | null> {
  const cle = process.env.GOOGLE_GEOCODING_API_KEY;
  const adresse = texte.replace(/\s+/g, " ").trim().slice(0, 250);
  if (!cle || adresse.length < 3) return null;
  const k = `${opts.region ?? ""}|${adresse.toLowerCase()}`;
  const c = CACHE.get(k);
  if (c && Date.now() - c.le < DUREE_CACHE_MS) return c.r;
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", adresse);
  url.searchParams.set("language", opts.langue ?? "fr");
  if (opts.region) url.searchParams.set("region", opts.region);
  url.searchParams.set("key", cle);
  try {
    const rep = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!rep.ok) {
      console.error("[restaurant] Géocodage : réponse HTTP", { statut: rep.status });
      return null;
    }
    const json = await rep.json();
    const r = lireReponseGoogle(json);
    if (!r && (json as { status?: string })?.status !== "ZERO_RESULTS") console.error("[restaurant] Géocodage refusé", { statut: (json as { status?: string })?.status });
    CACHE.set(k, { r, le: Date.now() });
    if (CACHE.size > 500) CACHE.delete(CACHE.keys().next().value as string);
    return r;
  } catch (erreur) {
    console.error("[restaurant] Géocodage impossible", { erreur: (erreur as Error)?.name });
    return null;
  }
}
