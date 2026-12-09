import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dossierPiecesJointes,
  ErreurReponse,
  lireEtiquettes,
  MESSAGE_HORS_FENETRE,
  preparerPieceJointe,
  repondreDepuisDashboard,
} from "@/lib/canaux/reponse-humaine";
import { estTransfereeNonTraitee, lireFiltres, motifRecherche, trierConversations, type ConversationListe } from "@/lib/canaux/boite";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import { creerFauxSupabase, type AppelStockage, type AppelSupabase, type ReponseSupabase } from "./faux-supabase";

// Route d'écriture du dashboard : session et client service_role simulés.
const route = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/auth/gestionnaire-actuel", () => ({ getGestionnaireActuel: async () => ({ id: "g-1" }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => route.client }));

beforeAll(() => {
  process.env.TWILIO_ACCOUNT_SID = "AC00000000000000000000000000000000";
  process.env.TWILIO_AUTH_TOKEN = "jeton-de-test";
});

const MAINTENANT = new Date("2026-12-09T10:00:00Z");
const NOTRE_NUMERO = "+221781863880";
const CLIENT = "+221770000001";
const SOUS_COMPTE = "AC11111111111111111111111111111111";
const PDF = `${dossierPiecesJointes("g-1", "conv-1")}/0f8fad5b-d9cb-469f-a165-70867728950e.pdf`;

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
    dernier_entrant_le: new Date(MAINTENANT.getTime() - 60 * 60_000).toISOString(),
    non_lus: 3,
    ...autres,
  };
}

// Faux Supabase d'une conversation de g-1 (aucune autre n'existe).
function fauxDashboard(conv: Record<string, unknown> | null, stockage?: (a: AppelStockage) => ReponseSupabase | undefined) {
  return creerFauxSupabase((appel: AppelSupabase) => {
    if (appel.table === "conversations" && appel.operation === "select") {
      const autreGestionnaire = appel.filtres.some(([n, col, v]) => n === "eq" && col === "gestionnaire_id" && v !== "g-1");
      return { data: autreGestionnaire ? null : conv };
    }
    if (appel.table === "channel_accounts" && appel.operation === "select") {
      // Numéro de la conversation, puis sous-compte Twilio émetteur.
      return { data: { numero_e164: NOTRE_NUMERO, automatisation_id: "auto-1", twilio_sous_compte_sid: SOUS_COMPTE } };
    }
    if (appel.table === "contacts") return { data: { telephone: CLIENT } };
    if (appel.table === "automatisations") return { data: { delai_reprise_ia_minutes: 90 } };
    if (appel.table === "messages" && appel.operation === "insert") return { data: { id: "msg-1" } };
    if (appel.table === "conversations" && appel.operation === "update") return { data: { id: "conv-1" } };
    return {};
  }, stockage);
}

const deps = (envoyer = vi.fn().mockResolvedValue({ sid: "SM12345678901234567890123456789012", statut: "queued" })) => ({
  envoyer,
  maintenant: () => MAINTENANT,
});

const majConversation = (appels: AppelSupabase[]) =>
  appels.filter((a) => a.table === "conversations" && a.operation === "update").map((a) => a.valeurs as Record<string, unknown>);

