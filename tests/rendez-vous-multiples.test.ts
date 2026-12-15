import { describe, expect, it, vi } from "vitest";
import type OpenAI from "openai";
import { BaseMemoire } from "./base-memoire";
import type { EvenementGoogle } from "@/lib/integrations/google-calendar";
import type { ApiAgenda } from "@/lib/agenda/rendez-vous";
import { synchroniserRendezVous } from "@/lib/agenda/rendez-vous";
import { executerOutilRendezVous, OUTILS_RENDEZ_VOUS } from "@/lib/assistant/outils-rendezvous";
import {
  construireSystemPrompt,
  echecsOutilsDepuisHistorique,
  genererReponseAssistant,
  MESSAGE_ECHEC_OUTIL,
  type DependancesAssistant,
  type ParametresAssistant,
} from "@/lib/assistant/ia";
import { traiterActionAgenda } from "@/lib/dashboard/actions-agenda";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";

// ============================================================================
// Rendez-vous multiples d'un même contact : l'assistant liste les
// rendez-vous (identifiant + date en clair), reporte ou annule celui que le
// client désigne par son identifiant, s'arrête après deux échecs d'un même
// outil ; l'entreprise déplace ou annule depuis l'Agenda ; un changement
// fait directement dans Google Agenda est répercuté par la tâche planifiée.
// ============================================================================

const G = "55555555-5555-4555-8555-555555555555";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const AUTRE_CONTACT = "77777777-7777-4777-8777-777777777777";
const RDV_16 = "a5edfff6-1e27-4bd7-a807-ca3bc55e2799";
const RDV_25 = "fd7a2ade-ac0d-4ab1-9447-0e67f5f61773";
const RDV_AUTRE = "88888888-8888-4888-8888-888888888888";
const EV_16 = "1rhg970f69d5155ej01s2p2j5o";
const EV_25 = "nepe7nmk1f3ruo0utg0k9cqjl8";
const EV_AUTRE = "autrecontact0000000000000";
const CONFIG = "99999999-9999-4999-8999-999999999999";
// Mardi 15 décembre 2026, 17 h à Dakar (UTC+0).
const MAINTENANT = new Date("2026-12-15T17:00:00Z");

type EvenementFaux = EvenementGoogle & { contactId?: string };

// Faux Google Agenda en mémoire.
function fauxGoogle(evenements: EvenementFaux[]) {
  const evs = new Map(evenements.map((e) => [e.id, { ...e }]));
  const appels: string[] = [];
  const api: ApiAgenda = {
    lister: async (debut, fin) =>
      [...evs.values()].filter((e) => new Date(e.debut) < new Date(fin) && new Date(e.fin) > new Date(debut)),
    creer: async (e) => {
      const ev = { id: `cree${evs.size}`, titre: e.titre, debut: e.debutISO, fin: e.finISO, description: null, lieu: null, contactId: e.contactId };
      evs.set(ev.id, ev);
      return ev;
    },
    listerDuContact: async (contactId) =>
      [...evs.values()].filter((e) => e.contactId === contactId && new Date(e.debut) >= MAINTENANT).sort((a, b) => a.debut.localeCompare(b.debut)),
    lire: async (id) => evs.get(id) ?? null,
    deplacer: async (id, debutISO, finISO) => {
      appels.push(`deplacer:${id}`);
      const e = evs.get(id);
      if (!e) throw new Error("404");
      e.debut = debutISO;
      e.fin = finISO;
      return { ...e };
    },
    supprimer: async (id) => {
      appels.push(`supprimer:${id}`);
      evs.delete(id);
    },
  };
  return { api, evs, appels };
}

function ev(id: string, debut: string, fin: string, contactId?: string, titre = "Démonstration"): EvenementFaux {
  return { id, titre, debut, fin, description: null, lieu: null, contactId };
}

