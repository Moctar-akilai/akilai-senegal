import { describe, expect, it } from "vitest";
import { adresseMemoireDepuis, type MemoireContact } from "@/lib/contacts/memoire-commun";
import { ajoutDirect, extrasPour, FLOW_VERSION } from "@/lib/restaurant/flows/flow-commun";
import { BaseMemoire } from "./base-memoire";
import { genererReponseAssistant, type DependancesAssistant, type MessageHistorique, type ParametresAssistant } from "@/lib/assistant/ia";
import {
  annoncesRestaurant,
  chargerContexteRestaurant,
  executerOutilRestaurant,
  etablissementsPourConversation,
  piecesRestaurantVides,
  questionAdresse,
  ressembleRecapitulatif,
  texteIntroListe,
  demandeMenuSeule,
  messageCommandeEnvoyee,
  quantiteExplicite,
  retirerFormuleHoraire,
  incomprehension,
  reponseOui,
  reponseNon,
  ressembleAdresse,
  type ContexteExecutionRestaurant,
  type ContexteRestaurant,
  questionModePosee,
  intentionCommande,
} from "@/lib/assistant/outils-restaurant";
import { CAPACITES_WHATSAPP, messageCommunDepuisTwilio } from "@/lib/canaux/whatsapp";
import { MESSAGE_NUMERO_REQUIS, REGLAGES_DEFAUT, lireReglages, livraisonSansPaiement, modesProposes, paiementsPossibles, panierVide, regrouperArticles, separerAdresse, texteRecapitulatif, validerReglagesCommande } from "@/lib/restaurant/commandes-commun";
import { creerCommande, relancerLiensPaiement, type EtablissementCommande } from "@/lib/restaurant/commandes";
import { randomBytes } from "node:crypto";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { traiterPaiementsEnAttente } from "@/lib/restaurant/paiements/suivi-paiements";
import { demandeAjout, motsAjoutes, refuseAjout } from "@/lib/commandes/reprise-commande";

// Rejeu du test réel du 22 décembre 2026 (vers 23 h 42 UTC) : mêmes messages
// du client, mêmes réponses et appels d'outils de l'IA. Ce jour-là, l'IA
// annonçait des ajouts et une adresse sans les enregistrer, écrivait son
// propre récapitulatif et valider_commande était refusé : aucune commande.
// Avec les garde-fous du serveur, la commande est créée à la fin.

const G = "26e63c82-5b7b-427d-99d2-c1ee71656dd1";
const E = "025b7c2b-be24-44d7-a12d-b8dffab9d016";
const NUMERO = "f4c694c7-9d07-4a70-8e37-8f0f6aefd0b9";
const CONV = "4893f960-a000-4c28-96c9-45bfcfc5b868";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAT = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
const DEBUT = new Date("2026-12-22T23:41:50Z");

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

function base() {
  const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 1 }) });
  b.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["restaurant"], fuseau_horaire: "Europe/Paris" });
  b.inserer("restaurant_etablissements", {
    // Rejeux d'autres étapes : sans vente additionnelle (réglée par test).
    experience: { ventes: { mode: "aucune", suggestion_generale: null } },
    id: E,
    gestionnaire_id: G,
    nom: "Restaurant test Akilai",
    adresse_id: null,
    devise: "EUR",
    horaires_mode: "ouverture",
    horaires_commande: {},
    debut_service_soir: "16:00",
    position: 0,
    commandes_actives: true,
    modes: ["sur_place", "a_emporter", "livraison"],
    preparation_minutes: 20,
    intervalle_retrait_minutes: 15,
    delai_acceptation_minutes: 10,
    cadence_max_par_creneau: null,
    pause_jusqu_au: null,
    // Réglages réels : une zone par code postal (31000), livraison gratuite.
    livraison: {
      zones: [{ id: "6rwepzyp", nom: "Zone 1", type: "codes_postaux", frais: 0, valeurs: ["31000"], rayon_km: null }],
      minimum: 0,
      livreurs: [],
      expedition: "livreurs",
      frais_mode: "zones",
      prestataire: null,
      delai_minutes: 30,
      seuil_gratuit: null,
    },
    paiement: { a_la_livraison: true, exception_livraison: true },
    paiement_connecte: null,
    channel_account_id: NUMERO,
    menu_source: "akilai",
  });
  b.inserer("restaurant_categories", { id: CAT, gestionnaire_id: G, etablissement_id: E, nom: "Burger", description: null, position: 0 });
  const plat = (id: string, nom: string, prix: number, position: number) =>
    b.inserer("restaurant_produits", {
      id,
      gestionnaire_id: G,
      etablissement_id: E,
      categorie_id: CAT,
      nom,
      description: null,
      photo_chemin: null,
      prix,
      taux_tva: null,
      position,
      mentions: [],
      allergenes: [],
      service: "journee",
      jours: [1, 2, 3, 4, 5, 6, 7],
      statut: "en_vente",
      groupes_options: [],
      suggestions: [],
    });
  plat("00000000-0000-4000-8000-0000000000a1", "Tiramisu", 5, 0);
  plat("00000000-0000-4000-8000-0000000000a2", "Burger Royal", 12.5, 1);
  plat("00000000-0000-4000-8000-0000000000a3", "Coca-cola", 2.5, 2);
  return b;
}

type Requete = Parameters<NonNullable<DependancesAssistant["creerCompletion"]>>[0];
type Script = (req: Requete, n: number) => ReturnType<typeof texteIA>;

let k = 0;
function texteIA(t: string) {
  return { id: "cmpl", object: "chat.completion", created: 0, model: "test", choices: [{ index: 0, finish_reason: "stop", logprobs: null, message: { role: "assistant", content: t, refusal: null } }] } as never;
}
function appelIA(nom: string, args: Record<string, unknown>) {
  return {
    id: "cmpl",
    object: "chat.completion",
    created: 0,
    model: "test",
    choices: [{ index: 0, finish_reason: "tool_calls", logprobs: null, message: { role: "assistant", content: null, refusal: null, tool_calls: [{ id: `t${++k}`, type: "function", function: { name: nom, arguments: JSON.stringify(args) } }] } }],
  } as never;
}
// Dernier résultat d'outil reçu par le modèle.
function dernierResultat(req: Requete): Record<string, unknown> {
  const m = [...req.messages].reverse().find((x) => x.role === "tool");
  return m ? JSON.parse(String(m.content)) : {};
}
const impose = (req: Requete) => (req as { tool_choice?: { function?: { name?: string } } }).tool_choice?.function?.name ?? null;

type Tour = { client: string; choix?: string; script: Script; metadonnees?: Record<string, unknown>; avant?: (b: BaseMemoire) => void };

async function rejouer(tours: Tour[], options: { debut?: Date; preparer?: (b: BaseMemoire) => void; deps?: ContexteExecutionRestaurant["deps"]; memoire?: MemoireContact; nomContact?: string | null; base?: BaseMemoire } = {}) {
  // Base reprise d'un rejeu précédent : la conversation continue.
  const b = options.base ?? base();
  options.preparer?.(b);
  const historique: (MessageHistorique & { created_at: string })[] = [];
  const resultats: { texte: string; interactif: unknown; localisation: unknown; avant: { texte: string; interactif: unknown }[]; requetes: Requete[]; ctx: ContexteRestaurant | null }[] = [];
  let instant = (options.debut ?? DEBUT).getTime();
  for (const tour of tours) {
    instant += 20_000;
    const maintenant = new Date(instant);
    tour.avant?.(b);
    historique.push({ direction: "entrant", contenu: tour.client, metadonnees: { ...(tour.choix ? { interactif_choix: tour.choix } : {}), ...(tour.metadonnees ?? {}) }, created_at: maintenant.toISOString() });
    const ctx = await chargerContexteRestaurant(b.client(), {
      gestionnaireId: G,
      conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO, dernier_entrant_le: maintenant.toISOString() },
      contact: { nom: options.nomContact === undefined ? "Mohamed" : options.nomContact, telephone: "+33600000001", memoire: options.memoire },
      historique,
      maintenant,
    });
    const requetes: Requete[] = [];
    let n = 0;
    const reponse = await genererReponseAssistant(
      PARAMETRES,
      "Mohamed",
      historique,
      { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant, supabase: b.client(), restaurant: ctx ?? undefined, depsRestaurant: options.deps },
      {
        creerCompletion: async (req) => {
          requetes.push(structuredClone(req));
          return tour.script(req, n++);
        },
      }
    );
    instant += 5_000;
    historique.push({ direction: "sortant", contenu: reponse.texte, metadonnees: {}, created_at: new Date(instant).toISOString() });
    resultats.push({ texte: reponse.texte, interactif: reponse.restaurant?.interactif ?? null, localisation: reponse.restaurant?.localisation ?? null, avant: reponse.restaurant?.avant ?? [], requetes, ctx });
  }
  return { b, resultats };
}

// Les réponses de l'IA du 22 décembre, telles qu'enregistrées.
const TOURS: Tour[] = [
  { client: "Bonjour", script: () => texteIA("Bonjour Mohamed ! Comment puis-je vous aider aujourd'hui ? 😊") },
  {
    // Depuis le parcours du 25/12, « je veux commander » demande d'abord le
    // mode et l'adresse (voir « parcours de commande du 25 décembre ») : ce
    // rejeu demande le menu, comme le client pouvait le faire.
    client: "Je voudrais voir le menu",
    script: (_r, n) =>
      n === 0
        ? appelIA("consulter_menu", {})
        : texteIA("Voici notre menu disponible :\n\n- Tiramisu : 5,00 €\n- Burger Royal : 12,50 €\n- Coca-cola : 2,50 €\n\nQue souhaitez-vous commander ? 😊"),
  },
  // Choix dans la liste : l'IA annonçait l'ajout sans appeler gerer_panier.
  {
    client: "P2",
    choix: "Burger Royal (P2)",
    script: () => texteIA('Le "Burger Royal" a été ajouté à votre panier. Souhaitez-vous commander autre chose ou êtes-vous prêt pour le récapitulatif et les détails de la commande ? 😊'),
  },
  {
    client: "Je suis prêt pour le récap",
    script: (r, n) => (n === 0 ? appelIA("proposer_vente_additionnelle", {}) : texteIA(dernierResultat(r).succes ? "Souhaitez-vous ajouter une boisson ou un dessert ?" : "Il semble que notre système ait rencontré une petite erreur.")),
  },
  {
    client: "Burger royal",
    script: (_r, n) => (n === 0 ? appelIA("gerer_panier", { action: "voir" }) : texteIA("Votre panier contient actuellement :\n\n- 1 × Burger Royal : 12,50 €\n\nSouhaitez-vous prendre votre commande sur place, à emporter, ou en livraison ? 😊")),
  },
  {
    client: "Valider",
    choix: "Valider (VALIDER)",
    script: () => texteIA("Pour finaliser, pouvez-vous me dire si vous souhaitez retirer la commande sur place, l'emporter vous-même ou être livré ? Si vous choisissez la livraison, merci de fournir l'adresse complète et le quartier. 😊"),
  },
  // Adresse annoncée (« Merci pour l'adresse ») sans gerer_panier : relance
  // avec l'outil imposé.
  {
    client: "Être livré au 6 rue de la pomme",
    script: (r, n) => {
      if (n === 0) return texteIA("Merci pour l'adresse. Pour la livraison, pourriez-vous me préciser votre quartier, s'il vous plaît ? 😊");
      if (impose(r) === "gerer_panier") return appelIA("gerer_panier", { action: "preciser", mode: "livraison", adresse: "6 rue de la pomme" });
      return texteIA("Quel est le code postal de votre adresse ?");
    },
  },
  // Zone et frais annoncés et récapitulatif écrit par l'IA : le code postal
  // est enregistré par la relance, puis le serveur envoie son récapitulatif.
  {
    client: "31000",
    script: (r, n) => {
      const recapIA =
        "Super ! Vous êtes donc dans la zone de livraison gratuite. Je vais maintenant ajouter ces détails et préparer le récapitulatif de votre commande pour confirmation. Un instant, s'il vous plaît. 😊\n\n- Adresse : 6 rue de la pomme, 31000\n- Commande : 1 × Burger Royal\n- Montant : 12,50 €\n\nVeuillez confirmer si tout est correct avant que je valide la commande.";
      if (n > 0 && impose(r) === "gerer_panier") return appelIA("gerer_panier", { action: "preciser", code_postal: "31000" });
      return texteIA(recapIA);
    },
  },
  // Le client confirme : valider_commande réussit cette fois.
  {
    client: "Tout est correct",
    script: (r, n) =>
      n === 0
        ? appelIA("valider_commande", { confirmation_client: true })
        : texteIA(dernierResultat(r).succes ? `Merci ! Votre commande ${String(dernierResultat(r).numero)} est enregistrée, le restaurant va la confirmer.` : "Il semble qu'il y ait eu un petit souci technique."),
  },
  { client: "Je confirme", script: (r, n) => (n === 0 ? appelIA("valider_commande", { confirmation_client: true }) : texteIA(dernierResultat(r).succes ? "C'est noté." : "Votre commande est déjà transmise.")) },
];