describe("réponse depuis le dashboard", () => {
  it("envoie le texte depuis le numéro de la conversation, l'enregistre comme humain et met l'IA en pause (même règle de reprise)", async () => {
    const { client, appels } = fauxDashboard(conversation());
    const d = deps();
    const r = await repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "  Bonjour, je m'en occupe.  " }, d);

    expect(r.messageId).toBe("msg-1");
    expect(d.envoyer).toHaveBeenCalledWith(
      { type: "sous_compte", accountSid: SOUS_COMPTE },
      expect.objectContaining({ from: `whatsapp:${NOTRE_NUMERO}`, to: `whatsapp:${CLIENT}`, corps: "Bonjour, je m'en occupe.", mediaUrl: undefined })
    );
    const message = appels.find((a) => a.table === "messages" && a.operation === "insert")?.valeurs;
    expect(message).toMatchObject({ direction: "sortant", auteur: "humain", type: "texte", metadonnees: { source: "dashboard" } });

    const [pause, lue] = majConversation(appels);
    expect(pause).toMatchObject({
      ia_active: false,
      ia_pause_raison: "echo_humain",
      ia_reprise_prevue_le: new Date(MAINTENANT.getTime() + 90 * 60_000).toISOString(),
    });
    expect(lue).toEqual({ non_lus: 0 });
  });

  it("une pause manuelle reste manuelle (pas de reprise automatique)", async () => {
    const { client, appels } = fauxDashboard(conversation({ ia_active: false, ia_pause_raison: "manuel", ia_pause_le: MAINTENANT.toISOString() }));
    await repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "Ok" }, deps());
    expect(majConversation(appels)[0]).toMatchObject({ ia_pause_raison: "manuel", ia_reprise_prevue_le: null });
  });

  it("refuse hors de la fenêtre de 24 h : rien n'est envoyé ni enregistré", async () => {
    const vieille = conversation({ dernier_entrant_le: new Date(MAINTENANT.getTime() - 25 * 3600_000).toISOString() });
    const { client, appels } = fauxDashboard(vieille);
    const d = deps();
    const promesse = repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "Bonjour" }, d);
    await expect(promesse).rejects.toMatchObject({ message: MESSAGE_HORS_FENETRE, statut: 409 });
    expect(d.envoyer).not.toHaveBeenCalled();
    expect(appels.some((a) => a.operation === "insert" || a.operation === "update")).toBe(false);
  });

  it("refuse la conversation d'un autre gestionnaire, un message vide ou trop long", async () => {
    const { client } = fauxDashboard(conversation());
    await expect(repondreDepuisDashboard(client, { gestionnaireId: "g-2", conversationId: "conv-1", texte: "x" }, deps())).rejects.toMatchObject({ statut: 404 });
    await expect(repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "   " }, deps())).rejects.toBeInstanceOf(ErreurReponse);
    await expect(repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "x".repeat(5000) }, deps())).rejects.toBeInstanceOf(ErreurReponse);
  });

  it("refuse si le numéro de la conversation n'est plus connecté", async () => {
    const { client } = fauxDashboard(conversation({ channel_account_id: null }));
    await expect(repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "x" }, deps())).rejects.toMatchObject({ statut: 409 });
  });
});

describe("pièces jointes", () => {
  it("délivre une URL d'envoi signée dans le dossier de la conversation, après contrôle du type et de la taille", async () => {
    const { client, appelsStockage } = fauxDashboard(conversation(), (a) =>
      a.methode === "createSignedUploadUrl" ? { data: { path: a.args[0], token: "jeton-envoi" } } : undefined
    );
    const r = await preparerPieceJointe(client, { gestionnaireId: "g-1", conversationId: "conv-1", typeMime: "application/pdf", taille: 200_000 });
    expect(r.bucket).toBe("medias-messages");
    expect(r.chemin).toMatch(new RegExp(`^g-1/sortants/conv-1/[0-9a-f-]{36}\\.pdf$`));
    expect(appelsStockage[0]).toMatchObject({ bucket: "medias-messages", methode: "createSignedUploadUrl" });

    await expect(preparerPieceJointe(client, { gestionnaireId: "g-1", conversationId: "conv-1", typeMime: "video/mp4", taille: 10 })).rejects.toBeInstanceOf(ErreurReponse);
    // Image : 5 Mo au plus sur WhatsApp.
    await expect(
      preparerPieceJointe(client, { gestionnaireId: "g-1", conversationId: "conv-1", typeMime: "image/jpeg", taille: 6 * 1024 * 1024 })
    ).rejects.toBeInstanceOf(ErreurReponse);
  });

  it("envoie le document stocké avec une URL signée et l'enregistre (type, chemin, nom de fichier)", async () => {
    const { client, appels } = fauxDashboard(conversation(), (a) => {
      if (a.methode === "list") return { data: [{ name: PDF.split("/").pop(), metadata: { size: 120_000, mimetype: "application/pdf" } }] };
      if (a.methode === "createSignedUrl") return { data: { signedUrl: "https://stockage.exemple/signe" } };
      return undefined;
    });
    const d = deps();
    await repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "", pieceJointe: { chemin: PDF, nomFichier: "devis.pdf" } }, d);
    expect(d.envoyer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ mediaUrl: "https://stockage.exemple/signe", corps: "" }));
    expect(appels.find((a) => a.table === "messages" && a.operation === "insert")?.valeurs).toMatchObject({
      type: "document",
      contenu: null,
      media_url: PDF,
      media_type: "application/pdf",
      metadonnees: { source: "dashboard", nom_fichier: "devis.pdf" },
    });
  });

  it("refuse un chemin hors du dossier de la conversation ou un fichier absent", async () => {
    const { client } = fauxDashboard(conversation(), (a) => (a.methode === "list" ? { data: [] } : undefined));
    const d = deps();
    const autre = `g-2/sortants/conv-1/0f8fad5b-d9cb-469f-a165-70867728950e.pdf`;
    await expect(repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "", pieceJointe: { chemin: autre } }, d)).rejects.toBeInstanceOf(ErreurReponse);
    await expect(repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "", pieceJointe: { chemin: PDF } }, d)).rejects.toThrow(/introuvable/);
    expect(d.envoyer).not.toHaveBeenCalled();
  });
});

