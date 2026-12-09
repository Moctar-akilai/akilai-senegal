import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  decouperNotificationMeta,
  recevoirWebhookMeta,
  validerSignatureMeta,
  verifierAbonnementMeta,
} from "@/lib/whatsapp/meta-reception";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import { etatSynchro, synchroniserCoexistence, type LigneSynchro } from "@/lib/whatsapp/meta-coexistence";
import { creerFauxSupabase, type AppelSupabase } from "./faux-supabase";

const SECRET = "secret-app-meta-de-test";

function conversationFactice() {
  return {
    id: "conv-1",
    gestionnaire_id: "g-1",
    contact_id: "contact-1",
    canal: "whatsapp",
    channel_account_id: "canal-1",
    statut: "ouvert",
    ia_active: true,
    ia_pause_raison: null,
    ia_pause_le: null,
    ia_reprise_prevue_le: null,
    dernier_entrant_le: null,
    non_lus: 0,
  };
}
const URL_META = "https://app.akilai.sn/api/meta/webhook";
const WABA = "102290129340398";
const PHONE_ID = "106540352242922";

function signer(corps: string, secret = SECRET) {
  return `sha256=${createHmac("sha256", secret).update(corps, "utf8").digest("hex")}`;
}

function requeteMeta(corps: unknown, signature?: string) {
  const texte = JSON.stringify(corps);
  return new Request(URL_META, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature ?? signer(texte) },
    body: texte,
  });
}

const ECHO = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: WABA,
      changes: [
        {
          field: "smb_message_echoes",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "221781863880", phone_number_id: PHONE_ID },
            message_echoes: [
              {
                from: "221781863880",
                to: "221770000001",
                id: "wamid.ECHO1",
                timestamp: "1796770000",
                type: "text",
                text: { body: "Je vous rappelle" },
              },
            ],
          },
        },
        // Message entrant aussi envoyé par Meta : Twilio reste la source, il
        // ne doit être ni enregistré ni traité.
        { field: "messages", value: { messages: [{ id: "wamid.ENTRANT", from: "221770000001" }] } },
      ],
    },
  ],
};