describe("rejeu de la conversation du 22 décembre (module Restaurant)", () => {
  it("la commande est créée à la fin, avec le mode, l'adresse et les frais calculés par le serveur", async () => {
    const { b, resultats } = await rejouer(TOURS);
    const [bonjour, menu, choix, vente, voir, , adresse, codePostal, confirmation, encore] = resultats;

    expect(bonjour.ctx?.etablissement.id).toBe(E);

    // Menu : la liste seule, avec une phrase courte (pas de menu recopié).
    expect(menu.interactif).toMatchObject({ type: "liste", items: [{ id: "P1", titre: "Tiramisu" }, { id: "P2", titre: "Burger Royal" }, { id: "P3", titre: "Coca-cola" }] });
    expect(menu.texte).not.toMatch(/12,50|5,00|2,50/);
    expect(menu.texte).toContain("une phrase");
    expect(menu.texte).toContain("« 2 Tiramisu et 1 Coca-cola »");

    // Choix P2 : ajouté par le serveur, puis les trois boutons.
    expect(choix.ctx?.choixApplique).toMatchObject({ type: "article", succes: true });
    expect(choix.texte).toBe("Burger Royal : c'est ajouté à ton panier. Tu veux autre chose ?");
    // Clic traité par le serveur : aucun appel à OpenAI.
    expect(choix.requetes).toHaveLength(0);
    expect(choix.interactif).toMatchObject({ type: "boutons", boutons: [{ id: "MENU", titre: "Ajouter autre chose" }, { id: "PANIER", titre: "Voir le panier" }, { id: "VALIDER", titre: "Valider la commande" }] });

    // Le panier n'est plus vide au moment de la vente additionnelle.
    expect(vente.texte).toBe("Souhaitez-vous ajouter une boisson ou un dessert ?");
    expect(voir.ctx?.panier.articles.map((a) => `${a.quantite} × ${a.nom}`)).toEqual(["1 × Burger Royal"]);

    // Adresse (réponse libre à la question du mode posée par le serveur) :
    // mode et adresse enregistrés par le serveur, sans OpenAI, code postal
    // demandé (pas le quartier).
    expect(adresse.requetes).toHaveLength(0);
    expect(adresse.texte).toBe("Quel est le code postal de ton adresse de livraison ?");
    const panierApresAdresse = b.table("restaurant_paniers")[0];
    expect(panierApresAdresse).toMatchObject({ mode: "livraison", paiement: "livraison" });
    expect((panierApresAdresse.adresse as { texte: string }).texte).toBe("6 rue de la pomme");

    // Code postal : enregistré par la relance. « Valider » ayant déjà été
    // touché, la commande part sans « Je lance ta commande ? » (29/12) :
    // récapitulatif puis « C'est parti » dans le même message.
    expect(codePostal.texte).not.toContain("Un instant");
    expect(codePostal.texte).toContain("1 × Burger Royal");
    expect(codePostal.texte).toContain("6 rue de la pomme");
    expect(codePostal.texte).not.toMatch(/Je lance ta commande \?/);
    // Ton par défaut (R1-d) : tutoiement.
    expect(codePostal.texte).toMatch(/C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳$/);
    expect(codePostal.interactif).toBeNull();
    expect(confirmation.texte).not.toMatch(/enregistrée/);
    const commandes = b.table("restaurant_commandes");
    expect(commandes).toHaveLength(1);
    expect(commandes[0]).toMatchObject({ mode: "livraison", total: 12.5, frais_livraison: 0, paiement_mode: "livraison", statut: "nouvelle", canal: "whatsapp" });
    expect(commandes[0].adresse).toMatchObject({ texte: "6 rue de la pomme", code_postal: "31000", zone: "Zone 1" });

    // Un second « Je confirme » ne crée pas de seconde commande.
    expect(encore.texte).not.toMatch(/enregistrée/);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
  });

  it("ajout annoncé sans gerer_panier (sans liste) : relance imposée, puis réponse neutre si l'IA insiste", async () => {
    // L'IA ajoute à la relance.
    const ok = await rejouer([
      {
        client: "Un burger royal bien cuit svp",
        script: (r, n) => {
          if (n === 0) return texteIA("Le Burger Royal a été ajouté à votre panier !");
          if (impose(r) === "gerer_panier") return appelIA("gerer_panier", { action: "ajouter", ref: "P2" });
          return texteIA("C'est ajouté à votre panier. Autre chose ?");
        },
      },
    ]);
    expect(ok.b.table("restaurant_paniers")[0].articles).toHaveLength(1);
    // Plat ajouté par la relance : confirmation écrite par le serveur, sans
    // troisième appel à OpenAI.
    expect(ok.resultats[0].texte).toBe("C'est ajouté. Ton panier :\n• 1 × Burger Royal\nTu veux autre chose ?");
    expect(ok.resultats[0].requetes).toHaveLength(2);

    // L'IA insiste sans outil : réponse neutre, rien d'annoncé.
    const ko = await rejouer([{ client: "Un burger royal bien cuit svp", script: () => texteIA("Le Burger Royal a été ajouté à votre panier !") }]);
    expect(ko.resultats[0].texte).toMatch(/^Je n'ai pas pu mettre à jour ton panier\. Tu veux te faire livrer, passer récupérer ou manger sur place \?/);
    expect(ko.resultats[0].requetes).toHaveLength(2);
  });

  it("plusieurs articles et quantités en un seul appel de gerer_panier", async () => {
    const { b, resultats } = await rejouer([
      {
        client: "2 Burger Royal et 1 Coca",
        script: (r, n) =>
          n === 0
            ? appelIA("gerer_panier", { action: "ajouter", articles: [{ ref: "P2", quantite: 2 }, { ref: "P3", quantite: 1 }, { ref: "P9" }] })
            : texteIA(`J'ai ajouté ${(dernierResultat(r).ajoutes as string[]).length} articles à votre panier.`),
      },
    ]);
    const articles = b.table("restaurant_paniers")[0].articles as { nom: string; quantite: number }[];
    expect(articles.map((a) => `${a.quantite} × ${a.nom}`)).toEqual(["2 × Burger Royal", "1 × Coca-cola"]);
    const res = JSON.parse(String(resultats[0].requetes[1].messages.at(-1)!.content));
    expect(res.non_ajoutes[0]).toMatch(/P9/);
    expect(resultats[0].interactif).toMatchObject({ type: "boutons", boutons: [{ id: "MENU" }, { id: "PANIER" }, { id: "VALIDER" }] });
  });

  it("le client confirme sans récapitulatif : le serveur l'envoie lui-même au lieu d'échouer", async () => {
    const b = base();
    const maintenant = new Date(DEBUT.getTime() + 60_000);
    const ctx = (await chargerContexteRestaurant(b.client(), {
      gestionnaireId: G,
      conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO, dernier_entrant_le: maintenant.toISOString() },
      contact: { nom: "Mohamed", telephone: "+33600000001" },
      historique: [{ direction: "entrant", contenu: "un burger royal à emporter", created_at: maintenant.toISOString() }],
      maintenant,
    }))!;
    const pieces = piecesRestaurantVides();
    const x = { supabase: b.client(), ctx, pieces, maintenant };
    await executerOutilRestaurant("gerer_panier", JSON.stringify({ action: "ajouter", ref: "P2" }), x);
    await executerOutilRestaurant("gerer_panier", JSON.stringify({ action: "preciser", mode: "a_emporter", creneau: "asap" }), x);
    const r = JSON.parse(await executerOutilRestaurant("valider_commande", JSON.stringify({ confirmation_client: true }), x));
    expect(r).toMatchObject({ succes: false, recap_envoye: true });
    expect(pieces.recap).toContain("1 × Burger Royal");
    expect(b.table("restaurant_commandes")).toHaveLength(0);
  });
});

describe("prise de commande : numéro WhatsApp obligatoire", () => {
  const etab = (p: Partial<EtablissementCommande["reglages"]>): EtablissementCommande =>
    ({ id: E, nom: "R", reglages: { ...REGLAGES_DEFAUT, commandes_actives: true, modes: ["a_emporter"], ...p } }) as EtablissementCommande;

  it("sans numéro, sur Facebook, Instagram ou un autre numéro : aucun établissement, donc aucun outil", async () => {
    expect(etablissementsPourConversation([etab({ channel_account_id: null })], { canal: "whatsapp", channel_account_id: NUMERO })).toEqual([]);
    expect(etablissementsPourConversation([etab({ channel_account_id: NUMERO })], { canal: "messenger", channel_account_id: NUMERO })).toEqual([]);
    expect(etablissementsPourConversation([etab({ channel_account_id: NUMERO })], { canal: "instagram", channel_account_id: NUMERO })).toEqual([]);
    expect(etablissementsPourConversation([etab({ channel_account_id: NUMERO })], { canal: "whatsapp", channel_account_id: "autre" })).toEqual([]);
    expect(etablissementsPourConversation([etab({ channel_account_id: NUMERO })], { canal: "whatsapp", channel_account_id: NUMERO })).toHaveLength(1);

    const b = base();
    const charger = (canal: string, compte: string | null) =>
      chargerContexteRestaurant(b.client(), {
        gestionnaireId: G,
        conversation: { id: CONV, canal, contact_id: CONTACT, channel_account_id: compte, dernier_entrant_le: DEBUT.toISOString() },
        contact: { nom: null, telephone: null },
        historique: [],
        maintenant: DEBUT,
      });
    expect(await charger("whatsapp", NUMERO)).not.toBeNull();
    expect(await charger("instagram", "ig-compte")).toBeNull();
    expect(await charger("messenger", "page-fb")).toBeNull();
    expect(await charger("whatsapp", "11111111-2222-4333-8444-555555555555")).toBeNull();
    b.table("restaurant_etablissements")[0].channel_account_id = null;
    expect(await charger("whatsapp", NUMERO)).toBeNull();
  });

  it("la prise de commande ne peut pas être activée sans numéro", () => {
    const v = { commandes_actives: true, modes: ["a_emporter"], preparation_minutes: 20, intervalle_retrait_minutes: 15, delai_acceptation_minutes: 10, cadence_max_par_creneau: null };
    expect(validerReglagesCommande({ ...v, channel_account_id: null })).toBe(MESSAGE_NUMERO_REQUIS);
    expect(validerReglagesCommande({ ...v, channel_account_id: NUMERO })).toMatchObject({ commandes_actives: true, channel_account_id: NUMERO });
    expect(validerReglagesCommande({ ...v, commandes_actives: false, channel_account_id: null })).toMatchObject({ commandes_actives: false });
  });
});

describe("garde-fous du texte de l'IA", () => {
  it("annonces détectées, questions ignorées", () => {
    expect(annoncesRestaurant('Le "Burger Royal" a été ajouté à votre panier.')).toEqual(["panier"]);
    expect(annoncesRestaurant("Merci pour l'adresse. Pourriez-vous préciser votre quartier ?")).toEqual(["adresse"]);
    expect(annoncesRestaurant("Super ! Vous êtes donc dans la zone de livraison gratuite.")).toEqual(["frais"]);
    expect(annoncesRestaurant("C'est noté pour la livraison.")).toEqual(["mode"]);
    expect(annoncesRestaurant("J'ai retiré le Coca de votre commande.")).toEqual(["panier"]);
    expect(annoncesRestaurant("Souhaitez-vous ajouter autre chose à votre panier ?")).toEqual([]);
    expect(annoncesRestaurant("Souhaitez-vous votre commande sur place, à emporter ou en livraison ?")).toEqual([]);
    expect(annoncesRestaurant("Quelle est votre adresse de livraison complète, avec le code postal ?")).toEqual([]);
  });

  it("récapitulatif écrit par l'IA reconnu", () => {
    expect(ressembleRecapitulatif("Je vais récapituler votre commande à nouveau.\n\n- 1 × Burger Royal : 12,50 €\n\nMerci de me confirmer une dernière fois.")).toBe(true);
    expect(ressembleRecapitulatif("- Commande : 1 × Burger Royal\n- Montant : 12,50 €\n\nVeuillez confirmer si tout est correct.")).toBe(true);
    expect(ressembleRecapitulatif("Votre panier contient actuellement :\n\n- 1 × Burger Royal : 12,50 €\n\nSouhaitez-vous la livraison ?")).toBe(false);
  });

  it("question d'adresse selon les zones : code postal, quartier ou adresse complète", () => {
    const zones = (type: "codes_postaux" | "quartiers" | "rayon") => ({ ...REGLAGES_DEFAUT.livraison, zones: [{ id: "z", nom: "Z", type, valeurs: ["31000"], rayon_km: type === "rayon" ? 3 : null, frais: 0 }] });
    expect(questionAdresse(zones("codes_postaux"), "whatsapp").question).toBe("Quelle est votre adresse de livraison complète, avec le code postal ?");
    expect(questionAdresse(zones("quartiers"), "whatsapp").question).toMatch(/quartier/);
    expect(questionAdresse(zones("rayon"), "whatsapp").question).not.toMatch(/quartier/);
    expect(questionAdresse(zones("codes_postaux"), "whatsapp").consigne).not.toMatch(/quartier/);
  });

  it("menu en liste : jamais recopié dans le texte", () => {
    const liste = { type: "liste" as const, bouton: "Voir les plats", items: [{ id: "P1", titre: "Tiramisu" }, { id: "P2", titre: "Burger Royal" }] };
    const menu = { categories: [{ nom: "Burger", produits: [{ nom: "Tiramisu" }, { nom: "Burger Royal" }] }], formules: [] } as never;
    expect(texteIntroListe("Voici le menu :\n- Tiramisu 5 €\n- Burger Royal 12,50 €", liste, "accueil", menu, "fr")).toBe(
      "Choisissez vos plats dans le menu 👇\nVous pouvez aussi écrire votre commande en une phrase, par exemple « 2 Tiramisu et 1 Burger Royal »."
    );
    expect(texteIntroListe("Voici nos burgers :", liste, "plats", menu, "fr")).toBe("Voici nos burgers :");
  });
});

