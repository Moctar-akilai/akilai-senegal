import { describe, expect, it, vi, beforeEach } from "vitest";
import { BaseMemoire, rpcMouvementCredits, type Rpc } from "./base-memoire";
import {
  annulerCampagne,
  confirmerCampagne,
  enregistrerBrouillon,
  envoyerTest,
  mettreEnPause,
  reprendreCampagne,
  suivreStatutEnvoi,
  traiterCampagnes,
  PAUSE_ENTRE_ENVOIS_MS,
  type DependancesCampagne,
} from "@/lib/campagnes/campagnes";
import {
  annulerRendezVous,
  enregistrerConfigRappel,
  enregistrerRendezVous,
  heureDuRappel,
  traiterRappels,
  type LecteurEvenement,
} from "@/lib/automatiques/rappels";
import { crediterManuellement, debiterCredits } from "@/lib/credits/credits";

// ============================================================================
// Étape B : campagnes (exclusion à l'envoi, débit et limite, pause / reprise
// / annulation, arrêts automatiques), rappels de rendez-vous (une seule fois,
// annulé ou replanifié si le rendez-vous change) et crédits (mesure / actif).
// Base en mémoire : le vrai code serveur tourne de bout en bout, seuls
// Twilio (envoi, Content API, Sender) et Google Calendar sont simulés.
// ============================================================================

const G = "11111111-1111-4111-8111-111111111111";
const NUMERO = "+221700000000";
const MAINTENANT = new Date("2026-12-10T10:00:00Z");

type Contexte = {
  base: BaseMemoire;
  compteId: string;
  modeleId: string;
  segmentId: string;
  utilises: { n: number };
  envoyerModele: ReturnType<typeof vi.fn>;
  statutModele: { s: string };
  deps: (extra?: Partial<DependancesCampagne>) => DependancesCampagne;
};

const statistiques: Rpc = (args, base) => {
  const e = base.table("envois_campagne").filter((x) => x.campagne_id === args.p_campagne);
  return {
    data: {
      cibles: e.length,
      exclus: e.filter((x) => x.statut === "exclu").length,
      envoyes: e.filter((x) => ["envoye", "livre", "lu"].includes(String(x.statut))).length,
      echecs: e.filter((x) => x.statut === "echec").length,
      livres: 0,
      lus: 0,
      reponses: 0,
      desinscriptions: 0,
      cout_reel: null,
    },
  };
};

