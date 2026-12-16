import { beforeAll, describe, expect, it, vi } from "vitest";
import twilio from "twilio";
import { classerRequeteTwilio, recevoirWebhookTwilio } from "@/lib/whatsapp/reception";
import { validerSignatureTwilio } from "@/lib/whatsapp/twilio";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import {
  ErreurHorsFenetre24h,
  envoyerTexteLibreWhatsApp,
  estDansFenetre24h,
} from "@/lib/whatsapp/envoi";
import { creerFauxSupabase } from "./faux-supabase";

// Conversation renvoyée par le faux Supabase (table conversations).
function conversationFactice(dernierEntrant: string | null, autres: Record<string, unknown> = {}) {
  return {
    id: "conv-1",
    gestionnaire_id: "g-1",
    contact_id: "c-1",
    canal: "whatsapp",
    channel_account_id: null,
    statut: "ouvert",
    ia_active: true,
    ia_pause_raison: null,
    ia_pause_le: null,
    ia_reprise_prevue_le: null,
    dernier_entrant_le: dernierEntrant,
    non_lus: 0,
    ...autres,
  };
}

const JETON = "jeton-de-test-0123456789abcdef";
const SID_COMPTE = "AC00000000000000000000000000000000";
const URL_WEBHOOK = "https://app.akilai.sn/api/whatsapp/webhook";
const SID_SOUS_COMPTE = "AC11111111111111111111111111111111";
const JETON_SOUS_COMPTE = "jeton-sous-compte-fedcba9876543210";

beforeAll(() => {
  process.env.TWILIO_ACCOUNT_SID = SID_COMPTE;
  process.env.TWILIO_AUTH_TOKEN = JETON;
});

function requeteTwilio(params: Record<string, string>, signature?: string, jeton = JETON) {
  const corps = new URLSearchParams(params).toString();
  return new Request(URL_WEBHOOK, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      host: "app.akilai.sn",
      "x-forwarded-proto": "https",
      "x-twilio-signature": signature ?? twilio.getExpectedTwilioSignature(jeton, URL_WEBHOOK, params),
    },
    body: corps,
  });
}

const MESSAGE_ENTRANT = {
  AccountSid: SID_COMPTE,
  MessageSid: "SM11111111111111111111111111111111",
  From: "whatsapp:+221770000001",
  To: "whatsapp:+14155238886",
  Body: "Bonjour",
  NumMedia: "0",
};

describe("signature Twilio", () => {
  it("accepte une signature valide", () => {
    const signature = twilio.getExpectedTwilioSignature(JETON, URL_WEBHOOK, MESSAGE_ENTRANT);
    expect(validerSignatureTwilio(signature, URL_WEBHOOK, MESSAGE_ENTRANT)).toBe(true);
  });

  it("refuse une signature invalide ou absente", () => {
    expect(validerSignatureTwilio("signature-bidon", URL_WEBHOOK, MESSAGE_ENTRANT)).toBe(false);
    expect(validerSignatureTwilio(null, URL_WEBHOOK, MESSAGE_ENTRANT)).toBe(false);
    // Paramètre modifié après signature
    const signature = twilio.getExpectedTwilioSignature(JETON, URL_WEBHOOK, MESSAGE_ENTRANT);
    expect(validerSignatureTwilio(signature, URL_WEBHOOK, { ...MESSAGE_ENTRANT, Body: "autre" })).toBe(false);
  });

  it("refuse la signature d'un sous-compte faite avec la clé du compte principal", () => {
    const params = { ...MESSAGE_ENTRANT, AccountSid: SID_SOUS_COMPTE };
    const signature = twilio.getExpectedTwilioSignature(JETON, URL_WEBHOOK, params);
    expect(validerSignatureTwilio(signature, URL_WEBHOOK, params, JETON_SOUS_COMPTE)).toBe(false);
  });

  it("le webhook répond 403 sans rien enregistrer si la signature est invalide", async () => {
    const { client, appels } = creerFauxSupabase(() => ({}));
    const planifier = vi.fn();
    const reponse = await recevoirWebhookTwilio(requeteTwilio(MESSAGE_ENTRANT, "mauvaise"), {
      supabase: () => client,
      planifier,
    });
    expect(reponse.status).toBe(403);
    expect(appels).toHaveLength(0);
    expect(planifier).not.toHaveBeenCalled();
  });
});