// Rejeu du test réel du 23 décembre 2026 (vers 00 h 24 UTC) : le panier du
// test précédent (1 × Burger Royal, 40 min plus tôt) était resté actif ; un
// seul appel de gerer_panier a donné « 2 × Burger Royal ».
describe("rejeu de la conversation du 23 décembre (doublon, récapitulatif, message final)", () => {
  const DEBUT_23 = new Date("2026-12-23T00:23:25Z");
  const ancienPanier = (b: BaseMemoire) =>
    b.inserer("restaurant_paniers", {
      id: "99999999-9999-4999-8999-999999999999",
      gestionnaire_id: G,
      etablissement_id: E,
      conversation_id: CONV,
      contact_id: CONTACT,
      statut: "actif",
      articles: [{ id: "kjmekcl5", nom: "Burger Royal", type: "produit", choix: [], ref_id: "00000000-0000-4000-8000-0000000000a2", options: [], quantite: 1, remarque: null, prix_unitaire: 12.5 }],
      mode: null,
      table_nom: null,
      creneau: null,
      adresse: null,
      paiement: null,
      nom_client: null,
      remarque: null,
      vente_additionnelle: null,
      recap_empreinte: null,
      recap_le: null,
      derniere_activite_le: "2026-12-22T23:46:55Z",
    });

  const TOURS_23: Tour[] = [
    // L'IA écrivait le menu en texte sans consulter_menu : le serveur envoie
    // lui-même le menu interactif (aucun appel au modèle).
    {
      client: "Bonjour je voudrais voir le menu",
      script: () => texteIA("Bonjour Mohamed ! Voici quelques options de notre menu :\n\n- Burger Royal : 12,50 €\n- Tiramisu : 5,00 €\n- Coca-cola : 2,50 €\n\nVous pouvez me dire le plat que vous désirez !"),
    },
    { client: "Burger royal", script: (r, n) => (n === 0 ? appelIA("gerer_panier", { action: "ajouter", ref: "P2", quantite: 2 }) : texteIA("Votre panier contient désormais 1 × Burger Royal. Livraison, à emporter ou sur place ?")) },
    { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: () => texteIA("Pouvez-vous m'indiquer si vous souhaitez être livré, prendre votre commande sur place ou l'emporter vous-même ?") },
    {
      client: "Livre au 6 rue de la pomme 31000 Toulouse",
      script: (r, n) => {
        if (n === 0) return appelIA("gerer_panier", { action: "preciser", mode: "livraison", adresse: "6 rue de la pomme 31000 Toulouse" });
        if (n === 1) return appelIA("proposer_vente_additionnelle", {});
        if (n === 2) return dernierResultat(r).proposition && (dernierResultat(r).proposition as { type: string }).type !== "aucune" ? texteIA("Souhaitez-vous ajouter un dessert ?") : appelIA("gerer_panier", { action: "recapitulatif" });
        return texteIA("Voici le récapitulatif.");
      },
    },
    { client: "Non merci", choix: "Non merci (VALIDER)", script: (_r, n) => (n === 0 ? appelIA("gerer_panier", { action: "recapitulatif" }) : texteIA("Voici le récapitulatif.")) },
    {
      client: "Je confirme",
      choix: "Je confirme (CONFIRMER)",
      script: (r, n) =>
        n === 0
          ? appelIA("valider_commande", { confirmation_client: true })
          : texteIA("Merci beaucoup, Mohamed ! Votre commande est confirmée avec le numéro #001. Passez une excellente journée ! 😊🍔"),
    },
  ];

  it("1 × Burger Royal, adresse complète, message « bien envoyée au restaurant »", async () => {
    const { b, resultats } = await rejouer(TOURS_23, { debut: DEBUT_23, preparer: ancienPanier });
    const [menu, ajout, , adresse, recap, fin] = resultats;

    // A1 : menu interactif du serveur, sans appel au modèle.
    expect(menu.requetes).toHaveLength(0);
    expect(menu.interactif).toMatchObject({ type: "liste" });
    expect(menu.texte).not.toMatch(/12,50/);
    // L'ancien panier est laissé de côté.
    expect(b.table("restaurant_paniers").find((x) => x.id === "99999999-9999-4999-8999-999999999999")?.statut).toBe("expire");

    // A2 : un seul Burger Royal (quantité 2 envoyée par l'IA sans nombre
    // écrit par le client → 1).
    const panier = b.table("restaurant_paniers").find((x) => x.statut === "actif" || x.statut === "valide")!;
    expect(menu.ctx?.panierAbandonne).toBe(true);
    expect(ajout.ctx?.panier.articles).toHaveLength(1);
    expect((panier.articles as { quantite: number }[]).map((a) => a.quantite)).toEqual([1]);

    // A3 : récapitulatif avec l'adresse complète (code postal et ville).
    const texteRecap = [adresse.texte, recap.texte].find((t) => t.includes("*Ta commande*"))!;
    expect(texteRecap).toMatch(/1 × Burger Royal : 12,50\s€/);
    expect(texteRecap.match(/Burger Royal/g)).toHaveLength(1);
    expect(texteRecap).toContain("📍 Livraison au 6 rue de la pomme, 31000 Toulouse");

    // A4 : message du serveur après validation, sans « bonne journée » à 1 h.
    // « Valider la commande » touché plus tôt : la commande part dès que
    // tout est complet (29/12), le « Je confirme » suivant ne recrée rien.
    const envoi = [adresse.texte, recap.texte].find((t) => t.includes("C'est parti"))!;
    expect(envoi).toMatch(/C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳$/);
    expect(envoi).not.toMatch(/Je lance ta commande \?/);
    expect(fin.texte).not.toMatch(/C'est parti/);
    const commandes = b.table("restaurant_commandes");
    expect(commandes).toHaveLength(1);
    expect(commandes[0]).toMatchObject({ total: 12.5, sous_total: 12.5 });
    expect((commandes[0].articles as { quantite: number }[]).map((a) => a.quantite)).toEqual([1]);
    expect(commandes[0].adresse).toMatchObject({ texte: "6 rue de la pomme", code_postal: "31000", ville: "Toulouse", zone: "Zone 1" });
  });

  it("choix P2 dans la liste puis gerer_panier ajouter P2 dans le même message : un seul ajout", async () => {
    const { b } = await rejouer([
      { client: "P2", choix: "Burger Royal (P2)", script: (r, n) => (n === 0 ? appelIA("gerer_panier", { action: "ajouter", ref: "P2" }) : texteIA("Burger Royal ajouté à votre panier.")) },
    ]);
    expect((b.table("restaurant_paniers")[0].articles as { quantite: number }[]).map((a) => a.quantite)).toEqual([1]);
  });

  it("« 2 Burger Royal » écrit par le client : quantité 2 gardée ; deux ajouts du même plat = une ligne", async () => {
    const { b } = await rejouer([
      { client: "2 Burger Royal", script: (r, n) => (n === 0 ? appelIA("gerer_panier", { action: "ajouter", ref: "P2", quantite: 2 }) : texteIA("Ajouté à votre panier.")) },
      { client: "Et un autre Burger Royal", script: (r, n) => (n === 0 ? appelIA("gerer_panier", { action: "ajouter", ref: "P2" }) : texteIA("Ajouté à votre panier.")) },
    ]);
    const articles = b.table("restaurant_paniers")[0].articles as { quantite: number; nom: string }[];
    expect(articles.map((a) => `${a.quantite} × ${a.nom}`)).toEqual(["3 × Burger Royal"]);
  });

  it("menu recopié par l'IA en réponse à une autre question : liste du serveur à la place", async () => {
    const { resultats } = await rejouer([
      {
        client: "Qu'avez-vous de bon ce soir ?",
        script: () => texteIA("Nous avons :\n- Burger Royal : 12,50 €\n- Tiramisu : 5,00 €\n- Coca-cola : 2,50 €"),
      },
    ]);
    expect(resultats[0].interactif).toMatchObject({ type: "liste" });
    expect(resultats[0].texte).not.toMatch(/12,50/);
  });
});

describe("récapitulatif et formules (partie A)", () => {
  it("lignes identiques regroupées, adresse complète", () => {
    const art = { id: "a", nom: "Burger Royal", type: "produit" as const, choix: [], ref_id: "x", options: [], quantite: 1, remarque: null, prix_unitaire: 12.5 };
    const t = texteRecapitulatif(
      { ...panierVide(E), articles: [art, { ...art, id: "b" }], mode: "livraison", adresse: { texte: "6 rue de la pomme", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: null, longitude: null, zone: "Zone 1" }, paiement: "livraison" },
      { devise: "EUR", frais: 0, zoneOfferte: true, creneau: null, paiementTexte: null, maintenant: DEBUT, fuseau: "Europe/Paris" }
    );
    expect(t).toMatch(/2 × Burger Royal : 25,00\s€/);
    expect(t.match(/Burger Royal/g)).toHaveLength(1);
    expect(t).toContain("📍 Livraison au 6 rue de la pomme, 31000 Toulouse");
    expect(regrouperArticles([art, { ...art, id: "b" }, { ...art, id: "c", remarque: "sans oignon" }]).map((a) => a.quantite)).toEqual([2, 1]);
  });

  it("adresse découpée : code postal et ville", () => {
    expect(separerAdresse("6 rue de la pomme 31000 Toulouse")).toEqual({ texte: "6 rue de la pomme", code_postal: "31000", ville: "Toulouse" });
    expect(separerAdresse("12 avenue Bourguiba, Dakar")).toEqual({ texte: "12 avenue Bourguiba, Dakar", code_postal: null, ville: null });
  });

  it("quantité explicite ou non", () => {
    expect(quantiteExplicite("Burger royal")).toBe(false);
    expect(quantiteExplicite("31000")).toBe(false);
    expect(quantiteExplicite("2 Burger Royal et 1 Coca")).toBe(true);
    expect(quantiteExplicite("deux burgers")).toBe(true);
    expect(quantiteExplicite("Livre au 6 rue de la pomme 31000 Toulouse")).toBe(true);
  });

  it("intention de commande et demande de menu seule", () => {
    const menu = { categories: [{ nom: "Burger", produits: [{ nom: "Burger Royal" }, { nom: "Tiramisu" }] }], formules: [] } as never;
    expect(demandeMenuSeule("Bonjour je voudrais commander", menu)).toBe(true);
    expect(demandeMenuSeule("Je peux voir le menu ?", menu)).toBe(true);
    expect(demandeMenuSeule("Je voudrais commander un burger royal", menu)).toBe(false);
    expect(demandeMenuSeule("Bonjour", menu)).toBe(false);
  });

  it("« bonne journée » retiré à 1 h du matin, gardé à midi", () => {
    const t = "Merci beaucoup ! Votre commande est enregistrée. Passez une excellente journée ! 😊🍔";
    expect(retirerFormuleHoraire(t, new Date("2026-12-23T00:25:54Z"), "Europe/Paris")).toBe("Merci beaucoup ! Votre commande est enregistrée.");
    expect(retirerFormuleHoraire(t, new Date("2026-12-23T11:00:00Z"), "Europe/Paris")).toBe(t);
  });

  it("message après validation", () => {
    expect(messageCommandeEnvoyee("#001", { paiementObligatoire: false, langue: "fr" })).toBe("C'est parti, votre commande #001 est transmise en cuisine 👨‍🍳");
    expect(messageCommandeEnvoyee("#001", { paiementObligatoire: false, langue: "fr", tutoiement: true })).toBe("C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳");
  });
});

// Régression du 29/12 à 21:53, puis promesse non tenue du 29/12 à 22:12 :
// lien de paiement non créé. La commande est gardée en attente de paiement,
// le serveur réessaie à 1, 5 et 15 minutes et prévient le client du
// résultat ; jamais de « je reviens vers toi » sans relance automatique.
describe("lien de paiement en ligne impossible : relance automatique", () => {
  const sansIA: Script = () => {
    throw new Error("OpenAI ne doit pas être appelé");
  };
  const lienOk = async () => ({
    referenceExterne: "cs_test_1",
    url: "https://checkout.stripe.com/c/pay/cs_test_1",
    lienTableau: null,
    code: "AbCdEf123456",
    urlClient: "https://checkout.akilai.fr/AbCdEf123456",
    interface: "heberge" as const,
    clientSecret: null,
    expireLe: new Date(DEBUT.getTime() + 3600_000),
    compte: { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", fournisseur: "stripe", mode_test: true, cles: {} } as never,
  });
  const lienKo = async () => {
    throw new Error("panne");
  };
  // Paiement en ligne obligatoire sur place, au choix à emporter (paiement
  // au retrait possible) ; compte Stripe annoncé connecté.
  const preparer = (b: BaseMemoire) => {
    const e = b.table("restaurant_etablissements")[0];
    e.paiement = { sur_place: true, a_la_livraison: false, en_ligne: { sur_place: "obligatoire", a_emporter: "choix", livraison: "obligatoire" } };
    e.paiement_connecte = "stripe";
    b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO, dernier_entrant_le: DEBUT.toISOString(), statut: "ouvert", ia_active: true, ia_pause_raison: null, ia_pause_le: null });
    b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Mohamed", telephone: "+33600000001" });
    b.inserer("channel_accounts", { id: NUMERO, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33600000000", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
  };
  const commander = async () => {
    const r = await rejouer(
      [
        { client: "Je veux commander", script: sansIA },
        { client: "Sur place", choix: "Sur place (MODE:sur_place)", script: sansIA },
        { client: "Burger Royal", choix: "Burger Royal (P2)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
      ],
      { preparer }
    );
    // La commande est datée à l'heure réelle : dernier message du client au
    // même instant (fenêtre de 24 h ouverte).
    const c = r.b.table("restaurant_commandes")[0];
    if (c) r.b.table("conversations")[0].dernier_entrant_le = c.lien_echec_le;
    return r;
  };
  const envois = () => {
    const appels: { corps?: string; contentSid?: string; contentVariables?: Record<string, string> }[] = [];
    const envoyer = async (_c: unknown, p: (typeof appels)[number]) => (appels.push(p), { sid: `SM${appels.length}`, status: "queued" });
    return { appels, envoyer: envoyer as never, creerContenu: (async () => "HXpayer") as never };
  };
  const apres = (b: BaseMemoire, minutes: number) => new Date(Date.parse(String(b.table("restaurant_commandes")[0].lien_echec_le)) + minutes * 60_000 + 1000);

  it("« Valider la commande » : commande gardée en attente, le client sait qu'un nouvel essai part, le restaurant est alerté", async () => {
    const { b, resultats } = await commander();
    const valide = resultats.at(-1)!;
    expect(valide.requetes).toHaveLength(0);
    expect(valide.texte).not.toMatch(/Je lance ta commande \?|reviens vers toi|je regarde/);
    expect(valide.texte).toMatch(/Ta commande #001 est bien enregistrée, mais le paiement en ligne a un petit souci 😕 Je réessaie dans une minute et je t'envoie le lien de paiement ici dès qu'il est prêt\.$/);
    const [c] = b.table("restaurant_commandes");
    expect(c).toMatchObject({ statut: "attente_paiement", lien_essais: 1 });
    expect(c.lien_relance_fin ?? null).toBeNull();
    expect(Date.parse(String(c.lien_relance_le)) - Date.parse(String(c.lien_echec_le))).toBe(60_000);
    const notes = b.table("notifications").filter((n) => n.type === "paiement_lien_erreur") as { lien: string; message: string }[];
    expect(notes).toHaveLength(1);
    expect(notes[0].lien).toBe(`/dashboard/messages?c=${CONV}`);
    expect(notes[0].message).toContain("Aucun compte de paiement connecté");
  });

  it("échec à 1 min, réussite à 5 min : « C'est réglé ! » avec le bouton « Payer 12,50 € »", async () => {
    const { b } = await commander();
    const e = envois();
    expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienKo, maintenant: () => apres(b, 0.5) })).toMatchObject({ crees: 0, echecs: 0 });
    expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienKo, maintenant: () => apres(b, 1) })).toMatchObject({ echecs: 1 });
    expect(e.appels).toHaveLength(0);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ lien_essais: 2 });
    expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienOk, maintenant: () => apres(b, 4) })).toMatchObject({ crees: 0 });
    expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienOk, maintenant: () => apres(b, 5) })).toMatchObject({ crees: 1 });
    expect(e.appels).toHaveLength(1);
    expect(e.appels[0].contentSid).toBe("HXpayer");
    expect(e.appels[0].contentVariables?.["1"]).toBe("C'est réglé ! Tu peux payer ta commande #001 ici 👇");
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "attente_paiement", lien_relance_fin: "cree", lien_relance_le: null });
    expect(b.table("restaurant_paiements")).toHaveLength(1);
    // Plus aucune relance ensuite.
    expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienOk, maintenant: () => apres(b, 30) })).toMatchObject({ crees: 0 });
  });

  it("échec définitif après le dernier essai (15 min) : commande annulée, panier gardé, retrait payé sur place proposé, alerte finale", async () => {
    const { b } = await commander();
    const e = envois();
    for (const m of [1, 5]) expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienKo, maintenant: () => apres(b, m) })).toMatchObject({ echecs: 1 });
    expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienKo, maintenant: () => apres(b, 15) })).toMatchObject({ abandons: 1 });
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "annulee", lien_relance_fin: "echec", lien_essais: 4, motif_annulation: "Lien de paiement impossible à créer" });
    expect(e.appels).toHaveLength(1);
    const texte = e.appels[0].contentVariables?.["1"] ?? e.appels[0].corps ?? "";
    expect(texte).toBe(
      "Désolé Mohamed, je n'arrive toujours pas à créer ton lien de paiement 😔 J'ai annulé ta commande #001, rien ne t'a été débité. Si tu veux, tu peux passer la récupérer et payer sur place : touche « Je passe la chercher » et je la lance. Sinon, réessaie un peu plus tard, ton panier est gardé."
    );
    const panier = b.table("restaurant_paniers").find((p) => p.statut === "actif")!;
    expect((panier.articles as { nom: string }[]).map((a) => a.nom)).toEqual(["Burger Royal"]);
    const notes = b.table("notifications").filter((n) => n.type === "paiement_lien_erreur");
    expect(notes).toHaveLength(2);

    // « Je passe la chercher » : à emporter, payé au retrait, commande lancée
    // tout de suite (une seule confirmation).
    const { resultats } = await rejouer([{ client: "Je passe la chercher", choix: "Je passe la chercher (RETRAIT_SUR_PLACE)", script: sansIA }], { base: b, debut: apres(b, 16) });
    expect(resultats[0].texte).toMatch(/C'est parti, ta commande #\d+ est transmise en cuisine 👨‍🍳$/);
    expect(resultats[0].texte).not.toMatch(/Je lance ta commande \?/);
    const nouvelle = b.table("restaurant_commandes").at(-1)!;
    expect(nouvelle).toMatchObject({ statut: "nouvelle", mode: "a_emporter", paiement_mode: "sur_place" });
  });

  it("réponse de l'équipe pendant la relance : plus de relance automatique", async () => {
    const { b } = await commander();
    b.inserer("messages", { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", conversation_id: CONV, gestionnaire_id: G, auteur: "humain", direction: "sortant", contenu: "Je m'en occupe", created_at: apres(b, 0.5).toISOString() });
    const e = envois();
    expect(await relancerLiensPaiement(b.client(), { ...e, preparerLien: lienOk, maintenant: () => apres(b, 1) })).toMatchObject({ arretes: 1, crees: 0 });
    expect(e.appels).toHaveLength(0);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ lien_relance_fin: "equipe", lien_relance_le: null });
  });
});

