import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  contenuTwilio,
  corpsNumerote,
  creerEtSoumettreModele,
  ErreurModele,
  etatDepuisApprobation,
  MODELE_NOTIFICATION_EQUIPE,
  MODELES_DE_DEPART,
  motifRefusEnClair,
  suivreModeles,
  validerDefinition,
  variablesTwilio,
} from "@/lib/whatsapp/modeles";
import { envoyerModeleDepuisDashboard } from "@/lib/canaux/envoi-modele";
import { CONFIRMATION_START, CONFIRMATION_STOP, motCleConsentement } from "@/lib/whatsapp/consentement";
import { montantDepuisPrix, releverCouts } from "@/lib/whatsapp/couts";
import { notifierEquipeWhatsApp } from "@/lib/assistant/notification-equipe";
import { analyserCsv } from "@/lib/crm/import";
import { traiterEvenementWebhook } from "@/lib/whatsapp/traitement";
import { creerFauxSupabase, type AppelSupabase } from "./faux-supabase";

beforeAll(() => {
  process.env.TWILIO_ACCOUNT_SID = "AC00000000000000000000000000000000";
  process.env.TWILIO_AUTH_TOKEN = "jeton-principal";
  process.env.APP_URL = "https://app.akilai.sn";
});

const SOUS_COMPTE = "AC11111111111111111111111111111111";
const CONTENT_SID = "HX0123456789abcdef0123456789abcdef";
const MAINTENANT = new Date("2026-12-09T10:00:00Z");
const NOTRE_NUMERO = "+221781863880";
const CLIENT = "+221770000001";

const definition = (autres: Record<string, unknown> = {}) => ({
  nom: "relance_demande",
  langue: "fr",
  categorie: "utilitaire",
  corps: "Bonjour {{prenom}}, nous revenons vers vous au sujet de votre demande {{reference}}. Répondez à ce message.",
  variables: [
    { nom: "prenom", exemple: "Awa" },
    { nom: "reference", exemple: "A-12" },
  ],
  boutons: [],
  ...autres,
});

const insertions = (appels: AppelSupabase[], table: string) =>
  appels.filter((a) => a.table === table && (a.operation === "insert" || a.operation === "upsert")).map((a) => a.valeurs as Record<string, unknown>);
const majs = (appels: AppelSupabase[], table: string) =>
  appels.filter((a) => a.table === table && a.operation === "update").map((a) => a.valeurs as Record<string, unknown>);

