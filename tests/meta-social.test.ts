import { createHmac, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { decouperNotificationSociale, recevoirWebhookSocial } from "@/lib/meta-social/reception";
import { traiterEvenementSocial, type DependancesSocial, type EvenementSocial } from "@/lib/meta-social/traitement";
import { envoyerMessageSocial, ErreurEnvoiSocial } from "@/lib/meta-social/envoi";
import { ErreurCommentaire, repondreEnPrive } from "@/lib/meta-social/commentaires";
import { signerStateMeta, verifierStateMeta } from "@/lib/meta-social/connexion";
import { lireSignedRequest } from "@/lib/meta-social/conformite";
import { repondreDepuisDashboard } from "@/lib/canaux/reponse-humaine";
import { MESSAGE_HORS_FENETRE_META } from "@/lib/canaux/boite";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { REPONSE_IGNORER } from "@/lib/assistant/ia";
import { encoderIdentifiantMeta } from "@/lib/meta-social/identifiants";
import { creerFauxSupabase, type AppelSupabase, type ReponseSupabase } from "./faux-supabase";

// Routes de conformité : client service_role simulé.
const route = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => route.client }));

const SECRET_SOCIAL = "secret-app-social-de-test";
const PAGE = "111222333444555";
const IG = "17841400000000000";
const PSID = "2400000000000001";
const IGSID = "980000000000001";
const JETON_PAGE = "EAAG-jeton-de-page-de-test";
const MAINTENANT = Date.now();

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.META_SOCIAL_APP_ID = "1898231354947158";
  process.env.META_SOCIAL_APP_SECRET = SECRET_SOCIAL;
  // Le secret de l'app WhatsApp ne doit jamais servir ici.
  process.env.META_APP_SECRET = "secret-app-whatsapp";
});

const signer = (corps: string, secret = SECRET_SOCIAL) => `sha256=${createHmac("sha256", secret).update(corps, "utf8").digest("hex")}`;

function requete(corps: unknown, signature?: string) {
  const texte = JSON.stringify(corps);
  return new Request("https://app.akilai.sn/api/meta-social/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature ?? signer(texte) },
    body: texte,
  });
}

const MESSENGER = {
  object: "page",
  entry: [
    {
      id: PAGE,
      time: 1765270000000,
      messaging: [
        { sender: { id: PSID }, recipient: { id: PAGE }, timestamp: 1765270000000, message: { mid: "m_abc", text: "Bonjour, vous livrez ?" } },
        { sender: { id: PSID }, recipient: { id: PAGE }, timestamp: 1765270000500, read: { watermark: 1 } },
      ],
    },
  ],
};

// --- Webhook ----------------------------------------------------------------------------

describe("webhook AkilAI Social", () => {
  function deps() {
    const { client, appels } = creerFauxSupabase((a) => (a.table === "webhook_events" ? { data: [{ id: "ev-1" }] } : {}));
    const planifier = vi.fn();
    return { client, appels, planifier, d: { supabase: () => client, planifier, traiter: vi.fn() } };
  }

  it("signature valide (META_SOCIAL_APP_SECRET) : événement enregistré (meta_social, dédoublonné par mid), 200 immédiat", async () => {
    const { appels, planifier, d } = deps();
    const r = await recevoirWebhookSocial(requete(MESSENGER), d);
    expect(r.status).toBe(200);
    const upsert = appels.find((a) => a.table === "webhook_events")!;
    expect(upsert.operation).toBe("upsert");
    expect(upsert.valeurs).toEqual([
      expect.objectContaining({ fournisseur: "meta_social", type_evenement: "message_entrant", identifiant_fournisseur: "msg:m_abc", compte_fournisseur: PAGE }),
    ]);
    expect(upsert.options).toEqual({ onConflict: "fournisseur,identifiant_fournisseur", ignoreDuplicates: true });
    expect(planifier).toHaveBeenCalledOnce();
  });

  it("signature invalide ou faite avec le secret de l'app WhatsApp : 403, rien d'enregistré", async () => {
    for (const signature of ["sha256=00", signer(JSON.stringify(MESSENGER), "secret-app-whatsapp")]) {
      const { appels, d } = deps();
      const r = await recevoirWebhookSocial(requete(MESSENGER, signature), d);
      expect(r.status).toBe(403);
      expect(appels).toHaveLength(0);
    }
  });

  it("découpe Messenger, échos, commentaires Facebook et Instagram ; ignore les accusés de lecture", () => {
    const { evenements, ignores } = decouperNotificationSociale({
      object: "page",
      entry: [
        {
          id: PAGE,
          messaging: [{ sender: { id: PAGE }, recipient: { id: PSID }, message: { mid: "m_echo", is_echo: true, text: "Oui" } }],
          changes: [
            { field: "feed", value: { item: "comment", verb: "add", comment_id: "p_1_c_1", post_id: "p_1", from: { id: "u1", name: "Awa" }, message: "Prix ?" } },
            { field: "feed", value: { item: "reaction", verb: "add" } },
          ],
        },
      ],
    });
    expect(evenements.map((e) => [e.type, e.identifiant])).toEqual([
      ["echo", "msg:m_echo"],
      ["commentaire", "commentaire:p_1_c_1"],
    ]);
    expect(ignores).toBe(1);
    const ig = decouperNotificationSociale({
      object: "instagram",
      entry: [{ id: IG, changes: [{ field: "comments", value: { id: "1790", text: "Top", from: { id: IGSID, username: "awa" }, media: { id: "med_1" } } }] }],
    });
    expect(ig.evenements[0]).toMatchObject({ type: "commentaire", identifiant: "commentaire:1790", compte: IG });
  });
});