// Performance (24/12) : clics et choix traités par le serveur, sans OpenAI.
describe("clics et choix sans IA", () => {
  const sansIA: Script = (_r) => {
    throw new Error(`OpenAI ne doit pas être appelé pour un clic (${String([..._r.messages].reverse().find((m) => m.role === "user")?.content)})`);
  };
  it("mode, menu, plat, panier, valider, non merci, je confirme : aucune requête OpenAI, commande créée", async () => {
    const { b, resultats } = await rejouer([
      { client: "Je veux commander", script: sansIA },
      { client: "Sur place", choix: "Sur place (MODE:sur_place)", script: sansIA },
      { client: "Burger Royal", choix: "Burger Royal (P2)", script: sansIA },
      { client: "Ajouter autre chose", choix: "Ajouter autre chose (MENU)", script: sansIA },
      { client: "Coca-cola", choix: "Coca-cola (P3)", script: sansIA },
      { client: "Voir le panier", choix: "Voir le panier (PANIER)", script: sansIA },
      { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
      { client: "Non merci", choix: "Non merci (VENTE_NON)", script: sansIA },
    ], {
      // Suggestion générale du restaurant, proposée avant le récapitulatif final.
      preparer: (b) => {
        b.table("restaurant_etablissements")[0].experience = { ventes: { mode: "apres", suggestion_generale: "00000000-0000-4000-8000-0000000000a1" } };
      },
    });
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    const [debut, mode, plat, autre, , panier, valider, non] = resultats;
    // Une seule question (le mode), puis une phrase courte avec le menu.
    expect(debut.texte).toBe("Avec plaisir Mohamed ! 😊 Tu veux te faire livrer, passer récupérer ou manger sur place ?");
    expect(debut.interactif).toMatchObject({ type: "boutons", boutons: [{ id: "MODE:livraison" }, { id: "MODE:a_emporter" }, { id: "MODE:sur_place" }] });
    expect(mode.texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(mode.texte).not.toContain("Restaurant test Akilai");
    expect(mode.interactif).toMatchObject({ type: "liste" });
    expect(plat.texte).toBe("Burger Royal : c'est ajouté à ton panier. Tu veux autre chose ?");
    expect(autre.interactif).toMatchObject({ type: "liste" });
    expect(panier.texte).toContain("1 × Burger Royal");
    expect(panier.texte).toContain("1 × Coca-cola");
    expect(panier.texte).toContain("Sous-total : 15,00");
    // Valider : d'abord la proposition, message à part (nom, prix, « Ajouter ✓ »
    // / « Non merci »), puis le récapitulatif seul après la réponse.
    expect(valider.avant ?? []).toHaveLength(0);
    expect(valider.texte).toBe("Une petite douceur pour finir ? Tiramisu (5,00\u00a0€)");
    expect(valider.interactif).toEqual({ type: "boutons", boutons: [{ id: "AJOUTER:P1", titre: "Ajouter ✓" }, { id: "VENTE_NON", titre: "Non merci" }] });
    // « Valider la commande » vaut confirmation (29/12) : après « Non merci »,
    // le récapitulatif et la commande partent ensemble, sans « Je lance ta
    // commande ? ».
    expect(non.texte).toMatch(/^Pas de souci !\n\n\*Ta commande\*/);
    expect(non.texte).not.toContain("Tiramisu");
    expect(non.texte).not.toContain("Je lance ta commande ?");
    expect(non.texte).not.toContain("Restaurant test Akilai");
    expect(non.texte).toMatch(/\n\nC'est parti, ta commande #001 est transmise en cuisine 👨‍🍳$/);
    expect(non.interactif).toBeNull();
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ mode: "sur_place", total: 15 });
  });

  it("modifier et adresse à corriger : réponses du serveur", async () => {
    const { resultats } = await rejouer([
      { client: "Burger Royal", choix: "Burger Royal (P2)", script: sansIA },
      { client: "Modifier", choix: "Modifier (MODIFIER)", script: sansIA },
      { client: "Livraison", choix: "Livraison (MODE:livraison)", script: sansIA },
    ]);
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    expect(resultats[1].texte).toMatch(/^Qu'est-ce que tu veux modifier \?/);
    expect(resultats[2].texte).toMatch(/^Quelle est ton adresse de livraison/);
  });

  it("choix d'un plat à option obligatoire : question du serveur à boutons, sans l'IA", async () => {
    let appels = 0;
    const { resultats } = await rejouer(
      [{ client: "Burger Royal", choix: "Burger Royal (P2)", script: () => (appels++, texteIA("Quelle cuisson ?")) }],
      {
        preparer: (b) => {
          const g = "99999999-9999-4999-8999-999999999999";
          b.inserer("restaurant_groupes_options", { id: g, gestionnaire_id: G, etablissement_id: null, nom: "Cuisson", choix: "unique", obligatoire: true, minimum: 1, maximum: 1, options: [{ nom: "Saignant", prix: 0 }, { nom: "À point", prix: 0 }], position: 0, hubrise_cle: null, created_at: "2026-12-01T00:00:00Z" });
          const p = b.table("restaurant_produits").find((x) => x.nom === "Burger Royal")!;
          p.groupes_options = [g];
        },
      }
    );
    expect(appels).toBe(0);
    expect(resultats[0].texte).toBe("Cuisson pour ton Burger Royal ?");
    expect(resultats[0].interactif).toEqual({ type: "boutons", boutons: [{ id: "P2~0", titre: "Saignant" }, { id: "P2~1", titre: "À point" }] });
  });
});

// Test réel du 23 décembre 2026 à 14 h 35 (conversation 4893f960…, panier
// de1199c7…) : clics rapides, mais le parcours tournait en rond à
// l'adresse. L'adresse libre partait vers l'IA, était géocodée sans que la
// carte « C'est bien ça / Corriger » parte, la réponse était « Peux-tu me
// préciser ta commande ? » ; « Je comprends pas » renvoyait le menu (au
// vouvoiement) et « Valider la commande » répétait la même phrase.
describe("rejeu du 23 décembre à 14 h 35 : l'étape de l'adresse", () => {
  const DEBUT_1435 = new Date("2026-12-23T14:35:00Z");
  const geocoder = async (texte: string) =>
    /pomme/i.test(texte) ? { latitude: 43.602086, longitude: 1.446951, adresse: "6 Rue de la Pomme 31000 Toulouse", code_postal: "31000", ville: "Toulouse", precision: "exacte" as const } : null;
  const deps = { geocodage: true, geocoder } as ContexteExecutionRestaurant["deps"];
  const sansIA: Script = (r) => {
    throw new Error(`OpenAI ne doit pas être appelé (${String([...r.messages].reverse().find((m) => m.role === "user")?.content)})`);
  };
  const VOUS = /\b(vous|votre|vos|choisissez|souhaitez)\b/i;

  it("adresse libre → carte de confirmation, « Je comprends pas » → l'étape expliquée, « Valider » → l'étape en cours, puis la commande", async () => {
    const { b, resultats } = await rejouer(
      [
        { client: "Bonjour", script: () => texteIA("Bonjour Mohamed ! Qu'est-ce qui te ferait plaisir aujourd'hui ?") },
        // Rejeu historique : le menu est demandé directement (« je voudrais
        // commander » pose maintenant d'abord le mode, voir plus bas).
        { client: "Je voudrais voir le menu", script: sansIA },
        { client: "P2", choix: "Burger Royal (P2)", script: sansIA },
        { client: "Ajouter autre chose", choix: "Ajouter autre chose (MENU)", script: sansIA },
        { client: "P1", choix: "Tiramisu (P1)", script: sansIA },
        { client: "Voir le panier", choix: "Voir le panier (PANIER)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
        { client: "Livraison", choix: "Livraison (MODE:livraison)", script: sansIA },
        { client: "6 rue de la pomme 31000 Toulouse", script: sansIA },
        { client: "Je comprends pas", script: sansIA },
        { client: "P2", choix: "Burger Royal (P2)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
        { client: "C'est bien ça", choix: "C'est bien ça (ADRESSE_OK)", script: sansIA },
        { client: "Je confirme", choix: "Je confirme (CONFIRMER)", script: sansIA },
        // Test réel de 15:02 : « Merci » après la commande ne propose pas de
        // recommander, il rappelle l'état de la commande.
        { client: "Merci", script: sansIA },
      ],
      { debut: DEBUT_1435, deps, preparer: (b) => (b.origineDates = DEBUT_1435.getTime()) }
    );
    const [bonjour, menu, , , , , valider, livraison, adresse, perdu, , valider2, adresseOk, confirme, merci] = resultats;

    // Ton de l'établissement (tutoiement par défaut) imposé à l'IA dès la
    // salutation, et dans tous les messages du serveur.
    expect(String(bonjour.requetes[0].messages[0].content)).toContain("TUTOIEMENT OBLIGATOIRE");
    expect(menu.texte).toContain("Choisis tes plats dans le menu 👇");
    for (const r of resultats.slice(1)) {
      expect(r.texte).not.toMatch(VOUS);
      expect(r.texte).not.toMatch(/préciser (ta|votre) commande/);
      expect(r.requetes).toHaveLength(0);
    }

    expect(valider.texte).toBe("Tu veux te faire livrer, passer récupérer ou manger sur place ?");
    expect(livraison.texte).toBe("Quelle est ton adresse de livraison complète, avec le code postal ?");
    expect(livraison.ctx?.panier.etape_attendue ?? b.table("restaurant_paniers")[0].etape_attendue).toBe("adresse");

    // Adresse libre : traitée par le serveur (géocodage), carte de
    // localisation et boutons de confirmation.
    expect(adresse.texte).toBe("Voici ton adresse sur la carte : 6 Rue de la Pomme 31000 Toulouse. C'est bien ça ?");
    expect(adresse.localisation).toMatchObject({ latitude: 43.602086, longitude: 1.446951, adresse: "6 Rue de la Pomme 31000 Toulouse" });
    expect(adresse.interactif).toMatchObject({ type: "boutons", boutons: [{ id: "ADRESSE_OK" }, { id: "ADRESSE_KO" }] });

    // « Je comprends pas » : l'étape en cours expliquée, avec ses boutons,
    // jamais le menu.
    expect(perdu.texte).toMatch(/^J'ai trouvé ton adresse sur la carte : 6 Rue de la Pomme 31000 Toulouse\./);
    expect(perdu.interactif).toMatchObject({ type: "boutons", boutons: [{ id: "ADRESSE_OK" }, { id: "ADRESSE_KO" }] });
    expect(perdu.localisation).not.toBeNull();

    // « Valider la commande » avec l'adresse non confirmée : la carte de
    // confirmation de nouveau.
    expect(valider2.texte).toBe("Voici ton adresse sur la carte : 6 Rue de la Pomme 31000 Toulouse. C'est bien ça ?");
    expect(valider2.localisation).not.toBeNull();
    expect(valider2.interactif).toMatchObject({ type: "boutons", boutons: [{ id: "ADRESSE_OK" }, { id: "ADRESSE_KO" }] });

    // Adresse confirmée : récapitulatif complet, puis la commande.
    expect(adresseOk.texte).toContain("*Ta commande*");
    expect(adresseOk.texte).toContain("2 × Burger Royal");
    expect(adresseOk.texte).toContain("6 rue de la pomme, 31000 Toulouse");
    // Aucun créneau choisi : fourchette d'après les délais (préparation +
    // trajet) ; la commande n'enregistre pas d'heure choisie.
    expect(adresseOk.texte).toMatch(/🕒 Livraison [^\n]*, compte \d+ à \d+ min/);
    // « Valider la commande » déjà touché : la commande part avec le
    // récapitulatif ; l'ancien « Je confirme » ne recrée rien.
    expect(adresseOk.texte).not.toContain("Je lance ta commande ?");
    expect(adresseOk.texte).toMatch(/C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳$/);
    expect(confirme.texte).toBe("Ta commande #001 est déjà transmise en cuisine 👨‍🍳");
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ mode: "livraison", total: 30, creneau: null });
    expect(merci.texte).toBe("Avec plaisir ! J'ai bien reçu ta commande #001, je la confirme dans un instant.");
    expect(merci.interactif).toBeNull();
  });

  // Jusqu'à la question de l'adresse, par clics.
  const jusquAdresse: Tour[] = [
    { client: "P2", choix: "Burger Royal (P2)", script: sansIA },
    { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
    { client: "Livraison", choix: "Livraison (MODE:livraison)", script: sansIA },
  ];

  it("étape du mode : « en livraison stp » écrit librement", async () => {
    const { resultats } = await rejouer([...jusquAdresse.slice(0, 2), { client: "en livraison stp", script: sansIA }], { debut: DEBUT_1435, deps });
    expect(resultats[2].texte).toBe("Quelle est ton adresse de livraison complète, avec le code postal ?");
    expect(resultats[2].requetes).toHaveLength(0);
  });

  it("étape du mode : « quoi ? » → l'étape expliquée avec les boutons du mode", async () => {
    const { resultats } = await rejouer([...jusquAdresse.slice(0, 2), { client: "quoi ?", script: sansIA }], { debut: DEBUT_1435, deps });
    expect(resultats[2].texte).toMatch(/^Dis-moi comment tu veux récupérer ta commande/);
    expect(resultats[2].interactif).toMatchObject({ type: "boutons", boutons: [{ id: "MODE:livraison" }, { id: "MODE:a_emporter" }, { id: "MODE:sur_place" }] });
  });

  it("étape de l'adresse : mode et adresse dans le même message", async () => {
    const { resultats } = await rejouer([...jusquAdresse.slice(0, 2), { client: "Livré au 6 rue de la pomme 31000 Toulouse", script: sansIA }], { debut: DEBUT_1435, deps });
    expect(resultats[2].texte).toBe("Voici ton adresse sur la carte : 6 Rue de la Pomme 31000 Toulouse. C'est bien ça ?");
    expect(resultats[2].localisation).not.toBeNull();
  });

  it("étape de l'adresse : question sur un plat → l'IA répond, puis le serveur reprend l'étape", async () => {
    const { b, resultats } = await rejouer([...jusquAdresse, { client: "Le burger contient du gluten ?", script: () => texteIA("Oui, le Burger Royal contient du gluten (pain).") }], { debut: DEBUT_1435, deps });
    const r = resultats[3];
    expect(r.requetes).toHaveLength(1);
    expect(r.texte).toBe("Oui, le Burger Royal contient du gluten (pain).\n\nIl me manque juste ton adresse de livraison : numéro, rue, code postal et ville.");
    expect(b.table("restaurant_paniers")[0].etape_attendue).toBe("adresse");
  });

  it("étape de la confirmation de l'adresse : « oui » → récapitulatif ; « non » → l'adresse redemandée", async () => {
    const oui = await rejouer([...jusquAdresse, { client: "6 rue de la pomme 31000 Toulouse", script: sansIA }, { client: "oui", script: sansIA }], { debut: DEBUT_1435, deps });
    // « Valider la commande » touché avant l'adresse : la commande part avec
    // le récapitulatif, sans seconde confirmation.
    expect(oui.resultats[4].texte).toContain("*Ta commande*");
    expect(oui.resultats[4].texte).toMatch(/C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳$/);
    expect(oui.resultats[4].interactif).toBeNull();
    const non = await rejouer([...jusquAdresse, { client: "6 rue de la pomme 31000 Toulouse", script: sansIA }, { client: "non", script: sansIA }], { debut: DEBUT_1435, deps });
    expect(non.resultats[4].texte).toBe("Pas de souci. Quelle est ton adresse de livraison complète, avec le code postal ?");
    expect(non.b.table("restaurant_paniers")[0].adresse).toBeNull();
  });

  it("étape du code postal : adresse sans code postal, puis « 31000 »", async () => {
    const { resultats } = await rejouer([...jusquAdresse, { client: "6 rue des lilas", script: sansIA }, { client: "31000", script: sansIA }], { debut: DEBUT_1435, deps });
    expect(resultats[3].texte).toBe("Quel est le code postal de ton adresse de livraison ?");
    // Le code postal ne prouve pas que l'adresse existe : jamais au récapitulatif.
    expect(resultats[4].texte).toBe("Je ne trouve pas « 6 rue des lilas, 31000 » 🤔 Réécris-moi ton adresse (numéro, rue, code postal et ville), ou partage ta position.");
  });

  it("étape du quartier : zones par quartier, réponse libre « Plateau »", async () => {
    const { resultats } = await rejouer([...jusquAdresse, { client: "rue 10 immeuble A", script: sansIA }, { client: "Plateau", script: sansIA }], {
      debut: DEBUT_1435,
      deps,
      preparer: (b) => {
        const e = b.table("restaurant_etablissements")[0];
        e.livraison = { ...(e.livraison as object), zones: [{ id: "q1", nom: "Centre", type: "quartiers", frais: 1, valeurs: ["Plateau"], rayon_km: null }] };
      },
    });
    expect(resultats[3].texte).toBe("Dans quel quartier faut-il livrer ?");
    expect(resultats[4].texte).toContain("*Ta commande*");
  });

  it("étape du paiement : « sur place » écrit librement", async () => {
    const { resultats } = await rejouer(
      [
        { client: "P2", choix: "Burger Royal (P2)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
        { client: "À emporter", choix: "À emporter (MODE:a_emporter)", script: sansIA },
        { client: "sur place", script: sansIA },
      ],
      {
        debut: DEBUT_1435,
        deps,
        preparer: (b) => {
          b.table("restaurant_etablissements")[0].paiement = { sur_place: true, a_la_livraison: true, lien_actif: true, lien_texte: "Wave au 77 000 00 00" };
        },
      }
    );
    expect(resultats[2].texte).toMatch(/^Comment veux-tu payer : /);
    expect(resultats[2].interactif).toMatchObject({ type: "boutons", boutons: expect.arrayContaining([{ id: "PAIEMENT:sur_place", titre: expect.any(String) }]) });
    expect(resultats[3].texte).toContain("*Ta commande*");
    expect(resultats[3].requetes).toHaveLength(0);
  });

  it("étape de l'heure : restaurant en pause, « 12h30 » écrit librement", async () => {
    const { resultats } = await rejouer(
      [
        { client: "P2", choix: "Burger Royal (P2)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
        { client: "À emporter", choix: "À emporter (MODE:a_emporter)", script: sansIA },
        { client: "12h30", script: sansIA },
      ],
      {
        debut: new Date("2026-12-23T08:00:00Z"),
        deps,
        preparer: (b) => {
          b.table("restaurant_etablissements")[0].pause_jusqu_au = "2026-12-23T10:00:00Z";
        },
      }
    );
    expect(resultats[2].texte).toMatch(/^Pour quelle heure veux-tu ta commande \?/);
    expect(resultats[3].texte).toContain("*Ta commande*");
    expect(resultats[3].requetes).toHaveLength(0);
  });

  it("étape de la confirmation : « oui » écrit librement après le récapitulatif → commande", async () => {
    const { b, resultats } = await rejouer(
      [
        // Sans « Valider la commande » : le récapitulatif pose la question,
        // un « oui » écrit la valide.
        { client: "P2", choix: "Burger Royal (P2)", script: sansIA },
        { client: "Sur place", choix: "Sur place (MODE:sur_place)", script: sansIA },
        { client: "oui c'est parfait", script: sansIA },
      ],
      { debut: DEBUT_1435, deps }
    );
    expect(resultats[1].texte).toContain("*Ta commande*");
    expect(resultats[1].texte).toContain("Je lance ta commande ?");
    expect(resultats[2].texte).toBe("C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳");
    expect(b.table("restaurant_commandes")).toHaveLength(1);
  });

  it("panier vide, sans étape : « je comprends pas » reste à l'IA", async () => {
    const { resultats } = await rejouer([{ client: "je comprends pas", script: () => texteIA("Pas de souci, je t'explique.") }], { debut: DEBUT_1435, deps });
    expect(resultats[0].requetes).toHaveLength(1);
  });

  it("détecteurs : incompréhension, oui/non, adresse", () => {
    for (const t of ["Je comprends pas", "quoi ?", "hein", "?", "j'ai pas compris", "Comment ?"]) expect(incomprehension(t)).toBe(true);
    for (const t of ["ok compris", "6 rue de la pomme", "oui", "Livraison"]) expect(incomprehension(t)).toBe(false);
    for (const t of ["oui", "C'est bien ça", "ok merci", "Je confirme", "tout est correct"]) expect(reponseOui(t)).toBe(true);
    for (const t of ["non", "c'est pas ça", "pas la bonne"]) expect(reponseNon(t)).toBe(true);
    expect(ressembleAdresse("6 rue de la pomme 31000 Toulouse")).toBe(true);
    expect(ressembleAdresse("31000")).toBe(true);
    expect(ressembleAdresse("Le burger contient du gluten ?")).toBe(false);
  });
});

// ============================================================================
// Consigne Restaurant simplifiée (migration 068) : règles du restaurant avant
// les instructions de l'entreprise, ton venant uniquement de Réglages →
// Expérience, outils de rendez-vous absents pendant une commande en cours.
// ============================================================================

describe("consigne du module Restaurant", () => {
  const PARAMETRES_VENTE: ParametresAssistant = {
    ...PARAMETRES,
    // Comme l'assistant du numéro de test : consigne commerciale vouvoyée,
    // ton « professionnel », rendez-vous actifs.
    assistant_prompt: "Tu es l'assistant commercial d'AkilAI. Vouvoie toujours tes interlocuteurs et propose une démonstration.",
    assistant_ton: "professionnel",
    outil_prise_rdv_actif: true,
  };

  async function premierPrompt(messages: string[], preparer?: (b: BaseMemoire) => void) {
    const b = base();
    preparer?.(b);
    const maintenant = new Date(DEBUT.getTime() + 60_000);
    const historique: MessageHistorique[] = messages.map((m) => ({ direction: "entrant", contenu: m, metadonnees: {} }));
    const ctx = await chargerContexteRestaurant(b.client(), {
      gestionnaireId: G,
      conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO, dernier_entrant_le: maintenant.toISOString() },
      contact: { nom: "Mohamed", telephone: "+33600000001" },
      historique: historique.map((h) => ({ ...h, created_at: maintenant.toISOString() })),
      maintenant,
    });
    const requetes: Requete[] = [];
    await genererReponseAssistant(
      PARAMETRES_VENTE,
      "Mohamed",
      historique,
      { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: true, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant, supabase: b.client(), restaurant: ctx ?? undefined },
      {
        creerCompletion: async (req) => {
          requetes.push(structuredClone(req));
          return texteIA("Bien sûr !");
        },
      }
    );
    const r = requetes[0];
    return { prompt: String(r.messages[0].content), outils: (r.tools ?? []).map((t) => (t as { function: { name: string } }).function.name) };
  }

  it("règles du restaurant avant les instructions de l'entreprise, qui ne les remplacent pas pour une commande", async () => {
    const { prompt } = await premierPrompt(["Est-ce que le burger contient du gluten ?"]);
    const regles = prompt.indexOf("pour tout ce qui concerne une commande, les règles du restaurant l'emportent sur les instructions ci-dessous");
    const entreprise = prompt.indexOf("Instructions données par l'entreprise");
    expect(regles).toBeGreaterThan(0);
    expect(entreprise).toBeGreaterThan(regles);
    expect(prompt.indexOf("Restaurant « Restaurant test Akilai »")).toBeGreaterThan(regles);
    expect(prompt.indexOf("Restaurant « Restaurant test Akilai »")).toBeLessThan(entreprise);
    // Consigne simplifiée : le serveur pose les questions de la commande.
    expect(prompt).toContain("Le serveur pose lui-même les questions de la commande");
    expect(prompt).toContain("Tu ne fais rien de tout cela");
    expect(prompt).not.toMatch(/propose_vente_additionnelle|proposer_vente_additionnelle une seule fois/);
  });

  it("ton : uniquement celui de Réglages → Expérience (tutoiement), même si la consigne de l'entreprise vouvoie", async () => {
    const { prompt } = await premierPrompt(["Bonjour"]);
    expect(prompt).toContain("TUTOIEMENT OBLIGATOIRE");
    expect(prompt).toContain("si les instructions ci-dessous disent autre chose");
    expect(prompt).not.toMatch(/Ton ton doit rester professionnel/);
    // Le ton n'est plus répété dans les règles du restaurant.
    expect(prompt.match(/TUTOIEMENT/g)).toHaveLength(1);
  });

  it("sans commande en cours : outils de rendez-vous proposés", async () => {
    const { outils } = await premierPrompt(["Bonjour"]);
    expect(outils).toContain("prendre_rendez_vous");
  });

  it("commande en cours : outils de rendez-vous absents, sauf si le client parle de réservation", async () => {
    const avecPanier = (b: BaseMemoire) =>
      b.inserer("restaurant_paniers", {
        id: "99999999-9999-4999-8999-999999999999",
        gestionnaire_id: G,
        conversation_id: CONV,
        etablissement_id: E,
        contact_id: CONTACT,
        articles: [{ ligne: "l1", type: "produit", ref: "P2", ref_id: "00000000-0000-4000-8000-0000000000a2", nom: "Burger Royal", quantite: 1, prix_unitaire: 12.5, options: [], remarque: null }],
        mode: null,
        statut: "actif",
        maj_le: DEBUT.toISOString(),
        created_at: DEBUT.toISOString(),
      });
    const commande = await premierPrompt(["Et un coca aussi, bien frais"], avecPanier);
    expect(commande.outils).not.toContain("prendre_rendez_vous");
    expect(commande.outils).toContain("gerer_panier");
    expect(commande.prompt).not.toMatch(/prendre_rendez_vous/);
    const reservation = await premierPrompt(["Je voudrais aussi réserver une table pour samedi"], avecPanier);
    expect(reservation.outils).toContain("prendre_rendez_vous");
  });
});

// Rejeu du test réel du 25 décembre 2026 à 02:55:14 UTC : « Enregistrer ma
// commande » dans le menu WhatsApp (Flow v3). Twilio a envoyé un message
// MessageType « interactive », Body vide, InteractiveData =
// {"flowResponse":{"panier","flow_token"}} et FlowData = la même réponse
// encodée deux fois. Rien n'était reconnu : gpt-4o répondait par le menu.
describe("rejeu du 25 décembre à 02:55 : fin du menu WhatsApp (Flow)", () => {
  const T = new Date("2026-12-25T02:55:14Z");
  const JETON = "abcdefABCDEF0123456789abcdef0123";
  const article = (id: string, nom: string, ref: string, quantite: number, prix: number) => ({ id, nom, type: "produit", choix: [], ref_id: ref, options: [], quantite, remarque: null, prix_unitaire: prix });
  const preparer = (b: BaseMemoire, avecSession = true) => {
    b.inserer("restaurant_paniers", {
      id: "pan-flow",
      gestionnaire_id: G,
      etablissement_id: E,
      conversation_id: CONV,
      contact_id: CONTACT,
      statut: "actif",
      articles: [
        article("l1aaaaaa", "Burger Royal", "00000000-0000-4000-8000-0000000000a2", 2, 12.5),
        article("l2bbbbbb", "Tiramisu", "00000000-0000-4000-8000-0000000000a1", 1, 5),
        article("l3cccccc", "Coca-cola", "00000000-0000-4000-8000-0000000000a3", 2, 2.5),
      ],
      mode: null,
      table_nom: null,
      creneau: null,
      adresse: null,
      paiement: null,
      nom_client: null,
      remarque: null,
      vente_additionnelle: null,
      recap_empreinte: null,
      recap_le: null,
      derniere_activite_le: "2026-12-25T02:54:48Z",
    });
    if (avecSession)
      b.inserer("restaurant_flow_sessions", {
        jeton: JETON,
        gestionnaire_id: G,
        channel_account_id: NUMERO,
        conversation_id: CONV,
        contact_id: CONTACT,
        etablissement_id: E,
        expire_le: "2026-12-25T04:50:00Z",
        termine_le: null,
        created_at: "2026-12-25T02:50:00Z",
      });
  };
  const reponse = { panier: "Sous-total : 35,00 €", flow_token: JETON };
  const PARAMS_02_55 = {
    AccountSid: "ACxxxxxxxx",
    MessageSid: "MMflowfin0001",
    SmsSid: "MMflowfin0001",
    From: "whatsapp:+33600000001",
    To: "whatsapp:+33600000002",
    Body: "",
    NumMedia: "0",
    MessageType: "interactive",
    InteractiveData: JSON.stringify({ flowResponse: reponse }),
    FlowData: JSON.stringify(JSON.stringify(reponse)),
    ProfileName: "Mohamed",
  };

  async function tour(params: Record<string, string>, avecSession = true, changer?: (b: BaseMemoire) => void) {
    const b = base();
    preparer(b, avecSession);
    changer?.(b);
    const message = messageCommunDepuisTwilio(params)!;
    const historique: MessageHistorique[] = [{ direction: "entrant", contenu: message.contenu, metadonnees: message.metadonnees }];
    const ctx = await chargerContexteRestaurant(b.client(), {
      gestionnaireId: G,
      conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO, dernier_entrant_le: T.toISOString() },
      contact: { nom: "Mohamed", telephone: "+33600000001" },
      historique,
      maintenant: T,
    });
    let appelsOpenAI = 0;
    const r = await genererReponseAssistant(
      PARAMETRES,
      "Mohamed",
      historique,
      { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant: T, supabase: b.client(), restaurant: ctx ?? undefined },
      {
        creerCompletion: async () => {
          appelsOpenAI++;
          return texteIA("Voici notre menu…");
        },
      }
    );
    return { b, message, ctx, r, appelsOpenAI };
  }

  it("message de 02:55:14 : fin reconnue (InteractiveData flowResponse), question suivante du serveur sans OpenAI", async () => {
    const { b, message, ctx, r, appelsOpenAI } = await tour(PARAMS_02_55);
    expect(message.metadonnees).toMatchObject({ flow_fin: true, flow_reponse: { jeton: JETON, retirer: [] } });
    expect(message.contenu).toBe("(commande enregistrée depuis le menu WhatsApp)");
    expect(ctx?.flowTermine).toBe(true);
    expect(appelsOpenAI).toBe(0);
    expect(r.texte).toBe("2 Burger Royal, 1 Tiramisu et 2 Coca-cola, c'est noté ! Tu veux te faire livrer, passer récupérer ou manger sur place ?");
    expect(r.texte).not.toMatch(/menu/i);
    expect(b.table("restaurant_flow_sessions")[0].termine_le).toBeTruthy();
  });

  // Dernier tour du menu : « + Continuer ma commande » (test du 31/12).
  it("menu fermé pour ajouter d'autres plats : menu neuf aussitôt, panier gardé, rien n'est validé, sans limite", async () => {
    const suite = { flow_token: JETON, continuer: "1" };
    const params = { ...PARAMS_02_55, InteractiveData: JSON.stringify({ flowResponse: suite }), FlowData: JSON.stringify(JSON.stringify(suite)) };
    const avecMenu = (b: BaseMemoire) => {
      b.table("restaurant_flows").length = 0;
      b.inserer("restaurant_flows", { gestionnaire_id: G, channel_account_id: NUMERO, statut: "actif", flow_id: "111", flow_version: FLOW_VERSION });
      // Tout est déjà connu : seule la fermeture « pour continuer » empêche la commande de partir.
      Object.assign(b.table("restaurant_paniers").find((p) => p.statut === "actif")!, { mode: "a_emporter", paiement: "sur_place", nom_client: "Mohamed" });
    };
    const { b, message, r, appelsOpenAI } = await tour(params, true, avecMenu);
    expect(message.contenu).toBe("(panier gardé, suite des achats)");
    expect(appelsOpenAI).toBe(0);
    expect(r.texte).toBe("Ton panier est gardé (5 plats). Ajoute d'autres plats dans le menu 👇");
    const sessions = b.table("restaurant_flow_sessions");
    expect(sessions).toHaveLength(2);
    expect(sessions.find((s) => s.jeton === JETON)!.termine_le).toBeTruthy();
    const neuve = sessions.find((s) => s.jeton !== JETON)!;
    expect(neuve.termine_le ?? null).toBeNull();
    expect(r.restaurant?.interactif).toMatchObject({ type: "flow", flowId: "111", jeton: neuve.jeton, bouton: "Voir le menu" });
    const panier = b.table("restaurant_paniers").find((p) => p.statut === "actif")!;
    expect(panier.articles).toHaveLength(3);
    expect(panier.validation_demandee ?? null).toBeNull();
    expect(b.table("restaurant_commandes").filter((c) => c.statut === "nouvelle" || c.statut === "attente_paiement")).toHaveLength(0);
    // Sans le lien : même panier, la fin du menu valide toujours la commande.
    expect((await tour(PARAMS_02_55, true, avecMenu)).r.texte).not.toMatch(/Ton panier est gardé/);
  });

  it("FlowData seul (encodé deux fois) : jeton lu", () => {
    expect(messageCommunDepuisTwilio({ ...PARAMS_02_55, InteractiveData: "" })!.metadonnees).toMatchObject({ flow_fin: true, flow_reponse: { jeton: JETON } });
  });

  it("format Meta nfm_reply.response_json : jeton lu", () => {
    const m = messageCommunDepuisTwilio({ ...PARAMS_02_55, FlowData: "", InteractiveData: JSON.stringify({ nfm_reply: { name: "flow", response_json: JSON.stringify(reponse) } }) });
    expect(m!.metadonnees).toMatchObject({ flow_reponse: { jeton: JETON } });
  });

  it("réponse vide ou incomplète : fin reconnue par le type de message, reprise depuis le panier enregistré", async () => {
    const { message, ctx, r, appelsOpenAI, b } = await tour({ ...PARAMS_02_55, InteractiveData: "{}", FlowData: "" });
    expect(message.metadonnees).toMatchObject({ flow_fin: true });
    expect(message.metadonnees).not.toHaveProperty("flow_reponse");
    expect(ctx?.flowTermine).toBe(true);
    expect(appelsOpenAI).toBe(0);
    expect(r.texte).toBe("2 Burger Royal, 1 Tiramisu et 2 Coca-cola, c'est noté ! Tu veux te faire livrer, passer récupérer ou manger sur place ?");
    // Session la plus récente de la conversation terminée.
    expect(b.table("restaurant_flow_sessions")[0].termine_le).toBeTruthy();
  });

  it("sans session retrouvée : la fin reste reconnue, jamais d'appel à OpenAI", async () => {
    const { r, appelsOpenAI } = await tour({ ...PARAMS_02_55, InteractiveData: JSON.stringify({ flowResponse: {} }), FlowData: "" }, false);
    expect(appelsOpenAI).toBe(0);
    expect(r.texte).toBe("2 Burger Royal, 1 Tiramisu et 2 Coca-cola, c'est noté ! Tu veux te faire livrer, passer récupérer ou manger sur place ?");
  });

  it("un choix de liste (ListId) n'est pas pris pour une fin de Flow", () => {
    const m = messageCommunDepuisTwilio({ ...PARAMS_02_55, InteractiveData: "", FlowData: "", ListId: "P2", ListTitle: "Burger Royal" });
    expect(m!.metadonnees).not.toHaveProperty("flow_fin");
  });
});

// Parcours de commande du 25 décembre (inspiré de deux commandes réelles) :
// mode et adresse avant le menu, message de conditions avec « Voir le
// menu », phrase de résumé à la fin du menu, récapitulatif en fourchette,
// vente additionnelle après le récapitulatif.
describe("parcours de commande du 25 décembre", () => {
  const DEBUT_25 = new Date("2026-12-25T11:00:00Z");
  const ADRESSE = { texte: "6 rue de la Pomme", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.6, longitude: 1.44 };
  const geocoder = async (texte: string) =>
    /lilas/i.test(texte) ? { latitude: 43.61, longitude: 1.45, adresse: "8 Rue des Lilas 31000 Toulouse", code_postal: "31000", ville: "Toulouse", precision: "exacte" as const } : null;
  const deps = { geocodage: true, geocoder } as ContexteExecutionRestaurant["deps"];
  const sansIA: Script = (r) => {
    throw new Error(`OpenAI ne doit pas être appelé (${String([...r.messages].reverse().find((m) => m.role === "user")?.content)})`);
  };
  // Fin du menu WhatsApp : le panier rempli par les écrans du Flow.
  const finFlow = (articles: { ref: string; nom: string; prix: number; quantite: number }[]): Tour => ({
    client: "(commande enregistrée depuis le menu WhatsApp)",
    metadonnees: { flow_fin: true },
    script: sansIA,
    avant: (b) => {
      const p = b.table("restaurant_paniers").find((x) => x.statut === "actif")!;
      p.articles = articles.map((a, i) => ({ id: `l-${i}`, type: "produit", ref_id: `00000000-0000-4000-8000-0000000000a${a.ref.slice(1)}`, nom: a.nom, prix_unitaire: a.prix, quantite: a.quantite, options: [], choix: [], remarque: null }));
    },
  });
  const ancienneLivraison = (b: BaseMemoire) =>
    b.inserer("restaurant_commandes", {
      id: crypto.randomUUID(),
      gestionnaire_id: G,
      etablissement_id: E,
      contact_id: CONTACT,
      conversation_id: CONV,
      numero: 3,
      statut: "terminee",
      mode: "livraison",
      adresse: { ...ADRESSE, zone: "6rwepzyp" },
      table_nom: null,
      articles: [{ id: "l-1", type: "produit", ref_id: "00000000-0000-4000-8000-0000000000a2", nom: "Burger Royal", prix_unitaire: 12.5, quantite: 1, options: [], choix: [], remarque: null }],
      remises: [],
      created_at: "2026-12-20T12:00:00Z",
    });

  const TIRAMISU = "00000000-0000-4000-8000-0000000000a1";
  const COCA = "00000000-0000-4000-8000-0000000000a3";

  it("client connu : adresse habituelle proposée en une question, phrase courte avec le menu, récapitulatif court avec la vente intégrée", async () => {
    const { b, resultats } = await rejouer(
      [
        { client: "Je veux commander", script: sansIA },
        { client: "Livraison", choix: "Livraison (ADRESSE_HABITUELLE)", script: sansIA },
        finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 2 }]),
        { client: "Ajouter ✓", choix: "Ajouter ✓ (AJOUTER:P3)", script: sansIA },
      ],
      {
        debut: DEBUT_25,
        deps,
        memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! },
        preparer: (bb) => {
          ancienneLivraison(bb);
          bb.table("restaurant_etablissements")[0].experience = {
            offres: { bienvenue: { actif: false, type: "montant", valeur: 0, minimum: 0 }, produit_offert: { actif: true, seuil: 20, produit_id: TIRAMISU }, codes: [] },
            ventes: { mode: "apres", suggestion_generale: COCA },
          };
        },
      }
    );
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    const [debut, livraison, fin, ajout] = resultats;

    // 1. Une seule question : livraison à l'adresse habituelle ou retrait.
    // Plus de « Je l'ai remis en livraison… » (aucune commande en cours).
    expect(debut.avant).toHaveLength(0);
    expect(debut.texte).toBe("Avec plaisir Mohamed ! 😊 Je te livre au 6 rue de la Pomme comme d'habitude, ou tu passes la récupérer ?");
    expect(debut.interactif).toEqual({ type: "boutons", boutons: [{ id: "ADRESSE_HABITUELLE", titre: "Livraison" }, { id: "MODE:a_emporter", titre: "À emporter" }, { id: "MODE:sur_place", titre: "Sur place" }] });

    // 2. Une phrase courte et le menu : ni délai ni frais, l'offre en
    // demi-phrase, jamais le nom de l'établissement.
    expect(livraison.texte).toBe("Parfait ! Tiramisu offert dès 20,00\u00a0€ 🎁 Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(livraison.interactif).toMatchObject({ type: "liste", items: [{ id: "recommander_pareil", titre: "Comme la dernière fois" }, { id: "P1" }, { id: "P2" }, { id: "P3" }] });
    expect(b.table("restaurant_paniers")[0]).toMatchObject({ mode: "livraison" });

    // 3. Fin du menu : la proposition seule, message à part avant le
    // récapitulatif final ; boutons « Ajouter ✓ » et « Non merci ».
    expect(fin.avant).toHaveLength(0);
    expect(fin.texte).toBe("Très bon choix ! 😋\n\nUne boisson avec ça ? Coca-cola (2,50\u00a0€)");
    expect(fin.interactif).toEqual({ type: "boutons", boutons: [{ id: "AJOUTER:P3", titre: "Ajouter ✓" }, { id: "VENTE_NON", titre: "Non merci" }] });

    // 4. « Ajouter ✓ » : le récapitulatif à jour, puis la commande.
    expect(ajout.texte).toMatch(/^Coca-cola ajouté ✓\n\n\*Ta commande\*\n2 × Burger Royal : 25,00\s€\n1 × Coca-cola : 2,50\s€\n1 × Tiramisu \(offert\)\n\n📍 Livraison au 6 rue de la Pomme, 31000 Toulouse\n🕒 Livraison offerte, compte 50 à 70 min\n💳 Paiement à la livraison\n\*Total : 27,50\s€\* \(tu économises 5,00\s€\)\n\nC'est parti, ta commande #001 est transmise en cuisine 👨‍🍳$/);
    // « Valider ma commande » du menu WhatsApp vaut confirmation (29/12) :
    // la commande part avec le récapitulatif, sans « Je lance ta commande ? ».
    expect(ajout.texte).not.toContain("Restaurant test Akilai");
    expect(ajout.texte).not.toContain("Mohamed");
    expect(ajout.interactif).toBeNull();
    const commande = b.table("restaurant_commandes").find((c) => c.numero === 1)!;
    expect(commande).toMatchObject({ mode: "livraison", total: 27.5 });
    expect(commande.vente_additionnelle).toMatchObject({ proposee: true, acceptee: true });
  });

  // Test réel du 25/12 à 16:03 (commande #011) : récapitulatif et vente
  // additionnelle arrivés ensemble ; « Je confirme » puis « Non merci »
  // (charge VALIDER) relançait une commande.
  const sequence011 = (suite: Tour[], preparer?: (b: BaseMemoire) => void) =>
    rejouer(
      [
        { client: "Je veux commander", script: sansIA },
        { client: "Livraison", choix: "Livraison (ADRESSE_HABITUELLE)", script: sansIA },
        finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 1 }]),
        { client: "Non merci", choix: "Non merci (VENTE_NON)", script: sansIA },
        { client: "Je confirme", choix: "Je confirme (CONFIRMER)", script: sansIA },
        ...suite,
      ],
      {
        debut: DEBUT_25,
        deps,
        memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! },
        preparer: (bb) => {
          bb.origineDates = DEBUT_25.getTime();
          ancienneLivraison(bb);
          bb.table("restaurant_etablissements")[0].experience = { ventes: { mode: "apres", suggestion_generale: COCA } };
          preparer?.(bb);
        },
      }
    );

  it("rejeu de #011 : « Je confirme » puis l'ancien « Non merci » (VALIDER) ne relance jamais une commande", async () => {
    const { b, resultats } = await sequence011([{ client: "Non merci", choix: "Non merci (VALIDER)", script: sansIA }]);
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    const [, , fin, recap, confirme, nonMerci] = resultats;
    expect(fin.texte).toContain("Une boisson avec ça ? Coca-cola (2,50\u00a0€)");
    expect(recap.texte).not.toContain("Coca-cola");
    // « Valider ma commande » du menu vaut confirmation : la commande part
    // dès « Non merci » ; « Je confirme » puis « Non merci » ne relancent rien.
    expect(recap.texte).toMatch(/C'est parti, ta commande #001 est transmise en cuisine 👨‍🍳$/);
    expect(confirme.texte).toBe("Ta commande #001 est déjà transmise en cuisine 👨‍🍳");
    expect(nonMerci.texte).toBe("Ta commande #001 est déjà transmise en cuisine 👨‍🍳");
    expect(nonMerci.texte).not.toMatch(/livrer|récupérer/);
    expect(nonMerci.interactif).toBeNull();
    // Aucun nouveau panier ni nouvelle commande.
    expect(b.table("restaurant_paniers").filter((p) => p.statut === "actif")).toHaveLength(0);
    expect(b.table("restaurant_commandes").filter((c) => c.numero === 1)).toHaveLength(1);
  });

  it("rejeu de #011 : « Ajouter » après la confirmation, commande pas encore acceptée → proposé puis ajouté, équipe prévenue", async () => {
    const { b, resultats } = await sequence011([
      { client: "Ajouter", choix: "Ajouter (VENTE:P3)", script: sansIA },
      { client: "Oui, l'ajouter", choix: "Oui, l'ajouter (AJOUT_COMMANDE:P3)", script: sansIA },
      { client: "Je confirme", choix: "Je confirme (CONFIRMER)", script: sansIA },
    ]);
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    const [, , , , , ajouter, oui, reconfirme] = resultats;
    expect(ajouter.texte).toBe("Ta commande #001 n'est pas encore acceptée : je peux encore y ajouter Coca-cola (2,50\u00a0€). Je l'ajoute ?");
    expect(ajouter.interactif).toEqual({ type: "boutons", boutons: [{ id: "AJOUT_COMMANDE:P3", titre: "Oui, l'ajouter" }] });
    expect(oui.texte).toMatch(/^C'est ajouté : Coca-cola est dans ta commande #001\. Nouveau total : 15,00\s€\.$/);
    const commande = b.table("restaurant_commandes").find((c) => c.numero === 1)!;
    expect((commande.articles as { nom: string }[]).map((a: { nom: string }) => a.nom)).toEqual(["Burger Royal", "Coca-cola"]);
    expect(commande).toMatchObject({ sous_total: 15, total: 15 });
    expect(b.table("notifications").some((n) => n.type === "commande_modifiee")).toBe(true);
    expect(reconfirme.texte).toBe("Ta commande #001 est déjà transmise en cuisine 👨‍🍳");
    expect(b.table("restaurant_commandes")).toHaveLength(2); // l'ancienne commande de test + #001
  });

  it("rejeu de #011 : « Ajouter » après l'acceptation par le restaurant → nouvelle commande proposée avec le plat", async () => {
    const { b, resultats } = await sequence011([
      {
        client: "Ajouter",
        choix: "Ajouter (VENTE:P3)",
        script: sansIA,
        avant: (bb) => {
          bb.table("restaurant_commandes").find((c) => c.numero === 1)!.statut = "acceptee";
        },
      },
      { client: "Nouvelle commande", choix: "Nouvelle commande (NOUVELLE_AVEC:P3)", script: sansIA },
    ]);
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    const [, , , , , ajouter, nouvelle] = resultats;
    expect(ajouter.texte).toBe("Ta commande #001 est déjà en préparation, je ne peux plus la modifier. Tu veux une nouvelle commande avec Coca-cola (2,50\u00a0€) ?");
    expect(ajouter.interactif).toEqual({ type: "boutons", boutons: [{ id: "NOUVELLE_AVEC:P3", titre: "Nouvelle commande" }] });
    expect(b.table("restaurant_commandes").find((c) => c.numero === 1)!.articles).toHaveLength(1);
    expect(nouvelle.texte).toMatch(/^Coca-cola est dans ta nouvelle commande\./);
    expect((b.table("restaurant_paniers").find((p) => p.statut === "actif")!.articles as { nom: string }[]).map((a: { nom: string }) => a.nom)).toEqual(["Coca-cola"]);
  });

  it("client connu : « à emporter » ou une autre adresse écrite librement à la question du mode", async () => {
    const emporter = await rejouer([{ client: "Je veux commander", script: sansIA }, { client: "à emporter", script: sansIA }], {
      debut: DEBUT_25,
      deps,
      memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! },
      preparer: ancienneLivraison,
    });
    for (const r of emporter.resultats) expect(r.requetes).toHaveLength(0);
    expect(emporter.resultats[1].texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(emporter.b.table("restaurant_paniers")[0]).toMatchObject({ mode: "a_emporter" });

    // Une autre adresse : écrite simplement, carte de confirmation, puis le menu.
    const ailleurs = await rejouer(
      [{ client: "Je veux commander", script: sansIA }, { client: "8 rue des Lilas 31000 Toulouse", script: sansIA }, { client: "C'est bien ça", choix: "C'est bien ça (ADRESSE_OK)", script: sansIA }],
      { debut: DEBUT_25, deps, memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! }, preparer: ancienneLivraison }
    );
    for (const r of ailleurs.resultats) expect(r.requetes).toHaveLength(0);
    expect(ailleurs.resultats[1].texte).toBe("Voici ton adresse sur la carte : 8 Rue des Lilas 31000 Toulouse. C'est bien ça ?");
    expect(ailleurs.resultats[1].localisation).not.toBeNull();
    expect(ailleurs.resultats[2].texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(ailleurs.b.table("restaurant_paniers")[0]).toMatchObject({ mode: "livraison", adresse: { texte: "8 rue des Lilas" } });

    // « Oui » à la question : l'adresse habituelle retenue.
    const oui = await rejouer([{ client: "Je veux commander", script: sansIA }, { client: "oui", script: sansIA }], {
      debut: DEBUT_25,
      deps,
      memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! },
      preparer: ancienneLivraison,
    });
    expect(oui.resultats[1].texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(oui.b.table("restaurant_paniers")[0]).toMatchObject({ mode: "livraison", adresse: { texte: "6 rue de la Pomme" } });
  });

  // Test réel du 29/12 à 16:41 : « Oui a cette adresse » n'était pas
  // reconnu (envoyé à l'IA), le menu partait puis la question du mode était
  // reposée après la commande.
  it("rejeu du 29/12 16:41 : réponses libres à « Je te livre au … ou tu passes la récupérer ? »", async () => {
    const essai = async (texte: string) => {
      const r = await rejouer([{ client: "Je veux commander", script: sansIA }, { client: texte, script: sansIA }], {
        debut: DEBUT_25,
        deps,
        memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! },
        preparer: ancienneLivraison,
      });
      return { texte: r.resultats[1].texte, panier: r.b.table("restaurant_paniers")[0], requetes: r.resultats[1].requetes.length };
    };
    for (const t of ["Oui a cette adresse", "oui à cette adresse", "ok", "Oui chez moi", "comme d'hab", "livre-moi", "à la même adresse", "Oui, là-bas", "oui livraison stp", "Volontiers"]) {
      const r = await essai(t);
      expect(r.requetes, t).toBe(0);
      expect(r.panier, t).toMatchObject({ mode: "livraison", adresse: { texte: "6 rue de la Pomme" } });
      expect(r.texte, t).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    }
    for (const t of ["je passe", "Je viens la chercher", "je la récupère", "à emporter", "Non je passe la prendre", "je viendrai"]) {
      const r = await essai(t);
      expect(r.requetes, t).toBe(0);
      expect(r.panier, t).toMatchObject({ mode: "a_emporter" });
    }
  });

  it("rejeu du 29/12 16:41 : « Commande » seul ouvre la commande par le serveur (étape mémorisée)", async () => {
    const { b, resultats } = await rejouer([{ client: "Commande", script: sansIA }, { client: "Oui a cette adresse", script: sansIA }], {
      debut: DEBUT_25,
      deps,
      memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! },
      preparer: ancienneLivraison,
    });
    expect(resultats[0].texte).toBe("Avec plaisir Mohamed ! 😊 Je te livre au 6 rue de la Pomme comme d'habitude, ou tu passes la récupérer ?");
    expect(resultats[1].texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(b.table("restaurant_paniers")[0]).toMatchObject({ mode: "livraison" });
    // La question imitée par l'IA (sans étape mémorisée) est reconnue aussi.
    expect(questionModePosee("Avec plaisir Mohamed ! 😊 Je te livre au 6 rue de la pomme comme d'habitude, ou tu préfères passer la récupérer ?")).toBe(true);
    expect(intentionCommande("Ma commande n'est pas arrivée")).toBe(false);
  });

  it("rejeu du 29/12 16:41 : règles insuffisantes → l'IA classe la réponse, la question n'est jamais reposée après la commande", async () => {
    const classe = (choix: string): Script => (req) => {
      expect(JSON.stringify(req.messages)).toContain("Je te livre");
      return { choices: [{ message: { role: "assistant", content: JSON.stringify({ choix }) } }] } as never;
    };
    const { b, resultats } = await rejouer(
      [
        { client: "Je veux commander", script: sansIA },
        { client: "Bah évidemment mon pote, tu connais", script: classe("livraison_habituelle") },
        finFlow([{ ref: "P3", nom: "Coca-cola", prix: 2.5, quantite: 1 }]),
      ],
      { debut: DEBUT_25, deps, memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! }, preparer: ancienneLivraison }
    );
    expect(resultats[1].requetes).toHaveLength(1);
    expect(resultats[1].texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(b.table("restaurant_paniers")[0]).toMatchObject({ mode: "livraison", adresse: { texte: "6 rue de la Pomme" } });
    expect(resultats[2].texte).not.toMatch(/Je te livre|récupérer/);
  });

  it("nouveau client : « Avec plaisir ! 😊 Tu veux te faire livrer ou passer récupérer ? », sans « Comme la dernière fois »", async () => {
    const { resultats } = await rejouer([{ client: "Je veux commander", script: sansIA }, { client: "Sur place", choix: "Sur place (MODE:sur_place)", script: sansIA }], {
      debut: DEBUT_25,
      deps,
      nomContact: null,
    });
    expect(resultats[0].avant).toHaveLength(0);
    expect(resultats[0].texte).toBe("Avec plaisir ! 😊 Tu veux te faire livrer, passer récupérer ou manger sur place ?");
    expect(resultats[1].interactif).toMatchObject({ type: "liste", items: [{ id: "P1" }, { id: "P2" }, { id: "P3" }] });
  });

  it("nouveau client, établissement sans sur place : « Tu veux te faire livrer ou passer récupérer ? »", async () => {
    const { resultats } = await rejouer([{ client: "Je veux commander", script: sansIA }], {
      debut: DEBUT_25,
      deps,
      nomContact: null,
      preparer: (bb) => {
        bb.table("restaurant_etablissements")[0].modes = ["a_emporter", "livraison"];
      },
    });
    expect(resultats[0].texte).toBe("Avec plaisir ! 😊 Tu veux te faire livrer ou passer récupérer ?");
    expect(resultats[0].interactif).toMatchObject({ type: "boutons", boutons: [{ id: "MODE:livraison", titre: "Livraison" }, { id: "MODE:a_emporter", titre: "À emporter" }] });
  });

  describe("règle de paiement selon le pays (29/12)", () => {
    it("France sans paiement en ligne : la livraison n'est pas proposée au client", async () => {
      const { resultats } = await rejouer([{ client: "Je veux commander", script: sansIA }], {
        debut: DEBUT_25,
        deps,
        nomContact: null,
        preparer: (bb) => {
          bb.table("restaurant_etablissements")[0].paiement = {};
        },
      });
      expect(resultats[0].texte).toBe("Avec plaisir ! 😊 Tu veux passer récupérer ou manger sur place ?");
      expect(JSON.stringify(resultats[0].interactif)).not.toContain("MODE:livraison");
    });

    it("France avec Stripe : livraison proposée et payée en ligne seulement (jamais à la livraison) ; retrait au choix", async () => {
      const { resultats } = await rejouer([{ client: "Je veux commander", script: sansIA }], {
        debut: DEBUT_25,
        deps,
        nomContact: null,
        preparer: (bb) => {
          const e = bb.table("restaurant_etablissements")[0];
          e.paiement = {};
          e.paiement_connecte = "stripe";
        },
      });
      expect(resultats[0].texte).toBe("Avec plaisir ! 😊 Tu veux te faire livrer, passer récupérer ou manger sur place ?");
      const r = lireReglages({ devise: "EUR", modes: ["livraison", "a_emporter", "sur_place"], paiement: {}, paiement_connecte: "stripe" });
      expect(paiementsPossibles("livraison", r.paiement, true)).toEqual(["en_ligne"]);
      expect(paiementsPossibles("a_emporter", r.paiement, true)).toEqual(["sur_place", "en_ligne"]);
      // Le restaurant active quand même le paiement à la livraison : proposé,
      // avec un avertissement dans Réglages → Paiement.
      expect(paiementsPossibles("livraison", { ...r.paiement, a_la_livraison: true, en_ligne: { ...r.paiement.en_ligne, livraison: "choix" } }, true)).toEqual(["livraison", "en_ligne"]);
    });

    it("France, exception de démonstration : paiement à la livraison gardé sans Stripe", () => {
      const r = lireReglages({ devise: "EUR", modes: ["livraison", "a_emporter"], paiement: { a_la_livraison: true, exception_livraison: true }, paiement_connecte: null });
      expect(modesProposes(r)).toEqual(["livraison", "a_emporter"]);
      expect(paiementsPossibles("livraison", r.paiement, false)).toEqual(["livraison"]);
      expect(livraisonSansPaiement(lireReglages({ devise: "EUR", modes: ["livraison"], paiement: {}, paiement_connecte: null }))).toBe(true);
    });

    it("Sénégal : paiement à la livraison proposé, plus le paiement en ligne si un fournisseur est connecté", () => {
      const sans = lireReglages({ devise: "XOF", modes: ["livraison", "a_emporter"], paiement: {}, paiement_connecte: null });
      expect(modesProposes(sans)).toEqual(["livraison", "a_emporter"]);
      expect(paiementsPossibles("livraison", sans.paiement, false)).toEqual(["livraison"]);
      const avec = lireReglages({ devise: "XOF", modes: ["livraison", "a_emporter"], paiement: {}, paiement_connecte: "paydunya" });
      expect(paiementsPossibles("livraison", avec.paiement, true)).toEqual(["livraison", "en_ligne"]);
    });

    it("récapitulatif : « Paiement en ligne », « Paiement au retrait », « Paiement à la livraison »", () => {
      const recap = (mode: "livraison" | "a_emporter", paiement: "en_ligne" | "sur_place" | "livraison") =>
        texteRecapitulatif(
          { ...panierVide(E), mode, paiement, adresse: mode === "livraison" ? { texte: "6 rue de la pomme", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: null, longitude: null, zone: "Zone 1" } : null, articles: [{ id: "a", type: "produit", ref_id: "x", nom: "Burger Royal", choix: [], prix_unitaire: 12, quantite: 1, options: [], remarque: null }] },
          { devise: "EUR", frais: 0, zoneOfferte: true, creneau: null, paiementTexte: null, maintenant: DEBUT, fuseau: "Europe/Paris" }
        );
      expect(recap("livraison", "en_ligne")).toContain("💳 Paiement en ligne");
      expect(recap("livraison", "en_ligne")).not.toContain("lien envoyé");
      expect(recap("a_emporter", "sur_place")).toContain("💳 Paiement au retrait");
      expect(recap("livraison", "livraison")).toContain("💳 Paiement à la livraison");
    });
  });

  it("« pareil que la dernière fois » : dernière commande refaite, même adresse, récapitulatif direct sans OpenAI", async () => {
    const { b, resultats } = await rejouer([{ client: "Pareil que la dernière fois stp", script: sansIA }], {
      debut: DEBUT_25,
      deps,
      memoire: { adresse: adresseMemoireDepuis(ADRESSE, DEBUT_25)! },
      preparer: ancienneLivraison,
    });
    expect(resultats[0].requetes).toHaveLength(0);
    const tout = [resultats[0].texte, ...resultats[0].avant.map((a) => a.texte)].join("\n");
    expect(tout).toContain("1 × Burger Royal : 12,50");
    expect(tout).toContain("📍 Livraison au 6 rue de la Pomme, 31000 Toulouse");
    expect(b.table("restaurant_paniers")[0]).toMatchObject({ mode: "livraison" });
  });

  it("vente après le récapitulatif sans aucune suggestion réglée : boisson reconnue par son nom (menu d'une seule catégorie), sinon dessert", async () => {
    const sansSuggestion = (bb: BaseMemoire) => {
      bb.table("restaurant_etablissements")[0].experience = { ventes: { mode: "apres", suggestion_generale: null } };
      for (const c of bb.table("restaurant_categories")) c.nom = "Burger";
    };
    const boisson = await rejouer([{ client: "Je veux commander", script: sansIA }, { client: "À emporter", choix: "À emporter (MODE:a_emporter)", script: sansIA }, finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 1 }])], {
      debut: DEBUT_25,
      deps,
      preparer: sansSuggestion,
    });
    expect(boisson.resultats[2].texte).toContain("Une boisson avec ça ? Coca-cola (2,50\u00a0€)");
    const dessert = await rejouer([{ client: "Je veux commander", script: sansIA }, { client: "À emporter", choix: "À emporter (MODE:a_emporter)", script: sansIA }, finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 1 }, { ref: "P3", nom: "Coca-cola", prix: 2.5, quantite: 1 }])], {
      debut: DEBUT_25,
      deps,
      preparer: sansSuggestion,
    });
    expect(dessert.resultats[2].texte).toContain("Une petite douceur pour finir ? Tiramisu");
  });

  it("nouvelle adresse : mode, adresse, carte de confirmation, conditions avec le menu, puis le récapitulatif sans autre question", async () => {
    const { b, resultats } = await rejouer(
      [
        { client: "Bonjour je veux commander", script: sansIA },
        { client: "Livraison", choix: "Livraison (MODE:livraison)", script: sansIA },
        { client: "8 rue des Lilas 31000 Toulouse", script: sansIA },
        { client: "C'est bien ça", choix: "C'est bien ça (ADRESSE_OK)", script: sansIA },
        finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 1 }]),
      ],
      { debut: DEBUT_25, deps }
    );
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    const [debut, mode, adresse, ok, fin] = resultats;
    expect(debut.texte).toBe("Avec plaisir Mohamed ! 😊 Tu veux te faire livrer, passer récupérer ou manger sur place ?");
    expect(mode.texte).toBe("Quelle est ton adresse de livraison complète, avec le code postal ?");
    expect(adresse.texte).toBe("Voici ton adresse sur la carte : 8 Rue des Lilas 31000 Toulouse. C'est bien ça ?");
    expect(adresse.localisation).not.toBeNull();
    expect(ok.texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(ok.interactif).toMatchObject({ type: "liste" });
    // Aucune suggestion possible (un seul plat restant hors panier : pas
    // de vente) ou vente après le récapitulatif : le récapitulatif est là.
    expect(fin.avant).toHaveLength(0);
    expect(fin.texte).toMatch(/^Très bon choix ! 😋\n\n\*Ta commande\*/);
    expect(fin.texte).toContain("📍 Livraison au 8 rue des Lilas, 31000 Toulouse\n🕒 Livraison offerte, compte 50 à 70 min");
    expect(b.table("restaurant_paniers")[0]).toMatchObject({ mode: "livraison" });
  });

  it("à emporter : conditions de retrait en fourchette, récapitulatif « Retrait prévu entre… »", async () => {
    const { resultats } = await rejouer(
      [{ client: "Je veux commander", script: sansIA }, { client: "À emporter", choix: "À emporter (MODE:a_emporter)", script: sansIA }, finFlow([{ ref: "P3", nom: "Coca-cola", prix: 2.5, quantite: 2 }])],
      { debut: DEBUT_25, deps, preparer: (bb) => (bb.table("restaurant_etablissements")[0].experience = { ventes: { mode: "aucune", suggestion_generale: null } }) }
    );
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    expect(resultats[1].texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(resultats[2].avant).toHaveLength(0);
    expect(resultats[2].texte).toMatch(/🛍️ À emporter[^\n]*\n🕒 Prête dans 20 min\n/);
    // Ventes additionnelles « Aucune » : pas de proposition ; « Valider ma
    // commande » du menu vaut confirmation, la commande part tout de suite.
    expect(resultats[2].texte).toMatch(/C'est parti, ta commande #\d+ est transmise en cuisine 👨‍🍳$/);
    expect(resultats[2].interactif).toBeNull();
  });

  it("sur place avec le QR d'une table : table et conditions tout de suite, sans question de mode", async () => {
    const { b, resultats } = await rejouer([{ client: "Bonjour, je suis à la table 4 (Restaurant test Akilai)", script: sansIA }, finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 1 }])], {
      debut: DEBUT_25,
      deps,
      preparer: (bb) => {
        bb.inserer("restaurant_tables", { id: crypto.randomUUID(), gestionnaire_id: G, etablissement_id: E, nom: "4", position: 0, active: true });
        bb.table("restaurant_etablissements")[0].experience = { ventes: { mode: "aucune", suggestion_generale: null } };
      },
    });
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    expect(resultats[0].texte).toBe("Avec plaisir Mohamed ! 😊 Table 4, c'est noté. Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(resultats[0].interactif).toMatchObject({ type: "liste" });
    expect(b.table("restaurant_paniers")[0]).toMatchObject({ mode: "sur_place", table_nom: "4" });
    expect(resultats[1].texte).toContain("🍽️ Sur place, table 4\n🕒 Servie dans 20 min");
  });

  it("plusieurs établissements sur le numéro : restaurant choisi, une seule question, le nom n'apparaît que pour situer le restaurant", async () => {
    const E2 = "00000000-0000-4000-8000-00000000e002";
    const { b, resultats } = await rejouer(
      [
        { client: "Capitole", choix: `Capitole (ETAB:${E2})`, script: sansIA },
        { client: "À emporter", choix: "À emporter (MODE:a_emporter)", script: sansIA },
        finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 1 }]),
      ],
      {
        debut: DEBUT_25,
        deps,
        preparer: (bb) => {
          const e1 = bb.table("restaurant_etablissements")[0];
          bb.inserer("restaurant_etablissements", { ...e1, id: E2, nom: "Capitole", position: 1 });
          for (const c of [...bb.table("restaurant_categories")]) bb.inserer("restaurant_categories", { ...c, id: "00000000-0000-4000-8000-00000000c002", etablissement_id: E2 });
          for (const p of [...bb.table("restaurant_produits")]) bb.inserer("restaurant_produits", { ...p, id: String(p.id).replace(/a(\d)$/, "b$1"), etablissement_id: E2, categorie_id: "00000000-0000-4000-8000-00000000c002" });
        },
      }
    );
    for (const r of resultats) expect(r.requetes).toHaveLength(0);
    const [choix, emporter, fin] = resultats;
    expect(b.table("restaurant_paniers")[0]).toMatchObject({ etablissement_id: E2 });
    expect(choix.texte).toBe("C'est noté ! 😊 Tu veux te faire livrer, passer récupérer ou manger sur place ?");
    // Restaurant choisi par le client dans la liste : il n'est plus redit (test réel du 29/12, #001).
    expect(emporter.texte).toBe("Parfait ! Choisis tes plats dans le menu, ou écris-moi ta commande 👇");
    expect(fin.texte).toMatch(/^Très bon choix ! 😋\n\n\*Ta commande\* · Capitole\n/);
    expect(fin.texte).not.toMatch(/préparée par/);
  });

  it("vente « Dans le menu » : groupe « Un petit extra ? » avec les suggestions du plat, aucune relance après le récapitulatif", async () => {
    const { resultats } = await rejouer([{ client: "Je veux commander", script: sansIA }, { client: "À emporter", choix: "À emporter (MODE:a_emporter)", script: sansIA }, finFlow([{ ref: "P2", nom: "Burger Royal", prix: 12.5, quantite: 1 }])], {
      debut: DEBUT_25,
      deps,
      preparer: (bb) => {
        bb.table("restaurant_produits").find((p) => p.nom === "Burger Royal")!.suggestions = [COCA, TIRAMISU];
        bb.table("restaurant_etablissements")[0].experience = { ventes: { mode: "menu", suggestion_generale: null } };
      },
    });
    const menu = resultats[0].ctx!.menu;
    const ventes = { mode: "menu" as const, suggestion_generale: null };
    expect(extrasPour(menu, "P2", ventes).map((p) => p.nom)).toEqual(["Coca-cola", "Tiramisu"]);
    expect(ajoutDirect(menu, "P2", ventes)).toBe(false);
    expect(extrasPour(menu, "P2", { mode: "apres", suggestion_generale: null })).toEqual([]);
    // Pas de proposition après le récapitulatif en mode « Dans le menu ».
    expect(resultats[2].texte).toMatch(/^Très bon choix ! 😋\n\n\*Ta commande\*/);
    expect(resultats[2].texte).not.toContain("Je lance ta commande ?");
    expect(resultats[2].interactif).toBeNull();
  });
});