describe("sous-comptes Twilio (un par client)", () => {
  const MESSAGE_SOUS_COMPTE = {
    ...MESSAGE_ENTRANT,
    AccountSid: SID_SOUS_COMPTE,
    MessageSid: "SM77777777777777777777777777777777",
    To: "whatsapp:+221770009999",
  };

  it("accepte une requête d'un sous-compte connu, signée avec la clé de ce sous-compte", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "sous_comptes_twilio") return { data: { account_sid: SID_SOUS_COMPTE } };
      if (appel.table === "webhook_events") return { data: [{ id: "evt-sc" }] };
      return {};
    });
    const lireJetonSousCompte = vi.fn().mockResolvedValue(JETON_SOUS_COMPTE);
    const planifier = vi.fn();
    const reponse = await recevoirWebhookTwilio(requeteTwilio(MESSAGE_SOUS_COMPTE, undefined, JETON_SOUS_COMPTE), {
      supabase: () => client,
      planifier,
      lireJetonSousCompte,
    });
    expect(reponse.status).toBe(200);
    expect(lireJetonSousCompte).toHaveBeenCalledWith(SID_SOUS_COMPTE);
    const insertion = appels.find((a) => a.table === "webhook_events");
    expect(insertion?.valeurs).toMatchObject({ compte_fournisseur: SID_SOUS_COMPTE });
    expect(planifier).toHaveBeenCalledTimes(1);
  });

  it("refuse (403) une requête d'un sous-compte connu signée avec la clé du compte principal", async () => {
    const { client, appels } = creerFauxSupabase((appel) =>
      appel.table === "sous_comptes_twilio" ? { data: { account_sid: SID_SOUS_COMPTE } } : {}
    );
    const reponse = await recevoirWebhookTwilio(requeteTwilio(MESSAGE_SOUS_COMPTE), {
      supabase: () => client,
      planifier: vi.fn(),
      lireJetonSousCompte: vi.fn().mockResolvedValue(JETON_SOUS_COMPTE),
    });
    expect(reponse.status).toBe(403);
    expect(appels.some((a) => a.table === "webhook_events")).toBe(false);
  });

  it("refuse (403) un AccountSid inconnu, sans lire de jeton ni rien enregistrer", async () => {
    const { client, appels } = creerFauxSupabase(() => ({ data: null }));
    const lireJetonSousCompte = vi.fn();
    const planifier = vi.fn();
    const params = { ...MESSAGE_ENTRANT, AccountSid: "AC22222222222222222222222222222222" };
    const reponse = await recevoirWebhookTwilio(requeteTwilio(params), {
      supabase: () => client,
      planifier,
      lireJetonSousCompte,
    });
    expect(reponse.status).toBe(403);
    expect(lireJetonSousCompte).not.toHaveBeenCalled();
    expect(appels.some((a) => a.table === "webhook_events")).toBe(false);
    expect(planifier).not.toHaveBeenCalled();
  });

  it("envoie depuis le sous-compte du client quand le numéro lui appartient", async () => {
    const { client } = creerFauxSupabase((appel) => {
      if (appel.table === "channel_accounts") return { data: { twilio_sous_compte_sid: SID_SOUS_COMPTE } };
      if (appel.table === "conversations" && appel.operation === "select") {
        return { data: conversationFactice("2026-12-08T11:30:00Z") };
      }
      if (appel.operation === "insert") return { data: { id: "msg-sc" } };
      return {};
    });
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM88888888888888888888888888888888", statut: "queued" });
    await envoyerTexteLibreWhatsApp(
      {
        supabase: client,
        conversationId: "conv-1",
        from: "whatsapp:+221770009999",
        to: "whatsapp:+221770000001",
        corps: "Bonjour",
        auteur: "ia",
      },
      { envoyer, maintenant: () => new Date("2026-12-08T12:00:00Z") }
    );
    expect(envoyer).toHaveBeenCalledWith(
      { type: "sous_compte", accountSid: SID_SOUS_COMPTE },
      expect.objectContaining({ from: "whatsapp:+221770009999" })
    );
  });
});