// --- Traitement --------------------------------------------------------------------------

function compte(canal: "facebook" | "instagram", autres: Record<string, unknown> = {}) {
  return {
    id: canal === "facebook" ? "ca-fb" : "ca-ig",
    gestionnaire_id: "g-1",
    canal,
    page_id: PAGE,
    ig_user_id: canal === "instagram" ? IG : null,
    nom: canal === "facebook" ? "AkilAI" : "@akilai_sn",
    statut: "en_ligne",
    jeton_chiffre: chiffrerCleApi(JETON_PAGE),
    automatisation_id: "auto-1",
    repondre_commentaires: false,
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
  sujets_sensibles: [],
  delai_reprise_ia_minutes: 120,
};

function conversation(canal: string, autres: Record<string, unknown> = {}) {
  return {
    id: "conv-1",
    gestionnaire_id: "g-1",
    contact_id: "contact-1",
    canal,
    channel_account_id: canal === "instagram" ? "ca-ig" : "ca-fb",
    statut: "ouvert",
    ia_active: true,
    ia_pause_raison: null,
    ia_pause_le: null,
    ia_reprise_prevue_le: null,
    dernier_entrant_le: new Date(MAINTENANT - 60_000).toISOString(),
    non_lus: 1,
    publication_id: null,
    ...autres,
  };
}

type Options = {
  compte: Record<string, unknown> | null;
  conversation?: Record<string, unknown>;
  messageExistant?: Record<string, unknown> | null;
  commentaire?: Record<string, unknown> | null;
  // Commentaire reçu par webhook : inconnu jusqu'à son insertion.
  commentaireNouveau?: boolean;
};

function fauxSocial(o: Options) {
  // Un commentaire n'est lu en base qu'une fois inséré (sauf commentaire
  // déjà connu : réponse privée).
  let commentaireInsere = false;
  return creerFauxSupabase((a: AppelSupabase): ReponseSupabase | undefined => {
    if (a.table === "comments" && a.operation === "insert") commentaireInsere = true;
    if (a.table === "channel_accounts" && a.operation === "select") return { data: o.compte };
    if (a.table === "contacts" && a.operation === "select") return { data: null };
    if (a.table === "contacts" && a.operation === "insert") return { data: { id: "contact-1", nom: (a.valeurs as { nom: string | null }).nom } };
    if (a.table === "conversations" && a.operation === "select") return { data: o.conversation ?? conversation("messenger") };
    if (a.table === "messages" && a.operation === "select" && a.unique === "maybeSingle") return { data: o.messageExistant ?? null };
    if (a.table === "messages" && a.operation === "select") return { data: [], count: 0 };
    if (a.table === "messages" && a.operation === "insert") return { data: { id: "msg-1" } };
    if (a.table === "automatisations") return { data: AUTOMATISATION };
    if (a.table === "comments" && a.operation === "select") {
      return { data: o.commentaireNouveau && !commentaireInsere ? null : o.commentaire ?? null };
    }
    if (a.table === "comments" && a.operation === "update") return { data: [{ id: "com-1" }] };
    return {};
  });
}

function fauxGraph(reponses: (url: string) => unknown = () => ({ message_id: "m_reponse", recipient_id: PSID })) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    void init;
    return new Response(JSON.stringify(reponses(url)), { status: 200 });
  });
}