// ---------------------------------------------------------------------------
describe("validation et conversion des modèles", () => {
  it("accepte un modèle valide et convertit les variables nommées en {{1}}, {{2}}", () => {
    const def = validerDefinition(definition());
    expect(def.variables.map((v) => v.nom)).toEqual(["prenom", "reference"]);
    expect(corpsNumerote(def.corps)).toBe(
      "Bonjour {{1}}, nous revenons vers vous au sujet de votre demande {{2}}. Répondez à ce message."
    );
    expect(variablesTwilio(def.corps, { prenom: "Moussa", reference: "B-7" })).toEqual({ "1": "Moussa", "2": "B-7" });
    expect(contenuTwilio(def)).toEqual({
      friendly_name: "relance_demande",
      language: "fr",
      variables: { "1": "Awa", "2": "A-12" },
      types: { "twilio/text": { body: expect.stringContaining("{{1}}") } },
    });
  });

  it("refuse ce que Meta refuse : variable en fin de message, variables collées, exemple manquant, wolof, nom invalide", () => {
    expect(() => validerDefinition(definition({ corps: "Merci pour votre visite {{prenom}}", variables: [{ nom: "prenom", exemple: "Awa" }] }))).toThrow(ErreurModele);
    expect(() => validerDefinition(definition({ corps: "{{prenom}} merci pour votre visite chez nous aujourd'hui", variables: [{ nom: "prenom", exemple: "Awa" }] }))).toThrow(ErreurModele);
    expect(() =>
      validerDefinition(definition({ corps: "Bonjour {{prenom}} {{nom}}, votre dossier est prêt chez nous.", variables: [{ nom: "prenom", exemple: "A" }, { nom: "nom", exemple: "B" }] }))
    ).toThrow(/se suivre/);
    expect(() => validerDefinition(definition({ variables: [{ nom: "prenom", exemple: "Awa" }] }))).toThrow(/exemple/);
    expect(() => validerDefinition(definition({ langue: "wo" }))).toThrow(/français ou anglais/);
    expect(() => validerDefinition(definition({ nom: "Relance Demande" }))).toThrow(/minuscules/);
    expect(() => validerDefinition(definition({ categorie: "authentification" }))).toThrow(ErreurModele);
  });

  it("choisit le type de contenu Twilio selon les boutons, l'en-tête et le pied", () => {
    const avecLien = validerDefinition(definition({ boutons: [{ type: "url", titre: "Voir", url: "https://exemple.sn/suivi" }] }));
    expect(Object.keys(contenuTwilio(avecLien).types)).toEqual(["twilio/call-to-action"]);
    const reponses = validerDefinition(definition({ boutons: [{ type: "reponse_rapide", titre: "Oui" }] }));
    expect(contenuTwilio(reponses).types).toEqual({
      "twilio/quick-reply": { body: expect.any(String), actions: [{ title: "Oui", id: "oui" }] },
    });
    const carte = validerDefinition(definition({ pied: "Équipe AkilAI" }));
    expect(Object.keys(contenuTwilio(carte).types)).toEqual(["whatsapp/card"]);
  });

  it("les modèles de départ et le modèle de notification d'AkilAI passent la validation", () => {
    for (const d of MODELES_DE_DEPART) expect(() => validerDefinition(d as unknown as Record<string, unknown>)).not.toThrow();
    expect(() => validerDefinition(MODELE_NOTIFICATION_EQUIPE as unknown as Record<string, unknown>)).not.toThrow();
    expect(MODELES_DE_DEPART.map((d) => d.categorie)).toEqual(["utilitaire", "utilitaire", "utilitaire"]);
  });
});