describe("webhook Meta : vérification", () => {
  it("valide le point d'entrée avec le bon jeton et refuse un mauvais", async () => {
    const ok = verifierAbonnementMeta(
      new URL(`${URL_META}?hub.mode=subscribe&hub.verify_token=jeton-ok&hub.challenge=1158201444`),
      "jeton-ok"
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("1158201444");
    const ko = verifierAbonnementMeta(
      new URL(`${URL_META}?hub.mode=subscribe&hub.verify_token=autre&hub.challenge=1`),
      "jeton-ok"
    );
    expect(ko.status).toBe(403);
    expect(verifierAbonnementMeta(new URL(`${URL_META}?hub.mode=subscribe&hub.verify_token=x`), undefined).status).toBe(403);
  });

  it("accepte une signature X-Hub-Signature-256 valide et refuse le reste", () => {
    const corps = JSON.stringify(ECHO);
    expect(validerSignatureMeta(corps, signer(corps), SECRET)).toBe(true);
    expect(validerSignatureMeta(corps, signer(corps, "autre-secret"), SECRET)).toBe(false);
    expect(validerSignatureMeta(corps + " ", signer(corps), SECRET)).toBe(false);
    expect(validerSignatureMeta(corps, null, SECRET)).toBe(false);
    expect(validerSignatureMeta(corps, signer(corps), undefined)).toBe(false);
  });

  it("répond 403 sans rien enregistrer si la signature est invalide", async () => {
    const { client, appels } = creerFauxSupabase(() => ({}));
    const planifier = vi.fn();
    const reponse = await recevoirWebhookMeta(requeteMeta(ECHO, "sha256=bidon"), {
      supabase: () => client,
      planifier,
      secret: SECRET,
    });
    expect(reponse.status).toBe(403);
    expect(appels).toHaveLength(0);
    expect(planifier).not.toHaveBeenCalled();
  });
});

describe("webhook Meta : réception", () => {
  it("enregistre l'écho (identifié par son wamid), ignore le champ messages, répond 200 et planifie", async () => {
    const { client, appels } = creerFauxSupabase(() => ({ data: [{ id: "evt-echo" }] }));
    const planifier = vi.fn();
    const reponse = await recevoirWebhookMeta(requeteMeta(ECHO), { supabase: () => client, planifier, secret: SECRET });
    expect(reponse.status).toBe(200);
    expect(appels).toHaveLength(1);
    const lignes = appels[0].valeurs as Record<string, unknown>[];
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({
      fournisseur: "meta",
      type_evenement: "echo",
      identifiant_fournisseur: "echo:wamid.ECHO1",
      compte_fournisseur: WABA,
    });
    expect(appels[0].options).toMatchObject({ onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true });
    expect(planifier).toHaveBeenCalledTimes(1);
  });

  it("ignore un doublon (renvoi de Meta) sans relancer de traitement", async () => {
    const { client } = creerFauxSupabase(() => ({ data: [] }));
    const planifier = vi.fn();
    const reponse = await recevoirWebhookMeta(requeteMeta(ECHO), { supabase: () => client, planifier, secret: SECRET });
    expect(reponse.status).toBe(200);
    expect(planifier).not.toHaveBeenCalled();
  });

  it("donne le même identifiant à deux envois identiques d'un historique", () => {
    const historique = {
      object: "whatsapp_business_account",
      entry: [{ id: WABA, changes: [{ field: "history", value: { metadata: { phone_number_id: PHONE_ID }, history: [] } }] }],
    };
    const a = decouperNotificationMeta(historique).evenements[0];
    const b = decouperNotificationMeta(JSON.parse(JSON.stringify(historique))).evenements[0];
    expect(a.type).toBe("historique");
    expect(a.identifiant).toBe(b.identifiant);
  });
});

function evenementMeta(type: string, charge: unknown) {
  return {
    id: `evt-${type}`,
    fournisseur: "meta",
    type_evenement: type,
    identifiant_fournisseur: `${type}:x`,
    compte_fournisseur: WABA,
    tentatives: 1,
    charge_utile: charge,
  };
}

const CHARGE_ECHO = {
  waba_id: WABA,
  metadata: { display_phone_number: "221781863880", phone_number_id: PHONE_ID },
  contacts: [],
  message: ECHO.entry[0].changes[0].value.message_echoes![0],
};

describe("webhook Meta : traitement", () => {
  it("enregistre l'écho comme sortant « humain » dans la conversation, met l'IA en pause, sans IA ni envoi", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc === "reserver_evenement_webhook") return { data: [evenementMeta("echo", CHARGE_ECHO)] };
      if (appel.table === "channel_accounts" && appel.operation === "select") {
        return { data: { id: "canal-1", gestionnaire_id: "g-1", historique_progression: null, automatisation_id: "auto-1" } };
      }
      if (appel.table === "contacts" && appel.operation === "select") {
        return { data: [{ id: "contact-1", telephone: "+221770000001", nom: "Awa" }] };
      }
      if (appel.table === "conversations" && appel.operation === "select") {
        return { data: conversationFactice() };
      }
      if (appel.table === "messages" && appel.operation === "insert") return { data: { id: "msg-echo" } };
      if (appel.table === "automatisations") return { data: { delai_reprise_ia_minutes: 90 } };
      return {};
    });
    const genererReponse = vi.fn();
    const envoyer = vi.fn();

    expect(await traiterEvenementWebhook("evt-echo", { supabase: client, genererReponse, envoyer })).toBe("traite");
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).not.toHaveBeenCalled();
    const message = appels.find((a) => a.table === "messages" && a.operation === "insert");
    expect(message?.valeurs).toMatchObject({
      conversation_id: "conv-1",
      gestionnaire_id: "g-1",
      contact_id: "contact-1",
      direction: "sortant",
      auteur: "humain",
      contenu: "Je vous rappelle",
      identifiant_fournisseur: "wamid.ECHO1",
    });
    // Passage de main : l'IA se met en pause, reprise prévue après le délai
    // de l'assistant (90 min ici).
    const pause = appels.find((a) => a.table === "conversations" && a.operation === "update");
    expect(pause?.valeurs).toMatchObject({ ia_active: false, ia_pause_raison: "echo_humain" });
    const v = pause?.valeurs as { ia_pause_le: string; ia_reprise_prevue_le: string };
    expect(new Date(v.ia_reprise_prevue_le).getTime() - new Date(v.ia_pause_le).getTime()).toBe(90 * 60_000);
    // Surveillance : date du dernier écho notée sur le numéro.
    const surveillance = appels.find((a) => a.table === "channel_accounts" && a.operation === "update");
    expect(surveillance?.valeurs).toHaveProperty("dernier_echo_meta_le");
    const fin = appels.find((a) => a.table === "webhook_events" && a.operation === "update");
    expect(fin?.valeurs).toMatchObject({ statut: "traite", type_evenement: "echo" });
  });

  it("ignore l'événement d'un WABA inconnu (enregistré, traité comme « autre »)", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.rpc) return { data: [evenementMeta("echo", CHARGE_ECHO)] };
      if (appel.table === "channel_accounts") return { data: null };
      return {};
    });
    expect(await traiterEvenementWebhook("evt-echo", { supabase: client })).toBe("traite");
    expect(appels.some((a) => a.table === "messages" || a.table === "contacts")).toBe(false);
    const fin = appels.find((a) => a.table === "webhook_events" && a.operation === "update");
    expect(fin?.valeurs).toMatchObject({ statut: "traite", type_evenement: "autre" });
  });

  it("importe l'historique : messages marqués importés, sens déduit, avancement enregistré", async () => {
    const charge = {
      waba_id: WABA,
      metadata: { display_phone_number: "221781863880", phone_number_id: PHONE_ID },
      history: [
        {
          metadata: { phase: 0, chunk_order: 1, progress: 100 },
          threads: [
            {
              id: "221770000002",
              messages: [
                { from: "221770000002", id: "wamid.H1", timestamp: "1796000000", type: "text", text: { body: "Bonjour" } },
                {
                  from: "221781863880",
                  id: "wamid.H2",
                  timestamp: "1796000100",
                  type: "text",
                  text: { body: "Bonjour !" },
                  history_context: { status: "read" },
                },
              ],
            },
          ],
        },
      ],
    };
    let contactCree = false;
    const { client, appels } = creerFauxSupabase((appel: AppelSupabase) => {
      if (appel.rpc === "reserver_evenement_webhook") return { data: [evenementMeta("historique", charge)] };
      if (appel.table === "conversations" && appel.operation === "select") return { data: conversationFactice() };
      if (appel.table === "channel_accounts" && appel.operation === "select") {
        return { data: { id: "canal-1", gestionnaire_id: "g-1", historique_progression: 40 } };
      }
      if (appel.table === "contacts" && appel.operation === "upsert") {
        contactCree = true;
        return {};
      }
      if (appel.table === "contacts" && appel.operation === "select") {
        return { data: contactCree ? [{ id: "contact-2", telephone: "+221770000002", nom: null }] : [] };
      }
      return {};
    });
    const genererReponse = vi.fn();
    expect(await traiterEvenementWebhook("evt-historique", { supabase: client, genererReponse })).toBe("traite");
    expect(genererReponse).not.toHaveBeenCalled();

    const contacts = appels.find((a) => a.table === "contacts" && a.operation === "upsert");
    expect((contacts?.valeurs as Record<string, unknown>[])[0]).toMatchObject({ telephone: "+221770000002", importe: true });
    const messages = appels.find((a) => a.table === "messages" && a.operation === "upsert")?.valeurs as Record<string, unknown>[];
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      conversation_id: "conv-1",
      direction: "entrant",
      auteur: "client",
      importe: true,
      identifiant_fournisseur: "wamid.H1",
    });
    expect(messages[1]).toMatchObject({ direction: "sortant", auteur: "humain", importe: true, statut_livraison: "lu" });
    const avancement = appels.find((a) => a.table === "channel_accounts" && a.operation === "update");
    expect(avancement?.valeurs).toMatchObject({ historique_statut: "termine", historique_progression: 100 });
  });
});