function depsSocial(client: ReturnType<typeof creerFauxSupabase>["client"], requeteGraph: ReturnType<typeof fauxGraph>, texte = "Oui, partout à Dakar.") {
  const d: DependancesSocial = {
    supabase: client,
    genererReponse: vi.fn().mockResolvedValue({ texte }),
    transcrire: vi.fn(),
    googleCalendarConnecte: vi.fn().mockResolvedValue(false),
    telecharger: vi.fn(),
    requete: requeteGraph as unknown as DependancesSocial["requete"],
    extensionPourType: () => "jpg",
  };
  return d;
}

const evenement = (type: string, charge: Record<string, unknown>): EvenementSocial => ({
  id: "ev-1",
  type_evenement: type,
  identifiant_fournisseur: "x",
  compte_fournisseur: String(charge.compte),
  charge_utile: charge,
});

const envoisGraph = (requeteGraph: ReturnType<typeof fauxGraph>) =>
  requeteGraph.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([url, init]) => ({ url: url as string, corps: JSON.parse(String(init!.body)), auth: (init!.headers as Record<string, string>).Authorization }));

describe("traitement Facebook / Instagram", () => {
  it("Page inconnue : événement ignoré, rien d'enregistré ni d'envoyé", async () => {
    const { client, appels } = fauxSocial({ compte: null });
    const g = fauxGraph();
    const r = await traiterEvenementSocial(evenement("message_entrant", { objet: "page", compte: "999", messaging: MESSENGER.entry[0].messaging[0] }), depsSocial(client, g));
    expect(r).toBe("autre");
    expect(appels.filter((a) => a.operation === "insert")).toHaveLength(0);
    expect(g).not.toHaveBeenCalled();
  });

  it("Messenger de bout en bout : contact par PSID (nom lu chez Meta), message enregistré, réponse IA envoyée par la Page avec le jeton de Page", async () => {
    const { client, appels } = fauxSocial({ compte: compte("facebook") });
    const g = fauxGraph((url) => (url.includes(`/${PSID}?`) ? { first_name: "Awa", last_name: "Diop" } : { message_id: "m_reponse" }));
    const r = await traiterEvenementSocial(
      evenement("message_entrant", { objet: "page", compte: PAGE, messaging: MESSENGER.entry[0].messaging[0] }),
      depsSocial(client, g)
    );
    expect(r).toBe("message_entrant");
    const contact = appels.find((a) => a.table === "contacts" && a.operation === "insert")!.valeurs;
    expect(contact).toMatchObject({ canal_origine: "messenger", identifiant_externe: PSID, nom: "Awa Diop" });
    const inserts = appels.filter((a) => a.table === "messages" && a.operation === "insert").map((a) => a.valeurs as Record<string, unknown>);
    expect(inserts[0]).toMatchObject({ canal: "messenger", direction: "entrant", auteur: "client", contenu: "Bonjour, vous livrez ?", identifiant_fournisseur: "m_abc" });
    expect(inserts[1]).toMatchObject({ direction: "sortant", auteur: "ia", statut_livraison: "en_attente" });
    const [envoi] = envoisGraph(g);
    expect(envoi.url).toContain(`/${PAGE}/messages`);
    expect(envoi.auth).toBe(`Bearer ${JETON_PAGE}`);
    expect(envoi.url).not.toContain(JETON_PAGE);
    expect(envoi.corps).toEqual({ recipient: { id: PSID }, messaging_type: "RESPONSE", message: { text: "Oui, partout à Dakar." } });
    const maj = appels.find((a) => a.table === "messages" && a.operation === "update")!.valeurs;
    expect(maj).toEqual({ identifiant_fournisseur: "m_reponse", statut_livraison: "envoye" });
  });

  it("Instagram Direct de bout en bout : contact par IGSID, réponse envoyée par le compte Instagram (texte ≤ 1 000 caractères)", async () => {
    const { client, appels } = fauxSocial({ compte: compte("instagram"), conversation: conversation("instagram") });
    const g = fauxGraph((url) => (url.includes(`/${IGSID}?`) ? { name: "Awa", username: "awa.d" } : { message_id: "ig_m_rep" }));
    const longue = "a".repeat(1500);
    await traiterEvenementSocial(
      evenement("message_entrant", {
        objet: "instagram",
        compte: IG,
        messaging: { sender: { id: IGSID }, recipient: { id: IG }, timestamp: 1765270000000, message: { mid: "ig_mid_1", text: "Salut" } },
      }),
      depsSocial(client, g, longue)
    );
    expect(appels.find((a) => a.table === "contacts" && a.operation === "insert")!.valeurs).toMatchObject({
      canal_origine: "instagram",
      identifiant_externe: IGSID,
      nom_utilisateur: "awa.d",
    });
    const [envoi] = envoisGraph(g);
    expect(envoi.url).toContain(`/${IG}/messages`);
    expect(envoi.corps.messaging_type).toBeUndefined();
    expect(envoi.corps.message.text.length).toBeLessThanOrEqual(1000);
  });

  it("écho envoyé depuis Meta Business Suite : sortant « humain », l'IA se met en pause ; écho de nos propres envois ignoré", async () => {
    const echo = { sender: { id: PAGE }, recipient: { id: PSID }, timestamp: 1765270000000, message: { mid: "m_echo", is_echo: true, text: "Je regarde" } };
    const { client, appels } = fauxSocial({ compte: compte("facebook") });
    const r = await traiterEvenementSocial(evenement("echo", { objet: "page", compte: PAGE, messaging: echo }), depsSocial(client, fauxGraph()));
    expect(r).toBe("echo");
    expect(appels.find((a) => a.table === "messages" && a.operation === "insert")!.valeurs).toMatchObject({
      direction: "sortant",
      auteur: "humain",
      identifiant_fournisseur: "m_echo",
    });
    expect(appels.find((a) => a.table === "conversations" && a.operation === "update")!.valeurs).toMatchObject({
      ia_active: false,
      ia_pause_raison: "echo_humain",
    });

    const notreEcho = { ...echo, message: { ...echo.message, app_id: 1898231354947158 } };
    const autre = fauxSocial({ compte: compte("facebook") });
    await traiterEvenementSocial(evenement("echo", { objet: "page", compte: PAGE, messaging: notreEcho }), depsSocial(autre.client, fauxGraph()));
    expect(autre.appels.filter((a) => a.operation === "insert" || a.operation === "update")).toHaveLength(0);
  });

  it("commentaire : enregistré (comments + message du fil de la publication) ; réponse publique de l'IA seulement si activée, rien sur [IGNORER]", async () => {
    const valeur = { item: "comment", verb: "add", comment_id: "p_1_c_1", post_id: "p_1", from: { id: "u1", name: "Awa" }, message: "C'est combien ?", created_time: 1765270000 };
    const commentaireLu = { id: "com-1", gestionnaire_id: "g-1", channel_account_id: "ca-fb", conversation_id: "conv-1", contact_id: "contact-1", canal: "facebook", commentaire_id: "p_1_c_1", publication_id: "p_1", texte: "C'est combien ?", commentaire_le: new Date().toISOString(), reponse_publique_id: null, reponse_privee_le: null, reponse_privee_id: null };
    const fil = conversation("facebook", { publication_id: "p_1" });

    // Désactivée (par défaut) : rien n'est publié.
    const off = fauxSocial({ compte: compte("facebook"), conversation: fil, commentaire: commentaireLu, commentaireNouveau: true });
    const gOff = fauxGraph();
    await traiterEvenementSocial(evenement("commentaire", { objet: "page", compte: PAGE, commentaire: valeur }), depsSocial(off.client, gOff));
    expect(off.appels.find((a) => a.table === "contacts" && a.operation === "insert")!.valeurs).toMatchObject({ canal_origine: "facebook", nom: "Awa" });
    expect(off.appels.find((a) => a.table === "messages" && a.operation === "insert")!.valeurs).toMatchObject({
      canal: "facebook",
      identifiant_fournisseur: "commentaire:p_1_c_1",
      metadonnees: expect.objectContaining({ commentaire: true, publication_id: "p_1" }),
    });
    expect(envoisGraph(gOff)).toHaveLength(0);

    // Activée : réponse publique sous le commentaire.
    const on = fauxSocial({ compte: compte("facebook", { repondre_commentaires: true }), conversation: fil, commentaire: commentaireLu, commentaireNouveau: true });
    const gOn = fauxGraph(() => ({ id: "p_1_c_2" }));
    await traiterEvenementSocial(evenement("commentaire", { objet: "page", compte: PAGE, commentaire: valeur }), depsSocial(on.client, gOn, "Merci ! Écrivez-nous en privé pour le tarif."));
    const [publication] = envoisGraph(gOn);
    expect(publication.url).toContain("/p_1_c_1/comments");
    expect(publication.corps).toEqual({ message: "Merci ! Écrivez-nous en privé pour le tarif." });

    // Commentaire à ignorer (insulte, spam) : rien n'est publié.
    const ignore = fauxSocial({ compte: compte("facebook", { repondre_commentaires: true }), conversation: fil, commentaire: commentaireLu, commentaireNouveau: true });
    const gIgnore = fauxGraph();
    await traiterEvenementSocial(evenement("commentaire", { objet: "page", compte: PAGE, commentaire: valeur }), depsSocial(ignore.client, gIgnore, REPONSE_IGNORER));
    expect(envoisGraph(gIgnore)).toHaveLength(0);
  });
});

