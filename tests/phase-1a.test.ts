import { beforeAll, describe, expect, it, vi } from "vitest";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import { reprendreConversationsEchues, mettreIaEnPause, dateReprise } from "@/lib/canaux/conversations";
import { CAPACITES_WHATSAPP, messageCommunDepuisTwilio } from "@/lib/canaux/whatsapp";
import { adapterAuCanal, MESSAGE_TRANSFERT } from "@/lib/assistant/ia";
import {
  alerteDue,
  ALERTE_AUCUN_ENTRANT_APRES_CONNEXION,
  ALERTE_ECHOS_SANS_ENTRANT,
  verifierSurveillance,
  type NumeroSurveille,
} from "@/lib/whatsapp/surveillance";
import { creerFauxSupabase, type AppelSupabase } from "./faux-supabase";

beforeAll(() => {
  process.env.TWILIO_ACCOUNT_SID = "AC00000000000000000000000000000000";
  process.env.TWILIO_AUTH_TOKEN = "jeton-de-test";
});

const SID = "SM77777777777777777777777777777777";
const NOUS = "whatsapp:+221781863880";
const CLIENT = "whatsapp:+221770000001";

function conversation(autres: Record<string, unknown> = {}) {
  return {
    id: "conv-1",
    gestionnaire_id: "g-1",
    contact_id: "c-1",
    canal: "whatsapp",
    channel_account_id: "canal-1",
    statut: "ouvert",
    ia_active: true,
    ia_pause_raison: null,
    ia_pause_le: null,
    ia_reprise_prevue_le: null,
    // Le message entrant vient d'arriver : fenêtre de 24 h ouverte.
    dernier_entrant_le: new Date().toISOString(),
    non_lus: 0,
    ...autres,
  };
}

const AUTOMATISATION = {
  id: "auto-1",
  gestionnaire_id: "g-1",
  statut: "actif",
  nom: "Awa",
  prompt: "",
  ton: "amical",
  outil_faq_actif: true,
  outil_prise_rdv_actif: false,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: ["réclamation", "remboursement", "gros montant"],
  delai_reprise_ia_minutes: 120,
};

// Faux Supabase pour un message entrant Twilio vers notre numéro.
function fauxEntrant(conv: Record<string, unknown>) {
  return creerFauxSupabase((appel: AppelSupabase) => {
    if (appel.rpc === "reserver_evenement_webhook") {
      return {
        data: [
          {
            id: "evt-1",
            fournisseur: "twilio",
            type_evenement: "message",
            identifiant_fournisseur: SID,
            compte_fournisseur: "AC00000000000000000000000000000000",
            tentatives: 1,
            charge_utile: {
              MessageSid: SID,
              From: CLIENT,
              To: NOUS,
              Body: "Bonjour, vous êtes ouverts ?",
              NumMedia: "0",
              ProfileName: "Awa",
              ReferralSourceType: "ad",
              ReferralHeadline: "Promo",
            },
          },
        ],
      };
    }
    if (appel.table === "automatisations") {
      const numeros = (appel.filtres.find(([nom]) => nom === "in")?.[2] as string[] | undefined) ?? [];
      return numeros.includes(NOUS) ? { data: AUTOMATISATION } : { data: null };
    }
    if (appel.table === "contacts" && appel.operation === "select") return { data: { id: "c-1", nom: "Awa" } };
    if (appel.table === "channel_accounts" && appel.operation === "select") return { data: { id: "canal-1" } };
    if (appel.table === "conversations" && appel.operation === "select") return { data: conv };
    if (appel.table === "messages" && appel.operation === "insert") return { data: { id: "msg-x" } };
    if (appel.table === "messages" && appel.operation === "select") {
      // Dédoublonnage (maybeSingle) : message jamais vu ; historique : liste.
      return appel.unique ? { data: null } : { data: [{ direction: "entrant", auteur: "client", type: "texte", contenu: "Bonjour" }] };
    }
    return {};
  });
}

const insertionsMessages = (appels: AppelSupabase[]) =>
  appels.filter((a) => a.table === "messages" && a.operation === "insert").map((a) => a.valeurs as Record<string, unknown>);

