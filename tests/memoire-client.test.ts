import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";
import {
  adresseMemoireDepuis,
  ajouterPreferences,
  allergiesDepuisMessage,
  intentionOubli,
  lireMemoire,
  memeAdresse,
  nomDepuisReponse,
  prenomPlausible,
  remarqueAvecAllergies,
  textePromptMemoire,
  texteOubliConfirme,
} from "@/lib/contacts/memoire-commun";
import { enregistrerAdresseHabituelle, nommerContact, oublierInformationsContact } from "@/lib/contacts/memoire";
import { derniereCommandeValide } from "@/lib/restaurant/fidelisation";
import { resumerConversation, resumerConversationsTerminees } from "@/lib/contacts/resume";
import { nettoyerResume, PROMPT_RESUME, transcriptionPourResume, validerResumeEntreprise } from "@/lib/contacts/memoire-commun";
import { traiterActionContacts } from "@/lib/dashboard/actions-contacts";
import { genererReponseAssistant, type MessageHistorique, type ParametresAssistant } from "@/lib/assistant/ia";
import {
  appliquerChoix,
  chargerContexteRestaurant,
  executerOutilRestaurant,
  piecesRestaurantVides,
  prochaineEtape,
  propositionHabituelle,
  titreCommandeCourt,
  type ContexteRestaurant,
} from "@/lib/assistant/outils-restaurant";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import { COLONNES_COMMANDE, type ArticlePanier } from "@/lib/restaurant/commandes-commun";
import { repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import type { Conversation } from "@/lib/canaux/conversations";
import { allergenesDepuisTexte, contraintesDepuisMessage, contraintesPourCommandesEnCours } from "@/lib/restaurant/allergie-commande-commun";
import { remarqueAvecContraintes, signalerAllergieCommandes } from "@/lib/restaurant/allergie-commande";
import { commandesDistinctes } from "@/lib/restaurant/fidelisation-commun";

// Mémoire client (migration 057) : nom depuis le profil WhatsApp ou demandé
// une fois, adresse habituelle, commande habituelle (« Comme la dernière
// fois ? », même code que « Recommander pareil »), préférences, oubli.

const G = "26e63c82-5b7b-427d-99d2-c1ee71656dd1";
const E = "025b7c2b-be24-44d7-a12d-b8dffab9d016";
const NUMERO = "f4c694c7-9d07-4a70-8e37-8f0f6aefd0b9";
const CONV = "4893f960-a000-4c28-96c9-45bfcfc5b868";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAT = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
const BURGER = "00000000-0000-4000-8000-0000000000a2";
const COCA = "00000000-0000-4000-8000-0000000000a3";
const T = new Date("2026-12-24T11:00:00Z");
const ADRESSE = { texte: "6 rue de la Pomme", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.6, longitude: 1.44 };

const PARAMETRES: ParametresAssistant = {
  assistant_nom: "Assistant",
  assistant_prompt: "Tu réponds aux clients du restaurant.",
  assistant_ton: "amical",
  outil_faq_actif: true,
  outil_prise_rdv_actif: false,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
};

const article = (ref: string, nom: string, prix: number, quantite = 1): ArticlePanier => ({ id: `l-${ref}`, type: "produit", ref_id: ref, nom, quantite, prix_unitaire: prix, options: [], choix: [], remarque: null });

function base(contact: { nom?: string | null; memoire?: Record<string, unknown> } = {}) {
  const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 1 }) });
  b.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["restaurant"], fuseau_horaire: "Europe/Paris" });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: contact.nom ?? null, telephone: "+33600000001", memoire: contact.memoire ?? {} });
  b.inserer("restaurant_etablissements", {
    // Rejeux d'autres étapes : sans vente additionnelle (réglée par test).
    experience: { ventes: { mode: "aucune", suggestion_generale: null } },
    id: E,
    gestionnaire_id: G,
    nom: "Restaurant test",
    adresse_id: null,
    devise: "EUR",
    horaires_mode: "ouverture",
    horaires_commande: {},
    debut_service_soir: "16:00",
    position: 0,
    commandes_actives: true,
    modes: ["a_emporter", "livraison"],
    preparation_minutes: 20,
    intervalle_retrait_minutes: 15,
    delai_acceptation_minutes: 10,
    cadence_max_par_creneau: null,
    pause_jusqu_au: null,
    livraison: { zones: [{ id: "z1", nom: "Zone 1", type: "codes_postaux", frais: 0, valeurs: ["31000"], rayon_km: null }], minimum: 0, livreurs: [], expedition: "livreurs", frais_mode: "zones", prestataire: null, delai_minutes: 30, seuil_gratuit: null },
    paiement: { a_la_livraison: true, exception_livraison: true },
    paiement_connecte: null,
    channel_account_id: NUMERO,
    menu_source: "akilai",
  });
  b.inserer("restaurant_categories", { id: CAT, gestionnaire_id: G, etablissement_id: E, nom: "Burger", description: null, position: 0 });
  const plat = (id: string, nom: string, prix: number, position: number) =>
    b.inserer("restaurant_produits", { id, gestionnaire_id: G, etablissement_id: E, categorie_id: CAT, nom, description: null, photo_chemin: null, prix, taux_tva: null, position, mentions: [], allergenes: [], service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", groupes_options: [], suggestions: [] });
  plat(BURGER, "Burger Royal", 13, 0);
  plat(COCA, "Coca-cola", 2.5, 1);
  return b;
}

function ancienneCommande(b: BaseMemoire, creeLe: string, p: { prix?: number } = {}) {
  b.inserer("restaurant_commandes", {
    id: crypto.randomUUID(),
    gestionnaire_id: G,
    etablissement_id: E,
    contact_id: CONTACT,
    conversation_id: CONV,
    numero: 7,
    statut: "terminee",
    mode: "livraison",
    adresse: { ...ADRESSE, zone: "z1" },
    table_nom: null,
    articles: [article(BURGER, "Burger Royal", p.prix ?? 12.5, 2), article(COCA, "Coca-cola", 2.5)],
    remises: [],
    created_at: creeLe,
  });
}

async function contexte(b: BaseMemoire, historique: (MessageHistorique & { created_at: string })[], maintenant = T) {
  const c = b.table("contacts")[0] as { nom: string | null; memoire: unknown };
  return (await chargerContexteRestaurant(b.client(), {
    gestionnaireId: G,
    conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO, dernier_entrant_le: maintenant.toISOString() },
    contact: { nom: c.nom, telephone: "+33600000001", memoire: lireMemoire(c.memoire) },
    historique,
    maintenant,
  })) as ContexteRestaurant;
}