// --- Réponse privée, fenêtre de 24 h ------------------------------------------------------

describe("réponse privée à un commentaire (une seule, dans les 7 jours)", () => {
  const commentaire = (autres: Record<string, unknown> = {}) => ({
    id: "com-1",
    gestionnaire_id: "g-1",
    channel_account_id: "ca-ig",
    conversation_id: "conv-1",
    contact_id: "contact-1",
    canal: "instagram",
    commentaire_id: "1790",
    publication_id: "med_1",
    texte: "Prix ?",
    commentaire_le: new Date(MAINTENANT - 3600_000).toISOString(),
    reponse_publique_id: null,
    reponse_privee_le: null,
    reponse_privee_id: null,
    ...autres,
  });

  it("première réponse : réservée en base puis envoyée avec recipient.comment_id", async () => {
    const { client, appels } = fauxSocial({ compte: compte("instagram"), conversation: conversation("instagram", { publication_id: "med_1" }), commentaire: commentaire() });
    const g = fauxGraph();
    await repondreEnPrive(client, "g-1", "com-1", "Bonjour, voici le tarif.", { requete: g as never });
    const reservation = appels.find((a) => a.table === "comments" && a.operation === "update")!;
    expect(reservation.filtres).toContainEqual(["is", "reponse_privee_le", null]);
    const [envoi] = envoisGraph(g);
    expect(envoi.url).toContain(`/${IG}/messages`);
    expect(envoi.corps).toEqual({ recipient: { comment_id: "1790" }, message: { text: "Bonjour, voici le tarif." } });
  });

  it("deuxième réponse, ou commentaire de plus de 7 jours : refusée (409), rien n'est envoyé", async () => {
    for (const c of [
      commentaire({ reponse_privee_le: new Date().toISOString(), reponse_privee_id: "m_1" }),
      commentaire({ commentaire_le: new Date(MAINTENANT - 8 * 24 * 3600_000).toISOString() }),
    ]) {
      const { client } = fauxSocial({ compte: compte("instagram"), commentaire: c });
      const g = fauxGraph();
      await expect(repondreEnPrive(client, "g-1", "com-1", "Re", { requete: g as never })).rejects.toMatchObject({ statut: 409 });
      expect(g).not.toHaveBeenCalled();
    }
  });

  it("double clic : la réservation conditionnelle échoue pour le second envoi (409)", async () => {
    const { client } = creerFauxSupabase((a) => {
      if (a.table === "comments" && a.operation === "select") return { data: commentaire() };
      if (a.table === "comments" && a.operation === "update") return { data: [] };
      if (a.table === "channel_accounts") return { data: compte("instagram") };
      return {};
    });
    const g = fauxGraph();
    await expect(repondreEnPrive(client, "g-1", "com-1", "Re", { requete: g as never })).rejects.toBeInstanceOf(ErreurCommentaire);
    expect(g).not.toHaveBeenCalled();
  });
});