function creerContexte(options: { mode?: "mesure" | "actif"; solde?: number; limite?: number } = {}): Contexte {
  const utilises = { n: 0 };
  const base = new BaseMemoire(
    {
      envois_campagne: [{ colonnes: ["campagne_id", "contact_id"] }],
      envois_automatiques: [{ colonnes: ["message_automatique_id", "rendez_vous_id"], si: (l) => ["prevu", "envoi", "envoye"].includes(String(l.statut)) }],
      rendez_vous: [{ colonnes: ["gestionnaire_id", "fournisseur", "evenement_id"] }],
      messages_automatiques: [{ colonnes: ["gestionnaire_id", "type"] }],
      comptes_credits: [{ colonnes: ["gestionnaire_id"] }],
      contacts: [{ colonnes: ["gestionnaire_id", "telephone"] }],
    },
    {
      appliquer_mouvement_credits: rpcMouvementCredits,
      destinataires_modeles_depuis: () => ({ data: utilises.n }),
      statistiques_campagne: statistiques,
      enregistrer_activite_conversation: () => ({ data: null }),
    }
  );
  base.inserer("profils", { id: G, nom: "Entreprise test", telephone: "+221779999999" });
  base.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar" });
  base.inserer("credits_parametres", { id: true, mode: options.mode ?? "mesure", seuil_alerte_defaut: 0 });
  base.inserer("comptes_credits", { gestionnaire_id: G, solde: options.solde ?? 0, seuil_alerte: null, alerte_le: null });
  for (const [categorie, pays, credits, cout] of [
    ["marketing", "SN", 4, 0.0275],
    ["utilitaire", "SN", 1, 0.009],
    ["marketing", "*", 15, 0.12],
    ["utilitaire", "*", 5, 0.04],
  ] as const) {
    base.inserer("tarifs_credits", { action: "message_modele", categorie, pays, credits, cout_fournisseur_estime: cout, devise: "USD", actif: true });
  }
  const compte = base.inserer("channel_accounts", {
    gestionnaire_id: G,
    canal: "whatsapp",
    numero_e164: NUMERO,
    statut: "en_ligne",
    numero_interne: false,
    twilio_sous_compte_sid: "AC_sous_compte",
    twilio_sender_sid: null,
    qualite_numero: "HIGH",
    limite_envoi: options.limite ?? 1000,
    qualite_lue_le: null,
  });
  const modele = base.inserer("modeles_whatsapp", {
    gestionnaire_id: G,
    channel_account_id: compte.id,
    nom: "promo_semaine",
    langue: "fr",
    categorie: "marketing",
    categorie_meta: null,
    corps: "Bonjour {{prenom}}, -20 % cette semaine !",
    variables: [{ nom: "prenom", exemple: "Awa" }],
    entete: null,
    pied: null,
    boutons: [],
    origine: "client",
    twilio_content_sid: "HX_promo",
    statut: "approuve",
  });
  const segment = base.inserer("segments_contacts", { gestionnaire_id: G, nom: "Tous", filtres: {} });

  const statutModele = { s: "approved" };
  let n = 0;
  const envoyerModele = vi.fn(async () => ({ sid: `SM${String(++n).padStart(4, "0")}`, statut: "queued" }));
  const content = {
    fetch: (async () => new Response(JSON.stringify({ whatsapp: { status: statutModele.s, category: "MARKETING" } }), { status: 200 })) as unknown as typeof fetch,
    lireJeton: async () => "jeton",
  };
  return {
    base,
    compteId: compte.id as string,
    modeleId: modele.id as string,
    segmentId: segment.id as string,
    utilises,
    envoyerModele,
    statutModele,
    deps: (extra = {}) => ({
      envoyerModele: envoyerModele as never,
      maintenant: () => MAINTENANT,
      content,
      attendre: async () => undefined,
      ...extra,
    }),
  };
}

function ajouterContacts(c: Contexte, nombre: number, consentement = "oui") {
  const ids: string[] = [];
  for (let i = 0; i < nombre; i++) {
    const contact = c.base.inserer("contacts", {
      gestionnaire_id: G,
      nom: `Contact ${i}`,
      telephone: `+2217710${String(c.base.table("contacts").length).padStart(5, "0")}`,
      email: null,
      consentement_marketing: consentement,
      canal_origine: "whatsapp",
    });
    ids.push(contact.id as string);
  }
  return ids;
}

async function preparerCampagne(c: Contexte) {
  const id = await enregistrerBrouillon(
    c.base.client(),
    G,
    {
      nom: "Promo",
      channelAccountId: c.compteId,
      modeleId: c.modeleId,
      segmentId: c.segmentId,
      variables: { prenom: { champ: "prenom", defaut: "cher client" } },
      immediat: true,
    },
    MAINTENANT
  );
  await envoyerTest(c.base.client(), G, id, "+221779999999", c.deps());
  return id;
}

function campagne(c: Contexte, id: string) {
  return c.base.table("campagnes").find((x) => x.id === id)!;
}

function envoisDe(c: Contexte, id: string) {
  return c.base.table("envois_campagne").filter((x) => x.campagne_id === id);
}