describe("réception et dédoublonnage", () => {
  it("enregistre un nouvel événement, répond 200 (TwiML vide) et planifie le traitement", async () => {
    const { client, appels } = creerFauxSupabase(() => ({ data: [{ id: "evt-1" }] }));
    const planifier = vi.fn();
    const reponse = await recevoirWebhookTwilio(requeteTwilio(MESSAGE_ENTRANT), {
      supabase: () => client,
      planifier,
    });
    expect(reponse.status).toBe(200);
    expect(await reponse.text()).toContain("<Response></Response>");
    expect(appels[0].table).toBe("webhook_events");
    expect(appels[0].operation).toBe("upsert");
    expect(appels[0].valeurs).toMatchObject({
      fournisseur: "twilio",
      type_evenement: "message",
      identifiant_fournisseur: MESSAGE_ENTRANT.MessageSid,
    });
    expect(appels[0].options).toMatchObject({ ignoreDuplicates: true });
    expect(planifier).toHaveBeenCalledTimes(1);
  });

  it("ignore sans erreur un doublon de MessageSid (aucun traitement relancé)", async () => {
    // Avec ignoreDuplicates, Postgres ne renvoie aucune ligne pour un doublon.
    const { client } = creerFauxSupabase(() => ({ data: [] }));
    const planifier = vi.fn();
    const reponse = await recevoirWebhookTwilio(requeteTwilio(MESSAGE_ENTRANT), {
      supabase: () => client,
      planifier,
    });
    expect(reponse.status).toBe(200);
    expect(planifier).not.toHaveBeenCalled();
  });

  it("donne un identifiant distinct à chaque rappel de statut d'un même message", () => {
    const base = { MessageSid: "SM22222222222222222222222222222222", SmsStatus: "sent" };
    const envoye = classerRequeteTwilio({ ...base, MessageStatus: "sent" });
    const livre = classerRequeteTwilio({ ...base, MessageStatus: "delivered" });
    expect(envoye.type).toBe("statut");
    expect(livre.type).toBe("statut");
    expect(envoye.identifiant).not.toBe(livre.identifiant);
    expect(classerRequeteTwilio(MESSAGE_ENTRANT)).toEqual({ type: "message", identifiant: MESSAGE_ENTRANT.MessageSid });
  });
});

describe("rappel de statut", () => {
  it("met à jour le statut de livraison sans jamais appeler l'IA ni envoyer de message", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc === "reserver_evenement_webhook") {
        return {
          data: [
            {
              id: "evt-statut",
              type_evenement: "statut",
              identifiant_fournisseur: "SM33333333333333333333333333333333:delivered",
              compte_fournisseur: SID_COMPTE,
              tentatives: 1,
              charge_utile: {
                MessageSid: "SM33333333333333333333333333333333",
                MessageStatus: "delivered",
                AccountSid: SID_COMPTE,
              },
            },
          ],
        };
      }
      if (appel.table === "messages" && appel.operation === "select") {
        return { data: { id: "msg-1", statut_livraison: "envoye" } };
      }
      return {};
    });
    const genererReponse = vi.fn();
    const envoyer = vi.fn();

    const resultat = await traiterEvenementWebhook("evt-statut", { supabase: client, genererReponse, envoyer });

    expect(resultat).toBe("traite");
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).not.toHaveBeenCalled();
    const maj = appels.find((a) => a.table === "messages" && a.operation === "update");
    expect(maj?.valeurs).toMatchObject({ statut_livraison: "livre" });
    const fin = appels.find((a) => a.table === "webhook_events" && a.operation === "update");
    expect(fin?.valeurs).toMatchObject({ statut: "traite", type_evenement: "statut" });
  });

  it("ne fait pas reculer un statut (« delivered » reçu après « read »)", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc) {
        return {
          data: [
            {
              id: "evt-2",
              type_evenement: "statut",
              identifiant_fournisseur: "x",
              compte_fournisseur: SID_COMPTE,
              tentatives: 1,
              charge_utile: { MessageSid: "SM4", MessageStatus: "delivered" },
            },
          ],
        };
      }
      if (appel.table === "messages" && appel.operation === "select") {
        return { data: { id: "msg-2", statut_livraison: "lu" } };
      }
      return {};
    });
    await traiterEvenementWebhook("evt-2", { supabase: client });
    expect(appels.some((a) => a.table === "messages" && a.operation === "update")).toBe(false);
  });
});