// Test réel du 31/12 à 15:29 : #013 (30,10 €) enregistrée et pas payée, « Je
// veux rajouter des articles » recommençait une commande neuve (question du
// mode, menu vide) et la relance de la #013 tombait au milieu : deux commandes.
describe("rejeu du 31 décembre à 15:29 : rajouter des articles à une commande pas encore payée", () => {
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY ?? randomBytes(32).toString("base64");
  const MIDI = new Date("2026-12-31T12:00:00Z");
  const sansIA: Script = () => {
    throw new Error("OpenAI ne doit pas être appelé");
  };
  // Stripe simulé : une session par lien, payée ou expirée à la demande.
  function stripe() {
    const sessions: { id: string; montant: number; etat: "open" | "expired" | "complete" }[] = [];
    let rembourses = 0;
    const fetch = (async (url: string, init?: RequestInit) => {
      const chemin = String(url).replace("https://api.stripe.com/v1", "");
      const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
      if (chemin === "/refunds") return json({ id: `re_${++rembourses}` });
      if (chemin === "/checkout/sessions" && init?.method === "POST") {
        const c = new URLSearchParams(String(init.body));
        const id = `cs_test_${sessions.length + 1}`;
        sessions.push({ id, montant: Number([...c].find(([k]) => k.endsWith("[unit_amount]"))?.[1]), etat: "open" });
        return json({ id, url: `https://checkout.stripe.com/c/pay/${id}` });
      }
      const x = sessions.find((y) => chemin.includes(y.id))!;
      if (chemin.endsWith("/expire")) x.etat = "expired";
      return json({ id: x.id, status: x.etat, payment_status: x.etat === "complete" ? "paid" : "unpaid", amount_total: x.montant, currency: "eur", payment_intent: x.etat === "complete" ? { id: "pi_1", payment_method: { type: "card", card: {} } } : null });
    }) as unknown as typeof globalThis.fetch;
    return { sessions, fetch, rembourses: () => rembourses };
  }
  const envoyes: string[] = [];
  const envoi = (s: ReturnType<typeof stripe>, maintenant: Date) =>
    ({ fournisseurs: { fetch: s.fetch }, paiements: { fetch: s.fetch }, maintenant: () => maintenant, envoyer: async (_c: unknown, p: { corps?: string; contentVariables?: Record<string, string> }) => (envoyes.push(p.corps ?? p.contentVariables?.["1"] ?? ""), { sid: `SM${envoyes.length}`, status: "queued" }), creerContenu: async () => "HX", notifierEquipe: async () => ({ envoyes: 0 }) }) as never;

  async function commande013(o: { surPlace?: boolean } = {}) {
    envoyes.length = 0;
    const s = stripe();
    const creer: typeof creerCommande = async (c, e, d) => {
      const r = await creerCommande(c, e, { ...d, maintenant: () => new Date(MIDI.getTime() + 60_000), fournisseurs: { fetch: s.fetch }, notifierEquipe: (async () => ({ envoyes: 0 })) as never });
      // Valeurs par défaut des colonnes en base.
      for (const l of b.table("restaurant_commandes")) l.paiement_statut ??= "a_payer";
      for (const l of b.table("restaurant_paiements")) l.statut ??= "en_attente";
      return r;
    };
    const b = base();
    const e = b.table("restaurant_etablissements")[0];
    if (!o.surPlace) {
      e.paiement = { sur_place: true, a_la_livraison: false, en_ligne: { sur_place: "obligatoire", a_emporter: "obligatoire", livraison: "obligatoire" } };
      e.paiement_connecte = "stripe";
      b.inserer("restaurant_comptes_paiement", { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", gestionnaire_id: G, etablissement_id: E, fournisseur: "stripe", mode_test: true, cles_chiffrees: chiffrerCleApi(JSON.stringify({ cle: "rk_test_x", webhook_secret: "whsec" })), cle_apercu: "rk_test_…", notification: "webhook" });
    }
    b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO, dernier_entrant_le: MIDI.toISOString(), statut: "ouvert", ia_active: true });
    b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Mohamed", telephone: "+33600000001" });
    b.inserer("channel_accounts", { id: NUMERO, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33600000000", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
    const dire = async (tours: Tour[], minutes: number) => {
      const r = await rejouer(tours, { base: b, debut: new Date(MIDI.getTime() + minutes * 60_000), deps: { creer, fournisseurs: { fetch: s.fetch } } });
      for (const l of b.table("restaurant_commandes")) l.created_at = MIDI.toISOString();
      for (const l of b.table("restaurant_paiements")) l.created_at = l.expire_le ? new Date(Date.parse(String(l.expire_le)) - 30 * 60_000).toISOString() : l.created_at;
      return r.resultats;
    };
    const mode = o.surPlace ? { client: "Sur place", choix: "Sur place (MODE:sur_place)" } : { client: "À emporter", choix: "À emporter (MODE:a_emporter)" };
    await dire(
      [
        { client: "Je veux commander", script: sansIA },
        { ...mode, script: sansIA },
        { client: "Burger Royal", choix: "Burger Royal (P2)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
      ],
      0
    );
    return { b, s, dire, cmd: () => b.table("restaurant_commandes")[0] };
  }

  it("la commande est rouverte avec ses articles, sans question ; même numéro, nouveau total, ancien lien annulé, aucune relance au milieu", async () => {
    const { b, s, dire, cmd } = await commande013();
    expect(cmd()).toMatchObject({ numero: 1, statut: "attente_paiement", total: 12.5 });
    const [ouvert] = await dire([{ client: "Je veux rajouter des articles", script: sansIA }], 10);
    expect(ouvert.texte).toBe("Bien sûr ! 😊 Je rouvre ta commande #001 (1 plat). Ajoute ce que tu veux dans le menu 👇");
    expect(ouvert.interactif).toMatchObject({ type: "liste" });
    expect(b.table("restaurant_paniers").find((p) => p.statut === "actif")).toMatchObject({ mode: "a_emporter", paiement: "en_ligne", commande_reprise_id: cmd().id, articles: [{ nom: "Burger Royal", quantite: 1 }] });
    // La relance de paiement et l'expiration du lien attendent la fin des ajouts.
    await traiterPaiementsEnAttente(b.client(), envoi(s, new Date(MIDI.getTime() + 25 * 60_000)));
    expect(envoyes).toEqual([]);
    const r = await dire(
      [
        { client: "Coca-cola", choix: "Coca-cola (P3)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
      ],
      26
    );
    expect(r[1].texte.replace(/[\u00a0\u202f]/g, " ")).toMatch(/1 × Burger Royal[^]*1 × Coca-cola[^]*🛍️ À emporter[^]*\*Total 15,00 €\*|Total[^]*15,00 €/);
    expect(r[1].texte).toMatch(/Ta commande #001 est à jour\. Je la lance en cuisine dès que tu l'as payée avec ce nouveau lien\.$/);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(cmd()).toMatchObject({ numero: 1, statut: "attente_paiement", total: 15 });
    expect(b.table("restaurant_paiements").map((p) => [p.statut, p.montant])).toEqual([["annulee", 12.5], ["en_attente", 15]]);
    expect(s.sessions).toEqual([{ id: "cs_test_1", montant: 1250, etat: "expired" }, { id: "cs_test_2", montant: 1500, etat: "open" }]);
    // Nouveau lien payé : une seule commande en cuisine.
    s.sessions[1].etat = "complete";
    await traiterPaiementsEnAttente(b.client(), envoi(s, new Date(MIDI.getTime() + 40 * 60_000)));
    expect(cmd()).toMatchObject({ statut: "nouvelle", paiement_statut: "payee", total: 15 });
    // Payée : règle des ajouts après confirmation.
    const [trop, oui] = await dire([{ client: "J'ai oublié des boissons", script: sansIA }, { client: "Oui", script: sansIA }], 41);
    expect(trop.texte).toBe("Ta commande #001 est déjà payée, je ne peux plus la modifier. Tu veux passer une nouvelle commande ?");
    expect(trop.interactif).toMatchObject({ boutons: [{ id: "NOUVELLE_COMMANDE", titre: "Nouvelle commande" }] });
    expect(oui.texte).toMatch(/^Avec plaisir/);
    const [nomme] = await dire([{ client: "Rajoute un Tiramisu", script: sansIA }], 43);
    expect(nomme.interactif).toMatchObject({ boutons: [{ id: "NOUVELLE_AVEC:P1" }] });
  });

  it("menu WhatsApp : « Valider ma commande » met à jour la commande", async () => {
    const { b, dire, cmd } = await commande013();
    await dire([{ client: "je veux compléter ma commande", script: sansIA }], 5);
    const p = b.table("restaurant_paniers").find((x) => x.statut === "actif")!;
    p.articles = [...(p.articles as object[]), { id: "l9", type: "produit", ref_id: "00000000-0000-4000-8000-0000000000a1", nom: "Tiramisu", prix_unitaire: 5, quantite: 1, options: [], choix: [], remarque: null }];
    const [r] = await dire([{ client: "(commande enregistrée depuis le menu WhatsApp)", metadonnees: { flow_fin: true }, script: sansIA }], 6);
    expect(r.texte).toMatch(/Ta commande #001 est à jour/);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(cmd()).toMatchObject({ total: 17.5 });
  });

  it("plat nommé (« ajoute aussi un coca ») : ajouté au panier de la commande, sans l'IA", async () => {
    const { b, dire } = await commande013();
    const [r] = await dire([{ client: "ajoute aussi un coca", script: sansIA }], 5);
    expect(r.texte).toBe("Coca-cola : c'est ajouté à ton panier. Tu veux autre chose ?");
    const p = b.table("restaurant_paniers").filter((x) => x.statut === "actif") as { articles: { nom: string }[] }[];
    expect(p).toHaveLength(1);
    expect(p[0].articles.map((a) => a.nom)).toEqual(["Burger Royal", "Coca-cola"]);
  });

  it("« Je voudrai rajouter un article » (31/12 à 19:10) ouvre le menu avec le panier de la commande, sans l'IA", async () => {
    for (const client of ["Je voudrai rajouter un article", "je voudrais rajouté 1 article svp", "JE VEUX RAJOUTER UN PLAT"]) {
      const { b, dire, cmd } = await commande013();
      const [r] = await dire([{ client, script: sansIA }], 5);
      expect(r.texte, client).toBe("Bien sûr ! 😊 Je rouvre ta commande #001 (1 plat). Ajoute ce que tu veux dans le menu 👇");
      expect(b.table("restaurant_paniers").find((p) => p.statut === "actif")).toMatchObject({ commande_reprise_id: cmd().id, articles: [{ nom: "Burger Royal" }] });
    }
  });

  // Test réel du 31/12 à 19:30 (#016), vocal transcrit : « pardon » faisait
  // partir la demande à l'IA, qui répondait qu'un ajout est impossible.
  it("mots autour de la demande : le plat est ajouté à la commande, sans l'IA", async () => {
    for (const client of [
      "Pardon, je voudrais aussi rajouter un coca.",
      "Je voudrais rajouter un coca encore en plus",
      "Je voudrais rajouter un coca encore en plus.",
      "Finalement, et aussi un coca !",
      "ah pardon excuse moi, tu peux rajouter un coca finalement ?",
      "Euh… attends, rajoute-moi un coca stp",
      "Ah non, rajoute un coca",
      "J'ai changé d'avis, je voudrais ajouter un coca avec ça",
      "Et du coup un coca en plus, merci.",
      "un coca",
    ]) {
      const { b, dire, cmd } = await commande013();
      const [r] = await dire([{ client, script: sansIA }], 5);
      expect(r.texte, client).toBe("Coca-cola : c'est ajouté à ton panier. Tu veux autre chose ?");
      expect(b.table("restaurant_paniers").find((p) => p.statut === "actif"), client).toMatchObject({ commande_reprise_id: cmd().id, articles: [{ nom: "Burger Royal", quantite: 1 }, { nom: "Coca-cola", quantite: 1 }] });
    }
  });

  const REFUS = "Je ne peux pas ajouter de nouveau plat à cette commande, je te recommande de faire une nouvelle commande. Veux-tu que je la prépare pour toi ?";
  it("partie à l'IA : elle sait que l'ajout est possible ; son refus n'est jamais envoyé, l'outil complète la commande", async () => {
    for (const client of ["Pardon, je voudrais aussi rajouter un coca bien frais.", "Dis, mon ami prendrait volontiers un coca bien frais"]) {
      const { b, dire, cmd } = await commande013();
      const [r] = await dire(
        [
          {
            client,
            script: (req, n) => {
              expect(String(req.messages[0].content)).toMatch(/#001[^\n]*ni (payée ni )?acceptée[^\n]*Ne dis jamais qu'un ajout est impossible/);
              if (n === 0) return texteIA(REFUS);
              expect(String(req.messages.at(-1)!.content)).toMatch(/c'est FAUX/);
              return appelIA("gerer_panier", { action: "ajouter", articles: [{ ref: "P3", quantite: 1 }] });
            },
          },
        ],
        5
      );
      expect(r.texte, client).toMatch(/1 × Burger Royal[^]*1 × Coca-cola/);
      expect(b.table("restaurant_paniers").filter((p) => p.statut === "actif")).toMatchObject([{ commande_reprise_id: cmd().id }]);
    }
  });

  it("l'IA refuse deux fois : le serveur fait confirmer le plat, ou rouvre la commande avec le menu", async () => {
    const x = await commande013();
    const [r, oui] = await x.dire([{ client: "Dis, mon ami prendrait volontiers un coca bien frais", script: () => texteIA(REFUS) }, { client: "oui", script: sansIA }], 5);
    expect(r.texte).toBe("Tu veux dire Coca-cola ?");
    expect(oui.texte).toMatch(/^Coca-cola : c'est ajouté/);
    const y = await commande013();
    const [m] = await y.dire([{ client: "mon ami a encore un petit creux", script: () => texteIA(REFUS) }], 5);
    expect(m.texte).toBe("Bien sûr ! 😊 Je rouvre ta commande #001 (1 plat). Ajoute ce que tu veux dans le menu 👇");
  });

  it("refus d'ajout reconnu dans la réponse de l'IA ; plat absent ou épuisé : réponse gardée", () => {
    for (const t of [REFUS, "Désolé, il n'est plus possible de modifier ta commande.", "Impossible de rajouter un plat maintenant.", "Il faut passer une nouvelle commande.", "Ajouter un article à ta commande est impossible.", "I can't add that to your order."]) expect(refuseAjout(t), t).toBe(true);
    for (const t of ["Je n'ai pas de kebab.", "Je ne peux pas ajouter les Chicken Wings, ils sont en rupture.", "Je ne peux pas te dire l'heure exacte de ta commande.", "Quel plat veux-tu ajouter ?", "Ce plat n'est pas au menu."]) expect(refuseAjout(t), t).toBe(false);
  });

  it("nouvelle commande demandée clairement : la commande en attente n'est pas complétée", async () => {
    const { b, dire } = await commande013();
    await dire([{ client: "Je veux passer une nouvelle commande avec un coca", script: () => texteIA("D'accord.") }], 5);
    expect(b.table("restaurant_paniers").filter((p) => p.statut === "actif" && p.commande_reprise_id)).toHaveLength(0);
  });

  it("message plus long : l'IA l'ajoute au panier de la commande", async () => {
    const { dire } = await commande013();
    const [r] = await dire([{ client: "ajoute aussi un coca bien frais", script: (req, n) => (n === 0 ? (expect(String(req.messages[0].content)).toContain("Le client complète sa commande #001"), appelIA("gerer_panier", { action: "ajouter", articles: [{ ref: "P3", quantite: 1 }] })) : texteIA("C'est ajouté !")) }], 5);
    expect(r.texte).toMatch(/1 × Burger Royal[^]*1 × Coca-cola/);
  });

  it("payée sur l'ancien lien à la validation : seuls les ajouts font une nouvelle commande", async () => {
    const { b, s, dire, cmd } = await commande013();
    await dire([{ client: "Je veux rajouter des articles", script: sansIA }, { client: "Coca-cola", choix: "Coca-cola (P3)", script: sansIA }], 5);
    s.sessions[0].etat = "complete";
    const [r] = await dire([{ client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA }], 7);
    expect(r.texte).toMatch(/^Ta commande #001 est déjà payée : je mets tes ajouts dans une nouvelle commande\.\n\n/);
    expect(r.texte).toContain("1 × Coca-cola");
    expect(r.texte).not.toContain("Burger Royal");
    expect(cmd()).toMatchObject({ statut: "nouvelle", paiement_statut: "payee", total: 12.5 });
    expect(b.table("restaurant_commandes")).toHaveLength(1);
  });

  it("ajout abandonné : l'ancien lien reste valable et la relance part", async () => {
    const { b, s, dire, cmd } = await commande013();
    await dire([{ client: "Je veux rajouter des articles", script: sansIA }], 2);
    await traiterPaiementsEnAttente(b.client(), envoi(s, new Date(MIDI.getTime() + 24 * 60_000)));
    expect(envoyes).toHaveLength(1);
    expect(envoyes[0].replace(/[\u00a0\u202f]/g, " ")).toMatch(/^Ta commande #001 \(12,50 €\) n'est pas encore payée/);
    expect(cmd()).toMatchObject({ statut: "attente_paiement", total: 12.5 });
  });

  it("commande réglée sur place, pas encore acceptée : complétée aussi, l'équipe est prévenue ; « annule » arrête tout", async () => {
    const { b, dire, cmd } = await commande013({ surPlace: true });
    expect(cmd()).toMatchObject({ statut: "nouvelle", total: 12.5 });
    const r = await dire(
      [
        { client: "Je veux rajouter des articles", script: sansIA },
        { client: "Coca-cola", choix: "Coca-cola (P3)", script: sansIA },
        { client: "Valider la commande", choix: "Valider la commande (VALIDER)", script: sansIA },
      ],
      1
    );
    expect(r[2].texte).toMatch(/Ta commande #001 est à jour\. Je te confirme très vite\.$/);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(cmd()).toMatchObject({ statut: "nouvelle", total: 15 });
    expect(b.table("notifications").filter((n) => n.type === "commande_modifiee")).toHaveLength(1);
    // Commande en ligne : « annule » pendant l'ajout annule la commande et le panier.
    const x = await commande013();
    await x.dire([{ client: "Je veux rajouter des articles", script: sansIA }], 2);
    const [a] = await x.dire([{ client: "annule", script: sansIA }], 3);
    expect(a.texte).toMatch(/^Pas de souci, ta commande n'est pas payée/);
    expect(x.cmd()).toMatchObject({ statut: "annulee" });
    expect(x.b.table("restaurant_paniers").filter((p) => p.statut === "actif")).toHaveLength(0);
  });

  it("demandes d'ajout reconnues", () => {
    for (const t of ["Je veux rajouter des articles", "ajoute aussi un coca", "J'ai oublié les boissons", "je peux ajouter un truc ?", "encore une frite stp", "je veux modifier ma commande", "Rajoutez des frites", "Pardon, je voudrais aussi rajouter un cheeseburger.", "Finalement un tiramisu en plus"]) expect(demandeAjout(t), t).toBe(true);
    for (const t of ["Je veux passer une nouvelle commande", "j'ai oublié de donner le code de la porte", "ajoute mon adresse", "j'ai oublié de payer", "merci", "où en est ma commande ?", "encore une heure ?", "annule ma commande"]) expect(demandeAjout(t), t).toBe(false);
    expect([motsAjoutes("Je veux rajouter des articles"), motsAjoutes("ajoute aussi un coca")]).toEqual([[], ["coca"]]);
  });
});
