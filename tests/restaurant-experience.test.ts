import { describe, expect, it } from "vitest";
import { constants, createCipheriv, publicEncrypt, randomBytes, createDecipheriv } from "node:crypto";
import { chiffrerReponseFlow, dechiffrerRequeteFlow, ErreurDechiffrementFlow, genererClesFlow } from "@/lib/restaurant/flows/chiffrement-flow";
import { natureVente, sourceVenteApres } from "@/lib/restaurant/commandes-commun";
import { actionDepuisEcran, CATEGORIE_DERNIERES, construireFlowJson, IMAGE_VIDE, demandeDepuisFormulaire, ecranCategories, routePermise, ecranRecap, ecranProduit, ecranProduits, lireReponseFlow, saisieDepuisCharge, SLOTS_FLOW, TOURS_FLOW } from "@/lib/restaurant/flows/flow-commun";
import { calculerFraisService, calculerOffres, EXPERIENCE_DEFAUT, totalCommande, validerExperience } from "@/lib/restaurant/experience-commun";
import { validerSuggestions } from "@/lib/restaurant/flows/flows";
import { intentionAnnulation, messageAbandon } from "@/lib/assistant/outils-restaurant";
import { definitionContenu, texteAvecChoix } from "@/lib/restaurant/interactifs";
import { panierVide } from "@/lib/restaurant/commandes-commun";
import type { MenuCompact } from "@/lib/restaurant/menu-commun";
import { ICONE_COUVERTS, ICONE_HISTORIQUE, ICONE_PANIER } from "@/lib/restaurant/flows/icones-flow";

const menu: MenuCompact = {
  etablissement: "Chez Awa",
  devise: "EUR",
  date: "2026-12-23",
  heure: "12:00",
  ouvert: true,
  service: "midi",
  raison: null,
  categories: [
    {
      nom: "Burgers",
      produits: [
        {
          ref: "P1",
          id: "11111111-1111-4111-8111-111111111111",
          nom: "Burger Royal",
          prix: 12.5,
          description: "Steak, cheddar",
          options: [
            { nom: "Cuisson", choix: "unique", obligatoire: true, min: 1, max: 1, options: [{ nom: "Saignant", prix: 0 }, { nom: "À point", prix: 0 }] },
            { nom: "Suppléments", choix: "multiple", obligatoire: false, min: 0, max: 2, options: [{ nom: "Bacon", prix: 1.5 }, { nom: "Oeuf", prix: 1 }, { nom: "Oignons", prix: 0.5 }] },
          ],
        },
        { ref: "P2", id: "22222222-2222-4222-8222-222222222222", nom: "Frites", prix: 3.5 },
      ],
    },
    { nom: "Boissons", produits: [{ ref: "P3", id: "33333333-3333-4333-8333-333333333333", nom: "Bissap", prix: 2.5 }] },
  ],
  formules: [{ ref: "F1", id: "44444444-4444-4444-8444-444444444444", nom: "Menu Royal", prix: 15, etapes: [{ nom: "Burger", quantite: 1, choix: [{ ref: "P1", supplement: 0 }] }, { nom: "Boisson", quantite: 1, choix: [{ ref: "P3", supplement: 0 }] }] }],
  ruptures: [],
};