describe("format commun (connecteur WhatsApp)", () => {
  it("traduit un message Twilio : client, numéro, publicité d'origine, sans numéro dans les métadonnées", () => {
    const m = messageCommunDepuisTwilio({
      MessageSid: SID,
      From: CLIENT,
      To: NOUS,
      Body: "Bonjour",
      NumMedia: "0",
      ReferralSourceUrl: "https://fb.me/pub",
      ReferralHeadline: "Promo",
    });
    expect(m).toMatchObject({
      canal: "whatsapp",
      direction: "entrant",
      auteur: "client",
      type: "texte",
      contenu: "Bonjour",
      identifiantFournisseur: SID,
      cible: { identifiantContact: "+221770000001", identifiantCompte: "+221781863880" },
      metadonnees: { publicite: { source_url: "https://fb.me/pub", titre: "Promo" } },
    });
    expect(JSON.stringify(m?.metadonnees)).not.toContain("221770000001");
  });

  it("reconnaît les médias (image, document, vocal)", () => {
    const base = { MessageSid: SID, From: CLIENT, To: NOUS, NumMedia: "1", MediaUrl0: "https://api.twilio.com/m" };
    expect(messageCommunDepuisTwilio({ ...base, MediaContentType0: "image/jpeg" })?.type).toBe("image");
    expect(messageCommunDepuisTwilio({ ...base, MediaContentType0: "application/pdf" })?.type).toBe("document");
    expect(messageCommunDepuisTwilio({ ...base, MediaContentType0: "audio/ogg" })?.type).toBe("audio");
  });

  it("adapte la réponse au canal : pas de markdown, longueur maximale", () => {
    expect(adapterAuCanal("**Ouvert** demain", CAPACITES_WHATSAPP)).toBe("Ouvert demain");
    expect(adapterAuCanal("x".repeat(5000), CAPACITES_WHATSAPP)).toHaveLength(4096);
  });
});

