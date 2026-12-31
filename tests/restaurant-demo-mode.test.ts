import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BaseMemoire } from "./base-memoire";
import { G, NUMERO_DEMO, idEtablissement, remplirDemo } from "./demo-burger";
import { creerCommande, enregistrerReglagesCommande, etablissementsCommande, evaluerCreneaux, traiterTachesRestaurant, type DependancesCreation } from "@/lib/restaurant/commandes";
import { appliquerPaiementConfirme, COLONNES_PAIEMENT, lirePaiement } from "@/lib/restaurant/paiements/suivi-paiements";
import { lirePageCheckout } from "@/lib/restaurant/paiements/checkout";
import { accepterDemo, avancerCommandesDemo, compterMessageDemo, ErreurPaiementDemo, payerDemo, planifierAcceptationDemo, purgerDemo } from "@/lib/restaurant/demo";
import {
  ANNONCE_DEMO,
  decisionLimiteDemo,
  jourDemo,
  MESSAGE_LIMITE_DEMO,
  prochaineEtapeDemo,
  REGLAGES_DEMO_DEFAUT,
  validerReglagesDemo,
} from "@/lib/restaurant/demo-commun";
import { menuDisponible } from "@/lib/restaurant/menu";
import { etatCommande } from "@/lib/restaurant/menu-commun";
import { messageSuivi, type ArticlePanier, type Commande } from "@/lib/restaurant/commandes-commun";
import { repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import type { Conversation } from "@/lib/canaux/conversations";

// Restaurant de démonstration (migration 081) : la commande va au bout sans
// personne ; pour tous les autres établissements, le restaurant accepte ou
// refuse (comportement inchangé).

const TOULOUSE = idEtablissement("toulouse");
const PARIS = idEtablissement("paris");
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TEL = "+33600000002";
// Mercredi 30 décembre 2026, 12 h à Paris.
const MIDI = new Date("2026-12-30T11:00:00Z");

const ARTICLES = [
  { id: "l1", type: "produit", ref_id: "x", nom: "Classic Burger", prix_unitaire: 8.9, quantite: 1, options: [], choix: [], remarque: null },
  { id: "l2", type: "produit", ref_id: "z", nom: "Cola", prix_unitaire: 2.5, quantite: 1, options: [], choix: [], remarque: null },
] as unknown as ArticlePanier[];

// Toute requête réseau (Stripe, HubRise, Uber, Stuart, Twilio…) est notée :
// la démonstration ne doit en faire aucune.
let appelsReseau: string[] = [];
const fetchOriginal = globalThis.fetch;
beforeEach(() => {
  appelsReseau = [];
  globalThis.fetch = (async (url: RequestInfo | URL) => {
    appelsReseau.push(String(url));
    throw new Error("Appel réseau interdit dans ce test");
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

function rpcCompteurs(): Record<string, (args: Record<string, unknown>, b: BaseMemoire) => { data?: unknown }> {
  return {
    restaurant_numero_commande: () => ({ data: 1 }),
    demo_compter_message: (a, b) => {
      let l = b.table("demo_compteurs").find((x) => x.jour === a.p_jour && x.telephone === a.p_telephone);
      if (!l) l = b.inserer("demo_compteurs", { jour: a.p_jour, telephone: a.p_telephone, messages: 0, commandes: 0, limite_annoncee_le: null });
      l.messages = Number(l.messages) + 1;
      const duJour = b.table("demo_compteurs").filter((x) => x.jour === a.p_jour);
      return { data: [{ ...l, messages_jour: duJour.reduce((s, x) => s + Number(x.messages), 0), commandes_jour: duJour.reduce((s, x) => s + Number(x.commandes), 0) }] };
    },
    demo_compter_commande: (a, b) => {
      let l = b.table("demo_compteurs").find((x) => x.jour === a.p_jour && x.telephone === a.p_telephone);
      if (!l) l = b.inserer("demo_compteurs", { jour: a.p_jour, telephone: a.p_telephone, messages: 0, commandes: 0, limite_annoncee_le: null });
      l.commandes = Number(l.commandes) + 1;
      return { data: l.commandes };
    },
  };
}

function base(opts: { demo?: boolean; ton?: "tutoiement" | "vouvoiement"; livreurs?: boolean } = {}) {
  const b = new BaseMemoire({}, rpcCompteurs());
  remplirDemo(b, { paiement: { sur_place: true, a_la_livraison: false, lien_actif: false, lien_texte: null, delai_lien_minutes: 30, rappel_minutes: 10, en_ligne: { livraison: "obligatoire", a_emporter: "choix", sur_place: "choix" } }, paiementConnecte: "stripe" });
  for (const e of b.table("restaurant_etablissements")) {
    // Ce que fait le déclencheur de la migration 081 : vouvoiement forcé.
    if (e.id === TOULOUSE && opts.demo) {
      e.demonstration = true;
      (e.experience as Record<string, unknown>).ton = "vouvoiement";
    } else e.demonstration = false;
    if (opts.ton && e.id !== TOULOUSE) (e.experience as Record<string, unknown>).ton = opts.ton;
    // Un livreur avec accord : la démonstration ne doit jamais lui écrire.
    if (opts.livreurs) (e.livraison as Record<string, unknown>).livreurs = [{ nom: "Moussa", telephone: "+33611111111", accord: true }];
    e.acceptation_auto_payees = false;
  }
  b.inserer("channel_accounts", { id: NUMERO_DEMO, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33659888191", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa Diallo", telephone: TEL });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO_DEMO, dernier_entrant_le: MIDI.toISOString(), dernier_message_le: MIDI.toISOString(), statut: "ouvert", ia_active: true });
  b.inserer("demo_reglages", { id: true, ...REGLAGES_DEMO_DEFAUT });
  return b;
}

function dependances() {
  const envoyes: string[] = [];
  const annonces: unknown[] = [];
  const envoyer = vi.fn(async (_c: unknown, p: { corps?: string; contentVariables?: Record<string, string> }) => (envoyes.push(p.corps ?? p.contentVariables?.["1"] ?? ""), { sid: `SM${envoyes.length}` }));
  const creerContenu = vi.fn(async () => "HXdemo");
  const notifierEquipe = vi.fn(async (_s: unknown, x: unknown) => (annonces.push(x), { envoyes: 0, raison: null }));
  const preparerLien = vi.fn(async () => {
    throw new Error("Aucun fournisseur de paiement ne doit être appelé");
  });
  const envoyerCourse = vi.fn(async () => ({ sid: "SMlivreur" }));
  return { envoyes, annonces, envoyer, creerContenu, notifierEquipe, preparerLien, envoyerCourse };
}

async function commander(b: BaseMemoire, etablissementId: string, paiement: "en_ligne" | "sur_place", deps: DependancesCreation) {
  const e = (await etablissementsCommande(b.client(), G)).find((x) => x.id === etablissementId)!;
  const c = await creerCommande(
    b.client(),
    {
      gestionnaireId: G,
      etablissement: e,
      conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT },
      contact: { nom: "Awa Diallo", telephone: TEL },
      articles: ARTICLES,
      mode: "livraison",
      table_nom: null,
      creneau: null,
      adresse: { texte: "5 rue du Taur", quartier: null, code_postal: "31000", ville: "Toulouse", latitude: 43.6053, longitude: 1.4417, zone: "Centre (2 km)" },
      paiement,
      nom_client: "Awa",
      remarque: null,
      frais: 1.9,
    },
    deps
  );
  // Valeurs par défaut des colonnes en base (la base mémoire n'en a pas).
  const ligne = b.table("restaurant_commandes").find((x) => x.id === c.id)!;
  ligne.created_at = (deps.maintenant?.() ?? MIDI).toISOString();
  ligne.paiement_statut ??= "a_payer";
  return c;
}

const apres = (minutes: number) => new Date(MIDI.getTime() + minutes * 60_000);

describe("établissement normal : le restaurant accepte toujours", () => {
  it("commande à payer sur place : reste « nouvelle », jamais acceptée automatiquement", async () => {
    const b = base({ demo: false });
    const d = dependances();
    const c = await commander(b, TOULOUSE, "sur_place", { notifierEquipe: d.notifierEquipe as never, maintenant: () => MIDI, planifier: (t) => void t() });
    expect(c.statut).toBe("nouvelle");
    expect(c.demonstration).toBe(false);
    for (const m of [0.2, 1, 3, 5]) await traiterTachesRestaurant(b.client(), { maintenant: () => apres(m), envoyer: d.envoyer as never, creerContenu: d.creerContenu } as never);
    expect(b.table("restaurant_commandes")[0].statut).toBe("nouvelle");
    expect(b.table("restaurant_commandes")[0].acceptee_le ?? null).toBeNull();
    // L'équipe est prévenue comme d'habitude.
    expect(d.annonces).toHaveLength(1);
  });

  it("commande payée en ligne (acceptation automatique désactivée, réglage par défaut) : « nouvelle » en attente d'acceptation ; le paiement simulé est refusé", async () => {
    const b = base({ demo: false });
    const d = dependances();
    const lienFactice = (async () => ({
      referenceExterne: "cs_test_normal",
      url: "https://checkout.stripe.com/c/pay/cs_test_normal",
      lienTableau: null,
      compte: { id: "compte1", gestionnaire_id: G, etablissement_id: TOULOUSE, fournisseur: "stripe", mode_test: true, cles: {}, notification: "webhook" },
      expireLe: apres(30),
      code: "AbCdEfGhIjKl",
      urlClient: "https://app.akilai.sn/c/AbCdEfGhIjKl",
      interface: "heberge",
      clientSecret: null,
    })) as never;
    const c = await commander(b, TOULOUSE, "en_ligne", { preparerLien: lienFactice, notifierEquipe: d.notifierEquipe as never, maintenant: () => MIDI });
    expect(c.statut).toBe("attente_paiement");
    b.table("restaurant_paiements")[0].statut = "en_attente";

    // Appel direct à la route du paiement simulé : refusé, commande non payée.
    await expect(payerDemo(b.client(), "AbCdEfGhIjKl", { maintenant: () => apres(1) })).rejects.toMatchObject({ status: 403 });
    await expect(payerDemo(b.client(), "AbCdEfGhIjKl")).rejects.toBeInstanceOf(ErreurPaiementDemo);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "attente_paiement", paiement_statut: "a_payer" });
    expect(b.table("restaurant_paiements")[0].statut).toBe("en_attente");

    // Vrai paiement confirmé par le fournisseur : en cuisine, mais à accepter.
    const p = lirePaiement(b.table("restaurant_paiements")[0]);
    await appliquerPaiementConfirme(b.client(), p, { statut: "payee", moyen: "Carte", reference: "pi_1", lienTableau: null }, { maintenant: () => apres(2), notifierEquipe: d.notifierEquipe as never, envoyer: d.envoyer as never, creerContenu: d.creerContenu as never, planifier: (t: () => Promise<void>) => void t() } as never);
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "nouvelle", paiement_statut: "payee" });
    for (const m of [2.2, 3, 5]) await traiterTachesRestaurant(b.client(), { maintenant: () => apres(m), envoyer: d.envoyer as never, creerContenu: d.creerContenu } as never);
    expect(b.table("restaurant_commandes")[0].statut).toBe("nouvelle");
    void COLONNES_PAIEMENT;
  });
});