describe("fenêtre de 24 h", () => {
  it("calcule la fenêtre", () => {
    const maintenant = new Date("2026-12-08T12:00:00Z");
    expect(estDansFenetre24h("2026-12-08T00:00:00Z", maintenant)).toBe(true);
    expect(estDansFenetre24h("2026-12-07T11:59:00Z", maintenant)).toBe(false);
    expect(estDansFenetre24h(null, maintenant)).toBe(false);
  });

  it("refuse un envoi en texte libre hors fenêtre (dernier entrant de la conversation) : rien n'est enregistré ni envoyé", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "conversations" && appel.operation === "select") {
        return { data: conversationFactice("2026-12-06T09:00:00Z") };
      }
      return {};
    });
    const envoyer = vi.fn();
    await expect(
      envoyerTexteLibreWhatsApp(
        {
          supabase: client,
          conversationId: "conv-1",
          from: "whatsapp:+14155238886",
          to: "whatsapp:+221770000001",
          corps: "Relance",
          auteur: "humain",
        },
        { envoyer, maintenant: () => new Date("2026-12-08T12:00:00Z") }
      )
    ).rejects.toBeInstanceOf(ErreurHorsFenetre24h);
    expect(envoyer).not.toHaveBeenCalled();
    expect(appels.some((a) => a.operation === "insert")).toBe(false);
  });

  it("envoie dans la fenêtre et enregistre le MessageSid", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "conversations" && appel.operation === "select") {
        return { data: conversationFactice("2026-12-08T11:30:00Z") };
      }
      if (appel.operation === "insert") return { data: { id: "msg-3" } };
      return {};
    });
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM55555555555555555555555555555555", statut: "queued" });
    const resultat = await envoyerTexteLibreWhatsApp(
      {
        supabase: client,
        conversationId: "conv-1",
        from: "whatsapp:+14155238886",
        to: "whatsapp:+221770000001",
        corps: "Réponse",
        auteur: "ia",
      },
      { envoyer, maintenant: () => new Date("2026-12-08T12:00:00Z") }
    );
    expect(resultat.messageSid).toBe("SM55555555555555555555555555555555");
    expect(envoyer).toHaveBeenCalledWith(
      { type: "principal" },
      expect.objectContaining({ from: "whatsapp:+14155238886", to: "whatsapp:+221770000001" })
    );
    const insertion = appels.find((a) => a.table === "messages" && a.operation === "insert");
    expect(insertion?.valeurs).toMatchObject({ conversation_id: "conv-1", direction: "sortant", auteur: "ia" });
    const maj = appels.find((a) => a.table === "messages" && a.operation === "update");
    expect(maj?.valeurs).toMatchObject({
      identifiant_fournisseur: "SM55555555555555555555555555555555",
      statut_livraison: "en_file",
    });
  });
});