// Base avec les deux rendez-vous du contact, un rendez-vous d'un autre
// contact et les rappels actifs (60 minutes avant).
function preparer() {
  const base = new BaseMemoire({
    envois_automatiques: [{ colonnes: ["message_automatique_id", "rendez_vous_id"], si: (l) => ["prevu", "envoi", "envoye"].includes(String(l.statut)) }],
    rendez_vous: [{ colonnes: ["gestionnaire_id", "fournisseur", "evenement_id"] }],
  });
  base.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar" });
  base.inserer("messages_automatiques", {
    id: CONFIG,
    gestionnaire_id: G,
    type: "rappel_rendez_vous",
    actif: true,
    channel_account_id: null,
    modele_id: null,
    delai: { mode: "avant", minutes: 60 },
    variables: {},
  });
  const rdv = (id: string, evenement: string, debut: string, fin: string, contact = CONTACT) =>
    base.inserer("rendez_vous", {
      id,
      gestionnaire_id: G,
      contact_id: contact,
      fournisseur: "google_calendar",
      evenement_id: evenement,
      titre: "Démonstration",
      debut,
      fin,
      statut: "prevu",
      source: "assistant",
      verifie_le: null,
    });
  rdv(RDV_16, EV_16, "2026-12-16T10:00:00.000Z", "2026-12-16T10:30:00.000Z");
  rdv(RDV_25, EV_25, "2026-12-25T10:00:00.000Z", "2026-12-25T10:30:00.000Z");
  rdv(RDV_AUTRE, EV_AUTRE, "2026-12-18T10:00:00.000Z", "2026-12-18T10:30:00.000Z", AUTRE_CONTACT);
  for (const [r, debut, prevu] of [
    [RDV_16, "2026-12-16T10:00:00.000Z", "2026-12-16T09:00:00.000Z"],
    [RDV_25, "2026-12-25T10:00:00.000Z", "2026-12-25T09:00:00.000Z"],
  ]) {
    base.inserer("envois_automatiques", {
      gestionnaire_id: G,
      message_automatique_id: CONFIG,
      rendez_vous_id: r,
      contact_id: CONTACT,
      prevu_le: prevu,
      debut_reference: debut,
      statut: "prevu",
    });
  }
  const google = fauxGoogle([
    ev(EV_16, "2026-12-16T10:00:00.000Z", "2026-12-16T10:30:00.000Z", CONTACT),
    ev(EV_25, "2026-12-25T10:00:00.000Z", "2026-12-25T10:30:00.000Z", CONTACT),
    ev(EV_AUTRE, "2026-12-18T10:00:00.000Z", "2026-12-18T10:30:00.000Z", AUTRE_CONTACT),
    // Un autre engagement de l'entreprise le 16 à 16 h.
    ev("reunion", "2026-12-16T16:00:00.000Z", "2026-12-16T17:00:00.000Z", undefined, "Réunion d'équipe"),
  ]);
  const client = base.client();
  const outil = (nom: string, args: Record<string, unknown> = {}, contactId = CONTACT) =>
    executerOutilRendezVous(nom, JSON.stringify(args), { gestionnaireId: G, contactId, maintenant: MAINTENANT }, { supabase: client, api: google.api, fuseau: "Africa/Dakar" }).then(
      (r) => JSON.parse(r) as Record<string, unknown>
    );
  const ligne = (id: string) => base.table("rendez_vous").find((l) => l.id === id)!;
  const rappels = (id: string) => base.table("envois_automatiques").filter((e) => e.rendez_vous_id === id);
  return { base, client, google, outil, ligne, rappels };
}

