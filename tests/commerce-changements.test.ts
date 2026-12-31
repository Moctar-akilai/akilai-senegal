import { describe, expect, it } from "vitest";
import type { DependancesCommerce } from "@/lib/assistant/commerce";
import { adresseEcrite, modeEcrit, quantiteEcrite } from "@/lib/commerce/changements-commun";
import { demandeCatalogue, demandeValidation, intentionCommander, phraseDisponible, valeursCitees } from "@/lib/commerce/commande-commun";
import type { ResultatGeocodage } from "@/lib/commandes/geocodage";
import { conversation } from "./boutique-conversation";
import { changerPause, traiterTachesBoutiques } from "@/lib/restaurant/commandes";
import { B, boutiqueDemo, CONV, G, idVariante, NUMERO, ROBE, SAC, type BaseBoutique } from "./boutique-demo";

// Changements écrits librement et envie de commander : rejeu de la
// conversation réelle du 31/12 (sans donnée personnelle) et variantes, avec la
// vraie chaîne de l'assistant et l'IA interdite.

const INVITATION = "Découvre nos articles ci-dessous, ou écris-moi ce que tu cherches 👇";
type Panier = { mode: string | null; adresse: Record<string, unknown> | null; articles: { nom: string; quantite: number; variante_id: string; options: { nom: string }[] }[] };
const panierDe = (b: BaseBoutique) => b.table("restaurant_paniers").find((p) => p.statut === "actif") as unknown as Panier;

const lieu = (o: Partial<ResultatGeocodage>): ResultatGeocodage => ({ latitude: 43.6, longitude: 1.44, adresse: "56 Rue d'Alsace-Lorraine 31000 Toulouse", rue: "56 Rue d'Alsace-Lorraine", nom_rue: "Rue d'Alsace-Lorraine", code_postal: "31000", ville: "Toulouse", score: 0.95, ...o }) as ResultatGeocodage;
function carte(reponses: (texte: string) => ResultatGeocodage | null) {
  const demandes: string[] = [];
  return { demandes, geocoder: (async (t: string) => (demandes.push(t), reponses(t))) as DependancesCommerce["geocoder"] };
}

// La boutique réelle : euros, Toulouse, zone « quartiers » remplie avec des
// codes postaux, « Manteau slim » et « chaussure » dans deux rayons.
function boutiqueReelle(paiement: object = {}, livraison: object = {}) {
  const b = boutiqueDemo({
    devise: "EUR",
    etablissement: { nom: "AkilAi", adresse_id: "a1", paiement, reglages_commerce: {}, livraison: { zones: [{ id: "z1", nom: "Zone 1", type: "quartiers", rayon_km: null, valeurs: ["31000", "31100"], frais: 2.5 }], minimum: 0, seuil_gratuit: null, delai_minutes: 30, expedition: "prestataire", ...livraison } },
  });
  b.inserer("adresses_entreprise", { id: "a1", gestionnaire_id: G, nom: "Boutique", adresse: "1 place du Capitole, 31000 Toulouse", latitude: null, longitude: null, position: 0 });
  for (const t of ["commerce_produits", "commerce_variantes", "commerce_rayons"]) b.table(t).length = 0;
  const produit = (id: string, rayon: string, nom: string, description: string | null, axes: { nom: string; valeurs: string[] }[], prix: number, variantes: string[][]) => {
    b.inserer("commerce_rayons", { id: rayon, gestionnaire_id: G, etablissement_id: B, nom: rayon, position: 0 });
    b.inserer("commerce_produits", { id, gestionnaire_id: G, etablissement_id: B, rayon_id: rayon, nom, description, axes, prix, prix_barre: null, promotion: null, photos: [], statut: "en_vente", suivi_stock: true, position: 0 });
    variantes.forEach((valeurs, i) => b.inserer("commerce_variantes", { id: idVariante(id, i), gestionnaire_id: G, etablissement_id: B, produit_id: id, valeurs, cle: valeurs.join("|").toLowerCase(), sku: `${nom}${i}`, prix: null, stock: 5, reserve: 0, actif: true, position: i }));
  };
  produit(ROBE, "hgy", "Manteau", "slim", [{ nom: "Taille", valeurs: ["S", "M"] }, { nom: "Couleur", valeurs: ["Rouge"] }], 30, [["S", "Rouge"], ["M", "Rouge"]]);
  produit(SAC, "kol", "chaussure", null, [{ nom: "Couleur", valeurs: ["beige"] }, { nom: "Taille", valeurs: ["34"] }], 78, [["beige", "34"]]);
  return b;
}
const MANTEAU_S = { choix: `VARIANTE:${ROBE}:s|rouge` };
const A_LA_LIVRAISON = { a_la_livraison: true, sur_place: true };