describe("1. Nom : profil WhatsApp ou réponse du client", () => {
  it("un vrai prénom est gardé, pas un emoji seul, « Maman », un numéro ou un nom d'entreprise", () => {
    expect(prenomPlausible("Awa")).toBe("Awa");
    expect(prenomPlausible("moussa diop")).toBe("Moussa Diop");
    expect(prenomPlausible("Awa 🌸")).toBe("Awa");
    expect(prenomPlausible("Jean-Marc")).toBe("Jean-Marc");
    expect(prenomPlausible("N'Diaye")).toBe("N'Diaye");
    for (const non of ["😍", "🌸🌸", "Maman ❤️", "Mon amour", "Papa", "Bébé", "0612345678", "Awa2024", "Boutique Diallo Mode Officielle", "Mrkt", "~", "www.resto.sn"]) {
      expect(prenomPlausible(non), non).toBeNull();
    }
  });

  it("réponse à « À quel nom je mets la commande ? »", () => {
    expect(nomDepuisReponse("C'est Awa")).toBe("Awa");
    expect(nomDepuisReponse("au nom de moussa")).toBe("Moussa");
    expect(nomDepuisReponse("Awa Diop")).toBe("Awa Diop");
    expect(nomDepuisReponse("pourquoi ?")).toBeNull();
    expect(nomDepuisReponse("je préfère ne pas le dire du tout")).toBeNull();
  });

  it("profil WhatsApp : seulement si le contact n'a pas de nom ; le prénom donné par le client remplace le nom de profil, jamais un nom saisi par l'entreprise", async () => {
    const b = base();
    expect(await nommerContact(b.client(), G, CONTACT, "Maman 💕", "profil_whatsapp")).toBeNull();
    expect((b.table("contacts")[0] as { nom: string | null }).nom).toBeNull();
    expect(await nommerContact(b.client(), G, CONTACT, "awa", "profil_whatsapp")).toBe("Awa");
    expect(await nommerContact(b.client(), G, CONTACT, "Fatou", "client")).toBe("Fatou");
    expect(b.table("contacts")[0]).toMatchObject({ nom: "Fatou", memoire: { nom_source: "client" } });
    // Nom saisi par l'entreprise : jamais écrasé.
    const b2 = base({ nom: "Mme Sarr (cliente VIP)" });
    expect(await nommerContact(b2.client(), G, CONTACT, "Khady", "client")).toBe("Mme Sarr (cliente VIP)");
  });

  it("prénom inconnu : demandé une seule fois, juste avant le récapitulatif, puis enregistré sur la fiche et dans la commande", async () => {
    const b = base();
    const historique: (MessageHistorique & { created_at: string })[] = [];
    const tour = async (client: string, choix?: string, minute = 0) => {
      const maintenant = new Date(T.getTime() + minute * 60_000);
      historique.push({ direction: "entrant", contenu: client, metadonnees: choix ? { interactif_choix: choix } : {}, created_at: maintenant.toISOString() });
      const ctx = await contexte(b, historique, maintenant);
      const r = await genererReponseAssistant(PARAMETRES, ctx.contact.nom, historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant, supabase: b.client(), restaurant: ctx }, {
        creerCompletion: async () => {
          throw new Error("OpenAI ne doit pas être appelé");
        },
      });
      historique.push({ direction: "sortant", contenu: r.texte, metadonnees: {}, created_at: new Date(maintenant.getTime() + 5000).toISOString() });
      return r;
    };
    await tour("Burger Royal", "Burger Royal (P1)");
    const r = await tour("À emporter", "À emporter (MODE:a_emporter)", 1);
    expect(r.texte).toContain("À quel nom je mets la commande ?");
    const recap = await tour("C'est Awa", undefined, 2);
    // Le prénom vient d'être donné : remercié une fois, pas répété au récapitulatif.
    expect(recap.texte).toMatch(/^Merci Awa\.\n\n\*Ta commande\*/);
    expect(recap.texte).not.toContain("👤");
    expect(b.table("contacts")[0]).toMatchObject({ nom: "Awa", memoire: { nom_source: "client" } });
  });

  it("le client ne donne pas son prénom : la commande continue, la question n'est pas reposée", async () => {
    const b = base();
    const historique: (MessageHistorique & { created_at: string })[] = [];
    const tour = async (client: string, choix?: string, minute = 0) => {
      const maintenant = new Date(T.getTime() + minute * 60_000);
      historique.push({ direction: "entrant", contenu: client, metadonnees: choix ? { interactif_choix: choix } : {}, created_at: maintenant.toISOString() });
      const ctx = await contexte(b, historique, maintenant);
      const r = await genererReponseAssistant(PARAMETRES, ctx.contact.nom, historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant, supabase: b.client(), restaurant: ctx }, {
        creerCompletion: async () => {
          throw new Error("OpenAI ne doit pas être appelé");
        },
      });
      historique.push({ direction: "sortant", contenu: r.texte, metadonnees: {}, created_at: new Date(maintenant.getTime() + 5000).toISOString() });
      return r;
    };
    await tour("Burger Royal", "Burger Royal (P1)");
    await tour("À emporter", "À emporter (MODE:a_emporter)", 1);
    const r = await tour("non merci c'est bon", undefined, 2);
    expect(r.texte).toContain("*Ta commande*");
    expect(r.texte).not.toContain("👤");
    expect((b.table("contacts")[0] as { nom: string | null }).nom).toBeNull();
  });
});