describe("Assistant : plusieurs rendez-vous pour un même contact", () => {
  it("lister_rendez_vous renvoie identifiants, dates en clair et invite à demander lequel", async () => {
    const { outil } = preparer();
    const r = await outil("lister_rendez_vous");
    expect(r.succes).toBe(true);
    expect(r.nombre).toBe(2);
    const liste = r.rendez_vous as Record<string, string>[];
    expect(liste.map((x) => x.rendez_vous_id)).toEqual([RDV_16, RDV_25]);
    expect(liste[0].quand).toBe("mercredi 16 décembre 2026 à 10:00");
    expect(liste[1].quand).toBe("vendredi 25 décembre 2026 à 10:00");
    expect(liste[0]).toMatchObject({ date: "2026-12-16", heure: "10:00", heure_fin: "10:30", titre: "Démonstration", statut: "prévu" });
    expect(String(r.message)).toMatch(/demande au client lequel/);
    // Aucun rendez-vous d'un autre contact.
    expect(liste.some((x) => x.rendez_vous_id === RDV_AUTRE)).toBe(false);
  });

  it("une date à la place de l'identifiant (le bug de production) est refusée sans toucher à l'agenda", async () => {
    const { outil, google } = preparer();
    const r = await outil("annuler_ou_reporter_rendez_vous", { rendez_vous_id: "2026-12-16 15:00", action: "reporter", nouvelle_date: "2026-12-16", nouvelle_heure: "15:00" });
    expect(r.succes).toBe(false);
    expect(String(r.erreur)).toMatch(/lister_rendez_vous/);
    const sansId = await outil("annuler_ou_reporter_rendez_vous", { action: "annuler" });
    expect(sansId.succes).toBe(false);
    expect(google.appels).toEqual([]);
  });

  it("le rendez-vous d'un autre contact ne peut pas être modifié", async () => {
    const { outil, google, ligne } = preparer();
    const r = await outil("annuler_ou_reporter_rendez_vous", { rendez_vous_id: RDV_AUTRE, action: "annuler" });
    expect(r.succes).toBe(false);
    expect(google.appels).toEqual([]);
    expect(ligne(RDV_AUTRE).statut).toBe("prevu");
  });

  it("report : événement Google déplacé, ligne mise à jour, rappel replanifié", async () => {
    const { outil, google, ligne, rappels } = preparer();
    const r = await outil("annuler_ou_reporter_rendez_vous", { rendez_vous_id: RDV_16, action: "reporter", nouvelle_date: "2026-12-16", nouvelle_heure: "15:00" });
    expect(r.succes).toBe(true);
    expect(r.evenement_id).toBe(EV_16);
    expect(String(r.message)).toContain("mercredi 16 décembre 2026 à 15:00");
    expect(google.evs.get(EV_16)).toMatchObject({ debut: "2026-12-16T15:00:00.000Z", fin: "2026-12-16T15:30:00.000Z" });
    expect(ligne(RDV_16)).toMatchObject({ debut: "2026-12-16T15:00:00.000Z", fin: "2026-12-16T15:30:00.000Z", statut: "prevu" });
    const r16 = rappels(RDV_16);
    expect(r16.find((e) => e.statut === "annule")?.motif).toBe("Rendez-vous déplacé");
    expect(r16.find((e) => e.statut === "prevu")).toMatchObject({ prevu_le: "2026-12-16T14:00:00.000Z", debut_reference: "2026-12-16T15:00:00.000Z" });
    // L'autre rendez-vous n'a pas bougé.
    expect(ligne(RDV_25).debut).toBe("2026-12-25T10:00:00.000Z");
    expect(google.evs.get(EV_25)?.debut).toBe("2026-12-25T10:00:00.000Z");
  });

  it("report sur un créneau occupé : refus avec des créneaux libres proches, rien n'est déplacé", async () => {
    const { outil, google, ligne } = preparer();
    const r = await outil("annuler_ou_reporter_rendez_vous", { rendez_vous_id: RDV_16, action: "reporter", nouvelle_date: "2026-12-16", nouvelle_heure: "16:00" });
    expect(r.succes).toBe(false);
    expect(r.disponible).toBe(false);
    expect((r.creneaux_libres_proches as string[]).length).toBeGreaterThan(0);
    expect(r.creneaux_libres_proches).not.toContain("16:00");
    expect(google.appels).toEqual([]);
    expect(ligne(RDV_16).debut).toBe("2026-12-16T10:00:00.000Z");
  });

  it("report vers un créneau passé : refusé", async () => {
    const { outil, google } = preparer();
    const r = await outil("annuler_ou_reporter_rendez_vous", { rendez_vous_id: RDV_16, action: "reporter", nouvelle_date: "2026-12-15", nouvelle_heure: "09:00" });
    expect(r.succes).toBe(false);
    expect(String(r.erreur)).toMatch(/déjà passé/);
    expect(google.appels).toEqual([]);
  });

  it("annulation : événement supprimé de Google, ligne annulée, rappel annulé", async () => {
    const { outil, google, ligne, rappels } = preparer();
    const r = await outil("annuler_ou_reporter_rendez_vous", { rendez_vous_id: RDV_25, action: "annuler" });
    expect(r.succes).toBe(true);
    expect(String(r.message)).toContain("vendredi 25 décembre 2026 à 10:00");
    expect(google.evs.has(EV_25)).toBe(false);
    expect(ligne(RDV_25).statut).toBe("annule");
    expect(rappels(RDV_25).every((e) => e.statut === "annule")).toBe(true);
    expect(ligne(RDV_16).statut).toBe("prevu");
    // Plus qu'un seul rendez-vous listé.
    const liste = await outil("lister_rendez_vous");
    expect(liste.nombre).toBe(1);
  });

  it("l'outil et les consignes : lister avant d'agir, rendez_vous_id obligatoire", () => {
    const noms = OUTILS_RENDEZ_VOUS.map((o) => (o.type === "function" ? o.function.name : ""));
    expect(noms).toContain("lister_rendez_vous");
    const annuler = OUTILS_RENDEZ_VOUS.find((o) => o.type === "function" && o.function.name === "annuler_ou_reporter_rendez_vous");
    const params = annuler && annuler.type === "function" ? (annuler.function.parameters as { required: string[] }) : { required: [] };
    expect(params.required).toEqual(["rendez_vous_id", "action"]);
    const prompt = construireSystemPrompt(PARAMETRES, null, true, CAPACITES_WHATSAPP, MAINTENANT, "Africa/Dakar");
    expect(prompt).toMatch(/appelle TOUJOURS d'abord lister_rendez_vous/);
    expect(prompt).toMatch(/demande-lui lequel/);
  });
});

const PARAMETRES: ParametresAssistant = {
  assistant_nom: "Mohamed",
  assistant_prompt: "Prends des rendez-vous de démonstration.",
  assistant_ton: "professionnel",
  outil_faq_actif: true,
  outil_prise_rdv_actif: true,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
};

type Requete = Parameters<NonNullable<DependancesAssistant["creerCompletion"]>>[0];

function fauxModele(reponses: ({ texte: string } | { outils: { nom: string; args: Record<string, unknown> }[] })[]) {
  let i = 0;
  return vi.fn(async (r: Requete) => {
    void r;
    const rep = reponses[Math.min(i++, reponses.length - 1)];
    const message =
      "texte" in rep
        ? { role: "assistant", content: rep.texte, refusal: null }
        : {
            role: "assistant",
            content: null,
            refusal: null,
            tool_calls: rep.outils.map((o, n) => ({ id: `appel-${i}-${n}`, type: "function", function: { name: o.nom, arguments: JSON.stringify(o.args) } })),
          };
    return { id: `c-${i}`, choices: [{ index: 0, finish_reason: "texte" in rep ? "stop" : "tool_calls", message }] } as unknown as OpenAI.Chat.Completions.ChatCompletion;
  });
}

const contexte = (extra: Partial<Parameters<typeof genererReponseAssistant>[3]> = {}) => ({
  gestionnaireId: G,
  contactId: CONTACT,
  googleCalendarConnecte: true,
  capacites: CAPACITES_WHATSAPP,
  fuseau: "Africa/Dakar",
  maintenant: MAINTENANT,
  ...extra,
});

const ECHEC = JSON.stringify({ succes: false, erreur: "rendez_vous_id manquant ou inconnu." });
const REPORT = { nom: "annuler_ou_reporter_rendez_vous", args: { rendez_vous_id: "2026-12-16 15:00", action: "reporter" } };

describe("Assistant : un outil qui échoue deux fois de suite", () => {
  it("dans le même tour : arrêt, explication simple et transfert à l'équipe", async () => {
    const creerCompletion = fauxModele([{ outils: [REPORT] }, { outils: [REPORT] }, { outils: [REPORT] }, { texte: "C'est noté." }]);
    const executerOutil = vi.fn(async () => ECHEC);
    const r = await genererReponseAssistant(PARAMETRES, null, [{ direction: "entrant", contenu: "Décalez mon rdv de demain à 15h" }], contexte(), { creerCompletion, executerOutil });
    expect(executerOutil).toHaveBeenCalledTimes(2);
    expect(r.texte).toBe(MESSAGE_ECHEC_OUTIL);
    expect(r.transfert?.raison).toBe("hors_competence");
    expect(r.outils?.map((t) => t.succes)).toEqual([false, false]);
  });

  it("sur deux messages : l'échec du tour précédent compte", async () => {
    const historique = [
      { auteur: "client", contenu: "Décalez mon rdv" },
      { auteur: "ia", contenu: "Pouvez-vous préciser ?", metadonnees: { outils: [{ outil: "annuler_ou_reporter_rendez_vous", succes: false }] } },
      { auteur: "client", contenu: "Celui de demain, à 15h" },
    ];
    const echecs = echecsOutilsDepuisHistorique(historique);
    expect(echecs).toEqual({ annuler_ou_reporter_rendez_vous: 1 });
    const creerCompletion = fauxModele([{ outils: [REPORT] }, { texte: "Je réessaie." }]);
    const executerOutil = vi.fn(async () => ECHEC);
    const r = await genererReponseAssistant(PARAMETRES, null, [{ direction: "entrant", contenu: "Celui de demain, à 15h" }], contexte({ echecsOutils: echecs }), { creerCompletion, executerOutil });
    expect(executerOutil).toHaveBeenCalledTimes(1);
    expect(r.texte).toBe(MESSAGE_ECHEC_OUTIL);
    expect(r.transfert).toBeDefined();
  });

  it("un succès, un créneau occupé ou une intervention de l'équipe ne comptent pas comme échecs", () => {
    expect(
      echecsOutilsDepuisHistorique([
        { auteur: "ia", contenu: "x", metadonnees: { outils: [{ outil: "annuler_ou_reporter_rendez_vous", succes: false }] } },
        { auteur: "ia", contenu: "y", metadonnees: { outils: [{ outil: "annuler_ou_reporter_rendez_vous", succes: true }] } },
      ])
    ).toEqual({ annuler_ou_reporter_rendez_vous: 0 });
    expect(
      echecsOutilsDepuisHistorique([
        { auteur: "ia", contenu: "x", metadonnees: { outils: [{ outil: "annuler_ou_reporter_rendez_vous", succes: false, indisponible: true }] } },
      ])
    ).toEqual({});
    expect(
      echecsOutilsDepuisHistorique([
        { auteur: "ia", contenu: "x", metadonnees: { outils: [{ outil: "lister_rendez_vous", succes: false }] } },
        { auteur: "humain", contenu: "Je m'en occupe" },
      ])
    ).toEqual({});
  });

  it("créneau occupé deux fois : l'assistant continue à proposer d'autres créneaux", async () => {
    const occupe = JSON.stringify({ succes: false, disponible: false, erreur: "Ce nouveau créneau n'est pas libre", creneaux_libres_proches: ["11:00"] });
    const creerCompletion = fauxModele([{ outils: [REPORT] }, { outils: [REPORT] }, { texte: "Ce créneau n'est pas libre, 11 h vous convient-il ?" }]);
    const r = await genererReponseAssistant(PARAMETRES, null, [{ direction: "entrant", contenu: "à 16h" }], contexte(), { creerCompletion, executerOutil: vi.fn(async () => occupe) });
    expect(r.transfert).toBeUndefined();
    expect(r.texte).toMatch(/11 h/);
  });
});

describe("Agenda du dashboard : l'entreprise déplace ou annule un rendez-vous", () => {
  it("déplacer : Google Agenda, ligne et rappel mis à jour", async () => {
    const { client, google, ligne, rappels } = preparer();
    const reponse = await traiterActionAgenda("agenda.deplacer", { evenementId: EV_25, date: "2026-12-26", heureDebut: "11:00", heureFin: "12:00" }, G, client, {
      api: google.api,
      maintenant: MAINTENANT,
    });
    const corps = await reponse.json();
    expect(reponse.status).toBe(200);
    expect(corps.ok).toBe(true);
    expect(google.evs.get(EV_25)).toMatchObject({ debut: "2026-12-26T11:00:00.000Z", fin: "2026-12-26T12:00:00.000Z" });
    expect(ligne(RDV_25)).toMatchObject({ debut: "2026-12-26T11:00:00.000Z", fin: "2026-12-26T12:00:00.000Z", source: "assistant" });
    expect(rappels(RDV_25).find((e) => e.statut === "prevu")?.prevu_le).toBe("2026-12-26T10:00:00.000Z");
  });

  it("annuler : supprimé de Google, ligne et rappel annulés", async () => {
    const { client, google, ligne, rappels } = preparer();
    const reponse = await traiterActionAgenda("agenda.annuler", { evenementId: EV_16 }, G, client, { api: google.api, maintenant: MAINTENANT });
    expect(reponse.status).toBe(200);
    expect(google.evs.has(EV_16)).toBe(false);
    expect(ligne(RDV_16).statut).toBe("annule");
    expect(rappels(RDV_16).every((e) => e.statut === "annule")).toBe(true);
  });

  it("un événement sans contact (créé hors AkilAI) se déplace aussi", async () => {
    const { client, google } = preparer();
    const reponse = await traiterActionAgenda("agenda.deplacer", { evenementId: "reunion", date: "2026-12-17", heureDebut: "09:00", heureFin: "10:00" }, G, client, {
      api: google.api,
      maintenant: MAINTENANT,
    });
    expect(reponse.status).toBe(200);
    expect(google.evs.get("reunion")?.debut).toBe("2026-12-17T09:00:00.000Z");
  });

  it("refus : agenda non connecté, identifiant invalide, créneau passé, événement déjà supprimé", async () => {
    const { client, google, ligne } = preparer();
    expect((await traiterActionAgenda("agenda.annuler", { evenementId: EV_16 }, G, client, { api: null })).status).toBe(409);
    expect((await traiterActionAgenda("agenda.annuler", { evenementId: "../x" }, G, client, { api: google.api })).status).toBe(404);
    const passe = await traiterActionAgenda("agenda.deplacer", { evenementId: EV_16, date: "2026-12-14", heureDebut: "10:00", heureFin: "10:30" }, G, client, {
      api: google.api,
      maintenant: MAINTENANT,
    });
    expect(passe.status).toBe(400);
    expect((await passe.json()).error).toMatch(/déjà passé/);
    google.evs.delete(EV_16);
    const supprime = await traiterActionAgenda("agenda.deplacer", { evenementId: EV_16, date: "2026-12-17", heureDebut: "10:00", heureFin: "10:30" }, G, client, {
      api: google.api,
      maintenant: MAINTENANT,
    });
    expect(supprime.status).toBe(404);
    expect(ligne(RDV_16).statut).toBe("annule");
  });
});

describe("Synchronisation avec Google Agenda (tâche planifiée)", () => {
  it("supprimé dans Google → ligne et rappel annulés ; déplacé → ligne mise à jour et rappel replanifié", async () => {
    const { client, google, ligne, rappels } = preparer();
    google.evs.delete(EV_16);
    const e25 = google.evs.get(EV_25)!;
    e25.debut = "2026-12-27T14:00:00.000Z";
    e25.fin = "2026-12-27T15:00:00.000Z";
    const bilan = await synchroniserRendezVous(client, { maintenant: () => MAINTENANT, apiPour: async () => google.api });
    expect(bilan).toMatchObject({ annules: 1, deplaces: 1, erreurs: 0 });
    expect(ligne(RDV_16).statut).toBe("annule");
    expect(rappels(RDV_16).every((e) => e.statut === "annule")).toBe(true);
    expect(ligne(RDV_25)).toMatchObject({ debut: "2026-12-27T14:00:00.000Z", fin: "2026-12-27T15:00:00.000Z", statut: "prevu" });
    expect(rappels(RDV_25).find((e) => e.statut === "prevu")?.prevu_le).toBe("2026-12-27T13:00:00.000Z");
    expect(ligne(RDV_AUTRE).verifie_le).toBe(MAINTENANT.toISOString());
    // Passage suivant dans les 10 minutes : rien n'est relu.
    const lire = vi.spyOn(google.api, "lire");
    await synchroniserRendezVous(client, { maintenant: () => new Date(MAINTENANT.getTime() + 5 * 60_000), apiPour: async () => google.api });
    expect(lire).not.toHaveBeenCalled();
  });

  it("agenda non connecté : la ligne reste telle quelle", async () => {
    const { client, ligne } = preparer();
    const bilan = await synchroniserRendezVous(client, { maintenant: () => MAINTENANT, apiPour: async () => null });
    expect(bilan.verifies).toBe(0);
    expect(ligne(RDV_16)).toMatchObject({ statut: "prevu", verifie_le: null });
  });
});