describe("fenêtre de 24 h (Messenger, Instagram)", () => {
  const vieille = conversation("messenger", { dernier_entrant_le: new Date(MAINTENANT - 25 * 3600_000).toISOString() });

  it("hors fenêtre : aucun envoi par l'assistant ni le connecteur", async () => {
    const { client, appels } = fauxSocial({ compte: compte("facebook"), conversation: vieille });
    const g = fauxGraph();
    await expect(
      envoyerMessageSocial({ supabase: client, conversationId: "conv-1", destinataire: PSID, corps: "Bonjour", auteur: "ia" }, { requete: g as never })
    ).rejects.toMatchObject({ code: "hors_fenetre" });
    expect(g).not.toHaveBeenCalled();
    expect(appels.filter((a) => a.table === "messages" && a.operation === "insert")).toHaveLength(0);
  });

  it("hors fenêtre depuis la boîte de réception : 409 avec l'explication propre à Messenger / Instagram", async () => {
    const { client } = fauxSocial({ compte: compte("facebook"), conversation: vieille });
    await expect(repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "Bonjour" })).rejects.toMatchObject({
      statut: 409,
      message: MESSAGE_HORS_FENETRE_META,
    });
  });

  it("dans la fenêtre : la boîte de réception envoie au PSID du contact", async () => {
    const { client } = creerFauxSupabase((a) => {
      if (a.table === "conversations" && a.operation === "select") return { data: conversation("messenger") };
      if (a.table === "channel_accounts") return { data: compte("facebook") };
      if (a.table === "contacts") return { data: { identifiant_externe: PSID } };
      if (a.table === "messages" && a.operation === "insert") return { data: { id: "msg-1" } };
      if (a.table === "automatisations") return { data: { delai_reprise_ia_minutes: 120 } };
      return {};
    });
    const g = fauxGraph();
    await repondreDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", texte: "Je m'en occupe" }, { requete: g as never });
    expect(envoisGraph(g)[0].corps.recipient).toEqual({ id: PSID });
  });
  void ErreurEnvoiSocial;
});

