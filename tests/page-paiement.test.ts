import { describe, expect, it } from "vitest";
import { baseCheckout, codeDepuisOctets, domainesCheckout, erreurClePubliable, genererCodePaiement, lienRetourWhatsapp, recapCheckout, textesCheckout, urlCheckout } from "@/lib/restaurant/paiements/checkout-commun";
import { validerClesForme } from "@/lib/restaurant/paiements/paiements-commun";
import { definitionContenu, libelleBoutonPayer } from "@/lib/restaurant/interactifs";
import config from "../next.config";

// Page de paiement AkilAI (migration 075) : checkout.akilai.fr/<code>.
const APP = "https://app.akilai.sn";
const ENV_DOMAINES = { CHECKOUT_URL_EUR: "https://checkout.akilai.fr", CHECKOUT_URL_XOF: "https://checkout.akilai.sn/" };

describe("code court et adresse du lien", () => {
  it("12 caractères [A-Za-z0-9], tirage sans biais, tous différents", () => {
    const codes = new Set(Array.from({ length: 2000 }, () => genererCodePaiement()));
    expect(codes.size).toBe(2000);
    for (const c of codes) expect(c).toMatch(/^[A-Za-z0-9]{12}$/);
    // Octets ≥ 248 rejetés (loi uniforme sur 62 caractères).
    expect(codeDepuisOctets(new Uint8Array([248, 255, 0, 61, 62, 247]))).toBe("A9A9");
  });

  it("checkout.akilai.fr pour l'euro, checkout.akilai.sn pour le franc CFA, sinon l'application", () => {
    expect(urlCheckout("AbCdEf123456", "EUR", APP, ENV_DOMAINES)).toBe("https://checkout.akilai.fr/AbCdEf123456");
    expect(urlCheckout("AbCdEf123456", "XOF", APP, ENV_DOMAINES)).toBe("https://checkout.akilai.sn/AbCdEf123456");
    expect(urlCheckout("AbCdEf123456", "EUR", APP, {})).toBe("https://app.akilai.sn/c/AbCdEf123456");
    expect(baseCheckout("EUR", APP, { CHECKOUT_URL_EUR: "http://pas-https.fr" })).toBe("https://app.akilai.sn/c");
    expect(domainesCheckout(APP, ENV_DOMAINES)).toEqual(["checkout.akilai.fr", "checkout.akilai.sn"]);
    expect(domainesCheckout(APP, {})).toEqual(["app.akilai.sn"]);
  });

  it("bouton « Payer 21,70 € » : contenu Twilio vers la page AkilAI, code en fin d'adresse", () => {
    const url = urlCheckout("AbCdEf123456", "EUR", APP, ENV_DOMAINES);
    expect(definitionContenu({ type: "cta", bouton: libelleBoutonPayer("21,70 €"), chemin: "AbCdEf123456", url })).toEqual({
      "twilio/call-to-action": { body: "{{1}}", actions: [{ type: "URL", title: "Payer 21,70 €", url: "https://checkout.akilai.fr/{{2}}" }] },
    });
  });

  it("domaines checkout réécrits vers /c/<code>, le reste de l'application renvoyé vers APP_URL", async () => {
    const r = (await config.rewrites!()) as { beforeFiles: { source: string; destination: string; has: { value: string }[] }[] };
    const regle = r.beforeFiles[0];
    expect(regle.destination).toBe("/c/:code");
    const hote = new RegExp(`^${regle.has[0].value}$`);
    expect(hote.test("checkout.akilai.fr") && hote.test("checkout.akilai.sn")).toBe(true);
    expect(hote.test("app.akilai.sn") || hote.test("checkoutXakilai.fr")).toBe(false);
    const redirections = await config.redirects!();
    expect(redirections.some((x) => x.source === "/dashboard/:chemin*" && x.has?.some((h) => h.type === "host" && h.value === regle.has[0].value))).toBe(true);
    // Les routes API (état du paiement, repli) restent servies sur ces domaines.
    expect(redirections.some((x) => x.source.startsWith("/api/restaurant/checkout"))).toBe(false);
  });
});