describe("rejeu de la conversation réelle du 31/12", () => {
  it("telle quelle : retrait seul possible ; la livraison refusée en une phrase, « Je voudrai commander » rouvre les articles", async () => {
    const b = boutiqueReelle();
    const c = conversation(b);
    expect((await c.dire("Je voudrais commander")).texte).toBe(`Bienvenue chez AkilAi ! ${INVITATION}`);
    await c.dire("S", MANTEAU_S);
    // Une seule confirmation : le récapitulatif part avec la commande.
    const recap = await c.toucher("Valider la commande");
    expect(recap.texte).toMatch(/^\*Ta commande\*\n1 × Manteau — S, Rouge : 30,00 €\n\n🛍️ Retrait en boutique[^]*#001 est bien enregistrée/);
    expect(recap.texte).not.toMatch(/Je lance ta commande/);

    const encore = await c.dire("Je voudrai commander");
    expect(encore.texte).toBe(INVITATION);
    expect(encore.interactif).toMatchObject({ type: "liste", items: [{ titre: "hgy" }, { titre: "kol" }] });
    expect((await c.dire("Faite moi voir le menu")).texte).toBe(INVITATION);

    await c.dire("S", MANTEAU_S);
    await c.dire("c'est tout");
    const r = await c.dire("Non en livraison au 56 rue alsace lorraine");
    expect(r.texte).toMatch(/^Je ne livre pas pour le moment, mais tu peux venir récupérer ta commande en boutique 😊\n\n\*Ta commande\*[^]*Retrait en boutique[^]*Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
    expect(r.interactif).toMatchObject({ boutons: [{ id: "CONFIRMER" }, { id: "MODIFIER" }] });
    expect((await c.toucher("Je confirme")).texte).toMatch(/#002 est bien enregistrée/);
  });

  it("livraison proposée : adresse trouvée dans la ville de la boutique, zone, frais, récapitulatif", async () => {
    const b = boutiqueReelle(A_LA_LIVRAISON);
    const g = carte((t) => (t.includes("Toulouse") ? lieu({}) : null));
    const c = conversation(b, { deps: { geocoder: g.geocoder } });
    await c.dire("S", MANTEAU_S);
    await c.dire("c'est tout");
    await c.toucher("Retrait en boutique");
    const carteEnvoyee = await c.dire("Non en livraison au 56 rue alsace lorraine");
    expect(carteEnvoyee.texte).toBe("Voici ton adresse sur la carte : 56 Rue d'Alsace-Lorraine 31000 Toulouse. C'est bien ça ?");
    const r = await c.toucher("C'est bien ça");
    expect(g.demandes).toEqual(["56 rue alsace lorraine, Toulouse"]);
    expect(r.texte).toMatch(/^\*Ta commande\*[^]*📍 Livraison au 56 Rue d'Alsace-Lorraine, 31000 Toulouse[^]*Livraison 2,50 €[^]*Paiement à la livraison[^]*Total : 32,50 €[^]*Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
    expect((await c.toucher("Je confirme")).texte).toMatch(/#001 est bien enregistrée/);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ mode: "livraison", total: 32.5 });
  });

  it("hors zone : une phrase et le retrait proposé ; ville non écrite et différente : confirmée avant", async () => {
    const b = boutiqueReelle(A_LA_LIVRAISON);
    const g = carte((t) => (/paix/.test(t) ? (t.includes("Toulouse") ? null : lieu({ adresse: "3 Rue de la Paix 75002 Paris", rue: "3 Rue de la Paix", nom_rue: "Rue de la Paix", code_postal: "75002", ville: "Paris" })) : t.includes("Toulouse") ? lieu({ adresse: "5 Rue Haute 31400 Toulouse", rue: "5 Rue Haute", nom_rue: "Rue Haute", code_postal: "31400" }) : null));
    const c = conversation(b, { deps: { geocoder: g.geocoder } });
    await c.dire("S", MANTEAU_S);
    await c.dire("c'est tout");
    await c.toucher("Retrait en boutique");
    const r = await c.dire("finalement livre moi au 5 rue haute stp");
    expect(r.texte).toBe("Je ne livre pas encore à cette adresse 😔 Tu peux me donner une autre adresse, partager ta position, ou venir chercher ta commande.");
    expect((await c.toucher("Retrait en boutique")).texte).toMatch(/Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
    expect((await c.dire("non, livraison au 3 rue de la paix")).texte).toMatch(/Je ne livre pas encore/);
    expect((await c.dire("plutôt en retrait")).texte).toMatch(/Retrait en boutique[^]*Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
  });

  it("adresse introuvable : jamais une autre rue à la place", async () => {
    const b = boutiqueReelle(A_LA_LIVRAISON, { zones: [{ id: "z", nom: "10 km", type: "rayon", rayon_km: 10, valeurs: [], frais: 5 }] });
    Object.assign(b.table("adresses_entreprise")[0], { latitude: 43.604, longitude: 1.443 });
    const g = carte((t) => (/alsace/.test(t) ? lieu({}) : lieu({ nom_rue: "Rue de la Chapelle", rue: "10 Rue de la Chapelle" })));
    const c = conversation(b, { deps: { geocoder: g.geocoder } });
    await c.dire("S", MANTEAU_S);
    await c.dire("c'est tout");
    await c.toucher("Retrait en boutique");
    expect((await c.dire("en livraison au 10 rue de la pomme")).texte).toBe("Je ne trouve pas « 10 rue de la pomme » 🤔 Tu peux me donner la ville ou le code postal ?");
    await c.dire("je passe la chercher");
    expect((await c.dire("Non en livraison au 56 rue alsace lorraine")).texte).toMatch(/^Voici ton adresse sur la carte/);
    expect((await c.toucher("C'est bien ça")).texte).toMatch(/56 Rue d'Alsace-Lorraine, 31000 Toulouse[^]*Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
  });
});

describe("rejeu du test réel du 31/12 de 02:02 à 02:07 : pause puis nouvelle adresse", () => {
  const PAUSE = "Je ne prends pas de commande pour le moment 🙏 Écris-moi un peu plus tard.";
  const amilhau = lieu({ latitude: 43.582, longitude: 1.417, adresse: "30 Rue Jules Amilhau 31100 Toulouse", rue: "30 Rue Jules Amilhau", nom_rue: "Rue Jules Amilhau", code_postal: "31100" });
  const reelle = () => {
    const b = boutiqueReelle(A_LA_LIVRAISON);
    b.table("contacts")[0].memoire = { adresse: { texte: "56 Rue d'Alsace Lorraine", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.608, longitude: 1.4458, enregistree_le: "2026-12-31T01:13:52Z" } };
    const g = carte((t) => (/amilhau/i.test(t) ? amilhau : lieu({})));
    const c = conversation(b, { deps: { geocoder: g.geocoder }, debut: Date.parse("2026-12-31T02:01:58Z") });
    const pause = (v: string | null) => (b.table("restaurant_etablissements")[0].pause_jusqu_au = v);
    // Panier rempli dans le catalogue WhatsApp, puis « Valider ma commande ».
    const catalogue = async (id: string, nom: string, options: string[], prix: number) => {
      const articles = [{ id: "l1", type: "produit", ref_id: id, variante_id: idVariante(id, 0), nom, quantite: 1, prix_unitaire: prix, options: options.map((o) => ({ groupe: "", nom: o, prix: 0 })) }];
      const actif = b.table("restaurant_paniers").find((p) => p.statut === "actif");
      if (actif) actif.articles = articles;
      else b.inserer("restaurant_paniers", { id: `p${b.table("restaurant_paniers").length}`, gestionnaire_id: G, conversation_id: CONV, etablissement_id: B, metier: "commerce", statut: "actif", articles, mode: null, adresse: null, paiement: null, etablissement_choisi: true, derniere_activite_le: c.maintenant().toISOString() });
      return c.dire("(commande enregistrée depuis le menu WhatsApp)", { metadonnees: { flow_fin: true } });
    };
    return { b, c, g, pause, catalogue };
  };

  it("la conversation entière", async () => {
    const { b, c, g, pause, catalogue } = reelle();
    // 02:02:02 : pause « jusqu'à la reprise ».
    pause("2027-01-30T02:02:02Z");
    const r = await c.dire("Je veux commander");
    expect(r.envois).toHaveLength(1);
    expect(r.texte).toBe(PAUSE);
    expect(r.interactif).toBeUndefined();
    // 02:02:37 : reprise, avant la commande #005.
    pause(null);
    expect((await catalogue(ROBE, "Manteau", ["S", "Rouge"], 30)).texte).toBe("1 Manteau, c'est noté ! Je te livre au 56 Rue d'Alsace Lorraine comme d'habitude, ou tu passes la récupérer ?");
    const adresse = await c.dire("30 rue jules amilhau");
    expect(g.demandes).toEqual(["30 rue jules amilhau, Toulouse"]);
    // La carte d'abord, puis la question avec les deux boutons du Restaurant.
    expect(adresse.envois.map((e) => e.carte ?? e.texte)).toEqual(["30 Rue Jules Amilhau 31100 Toulouse", "Voici ton adresse sur la carte : 30 Rue Jules Amilhau 31100 Toulouse. C'est bien ça ?"]);
    expect(adresse.interactif).toMatchObject({ boutons: [{ id: "ADRESSE_OK", titre: "C'est bien ça" }, { id: "ADRESSE_KO", titre: "Corriger" }] });
    expect((await c.toucher("C'est bien ça")).texte).toMatch(/30 Rue Jules Amilhau, 31100 Toulouse[^]*Total : 32,50 €[^]*#001 est bien enregistrée/);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    // 02:05:46 : seconde commande, adresse déjà confirmée : pas de nouvelle carte.
    expect((await c.dire("Je voudrai commander")).texte).toMatch(/Découvre nos articles/);
    await catalogue(SAC, "chaussure", ["beige", "34"], 78);
    expect((await c.toucher("Livraison")).texte).toMatch(/30 Rue Jules Amilhau, 31100 Toulouse[^]*Total : 80,50 €[^]*#002 est bien enregistrée/);
  });

  it("la même pendant la pause : aucun chemin ne prend de commande, le panier est gardé jusqu'à la reprise", async () => {
    const { b, c, pause, catalogue } = reelle();
    pause("2027-01-30T02:02:02Z");
    const garde = `${PAUSE} Ton panier est gardé.`;
    expect((await catalogue(ROBE, "Manteau", ["S", "Rouge"], 30)).texte).toBe(garde);
    for (const choix of ["VALIDER", "MODE:livraison", "ADRESSE_HABITUELLE", "PAIEMENT:livraison", "CONFIRMER"]) expect((await c.dire("x", { choix })).texte, choix).toBe(garde);
    for (const t of ["je veux commander", "je valide", "en livraison au 30 rue jules amilhau"]) expect((await c.dire(t)).texte, t).toBe(garde);
    const outil = await c.dire("tu peux la préparer pour ma soeur alors", { ia: [{ outils: [{ nom: "continuer_commande", args: { adresse: "30 rue jules amilhau" } }] }] });
    expect(outil.texte).toBe(garde);
    // L'IA ne relance pas la commande après une question.
    const q = await c.dire("elle existe en M ?", { ia: [{ texte: "Oui, elle existe en M." }] });
    expect([q.texte, q.interactif]).toEqual(["Oui, elle existe en M.", undefined]);
    expect(b.table("restaurant_commandes")).toHaveLength(0);
    // Trois jours plus tard, toujours en pause, puis reprise : même panier.
    await traiterTachesBoutiques(b.client(), { maintenant: () => new Date("2027-01-03T02:00:00Z") });
    expect((await c.dire("je valide", { plusTard: 3 * 86_400_000 })).texte).toBe(garde);
    await changerPause(b.client(), G, { etablissement_id: B, minutes: "reprendre" }, c.maintenant());
    // Adresse donnée pendant la pause : confirmée sur la carte à la reprise.
    expect((await c.dire("Commander", { choix: "VALIDER" })).texte).toMatch(/^Voici ton adresse sur la carte : 30 Rue Jules Amilhau/);
    expect((await c.toucher("C'est bien ça")).texte).toMatch(/#001 est bien enregistrée/);
  });

  it("« Corriger » redemande l'adresse ; code postal écrit : carte aussi ; position partagée : pas de carte", async () => {
    const { c, catalogue } = reelle();
    await catalogue(ROBE, "Manteau", ["S", "Rouge"], 30);
    await c.dire("Autre adresse", { choix: "ADRESSE_AUTRE" });
    await c.dire("30 rue jules amilhau");
    expect((await c.toucher("Corriger")).texte).toBe("Quelle est ton adresse de livraison complète, avec le code postal ?");
    expect((await c.dire("30 rue jules amilhau 31100 Toulouse")).texte).toMatch(/^Voici ton adresse sur la carte/);
    expect((await c.dire("oui c'est ça")).texte).toMatch(/#001 est bien enregistrée/);
  });
});

describe("rejeu du test réel du 31/12 de 02:31 à 02:34 (#007) : l'étape adresse du Restaurant, commune au Commerce", () => {
  const faourette = lieu({ latitude: 43.5789, longitude: 1.4102, adresse: "10 Rue de la Faourette 31100 Toulouse", rue: "10 Rue de la Faourette", nom_rue: "Rue de la Faourette", code_postal: "31100", score: 0.98 });
  const HABITUELLE = { texte: "30 Rue Jules Amilhau", quartier: null, code_postal: "31100", ville: "Toulouse", latitude: 43.582, longitude: 1.417, enregistree_le: "2026-12-31T02:06:40Z" };
  const CARTE = "Voici ton adresse sur la carte : 10 Rue de la Faourette 31100 Toulouse. C'est bien ça ?";
  // La carte ne trouve la rue que si elle est écrite proprement.
  const propre = (t: string) => (/^10 rue de la faourette(,? (31100|toulouse))*$/i.test(t) ? faourette : null);
  async function aLAdresse(reponses: (t: string) => ResultatGeocodage | null = propre, habituelle: object | null = HABITUELLE) {
    const b = boutiqueReelle(A_LA_LIVRAISON);
    if (habituelle) b.table("contacts")[0].memoire = { adresse: habituelle };
    const g = carte(reponses);
    const c = conversation(b, { deps: { geocoder: g.geocoder }, debut: Date.parse("2026-12-31T02:31:40Z") });
    await c.dire("Je veux commander");
    await c.dire("S", MANTEAU_S);
    // Adresse déjà livrée : proposée avec le mode, comme au Restaurant.
    return { b, c, g, question: habituelle ? await c.dire("commander") : await c.toucher("Livraison") };
  }
  const attendreCarte = async (c: ReturnType<typeof conversation>, r: Awaited<ReturnType<typeof c.dire>>) => {
    expect(r.envois.map((e) => e.carte ?? e.texte)).toEqual(["10 Rue de la Faourette 31100 Toulouse", CARTE]);
    expect(r.interactif).toMatchObject({ boutons: [{ id: "ADRESSE_OK", titre: "C'est bien ça" }, { id: "ADRESSE_KO", titre: "Corriger" }] });
    expect((await c.toucher("C'est bien ça")).texte).toMatch(/📍 Livraison au 10 Rue de la Faourette, 31100 Toulouse\n[^]*Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
  };

  it("la conversation : « Non au 10 rue de la faourette » → carte → récapitulatif", async () => {
    const { b, c, g, question } = await aLAdresse();
    expect(question.texte).toBe("Je te livre au 30 Rue Jules Amilhau comme d'habitude, ou tu passes la récupérer ?");
    await attendreCarte(c, await c.dire("Non au 10 rue de la faourette"));
    expect(g.demandes).toEqual(["10 rue de la faourette, Toulouse"]);
    await c.toucher("Je confirme");
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ adresse: { texte: "10 Rue de la Faourette", code_postal: "31100", ville: "Toulouse", confirmee: true, latitude: 43.5789 } });
  });

  it("trouvée seulement après le code postal : adresse recomposée, puis carte", async () => {
    for (const reponse of ["31100", "c'est 31100", "le code postal est 31100"]) {
      const { c, g } = await aLAdresse((t) => (/31100/.test(t) ? propre(t) : null));
      expect((await c.dire("Non au 10 rue de la faourette")).texte).toBe("Quel est le code postal de ton adresse de livraison ?");
      await attendreCarte(c, await c.dire(reponse));
      expect(g.demandes.at(-1), reponse).toBe("10 rue de la faourette, 31100");
    }
  });

  it("toutes les façons de l'écrire, à chaque question d'adresse", async () => {
    for (const t of ["non, plutôt au 10 rue de la faourette", "livre-moi au 10 rue de la faourette", "Non c'est au 10 rue de la faourette stp", "10 rue de la faourette 31100 Toulouse"]) {
      // Adresse habituelle proposée, puis « Autre adresse », puis carte d'une autre rue.
      const direct = await aLAdresse();
      await attendreCarte(direct.c, await direct.c.dire(t));
      const autre = await aLAdresse();
      await autre.c.dire("Autre adresse", { choix: "ADRESSE_AUTRE" });
      await attendreCarte(autre.c, await autre.c.dire(t));
      const corrige = await aLAdresse((x) => (/alsace/.test(x) ? lieu({}) : propre(x)));
      await corrige.c.dire("non au 56 rue alsace lorraine");
      await attendreCarte(corrige.c, await corrige.c.dire(t));
    }
  });

  it("jamais trouvée : réécrire ou partager la position, aucun récapitulatif avant", async () => {
    const { b, c } = await aLAdresse(() => null);
    await c.dire("Non au 10 rue de la faourette");
    const r = await c.dire("31100");
    expect(r.texte).toBe("Je ne trouve pas « 10 rue de la faourette, 31100 » 🤔 Réécris-moi ton adresse (numéro, rue, code postal et ville), ou partage ta position.");
    expect((await c.dire("Je confirme", { choix: "CONFIRMER" })).texte).toMatch(/^Je ne trouve pas/);
    expect(b.table("restaurant_commandes")).toHaveLength(0);
    // Position partagée : exacte, sans carte ; l'adresse écrite reste pour le livreur.
    expect((await c.dire("", { position: { latitude: 43.5789, longitude: 1.4102 } })).texte).toMatch(/Livraison au 10 rue de la faourette, 31100[^]*Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
  });

  it("adresse habituelle enregistrée brute et jamais placée (#007) : nettoyée et confirmée sur la carte", async () => {
    const { c, question } = await aLAdresse(propre, { ...HABITUELLE, texte: "Non au 10 rue de la faourette", ville: null, latitude: null, longitude: null });
    expect(question.texte).toBe("Tu veux te faire livrer ou passer récupérer ?");
    expect((await c.toucher("Livraison")).texte).toBe("Livrer au 10 rue de la faourette, 31100 ?");
    await attendreCarte(c, await c.toucher("Oui, livrer ici"));
  });
});

describe("changements écrits au récapitulatif", () => {
  async function auRecap(o: { mode?: string } = {}) {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("S", { choix: `VARIANTE:${ROBE}:s|rouge` });
    await c.dire("c'est tout");
    if (o.mode === "livraison") {
      await c.toucher("Livraison");
      expect((await c.dire("Rue 10, Médina")).texte).toMatch(/Je lance ta commande/);
    } else expect((await c.toucher("Retrait en boutique")).texte).toMatch(/Je lance ta commande/);
    return { b, c };
  }

  it("« change la taille en M » et ses variantes", async () => {
    for (const t of ["change la taille en M", "Non en M", "plutôt en M s'il te plaît", "je préfère la M", "M au lieu de S", "tu peux changer la taille en M ?", "taille M stp"]) {
      const { b, c } = await auRecap();
      const r = await c.dire(t);
      expect(r.texte, t).toMatch(/^C'est changé ✓\n\n\*Ta commande\*\n1 × Robe Awa — M, Rouge[^]*Je lance ta commande \? Pour modifier, écris-moi \(même en vocal\)\.$/);
      expect(panierDe(b).articles).toMatchObject([{ variante_id: idVariante(ROBE, 1), quantite: 1 }]);
    }
  });

  it("combinaison épuisée ou valeur inconnue : rien n'est changé, les choix restants sont proposés", async () => {
    const { b, c } = await auRecap();
    const r = await c.dire("change la couleur en bleu");
    expect(r.texte).toBe("Je n'ai plus de Robe Awa en S, Bleu 😔 Voici ce que j'ai 👇");
    expect((r.interactif as { items: { titre: string }[] }).items.map((x) => x.titre)).toEqual(["M, Bleu", "Garder mon choix"]);
    expect(panierDe(b).articles[0].variante_id).toBe(idVariante(ROBE, 0));
    expect((await c.toucher("M, Bleu")).texte).toMatch(/^C'est changé ✓[^]*Robe Awa — M, Bleu[^]*Je lance/);
    const inconnue = await c.dire("change la taille en XXL");
    expect(inconnue.texte).toMatch(/^Je n'ai pas de Robe Awa en XXL\./);
    expect((await c.toucher("Garder mon choix")).texte).toMatch(/Robe Awa — M, Bleu[^]*Je lance/);
  });

  it("quantité limitée à ce que j'ai, retrait d'un article, mode, paiement", async () => {
    const { b, c } = await auRecap();
    expect((await c.dire("finalement 2")).texte).toMatch(/^C'est changé ✓[^]*2 × Robe Awa[^]*Je lance/);
    expect((await c.dire("mets-en 9")).texte).toMatch(/^Je n'en ai que 4\. C'est changé ✓[^]*4 × Robe Awa/);
    // 4 en S, 2 seulement en M.
    expect((await c.dire("change la taille en M")).texte).toMatch(/^Je n'ai que 2 × Robe Awa \(M, Rouge\)\. C'est changé ✓/);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("c'est tout");
    expect((await c.dire("retire la robe")).texte).toMatch(/^C'est changé ✓[^]*1 × Sac cabas[^]*Je lance/);
    expect(panierDe(b).articles).toHaveLength(1);
    expect((await c.dire("en livraison à Médina, rue 6")).texte).toMatch(/Livraison à Médina, rue 6[^]*2 000 F CFA[^]*Je lance/);
    expect((await c.dire("non plutôt en retrait")).texte).toMatch(/Retrait en boutique[^]*Je lance/);
    expect((await c.dire("pas de retrait, livraison svp")).texte).toBe("Dans quel quartier faut-il livrer, et à quelle adresse précise ?");
  });

  it("changer d'adresse, puis « non » seul garde la liste ; la suite écrite est comprise", async () => {
    const { b, c } = await auRecap({ mode: "livraison" });
    expect((await c.dire("change l'adresse")).texte).toBe("Dans quel quartier faut-il livrer, et à quelle adresse précise ?");
    expect((await c.dire("Rue 22, Plateau")).texte).toMatch(/Rue 22, Plateau[^]*Je lance/);
    expect((await c.dire("non")).texte).toMatch(/^Qu'est-ce que tu veux modifier \? Tu peux ajouter ou retirer un article, changer la taille, la couleur/);
    expect((await c.dire("la taille en M")).texte).toMatch(/Robe Awa — M, Rouge[^]*Je lance/);
    expect(panierDe(b).mode).toBe("livraison");
  });

  it("deux articles concernés : lequel ? ; demande non lue : l'IA, jamais la liste", async () => {
    const { b, c } = await auRecap();
    await c.dire("M", { choix: `VARIANTE:${ROBE}:m|bleu` });
    await c.dire("c'est tout");
    const r = await c.dire("change la taille");
    expect(r.texte).toBe("Pour quel article ?");
    expect((r.interactif as { items: unknown[] }).items).toHaveLength(2);
    const ia = await c.dire("Non je voudrais que ce soit pour ma soeur qui habite loin", { ia: [{ texte: "Avec plaisir, dis-moi où elle habite." }] });
    expect(ia.texte).toMatch(/^Avec plaisir/);
    expect(panierDe(b).articles).toHaveLength(2);
  });

  it("une question ou une confirmation n'est jamais prise pour un changement", async () => {
    const { b, c } = await auRecap();
    for (const t of ["la livraison coûte combien ?", "elle existe en M ?"]) expect((await c.dire(t, { ia: [{ texte: "Je te réponds." }] })).texte).toMatch(/^Je te réponds\.\n\nJe lance ta commande \?$/);
    expect(panierDe(b)).toMatchObject({ mode: "a_emporter", articles: [{ variante_id: idVariante(ROBE, 0) }] });
    expect((await c.dire("oui")).texte).toMatch(/#001 est bien enregistrée/);
  });
});

describe("envie de commander et lecture des phrases", () => {
  it("toute envie de commander ouvre les articles, sans IA", async () => {
    for (const t of ["Je voudrai commander", "je voudrais commander", "commander", "Commande", "je veu comander svp", "Bonjour, j'aimerais commander quelque chose", "je peux commander ?", "je veux passer une autre commande", "comment je fais pour commander ?", "Je souhaiterais passer commande", "nouvelle commande", "je veux commander à nouveau"]) {
      expect(intentionCommander(t), t).toBe(true);
      const c = conversation(boutiqueDemo());
      expect((await c.dire(t)).texte, t).toBe(`Bienvenue chez Awa Mode ! ${INVITATION}`);
    }
    for (const t of ["où en est ma commande", "ma commande n'est pas arrivée", "annule ma commande", "je veux commander une robe rouge", "merci"]) expect(demandeCatalogue(t), t).toBe(false);
    expect(demandeValidation("je commande")).toBe(true);
  });

  it("l'IA qui demande « que veux-tu commander ? » est remplacée par les articles ; « menu » n'est jamais envoyé", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    expect((await c.dire("je veux commander un truc sympa pour ma mère", { ia: [{ texte: "Bien sûr ! Que veux-tu commander aujourd'hui ?" }] })).texte).toContain(INVITATION);
    expect((await c.dire("tu es ouvert ?", { ia: [{ texte: "Oui, regarde le menu !" }] })).texte).toBe("Oui, regarde le catalogue !");
  });

  it("Catalogue WhatsApp publié : ouvert aussi juste après une commande", async () => {
    const b = boutiqueDemo();
    b.inserer("commerce_flows", { gestionnaire_id: G, channel_account_id: NUMERO, statut: "actif", flow_id: "222", flow_version: 1, accueil: { rayons: [] }, publie_le: "2026-12-30T09:00:00Z" });
    const c = conversation(b);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("c'est tout");
    await c.toucher("Retrait en boutique");
    await c.toucher("Je confirme");
    expect((await c.dire("Je voudrai commander")).interactif).toMatchObject({ type: "flow", bouton: "Voir les articles" });
  });

  it("adresses, modes, quantités", () => {
    expect(adresseEcrite("Non en livraison au 56 rue alsace lorraine")).toBe("56 rue alsace lorraine");
    expect(adresseEcrite("livre-moi chez ma mère, 12 bis avenue Jean Jaurès 31000 Toulouse stp")).toBe("12 bis avenue Jean Jaurès 31000 Toulouse");
    expect(adresseEcrite("livraison à Médina rue 10")).toBe("Médina rue 10");
    for (const t of ["en livraison à domicile", "livraison à 14h", "livraison chez moi", "finalement 2", "en livraison svp", "je suis en route"]) expect(adresseEcrite(t), t).toBeNull();
    for (const t of ["plutôt en retrait", "je passe la chercher", "sans livraison finalement", "retrait plutôt que livraison", "je ne veux pas de livraison", "je préfère venir la récupérer"]) expect(modeEcrit(t), t).toBe("a_emporter");
    for (const t of ["en livraison", "tu peux me l'envoyer chez moi, je peux pas venir", "livraison au lieu du retrait"]) expect(modeEcrit(t), t).toBe("livraison");
    for (const t of ["change le livre en poche", "combien pour la livraison", "vous livrez ?", "je cherche une robe"]) expect(modeEcrit(t), t).toBeNull();
    expect([quantiteEcrite("mets-en deux"), quantiteEcrite("à 14 h"), quantiteEcrite("taille 42")]).toEqual([2, null, null]);
    expect(phraseDisponible([{ nom: "Couleur" }, { nom: "Taille" }], ["beige", "34"])).toBe("Disponible en beige, taille 34.");
    expect(phraseDisponible([{ nom: "Taille" }, { nom: "Couleur" }], ["S", "Rouge"])).toBe("Disponible en rouge, taille S.");
    expect(phraseDisponible([], [])).toBe("");
    const p = { axes: [{ nom: "Taille", valeurs: ["S", "M", "L"] }] } as never;
    expect(valeursCitees(p, "en M s'il te plaît, pour l'offrir")).toEqual([1]);
  });

  it("fiche de l'article : « Disponible en beige, taille 34. »", async () => {
    const c = conversation(boutiqueReelle());
    expect((await c.dire("chaussure", { choix: `PRODUIT:${SAC}` })).texte).toBe("*chaussure* — 78,00 €\n\nDisponible en beige, taille 34.");
  });
});