describe("écho de coexistence (hypothèse)", () => {
  it("un message envoyé DEPUIS notre numéro est enregistré comme sortant « humain », sans IA, et met l'IA en pause", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc) {
        return {
          data: [
            {
              id: "evt-echo",
              type_evenement: "message",
              identifiant_fournisseur: "SM66666666666666666666666666666666",
              compte_fournisseur: SID_COMPTE,
              tentatives: 1,
              charge_utile: {
                MessageSid: "SM66666666666666666666666666666666",
                From: "whatsapp:+14155238886",
                To: "whatsapp:+221770000001",
                Body: "Je vous rappelle tout de suite",
                NumMedia: "0",
              },
            },
          ],
        };
      }
      if (appel.table === "automatisations") {
        const numeros = appel.filtres.find(([nom]) => nom === "in")?.[2] as string[] | undefined;
        if (!numeros) return { data: { delai_reprise_ia_minutes: 120 } };
        return numeros.includes("whatsapp:+14155238886")
          ? { data: { id: "auto-1", gestionnaire_id: "g-1", statut: "actif" } }
          : { data: null };
      }
      if (appel.table === "contacts" && appel.operation === "select") return { data: { id: "c-1", nom: null } };
      if (appel.table === "conversations" && appel.operation === "select") return { data: conversationFactice(null) };
      if (appel.table === "messages" && appel.operation === "insert") return { data: { id: "msg-echo" } };
      return {};
    });
    const genererReponse = vi.fn();
    const envoyer = vi.fn();

    expect(await traiterEvenementWebhook("evt-echo", { supabase: client, genererReponse, envoyer })).toBe("traite");
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).not.toHaveBeenCalled();
    const insertion = appels.find((a) => a.table === "messages" && a.operation === "insert");
    expect(insertion?.valeurs).toMatchObject({ direction: "sortant", auteur: "humain", conversation_id: "conv-1" });
    const pause = appels.find((a) => a.table === "conversations" && a.operation === "update");
    expect(pause?.valeurs).toMatchObject({ ia_active: false, ia_pause_raison: "echo_humain" });
    const fin = appels.find((a) => a.table === "webhook_events" && a.operation === "update");
    expect(fin?.valeurs).toMatchObject({ type_evenement: "echo" });
  });
});

// --- Rappels de statut : sous-comptes et notifications d'équipe ---------------

const URL_STATUT = "https://app.akilai.sn/api/whatsapp/statut";

function requeteStatut(params: Record<string, string>, jeton: string) {
  return new Request(URL_STATUT, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      host: "app.akilai.sn",
      "x-forwarded-proto": "https",
      "x-twilio-signature": twilio.getExpectedTwilioSignature(jeton, URL_STATUT, params),
    },
    body: new URLSearchParams(params).toString(),
  });
}

describe("rappels de statut des sous-comptes (/api/whatsapp/statut)", () => {
  const STATUT_SOUS_COMPTE = {
    AccountSid: SID_SOUS_COMPTE,
    MessageSid: "SM88888888888888888888888888888888",
    MessageStatus: "delivered",
    To: "whatsapp:+221770000002",
    From: "whatsapp:+221770009999",
  };

  it("accepte un rappel signé avec la clé du sous-compte et le met en file", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "sous_comptes_twilio") return { data: { account_sid: SID_SOUS_COMPTE } };
      if (appel.table === "webhook_events") return { data: [{ id: "evt-statut-sc" }] };
      return {};
    });
    const lireJetonSousCompte = vi.fn().mockResolvedValue(JETON_SOUS_COMPTE);
    const planifier = vi.fn();
    const reponse = await recevoirWebhookTwilio(requeteStatut(STATUT_SOUS_COMPTE, JETON_SOUS_COMPTE), { supabase: () => client, planifier, lireJetonSousCompte });
    expect(reponse.status).toBe(200);
    expect(lireJetonSousCompte).toHaveBeenCalledWith(SID_SOUS_COMPTE);
    expect(appels.find((a) => a.table === "webhook_events")?.valeurs).toMatchObject({
      type_evenement: "statut",
      identifiant_fournisseur: "SM88888888888888888888888888888888:delivered",
      compte_fournisseur: SID_SOUS_COMPTE,
    });
    expect(planifier).toHaveBeenCalledTimes(1);
  });

  it("refuse (403) un rappel d'un sous-compte signé avec la clé du compte principal, sans rien enregistrer", async () => {
    const { client, appels } = creerFauxSupabase((appel) => (appel.table === "sous_comptes_twilio" ? { data: { account_sid: SID_SOUS_COMPTE } } : {}));
    const reponse = await recevoirWebhookTwilio(requeteStatut(STATUT_SOUS_COMPTE, JETON), {
      supabase: () => client,
      planifier: vi.fn(),
      lireJetonSousCompte: vi.fn().mockResolvedValue(JETON_SOUS_COMPTE),
    });
    expect(reponse.status).toBe(403);
    expect(appels.some((a) => a.table === "webhook_events")).toBe(false);
  });
});