describe("message entrant de bout en bout", () => {
  it("enregistre le message au format commun dans sa conversation, répond via Twilio et note le dernier entrant", async () => {
    const { client, appels } = fauxEntrant(conversation());
    const genererReponse = vi.fn().mockResolvedValue({ texte: "Oui, jusqu'à 19 h." });
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM99999999999999999999999999999999", statut: "queued" });

    const resultat = await traiterEvenementWebhook("evt-1", {
      supabase: client,
      genererReponse,
      envoyer,
      googleCalendarConnecte: async () => false,
    });

    expect(resultat).toBe("traite");
    const [entrant, sortant] = insertionsMessages(appels);
    expect(entrant).toMatchObject({
      conversation_id: "conv-1",
      canal: "whatsapp",
      direction: "entrant",
      auteur: "client",
      type: "texte",
      identifiant_fournisseur: SID,
      metadonnees: { fournisseur: "twilio", nom_profil: "Awa", publicite: { source_type: "ad", titre: "Promo" } },
    });
    expect(sortant).toMatchObject({ conversation_id: "conv-1", direction: "sortant", auteur: "ia", contenu: "Oui, jusqu'à 19 h." });
    // Récapitulatif de conversation : entrant compté (non lus, dernier entrant).
    const activite = appels.find((a) => a.rpc === "enregistrer_activite_conversation");
    expect(activite?.args).toMatchObject({ p_conversation: "conv-1", p_entrant: true });
    // Assistant indépendant du canal : il reçoit les capacités WhatsApp.
    expect(genererReponse.mock.calls[0][3]).toMatchObject({ capacites: { libelle: "WhatsApp", longueurMax: 4096 } });
    expect(envoyer).toHaveBeenCalledWith({ type: "principal" }, expect.objectContaining({ to: CLIENT, from: NOUS }));
    // Surveillance : dernier entrant Twilio noté, alerte effacée.
    const surveillance = appels.find((a) => a.table === "channel_accounts" && a.operation === "update");
    expect(surveillance?.valeurs).toMatchObject({ alerte_surveillance: null });
    expect(surveillance?.valeurs).toHaveProperty("dernier_entrant_twilio_le");
  });

  it("pendant la pause, le message est enregistré (non lu) mais l'IA ne répond pas, même hors horaires", async () => {
    const enPause = conversation({
      ia_active: false,
      ia_pause_raison: "echo_humain",
      ia_pause_le: new Date().toISOString(),
      ia_reprise_prevue_le: new Date(Date.now() + 60 * 60_000).toISOString(),
    });
    const { client, appels } = fauxEntrant(enPause);
    const genererReponse = vi.fn();
    const envoyer = vi.fn();

    expect(await traiterEvenementWebhook("evt-1", { supabase: client, genererReponse, envoyer })).toBe("traite");
    expect(insertionsMessages(appels)).toHaveLength(1);
    expect(appels.find((a) => a.rpc === "enregistrer_activite_conversation")?.args).toMatchObject({ p_entrant: true });
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).not.toHaveBeenCalled();
    expect(appels.some((a) => a.table === "programmations")).toBe(false);
  });

  it("si la reprise prévue est passée, l'IA reprend d'elle-même et répond", async () => {
    const echue = conversation({
      ia_active: false,
      ia_pause_raison: "echo_humain",
      ia_pause_le: new Date(Date.now() - 3 * 3600_000).toISOString(),
      ia_reprise_prevue_le: new Date(Date.now() - 3600_000).toISOString(),
    });
    const { client, appels } = fauxEntrant(echue);
    const genererReponse = vi.fn().mockResolvedValue({ texte: "Me revoilà." });
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM1", statut: "queued" });

    await traiterEvenementWebhook("evt-1", { supabase: client, genererReponse, envoyer, googleCalendarConnecte: async () => false });
    const reprise = appels.find((a) => a.table === "conversations" && a.operation === "update");
    expect(reprise?.valeurs).toMatchObject({ ia_active: true, ia_pause_raison: null, ia_reprise_prevue_le: null });
    expect(envoyer).toHaveBeenCalledTimes(1);
  });

  it("transfert par l'outil : phrase fixe envoyée, IA en pause, notification du dashboard", async () => {
    const { client, appels } = fauxEntrant(conversation());
    const genererReponse = vi.fn().mockResolvedValue({
      texte: MESSAGE_TRANSFERT,
      transfert: { raison: "sujet_sensible", resume: "Demande de remboursement d'une commande" },
    });
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM2", statut: "queued" });

    await traiterEvenementWebhook("evt-1", { supabase: client, genererReponse, envoyer, googleCalendarConnecte: async () => false });

    const pause = appels.find((a) => a.table === "conversations" && a.operation === "update");
    expect(pause?.valeurs).toMatchObject({ ia_active: false, ia_pause_raison: "transfert_outil" });
    const v = pause?.valeurs as { ia_pause_le: string; ia_reprise_prevue_le: string };
    expect(new Date(v.ia_reprise_prevue_le).getTime() - new Date(v.ia_pause_le).getTime()).toBe(120 * 60_000);
    const notif = appels.find((a) => a.table === "notifications" && a.operation === "insert");
    expect(notif?.valeurs).toMatchObject({ gestionnaire_id: "g-1", type: "transfert_humain", lien: "/dashboard/messages?c=conv-1" });
    expect(envoyer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ corps: MESSAGE_TRANSFERT }));
    expect(insertionsMessages(appels)[1]).toMatchObject({ auteur: "ia", contenu: MESSAGE_TRANSFERT });
  });
});

describe("règles de pause et de reprise", () => {
  it("délai : 0 = jamais de reprise automatique", () => {
    const t = new Date("2026-12-09T10:00:00Z");
    expect(dateReprise(120, t)).toBe("2026-12-09T12:00:00.000Z");
    expect(dateReprise(0, t)).toBeNull();
  });

  it("une pause manuelle n'est jamais remplacée par une pause automatique", async () => {
    const { client, appels } = creerFauxSupabase(() => ({}));
    await mettreIaEnPause(
      client,
      { id: "conv-1", ia_active: false, ia_pause_raison: "manuel", ia_pause_le: "2026-12-09T08:00:00Z" },
      "echo_humain",
      120
    );
    expect(appels[0].valeurs).toMatchObject({ ia_pause_raison: "manuel", ia_reprise_prevue_le: null, ia_pause_le: "2026-12-09T08:00:00Z" });
  });

  it("reprise automatique : seules les conversations en pause dont la reprise est passée", async () => {
    const { client, appels } = creerFauxSupabase(() => ({ data: [{ id: "conv-1" }, { id: "conv-2" }] }));
    const maintenant = new Date("2026-12-09T12:00:00Z");
    expect(await reprendreConversationsEchues(client, maintenant)).toBe(2);
    expect(appels[0]).toMatchObject({ table: "conversations", operation: "update" });
    expect(appels[0].valeurs).toMatchObject({ ia_active: true, ia_pause_raison: null });
    expect(appels[0].filtres).toEqual(
      expect.arrayContaining([
        ["eq", "ia_active", false],
        ["lte", "ia_reprise_prevue_le", maintenant.toISOString()],
      ])
    );
  });
});