describe("établissement de démonstration : parcours complet sans intervention", () => {
  it("paiement simulé, acceptation, préparation, prête, en route, livrée : chaque message une seule fois, aucun appel externe", async () => {
    // Horloge figée : sans elle, le test cassait 24 h après la date du scénario.
    vi.useFakeTimers({ toFake: ["Date"], now: MIDI });
    onTestFinished(() => void vi.useRealTimers());
    const b = base({ demo: true, livreurs: true });
    const d = dependances();
    const deps = { notifierEquipe: d.notifierEquipe as never, preparerLien: d.preparerLien as never, envoyer: d.envoyer as never, creerContenu: d.creerContenu as never, envoyerCourse: d.envoyerCourse as never };

    // Commande livrée payée en ligne : lien de la page AkilAI, aucun fournisseur.
    const c = await commander(b, TOULOUSE, "en_ligne", { ...deps, maintenant: () => MIDI });
    expect(c).toMatchObject({ statut: "attente_paiement", demonstration: true, paiement_fournisseur: "demo", paiement_mode_test: true });
    expect(d.preparerLien).not.toHaveBeenCalled();
    const code = c.lien_paiement!.code!;
    expect(c.lien_paiement!.url).toBe(`https://app.akilai.sn/c/${code}`);
    expect(b.table("restaurant_paiements")[0]).toMatchObject({ fournisseur: "demo", compte_id: null, mode_test: true, code });
    b.table("restaurant_paiements")[0].statut = "en_attente";
    // Page de paiement : bouton de démonstration, aucune redirection.
    const page = await lirePageCheckout(b.client(), code, apres(0.5));
    expect(page).toMatchObject({ etat: "a_payer", demo: true, redirection: null, integre: null, tu: false });
    expect(b.table("demo_compteurs")[0]).toMatchObject({ telephone: TEL, commandes: 1 });

    // « Payer (démonstration) » : même chemin qu'un vrai paiement confirmé.
    let planifiee: (() => Promise<void>) | null = null;
    const r = await payerDemo(b.client(), code, { ...deps, maintenant: () => apres(1), planifier: (t: () => Promise<void>) => void (planifiee = t), attendre: async () => undefined } as never);
    expect(r.statut).toBe("payee");
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "nouvelle", paiement_statut: "payee", paiement_moyen: "Démonstration" });
    // Un second clic ne refait rien.
    expect((await payerDemo(b.client(), code, { ...deps, maintenant: () => apres(1) } as never)).statut).toBe("payee");

    // Acceptation quelques secondes après (lancement différé)…
    expect(planifiee).not.toBeNull();
    await planifiee!();
    expect(b.table("restaurant_commandes")[0]).toMatchObject({ statut: "acceptee", acceptee_auto: true, temps_estime_minutes: 3 });
    const acceptee = Date.parse(String(b.table("restaurant_commandes")[0].acceptee_le));
    const t = (m: number) => new Date(acceptee + m * 60_000);
    // … la tâche de chaque minute ne l'accepte pas une seconde fois.
    await traiterTachesRestaurant(b.client(), { ...deps, maintenant: () => t(0.5) } as never);

    // Étapes simulées, chaque passage lancé deux fois (chevauchement).
    for (const m of [1, 1, 3, 3, 4, 4, 7, 7, 8]) await traiterTachesRestaurant(b.client(), { ...deps, maintenant: () => t(m) } as never);
    const finale = b.table("restaurant_commandes")[0];
    expect(finale).toMatchObject({ statut: "terminee", livreur_nom: "Karim" });
    expect(finale.en_preparation_le).toBeTruthy();
    expect(finale.prete_le).toBeTruthy();
    expect(finale.en_livraison_le).toBeTruthy();

    // Vrais messages de suivi, une seule fois chacun, au vouvoiement.
    const suivi = d.envoyes.filter(Boolean);
    expect(suivi.filter((x) => /Paiement de .* reçu/.test(x))).toHaveLength(1);
    expect(suivi.filter((x) => /lancé la préparation/.test(x))).toHaveLength(1);
    expect(suivi.filter((x) => /partir avec le livreur/.test(x))).toHaveLength(1);
    expect(suivi).toHaveLength(4);
    expect(suivi.filter((x) => /livrée/i.test(x))).toHaveLength(1);
    expect(suivi.some((x) => x.includes("Karim"))).toBe(true);
    for (const x of suivi) expect(x).not.toMatch(/\b(tu|ta|ton|tes|toi)\b/i);
    expect(Object.keys(finale.suivi_client as object).sort()).toEqual(expect.arrayContaining(["acceptee", "en_livraison", "livree"]));

    // Aucun appel externe : ni caisse, ni course, ni livreur, ni paiement, ni équipe.
    expect(appelsReseau).toEqual([]);
    expect(d.notifierEquipe).not.toHaveBeenCalled();
    expect(d.envoyerCourse).not.toHaveBeenCalled();
    expect(d.preparerLien).not.toHaveBeenCalled();
    expect(finale.hubrise_statut ?? null).toBeNull();
    expect(finale.livraison_statut ?? null).toBeNull();
    expect(finale.livreurs_prevenus_le ?? null).toBeNull();
    // La notification du tableau de bord reste.
    expect(b.table("notifications").filter((n) => n.type === "nouvelle_commande")).toHaveLength(1);
  });

  it("acceptation différée qui échoue : la tâche de chaque minute prend le relais, une seule fois", async () => {
    const b = base({ demo: true });
    const d = dependances();
    const deps = { notifierEquipe: d.notifierEquipe as never, envoyer: d.envoyer as never, creerContenu: d.creerContenu as never };
    // Paiement sur place : « nouvelle » tout de suite ; lancement différé indisponible.
    const c = await commander(b, TOULOUSE, "sur_place", { ...deps, maintenant: () => MIDI, planifier: null });
    expect(c.statut).toBe("nouvelle");
    // Moins de 5 secondes : rien.
    await avancerCommandesDemo(b.client(), { ...deps, maintenant: () => new Date(MIDI.getTime() + 2000) } as never);
    expect(b.table("restaurant_commandes")[0].statut).toBe("nouvelle");
    // Deux passages qui se chevauchent : une seule acceptation, un seul message.
    const [a1, a2] = await Promise.all([
      avancerCommandesDemo(b.client(), { ...deps, maintenant: () => new Date(MIDI.getTime() + 6000) } as never),
      avancerCommandesDemo(b.client(), { ...deps, maintenant: () => new Date(MIDI.getTime() + 6000) } as never),
    ]);
    expect(a1.acceptees + a2.acceptees).toBe(1);
    expect(d.envoyes.filter((x) => /lancé la préparation/.test(x))).toHaveLength(1);
    expect(await accepterDemo(b.client(), G, c.id)).toBe(false);
    // Jamais de refus automatique, même après le délai d'acceptation.
    await traiterTachesRestaurant(b.client(), { ...deps, maintenant: () => apres(30) } as never);
    expect(b.table("restaurant_commandes")[0].statut).not.toBe("refusee");
  });

  it("à emporter : s'arrête à « prête » (avec son message), puis clôture silencieuse", () => {
    const acc = MIDI.toISOString();
    expect(prochaineEtapeDemo({ statut: "acceptee", mode: "a_emporter", acceptee_le: acc }, apres(1))).toBe("en_preparation");
    expect(prochaineEtapeDemo({ statut: "en_preparation", mode: "a_emporter", acceptee_le: acc }, apres(2))).toBeNull();
    expect(prochaineEtapeDemo({ statut: "en_preparation", mode: "a_emporter", acceptee_le: acc }, apres(3))).toBe("prete");
    expect(prochaineEtapeDemo({ statut: "prete", mode: "a_emporter", acceptee_le: acc }, apres(10))).toBeNull();
    expect(prochaineEtapeDemo({ statut: "prete", mode: "a_emporter", acceptee_le: acc }, apres(60))).toBe("terminee");
    expect(prochaineEtapeDemo({ statut: "prete", mode: "livraison", acceptee_le: acc }, apres(4))).toBe("en_livraison");
    expect(prochaineEtapeDemo({ statut: "en_livraison", mode: "livraison", acceptee_le: acc }, apres(7))).toBe("terminee");
  });

  it("planifierAcceptationDemo : lancement immédiat simulé, acceptée", async () => {
    const b = base({ demo: true });
    const d = dependances();
    const c = await commander(b, TOULOUSE, "sur_place", { notifierEquipe: d.notifierEquipe as never, maintenant: () => MIDI, planifier: null });
    await planifierAcceptationDemo(b.client(), G, c.id, { planifier: (t: () => Promise<void>) => void t(), attendre: async () => undefined, envoyer: d.envoyer, creerContenu: d.creerContenu } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(b.table("restaurant_commandes")[0].statut).toBe("acceptee");
  });
});

