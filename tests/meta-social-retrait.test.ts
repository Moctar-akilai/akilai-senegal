import { describe, expect, it, vi } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { createHmac } from "node:crypto";
import { decouperNotificationSociale, recevoirWebhookSocial } from "@/lib/meta-social/reception";
import { TEXTE_MESSAGE_RETIRE, traiterEvenementSocial, type DependancesSocial, type EvenementSocial } from "@/lib/meta-social/traitement";

// ============================================================================
// Messages retirés par le client (« unsent », message.is_deleted) : contenu
// effacé en base (message, média stocké, aperçu, charge brute du webhook) et
// « Message retiré par le client » dans la boîte de réception.
// ============================================================================

const G = "22222222-2222-4222-8222-222222222222";
const IG = "17841400000000001";
const IGSID = "980000000000001";
const DATE = "2026-12-10T09:00:00.000Z";

function preparer() {
  const base = new BaseMemoire();
  base.inserer("channel_accounts", { gestionnaire_id: G, canal: "instagram", ig_user_id: IG, page_id: "111", statut: "en_ligne" });
  const conversation = base.inserer("conversations", {
    gestionnaire_id: G,
    canal: "instagram",
    dernier_message_le: DATE,
    dernier_message_apercu: "Mon adresse : 12 rue X",
  });
  const message = base.inserer("messages", {
    gestionnaire_id: G,
    conversation_id: conversation.id,
    canal: "instagram",
    direction: "entrant",
    auteur: "client",
    type: "image",
    contenu: "Mon adresse : 12 rue X",
    transcription: null,
    media_url: `${G}/contact-1/ig_mid_1.jpg`,
    media_type: "image/jpeg",
    identifiant_fournisseur: "ig_mid_1",
    metadonnees: { nom_fichier: "photo.jpg" },
    created_at: DATE,
  });
  base.inserer("webhook_events", {
    fournisseur: "meta_social",
    identifiant_fournisseur: "msg:ig_mid_1",
    compte_fournisseur: IG,
    type_evenement: "message_entrant",
    charge_utile: { objet: "instagram", compte: IG, messaging: { message: { mid: "ig_mid_1", text: "Mon adresse : 12 rue X" } } },
  });
  const client = base.client();
  const supprimes: string[] = [];
  Object.assign(client, {
    storage: {
      from: (bucket: string) => ({
        remove: async (chemins: string[]) => {
          supprimes.push(...chemins.map((c) => `${bucket}/${c}`));
          return { data: [], error: null };
        },
      }),
    },
  });
  const deps: DependancesSocial = {
    supabase: client,
    genererReponse: vi.fn(),
    transcrire: vi.fn(),
    googleCalendarConnecte: vi.fn(),
    telecharger: vi.fn(),
    extensionPourType: () => "jpg",
  };
  return { base, deps, supprimes, messageId: message.id as string };
}

const notificationRetrait = {
  object: "instagram",
  entry: [{ id: IG, time: 1765357200000, messaging: [{ sender: { id: IGSID }, recipient: { id: IG }, timestamp: 1765357200000, message: { mid: "ig_mid_1", is_deleted: true } }] }],
};

function evenementDe(corps: unknown): EvenementSocial {
  const [e] = decouperNotificationSociale(corps).evenements;
  return { id: "ev-retrait", type_evenement: e.type, identifiant_fournisseur: e.identifiant, compte_fournisseur: e.compte, charge_utile: e.charge };
}