describe("surveillance des numéros", () => {
  const maintenant = new Date("2026-12-09T12:00:00Z");
  const base: NumeroSurveille = {
    id: "canal-1",
    gestionnaire_id: "g-1",
    numero_e164: "+221781863880",
    statut: "en_ligne",
    statut_fournisseur: "ONLINE",
    en_ligne_le: "2026-12-05T10:00:00Z",
    meta_connecte_le: "2026-12-05T10:00:00Z",
    dernier_entrant_twilio_le: "2026-12-09T11:00:00Z",
    dernier_echo_meta_le: null,
    alerte_surveillance: null,
    alerte_surveillance_le: null,
  };

  it("A : échos Meta mais aucun entrant Twilio depuis plus de 6 h", () => {
    expect(alerteDue(base, maintenant)).toBeNull();
    const n = { ...base, dernier_entrant_twilio_le: "2026-12-09T04:00:00Z", dernier_echo_meta_le: "2026-12-09T11:30:00Z" };
    expect(alerteDue(n, maintenant)).toBe(ALERTE_ECHOS_SANS_ENTRANT);
    // Entrant il y a 5 h seulement : pas encore d'alerte.
    expect(alerteDue({ ...n, dernier_entrant_twilio_le: "2026-12-09T07:00:00Z" }, maintenant)).toBeNull();
  });

  it("B : aucun entrant dans l'heure qui suit une reconnexion, Sender ONLINE", () => {
    const n = { ...base, meta_connecte_le: "2026-12-09T10:30:00Z", dernier_entrant_twilio_le: "2026-12-08T20:00:00Z" };
    expect(alerteDue(n, maintenant)).toBe(ALERTE_AUCUN_ENTRANT_APRES_CONNEXION);
    expect(alerteDue({ ...n, dernier_entrant_twilio_le: "2026-12-09T10:45:00Z" }, maintenant)).toBeNull();
    expect(alerteDue({ ...n, statut_fournisseur: "OFFLINE" }, maintenant)).toBeNull();
    expect(alerteDue({ ...n, meta_connecte_le: "2026-12-09T11:30:00Z" }, maintenant)).toBeNull();
  });

  it("crée l'alerte une seule fois et prévient chaque administrateur", async () => {
    const enAlerte = { ...base, dernier_entrant_twilio_le: "2026-12-09T04:00:00Z", dernier_echo_meta_le: "2026-12-09T11:30:00Z" };
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "channel_accounts" && appel.operation === "select") return { data: [enAlerte] };
      if (appel.table === "channel_accounts" && appel.operation === "update") return { data: [{ id: "canal-1" }] };
      if (appel.table === "profils") return { data: [{ id: "admin-1" }, { id: "admin-2" }] };
      return {};
    });
    expect(await verifierSurveillance(client, maintenant)).toEqual({ alertes: 1 });
    const notifs = appels.find((a) => a.table === "notifications")?.valeurs as Record<string, unknown>[];
    expect(notifs).toHaveLength(2);
    expect(notifs[0]).toMatchObject({ type: "alerte_numero", lien: "/admin/clients/g-1" });

    // Déjà signalée : rien de plus.
    const deja = creerFauxSupabase((appel) =>
      appel.table === "channel_accounts" && appel.operation === "select"
        ? { data: [{ ...enAlerte, alerte_surveillance: ALERTE_ECHOS_SANS_ENTRANT }] }
        : {}
    );
    expect(await verifierSurveillance(deja.client, maintenant)).toEqual({ alertes: 0 });
    expect(deja.appels.some((a) => a.table === "notifications")).toBe(false);
  });
});
