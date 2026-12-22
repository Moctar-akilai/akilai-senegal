// ============================================================================
// Adresses de l'entreprise (migration 043) : nom, adresse, lien Google Maps
// (collé par le client ou généré à partir de l'adresse) et coordonnées
// facultatives. Aucune API Google payante : le lien est de la forme
// https://www.google.com/maps/search/?api=1&query=…
// Module sans dépendance serveur.
// ============================================================================

export type Adresse = {
  id: string;
  nom: string;
  adresse: string;
  lien_maps: string;
  latitude: number | null;
  longitude: number | null;
  position: number;
};

export const MAX_ADRESSES = 20;

export function lienMapsDepuis(adresse: string, latitude?: number | null, longitude?: number | null) {
  const requete = latitude != null && longitude != null ? `${latitude},${longitude}` : adresse.trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(requete)}`;
}

// Hôtes acceptés pour un lien collé par le client.
const HOTES_MAPS = /^(?:www\.)?(?:google\.[a-z.]{2,6}|maps\.google\.[a-z.]{2,6}|maps\.app\.goo\.gl|goo\.gl)$/;

export function lienMapsValide(lien: string) {
  try {
    const u = new URL(lien);
    return u.protocol === "https:" && HOTES_MAPS.test(u.hostname) && lien.length <= 600;
  } catch {
    return false;
  }
}

// Coordonnées lues dans un lien Google Maps (« @14.69,-17.44 », « query=14.69,-17.44 »).
export function coordonneesDepuisLien(lien: string): { latitude: number; longitude: number } | null {
  const m = /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(lien) ?? /[?&](?:query|q|ll)=(-?\d{1,2}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i.exec(lien);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

function nombre(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

// Validation côté serveur. Le lien est généré s'il est vide ; les
// coordonnées sont lues dans le lien si elles ne sont pas fournies.
export function validerAdresse(v: unknown): Omit<Adresse, "id" | "position"> | string {
  if (!v || typeof v !== "object") return "Adresse invalide.";
  const a = v as Record<string, unknown>;
  const nom = typeof a.nom === "string" ? a.nom.trim() : "";
  const adresse = typeof a.adresse === "string" ? a.adresse.trim() : "";
  if (!nom || nom.length > 80) return "Donnez un nom à cette adresse (80 caractères au plus).";
  if (!adresse || adresse.length > 300) return "Saisissez l'adresse (300 caractères au plus).";
  let latitude = nombre(a.latitude);
  let longitude = nombre(a.longitude);
  if (Number.isNaN(latitude) || Number.isNaN(longitude)) return "Latitude ou longitude invalide.";
  if ((latitude === null) !== (longitude === null)) return "Indiquez la latitude ET la longitude, ou aucune des deux.";
  if (latitude !== null && (Math.abs(latitude) > 90 || Math.abs(longitude!) > 180)) return "Latitude ou longitude hors limites.";
  const colle = typeof a.lien_maps === "string" ? a.lien_maps.trim() : "";
  if (colle && !lienMapsValide(colle)) return "Le lien doit être un lien Google Maps (https://www.google.com/maps/… ou https://maps.app.goo.gl/…).";
  if (latitude === null && colle) {
    const c = coordonneesDepuisLien(colle);
    if (c) ({ latitude, longitude } = c);
  }
  return { nom, adresse, lien_maps: colle || lienMapsDepuis(adresse, latitude, longitude), latitude, longitude };
}
