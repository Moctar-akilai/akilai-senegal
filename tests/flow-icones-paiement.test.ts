import { describe, expect, it } from "vitest";
import { ecranExtra, ecranFin, ecranRecap, harmoniserListe, IMAGE_VIDE } from "@/lib/restaurant/flows/flow-commun";
import { ICONE_COUVERTS, ICONE_CROIX, ICONE_HISTORIQUE, ICONE_PANIER, ICONE_PLUS } from "@/lib/restaurant/flows/icones-flow";
import { moyensStripe } from "@/lib/restaurant/paiements/fournisseurs";
import { lireReglagesPaiement, panierVide, validerPaiement } from "@/lib/restaurant/commandes-commun";
import type { MenuCompact } from "@/lib/restaurant/menu-commun";

// Retours du test AkilAI Burger du 29/12 : icônes du menu WhatsApp,
// « Valider ma commande », carte seule chez Stripe.

const menu = { devise: "EUR", categories: [], formules: [] } as unknown as MenuCompact;

describe("icônes des listes du menu WhatsApp", () => {
  it("PNG légers, tous différents", () => {
    const icones = [ICONE_PANIER, ICONE_HISTORIQUE, ICONE_CROIX, ICONE_PLUS, ICONE_COUVERTS];
    expect(new Set(icones).size).toBe(icones.length);
    for (const i of icones) {
      const octets = Buffer.from(i, "base64");
      expect(octets.subarray(1, 4).toString()).toBe("PNG");
      expect(octets.length).toBeLessThan(2000);
    }
  });
  it("« Non merci » de l'écran « Un petit extra ? » : icône de croix, toutes les lignes avec un bloc start", () => {
    const p = { id: "x", ref: "P9", nom: "Coca-Cola", prix: 2.5, description: null } as never;
    const e = ecranExtra(menu, [p], {}, { tutoiement: true });
    const non = e.data.elements.at(-1)!;
    expect(non["main-content"]).toEqual({ title: "Non merci", description: "Voir ma commande" });
    expect(non.start?.image).toBe(ICONE_CROIX);
    expect(e.data.elements[0].start?.image).toBe(ICONE_COUVERTS);
  });
  it("liste sans aucune image : pas de bloc start ajouté ; image vide jamais envoyée", () => {
    const sans = harmoniserListe([{ id: "a", "main-content": { title: "A" }, "on-click-action": { name: "data_exchange", payload: { a: "1" } } }]);
    expect(sans[0].start).toBeUndefined();
    const avec = harmoniserListe([...sans, { id: "b", "main-content": { title: "B" }, start: { image: ICONE_PANIER }, "on-click-action": { name: "data_exchange", payload: { b: "1" } } }]);
    expect(avec.map((x) => x.start?.image)).toEqual([ICONE_COUVERTS, ICONE_PANIER]);
    expect(avec.some((x) => x.start?.image === IMAGE_VIDE)).toBe(false);
  });
});

describe("« Valider ma commande »", () => {
  const panier = panierVide("e");
  panier.articles.push({ id: "l1", type: "produit", ref_id: "x", nom: "Burger", quantite: 1, prix_unitaire: 12.5, options: [], choix: [], remarque: null } as never);
  it("bouton du résumé, aide et écran final", () => {
    const r = ecranRecap(panier, "EUR", { tutoiement: true, tour: 1 });
    expect(r.data.bouton).toBe("Valider ma commande · 12,50 €");
    expect(r.data.limite).toBe("Tu pourras encore la modifier avant qu'elle parte en cuisine.");
    expect(ecranRecap(panier, "EUR", { tutoiement: false, tour: 1 }).data.limite).toBe("Vous pourrez encore la modifier avant qu'elle parte en cuisine.");
    expect(ecranFin(panier, "EUR", { tutoiement: true }).data.avertissement).toBe("Tu pourras encore la modifier avant qu'elle parte en cuisine.");
  });
});

describe("moyens de paiement Stripe", () => {
  it("carte seule par défaut, autres moyens sur réglage de l'établissement", () => {
    expect(moyensStripe({})).toEqual({ "payment_method_types[0]": "card" });
    expect(moyensStripe({ stripeTousMoyens: true })).toEqual({});
    expect(lireReglagesPaiement({}, "EUR").stripe_tous_moyens).toBe(false);
    const v = validerPaiement({ sur_place: true, stripe_tous_moyens: true });
    expect(typeof v !== "string" && v.stripe_tous_moyens).toBe(true);
  });
});