describe("2. Adresse habituelle", () => {
  it("proposée avec deux boutons à la commande suivante ; acceptée sans nouvelle carte", async () => {
    const b = base({ nom: "Awa", memoire: { adresse: adresseMemoireDepuis(ADRESSE, T) } });
    const ctx = await contexte(b, [{ direction: "entrant", contenu: "Livraison", metadonnees: {}, created_at: T.toISOString() }]);
    ctx.panier.articles = [article(BURGER, "Burger Royal", 13)];
    ctx.panier.mode = "livraison";
    const e = prochaineEtape(ctx, T);
    expect(e.etape).toBe("adresse_habituelle");
    expect(e.texte).toBe("Livrer au 6 rue de la Pomme, 31000 Toulouse ?");
    expect(e.interactif).toEqual({
      type: "boutons",
      boutons: [
        { id: "ADRESSE_HABITUELLE", titre: "Oui, livrer ici" },
        { id: "ADRESSE_AUTRE", titre: "Autre adresse" },
        { id: "MODE:a_emporter", titre: "À emporter" },
      ],
    });
    appliquerChoix("ADRESSE_HABITUELLE", ctx.panier, ctx.etablissement, ctx.menu, ctx.contact.memoire);
    expect(ctx.panier.adresse).toMatchObject({ texte: "6 rue de la Pomme", code_postal: "31000", confirmee: true });
    expect(["adresse", "confirmation_adresse", "adresse_habituelle"]).not.toContain(prochaineEtape(ctx, T).etape);
  });

  it("« Autre adresse » : l'adresse est demandée comme d'habitude", async () => {
    const b = base({ nom: "Awa", memoire: { adresse: adresseMemoireDepuis(ADRESSE, T) } });
    const ctx = await contexte(b, [{ direction: "entrant", contenu: "Livraison", metadonnees: {}, created_at: T.toISOString() }]);
    ctx.panier.articles = [article(BURGER, "Burger Royal", 13)];
    ctx.panier.mode = "livraison";
    appliquerChoix("ADRESSE_AUTRE", ctx.panier, ctx.etablissement, ctx.menu, ctx.contact.memoire);
    expect(prochaineEtape(ctx, T).etape).toBe("adresse");
  });

  it("adresse écrite identique à l'adresse habituelle : pas de nouvelle carte de confirmation", async () => {
    const b = base({ nom: "Awa", memoire: { adresse: adresseMemoireDepuis(ADRESSE, T) } });
    const ctx = await contexte(b, [{ direction: "entrant", contenu: "6 rue de la pomme 31000 Toulouse", metadonnees: {}, created_at: T.toISOString() }]);
    ctx.panier.articles = [article(BURGER, "Burger Royal", 13)];
    ctx.panier.mode = "livraison";
    const geocoder = vi.fn(async () => ({ latitude: 43.61, longitude: 1.45, adresse: "6 Rue de la Pomme, 31000 Toulouse", code_postal: "31000", ville: "Toulouse", precision: "exacte" as const }));
    const pieces = piecesRestaurantVides();
    await executerOutilRestaurant("gerer_panier", JSON.stringify({ action: "preciser", adresse: "6 rue de la pomme 31000 Toulouse" }), { supabase: b.client(), ctx, pieces, maintenant: T, deps: { geocodage: true, geocoder } });
    expect(geocoder).not.toHaveBeenCalled();
    expect(ctx.panier.adresse?.confirmee).toBe(true);
    expect(pieces.localisation ?? null).toBeNull();
    expect(memeAdresse({ texte: "12 avenue Foch", code_postal: "31000" }, adresseMemoireDepuis(ADRESSE, T))).toBe(false);
  });

  it("la dernière adresse confirmée est enregistrée sur le contact", async () => {
    const b = base();
    await enregistrerAdresseHabituelle(b.client(), G, CONTACT, ADRESSE, T);
    expect(lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire).adresse).toMatchObject({ texte: "6 rue de la Pomme", code_postal: "31000", ville: "Toulouse" });
  });
});