describe("clé publiable Stripe", () => {
  const rk = "rk_test_51AbCdEfGhIjKlMnOp0123";
  it("même mode et même compte que la clé restreinte", () => {
    expect(erreurClePubliable("pk_test_51AbCdEfGhIjKlMnOpXYZ", rk)).toBeNull();
    expect(erreurClePubliable("pk_live_51AbCdEfGhIjKlMnOpXYZ", rk)).toMatch(/même mode/);
    expect(erreurClePubliable("pk_test_51QrStUvWxYzAbCdXYZ", rk)).toMatch(/comptes Stripe différents/);
    expect(erreurClePubliable("rk_test_51AbCdEfGhIjKlMnOpXYZ", rk)).toMatch(/pas la clé publiable/);
    expect(erreurClePubliable("pk_test_court", rk)).toMatch(/commence par pk_live_ ou pk_test_/);
    // Anciennes clés sans partie « compte » lisible : seul le mode est comparé.
    expect(erreurClePubliable("pk_test_TYooMQauvdEDq54NiTphI7jx", "rk_test_abcdefghijklmnop")).toBeNull();
  });

  it("facultative à la connexion, vérifiée si elle est donnée", () => {
    expect(validerClesForme("stripe", { cle: rk })).toEqual({ cle: rk });
    expect(validerClesForme("stripe", { cle: rk, publiable: "pk_test_51AbCdEfGhIjKlMnOpXYZ" })).toEqual({ cle: rk, publiable: "pk_test_51AbCdEfGhIjKlMnOpXYZ" });
    expect(validerClesForme("stripe", { cle: rk, publiable: "pk_live_51AbCdEfGhIjKlMnOpXYZ" })).toMatch(/même mode/);
  });
});

describe("contenu de la page", () => {
  it("récapitulatif : articles, options, frais, remise, total, mode et adresse", () => {
    const r = recapCheckout(
      {
        numero: 1,
        articles: [
          { id: "a", type: "produit", ref_id: "x", nom: "Classic Burger", quantite: 1, prix_unitaire: 9.4, options: [{ groupe: "Sauce", nom: "Barbecue", prix: 0.5 }], choix: [], remarque: null },
          { id: "b", type: "produit", ref_id: "y", nom: "Cookie (offert)", quantite: 1, prix_unitaire: 0, options: [], choix: [], remarque: null },
        ],
        devise: "EUR",
        sous_total: 9.4,
        frais_livraison: 2.9,
        frais_service: 0.5,
        remise: 1,
        total: 11.8,
        mode: "livraison",
        table_nom: null,
        adresse: { texte: "6 rue de la Pomme", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: null, longitude: null, zone: null },
      },
      true
    );
    const sansNbsp = JSON.stringify(r).replace(/\u00a0|\u202f/g, " ");
    expect(sansNbsp).toContain('"libelle":"1 × Classic Burger","detail":"Barbecue (+0,50 €)","montant":"9,40 €"');
    expect(sansNbsp).toContain('"montant":"Offert"');
    expect(r.frais.map((f) => f.libelle)).toEqual(["Sous-total", "Livraison", "Frais de service", "Remise"]);
    expect(r.mode).toBe("Livraison");
    expect(r.adresse).toMatch(/6 rue de la Pomme.*31000/);
    expect(recapCheckout({ numero: 2, articles: [], devise: "EUR", sous_total: 0, frais_livraison: 0, frais_service: 0, remise: 0, total: 0, mode: "a_emporter", table_nom: null, adresse: null }, false).mode).toBe("À emporter (vous passez la récupérer)");
  });

  it("retour sur WhatsApp et textes au ton de l'établissement", () => {
    expect(lienRetourWhatsapp("+33 6 59 88 81 91")).toBe("https://wa.me/33659888191");
    expect(lienRetourWhatsapp(null)).toBeNull();
    expect(textesCheckout(true).payee).toBe("Merci, c'est payé ✓");
    expect(textesCheckout(true).payeeDetail).not.toMatch(/\b(vous|votre)\b/);
    expect(textesCheckout(false).payeeDetail).toMatch(/Votre commande/);
  });
});