describe("message retiré par le client (Instagram, Messenger)", () => {
  it("le webhook is_deleted devient un événement distinct, sans contenu", () => {
    const { evenements, ignores } = decouperNotificationSociale(notificationRetrait);
    expect(ignores).toBe(0);
    expect(evenements).toEqual([
      {
        type: "retrait",
        identifiant: "retire:ig_mid_1",
        compte: IG,
        charge: {
          objet: "instagram",
          compte: IG,
          retrait: true,
          messaging: { sender: { id: IGSID }, recipient: { id: IG }, timestamp: 1765357200000, message: { mid: "ig_mid_1", is_deleted: true } },
        },
      },
    ]);
  });

  it("efface le contenu en base, le média stocké, l'aperçu et la charge brute, sans réponse de l'assistant", async () => {
    const { base, deps, supprimes, messageId } = preparer();
    await traiterEvenementSocial(evenementDe(notificationRetrait), deps);

    const message = base.table("messages").find((m) => m.id === messageId)!;
    expect(message).toMatchObject({ contenu: null, transcription: null, media_url: null, media_type: null });
    expect(message.metadonnees).toMatchObject({ retire: true });
    expect(JSON.stringify(message.metadonnees)).not.toContain("photo.jpg");
    expect(supprimes).toEqual([`medias-messages/${G}/contact-1/ig_mid_1.jpg`]);
    expect(base.table("conversations")[0].dernier_message_apercu).toBe(TEXTE_MESSAGE_RETIRE);
    expect(JSON.stringify(base.table("webhook_events")[0].charge_utile)).not.toContain("adresse");
    expect(deps.genererReponse).not.toHaveBeenCalled();
    expect(base.table("messages")).toHaveLength(1);
  });

  it("retrait reçu avant le traitement du message : le message d'origine n'est jamais enregistré", async () => {
    const { base, deps } = preparer();
    base.table("messages").splice(0);
    await traiterEvenementSocial(evenementDe(notificationRetrait), deps);
    // Le message d'origine, traité ensuite avec sa charge (remplacée), est un retrait.
    const origine = base.table("webhook_events")[0];
    await traiterEvenementSocial(
      { id: "ev-origine", type_evenement: "message_entrant", identifiant_fournisseur: "msg:ig_mid_1", compte_fournisseur: IG, charge_utile: origine.charge_utile as Record<string, unknown> },
      deps
    );
    expect(base.table("messages")).toHaveLength(0);
    expect(deps.genererReponse).not.toHaveBeenCalled();
  });

  it("ne touche pas un message d'un autre compte", async () => {
    const { base, deps, messageId } = preparer();
    const autre = { ...notificationRetrait, entry: [{ ...notificationRetrait.entry[0], id: "17841499999999999" }] };
    await traiterEvenementSocial(evenementDe(autre), deps);
    expect(base.table("messages").find((m) => m.id === messageId)!.contenu).toBe("Mon adresse : 12 rue X");
  });
});

describe("retrait reçu deux fois", () => {
  it("type « retrait », un seul événement enregistré et traité", async () => {
    const base = new BaseMemoire({ webhook_events: [{ colonnes: ["fournisseur", "identifiant_fournisseur"] }] });
    const traiter = vi.fn(async () => undefined);
    const secret = "secret-de-test";
    const envoyer = async () => {
      const corps = JSON.stringify(notificationRetrait);
      const signature = `sha256=${createHmac("sha256", secret).update(corps, "utf8").digest("hex")}`;
      const r = await recevoirWebhookSocial(
        new Request("https://app.akilai.sn/api/meta-social/webhook", { method: "POST", headers: { "x-hub-signature-256": signature }, body: corps }),
        { supabase: () => base.client(), planifier: (t) => void t(), traiter, secret }
      );
      expect(r.status).toBe(200);
    };
    await envoyer();
    await envoyer();
    const lignes = base.table("webhook_events");
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ type_evenement: "retrait", identifiant_fournisseur: "retire:ig_mid_1" });
    expect(traiter).toHaveBeenCalledTimes(1);
  });

  it("le message d'origine dont la charge a été effacée n'est jamais compté comme un second retrait", async () => {
    const { base, deps } = preparer();
    await traiterEvenementSocial(evenementDe(notificationRetrait), deps);
    const origine = base.table("webhook_events").find((e) => e.identifiant_fournisseur === "msg:ig_mid_1")!;
    expect(origine.charge_utile).toMatchObject({ efface_par_retrait: true });
    expect((origine.charge_utile as Record<string, unknown>).retrait).toBeUndefined();
    const r = await traiterEvenementSocial(
      { id: "ev-origine", type_evenement: "message_entrant", identifiant_fournisseur: "msg:ig_mid_1", compte_fournisseur: IG, charge_utile: origine.charge_utile as Record<string, unknown> },
      deps
    );
    expect(r).toBe("autre");
  });
});
