import { afterEach, describe, expect, it, vi } from "vitest";
import { creerLienStripe, creerSessionIntegreeStripe, ErreurFournisseur, journalErreurFournisseur, masquerTexteFournisseur, raisonErreurFournisseur, type EntreeLien } from "@/lib/restaurant/paiements/fournisseurs";
import { alerterLienPaiementImpossible } from "@/lib/restaurant/commandes";
import { messagePaiementIndisponible } from "@/lib/assistant/outils-restaurant";
import { BaseMemoire } from "./base-memoire";

// Régression du 29/12 à 21:53 (AkilAI Burger – Toulouse Capitole) : Stripe a
// refusé 4 sessions après l'ajout de payment_method_types[0]=card.

const MAINTENANT = new Date("2026-12-29T20:53:00Z");
const entree = (x: Partial<EntreeLien> = {}): EntreeLien & { urlPage: string } => ({
  commandeId: "11111111-1111-4111-8111-111111111111",
  reference: "Commande #005",
  restaurant: "AkilAI Burger – Toulouse Capitole",
  montant: 21.7,
  devise: "EUR",
  expireLe: new Date(MAINTENANT.getTime() + 30 * 60_000),
  maintenant: MAINTENANT,
  urlRetour: "https://checkout.akilai.fr/AbCdEfGhIjKl?fin=1",
  urlNotification: "https://app.akilai.sn/api/restaurant/paiement/stripe/x",
  client: { nom: "Awa", telephone: "+33600000002", email: null },
  test: true,
  urlPage: "https://checkout.akilai.fr/AbCdEfGhIjKl",
  ...x,
});

// Stripe simulé : refuse (400) les sessions qui portent payment_method_types
// si refuserMoyens, toutes si refuserTout.
function stripe(opts: { refuserMoyens?: boolean; refuserTout?: boolean } = {}) {
  const corps: URLSearchParams[] = [];
  const fetch = (async (_url: string, init?: RequestInit) => {
    const c = new URLSearchParams(String(init?.body ?? ""));
    corps.push(c);
    if (opts.refuserTout || (opts.refuserMoyens && c.has("payment_method_types[0]")))
      return new Response(
        JSON.stringify({ error: { type: "invalid_request_error", code: "parameter_invalid_empty", param: "payment_method_types", message: "The payment method type provided: card is invalid. Key rk_test_51AbCdEfGhIjKlMnOp is restricted." } }),
        { status: 400, headers: { "request-id": "req_demo123" } }
      );
    return new Response(JSON.stringify(c.get("ui_mode") === "embedded" ? { id: "cs_test_i", client_secret: "cs_test_i_secret" } : { id: "cs_test_h", url: "https://checkout.stripe.com/c/pay/cs_test_h" }), { status: 200 });
  }) as typeof globalThis.fetch;
  return { corps, fetch };
}
const CLES = { cle: "rk_test_51AbCdEfGhIjKlMnOp" };

afterEach(() => vi.restoreAllMocks());

describe("création de session Stripe selon le réglage", () => {
  for (const tous of [false, true])
    for (const integre of [false, true])
      it(`${tous ? "autres moyens activés" : "carte seule"}, interface ${integre ? "intégrée" : "hébergée"}`, async () => {
        const s = stripe();
        const e = entree({ stripeTousMoyens: tous });
        const r = integre ? await creerSessionIntegreeStripe(CLES, e, s.fetch) : await creerLienStripe(CLES, e, s.fetch);
        expect(r.referenceExterne).toBe(integre ? "cs_test_i" : "cs_test_h");
        expect(s.corps).toHaveLength(1);
        const types = [...s.corps[0].entries()].filter(([k]) => k.startsWith("payment_method_types")).map(([, v]) => v);
        expect(types).toEqual(tous ? [] : ["card"]);
        // Jamais « apple_pay » ni « google_pay » (ils font partie de « card »).
        expect(String(s.corps[0])).not.toMatch(/apple_pay|google_pay/);
        expect(s.corps[0].get("ui_mode")).toBe(integre ? "embedded" : null);
      });

  it("refus de Stripe avec la restriction : second essai sans, le paiement n'est pas bloqué", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const integre of [false, true]) {
      const s = stripe({ refuserMoyens: true });
      const r = integre ? await creerSessionIntegreeStripe(CLES, entree(), s.fetch) : await creerLienStripe(CLES, entree(), s.fetch);
      expect(r.referenceExterne).toBe(integre ? "cs_test_i" : "cs_test_h");
      expect(s.corps).toHaveLength(2);
      expect(s.corps[1].has("payment_method_types[0]")).toBe(false);
    }
  });

  it("refus définitif : message exact de Stripe journalisé (type, code, param, message, requête), sans clé", async () => {
    const journal = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = stripe({ refuserTout: true });
    const erreur = await creerLienStripe(CLES, entree(), s.fetch).catch((e) => e);
    expect(erreur).toBeInstanceOf(ErreurFournisseur);
    expect(erreur.detail).toMatchObject({ fournisseur: "Stripe", statut: 400, type: "invalid_request_error", code: "parameter_invalid_empty", param: "payment_method_types", requete: "req_demo123" });
    expect(erreur.detail.message).toBe("The payment method type provided: card is invalid. Key rk_… is restricted.");
    const tout = JSON.stringify(journal.mock.calls);
    expect(tout).toContain("Stripe a refusé la demande");
    expect(tout).not.toContain("rk_test_51");
    expect(journalErreurFournisseur(erreur)).toMatchObject({ categorie: "refus", code: "parameter_invalid_empty", param: "payment_method_types" });
    expect(raisonErreurFournisseur(erreur)).toBe("Stripe : « The payment method type provided: card is invalid. Key rk_… is restricted. » (parameter_invalid_empty, payment_method_types)");
  });

  it("masquage des clés, e-mails et numéros", () => {
    expect(masquerTexteFournisseur("Invalid API Key provided: sk_live_****abcd1234 for a@b.fr +33 6 00 00 00 02")).toBe("Invalid API Key provided: sk_… for [e-mail] [numéro]");
    expect(masquerTexteFournisseur("FLWSECK_TEST-abc123-X refusée")).toBe("FLW… refusée");
  });
});

describe("lien de paiement impossible : client prévenu, restaurant alerté", () => {
  it("message fixe à la première personne", () => {
    expect(messagePaiementIndisponible("fr", true)).toBe("Petit souci avec le paiement en ligne, je regarde ça et je reviens vers toi très vite 🙏");
    expect(messagePaiementIndisponible("fr", false)).toBe("Petit souci avec le paiement en ligne, je regarde ça et je reviens vers vous très vite 🙏");
  });
  it("alerte avec la raison, une seule par conversation et par 10 minutes", async () => {
    const b = new BaseMemoire({});
    const x = { gestionnaireId: "g", etablissementId: "e", etablissementNom: "AkilAI Burger – Toulouse Capitole", conversationId: "c1", raison: "Stripe : « Invalid » (parameter_invalid_empty)" };
    await alerterLienPaiementImpossible(b.client(), x, MAINTENANT);
    for (const n of b.table("notifications")) n.created_at = MAINTENANT.toISOString();
    await alerterLienPaiementImpossible(b.client(), x, new Date(MAINTENANT.getTime() + 60_000));
    const notes = b.table("notifications") as { type: string; titre: string; message: string; lien: string }[];
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: "paiement_lien_erreur", titre: "Paiement en ligne impossible : AkilAI Burger – Toulouse Capitole", lien: "/dashboard/messages?c=c1" });
    expect(notes[0].message).toContain("Stripe : « Invalid »");
  });
});
