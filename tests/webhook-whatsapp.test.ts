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

const JETON = "jeton-de-test-0123456789abcdef";
const SID_COMPTE = "AC00000000000000000000000000000000";
const URL_WEBHOOK = "https://app.akilai.sn/api/whatsapp/webhook";

beforeAll(() => {
  process.env.TWILIO_ACCOUNT_SID = SID_COMPTE;
  process.env.TWILIO_AUTH_TOKEN = JETON;
});

function requeteTwilio(params: Record<string, string>, signature?: string) {
  const corps = new URLSearchParams(params).toString();
  return new Request(URL_WEBHOOK, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      host: "app.akilai.sn",
      "x-forwarded-proto": "https",
      "x-twilio-signature": signature ?? twilio.getExpectedTwilioSignature(JETON, URL_WEBHOOK, params),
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

  it("refuse (pour l'instant) une requête d'un sous-compte, faute de clé", () => {
    const params = { ...MESSAGE_ENTRANT, AccountSid: "AC99999999999999999999999999999999" };
    const signature = twilio.getExpectedTwilioSignature(JETON, URL_WEBHOOK, params);
    expect(
      validerSignatureTwilio(signature, URL_WEBHOOK, params, { type: "sous_compte", accountSid: params.AccountSid })
    ).toBe(false);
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
      if (appel.table === "conversations_whatsapp" && appel.operation === "select") {
        return { data: { id: "conv-1", statut_livraison: "envoye" } };
      }
      return {};
    });
    const genererReponse = vi.fn();
    const envoyer = vi.fn();

    const resultat = await traiterEvenementWebhook("evt-statut", { supabase: client, genererReponse, envoyer });

    expect(resultat).toBe("traite");
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).not.toHaveBeenCalled();
    const maj = appels.find((a) => a.table === "conversations_whatsapp" && a.operation === "update");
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
      if (appel.table === "conversations_whatsapp" && appel.operation === "select") {
        return { data: { id: "conv-2", statut_livraison: "lu" } };
      }
      return {};
    });
    await traiterEvenementWebhook("evt-2", { supabase: client });
    expect(appels.some((a) => a.table === "conversations_whatsapp" && a.operation === "update")).toBe(false);
  });
});

describe("fenêtre de 24 h", () => {
  it("calcule la fenêtre", () => {
    const maintenant = new Date("2026-12-08T12:00:00Z");
    expect(estDansFenetre24h("2026-12-08T00:00:00Z", maintenant)).toBe(true);
    expect(estDansFenetre24h("2026-12-07T11:59:00Z", maintenant)).toBe(false);
    expect(estDansFenetre24h(null, maintenant)).toBe(false);
  });

  it("refuse un envoi en texte libre hors fenêtre : rien n'est enregistré ni envoyé", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "conversations_whatsapp" && appel.operation === "select") {
        return { data: { created_at: "2026-12-06T09:00:00Z" } };
      }
      return {};
    });
    const envoyer = vi.fn();
    await expect(
      envoyerTexteLibreWhatsApp(
        {
          supabase: client,
          gestionnaireId: "g-1",
          contactId: "c-1",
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
      if (appel.table === "conversations_whatsapp" && appel.operation === "select") {
        return { data: { created_at: "2026-12-08T11:30:00Z" } };
      }
      if (appel.operation === "insert") return { data: { id: "conv-3" } };
      return {};
    });
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM55555555555555555555555555555555", statut: "queued" });
    const resultat = await envoyerTexteLibreWhatsApp(
      {
        supabase: client,
        gestionnaireId: "g-1",
        contactId: "c-1",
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
    const maj = appels.find((a) => a.operation === "update");
    expect(maj?.valeurs).toMatchObject({
      identifiant_fournisseur: "SM55555555555555555555555555555555",
      statut_livraison: "en_file",
    });
  });
});

describe("écho de coexistence (hypothèse)", () => {
  it("un message envoyé DEPUIS notre numéro est enregistré comme sortant « humain », sans IA", async () => {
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
        const numeros = appel.filtres.find(([nom]) => nom === "in")?.[2] as string[];
        return numeros.includes("whatsapp:+14155238886")
          ? { data: { id: "auto-1", gestionnaire_id: "g-1", statut: "actif" } }
          : { data: null };
      }
      if (appel.table === "contacts" && appel.operation === "select") return { data: { id: "c-1", nom: null } };
      return {};
    });
    const genererReponse = vi.fn();
    const envoyer = vi.fn();

    expect(await traiterEvenementWebhook("evt-echo", { supabase: client, genererReponse, envoyer })).toBe("traite");
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).not.toHaveBeenCalled();
    const insertion = appels.find((a) => a.table === "conversations_whatsapp" && a.operation === "insert");
    expect(insertion?.valeurs).toMatchObject({ direction: "sortant", auteur: "humain" });
    const fin = appels.find((a) => a.table === "webhook_events" && a.operation === "update");
    expect(fin?.valeurs).toMatchObject({ type_evenement: "echo" });
  });
});