describe("3. Commande habituelle : « Comme la dernière fois ? »", () => {
  it("« je voudrais commander » : dernière commande refaite au prix actuel, boutons Oui / Voir le menu, sans OpenAI ; « Oui » reprend le panier (code de « Recommander pareil »)", async () => {
    const b = base({ nom: "Awa", memoire: { adresse: adresseMemoireDepuis(ADRESSE, T) } });
    ancienneCommande(b, "2026-12-20T12:00:00Z");
    const historique: (MessageHistorique & { created_at: string })[] = [{ direction: "entrant", contenu: "Je voudrais commander", metadonnees: {}, created_at: T.toISOString() }];
    const ctx = await contexte(b, historique);
    const r = await genererReponseAssistant(PARAMETRES, "Awa", historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: T, supabase: b.client(), restaurant: ctx }, {
      creerCompletion: async () => {
        throw new Error("OpenAI ne doit pas être appelé");
      },
    });
    // Test du 25/12 à 16:03 : une seule question, l'adresse habituelle
    // proposée ; le menu vient après le choix.
    expect(r.restaurant?.avant ?? []).toHaveLength(0);
    expect(r.texte).toBe("Avec plaisir Awa ! 😊 Je te livre au 6 rue de la Pomme comme d'habitude, ou tu passes la récupérer ?");
    historique.push({ direction: "sortant", contenu: r.texte, metadonnees: {}, created_at: new Date(T.getTime() + 5000).toISOString() });
    const t1 = new Date(T.getTime() + 15_000);
    historique.push({ direction: "entrant", contenu: "Livraison", metadonnees: { interactif_choix: "Livraison (ADRESSE_HABITUELLE)" }, created_at: t1.toISOString() });
    const ctx1 = await contexte(b, historique, t1);
    const r1 = await genererReponseAssistant(PARAMETRES, "Awa", historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: t1, supabase: b.client(), restaurant: ctx1 }, {
      creerCompletion: async () => {
        throw new Error("OpenAI ne doit pas être appelé");
      },
    });
    expect(r1.texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    const premiere = (r1.restaurant?.interactif as { items: { id: string; titre: string; description?: string }[] }).items[0];
    expect(premiere).toMatchObject({ id: "recommander_pareil", titre: "Comme la dernière fois" });
    expect(premiere.description?.replace(/\s/g, " ")).toBe("2 × Burger Royal, 1 × Coca-cola · 28,50 €");
    expect(r1.restaurant?.interactif?.type).toBe("liste");
    expect(ctx1.panier.mode).toBe("livraison");
    expect(ctx1.panier.adresse?.confirmee).toBe(true);

    historique.push({ direction: "sortant", contenu: r1.texte, metadonnees: {}, created_at: new Date(T.getTime() + 20000).toISOString() });
    const t2 = new Date(T.getTime() + 30_000);
    historique.push({ direction: "entrant", contenu: "Oui", metadonnees: { interactif_choix: "Oui (recommander_pareil)" }, created_at: t2.toISOString() });
    const ctx2 = await contexte(b, historique, t2);
    const r2 = await genererReponseAssistant(PARAMETRES, "Awa", historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: t2, supabase: b.client(), restaurant: ctx2 }, {
      creerCompletion: async () => {
        throw new Error("OpenAI ne doit pas être appelé");
      },
    });
    expect(ctx2.panier.articles.map((a) => [a.nom, a.quantite, a.prix_unitaire])).toEqual([["Burger Royal", 2, 13], ["Coca-cola", 1, 2.5]]);
    expect(ctx2.panier.mode).toBe("livraison");
    // Mode et adresse déjà connus : récapitulatif tout de suite, sans question.
    expect(r2.restaurant?.avant ?? []).toHaveLength(0);
    expect(r2.texte).toMatch(/^C'est noté, je reprends ta dernière commande\.\n\n\*Ta commande\*/);
    expect(r2.texte).toContain("6 rue de la Pomme");
    expect(r2.texte).not.toContain("👤");
  });

  it("« À emporter » à la question de l'adresse : la commande reprise passe en retrait", async () => {
    const b = base({ nom: "Awa", memoire: { adresse: adresseMemoireDepuis(ADRESSE, T) } });
    ancienneCommande(b, "2026-12-20T12:00:00Z");
    const historique: (MessageHistorique & { created_at: string })[] = [{ direction: "entrant", contenu: "Oui", metadonnees: { interactif_choix: "Oui (recommander_pareil)" }, created_at: T.toISOString() }];
    const ctx = await contexte(b, historique);
    await genererReponseAssistant(PARAMETRES, "Awa", historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: T, supabase: b.client(), restaurant: ctx }, {
      creerCompletion: async () => {
        throw new Error("OpenAI ne doit pas être appelé");
      },
    });
    const t2 = new Date(T.getTime() + 30_000);
    historique.push({ direction: "entrant", contenu: "À emporter", metadonnees: { interactif_choix: "À emporter (MODE:a_emporter)" }, created_at: t2.toISOString() });
    const ctx2 = await contexte(b, historique, t2);
    expect(ctx2.panier.mode).toBe("a_emporter");
    expect(ctx2.panier.adresse).toBeNull();
    expect(prochaineEtape(ctx2, t2).etape).not.toMatch(/adresse/);
  });

  it("pas de proposition sans commande précédente, ni quand les plats ne sont plus disponibles", async () => {
    const b = base({ nom: "Awa" });
    const ctx = await contexte(b, [{ direction: "entrant", contenu: "Je voudrais commander", metadonnees: {}, created_at: T.toISOString() }]);
    expect(propositionHabituelle(ctx, "fr")).toBeNull();
    ctx.derniereCommande = { id: "x", numero: 1, articles: [article("00000000-0000-4000-8000-0000000000ff", "Plat retiré", 9)], mode: "a_emporter", adresse: null, table_nom: null };
    expect(propositionHabituelle(ctx, "fr")).toBeNull();
  });
});

describe("4. Préférences et allergies", () => {
  it("allergies écrites reconnues, préférences dédoublonnées, rappelées au modèle et ajoutées en remarque", () => {
    expect(allergiesDepuisMessage("Je suis allergique aux arachides")).toEqual(["arachides"]);
    expect(allergiesDepuisMessage("allergie au gluten et merci")).toEqual(["gluten"]);
    expect(allergiesDepuisMessage("Pas d'allergie")).toEqual([]);
    let m = ajouterPreferences({}, [{ texte: "sans oignon", type: "preference" }, { texte: "arachides", type: "allergie" }], T);
    m = ajouterPreferences(m, [{ texte: "Sans  oignon", type: "preference" }], T);
    expect(m.preferences?.map((p) => [p.texte, p.type])).toEqual([["sans oignon", "preference"], ["arachides", "allergie"]]);
    const prompt = textePromptMemoire(m);
    expect(prompt).toContain("Allergies : arachides");
    expect(prompt).toContain("Préférences : sans oignon");
    expect(remarqueAvecAllergies("Bien cuit", m)).toBe("Bien cuit · Allergie : arachides");
    expect(remarqueAvecAllergies("Allergie : arachides", m)).toBe("Allergie : arachides");
  });

  it("outil noter_preference : gardé sur la fiche du contact", async () => {
    const b = base({ nom: "Awa" });
    const ctx = await contexte(b, [{ direction: "entrant", contenu: "Toujours sans oignon pour moi", metadonnees: {}, created_at: T.toISOString() }]);
    const r = JSON.parse(await executerOutilRestaurant("noter_preference", JSON.stringify({ texte: "sans oignon", type: "preference" }), { supabase: b.client(), ctx, pieces: piecesRestaurantVides(), maintenant: T }));
    expect(r.succes).toBe(true);
    expect(lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire).preferences?.[0]).toMatchObject({ texte: "sans oignon", type: "preference" });
  });
});

describe("5. « Oublie mes informations »", () => {
  it("demande reconnue (fr, en), pas une phrase ordinaire", () => {
    for (const oui of ["Oublie mes informations", "Supprimez mes données svp", "efface mon adresse", "Please forget my data"]) expect(intentionOubli(oui), oui).toBe(true);
    for (const non of ["J'ai oublié mon code promo", "Supprime le coca de ma commande", "Mes informations sont bonnes"]) expect(intentionOubli(non), non).toBe(false);
    expect(texteOubliConfirme(true)).toContain("j'ai effacé ton adresse, tes préférences, ta commande habituelle et le résumé de nos échanges");
  });

  it("adresse, préférences et commande habituelle effacées ; les commandes restent", async () => {
    const b = base({ nom: "Awa", memoire: { adresse: adresseMemoireDepuis(ADRESSE, T), preferences: [{ texte: "arachides", type: "allergie", le: T.toISOString() }] } });
    ancienneCommande(b, "2026-12-20T12:00:00Z");
    await oublierInformationsContact(b.client(), G, CONTACT, T);
    const m = lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire);
    expect(m).toEqual({ oubli_le: T.toISOString() });
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(await derniereCommandeValide(b.client(), G, CONTACT, E, m.oubli_le)).toBeNull();
    // Commande passée après l'oubli : de nouveau la commande habituelle.
    ancienneCommande(b, "2026-12-24T12:00:00Z");
    expect(await derniereCommandeValide(b.client(), G, CONTACT, E, m.oubli_le)).not.toBeNull();
    const ctx = await contexte(b, [{ direction: "entrant", contenu: "Je voudrais commander", metadonnees: {}, created_at: T.toISOString() }]);
    expect(ctx.contact.memoire?.adresse).toBeUndefined();
  });
});