describe("ouvert 24 h/24 avec un menu commandable", () => {
  it("à 3 h et à 16 h (heure de Paris), malgré horaires, fermeture et pause", async () => {
    const b = base({ demo: true });
    // Horaires de l'entreprise : fermés la nuit ; fermeture exceptionnelle et pause.
    b.inserer("horaires_entreprise", { gestionnaire_id: G, actif: true, plages: { "3": [{ debut: "11:00", fin: "14:00" }] }, mode_hors_horaires: "message", message_hors_horaires: null });
    b.inserer("fermetures_entreprise", { gestionnaire_id: G, date_debut: "2026-12-30", date_fin: "2026-12-30", type: "exceptionnelle", motif: "Inventaire" });
    for (const e of b.table("restaurant_etablissements")) e.pause_jusqu_au = apres(600).toISOString();
    const trois = new Date("2026-12-30T02:00:00Z");
    const seize = new Date("2026-12-30T15:00:00Z");
    for (const instant of [trois, seize]) {
      const menu = await menuDisponible(b.client(), G, TOULOUSE, instant);
      expect(menu.ouvert).toBe(true);
      expect(menu.categories.reduce((n, c) => n + c.produits.length, 0)).toBeGreaterThan(5);
      const [e] = (await etablissementsCommande(b.client(), G)).filter((x) => x.id === TOULOUSE);
      const ev = evaluerCreneaux(e, { fuseau: "Europe/Paris", horaires: null, fermetures: [], comptes: new Map() }, instant, "livraison");
      expect(ev).toMatchObject({ ouvert: true, raison: null, pauseJusqua: null });
    }
    // Service d'après l'heure : midi à 3 h et 16 h, soir à 20 h.
    expect(etatCommande({ horaires_mode: "specifiques", horaires_commande: {}, debut_service_soir: "18:00", demonstration: true }, null, [{ date_debut: "2026-12-30", date_fin: "2026-12-30", type: "ferie", motif: "" } as never], trois, "Europe/Paris")).toMatchObject({ ouvert: true, service: "midi" });
    expect(etatCommande({ horaires_mode: "specifiques", horaires_commande: {}, debut_service_soir: "18:00", demonstration: true }, null, [], new Date("2026-12-30T19:00:00Z"), "Europe/Paris").service).toBe("soir");
    // Établissement normal : mêmes réglages, fermé.
    expect(etatCommande({ horaires_mode: "specifiques", horaires_commande: {}, debut_service_soir: "18:00" }, null, [], trois, "Europe/Paris").ouvert).toBe(false);
  });
});