describe("synchronisation de la coexistence (inscription)", () => {
  const BASE: LigneSynchro = {
    id: "canal-1",
    mode: "coexistence",
    waba_id: WABA,
    phone_number_id: PHONE_ID,
    meta_connecte_le: null,
    meta_synchro_limite_le: null,
    meta_abonnement_le: null,
    meta_abonnement_erreur: null,
    synchro_contacts_le: null,
    synchro_contacts_erreur: null,
    synchro_historique_le: null,
    synchro_historique_erreur: null,
    historique_statut: null,
    historique_progression: null,
    synchro_prise_en_charge_le: null,
  };

  // Faux client dont la ligne channel_accounts suit les mises à jour.
  function fauxAvecLigne(initiale: LigneSynchro) {
    let ligne = { ...initiale };
    const fake = creerFauxSupabase((appel) => {
      if (appel.table !== "channel_accounts") return {};
      if (appel.operation === "update") {
        ligne = { ...ligne, ...(appel.valeurs as Partial<LigneSynchro>) };
        return {};
      }
      return { data: { ...ligne } };
    });
    return { ...fake, ligne: () => ligne };
  }

  it("abonne l'app au WABA puis lance contacts et historique, sans toucher à la date limite", async () => {
    const { client, ligne } = fauxAvecLigne({
      ...BASE,
      meta_connecte_le: "2026-12-09T09:59:00.000Z",
      meta_synchro_limite_le: "2026-12-10T09:59:00.000Z",
    });
    const requete = vi.fn(async () => Response.json({ success: true, request_id: "REQ" }));
    const maintenant = new Date("2026-12-09T10:00:00Z");
    const etat = await synchroniserCoexistence("jeton", "canal-1", client, { requete, maintenant: () => maintenant });

    const urls = requete.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls[0]).toContain(`/${WABA}/subscribed_apps`);
    expect(urls[1]).toContain(`/${PHONE_ID}/smb_app_data`);
    const corps = requete.mock.calls.slice(1).map((c) => JSON.parse(String(((c as unknown[])[1] as RequestInit).body)));
    expect(corps.map((b) => b.sync_type)).toEqual(["smb_app_state_sync", "history"]);
    // La date de connexion et la limite sont posées par enregistrerNumeroVerifie.
    expect(ligne().meta_synchro_limite_le).toBe("2026-12-10T09:59:00.000Z");
    expect(ligne().synchro_historique_le).not.toBeNull();
    expect(etat.etat).toBe("ok");
  });

  it("ne relance jamais une synchronisation déjà faite et enregistre l'erreur de Meta", async () => {
    const { client, ligne } = fauxAvecLigne({
      ...BASE,
      meta_connecte_le: "2026-12-09T09:00:00Z",
      meta_synchro_limite_le: "2026-12-10T09:00:00Z",
      synchro_contacts_le: "2026-12-09T09:00:05Z",
    });
    const requete = vi.fn(async (url: string) =>
      url.includes("smb_app_data")
        ? Response.json({ error: { message: "Invalid parameter", code: 100 } }, { status: 400 })
        : Response.json({ success: true })
    );
    const etat = await synchroniserCoexistence("jeton", "canal-1", client, {
      requete,
      maintenant: () => new Date("2026-12-09T10:00:00Z"),
    });
    const syncs = requete.mock.calls.filter((c) => String((c as unknown[])[0]).includes("smb_app_data"));
    expect(syncs).toHaveLength(1); // historique seulement, contacts déjà faits
    expect(ligne().synchro_historique_erreur).toContain("code 100");
    expect(etat.etat).toBe("erreur");
  });

  it("code 10 de Meta : synchronisation prise en charge par AkilAI, sans bouton de relance", async () => {
    const { client, ligne } = fauxAvecLigne({
      ...BASE,
      meta_connecte_le: "2026-12-09T09:00:00Z",
      meta_synchro_limite_le: "2026-12-10T09:00:00Z",
    });
    const requete = vi.fn(async (url: string) =>
      url.includes("smb_app_data")
        ? Response.json(
            { error: { message: "(#10) Application does not have permission for this action", code: 10 } },
            { status: 400 }
          )
        : Response.json({ success: true })
    );
    const maintenant = new Date("2026-12-09T10:00:00Z");
    const etat = await synchroniserCoexistence("jeton", "canal-1", client, { requete, maintenant: () => maintenant });
    expect(ligne().synchro_contacts_erreur).toContain("code 10");
    expect(ligne().synchro_prise_en_charge_le).toBe(maintenant.toISOString());
    expect(etat.etat).toBe("prise_en_charge");
    expect(etat.message).toContain("pris en charge par l'équipe AkilAI");
    // Même après le délai de 24 h, le client n'est pas invité à se reconnecter.
    expect(etatSynchro(ligne(), new Date("2026-12-11T10:00:00Z")).etat).toBe("prise_en_charge");
  });

  it("indique de reconnecter WhatsApp quand le délai de 24 h est dépassé", () => {
    const etat = etatSynchro(
      { ...BASE, meta_abonnement_le: "x", meta_synchro_limite_le: "2026-12-09T09:00:00Z", synchro_contacts_le: "x" },
      new Date("2026-12-10T10:00:00Z")
    );
    expect(etat.etat).toBe("expiree");
    expect(etat.message).toContain("reconnectez");
    expect(etatSynchro({ ...BASE, mode: "api_seule" }).etat).toBe("non_requise");
  });
});