describe("6. Résumé client après une conversation terminée", () => {
  const AUTRE_G = "99999999-9999-4999-8999-999999999999";
  const AUTRE_CONTACT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const ilYa = (h: number) => new Date(T.getTime() - h * 3600_000).toISOString();

  function baseResume(memoire: Record<string, unknown> = {}) {
    const b = base({ nom: "Awa", memoire });
    // Même numéro dans un autre compte : jamais lu ni modifié.
    b.inserer("contacts", { id: AUTRE_CONTACT, gestionnaire_id: AUTRE_G, nom: "Awa", telephone: "+33600000001", memoire: { resume: { texte: "Résumé de l'autre compte", le: ilYa(48), source: "ia" } } });
    b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", publication_id: null, dernier_entrant_le: ilYa(3), dernier_message_le: ilYa(3), resume_le: null, resume_echecs: 0 });
    const msg = (direction: string, auteur: string, contenu: string, h: number) =>
      b.inserer("messages", { gestionnaire_id: G, conversation_id: CONV, direction, auteur, contenu, created_at: ilYa(h) });
    msg("entrant", "client", "Bonjour, 2 burgers royal à emporter, sans oignon svp", 3.2);
    msg("sortant", "ia", "C'est noté !", 3.1);
    msg("entrant", "client", "Je passe vers 19h", 3);
    return b;
  }

  it("règles de forme : 2 lignes, 300 caractères, sans puces ; transcription étiquetée ; consigne sans donnée sensible", () => {
    expect(nettoyerResume("- Commande souvent 2 burgers\n- Retrait vers 19h\n- Troisième ligne")).toBe("Commande souvent 2 burgers\nRetrait vers 19h");
    expect(nettoyerResume("x".repeat(500))?.length).toBe(300);
    expect(nettoyerResume("  ")).toBeNull();
    // Cas réel du 23/12 : l'adresse recopiée par le modèle est retirée.
    expect(nettoyerResume("Client commande souvent des plats en livraison. Adresse de livraison : 6 rue de la Pomme, 31000 Toulouse. Aime le Burger Royal sans oignon.")).toBe("Client commande souvent des plats en livraison. Aime le Burger Royal sans oignon.");
    expect(nettoyerResume("Livré au 12 avenue Cheikh Anta Diop.\nJoignable au +221 77 123 45 67.")).toBeNull();
    expect(nettoyerResume("Écrit depuis awa@exemple.sn. Commande le vendredi soir.")).toBe("Commande le vendredi soir.");
    expect(nettoyerResume("Prend 2 menus pour 19h, paie à la livraison.")).toBe("Prend 2 menus pour 19h, paie à la livraison.");
    expect(nettoyerResume(null)).toBeNull();
    expect(transcriptionPourResume([{ direction: "entrant", contenu: "Bonjour" }, { direction: "sortant", auteur: "ia", contenu: "Salut" }, { direction: "sortant", auteur: "humain", contenu: "Je m'en occupe" }])).toBe("Client : Bonjour\nAssistant : Salut\nÉquipe : Je m'en occupe");
    expect(PROMPT_RESUME).toContain("2 lignes au plus");
    expect(PROMPT_RESUME).toContain("sauf allergies et intolérances alimentaires");
    expect(textePromptMemoire({ resume: { texte: "Prend 2 burgers sans oignon, retrait vers 19h.", le: "", source: "ia" } })).toContain("Résumé des échanges précédents : Prend 2 burgers sans oignon, retrait vers 19h.");
  });

  it("un appel gpt-4o-mini par conversation terminée : remplace le résumé précédent (donné au modèle), conversation marquée, autre compte intact", async () => {
    const b = baseResume({ resume: { texte: "Ancien résumé.", le: ilYa(72), source: "entreprise" } });
    const appel = vi.fn(async () => JSON.stringify({ resume: "Prend 2 Burger Royal sans oignon à emporter.\nRetrait vers 19h." }));
    const sb = b.client();
    expect(await resumerConversation(sb, CONV, { appel, maintenant: T })).toBe(true);
    expect(appel).toHaveBeenCalledTimes(1);
    const [systeme, contenu] = appel.mock.calls[0] as unknown as [string, string];
    expect(systeme).toBe(PROMPT_RESUME);
    expect(contenu).toContain("Résumé précédent : Ancien résumé.");
    expect(contenu).toContain("Client : Je passe vers 19h");
    const contact = b.table("contacts").find((c) => c.id === CONTACT) as { memoire: unknown };
    expect(lireMemoire(contact.memoire).resume).toEqual({ texte: "Prend 2 Burger Royal sans oignon à emporter.\nRetrait vers 19h.", le: T.toISOString(), source: "ia" });
    expect(b.table("conversations")[0]).toMatchObject({ resume_le: ilYa(3), resume_echecs: 0 });
    expect((b.table("contacts").find((c) => c.id === AUTRE_CONTACT) as { memoire: { resume: { texte: string } } }).memoire.resume.texte).toBe("Résumé de l'autre compte");
    // Rien de nouveau depuis : pas de nouvel appel.
    expect(await resumerConversation(sb, CONV, { appel, maintenant: T })).toBe(false);
    expect(appel).toHaveBeenCalledTimes(1);
  });

  it("job de reprise : conversations listées par conversations_a_resumer ; échec compté (3 au plus, filtre en base)", async () => {
    const b = baseResume();
    (b as unknown as { rpcs: Record<string, unknown> }).rpcs.conversations_a_resumer = () => ({ data: [CONV] });
    const appel = vi.fn(async () => {
      throw new Error("panne");
    });
    expect(await resumerConversationsTerminees(b.client(), { appel })).toEqual({ traitees: 1, resumes: 0 });
    expect(b.table("conversations")[0]).toMatchObject({ resume_le: null, resume_echecs: 1 });
    expect(lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire).resume).toBeUndefined();
  });

  it("après « oublie mes informations » : résumé effacé, et les messages d'avant l'oubli ne sont plus résumés", async () => {
    const b = baseResume({ resume: { texte: "Ancien résumé.", le: ilYa(72), source: "ia" } });
    await oublierInformationsContact(b.client(), G, CONTACT, new Date(T.getTime() - 2.5 * 3600_000));
    expect(lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire).resume).toBeUndefined();
    const appel = vi.fn(async () => JSON.stringify({ resume: "ne doit pas être écrit" }));
    expect(await resumerConversation(b.client(), CONV, { appel, maintenant: T })).toBe(false);
    expect(appel).not.toHaveBeenCalled();
  });

  it("modifiable par l'entreprise sur la fiche (500 caractères, vide = effacé), refusé pour le contact d'un autre compte", async () => {
    expect(validerResumeEntreprise("x".repeat(501)).ok).toBe(false);
    expect(validerResumeEntreprise("  ")).toEqual({ ok: true, texte: null });
    const b = baseResume();
    const r = await traiterActionContacts("contact.modifierResume", { id: CONTACT, resume: "Client fidèle, toujours à emporter." }, G, b.client());
    expect(r.status).toBe(200);
    expect(lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire).resume).toMatchObject({ texte: "Client fidèle, toujours à emporter.", source: "entreprise" });
    const refus = await traiterActionContacts("contact.modifierResume", { id: AUTRE_CONTACT, resume: "x" }, G, b.client());
    expect(refus.status).toBe(404);
    await traiterActionContacts("contact.modifierResume", { id: CONTACT, resume: "" }, G, b.client());
    expect(lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire).resume).toBeUndefined();
  });
});