describe("route d'écriture : marquer lu, étiquettes, réponse", () => {
  let appels: AppelSupabase[];
  beforeEach(() => {
    const faux = fauxDashboard(conversation());
    route.client = faux.client;
    appels = faux.appels;
  });

  async function poster(corps: Record<string, unknown>) {
    const { POST } = await import("@/app/api/dashboard/write/route");
    const reponse = await POST(new Request("http://localhost/api/dashboard/write", { method: "POST", body: JSON.stringify(corps) }));
    return { statut: reponse.status, corps: await reponse.json() };
  }

  it("marquerLue remet les non-lus à zéro, sur la conversation du gestionnaire de la session", async () => {
    const r = await poster({ action: "conversation.marquerLue", conversationId: "conv-1" });
    expect(r.corps.ok).toBe(true);
    const maj = appels.find((a) => a.table === "conversations" && a.operation === "update");
    expect(maj?.valeurs).toEqual({ non_lus: 0 });
    expect(maj?.filtres).toContainEqual(["eq", "gestionnaire_id", "g-1"]);
  });

  it("setEtiquettes valide et dédoublonne", async () => {
    const r = await poster({ action: "conversation.setEtiquettes", conversationId: "conv-1", etiquettes: ["VIP", " vip ", "Livraison  express"] });
    expect(r.corps).toEqual({ ok: true, data: { etiquettes: ["VIP", "Livraison express"] } });
    const refus = await poster({ action: "conversation.setEtiquettes", conversationId: "conv-1", etiquettes: ["x".repeat(31)] });
    expect(refus.statut).toBe(400);
  });

  it("une réponse hors fenêtre renvoie 409 et le texte attendu", async () => {
    route.client = fauxDashboard(conversation({ dernier_entrant_le: "2020-01-01T00:00:00Z" })).client;
    const r = await poster({ action: "conversation.repondre", conversationId: "conv-1", texte: "Bonjour" });
    expect(r.statut).toBe(409);
    expect(r.corps.error).toBe(MESSAGE_HORS_FENETRE);
  });
});