// --- Connexion : state anti-CSRF --------------------------------------------------------

describe("state OAuth", () => {
  it("accepté seulement avec la bonne signature, le nonce du cookie, le gestionnaire de la session et avant expiration", () => {
    const state = signerStateMeta("g-1", "nonce-1");
    expect(verifierStateMeta(state, "nonce-1", "g-1")).toBe("g-1");
    expect(verifierStateMeta(state, "autre-nonce", "g-1")).toBeNull();
    expect(verifierStateMeta(state, "nonce-1", "g-2")).toBeNull();
    expect(verifierStateMeta(`${state}x`, "nonce-1", "g-1")).toBeNull();
    expect(verifierStateMeta(state, "nonce-1", "g-1", Date.now() + 11 * 60_000)).toBeNull();
  });
});

// --- Conformité ----------------------------------------------------------------------------

function signedRequest(payload: Record<string, unknown>, secret = SECRET_SOCIAL) {
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const s = createHmac("sha256", secret).update(p).digest("base64url");
  return `${s}.${p}`;
}

function requeteForm(url: string, signed: string) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ signed_request: signed }).toString(),
  });
}

describe("désautorisation et suppression des données", () => {
  it("signed_request : vérifié avec META_SOCIAL_APP_SECRET, refusé sinon", () => {
    expect(lireSignedRequest(signedRequest({ algorithm: "HMAC-SHA256", user_id: "u-meta" }))).toMatchObject({ user_id: "u-meta" });
    expect(lireSignedRequest(signedRequest({ algorithm: "HMAC-SHA256", user_id: "u-meta" }, "secret-app-whatsapp"))).toBeNull();
    expect(lireSignedRequest("abc")).toBeNull();
  });

  it("désautorisation : jetons effacés et comptes déconnectés pour cet utilisateur Meta (historique conservé)", async () => {
    const { client, appels } = creerFauxSupabase(() => ({ data: [{ id: "ca-fb" }, { id: "ca-ig" }] }));
    route.client = client;
    const { POST } = await import("@/app/api/meta-social/deauthorize/route");
    const r = await POST(requeteForm("https://app.akilai.sn/api/meta-social/deauthorize", signedRequest({ algorithm: "HMAC-SHA256", user_id: "u-meta" })) as never);
    expect(r.status).toBe(200);
    const maj = appels.find((a) => a.table === "channel_accounts" && a.operation === "update")!;
    expect(maj.valeurs).toMatchObject({ statut: "deconnecte", jeton_chiffre: null });
    expect(maj.filtres).toContainEqual(["eq", "meta_user_id", "u-meta"]);
    expect(appels.some((a) => a.operation === "delete" && a.table === "conversations")).toBe(false);

    const invalide = await POST(requeteForm("https://app.akilai.sn/api/meta-social/deauthorize", "faux.faux") as never);
    expect(invalide.status).toBe(400);
  });

  it("suppression des données : comptes, conversations et contacts supprimés ; réponse { url, confirmation_code }", async () => {
    const { client, appels } = creerFauxSupabase((a) => {
      if (a.table === "channel_accounts" && a.operation === "select") return { data: [{ id: "ca-fb", gestionnaire_id: "g-1" }] };
      if (a.table === "conversations" && a.operation === "select" && !a.options) return { data: [{ id: "conv-1", gestionnaire_id: "g-1", contact_id: "contact-1" }] };
      if (a.table === "conversations" && a.operation === "select") return { count: 0 };
      if (a.table === "contacts" && a.operation === "delete") return { data: [{ id: "contact-1" }] };
      return {};
    });
    route.client = client;
    const { POST } = await import("@/app/api/meta-social/data-deletion/route");
    const r = await POST(
      Object.assign(requeteForm("https://app.akilai.sn/api/meta-social/data-deletion", signedRequest({ algorithm: "HMAC-SHA256", user_id: "u-meta" })), {
        nextUrl: new URL("https://app.akilai.sn/api/meta-social/data-deletion"),
      }) as never
    );
    const corps = await r.json();
    expect(r.status).toBe(200);
    expect(corps.confirmation_code).toMatch(/^[A-Za-z0-9_-]{8,}$/);
    expect(corps.url).toContain(`/suppression-donnees/${corps.confirmation_code}`);
    expect(appels.some((a) => a.table === "conversations" && a.operation === "delete")).toBe(true);
    expect(appels.some((a) => a.table === "channel_accounts" && a.operation === "delete")).toBe(true);
    const demande = appels.find((a) => a.table === "demandes_suppression_meta")!.valeurs as Record<string, unknown>;
    expect(demande.meta_user_empreinte).not.toContain("u-meta");
    expect(demande.statut).toBe("terminee");
  });
});

