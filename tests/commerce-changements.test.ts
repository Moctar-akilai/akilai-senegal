import { describe, expect, it } from "vitest";
import type { DependancesCommerce } from "@/lib/assistant/commerce";
import { adresseEcrite, modeEcrit, quantiteEcrite } from "@/lib/commerce/changements-commun";
import { demandeCatalogue, demandeValidation, intentionCommander, phraseDisponible, valeursCitees } from "@/lib/commerce/commande-commun";
import type { ResultatGeocodage } from "@/lib/commandes/geocodage";
import { conversation } from "./boutique-conversation";
import { B, boutiqueDemo, G, idVariante, NUMERO, ROBE, SAC, type BaseBoutique } from "./boutique-demo";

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
    const recap = await c.dire("Commander", { choix: "VALIDER" });
    expect(recap.texte).toMatch(/Manteau \(S, Rouge\) : 30,00 €[^]*Retrait en boutique/);
    expect((await c.toucher("Je confirme")).texte).toMatch(/#001 est bien enregistrée/);

    const encore = await c.dire("Je voudrai commander");
    expect(encore.texte).toBe(INVITATION);
    expect(encore.interactif).toMatchObject({ type: "liste", items: [{ titre: "hgy" }, { titre: "kol" }] });
    expect((await c.dire("Faite moi voir le menu")).texte).toBe(INVITATION);

    await c.dire("S", MANTEAU_S);
    await c.dire("Commander", { choix: "VALIDER" });
    const r = await c.dire("Non en livraison au 56 rue alsace lorraine");
    expect(r.texte).toMatch(/^Je ne livre pas pour le moment, mais tu peux venir récupérer ta commande en boutique 😊\n\n\*Ta commande\*[^]*Retrait en boutique[^]*Je lance ta commande \?$/);
    expect(r.interactif).toMatchObject({ boutons: [{ id: "CONFIRMER" }, { id: "MODIFIER" }] });
    expect((await c.toucher("Je confirme")).texte).toMatch(/#002 est bien enregistrée/);
  });

  it("livraison proposée : adresse trouvée dans la ville de la boutique, zone, frais, récapitulatif", async () => {
    const b = boutiqueReelle(A_LA_LIVRAISON);
    const g = carte((t) => (t.includes("Toulouse") ? lieu({}) : null));
    const c = conversation(b, { deps: { geocoder: g.geocoder } });
    await c.dire("S", MANTEAU_S);
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Retrait en boutique");
    const r = await c.dire("Non en livraison au 56 rue alsace lorraine");
    expect(g.demandes).toEqual(["56 rue alsace lorraine, Toulouse"]);
    expect(r.texte).toMatch(/^\*Ta commande\*[^]*📍 Livraison : 56 Rue d'Alsace-Lorraine, 31000 Toulouse[^]*Frais de livraison : 2,50 €[^]*Paiement à la livraison[^]*Total : 32,50 €[^]*Je lance ta commande \?$/);
    expect((await c.toucher("Je confirme")).texte).toMatch(/#001 est bien enregistrée/);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ mode: "livraison", total: 32.5 });
  });

  it("hors zone : une phrase et le retrait proposé ; ville non écrite et différente : confirmée avant", async () => {
    const b = boutiqueReelle(A_LA_LIVRAISON);
    const g = carte((t) => (/paix/.test(t) ? (t.includes("Toulouse") ? null : lieu({ adresse: "3 Rue de la Paix 75002 Paris", rue: "3 Rue de la Paix", nom_rue: "Rue de la Paix", code_postal: "75002", ville: "Paris" })) : t.includes("Toulouse") ? lieu({ adresse: "5 Rue Haute 31400 Toulouse", rue: "5 Rue Haute", nom_rue: "Rue Haute", code_postal: "31400" }) : null));
    const c = conversation(b, { deps: { geocoder: g.geocoder } });
    await c.dire("S", MANTEAU_S);
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Retrait en boutique");
    const r = await c.dire("finalement livre moi au 5 rue haute stp");
    expect(r.texte).toBe("Je ne livre pas encore à cette adresse 😔 Tu peux m'en donner une autre, ou venir récupérer ta commande en boutique.");
    expect((await c.toucher("Retrait en boutique")).texte).toMatch(/Je lance ta commande \?$/);
    expect((await c.dire("non, livraison au 3 rue de la paix")).texte).toMatch(/Je ne livre pas encore/);
    expect((await c.dire("plutôt en retrait")).texte).toMatch(/Retrait en boutique[^]*Je lance ta commande \?$/);
  });

  it("adresse introuvable : jamais une autre rue à la place", async () => {
    const b = boutiqueReelle(A_LA_LIVRAISON, { zones: [{ id: "z", nom: "10 km", type: "rayon", rayon_km: 10, valeurs: [], frais: 5 }] });
    Object.assign(b.table("adresses_entreprise")[0], { latitude: 43.604, longitude: 1.443 });
    const g = carte((t) => (/alsace/.test(t) ? lieu({}) : lieu({ nom_rue: "Rue de la Chapelle", rue: "10 Rue de la Chapelle" })));
    const c = conversation(b, { deps: { geocoder: g.geocoder } });
    await c.dire("S", MANTEAU_S);
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Retrait en boutique");
    expect((await c.dire("en livraison au 10 rue de la pomme")).texte).toBe("Je ne trouve pas « 10 rue de la pomme » 🤔 Tu peux me donner la ville ou le code postal ?");
    // Zone par distance : récapitulatif direct quand le client change d'avis.
    await c.dire("je passe la chercher");
    expect((await c.dire("Non en livraison au 56 rue alsace lorraine")).texte).toMatch(/56 Rue d'Alsace-Lorraine, 31000 Toulouse[^]*Je lance ta commande \?$/);
  });
});

describe("changements écrits au récapitulatif", () => {
  async function auRecap(o: { mode?: string } = {}) {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("S", { choix: `VARIANTE:${ROBE}:s|rouge` });
    await c.dire("Commander", { choix: "VALIDER" });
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
      expect(r.texte, t).toMatch(/^C'est changé ✓\n\n\*Ta commande\*\n• 1 × Robe Awa \(M, Rouge\)[^]*Je lance ta commande \?$/);
      expect(panierDe(b).articles).toMatchObject([{ variante_id: idVariante(ROBE, 1), quantite: 1 }]);
    }
  });

  it("combinaison épuisée ou valeur inconnue : rien n'est changé, les choix restants sont proposés", async () => {
    const { b, c } = await auRecap();
    const r = await c.dire("change la couleur en bleu");
    expect(r.texte).toBe("Je n'ai plus de Robe Awa en S, Bleu 😔 Voici ce que j'ai 👇");
    expect((r.interactif as { items: { titre: string }[] }).items.map((x) => x.titre)).toEqual(["M, Bleu", "Garder mon choix"]);
    expect(panierDe(b).articles[0].variante_id).toBe(idVariante(ROBE, 0));
    expect((await c.toucher("M, Bleu")).texte).toMatch(/^C'est changé ✓[^]*Robe Awa \(M, Bleu\)[^]*Je lance/);
    const inconnue = await c.dire("change la taille en XXL");
    expect(inconnue.texte).toMatch(/^Je n'ai pas de Robe Awa en XXL\./);
    expect((await c.toucher("Garder mon choix")).texte).toMatch(/Robe Awa \(M, Bleu\)[^]*Je lance/);
  });

  it("quantité limitée à ce que j'ai, retrait d'un article, mode, paiement", async () => {
    const { b, c } = await auRecap();
    expect((await c.dire("finalement 2")).texte).toMatch(/^C'est changé ✓[^]*2 × Robe Awa[^]*Je lance/);
    expect((await c.dire("mets-en 9")).texte).toMatch(/^Je n'en ai que 4\. C'est changé ✓[^]*4 × Robe Awa/);
    // 4 en S, 2 seulement en M.
    expect((await c.dire("change la taille en M")).texte).toMatch(/^Je n'ai que 2 × Robe Awa \(M, Rouge\)\. C'est changé ✓/);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("Commander", { choix: "VALIDER" });
    expect((await c.dire("retire la robe")).texte).toMatch(/^C'est changé ✓[^]*1 × Sac cabas[^]*Je lance/);
    expect(panierDe(b).articles).toHaveLength(1);
    expect((await c.dire("en livraison à Médina, rue 6")).texte).toMatch(/Livraison : Médina, rue 6[^]*2 000 F CFA[^]*Je lance/);
    expect((await c.dire("non plutôt en retrait")).texte).toMatch(/Retrait en boutique[^]*Je lance/);
    expect((await c.dire("pas de retrait, livraison svp")).texte).toMatch(/^Je te livre où \?/);
  });

  it("changer d'adresse, puis « non » seul garde la liste ; la suite écrite est comprise", async () => {
    const { b, c } = await auRecap({ mode: "livraison" });
    expect((await c.dire("change l'adresse")).texte).toMatch(/^Je te livre où \?/);
    expect((await c.dire("Rue 22, Plateau")).texte).toMatch(/Rue 22, Plateau[^]*Je lance/);
    expect((await c.dire("non")).texte).toBe("Qu'est-ce que tu veux changer ?");
    expect((await c.dire("la taille en M")).texte).toMatch(/Robe Awa \(M, Rouge\)[^]*Je lance/);
    expect(panierDe(b).mode).toBe("livraison");
  });

  it("deux articles concernés : lequel ? ; demande non lue : l'IA, jamais la liste", async () => {
    const { b, c } = await auRecap();
    await c.dire("M", { choix: `VARIANTE:${ROBE}:m|bleu` });
    await c.dire("Commander", { choix: "VALIDER" });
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
    await c.dire("Commander", { choix: "VALIDER" });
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