// --- Suite du test réel du 23/12 à 19:36 (+221, commande #004) ------------------------

const SATAY = "00000000-0000-4000-8000-0000000000a4";
const CMD_004 = "dddddddd-0000-4000-8000-000000000004";

function baseAllergie(statut = "nouvelle", hubrise: string | null = null) {
  const b = base({ nom: "Awa" });
  b.inserer("restaurant_produits", { id: SATAY, gestionnaire_id: G, etablissement_id: E, categorie_id: CAT, nom: "Brochettes satay", description: null, photo_chemin: null, prix: 9, taux_tva: null, position: 2, mentions: [], allergenes: ["arachides", "soja"], service: "journee", jours: [1, 2, 3, 4, 5, 6, 7], statut: "en_vente", groupes_options: [], suggestions: [] });
  b.inserer("restaurant_commandes", {
    id: CMD_004,
    gestionnaire_id: G,
    etablissement_id: E,
    contact_id: CONTACT,
    conversation_id: CONV,
    numero: 4,
    statut,
    mode: "livraison",
    articles: [article(BURGER, "Burger Royal", 13), article(SATAY, "Brochettes satay", 9)],
    remarque: "Sonner au 2e",
    alertes_allergie: [],
    hubrise_statut: hubrise,
    created_at: new Date(T.getTime() - 3 * 60_000).toISOString(),
  });
  return b;
}

const AUTOMATISATION = {
  id: "88888888-8888-4888-8888-888888888888",
  gestionnaire_id: G,
  statut: "actif",
  nom: "Assistant",
  prompt: "",
  ton: "amical",
  outil_faq_actif: true,
  outil_prise_rdv_actif: false,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
  delai_reprise_ia_minutes: 120,
} satisfies AutomatisationAssistant;

async function repondreRejeu(b: BaseMemoire, texte: string, p: { iaActive?: boolean } = {}) {
  b.inserer("messages", { id: crypto.randomUUID(), conversation_id: CONV, gestionnaire_id: G, direction: "entrant", auteur: "client", type: "texte", contenu: texte, metadonnees: {}, created_at: T.toISOString() });
  const notifierEquipe = vi.fn(async () => ({ envoyes: 1 }));
  const envoyer = vi.fn(async () => null);
  const genererReponse = vi.fn(async () => ({ texte: "réponse de l'IA" }));
  const resultat = await repondreAuClient({
    supabase: b.client(),
    conversation: { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO, ia_active: p.iaActive ?? true, ia_pause_raison: p.iaActive === false ? "manuel" : null, ia_pause_le: null, ia_reprise_prevue_le: null, dernier_entrant_le: T.toISOString() } as unknown as Conversation,
    automatisation: AUTOMATISATION,
    contactNom: "Awa",
    capacites: CAPACITES_WHATSAPP,
    envoyer,
    genererReponse: genererReponse as never,
    googleCalendarConnecte: async () => false,
    signalerAllergie: (s, e) => signalerAllergieCommandes(s, e, { notifierEquipe: notifierEquipe as never }),
    maintenant: T,
  });
  return { resultat, envoyer, genererReponse, notifierEquipe };
}