void ({} as ReponseSupabase);

// --- Échos de nos propres envois et messages retirés (incident du 10 décembre) ---------

describe("écho de nos propres envois : jamais compté comme une réponse humaine", () => {
  // Même message Instagram : l'API d'envoi répond « new_ig_dm_item:… »,
  // l'écho porte « ig_dm_item:… » (et pas d'app_id).
  const SUITE = `1:IGMessageID:${IG}:340282366841710301244259349491542166863:33147305410481096368632064844496896`;
  const ID_API = encoderIdentifiantMeta(`new_ig_dm_item:${SUITE}`);
  const MID_ECHO = encoderIdentifiantMeta(`ig_dm_item:${SUITE}`);
  const echoIg = (mid: string) => ({ sender: { id: IG }, recipient: { id: IGSID }, timestamp: 1765383028000, message: { mid, is_echo: true, text: "Oui, partout à Dakar." } });

  function fauxEcho(o: { parIdentifiant?: (id: string) => boolean; recents?: string[] } = {}) {
    return creerFauxSupabase((a) => {
      if (a.table === "channel_accounts") return { data: compte("instagram") };
      if (a.table === "contacts" && a.operation === "select") return { data: { id: "contact-1", nom: "Awa" } };
      if (a.table === "conversations" && a.operation === "select") return { data: conversation("instagram") };
      if (a.table === "messages" && a.operation === "select" && a.unique === "maybeSingle") {
        const id = a.filtres.find((f) => f[0] === "eq" && f[1] === "identifiant_fournisseur")?.[2] as string;
        return { data: o.parIdentifiant?.(id) ? { id: "msg-ia", conversation_id: "conv-1", created_at: new Date().toISOString(), statut_livraison: "envoye" } : null };
      }
      if (a.table === "messages" && a.operation === "select" && a.filtres.some((f) => f[0] === "is")) return { data: [], count: 0 };
      if (a.table === "messages" && a.operation === "select") return { data: (o.recents ?? []).map((i) => ({ identifiant_fournisseur: i })) };
      if (a.table === "messages" && a.operation === "insert") return { data: { id: "msg-h" } };
      return {};
    });
  }
  const ecritures = (appels: AppelSupabase[]) => appels.filter((a) => a.operation === "insert" || a.operation === "update");

  it("Instagram : l'écho « ig_dm_item » de la réponse de l'IA (enregistrée « new_ig_dm_item ») est ignoré, l'IA reste active", async () => {
    const { client, appels } = fauxEcho({ parIdentifiant: (id) => id === ID_API });
    const r = await traiterEvenementSocial(evenement("echo", { objet: "instagram", compte: IG, messaging: echoIg(MID_ECHO) }), depsSocial(client, fauxGraph()));
    expect(r).toBe("echo");
    expect(ecritures(appels)).toHaveLength(0);
  });

  it("Instagram : reconnu aussi par la partie commune de l'identifiant parmi nos envois récents", async () => {
    const { client, appels } = fauxEcho({ recents: ["autre_id", ID_API] });
    await traiterEvenementSocial(evenement("echo", { objet: "instagram", compte: IG, messaging: echoIg(MID_ECHO) }), depsSocial(client, fauxGraph()));
    expect(ecritures(appels).filter((a) => a.table === "messages" || a.table === "conversations")).toHaveLength(0);
  });

  it("Instagram : un vrai message tapé dans l'app Instagram met toujours l'IA en pause", async () => {
    const autre = encoderIdentifiantMeta(`ig_dm_item:1:IGMessageID:${IG}:340282366841710301244259349491542166863:99999999999999999999999999999999999`);
    const { client, appels } = fauxEcho({ parIdentifiant: (id) => id === ID_API, recents: [ID_API] });
    await traiterEvenementSocial(evenement("echo", { objet: "instagram", compte: IG, messaging: echoIg(autre) }), depsSocial(client, fauxGraph()));
    expect(appels.find((a) => a.table === "messages" && a.operation === "insert")!.valeurs).toMatchObject({ auteur: "humain", identifiant_fournisseur: autre });
    expect(appels.find((a) => a.table === "conversations" && a.operation === "update")!.valeurs).toMatchObject({ ia_active: false, ia_pause_raison: "echo_humain" });
  });

  it("Messenger : l'écho porte le même mid que la réponse de l'API, même sans app_id → ignoré", async () => {
    const { client, appels } = creerFauxSupabase((a) => {
      if (a.table === "channel_accounts") return { data: compte("facebook") };
      if (a.table === "messages" && a.unique === "maybeSingle") return { data: { id: "msg-ia", conversation_id: "conv-1", created_at: "", statut_livraison: "envoye" } };
      return {};
    });
    const echo = { sender: { id: PAGE }, recipient: { id: PSID }, timestamp: 1, message: { mid: "m_reponse", is_echo: true, text: "Oui" } };
    expect(await traiterEvenementSocial(evenement("echo", { objet: "page", compte: PAGE, messaging: echo }), depsSocial(client, fauxGraph()))).toBe("echo");
    expect(appels.filter((a) => a.operation === "insert" || a.operation === "update")).toHaveLength(0);
  });
});