describe("ton : vouvoiement pour la démonstration, inchangé pour les vrais restaurants", () => {
  it("messages de suivi", () => {
    const c = { id: "x", numero: 4, mode: "livraison", statut: "acceptee", pret_estime_le: MIDI.toISOString(), livreur_nom: "Karim" } as unknown as Commande;
    const vous = messageSuivi("acceptee", c, "AkilAI Burger", MIDI, "Europe/Paris", { tutoiement: false });
    const tu = messageSuivi("acceptee", c, "AkilAI Burger", MIDI, "Europe/Paris", { tutoiement: true });
    expect(vous).toMatch(/\bvotre\b/i);
    expect(vous).not.toMatch(/\b(tu|ta|ton)\b/i);
    expect(tu).toMatch(/\b(ta|ton|tu)\b/i);
    expect(ANNONCE_DEMO).toBe("Bienvenue ! Ici, c'est une démonstration : je ne livre aucun repas et aucun montant n'est débité 🙂");
    expect(MESSAGE_LIMITE_DEMO).toBe("Vous avez atteint la limite de la démonstration pour aujourd'hui. Pour aller plus loin, écrivez-nous à bonjour@akilai.sn 🙂");
  });

  it("migration : le déclencheur force le vouvoiement et rend le ton d'avant à la désactivation", () => {
    const sql = readFileSync(join(__dirname, "..", "supabase", "migration_081_demo_restaurant.sql"), "utf8");
    expect(sql).toContain("jsonb_build_object('ton', 'vouvoiement')");
    expect(sql).toContain("ton_avant_demo");
  });
});