describe("menu WhatsApp (Flow) : chiffrement du point de terminaison (doc Meta)", () => {
  it("déchiffre la requête (RSA-OAEP SHA-256 + AES-128-GCM) et chiffre la réponse avec le vecteur inversé", () => {
    const { publique, privee } = genererClesFlow();
    const cle = randomBytes(16);
    const iv = randomBytes(16);
    const c = createCipheriv("aes-128-gcm", cle, iv);
    const donnees = Buffer.concat([c.update(JSON.stringify({ action: "INIT", flow_token: "abc" })), c.final(), c.getAuthTag()]);
    const corps = {
      encrypted_flow_data: donnees.toString("base64"),
      encrypted_aes_key: publicEncrypt({ key: publique, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, cle).toString("base64"),
      initial_vector: iv.toString("base64"),
    };
    const r = dechiffrerRequeteFlow(corps, privee);
    expect(r.donnees).toEqual({ action: "INIT", flow_token: "abc" });
    const reponse = Buffer.from(chiffrerReponseFlow({ data: { status: "active" } }, r.cle, r.iv), "base64");
    const d = createDecipheriv("aes-128-gcm", cle, Buffer.from(iv.map((o) => o ^ 0xff)));
    d.setAuthTag(reponse.subarray(reponse.length - 16));
    expect(JSON.parse(Buffer.concat([d.update(reponse.subarray(0, reponse.length - 16)), d.final()]).toString())).toEqual({ data: { status: "active" } });
  });
  it("données altérées ou mauvaise clé → erreur de déchiffrement (HTTP 421)", () => {
    const { privee } = genererClesFlow();
    expect(() => dechiffrerRequeteFlow({ encrypted_flow_data: "AAAA", encrypted_aes_key: "AAAA", initial_vector: "AAAA" }, privee)).toThrow(ErreurDechiffrementFlow);
  });
});

describe("menu WhatsApp (Flow) : écrans générés depuis le menu", () => {
  it("Flow JSON v7 : accueil statique, tours de 5 écrans (dont « Un petit extra ? »), FIN terminal, 6 groupes d'options", () => {
    const f = construireFlowJson();
    expect(f.screens).toHaveLength(1 + 5 * TOURS_FLOW + 1);
    expect(f.screens[0].id).toBe("ACCUEIL");
    expect(f.screens.at(-1)?.id).toBe("FIN");
    // Écran d'entrée sans donnée dynamique : ouvert en « navigate » sans le point de terminaison.
    expect((f.screens[0] as { data?: unknown }).data).toBeUndefined();
    expect(JSON.stringify(f.screens[0])).not.toContain("${data.");
    expect(f.routing_model.FIN).toEqual([]);
    expect(f.screens.filter((s) => s.terminal).map((s) => s.id)).toEqual(["FIN"]);
    const produit = f.screens.find((s) => s.id === "PRODUIT_A")!;
    const enfants = (produit.layout.children as { type: string }[]).filter((c) => c.type === "RadioButtonsGroup" || c.type === "CheckboxGroup");
    expect(enfants).toHaveLength(SLOTS_FLOW * 2);
    expect(JSON.stringify(f).length).toBeLessThan(1_000_000);
  });
  it("catégories en liste de navigation : photo, nom, nombre de plats, formules, panier vide sans « Voir ma commande »", () => {
    const e = ecranCategories(menu, panierVide("e"), { "11111111-1111-4111-8111-111111111111": "IMG" }, { tutoiement: true });
    expect(e.screen).toBe("CATEGORIES_A");
    expect(e.data.elements.map((c) => c["main-content"].title)).toEqual(["Burgers", "Boissons", "Formules"]);
    expect(e.data.elements[0].start?.image).toBe("IMG");
    expect(e.data.elements[0]["on-click-action"]).toEqual({ name: "data_exchange", payload: { categorie: "c1" } });
    const p = ecranProduits(menu, "c1", {})!;
    expect(p.data.elements[0]).toMatchObject({ id: "P1", "main-content": { title: "Burger Royal", description: "À composer", metadata: "Steak, cheddar" }, end: { title: "12,50 €" } });
    expect(p.data.elements[0]["on-click-action"].payload).toEqual({ produit: "P1", categorie: "c1" });
  });
  it("« Voir ma commande · N produits · total » en tête, catégorie indisponible signalée", () => {
    const p = panierVide("e");
    p.articles.push({ id: "abc123", type: "produit", ref_id: "x", nom: "Frites", quantite: 2, prix_unitaire: 3.5, options: [], choix: [], remarque: null } as never);
    const e = ecranCategories({ ...menu, categories_indisponibles: ["Desserts"] }, p, {}, { tutoiement: true, tour: 3, message: "✓ 2 × Frites ajoutés" });
    expect(e.screen).toBe("CATEGORIES_C");
    expect(e.data.liste_titre).toBe("✓ 2 × Frites ajoutés");
    expect(e.data.elements[0]).toMatchObject({ id: "commande", "main-content": { title: "Voir ma commande", description: "2 produits" }, end: { title: "7,00 €" } });
    const indispo = e.data.elements.at(-1)!;
    expect(indispo["main-content"]).toEqual({ title: "Desserts", metadata: "Indisponible pour le moment" });
    // Icône du panier sur « Voir ma commande », icône des couverts sur les
    // lignes sans photo (plus de carré blanc vide).
    expect(e.data.elements[0].start?.image).toBe(ICONE_PANIER);
    expect(indispo.start?.image).toBe(ICONE_COUVERTS);
    expect(e.data.elements.every((x) => x.start?.image && x.start.image !== IMAGE_VIDE)).toBe(true);
  });
  it("« Tes dernières commandes » en tête des catégories, chaque commande ajoutée en un appui", () => {
    const dernieres = [{ ref: "D1", titre: "2 Burger · 25,00 €", description: "2 × Burger Royal" }];
    const e = ecranCategories(menu, panierVide("e"), {}, { tutoiement: true, dernieres });
    expect(e.data.elements.map((c) => c["main-content"].title)).toEqual(["Tes dernières commandes", "Burgers", "Boissons", "Formules"]);
    expect(e.data.elements[0].start?.image).toBe(ICONE_HISTORIQUE);
    const p = ecranProduits(menu, CATEGORIE_DERNIERES, {}, { dernieres, tutoiement: true })!;
    expect(p.data.elements[0]["on-click-action"].payload).toEqual({ produit: "D1", categorie: CATEGORIE_DERNIERES });
    expect(routePermise("PRODUITS_A", "CATEGORIES_B")).toBe(true);
    expect(actionDepuisEcran("PRODUITS_A", { produit: "D1", categorie: CATEGORIE_DERNIERES })).toBe("produit");
    expect(ecranProduits(menu, CATEGORIE_DERNIERES, {}, {})).toBeNull();
  });
  it("fiche : groupes Requis / Facultatif, suppléments, total en direct, bouton actif une fois tout rempli", () => {
    const e = ecranProduit(menu, "P1", "c1", null)!;
    expect(e.screen).toBe("PRODUIT_A");
    expect(e.data.s1_titre).toBe("Cuisson · Requis");
    expect(e.data.s2_titre).toBe("Suppléments · Facultatif");
    expect((e.data.s2_options as { description?: string }[]).map((o) => o.description)).toEqual(["+1,50 €", "+1,00 €", "+0,50 €"]);
    expect(e.data.s2_max).toBe(2);
    expect(e.data.complet).toBe(false);
    expect(e.data.manquant).toBe(true);
    expect(e.data.manquant_texte).toBe("Sélectionne une option : Cuisson");
    expect(e.data.bouton).toBe("Ajouter au panier · 12,50 €");
    const rempli = ecranProduit(menu, "P1", "c1", null, { saisie: saisieDepuisCharge({ r1: "À point", c2: ["Bacon", "Oignons"], quantite: "2" }) })!;
    expect(rempli.data.complet).toBe(true);
    expect(rempli.data.manquant).toBe(false);
    expect(rempli.data.bouton).toBe("Ajouter au panier · 29,00 €");
    expect(rempli.data.r1_init).toBe("À point");
    expect(rempli.data.c2_init).toEqual(["Bacon", "Oignons"]);
    expect(rempli.data.q_init).toBe("2");
    const f = ecranProduit(menu, "F1", "formules", null)!;
    expect(f.data.s1_titre).toBe("Étape 1 · Burger · Requis");
    expect(f.data.s2_titre).toBe("Étape 2 · Boisson · Requis");
    expect(f.data.s1_options).toEqual([{ id: "P1", title: "Burger Royal" }]);
  });
  it("formulaire → article : options d'un plat, choix d'une formule, quantité bornée", () => {
    expect(demandeDepuisFormulaire({ ref: "P1", r1: "À point", c2: ["Bacon"], quantite: "2", r2: "-" })).toEqual({ groupes: [["À point"], ["Bacon"], [], [], [], []], ref: "P1", quantite: 2, options: ["À point", "Bacon"], choix: [], remarque: null, extras: [] });
    expect(demandeDepuisFormulaire({ ref: "F1", r1: "P1", r2: "P3", quantite: "99" })).toMatchObject({ quantite: 1, choix: ["P1", "P3"], options: [] });
  });
  it("résumé : articles à modifier, continuer, total, enregistrer ; réponse « Valider ma commande »", () => {
    const p = panierVide("e");
    p.articles.push({ id: "abc123", type: "produit", ref_id: "x", nom: "Burger Royal", quantite: 2, prix_unitaire: 12.5, options: [{ groupe: "Cuisson", nom: "À point", prix: 0 }], choix: [], remarque: null } as never);
    const e = ecranRecap(p, "EUR", { tutoiement: true, tour: 2 });
    expect(e.screen).toBe("RECAP_B");
    expect(e.data.total).toBe("Total : 25,00 € · 2 produits");
    expect(e.data.articles).toEqual([{ id: "abc123", title: "2 × Burger Royal", description: "25,00 € · À point" }]);
    expect(e.data).toMatchObject({ continuer_visible: true, articles_visible: true, bouton: "Valider ma commande · 25,00 €", complet: true });
    expect(e.data.limite).toBe("Je te confirme le total juste après.");
    expect(lireReponseFlow(JSON.stringify({ flow_token: "a".repeat(32), retirer: ["abc123", "<x>"] }))).toEqual({ jeton: "a".repeat(32), retirer: ["abc123"] });
    expect(lireReponseFlow({ response_json: JSON.stringify({ flow_token: "b".repeat(32) }) })).toEqual({ jeton: "b".repeat(32), retirer: [] });
    expect(lireReponseFlow("pas du json")).toBeNull();
  });
  it("carte de la vente additionnelle (twilio/card) : photo en variable, 2 boutons, repli en boutons", () => {
    const base = "https://x.supabase.co/storage/v1/object/sign/";
    const i = { type: "carte" as const, image: `${base}restaurant/g/produits/p.jpg?token=abc`, base_image: base, boutons: [{ id: "AJOUTER:P3", titre: "Ajouter ✓" }, { id: "VENTE_NON", titre: "Non merci" }], repli: { type: "boutons" as const, boutons: [{ id: "AJOUTER:P3", titre: "Ajouter ✓" }] } };
    expect(definitionContenu(i)).toEqual({
      "twilio/card": { title: "{{1}}", media: [`${base}{{2}}`], actions: [{ type: "QUICK_REPLY", title: "Ajouter ✓", id: "AJOUTER:P3" }, { type: "QUICK_REPLY", title: "Non merci", id: "VENTE_NON" }] },
    });
    expect(texteAvecChoix("Une boisson avec ça ? Coca-cola (2,50 €)", i)).toBe("Une boisson avec ça ? Coca-cola (2,50 €)");
  });
  it("contenu Twilio whatsapp/flows : flow_token en variable, repli en liste numérotée", () => {
    const i = { type: "flow" as const, flowId: "123", jeton: "tok", bouton: "Voir le menu", repli: { type: "liste" as const, bouton: "Catégories", items: [{ id: "CAT:1", titre: "Burgers" }] } };
    expect(definitionContenu(i)).toEqual({ "whatsapp/flows": { body: "{{1}}", button_text: "Voir le menu", flow_id: "123", flow_token: "{{2}}", flow_first_page_id: "ACCUEIL", is_flow_first_page_endpoint: false } });
    expect(texteAvecChoix("Voici le menu", i)).toBe("Voici le menu\n\n1. Burgers");
  });
});

describe("offres, frais de service et total calculés par le serveur", () => {
  const exp = validerExperience(
    {
      ton: "tutoiement",
      frais_service: { livraison: { type: "montant", valeur: 1 } },
      offres: {
        bienvenue: { actif: true, type: "pourcentage", valeur: 10, minimum: 10 },
        produit_offert: { actif: true, seuil: 30, produit_id: "33333333-3333-4333-8333-333333333333" },
        codes: [{ code: "noel5", type: "montant", valeur: 5, minimum: 20, actif: true }],
      },
    },
    "EUR"
  );
  it("validation : code mis en majuscules, frais par mode", () => {
    if (typeof exp === "string") throw new Error(exp);
    expect(exp.offres.codes[0].code).toBe("NOEL5");
    expect(calculerFraisService(25, "livraison", exp, "EUR")).toBe(1);
    expect(calculerFraisService(25, "a_emporter", exp, "EUR")).toBe(0);
    expect(validerExperience({ offres: { codes: [{ code: "x", type: "montant", valeur: 5 }] } }, "EUR")).toMatch(/invalide/);
  });
  it("meilleure remise (bienvenue ou code), produit offert, total", () => {
    if (typeof exp === "string") throw new Error(exp);
    const produits = [{ id: "33333333-3333-4333-8333-333333333333", nom: "Bissap", disponible: true }];
    const a = calculerOffres({ sousTotal: 25, exp, devise: "EUR", premiereCommande: true, code: "noel5", produits });
    expect(a.remises).toEqual([{ type: "code", code: "NOEL5", libelle: "Code NOEL5", montant: 5 }]);
    const b = calculerOffres({ sousTotal: 60, exp, devise: "EUR", premiereCommande: true, code: null, produits });
    expect(b.remise).toBe(6);
    expect(b.produitOffert?.nom).toBe("Bissap");
    expect(calculerOffres({ sousTotal: 15, exp, devise: "EUR", premiereCommande: false, code: "NOEL5", produits }).erreurCode).toMatch(/à partir de 20/);
    expect(totalCommande({ sousTotal: 25, fraisLivraison: 2.5, fraisService: 1, remise: 5 }, "EUR")).toBe(23.5);
    expect(EXPERIENCE_DEFAUT.ton).toBe("tutoiement");
  });
});

describe("suggestions de départ, abandon avant paiement, géocodage", () => {
  it("suggestions : 4 au plus, 80 caractères, sans emoji", () => {
    expect(validerSuggestions(["Je veux commander", "Voir le menu"])).toEqual({ suggestions: ["Je veux commander", "Voir le menu"] });
    expect(validerSuggestions(["a", "b", "c", "d", "e"])).toHaveProperty("erreur");
    expect(validerSuggestions(["Commander 🍔"])).toHaveProperty("erreur");
    expect(validerSuggestions(["x".repeat(81)])).toHaveProperty("erreur");
  });
  it("abandon : intention reconnue et message fixe", () => {
    expect(intentionAnnulation("finalement non, annule")).toBe(true);
    expect(intentionAnnulation("laisse tomber")).toBe(true);
    expect(intentionAnnulation("je veux un burger")).toBe(false);
    expect(messageAbandon(true, "fr")).toBe("Pas de souci, ta commande n'est pas payée, donc rien n'est parti en cuisine.");
    expect(messageAbandon(false, "fr")).toBe("Pas de souci, votre commande n'est pas payée, donc rien n'est parti en cuisine.");
  });
});

import { messageFlowPourClient } from "@/lib/restaurant/flows/flows";
describe("menu WhatsApp non publié", () => {
  it("message clair à la place de l'erreur brute, repli en liste annoncé", () => {
    const m = messageFlowPourClient(139002, "Meta a refusé la demande (code 139002) : Integrity requirements not met.")!;
    expect(m).toContain("contrôle d'intégrité");
    expect(m).toContain("liste cliquable");
    expect(m).not.toContain("139002");
    expect(messageFlowPourClient(null, null)).toBeNull();
    expect(messageFlowPourClient(139000, "Integrity requirements not met.")).toContain("vérification de l'entreprise");
  });
});

describe("vente additionnelle : boisson ou dessert reconnu sans suggestion réglée", () => {
  it("d'après le premier mot du plat, sinon la catégorie ; jamais « Coq au vin » ni « Burger aux fruits de mer »", () => {
    expect(natureVente("Coca-cola 33 cl", "Burger")).toBe("boisson");
    expect(natureVente("Tiramisu maison", "Burger")).toBe("dessert");
    expect(natureVente("Eau minérale", "Plats")).toBe("boisson");
    expect(natureVente("Jus de bissap", "Plats")).toBe("boisson");
    expect(natureVente("Coq au vin", "Plats")).toBeNull();
    expect(natureVente("Burger aux fruits de mer", "Burger")).toBeNull();
    expect(natureVente("Maison", "Desserts")).toBe("dessert");
  });
  it("source affichée dans les réglages", () => {
    expect(sourceVenteApres([{ nom: "Burger", categorie: "Burger", suggestions: 0 }], null, 0)).toBe("aucune");
    expect(sourceVenteApres([{ nom: "Burger", categorie: "Burger", suggestions: 0 }, { nom: "Coca", categorie: "Burger", suggestions: 0 }], null, 0)).toBe("auto");
    expect(sourceVenteApres([{ nom: "Burger", categorie: "Burger", suggestions: 1 }], null, 0)).toBe("suggestions");
    expect(sourceVenteApres([], "x", 0)).toBe("generale");
  });
});