describe("message retiré pendant que l'IA prépare sa réponse", () => {
  const entrant = { sender: { id: IGSID }, recipient: { id: IG }, timestamp: 1765383014000, message: { mid: "ig_mid_retire", text: "Mon numéro est…" } };

  function fauxRetrait(etat: { retire: boolean }) {
    return creerFauxSupabase((a) => {
      if (a.table === "webhook_events" && a.operation === "select") return { count: etat.retire ? 1 : 0 };
      if (a.table === "channel_accounts") return { data: compte("instagram") };
      if (a.table === "contacts" && a.operation === "select") return { data: { id: "contact-1", nom: "Awa" } };
      if (a.table === "conversations" && a.operation === "select") return { data: conversation("instagram") };
      if (a.table === "messages" && a.operation === "select" && a.unique === "maybeSingle") return { data: null };
      if (a.table === "messages" && a.operation === "select") return { data: [], count: 0 };
      if (a.table === "messages" && a.operation === "insert") return { data: { id: "msg-1" } };
      if (a.table === "automatisations") return { data: AUTOMATISATION };
      return {};
    });
  }

  it("retrait reçu pendant la génération : la réponse de l'IA n'est pas envoyée", async () => {
    const etat = { retire: false };
    const { client, appels } = fauxRetrait(etat);
    const g = fauxGraph();
    const deps = depsSocial(client, g);
    deps.genererReponse = vi.fn(async () => {
      etat.retire = true; // le webhook de retrait arrive pendant l'appel à l'IA
      return { texte: "Bien reçu !" };
    });
    await traiterEvenementSocial(evenement("message_entrant", { objet: "instagram", compte: IG, messaging: entrant }), deps);
    expect(deps.genererReponse).toHaveBeenCalledTimes(1);
    expect(envoisGraph(g)).toHaveLength(0);
    expect(appels.filter((a) => a.table === "messages" && a.operation === "insert").map((a) => (a.valeurs as { direction: string }).direction)).toEqual(["entrant"]);
  });

  it("retrait déjà reçu avant le traitement du message : rien n'est enregistré ni répondu", async () => {
    const { client, appels } = fauxRetrait({ retire: true });
    const g = fauxGraph();
    const deps = depsSocial(client, g);
    await traiterEvenementSocial(evenement("message_entrant", { objet: "instagram", compte: IG, messaging: entrant }), deps);
    expect(appels.filter((a) => a.table === "messages" && a.operation === "insert")).toHaveLength(0);
    expect(deps.genererReponse).not.toHaveBeenCalled();
    expect(envoisGraph(g)).toHaveLength(0);
  });
});