describe("un client ne peut pas activer la démonstration", () => {
  it("la base refuse toute modification venant d'un client (anon ou authenticated)", () => {
    const sql = readFileSync(join(__dirname, "..", "supabase", "migration_081_demo_restaurant.sql"), "utf8");
    expect(sql).toMatch(/if coalesce\(auth\.role\(\), ''\) in \('anon', 'authenticated'\) then[\s\S]*new\.demonstration is distinct from old\.demonstration[\s\S]*raise exception/);
    expect(sql).toMatch(/revoke all on public\.demo_reglages, public\.demo_compteurs, public\.demo_purges from anon, authenticated/);
  });

  it("les réglages du dashboard ignorent le champ, et aucune action du dashboard ne le touche", async () => {
    const b = base({ demo: false });
    await enregistrerReglagesCommande(
      b.client(),
      G,
      {
        etablissement_id: TOULOUSE,
        section: "commande",
        demonstration: true,
        reglages: { commandes_actives: true, modes: ["livraison", "a_emporter"], preparation_minutes: 15, intervalle_retrait_minutes: 15, delai_acceptation_minutes: 10, cadence_max_par_creneau: null, channel_account_id: NUMERO_DEMO, demonstration: true },
      } as never
    ).catch(() => undefined);
    expect(b.table("restaurant_etablissements").find((e) => e.id === TOULOUSE)!.demonstration).toBe(false);
    const routeDashboard = readFileSync(join(__dirname, "..", "src", "app", "api", "dashboard", "write", "route.ts"), "utf8");
    expect(routeDashboard).not.toMatch(/demonstration|actions-demo/);
    const routeAdmin = readFileSync(join(__dirname, "..", "src", "app", "api", "admin", "write", "route.ts"), "utf8");
    expect(routeAdmin).toMatch(/getAdminActuel[\s\S]*estActionDemo/);
  });
});