describe("rappel de statut d'une notification d'équipe", () => {
  function evenement(statut: string, extra: Record<string, string> = {}) {
    return {
      id: "evt-notif",
      type_evenement: "statut",
      identifiant_fournisseur: `SM99999999999999999999999999999999:${statut}`,
      compte_fournisseur: SID_COMPTE,
      tentatives: 1,
      charge_utile: { MessageSid: "SM99999999999999999999999999999999", MessageStatus: statut, AccountSid: SID_COMPTE, To: "whatsapp:+221770000003", ...extra },
    };
  }

  it("sans ligne dans messages mais tracée comme notification d'équipe : traité, sans IA ni envoi", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc === "reserver_evenement_webhook") return { data: [evenement("delivered")] };
      if (appel.table === "messages" && appel.operation === "select") return { data: null };
      if (appel.table === "couts_messages") return { data: { id: "cout-1", gestionnaire_id: "g-1", nature: "notification_equipe" } };
      return {};
    });
    const genererReponse = vi.fn();
    const envoyer = vi.fn();
    expect(await traiterEvenementWebhook("evt-notif", { supabase: client, genererReponse, envoyer })).toBe("traite");
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).not.toHaveBeenCalled();
    expect(appels.some((a) => a.table === "messages" && a.operation === "update")).toBe(false);
    expect(appels.some((a) => a.table === "numeros_equipe_notification")).toBe(false);
    expect(appels.find((a) => a.table === "webhook_events" && a.operation === "update")?.valeurs).toMatchObject({ statut: "traite" });
  });

  it("non livrée : l'erreur est signalée sur le numéro de l'équipe", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc === "reserver_evenement_webhook") return { data: [evenement("undelivered", { ErrorCode: "63016" })] };
      if (appel.table === "messages" && appel.operation === "select") return { data: null };
      if (appel.table === "couts_messages") return { data: { id: "cout-1", gestionnaire_id: "g-1", nature: "notification_equipe" } };
      return {};
    });
    expect(await traiterEvenementWebhook("evt-notif", { supabase: client, genererReponse: vi.fn(), envoyer: vi.fn() })).toBe("traite");
    const maj = appels.find((a) => a.table === "numeros_equipe_notification" && a.operation === "update");
    expect(maj?.valeurs).toMatchObject({ derniere_erreur: "Notification non livrée par WhatsApp (code 63016)." });
  });

  it("message inconnu (ni message ni notification) : échec, repris plus tard", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc === "reserver_evenement_webhook") return { data: [evenement("sent")] };
      if (appel.table === "messages" && appel.operation === "select") return { data: null };
      if (appel.table === "couts_messages") return { data: null };
      return {};
    });
    expect(await traiterEvenementWebhook("evt-notif", { supabase: client, genererReponse: vi.fn(), envoyer: vi.fn() })).toBe("echec");
    expect(appels.find((a) => a.table === "webhook_events" && a.operation === "update")?.valeurs).toMatchObject({ statut: "echec" });
  });
});
