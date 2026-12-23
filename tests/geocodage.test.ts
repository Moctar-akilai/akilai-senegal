import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  _reinitialiserNominatim,
  geocoderAdresse,
  lireReponseBan,
  lireReponseGeoapify,
  lireReponseNominatim,
  paysEtablissement,
  servicesPour,
  USER_AGENT_GEOCODAGE,
  type RequeteHttp,
} from "@/lib/restaurant/geocodage";

const BAN = {
  type: "FeatureCollection",
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [1.44, 43.6] }, properties: { label: "6 Rue de la Pomme 31000 Toulouse", score: 0.93, type: "housenumber", postcode: "31000", city: "Toulouse" } }],
};
const GEOAPIFY = { results: [{ lat: 14.6937, lon: -17.4441, formatted: "Rue 10, Médina, Dakar, Sénégal", city: "Dakar", postcode: null, result_type: "street", rank: { confidence: 0.9 } }] };
const NOMINATIM = [{ lat: "14.6937", lon: "-17.4441", display_name: "Médina, Dakar, Sénégal", place_rank: 22, address: { city: "Dakar" } }];

describe("lecture des réponses", () => {
  it("API Adresse : coordonnées [lon, lat], numéro précis = exacte", () => {
    expect(lireReponseBan(BAN)).toEqual({ latitude: 43.6, longitude: 1.44, adresse: "6 Rue de la Pomme 31000 Toulouse", code_postal: "31000", ville: "Toulouse", precision: "exacte" });
    expect(lireReponseBan({ features: [{ ...BAN.features[0], properties: { ...BAN.features[0].properties, type: "street" } }] })?.precision).toBe("approximative");
    expect(lireReponseBan({ features: [] })).toBeNull();
  });
  it("Geoapify et Nominatim", () => {
    expect(lireReponseGeoapify(GEOAPIFY)).toMatchObject({ latitude: 14.6937, longitude: -17.4441, ville: "Dakar", code_postal: null, precision: "approximative" });
    expect(lireReponseGeoapify({ results: [] })).toBeNull();
    expect(lireReponseNominatim(NOMINATIM)).toMatchObject({ latitude: 14.6937, longitude: -17.4441, ville: "Dakar", precision: "approximative" });
    expect(lireReponseNominatim([])).toBeNull();
  });
});

describe("choix du service selon le pays", () => {
  it("pays de l'établissement : position, sinon devise", () => {
    expect(paysEtablissement({ latitude: 43.6, longitude: 1.44 }, "XOF")).toBe("fr");
    expect(paysEtablissement({ latitude: 14.69, longitude: -17.44 }, "EUR")).toBe("sn");
    expect(paysEtablissement(null, "XOF")).toBe("sn");
    expect(paysEtablissement(null, "EUR")).toBe("fr");
  });
  it("France : API Adresse d'abord ; ailleurs : Geoapify puis Nominatim", () => {
    expect(servicesPour("fr", true)).toEqual(["ban", "geoapify", "nominatim"]);
    expect(servicesPour("sn", true)).toEqual(["geoapify", "nominatim"]);
    expect(servicesPour("sn", false)).toEqual(["nominatim"]);
  });
});

describe("géocodage avec repli", () => {
  const avant = process.env.GEOAPIFY_API_KEY;
  beforeEach(() => {
    process.env.GEOAPIFY_API_KEY = "cle-test";
    _reinitialiserNominatim();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env.GEOAPIFY_API_KEY = avant;
    vi.restoreAllMocks();
  });

  it("France : API Adresse, sans clé", async () => {
    const urls: URL[] = [];
    const requete: RequeteHttp = async (url) => (urls.push(url), { statut: 200, json: BAN });
    const r = await geocoderAdresse("6 rue de la pomme 31000", { pays: "fr", requete, sansCache: true });
    expect(r?.code_postal).toBe("31000");
    expect(urls).toHaveLength(1);
    expect(urls[0].origin + urls[0].pathname).toBe("https://data.geopf.fr/geocodage/search");
    expect(urls[0].searchParams.get("apiKey")).toBeNull();
  });

  it("Sénégal : Geoapify filtré sur le pays", async () => {
    const urls: URL[] = [];
    const requete: RequeteHttp = async (url) => (urls.push(url), { statut: 200, json: GEOAPIFY });
    const r = await geocoderAdresse("Rue 10 Médina Dakar", { pays: "sn", requete, sansCache: true });
    expect(r?.ville).toBe("Dakar");
    expect(urls[0].hostname).toBe("api.geoapify.com");
    expect(urls[0].searchParams.get("filter")).toBe("countrycode:sn");
  });

  it("service en panne : le suivant prend le relais ; Nominatim identifié", async () => {
    const appels: { url: URL; headers: Record<string, string> }[] = [];
    const requete: RequeteHttp = async (url, { headers }) => {
      appels.push({ url, headers });
      if (url.hostname === "api.geoapify.com") return { statut: 503, json: null };
      return { statut: 200, json: NOMINATIM };
    };
    const r = await geocoderAdresse("Médina Dakar", { pays: "sn", requete, sansCache: true });
    expect(r?.ville).toBe("Dakar");
    expect(appels.map((a) => a.url.hostname)).toEqual(["api.geoapify.com", "nominatim.openstreetmap.org"]);
    expect(appels[1].headers["User-Agent"]).toBe(USER_AGENT_GEOCODAGE);
    expect(appels[1].url.searchParams.get("countrycodes")).toBe("sn");
  });

  it("aucun service ne répond : null, rien de bloquant", async () => {
    const requete: RequeteHttp = async () => {
      throw new Error("timeout");
    };
    await expect(geocoderAdresse("6 rue de la pomme", { pays: "fr", requete, sansCache: true })).resolves.toBeNull();
  });

  it("Nominatim : jamais plus d'une requête par seconde (au-delà, la demande est sautée)", async () => {
    delete process.env.GEOAPIFY_API_KEY;
    const appels: string[] = [];
    const requete: RequeteHttp = async (url) => (appels.push(url.hostname), { statut: 200, json: [] });
    const debut = Date.now();
    // Trois demandes simultanées : la deuxième attend son créneau (1,1 s), la
    // troisième (créneau à plus de 1,2 s) n'est pas faite.
    await Promise.all(["Adresse un", "Adresse deux", "Adresse trois"].map((t) => geocoderAdresse(t, { pays: "sn", requete, sansCache: true })));
    expect(Date.now() - debut).toBeGreaterThanOrEqual(1000);
    expect(appels).toHaveLength(2);
  });

  it("cache de 10 minutes", async () => {
    let n = 0;
    const requete: RequeteHttp = async () => (n++, { statut: 200, json: BAN });
    await geocoderAdresse("12 rue du cache 75001", { pays: "fr", requete });
    await geocoderAdresse("12  rue du cache 75001", { pays: "fr", requete });
    expect(n).toBe(1);
  });
});