function destinatairesEnvoyes(c: Contexte) {
  // Le premier appel est le test à mon numéro.
  return c.envoyerModele.mock.calls.map((a) => (a[1] as { to: string }).to);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("Campagnes : exclusion au moment de chaque envoi", () => {
  it("exclut un contact sans accord dès la confirmation, puis un STOP et un accord retiré arrivés pendant la campagne", async () => {
    const c = creerContexte();
    const [a, b, d] = ajouterContacts(c, 3);
    const [sansAccord] = ajouterContacts(c, 1, "inconnu");
    const id = await preparerCampagne(c);
    const r = await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    // Exclus : le contact sans accord et le numéro du test (créé sans accord).
    expect(r).toMatchObject({ retenus: 3, exclus: 2 });
    expect(envoisDe(c, id).find((e) => e.contact_id === sansAccord)).toMatchObject({ statut: "exclu", motif_exclusion: "sans_accord" });

    // Pendant la campagne : STOP de B, accord retiré par D.
    const telB = c.base.table("contacts").find((x) => x.id === b)!.telephone;
    c.base.inserer("exclusions_whatsapp", { gestionnaire_id: G, telephone: telB });
    c.base.table("contacts").find((x) => x.id === d)!.consentement_marketing = "non";

    const bilan = await traiterCampagnes(c.base.client(), c.deps());
    expect(bilan).toMatchObject({ envoyes: 1, exclus: 2 });
    const telA = c.base.table("contacts").find((x) => x.id === a)!.telephone;
    expect(destinatairesEnvoyes(c)).toEqual(["whatsapp:+221779999999", `whatsapp:${telA}`]);
    expect(envoisDe(c, id).find((e) => e.contact_id === b)).toMatchObject({ statut: "exclu", motif_exclusion: "stop", exclu_a_l_envoi: true });
    expect(envoisDe(c, id).find((e) => e.contact_id === d)).toMatchObject({ statut: "exclu", motif_exclusion: "sans_accord", exclu_a_l_envoi: true });
    expect(campagne(c, id).statut).toBe("terminee");
    expect(c.base.table("notifications").some((n) => n.type === "campagne_terminee")).toBe(true);
  });

  it("refuse le lancement sans test ni confirmation explicite", async () => {
    const c = creerContexte();
    ajouterContacts(c, 1);
    const id = await enregistrerBrouillon(
      c.base.client(),
      G,
      { nom: "Promo", channelAccountId: c.compteId, modeleId: c.modeleId, segmentId: c.segmentId, variables: { prenom: { champ: "prenom", defaut: "client" } }, immediat: true },
      MAINTENANT
    );
    await expect(confirmerCampagne(c.base.client(), G, id, true, c.deps())).rejects.toThrow(/test/);
    await envoyerTest(c.base.client(), G, id, "+221779999999", c.deps());
    await expect(confirmerCampagne(c.base.client(), G, id, false, c.deps())).rejects.toThrow(/confirmation/);
  });
});

describe("Campagnes : débit et limite d'envoi", () => {
  it("respecte 90 % de la limite Meta moins les destinataires des dernières 24 h, avec une pause entre deux envois", async () => {
    const c = creerContexte({ limite: 10 });
    ajouterContacts(c, 10);
    const id = await preparerCampagne(c);
    await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    c.utilises.n = 4; // floor(10 × 0,9) − 4 = 5 disponibles
    const attendre = vi.fn(async () => undefined);
    const bilan = await traiterCampagnes(c.base.client(), c.deps({ attendre }));
    expect(bilan.envoyes).toBe(5);
    expect(attendre).toHaveBeenCalledTimes(4);
    expect(attendre).toHaveBeenCalledWith(PAUSE_ENTRE_ENVOIS_MS);
    expect(envoisDe(c, id).filter((e) => e.statut === "en_attente")).toHaveLength(5);
    expect(campagne(c, id).statut).toBe("en_cours");
  });

  it("attend sans se mettre en pause quand la limite est atteinte", async () => {
    const c = creerContexte({ limite: 10 });
    ajouterContacts(c, 3);
    const id = await preparerCampagne(c);
    await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    c.utilises.n = 9;
    const bilan = await traiterCampagnes(c.base.client(), c.deps());
    expect(bilan).toMatchObject({ envoyes: 0, enAttenteLimite: 1 });
    expect(campagne(c, id)).toMatchObject({ statut: "en_cours", attente_limite_le: MAINTENANT.toISOString() });
  });

  it("n'envoie pas plus de 50 messages par passage", async () => {
    const c = creerContexte({ limite: 100_000 });
    ajouterContacts(c, 60);
    const id = await preparerCampagne(c);
    await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    expect((await traiterCampagnes(c.base.client(), c.deps())).envoyes).toBe(50);
    expect((await traiterCampagnes(c.base.client(), c.deps())).envoyes).toBe(10);
    expect(campagne(c, id).statut).toBe("terminee");
  });

  it("réessaie une erreur temporaire sans débiter deux fois, et ne renvoie jamais un envoi interrompu", async () => {
    const c = creerContexte();
    ajouterContacts(c, 1);
    const id = await preparerCampagne(c);
    await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    c.envoyerModele.mockRejectedValueOnce(Object.assign(new Error("trop vite"), { code: 63018 }));
    await traiterCampagnes(c.base.client(), c.deps());
    const envoi = envoisDe(c, id)[0];
    expect(envoi).toMatchObject({ statut: "en_attente", tentatives: 1, code_erreur: "63018" });
    // 6 minutes plus tard : nouvel essai réussi, un seul débit.
    const plusTard = new Date(MAINTENANT.getTime() + 6 * 60_000);
    await traiterCampagnes(c.base.client(), c.deps({ maintenant: () => plusTard }));
    expect(envoisDe(c, id)[0].statut).toBe("envoye");
    expect(c.base.table("mouvements_credits").filter((m) => m.reference_type === "envoi_campagne" && m.type === "debit")).toHaveLength(1);

    // Envoi bloqué en « envoi » (fonction coupée) : marqué en échec, jamais renvoyé.
    const c2 = creerContexte();
    ajouterContacts(c2, 1);
    const id2 = await preparerCampagne(c2);
    await confirmerCampagne(c2.base.client(), G, id2, true, c2.deps());
    Object.assign(envoisDe(c2, id2)[0], { statut: "envoi", reserve_le: new Date(MAINTENANT.getTime() - 20 * 60_000).toISOString() });
    await traiterCampagnes(c2.base.client(), c2.deps());
    expect(envoisDe(c2, id2)[0]).toMatchObject({ statut: "echec", code_erreur: "interrompu" });
    expect(c2.envoyerModele).toHaveBeenCalledTimes(1); // le test seulement
  });
});

describe("Campagnes : pause, reprise, annulation", () => {
  it("n'envoie rien en pause, reprend ensuite, et annule les envois restants", async () => {
    const c = creerContexte();
    ajouterContacts(c, 3);
    const id = await preparerCampagne(c);
    await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    await mettreEnPause(c.base.client(), G, id, MAINTENANT);
    expect(campagne(c, id)).toMatchObject({ statut: "en_pause", pause_raison: "manuelle" });
    expect((await traiterCampagnes(c.base.client(), c.deps())).envoyes).toBe(0);

    await reprendreCampagne(c.base.client(), G, id, c.deps());
    expect(campagne(c, id).statut).toBe("en_cours");
    expect((await traiterCampagnes(c.base.client(), c.deps())).envoyes).toBe(3);

    const c2 = creerContexte();
    ajouterContacts(c2, 3);
    const id2 = await preparerCampagne(c2);
    await confirmerCampagne(c2.base.client(), G, id2, true, c2.deps());
    await annulerCampagne(c2.base.client(), G, id2, MAINTENANT);
    expect(campagne(c2, id2).statut).toBe("annulee");
    expect(envoisDe(c2, id2).filter((e) => e.statut !== "exclu").map((e) => e.statut)).toEqual(["annule", "annule", "annule"]);
    expect((await traiterCampagnes(c2.base.client(), c2.deps())).envoyes).toBe(0);
  });
});

describe("Campagnes : arrêts automatiques", () => {
  it("s'arrête et prévient si Meta met le modèle en pause", async () => {
    const c = creerContexte();
    ajouterContacts(c, 2);
    const id = await preparerCampagne(c);
    await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    c.statutModele.s = "paused";
    const bilan = await traiterCampagnes(c.base.client(), c.deps());
    expect(bilan).toMatchObject({ envoyes: 0, arretees: 1 });
    expect(campagne(c, id)).toMatchObject({ statut: "en_pause", pause_raison: "modele_en_pause" });
    expect(c.base.table("modeles_whatsapp")[0].statut).toBe("en_pause");
    expect(c.base.table("notifications").find((n) => n.type === "campagne_arretee")).toMatchObject({ lien: `/dashboard/campagnes/${id}` });
    // La reprise est refusée tant que le modèle n'est pas réapprouvé.
    await expect(reprendreCampagne(c.base.client(), G, id, c.deps())).rejects.toThrow(/approuvé/);
  });

  it("s'arrête si la note de qualité du numéro baisse", async () => {
    const c = creerContexte();
    ajouterContacts(c, 2);
    c.base.table("channel_accounts")[0].twilio_sender_sid = "XE_sender";
    const id = await preparerCampagne(c);
    const haute = async () => ({ sid: "XE", status: "ONLINE", properties: { quality_rating: "HIGH", messaging_limit: "1K Customers/24hr" } });
    await confirmerCampagne(c.base.client(), G, id, true, c.deps({ lireSender: haute as never }));
    expect(campagne(c, id).qualite_depart).toBe("HIGH");
    const basse = async () => ({ sid: "XE", status: "ONLINE", properties: { quality_rating: "MEDIUM", messaging_limit: "1K Customers/24hr" } });
    const plusTard = new Date(MAINTENANT.getTime() + 20 * 60_000);
    const bilan = await traiterCampagnes(c.base.client(), c.deps({ lireSender: basse as never, maintenant: () => plusTard }));
    expect(bilan.envoyes).toBe(0);
    expect(campagne(c, id)).toMatchObject({ statut: "en_pause", pause_raison: "qualite_numero" });
  });

  it("s'arrête au-delà de 20 % d'échecs sur au moins 20 envois", async () => {
    const c = creerContexte({ limite: 25 });
    ajouterContacts(c, 25);
    const id = await preparerCampagne(c);
    await confirmerCampagne(c.base.client(), G, id, true, c.deps());
    c.envoyerModele.mockRejectedValue(Object.assign(new Error("invalide"), { code: 63003 }));
    const premier = await traiterCampagnes(c.base.client(), c.deps());
    expect(premier.echecs).toBe(22);
    // Aucun crédit gardé pour un envoi refusé.
    const debits = c.base.table("mouvements_credits").filter((m) => m.reference_type === "envoi_campagne");
    expect(debits.filter((m) => m.type === "debit")).toHaveLength(22);
    expect(debits.filter((m) => m.type === "remboursement")).toHaveLength(22);
    const second = await traiterCampagnes(c.base.client(), c.deps());
    expect(second.arretees).toBe(1);
    expect(campagne(c, id)).toMatchObject({ statut: "en_pause", pause_raison: "taux_echec" });
  });
});

describe("Crédits", () => {
  it("mode mesure : ne bloque jamais, le solde peut devenir négatif", async () => {
    const c = creerContexte({ mode: "mesure", solde: 0 });
    const r = await debiterCredits(c.base.client(), { gestionnaireId: G, montant: 4, motif: "test", module: "campagne", referenceType: "x", referenceId: "00000000-0000-4000-8000-aaaaaaaaaaaa" });
    expect(r).toMatchObject({ autorise: true, mode: "mesure" });
    expect(Number(c.base.table("comptes_credits")[0].solde)).toBe(-4);
  });

  it("mode actif : refus propre avec un message clair", async () => {
    const c = creerContexte({ mode: "actif", solde: 2 });
    const r = await debiterCredits(c.base.client(), { gestionnaireId: G, montant: 4, motif: "test", module: "campagne", referenceType: "x", referenceId: "00000000-0000-4000-8000-bbbbbbbbbbbb" });
    expect(r.autorise).toBe(false);
    expect(r.message).toMatch(/Solde de crédits insuffisant/);
    expect(Number(c.base.table("comptes_credits")[0].solde)).toBe(2);
    expect(c.base.table("mouvements_credits")).toHaveLength(0);
  });

  it("mode actif : une campagne s'arrête quand le solde est épuisé, et un message non livré est remboursé", async () => {
    const c = creerContexte({ mode: "actif", solde: 12 });
    ajouterContacts(c, 2);
    const id = await preparerCampagne(c); // test : 12 → 8
    await confirmerCampagne(c.base.client(), G, id, true, c.deps()); // 2 × 4 = 8 : suffisant
    await crediterManuellement(c.base.client(), { gestionnaireId: G, montant: -4, motif: "Ajustement", auteurId: G }); // 8 → 4
    const bilan = await traiterCampagnes(c.base.client(), c.deps());
    expect(bilan).toMatchObject({ envoyes: 1, arretees: 1 });
    expect(campagne(c, id)).toMatchObject({ statut: "en_pause", pause_raison: "solde_insuffisant" });
    expect(envoisDe(c, id).filter((e) => e.statut === "en_attente")).toHaveLength(1);
    expect(Number(c.base.table("comptes_credits")[0].solde)).toBe(0);

    const envoye = envoisDe(c, id).find((e) => e.statut === "envoye")!;
    await suivreStatutEnvoi(c.base.client(), String(envoye.identifiant_fournisseur), "non_livre", "30008", MAINTENANT);
    expect(Number(c.base.table("comptes_credits")[0].solde)).toBe(4);
    // Un second rappel de statut ne rembourse pas deux fois.
    await suivreStatutEnvoi(c.base.client(), String(envoye.identifiant_fournisseur), "non_livre", "30008", MAINTENANT);
    expect(Number(c.base.table("comptes_credits")[0].solde)).toBe(4);
  });

  it("mode actif : la confirmation est refusée si le solde ne couvre pas la campagne", async () => {
    const c = creerContexte({ mode: "actif", solde: 8 });
    ajouterContacts(c, 2);
    const id = await preparerCampagne(c); // 8 → 4, il faut 8
    await expect(confirmerCampagne(c.base.client(), G, id, true, c.deps())).rejects.toThrow(/insuffisant/);
  });
});

describe("Rappels de rendez-vous", () => {
  async function preparerRappel(c: Contexte) {
    const modele = c.base.inserer("modeles_whatsapp", {
      gestionnaire_id: G,
      channel_account_id: c.compteId,
      nom: "rappel_rdv",
      langue: "fr",
      categorie: "utilitaire",
      categorie_meta: null,
      corps: "Bonjour {{prenom}}, rappel de votre rendez-vous le {{date}} à {{heure}}.",
      variables: [],
      entete: null,
      pied: null,
      boutons: [],
      origine: "client",
      twilio_content_sid: "HX_rappel",
      statut: "approuve",
    });
    await enregistrerConfigRappel(
      c.base.client(),
      G,
      {
        actif: true,
        channelAccountId: c.compteId,
        modeleId: modele.id,
        delai: { mode: "veille", heure: "18:00" },
        variables: { prenom: { champ: "prenom", defaut: "cher client" }, date: { champ: "date_rdv", defaut: "" }, heure: { champ: "heure_rdv", defaut: "" } },
      },
      MAINTENANT
    );
    const [contactId] = ajouterContacts(c, 1, "inconnu");
    return contactId;
  }

  const evenement = (id: string, debut: string) => ({ id, titre: "Coupe", debut, fin: debut });
  const rappels = (c: Contexte) => c.base.table("envois_automatiques");

  it("calcule la veille à 18 h dans le fuseau de l'entreprise, et 2 h avant", () => {
    const debut = new Date("2026-12-12T09:00:00Z");
    expect(heureDuRappel(debut, { mode: "veille", heure: "18:00" }, "Africa/Dakar")?.toISOString()).toBe("2026-12-11T18:00:00.000Z");
    expect(heureDuRappel(debut, { mode: "veille", heure: "18:00" }, "Europe/Paris")?.toISOString()).toBe("2026-12-11T17:00:00.000Z");
    expect(heureDuRappel(debut, { mode: "avant", minutes: 120 }, "Africa/Dakar")?.toISOString()).toBe("2026-12-12T07:00:00.000Z");
  });

  it("refuse un modèle marketing pour les rappels", async () => {
    const c = creerContexte();
    await expect(
      enregistrerConfigRappel(c.base.client(), G, { actif: true, channelAccountId: c.compteId, modeleId: c.modeleId, variables: { prenom: { champ: "prenom", defaut: "x" } } })
    ).rejects.toThrow(/Utilitaire/);
  });

  it("n'envoie qu'un rappel par rendez-vous, replanifié si le rendez-vous est déplacé", async () => {
    const c = creerContexte();
    const contactId = await preparerRappel(c);
    const client = c.base.client();
    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("evt1", "2026-12-12T09:00:00Z"), source: "assistant" }, MAINTENANT);
    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("evt1", "2026-12-12T09:00:00Z"), source: "assistant" }, MAINTENANT);
    expect(rappels(c).filter((r) => r.statut === "prevu")).toHaveLength(1);
    expect(rappels(c)[0].prevu_le).toBe("2026-12-11T18:00:00.000Z");

    // Report au lendemain : l'ancien rappel est annulé, un nouveau est prévu.
    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("evt1", "2026-12-13T09:00:00Z"), source: "assistant" }, MAINTENANT);
    expect(rappels(c).map((r) => [r.statut, r.prevu_le])).toEqual([
      ["annule", "2026-12-11T18:00:00.000Z"],
      ["prevu", "2026-12-12T18:00:00.000Z"],
    ]);

    const heure = new Date("2026-12-12T18:01:00Z");
    const lireEvenement: LecteurEvenement = async () => ({ existe: true, debut: "2026-12-13T09:00:00Z" });
    const bilan = await traiterRappels(client, { ...c.deps({ maintenant: () => heure }), lireEvenement });
    expect(bilan.envoyes).toBe(1);
    expect(c.envoyerModele).toHaveBeenCalledTimes(1);
    expect(c.envoyerModele.mock.calls[0][1]).toMatchObject({ contentSid: "HX_rappel", variables: { "1": "Contact", "2": "dimanche 13 décembre", "3": "09:00" } });
    expect(c.base.table("mouvements_credits").find((m) => m.module === "rappel_rendez_vous")).toMatchObject({ type: "debit", montant: 1 });
    expect(c.base.table("couts_messages").find((x) => x.nature === "rappel")).toBeTruthy();

    // Ni deuxième passage, ni nouveau report après l'envoi : jamais deux rappels.
    await traiterRappels(client, { ...c.deps({ maintenant: () => heure }), lireEvenement });
    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("evt1", "2026-12-14T09:00:00Z"), source: "assistant" }, heure);
    expect(c.envoyerModele).toHaveBeenCalledTimes(1);
    expect(rappels(c).filter((r) => r.statut === "prevu")).toHaveLength(0);
  });

  it("annule le rappel si le rendez-vous est annulé, supprimé ou déplacé dans Google Calendar", async () => {
    const c = creerContexte();
    const contactId = await preparerRappel(c);
    const client = c.base.client();
    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("annule", "2026-12-12T09:00:00Z"), source: "dashboard" }, MAINTENANT);
    await annulerRendezVous(client, G, "annule", MAINTENANT);
    expect(rappels(c)[0]).toMatchObject({ statut: "annule", motif: "Rendez-vous annulé" });

    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("supprime", "2026-12-12T10:00:00Z"), source: "dashboard" }, MAINTENANT);
    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("deplace", "2026-12-12T11:00:00Z"), source: "dashboard" }, MAINTENANT);
    const heure = new Date("2026-12-11T18:01:00Z");
    const lireEvenement: LecteurEvenement = async (_g, evt) => (evt === "supprime" ? { existe: false, debut: null } : { existe: true, debut: "2026-12-15T11:00:00Z" });
    const bilan = await traiterRappels(client, { ...c.deps({ maintenant: () => heure }), lireEvenement });
    expect(bilan).toMatchObject({ envoyes: 0, annules: 1, replanifies: 1 });
    expect(c.envoyerModele).not.toHaveBeenCalled();
    const rdv = c.base.table("rendez_vous");
    expect(rdv.find((r) => r.evenement_id === "supprime")!.statut).toBe("annule");
    expect(rdv.find((r) => r.evenement_id === "deplace")!.debut).toBe("2026-12-15T11:00:00.000Z");
    expect(rappels(c).filter((r) => r.statut === "prevu").map((r) => r.prevu_le)).toEqual(["2026-12-14T18:00:00.000Z"]);
  });

  it("ne relance pas un contact désinscrit (STOP)", async () => {
    const c = creerContexte();
    const contactId = await preparerRappel(c);
    const client = c.base.client();
    const tel = c.base.table("contacts").find((x) => x.id === contactId)!.telephone;
    c.base.inserer("exclusions_whatsapp", { gestionnaire_id: G, telephone: tel });
    await enregistrerRendezVous(client, { gestionnaireId: G, contactId, evenement: evenement("evt", "2026-12-12T09:00:00Z"), source: "assistant" }, MAINTENANT);
    const heure = new Date("2026-12-11T18:01:00Z");
    await traiterRappels(client, { ...c.deps({ maintenant: () => heure }), lireEvenement: async () => "inconnu" });
    expect(c.envoyerModele).not.toHaveBeenCalled();
    expect(rappels(c)[0]).toMatchObject({ statut: "ignore", motif: "Contact désinscrit (STOP)" });
  });
});