describe("limites de la démonstration", () => {
  const r = REGLAGES_DEMO_DEFAUT;
  const jour = "2026-12-30";
  it("décision : 60 messages et 3 commandes par numéro, plafond global, alertes à 80 % et 100 %", () => {
    expect(decisionLimiteDemo({ messages: 60, commandes: 0, limite_annoncee_le: null, messages_jour: 60, commandes_jour: 0 }, r, jour)).toMatchObject({ limite: false, annoncer: false, alerte: null });
    expect(decisionLimiteDemo({ messages: 61, commandes: 0, limite_annoncee_le: null, messages_jour: 61, commandes_jour: 0 }, r, jour)).toMatchObject({ limite: true, annoncer: true });
    expect(decisionLimiteDemo({ messages: 62, commandes: 0, limite_annoncee_le: "x", messages_jour: 62, commandes_jour: 0 }, r, jour)).toMatchObject({ limite: true, annoncer: false });
    // Plafond global atteint : même un nouveau visiteur est limité.
    expect(decisionLimiteDemo({ messages: 1, commandes: 0, limite_annoncee_le: null, messages_jour: 1001, commandes_jour: 0 }, r, jour)).toMatchObject({ limite: true, alerte: "100" });
    expect(decisionLimiteDemo({ messages: 1, commandes: 0, limite_annoncee_le: null, messages_jour: 800, commandes_jour: 0 }, r, jour).alerte).toBe("80");
    expect(decisionLimiteDemo({ messages: 1, commandes: 0, limite_annoncee_le: null, messages_jour: 800, commandes_jour: 0 }, { ...r, alerte_80_le: jour }, jour).alerte).toBeNull();
    // 3 commandes : la conversation continue, seule une nouvelle commande est refusée.
    expect(decisionLimiteDemo({ messages: 10, commandes: 3, limite_annoncee_le: null, messages_jour: 10, commandes_jour: 3 }, r, jour).limite).toBe(false);
    expect(validerReglagesDemo({ commandes_par_numero: 3, messages_par_numero: 60, messages_par_jour: 1000, commandes_par_jour: 60, conservation_jours: 7 })).toMatchObject({ ok: { purge_active: false } });
    expect(validerReglagesDemo({ commandes_par_numero: 0, messages_par_numero: 60, messages_par_jour: 1000, commandes_par_jour: 60, conservation_jours: 7 })).toHaveProperty("erreur");
    expect(jourDemo(new Date("2026-12-30T23:30:00Z"))).toBe("2026-12-31");
  });

  it("comptage : message de limite une seule fois ; 3 commandes → commandes bloquées ; alerte aux administrateurs", async () => {
    const b = base({ demo: true });
    b.inserer("profils", { id: "admin1", est_admin: true });
    b.table("demo_reglages")[0].messages_par_numero = 5;
    b.table("demo_reglages")[0].messages_par_jour = 6;
    const res = [];
    for (let i = 0; i < 7; i++) res.push(await compterMessageDemo(b.client(), TEL, { maintenant: () => MIDI }));
    expect(res.slice(0, 5).every((x) => !x.limite)).toBe(true);
    expect(res[5]).toMatchObject({ limite: true, annoncer: true });
    expect(res[6]).toMatchObject({ limite: true, annoncer: false });
    expect(b.table("notifications").filter((n) => n.type === "demo_plafond").length).toBeGreaterThanOrEqual(1);
    // Commandes : 3 par numéro.
    b.table("demo_compteurs")[0].commandes = 3;
    b.table("demo_reglages")[0].messages_par_numero = 60;
    b.table("demo_reglages")[0].messages_par_jour = 1000;
    b.table("demo_compteurs")[0].messages = 0;
    expect((await compterMessageDemo(b.client(), TEL, { maintenant: () => MIDI })).commandesBloquees).toBe(true);
    const d = dependances();
    await expect(commander(b, TOULOUSE, "sur_place", { notifierEquipe: d.notifierEquipe as never, maintenant: () => MIDI, planifier: null })).rejects.toThrow(MESSAGE_LIMITE_DEMO);
  });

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

  async function repondre(b: BaseMemoire, compterDemo: never, texte = "Bonjour") {
    b.inserer("messages", { id: crypto.randomUUID(), conversation_id: CONV, gestionnaire_id: G, direction: "entrant", auteur: "client", type: "texte", contenu: texte, metadonnees: {}, created_at: MIDI.toISOString() });
    const envoyer = vi.fn(async () => null);
    const genererReponse = vi.fn(async () => ({ texte: "réponse de l'IA" }));
    const resultat = await repondreAuClient({
      supabase: b.client(),
      conversation: { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO_DEMO, ia_active: true, ia_pause_raison: null, ia_pause_le: null, ia_reprise_prevue_le: null, dernier_entrant_le: MIDI.toISOString() } as unknown as Conversation,
      automatisation: AUTOMATISATION,
      contactNom: "Awa",
      capacites: CAPACITES_WHATSAPP,
      envoyer,
      genererReponse: genererReponse as never,
      googleCalendarConnecte: async () => false,
      chargerRestaurant: async () => null,
      numeroDemo: async () => true,
      compterDemo,
      maintenant: MIDI,
    });
    return { resultat, envoyer, genererReponse };
  }

  it("réponse : au-delà de la limite, le message de limite une fois, puis plus de réponse ; l'équipe n'est jamais limitée", async () => {
    const b = base({ demo: true });
    const limite = vi.fn().mockResolvedValueOnce({ limite: true, annoncer: true, commandesBloquees: false }).mockResolvedValueOnce({ limite: true, annoncer: false, commandesBloquees: false });
    const r1 = await repondre(b, limite as never);
    expect(r1.resultat).toBe("reponse");
    expect(r1.envoyer).toHaveBeenCalledWith(MESSAGE_LIMITE_DEMO, "ia", { demo_limite: true });
    expect(r1.genererReponse).not.toHaveBeenCalled();
    const r2 = await repondre(b, limite as never);
    expect(r2.resultat).toBe("ignore");
    expect(r2.envoyer).not.toHaveBeenCalled();
    // Numéro de l'équipe : jamais compté.
    b.inserer("numeros_equipe_notification", { gestionnaire_id: G, telephone: TEL, actif: true });
    const compte = vi.fn();
    const r3 = await repondre(b, compte as never);
    expect(compte).not.toHaveBeenCalled();
    expect(r3.genererReponse).toHaveBeenCalled();
  });

  it("commandes bloquées : une intention de commande reçoit le message de limite, sans IA", async () => {
    const b = base({ demo: true });
    const limite = vi.fn().mockResolvedValue({ limite: false, annoncer: false, commandesBloquees: true });
    const r = await repondre(b, limite as never, "Je veux commander");
    expect(r.envoyer).toHaveBeenCalledWith(MESSAGE_LIMITE_DEMO, "ia", { demo_limite: true });
    expect(r.genererReponse).not.toHaveBeenCalled();
  });
});