describe("7. Rejeu du 23 décembre à 19 h 36 : allergie signalée après la commande #004", () => {
  it("« je suis allergique aux arachides » juste après la confirmation : remarque, alerte sur la carte, équipe prévenue, réponse du serveur sans OpenAI", async () => {
    const b = baseAllergie();
    const { resultat, envoyer, genererReponse, notifierEquipe } = await repondreRejeu(b, "je suis allergique aux arachides");
    // Plat concerné : « je reviens vers toi pour adapter ta commande » est
    // tenu par un transfert à l'équipe (IA en pause, équipe notifiée).
    expect(resultat).toBe("transfert");
    expect(genererReponse).not.toHaveBeenCalled();
    const c = b.table("restaurant_commandes").find((x) => x.id === CMD_004)!;
    expect(c.remarque).toBe("Sonner au 2e · ALLERGIE : arachides");
    expect(c.allergie_signalee_le).toBe(T.toISOString());
    expect(c.alertes_allergie).toEqual([{ texte: "arachides", le: T.toISOString(), plats: ["Brochettes satay"], caisse: null }]);
    // Équipe : notification du tableau de bord + WhatsApp (canal des nouvelles commandes).
    const notif = b.table("notifications").find((n) => n.type === "allergie_commande")!;
    expect(notif.titre).toBe("ALLERGIE signalée après la commande #004");
    expect(notif.message).toContain("arachides (Brochettes satay en contient d'après sa fiche)");
    expect(notifierEquipe).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ numero: "#004", restaurant: "Restaurant test", allergie: "arachides (Brochettes satay en contient d'après sa fiche)" }));
    // Client : cuisine prévenue, plat concerné nommé, aucune garantie d'absence de traces.
    const texte = (envoyer.mock.calls[0] as unknown[])[0] as string;
    expect(texte).toContain("J'ai prévenu la cuisine pour ta commande #004 (allergie : arachides).");
    expect(texte).toContain("d'après mes fiches, Brochettes satay en contient");
    expect(texte).toContain("Je ne peux pas garantir l'absence totale de traces.");
    expect(texte).not.toMatch(/sans risque|garanti sans|aucune trace/i);
    // Mémoire : l'allergie est gardée pour la suite.
    expect(lireMemoire((b.table("contacts")[0] as { memoire: unknown }).memoire).preferences?.[0]).toMatchObject({ texte: "arachides", type: "allergie" });
  });

  it("aucun plat ne contient l'allergène d'après les fiches : cuisine prévenue, sans promesse ; vouvoiement respecté", async () => {
    const b = baseAllergie();
    (b.table("restaurant_etablissements")[0] as Record<string, unknown>).experience = { ton: "vouvoiement" };
    const { envoyer } = await repondreRejeu(b, "Attention je suis intolérant au lactose");
    const texte = (envoyer.mock.calls[0] as unknown[])[0] as string;
    expect(texte).toContain("J'ai prévenu la cuisine pour votre commande #004 (allergie : lactose).");
    expect(texte).not.toContain("d'après nos fiches");
    expect(texte).toContain("Je ne peux pas garantir l'absence totale de traces.");
  });

  it("déjà transmise à la caisse : l'alerte le dit à l'équipe ; pas encore transmise : la remarque partira avec la commande", async () => {
    const envoyee = baseAllergie("acceptee", "envoyee");
    await repondreRejeu(envoyee, "je suis allergique aux arachides");
    expect((envoyee.table("restaurant_commandes")[0].alertes_allergie as { caisse: string }[])[0].caisse).toBe("deja_transmise");
    expect(envoyee.table("notifications").find((n) => n.type === "allergie_commande")?.message).toContain("Déjà transmise à la caisse : prévenez-la.");
    const enAttente = baseAllergie("nouvelle", "a_envoyer");
    await repondreRejeu(enAttente, "je suis allergique aux arachides");
    expect((enAttente.table("restaurant_commandes")[0].alertes_allergie as { caisse: string }[])[0].caisse).toBe("incluse");
    expect(enAttente.table("restaurant_commandes")[0].remarque).toContain("ALLERGIE : arachides");
  });

  it("IA en pause (l'équipe a la main) : l'équipe est quand même alertée, aucune réponse au client", async () => {
    const b = baseAllergie("en_preparation");
    const { resultat, envoyer, notifierEquipe } = await repondreRejeu(b, "je suis allergique aux arachides", { iaActive: false });
    expect(resultat).toBe("pause");
    expect(envoyer).not.toHaveBeenCalled();
    expect(notifierEquipe).toHaveBeenCalledTimes(1);
    expect(b.table("restaurant_commandes")[0].remarque).toContain("ALLERGIE : arachides");
  });

  it("aucune commande en cours (terminée, refusée) : pas d'alerte, l'assistant répond normalement", async () => {
    for (const statut of ["terminee", "refusee", "annulee"]) {
      const b = baseAllergie(statut);
      const { genererReponse } = await repondreRejeu(b, "je suis allergique aux arachides");
      expect(genererReponse).toHaveBeenCalled();
      expect(b.table("notifications").some((n) => n.type === "allergie_commande")).toBe(false);
    }
  });

  it("détection : allergies, intolérances et contraintes ; « sans gluten » dans une nouvelle commande ne touche pas la précédente", () => {
    expect(contraintesDepuisMessage("je suis allergique aux arachides")).toEqual([{ texte: "arachides", type: "allergie" }]);
    expect(contraintesDepuisMessage("je ne mange pas de porc")).toEqual([{ texte: "sans porc", type: "contrainte" }]);
    expect(contraintesDepuisMessage("Je suis cœliaque")).toEqual([{ texte: "cœliaque", type: "contrainte" }]);
    expect(contraintesDepuisMessage("ok merci")).toEqual([]);
    const sg = contraintesDepuisMessage("Je veux une pizza sans gluten");
    expect(contraintesPourCommandesEnCours(sg, "Je veux une pizza sans gluten")).toEqual([]);
    expect(contraintesPourCommandesEnCours(contraintesDepuisMessage("ah et c'est sans gluten pour moi"), "ah et c'est sans gluten pour moi")).toEqual([{ texte: "sans gluten", type: "contrainte" }]);
    expect(allergenesDepuisTexte("cacahuètes")).toEqual(["arachides"]);
    expect(allergenesDepuisTexte("sans gluten")).toEqual(["gluten"]);
    expect(remarqueAvecContraintes("ALLERGIE : arachides", [{ texte: "arachides", type: "allergie" }])).toBe("ALLERGIE : arachides");
  });

  it("carte de la commande : l'alerte est lue avec les colonnes de l'écran Commandes", () => {
    expect(COLONNES_COMMANDE).toContain("alertes_allergie");
    expect(COLONNES_COMMANDE).toContain("allergie_signalee_le");
  });
});

describe("titre court d'une commande (liste WhatsApp, 24 caractères)", () => {
  it("premiers mots + prix, sinon premier plat et +N", () => {
    expect(titreCommandeCourt([{ nom: "Burger Royal", quantite: 1 }, { nom: "Coca-cola", quantite: 1 }], "15,00 €")).toBe("Burger + Coca · 15,00 €");
    const long = titreCommandeCourt([{ nom: "Thieboudienne", quantite: 2 }, { nom: "Bissap", quantite: 1 }, { nom: "Dégué", quantite: 3 }], "31 500 F CFA");
    expect(long).toBe("2 Thi… +2 · 31 500 F CFA");
    expect(long.length).toBeLessThanOrEqual(24);
  });
});