describe("médias reçus", () => {
  function fauxEntrantMedia(contentType: string) {
    return creerFauxSupabase((appel) => {
      if (appel.rpc === "reserver_evenement_webhook") {
        return {
          data: [
            {
              id: "evt-1",
              fournisseur: "twilio",
              type_evenement: "message",
              identifiant_fournisseur: "SM55555555555555555555555555555555",
              compte_fournisseur: "AC00000000000000000000000000000000",
              tentatives: 1,
              charge_utile: {
                MessageSid: "SM55555555555555555555555555555555",
                From: `whatsapp:${CLIENT}`,
                To: `whatsapp:${NOTRE_NUMERO}`,
                Body: "",
                NumMedia: "1",
                MediaUrl0: "https://api.twilio.com/2010-04-01/Accounts/AC0/Messages/SM5/Media/ME1",
                MediaContentType0: contentType,
              },
            },
          ],
        };
      }
      if (appel.table === "automatisations") {
        // Seul NOTRE_NUMERO a un assistant (sinon le message serait un écho).
        const numeros = (appel.filtres.find(([nom]) => nom === "in")?.[2] as string[] | undefined) ?? [];
        if (!numeros.some((n) => n.includes(NOTRE_NUMERO))) return { data: null };
        return {
          data: {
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
            sujets_sensibles: [],
            delai_reprise_ia_minutes: 120,
          },
        };
      }
      if (appel.table === "contacts" && appel.operation === "select") return { data: { id: "c-1", nom: "Awa" } };
      if (appel.table === "channel_accounts" && appel.operation === "select") return { data: { id: "canal-1" } };
      if (appel.table === "conversations" && appel.operation === "select") return { data: conversation({ ia_active: false, ia_pause_raison: "manuel" }) };
      if (appel.table === "messages" && appel.operation === "insert") return { data: { id: "msg-x" } };
      return {};
    });
  }

  it("stocke une image reçue dans le bucket privé medias-messages, sous le dossier du gestionnaire", async () => {
    const { client, appels, appelsStockage } = fauxEntrantMedia("image/jpeg");
    const telechargerMedia = vi.fn().mockResolvedValue({ buffer: Buffer.alloc(1000), contentType: "image/jpeg" });
    expect(await traiterEvenementWebhook("evt-1", { supabase: client, telechargerMedia, genererReponse: vi.fn(), envoyer: vi.fn() })).toBe("traite");
    expect(appelsStockage[0]).toMatchObject({ bucket: "medias-messages", methode: "upload" });
    expect(appelsStockage[0].args[0]).toBe("g-1/c-1/SM55555555555555555555555555555555.jpg");
    expect(appels.find((a) => a.table === "messages" && a.operation === "insert")?.valeurs).toMatchObject({
      type: "image",
      media_url: "g-1/c-1/SM55555555555555555555555555555555.jpg",
    });
  });

  it("ne stocke pas un fichier trop lourd ou d'un type non accepté (le message reste enregistré)", async () => {
    for (const [type, taille] of [
      ["application/pdf", 17 * 1024 * 1024],
      ["application/zip", 100],
    ] as const) {
      const { client, appels, appelsStockage } = fauxEntrantMedia(type);
      const telechargerMedia = vi.fn().mockResolvedValue({ buffer: Buffer.alloc(taille), contentType: type });
      expect(await traiterEvenementWebhook("evt-1", { supabase: client, telechargerMedia, genererReponse: vi.fn(), envoyer: vi.fn() })).toBe("traite");
      expect(appelsStockage).toHaveLength(0);
      expect(appels.find((a) => a.table === "messages" && a.operation === "insert")?.valeurs).toMatchObject({ type: "document", media_url: null });
    }
  });
});

describe("liste de la boîte de réception", () => {
  const base: ConversationListe = {
    id: "",
    canal: "whatsapp",
    contact_id: "c",
    statut: "ouvert",
    ia_active: true,
    ia_pause_raison: null,
    dernier_message_apercu: null,
    dernier_message_le: null,
    non_lus: 0,
    etiquettes: [],
    contact: null,
  };

  it("met en tête les transferts non traités, puis la plus récente d'abord", () => {
    const liste = trierConversations([
      { ...base, id: "ancienne", dernier_message_le: "2026-12-01T10:00:00Z" },
      { ...base, id: "transfert", ia_active: false, ia_pause_raison: "transfert_outil", dernier_message_le: "2026-11-01T10:00:00Z" },
      { ...base, id: "recente", dernier_message_le: "2026-12-08T10:00:00Z" },
      { ...base, id: "transfert-resolu", statut: "resolu", ia_active: false, ia_pause_raison: "transfert_outil", dernier_message_le: "2026-12-09T09:00:00Z" },
    ]);
    expect(liste.map((c) => c.id)).toEqual(["transfert", "transfert-resolu", "recente", "ancienne"]);
    expect(estTransfereeNonTraitee({ ia_active: false, ia_pause_raison: "echo_humain", statut: "ouvert" })).toBe(false);
  });

  it("lit les filtres de l'adresse et échappe la recherche", () => {
    expect(lireFiltres({ statut: "inconnu", pause: "1", nonlus: "1", q: " awa " })).toMatchObject({ statut: "", pause: true, nonLus: true, q: "awa" });
    expect(motifRecherche("50%,(a)")).toBe("%50\\%  a %");
    expect(lireEtiquettes(new Array(11).fill("a"))).toBeNull();
  });
});