describe("purge à 7 jours des données des visiteurs", () => {
  function basePurge() {
    const b = base({ demo: true });
    const vieux = new Date(MIDI.getTime() - 10 * 86_400_000).toISOString();
    b.table("conversations")[0].dernier_message_le = vieux;
    b.inserer("messages", { id: "m1", conversation_id: CONV, gestionnaire_id: G, contact_id: CONTACT, direction: "entrant", contenu: "photo", media_url: `${G}/${CONTACT}/SM1.jpg`, media_type: "image/jpeg", created_at: vieux });
    b.fichiers.set(`medias-messages/${G}/${CONTACT}/SM1.jpg`, Buffer.from("x"));
    b.inserer("restaurant_commandes", { id: "cmd-demo", gestionnaire_id: G, etablissement_id: TOULOUSE, conversation_id: CONV, contact_id: CONTACT, demonstration: true, statut: "terminee", created_at: vieux });
    // Visiteur récent : gardé.
    b.inserer("contacts", { id: "contact-recent", gestionnaire_id: G, telephone: "+33600000009" });
    b.inserer("conversations", { id: "conv-recente", gestionnaire_id: G, contact_id: "contact-recent", canal: "whatsapp", channel_account_id: NUMERO_DEMO, dernier_message_le: MIDI.toISOString() });
    // Conversation ancienne avec une commande de « Restaurant test Akilai » : jamais touchée.
    b.inserer("contacts", { id: "contact-test", gestionnaire_id: G, telephone: "+33600000010" });
    b.inserer("conversations", { id: "conv-test", gestionnaire_id: G, contact_id: "contact-test", canal: "whatsapp", channel_account_id: NUMERO_DEMO, dernier_message_le: vieux });
    b.inserer("restaurant_commandes", { id: "cmd-test", gestionnaire_id: G, etablissement_id: "025b7c2b-be24-44d7-a12d-b8dffab9d016", conversation_id: "conv-test", contact_id: "contact-test", demonstration: false, statut: "terminee", created_at: vieux });
    // Numéro de l'équipe : jamais touché.
    b.inserer("contacts", { id: "contact-equipe", gestionnaire_id: G, telephone: "+33700000000" });
    b.inserer("conversations", { id: "conv-equipe", gestionnaire_id: G, contact_id: "contact-equipe", canal: "whatsapp", channel_account_id: NUMERO_DEMO, dernier_message_le: vieux });
    b.inserer("numeros_equipe_notification", { gestionnaire_id: G, telephone: "+33700000000", actif: true });
    // Contact présent ailleurs (autre conversation sur un autre numéro) : conversation purgée, contact gardé.
    b.inserer("contacts", { id: "contact-ailleurs", gestionnaire_id: G, telephone: "+33600000011" });
    b.inserer("conversations", { id: "conv-ailleurs-demo", gestionnaire_id: G, contact_id: "contact-ailleurs", canal: "whatsapp", channel_account_id: NUMERO_DEMO, dernier_message_le: vieux });
    b.inserer("conversations", { id: "conv-ailleurs-autre", gestionnaire_id: G, contact_id: "contact-ailleurs", canal: "whatsapp", channel_account_id: "autre-numero", dernier_message_le: vieux });
    return b;
  }

  it("exécution à blanc d'abord : bilan, rien supprimé", async () => {
    const b = basePurge();
    const bilan = await purgerDemo(b.client(), { maintenant: () => MIDI });
    expect(bilan).toMatchObject({ a_blanc: true, etablissements: 1, conversations: 2, contacts: 1, commandes: 1, fichiers: 1, messages: 1 });
    expect(b.table("conversations")).toHaveLength(6);
    expect(b.fichiers.size).toBe(1);
    expect(b.table("demo_purges")[0]).toMatchObject({ a_blanc: true });
  });

  it("suppression active : fichiers par l'API Storage, conversations, commandes de démo, contacts absents ailleurs ; le reste intact", async () => {
    const b = basePurge();
    b.table("demo_reglages")[0].purge_active = true;
    const bilan = await purgerDemo(b.client(), { maintenant: () => MIDI });
    expect(bilan.a_blanc).toBe(false);
    expect(b.fichiers.size).toBe(0);
    expect(b.table("conversations").map((c) => c.id).sort()).toEqual(["conv-ailleurs-autre", "conv-equipe", "conv-recente", "conv-test"]);
    expect(b.table("contacts").map((c) => c.id).sort()).toEqual(["contact-ailleurs", "contact-equipe", "contact-recent", "contact-test"]);
    expect(b.table("restaurant_commandes").map((c) => c.id)).toEqual(["cmd-test"]);
  });

  it("aucun établissement en démonstration : rien n'est fait", async () => {
    const b = basePurge();
    b.table("restaurant_etablissements").forEach((e) => (e.demonstration = false));
    b.table("demo_reglages")[0].purge_active = true;
    const bilan = await purgerDemo(b.client(), { maintenant: () => MIDI });
    expect(bilan.etablissements).toBe(0);
    expect(b.table("conversations")).toHaveLength(6);
    // Simulation depuis le backoffice : à blanc seulement.
    const sim = await purgerDemo(b.client(), { maintenant: () => MIDI, etablissementsSimules: [TOULOUSE, PARIS] });
    expect(sim.a_blanc).toBe(true);
    expect(sim.conversations).toBe(2);
    expect(b.table("conversations")).toHaveLength(6);
  });
});