describe("8. « Une de tes dernières commandes ? » : les 3 dernières commandes différentes", () => {
  const ctx2Vide = <C extends { panier: { articles: unknown[] } }>(c: C) => ({ ...c, panier: { ...c.panier, articles: [] } });
  const BOISSON = [article(COCA, "Coca-cola", 2.5)];
  function baseRecentes() {
    const b = base({ nom: "Awa", memoire: { adresse: adresseMemoireDepuis(ADRESSE, T) } });
    const cmd = (creeLe: string, articles: ArticlePanier[], mode = "livraison") =>
      b.inserer("restaurant_commandes", { id: crypto.randomUUID(), gestionnaire_id: G, etablissement_id: E, contact_id: CONTACT, conversation_id: CONV, numero: 1, statut: "terminee", mode, adresse: { ...ADRESSE, zone: "z1" }, table_nom: null, articles, remises: [], created_at: creeLe });
    cmd("2026-12-22T12:00:00Z", [article(BURGER, "Burger Royal", 12, 2)]);
    cmd("2026-12-21T12:00:00Z", [article(BURGER, "Burger Royal", 12, 2)]); // doublon fusionné
    cmd("2026-12-20T12:00:00Z", BOISSON, "a_emporter");
    cmd("2026-12-19T12:00:00Z", [article(BURGER, "Burger Royal", 12), article(COCA, "Coca-cola", 2.5)]);
    cmd("2026-12-18T12:00:00Z", [article("00000000-0000-4000-8000-0000000000ff", "Plat retiré", 9)]);
    return b;
  }

  it("liste sans OpenAI : doublons fusionnés, contenu résumé, prix actuel, « Voir le menu » ; choisir une commande la reprend", async () => {
    const b = baseRecentes();
    const historique: (MessageHistorique & { created_at: string })[] = [{ direction: "entrant", contenu: "Je voudrais commander", metadonnees: {}, created_at: T.toISOString() }];
    const ctx = await contexte(b, historique);
    expect(ctx.dernieresCommandes).toHaveLength(3);
    const r = await genererReponseAssistant(PARAMETRES, "Awa", historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: T, supabase: b.client(), restaurant: ctx }, {
      creerCompletion: async () => {
        throw new Error("OpenAI ne doit pas être appelé");
      },
    });
    // Plus de liste séparée : « Comme la dernière fois » (la plus récente)
    // en tête de la liste du menu ; les 3 dernières sont dans le menu WhatsApp.
    expect(r.restaurant?.avant ?? []).toHaveLength(0);
    expect(r.texte).toMatch(/^Avec plaisir Awa ! 😊 Je te livre au 6 rue de la Pomme/);
    historique.push({ direction: "sortant", contenu: r.texte, metadonnees: {}, created_at: new Date(T.getTime() + 5000).toISOString() });
    const t1 = new Date(T.getTime() + 15_000);
    historique.push({ direction: "entrant", contenu: "Livraison", metadonnees: { interactif_choix: "Livraison (ADRESSE_HABITUELLE)" }, created_at: t1.toISOString() });
    const ctx1 = await contexte(b, historique, t1);
    const r1 = await genererReponseAssistant(PARAMETRES, "Awa", historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: t1, supabase: b.client(), restaurant: ctx1 }, {
      creerCompletion: async () => {
        throw new Error("OpenAI ne doit pas être appelé");
      },
    });
    expect(r1.texte).toContain("Choisis tes plats dans le menu");
    const menuListe = r1.restaurant!.interactif as { type: string; items: { id: string; titre: string; description?: string }[] };
    expect(menuListe.items[0]).toMatchObject({ id: "recommander_pareil", titre: "Comme la dernière fois" });
    // Liste des dernières commandes (encore comprise si le client la renvoie).
    const proposition = propositionHabituelle(ctx2Vide(ctx), "fr")!;
    const liste = proposition.interactif as { type: string; items: { id: string; titre: string; description?: string }[] };
    expect(liste.items.map((i) => i.titre.replace(/[\u00a0\u202f]/g, " "))).toEqual(["2 Burger · 26,00 €", "Coca · 2,50 €", "Burger + Coca · 15,50 €", "Voir le menu"]);
    expect(liste.items.every((i) => i.titre.length <= 24 && (i.description ?? "").length <= 72)).toBe(true);

    // Choix de la 2e (une commande à emporter) : panier repris ; le mode et
    // l'adresse déjà choisis au début de la commande sont gardés.
    const choisie = liste.items[1].id;
    const t2 = new Date(T.getTime() + 30_000);
    historique.push({ direction: "sortant", contenu: r1.texte, metadonnees: {}, created_at: new Date(T.getTime() + 20000).toISOString() });
    historique.push({ direction: "entrant", contenu: "Coca · 2,50 €", metadonnees: { interactif_choix: `Coca · 2,50 € (${choisie})` }, created_at: t2.toISOString() });
    const ctx2 = await contexte(b, historique, t2);
    await genererReponseAssistant(PARAMETRES, "Awa", historique, { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: t2, supabase: b.client(), restaurant: ctx2 }, {
      creerCompletion: async () => {
        throw new Error("OpenAI ne doit pas être appelé");
      },
    });
    expect(ctx2.panier.articles.map((a) => [a.nom, a.quantite, a.prix_unitaire])).toEqual([["Coca-cola", 1, 2.5]]);
    expect(ctx2.panier.mode).toBe("livraison");
  });

  it("plat indisponible signalé ; une seule commande différente : question simple", async () => {
    expect(commandesDistinctes([{ articles: [article(BURGER, "B", 1, 2)] }, { articles: [article(BURGER, "B", 1, 2)] }])).toHaveLength(1);
    const b = base({ nom: "Awa" });
    ancienneCommande(b, "2026-12-20T12:00:00Z");
    ancienneCommande(b, "2026-12-21T12:00:00Z");
    const ctx = await contexte(b, [{ direction: "entrant", contenu: "Je voudrais commander", metadonnees: {}, created_at: T.toISOString() }]);
    expect(propositionHabituelle(ctx, "fr")?.texte).toMatch(/^Comme la dernière fois \?/);
    ctx.dernieresCommandes = [
      ...ctx.dernieresCommandes!,
      { id: "11111111-2222-4333-8444-555555555555", numero: 2, articles: [article(COCA, "Coca-cola", 2), article("00000000-0000-4000-8000-0000000000ff", "Plat retiré", 9)], mode: "a_emporter", adresse: null, table_nom: null },
    ];
    const p = propositionHabituelle(ctx, "fr")!;
    expect(p.texte).not.toContain("Coca");
    expect((p.interactif as { items: { description?: string }[] }).items[1].description).toBe("1 × Coca-cola · Plat retiré : plus disponible");
  });
});
