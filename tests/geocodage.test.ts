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
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [1.44, 43.6] }, properties: { label: "6 Rue de la Pomme 31000 Toulouse", score: 0.93, type: "housenumber", name: "6 Rue de la Pomme", street: "Rue de la Pomme", postcode: "31000", city: "Toulouse" } }],
};
const GEOAPIFY = { results: [{ lat: 14.6937, lon: -17.4441, formatted: "Rue 10, Médina, Dakar, Sénégal", city: "Dakar", postcode: null, result_type: "street", rank: { confidence: 0.9 } }] };
const NOMINATIM = [{ lat: "14.6937", lon: "-17.4441", display_name: "Médina, Dakar, Sénégal", place_rank: 22, address: { city: "Dakar" } }];

describe("lecture des réponses", () => {
  it("API Adresse : coordonnées [lon, lat], numéro précis = exacte", () => {
    expect(lireReponseBan(BAN)).toEqual({ latitude: 43.6, longitude: 1.44, adresse: "6 Rue de la Pomme 31000 Toulouse", code_postal: "31000", ville: "Toulouse", precision: "exacte", rue: "6 Rue de la Pomme", nom_rue: "Rue de la Pomme", score: 0.93 });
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

// --- Contrôle du résultat (test réel du 29/12 à 23:19) ---------------------
import { memeRue, rueSaisie, verifierGeocodage, type ResultatGeocodage } from "@/lib/restaurant/geocodage";
import { estComplementAdresse, numeroRue } from "@/lib/assistant/outils-restaurant";

const resultat = (rue: string | null, score: number | null = 0.9): ResultatGeocodage => ({
  latitude: 48.89,
  longitude: 2.36,
  adresse: `${rue ?? "Paris"} 75018 Paris`,
  code_postal: "75018",
  ville: "Paris",
  precision: "exacte",
  rue,
  nom_rue: rue ? rue.replace(/^\d+\s*/, "") : null,
  score,
});

describe("géocodage contrôlé", () => {
  it("rue écrite : nom réduit à ses mots utiles, rien pour une ville ou un code postal seuls", () => {
    expect(rueSaisie("10 rue de la pomme")).toBe("pomme");
    expect(rueSaisie("5 rue Joseph Dijon 75018")).toBe("joseph dijon");
    expect(rueSaisie("12 av. Jean-Jaurès, 31000 Toulouse")).toBe("jean jaures");
    expect(rueSaisie("Paris")).toBeNull();
    expect(rueSaisie("75018 Paris")).toBeNull();
  });
  it("même rue à une faute près, jamais un autre nom", () => {
    expect(memeRue("pomme", "Rue de la Chapelle")).toBe(false);
    expect(memeRue("rue de la pome", "Rue de la Pomme")).toBe(true);
    expect(memeRue("rue joseph dijon", "Rue Joseph Dijon")).toBe(true);
    expect(memeRue("jaures", "Avenue Jean Jaurès")).toBe(true);
  });
  it("« 10 rue de la pomme » → « 10 Rue de la Chapelle » refusé ; résultat peu sûr refusé ; bonne rue acceptée", () => {
    expect(verifierGeocodage("10 rue de la pomme 75018", resultat("10 Rue de la Chapelle"))).toEqual({ refus: "rue_differente" });
    expect(verifierGeocodage("6 rue de la pomme", resultat(null))).toEqual({ refus: "rue_differente" });
    expect(verifierGeocodage("6 rue de la pomme", resultat("6 Rue de la Pomme", 0.3))).toEqual({ refus: "confiance_faible" });
    expect(verifierGeocodage("6 rue de la pomme", null)).toEqual({ refus: "introuvable" });
    expect(verifierGeocodage("6 rue de la Pome", resultat("6 Rue de la Pomme"))).toMatchObject({ ok: { rue: "6 Rue de la Pomme" } });
    // Ville seule (choix de l'établissement) : pas de rue à comparer.
    expect(verifierGeocodage("Toulouse", resultat(null))).toMatchObject({ ok: {} });
  });
  it("numéro écrit gardé quand le service ne trouve que la rue ; code postal ou ville seuls = complément", () => {
    expect(numeroRue({ ...resultat("Rue de la Pomme"), adresse: "Rue de la Pomme 31000 Toulouse" }, "10 rue de la pomme")).toEqual({ rue: "10 Rue de la Pomme", libelle: "10 Rue de la Pomme 31000 Toulouse" });
    expect(numeroRue(resultat("6 Rue de la Pomme"), "6 rue de la pomme").rue).toBe("6 Rue de la Pomme");
    expect(estComplementAdresse("75018")).toBe(true);
    expect(estComplementAdresse("31000 Toulouse")).toBe(true);
    expect(estComplementAdresse("Paris")).toBe(true);
    expect(estComplementAdresse("5 rue Joseph Dijon")).toBe(false);
  });
});