// ---------------------------------------------------------------------------
describe("création, soumission et suivi des modèles (API Twilio simulée)", () => {
  function fauxNumero(compte: Record<string, unknown>) {
    return creerFauxSupabase((appel) => {
      if (appel.table === "channel_accounts") return { data: compte };
      if (appel.table === "modeles_whatsapp" && appel.operation === "insert") return { data: { id: "mod-1" } };
      return {};
    });
  }

  const compteClient = {
    id: "canal-1",
    gestionnaire_id: "g-1",
    canal: "whatsapp",
    numero_e164: NOTRE_NUMERO,
    statut: "en_ligne",
    numero_interne: false,
    twilio_sous_compte_sid: SOUS_COMPTE,
  };

  it("crée le contenu dans le SOUS-COMPTE du client puis demande l'approbation WhatsApp", async () => {
    const { client, appels } = fauxNumero(compteClient);
    const lireJeton = vi.fn().mockResolvedValue("jeton-sous-compte");
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).Authorization;
      expect(auth).toBe(`Basic ${Buffer.from(`${SOUS_COMPTE}:jeton-sous-compte`).toString("base64")}`);
      if (url.endsWith("/Content")) return Response.json({ sid: CONTENT_SID }, { status: 201 });
      return Response.json({ whatsapp: { status: "received", category: "UTILITY" } }, { status: 201 });
    });

    const r = await creerEtSoumettreModele(
      client,
      { gestionnaireId: "g-1", channelAccountId: "canal-1", definition: definition() },
      { fetch: fetch as never, lireJeton, maintenant: () => MAINTENANT }
    );

    expect(r).toEqual({ id: "mod-1", statut: "soumis", erreur: null });
    expect(lireJeton).toHaveBeenCalledWith(SOUS_COMPTE);
    const [creation, approbation] = fetch.mock.calls;
    expect(creation[0]).toBe("https://content.twilio.com/v1/Content");
    expect(JSON.parse(creation[1]!.body as string).types["twilio/text"].body).toContain("{{1}}");
    expect(approbation[0]).toBe(`https://content.twilio.com/v1/Content/${CONTENT_SID}/ApprovalRequests/whatsapp`);
    expect(JSON.parse(approbation[1]!.body as string)).toEqual({ name: "relance_demande", category: "UTILITY" });
    expect(insertions(appels, "modeles_whatsapp")[0]).toMatchObject({ gestionnaire_id: "g-1", channel_account_id: "canal-1", statut: "brouillon" });
    expect(majs(appels, "modeles_whatsapp")).toEqual(
      expect.arrayContaining([expect.objectContaining({ twilio_content_sid: CONTENT_SID }), expect.objectContaining({ statut: "soumis" })])
    );
  });

  it("n'utilise jamais le compte principal pour un numéro client sans sous-compte", async () => {
    const { client } = fauxNumero({ ...compteClient, twilio_sous_compte_sid: null });
    const fetch = vi.fn();
    await expect(
      creerEtSoumettreModele(client, { gestionnaireId: "g-1", channelAccountId: "canal-1", definition: definition() }, { fetch: fetch as never })
    ).rejects.toMatchObject({ statut: 409 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("garde une ligne « erreur » lisible si Twilio refuse", async () => {
    const { client, appels } = fauxNumero(compteClient);
    const fetch = vi.fn(async () => Response.json({ message: "Invalid variables", code: 21656 }, { status: 400 }));
    const r = await creerEtSoumettreModele(
      client,
      { gestionnaireId: "g-1", channelAccountId: "canal-1", definition: definition() },
      { fetch: fetch as never, lireJeton: async () => "j" }
    );
    expect(r.statut).toBe("erreur");
    expect(majs(appels, "modeles_whatsapp").at(-1)).toMatchObject({ statut: "erreur", erreur: expect.stringContaining("Invalid variables") });
  });

  function fauxSuivi(modele: Record<string, unknown>) {
    return creerFauxSupabase((appel) => {
      if (appel.table === "modeles_whatsapp" && appel.operation === "select") return { data: [modele] };
      if (appel.table === "channel_accounts") return { data: [compteClient] };
      return {};
    });
  }
  const modeleSoumis = {
    id: "mod-1",
    gestionnaire_id: "g-1",
    channel_account_id: "canal-1",
    nom: "relance_demande",
    categorie: "utilitaire",
    categorie_meta: null,
    origine: "client",
    statut: "en_attente",
    twilio_content_sid: CONTENT_SID,
    derniere_verification_le: null,
    approuve_le: null,
  };

  it("suit l'approbation et notifie le client", async () => {
    const { client, appels } = fauxSuivi(modeleSoumis);
    const fetch = vi.fn(async () => Response.json({ whatsapp: { status: "approved", category: "UTILITY", rejection_reason: "" } }));
    const r = await suivreModeles(client, { fetch: fetch as never, lireJeton: async () => "j", maintenant: () => MAINTENANT });
    expect(r).toEqual({ verifies: 1, changements: 1 });
    expect((fetch.mock.calls[0] as unknown[])[0]).toBe(`https://content.twilio.com/v1/Content/${CONTENT_SID}/ApprovalRequests`);
    expect(majs(appels, "modeles_whatsapp")[0]).toMatchObject({ statut: "approuve", approuve_le: MAINTENANT.toISOString() });
    expect(insertions(appels, "notifications")[0]).toMatchObject({ gestionnaire_id: "g-1", type: "modele_approuve", lien: "/dashboard/modeles" });
  });

  it("refus : motif en mots simples ; recatégorisation en marketing signalée", async () => {
    const refuse = fauxSuivi(modeleSoumis);
    await suivreModeles(refuse.client, {
      fetch: (async () => Response.json({ whatsapp: { status: "rejected", rejection_reason: "TAG_CONTENT_MISMATCH" } })) as never,
      lireJeton: async () => "j",
      maintenant: () => MAINTENANT,
    });
    const notif = insertions(refuse.appels, "notifications")[0];
    expect(notif).toMatchObject({ type: "modele_refuse" });
    expect(notif.message).toContain("ne correspond pas à la catégorie");
    expect(majs(refuse.appels, "modeles_whatsapp")[0]).toMatchObject({ statut: "refuse", motif_refus: "TAG_CONTENT_MISMATCH" });

    const recat = fauxSuivi(modeleSoumis);
    await suivreModeles(recat.client, {
      fetch: (async () => Response.json({ whatsapp: { status: "approved", category: "MARKETING" } })) as never,
      lireJeton: async () => "j",
      maintenant: () => MAINTENANT,
    });
    expect(majs(recat.appels, "modeles_whatsapp")[0]).toMatchObject({ statut: "approuve", categorie_meta: "marketing" });
    expect(insertions(recat.appels, "notifications")[0].message).toContain("accord");
  });

  it("ne relit pas un modèle approuvé avant 6 h", async () => {
    const { client } = fauxSuivi({ ...modeleSoumis, statut: "approuve", derniere_verification_le: new Date(MAINTENANT.getTime() - 3600_000).toISOString() });
    const fetch = vi.fn();
    expect(await suivreModeles(client, { fetch: fetch as never, maintenant: () => MAINTENANT })).toEqual({ verifies: 0, changements: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lit l'état d'approbation et traduit les motifs", () => {
    expect(etatDepuisApprobation({ whatsapp: { status: "paused" } })).toMatchObject({ statut: "en_pause" });
    expect(etatDepuisApprobation({})).toBeNull();
    expect(motifRefusEnClair("")).toContain("pas donné de motif");
    expect(motifRefusEnClair("Something odd")).toBe("Motif donné par Meta : Something odd");
  });
});

// ---------------------------------------------------------------------------
describe("envoi d'un modèle hors fenêtre depuis la boîte de réception", () => {
  const conversationFermee = {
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
    // Dernier message du client il y a 3 jours : fenêtre fermée.
    dernier_entrant_le: new Date(MAINTENANT.getTime() - 3 * 86400_000).toISOString(),
    non_lus: 0,
  };
  const modeleApprouve = (autres: Record<string, unknown> = {}) => ({
    id: "mod-1",
    gestionnaire_id: "g-1",
    channel_account_id: "canal-1",
    nom: "relance_demande",
    categorie: "utilitaire",
    categorie_meta: null,
    corps: "Bonjour {{prenom}}, nous revenons vers vous au sujet de votre demande. Répondez à ce message.",
    origine: "client",
    statut: "approuve",
    twilio_content_sid: CONTENT_SID,
    ...autres,
  });

  function fauxEnvoi(modele: Record<string, unknown>, contact: Record<string, unknown>, exclu = false) {
    return creerFauxSupabase((appel) => {
      if (appel.table === "conversations" && appel.operation === "select") return { data: conversationFermee };
      if (appel.table === "modeles_whatsapp") return { data: modele };
      if (appel.table === "channel_accounts") {
        return {
          data: {
            id: "canal-1",
            gestionnaire_id: "g-1",
            canal: "whatsapp",
            numero_e164: NOTRE_NUMERO,
            statut: "en_ligne",
            numero_interne: false,
            twilio_sous_compte_sid: SOUS_COMPTE,
            automatisation_id: "auto-1",
          },
        };
      }
      if (appel.table === "contacts") return { data: contact };
      if (appel.table === "exclusions_whatsapp") return { data: exclu ? { id: "x" } : null };
      if (appel.table === "automatisations") return { data: { delai_reprise_ia_minutes: 120 } };
      if (appel.table === "messages" && appel.operation === "insert") return { data: { id: "msg-1" } };
      if (appel.table === "tarifs_credits") {
        return {
          data: [
            { id: "t1", action: "message_modele", categorie: "utilitaire", pays: "*", credits: 1, cout_fournisseur_estime: 0.009, devise: "USD" },
            { id: "t2", action: "message_modele", categorie: "marketing", pays: "*", credits: 4, cout_fournisseur_estime: 0.0275, devise: "USD" },
          ],
        };
      }
      if (appel.table === "credits_parametres") return { data: { mode: "mesure", seuil_alerte_defaut: 0 } };
      if (appel.rpc === "appliquer_mouvement_credits") return { data: [{ mouvement_id: "mv-1", solde: 10, refuse: false, doublon: false }] };
      if (appel.table === "couts_messages" && appel.operation === "insert") return { data: { id: "cout-1" } };
      return {};
    });
  }

  it("envoie le modèle (ContentSid + ContentVariables) depuis le sous-compte, l'enregistre comme modèle, note le coût et met l'IA en pause", async () => {
    const { client, appels } = fauxEnvoi(modeleApprouve(), { telephone: CLIENT, consentement_marketing: "inconnu" });
    const envoyerModele = vi.fn().mockResolvedValue({ sid: "SM00000000000000000000000000000001", statut: "queued" });
    const r = await envoyerModeleDepuisDashboard(
      client,
      { gestionnaireId: "g-1", conversationId: "conv-1", modeleId: "mod-1", valeurs: { prenom: " Awa\n" } },
      { envoyerModele, maintenant: () => MAINTENANT }
    );

    expect(r.messageId).toBe("msg-1");
    expect(envoyerModele).toHaveBeenCalledWith(
      { type: "sous_compte", accountSid: SOUS_COMPTE },
      expect.objectContaining({ from: `whatsapp:${NOTRE_NUMERO}`, to: `whatsapp:${CLIENT}`, contentSid: CONTENT_SID, variables: { "1": "Awa" } })
    );
    expect(insertions(appels, "messages")[0]).toMatchObject({
      direction: "sortant",
      auteur: "humain",
      contenu: "Bonjour Awa, nous revenons vers vous au sujet de votre demande. Répondez à ce message.",
      metadonnees: { source: "dashboard", modele: { id: "mod-1", nom: "relance_demande", categorie: "utilitaire" } },
    });
    expect(insertions(appels, "couts_messages")[0]).toMatchObject({
      gestionnaire_id: "g-1",
      message_id: "msg-1",
      nature: "modele",
      categorie: "utilitaire",
      identifiant_fournisseur: "SM00000000000000000000000000000001",
      compte_twilio: SOUS_COMPTE,
      montant_estime: expect.any(Number),
    });
    expect(majs(appels, "conversations")[0]).toMatchObject({ ia_active: false, ia_pause_raison: "echo_humain" });
  });

  it("refuse un modèle marketing à un contact sans accord, ou qui a envoyé STOP", async () => {
    const envoyerModele = vi.fn();
    const sansAccord = fauxEnvoi(modeleApprouve({ categorie: "marketing" }), { telephone: CLIENT, consentement_marketing: "inconnu" });
    await expect(
      envoyerModeleDepuisDashboard(sansAccord.client, { gestionnaireId: "g-1", conversationId: "conv-1", modeleId: "mod-1", valeurs: { prenom: "Awa" } }, { envoyerModele })
    ).rejects.toMatchObject({ statut: 403 });

    // Recatégorisé en marketing par Meta : mêmes règles.
    const recat = fauxEnvoi(modeleApprouve({ categorie_meta: "marketing" }), { telephone: CLIENT, consentement_marketing: "non" });
    await expect(
      envoyerModeleDepuisDashboard(recat.client, { gestionnaireId: "g-1", conversationId: "conv-1", modeleId: "mod-1", valeurs: { prenom: "Awa" } }, { envoyerModele })
    ).rejects.toMatchObject({ statut: 403 });

    const exclu = fauxEnvoi(modeleApprouve({ categorie: "marketing" }), { telephone: CLIENT, consentement_marketing: "oui" }, true);
    await expect(
      envoyerModeleDepuisDashboard(exclu.client, { gestionnaireId: "g-1", conversationId: "conv-1", modeleId: "mod-1", valeurs: { prenom: "Awa" } }, { envoyerModele })
    ).rejects.toMatchObject({ message: expect.stringContaining("STOP") });
    expect(envoyerModele).not.toHaveBeenCalled();
    expect(insertions(sansAccord.appels, "messages")).toHaveLength(0);
  });

  it("accepte un modèle marketing pour un contact qui a donné son accord", async () => {
    const { client } = fauxEnvoi(modeleApprouve({ categorie: "marketing" }), { telephone: CLIENT, consentement_marketing: "oui" });
    const envoyerModele = vi.fn().mockResolvedValue({ sid: "SM00000000000000000000000000000002", statut: "queued" });
    await envoyerModeleDepuisDashboard(client, { gestionnaireId: "g-1", conversationId: "conv-1", modeleId: "mod-1", valeurs: { prenom: "Awa" } }, { envoyerModele });
    expect(envoyerModele).toHaveBeenCalledTimes(1);
  });

  it("refuse un modèle non approuvé, d'un autre numéro, ou une variable vide", async () => {
    const envoyerModele = vi.fn();
    const contact = { telephone: CLIENT, consentement_marketing: "oui" };
    const demande = { gestionnaireId: "g-1", conversationId: "conv-1", modeleId: "mod-1", valeurs: { prenom: "Awa" } };
    await expect(envoyerModeleDepuisDashboard(fauxEnvoi(modeleApprouve({ statut: "en_attente" }), contact).client, demande, { envoyerModele })).rejects.toMatchObject({ statut: 409 });
    await expect(envoyerModeleDepuisDashboard(fauxEnvoi(modeleApprouve({ channel_account_id: "canal-2" }), contact).client, demande, { envoyerModele })).rejects.toMatchObject({ statut: 409 });
    await expect(
      envoyerModeleDepuisDashboard(fauxEnvoi(modeleApprouve(), contact).client, { ...demande, valeurs: { prenom: "  " } }, { envoyerModele })
    ).rejects.toMatchObject({ message: expect.stringContaining("prenom") });
    expect(envoyerModele).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
describe("STOP et START", () => {
  const SID = "SM55555555555555555555555555555555";

  it("reconnaît les mots-clés seuls, sans tenir compte de la casse ni des accents", () => {
    expect(motCleConsentement("STOP")).toBe("stop");
    expect(motCleConsentement("  Arrêt ! ")).toBe("stop");
    expect(motCleConsentement("unsubscribe")).toBe("stop");
    expect(motCleConsentement("Start")).toBe("start");
    expect(motCleConsentement("stop les messages svp")).toBeNull();
    expect(motCleConsentement("Bonjour")).toBeNull();
  });

  function fauxEntrant(corps: string) {
    return creerFauxSupabase((appel) => {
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
              charge_utile: { MessageSid: SID, From: `whatsapp:${CLIENT}`, To: `whatsapp:${NOTRE_NUMERO}`, Body: corps, NumMedia: "0" },
            },
          ],
        };
      }
      if (appel.table === "automatisations") {
        const numeros = (appel.filtres.find(([nom]) => nom === "in")?.[2] as string[] | undefined) ?? [];
        return numeros.includes(`whatsapp:${NOTRE_NUMERO}`)
          ? { data: { id: "auto-1", gestionnaire_id: "g-1", statut: "actif", nom: "A", prompt: "", ton: "amical", delai_reprise_ia_minutes: 120 } }
          : { data: null };
      }
      if (appel.table === "contacts" && appel.operation === "select") return { data: { id: "c-1", nom: "Awa" } };
      if (appel.table === "channel_accounts" && appel.operation === "select") return { data: { id: "canal-1" } };
      if (appel.table === "conversations" && appel.operation === "select") {
        return {
          data: {
            id: "conv-1",
            gestionnaire_id: "g-1",
            contact_id: "c-1",
            canal: "whatsapp",
            channel_account_id: "canal-1",
            statut: "ouvert",
            ia_active: true,
            dernier_entrant_le: new Date().toISOString(),
            non_lus: 0,
          },
        };
      }
      if (appel.table === "messages" && appel.operation === "insert") return { data: { id: "msg-x" } };
      if (appel.table === "messages" && appel.operation === "select") return appel.unique ? { data: null } : { data: [] };
      return {};
    });
  }

  it("STOP : refus enregistré, numéro exclu, courte confirmation, pas d'IA", async () => {
    const { client, appels } = fauxEntrant("Stop");
    const genererReponse = vi.fn();
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM99999999999999999999999999999999", statut: "queued" });
    expect(await traiterEvenementWebhook("evt-1", { supabase: client, genererReponse, envoyer })).toBe("traite");

    expect(majs(appels, "contacts").find((v) => "consentement_marketing" in v)).toMatchObject({
      consentement_marketing: "non",
      consentement_source: "stop",
    });
    expect(insertions(appels, "exclusions_whatsapp")[0]).toMatchObject({ gestionnaire_id: "g-1", telephone: CLIENT, raison: "stop" });
    expect(genererReponse).not.toHaveBeenCalled();
    expect(envoyer).toHaveBeenCalledTimes(1);
    expect(envoyer.mock.calls[0][1]).toMatchObject({ corps: CONFIRMATION_STOP });
    expect(insertions(appels, "messages").at(-1)).toMatchObject({ auteur: "systeme", contenu: CONFIRMATION_STOP });
  });

  it("START : accord réactivé, exclusion retirée, confirmation, pas d'IA", async () => {
    const { client, appels } = fauxEntrant("START");
    const genererReponse = vi.fn();
    const envoyer = vi.fn().mockResolvedValue({ sid: "SM99999999999999999999999999999998", statut: "queued" });
    await traiterEvenementWebhook("evt-1", { supabase: client, genererReponse, envoyer });

    expect(majs(appels, "contacts").find((v) => "consentement_marketing" in v)).toMatchObject({ consentement_marketing: "oui", consentement_source: "start" });
    expect(appels.some((a) => a.table === "exclusions_whatsapp" && a.operation === "delete")).toBe(true);
    expect(envoyer.mock.calls[0][1]).toMatchObject({ corps: CONFIRMATION_START });
    expect(genererReponse).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
describe("notification de transfert à l'équipe sur WhatsApp", () => {
  const numeroInterne = {
    id: "interne-1",
    gestionnaire_id: "admin-1",
    canal: "whatsapp",
    numero_e164: "+33758734484",
    statut: "en_ligne",
    numero_interne: true,
    twilio_sous_compte_sid: null,
  };
  function fauxEquipe(statutModele: string) {
    return creerFauxSupabase((appel) => {
      if (appel.table === "numeros_equipe_notification" && appel.operation === "select") {
        return { data: [{ id: "n-1", telephone: "+221770000010" }, { id: "n-2", telephone: "+221770000011" }] };
      }
      if (appel.table === "channel_accounts") return { data: numeroInterne };
      if (appel.table === "modeles_whatsapp") {
        return {
          data: {
            id: "mod-interne",
            ...MODELE_NOTIFICATION_EQUIPE,
            channel_account_id: "interne-1",
            origine: "interne",
            statut: statutModele,
            twilio_content_sid: CONTENT_SID,
          },
        };
      }
      return {};
    });
  }
  const automatisation = { id: "auto-1", gestionnaire_id: "g-1", notifier_transfert_whatsapp: true };

  it("envoie le modèle d'AkilAI depuis le compte principal à chaque numéro de l'équipe, coût au nom du client", async () => {
    const { client, appels } = fauxEquipe("approuve");
    const envoyerModele = vi.fn().mockResolvedValue({ sid: "SM10000000000000000000000000000000", statut: "queued" });
    const r = await notifierEquipeWhatsApp(
      client,
      { automatisation, conversation: { id: "conv-9", canal: "instagram" }, extrait: "Je veux être\nremboursé" },
      { envoyerModele }
    );

    expect(r.envoyes).toBe(2);
    expect(envoyerModele).toHaveBeenCalledWith(
      { type: "principal" },
      expect.objectContaining({
        from: "+33758734484",
        to: "+221770000010",
        contentSid: CONTENT_SID,
        variables: { "1": "Instagram", "2": "Je veux être remboursé", "3": "https://app.akilai.sn/dashboard/messages?c=conv-9" },
      })
    );
    expect(insertions(appels, "couts_messages")[0]).toMatchObject({
      gestionnaire_id: "g-1",
      nature: "notification_equipe",
      categorie: "utilitaire",
      compte_twilio: "principal",
    });
    expect(majs(appels, "numeros_equipe_notification")[0]).toHaveProperty("dernier_envoi_le");
  });

  it("n'envoie rien tant que le modèle n'est pas approuvé, ni si le réglage est désactivé", async () => {
    const envoyerModele = vi.fn();
    const enAttente = fauxEquipe("en_attente");
    expect(
      (await notifierEquipeWhatsApp(enAttente.client, { automatisation, conversation: { id: "c", canal: "whatsapp" }, extrait: "x" }, { envoyerModele })).raison
    ).toBe("modele_non_approuve");
    const desactive = fauxEquipe("approuve");
    expect(
      (
        await notifierEquipeWhatsApp(
          desactive.client,
          { automatisation: { ...automatisation, notifier_transfert_whatsapp: false }, conversation: { id: "c", canal: "whatsapp" }, extrait: "x" },
          { envoyerModele }
        )
      ).raison
    ).toBe("desactive");
    expect(envoyerModele).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
describe("registre des coûts", () => {
  it("lit le prix Twilio (débit négatif) et garde sa valeur absolue", () => {
    expect(montantDepuisPrix("-0.00790")).toBeCloseTo(0.0079);
    expect(montantDepuisPrix(null)).toBeNull();
    expect(montantDepuisPrix("")).toBeNull();
  });

  it("remplace l'estimation par le prix réel, ou réessaie plus tard", async () => {
    const lignes = [
      { id: "cout-1", identifiant_fournisseur: "SM1", compte_twilio: SOUS_COMPTE, tentatives: 0, created_at: "2026-12-09T09:00:00Z" },
      { id: "cout-2", identifiant_fournisseur: "SM2", compte_twilio: "principal", tentatives: 11, created_at: "2026-12-09T09:00:00Z" },
    ];
    const { client, appels } = creerFauxSupabase((appel) => (appel.table === "couts_messages" && appel.operation === "select" ? { data: lignes } : {}));
    const lirePrix = vi.fn(async (_compte: unknown, sid: string) => (sid === "SM1" ? { prix: "-0.0081", devise: "usd" } : { prix: null, devise: null }));

    expect(await releverCouts(client, { lirePrix, maintenant: () => MAINTENANT })).toEqual({ releves: 1 });
    expect(lirePrix).toHaveBeenCalledWith({ type: "sous_compte", accountSid: SOUS_COMPTE }, "SM1");
    expect(lirePrix).toHaveBeenCalledWith({ type: "principal" }, "SM2");
    const [premiere, seconde] = majs(appels, "couts_messages");
    expect(premiere).toMatchObject({ montant: 0.0081, devise: "USD", statut: "definitif" });
    // 12e essai sans prix : l'estimation reste, ligne close.
    expect(seconde).toMatchObject({ tentatives: 12, statut: "estime" });
  });
});

// ---------------------------------------------------------------------------
describe("import de contacts avec leur accord", () => {
  it("lit un CSV (séparateur ;, guillemets), normalise les numéros et l'accord", () => {
    const csv = '﻿Nom;Téléphone;Email;Accord\n"Diop, Awa";00221 77 000 00 01;awa@exemple.sn;oui\nMoussa;+221770000002;;non\nSans;770000003;;oui\nInconnu;+221770000004;;\n';
    const { lignes, erreurs } = analyserCsv(csv);
    expect(lignes).toEqual([
      { nom: "Diop, Awa", telephone: "+221770000001", email: "awa@exemple.sn", consentement: "oui" },
      { nom: "Moussa", telephone: "+221770000002", email: null, consentement: "non" },
      { nom: "Inconnu", telephone: "+221770000004", email: null, consentement: "inconnu" },
    ]);
    expect(erreurs[0]).toMatch(/Ligne 4/);
  });

  it("exige une colonne téléphone", () => {
    expect(analyserCsv("nom,email\nAwa,a@b.sn").erreurs[0]).toMatch(/telephone/);
  });
});
