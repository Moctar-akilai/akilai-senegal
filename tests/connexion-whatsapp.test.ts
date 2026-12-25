import { describe, expect, it, vi } from "vitest";
import {
  doitRefaireSynchro,
  enregistrerNumeroVerifie,
  ErreurConnexion,
  poursuivreConnexion,
  relancerConnexion,
  type DependancesConnexion,
} from "@/lib/whatsapp/connexion";
import { traiterCompteMeta } from "@/lib/whatsapp/meta-traitement";
import type { ClientSenders, SenderTwilio } from "@/lib/whatsapp/twilio-senders";
import { versE164, type NumeroVerifie } from "@/lib/whatsapp/meta-inscription";
import { statutChannelDepuisSender } from "@/lib/whatsapp/twilio-senders";
import { ErreurTwilio, nomSousCompte, wabaDepuisErreur63102 } from "@/lib/whatsapp/sous-comptes";
import { creerFauxSupabase } from "./faux-supabase";

const VERIFIE: NumeroVerifie = {
  wabaId: "123456789",
  phoneNumberId: "987654321",
  numeroE164: "+221770001122",
  nomAffiche: "Boutique test",
  mode: "coexistence",
  diagnostic: {
    type: "SYSTEM_USER",
    app_id: "26979608948403278",
    application: "AkilAI",
    user_id: null,
    scopes: ["whatsapp_business_management"],
    granular_scopes: [],
    expires_at: null,
    data_access_expires_at: null,
    numero: { is_on_biz_app: true, platform_type: "CLOUD_API" },
  },
};

describe("outils d'inscription", () => {
  it("convertit le numéro affiché par Meta en E.164", () => {
    expect(versE164("+221 77 000 11 22")).toBe("+221770001122");
    expect(versE164("0612345678")).toBeNull();
    expect(versE164("123")).toBeNull();
    expect(versE164(null)).toBeNull();
  });

  it("traduit les statuts de Sender Twilio", () => {
    expect(statutChannelDepuisSender("ONLINE")).toBe("en_ligne");
    expect(statutChannelDepuisSender("ONLINE:UPDATING")).toBe("en_ligne");
    expect(statutChannelDepuisSender("PENDING_VERIFICATION")).toBe("en_attente_verification");
    expect(statutChannelDepuisSender("OFFLINE")).toBe("erreur");
    expect(statutChannelDepuisSender("CREATING")).toBe("en_cours");
  });

  it("nomme le sous-compte « AkilAI – client – id court »", () => {
    expect(nomSousCompte("Boutique Awa", "0123456789abcdef")).toBe("AkilAI – Boutique Awa – 01234567");
  });
});

describe("enregistrement d'un numéro vérifié", () => {
  it("refuse les numéros réservés (AkilAI, Carnéo, sandbox) sans rien lire ni écrire", async () => {
    const { client, appels } = creerFauxSupabase(() => ({}));
    for (const numero of ["+33758734484", "+221781004811", "+14155238886"]) {
      await expect(
        enregistrerNumeroVerifie(client, "g-1", { ...VERIFIE, numeroE164: numero }, "auto-1")
      ).rejects.toBeInstanceOf(ErreurConnexion);
    }
    expect(appels).toHaveLength(0);
  });

  it("refuse un numéro déjà connecté par un autre gestionnaire", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "automatisations") return { data: { id: "auto-1" } };
      if (appel.table === "channel_accounts") return { data: { id: "ch-x", gestionnaire_id: "g-autre" } };
      return {};
    });
    await expect(enregistrerNumeroVerifie(client, "g-1", VERIFIE, "auto-1")).rejects.toMatchObject({
      statutHttp: 409,
    });
    expect(appels.some((a) => a.operation === "insert" || a.operation === "update")).toBe(false);
  });

  it("refuse un assistant qui n'appartient pas au gestionnaire", async () => {
    const { client } = creerFauxSupabase(() => ({ data: null }));
    await expect(enregistrerNumeroVerifie(client, "g-1", VERIFIE, "auto-autre")).rejects.toMatchObject({
      statutHttp: 404,
    });
  });

  it("rejoue sans doublon : un numéro déjà à ce gestionnaire est mis à jour, pas réinséré", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "automatisations" && appel.filtres.some(([f]) => f === "in")) return { data: null };
      if (appel.table === "automatisations") return { data: { id: "auto-1" } };
      if (appel.table === "channel_accounts" && appel.operation === "select") {
        return { data: { id: "ch-1", gestionnaire_id: "g-1" } };
      }
      return {};
    });
    expect(await enregistrerNumeroVerifie(client, "g-1", VERIFIE, "auto-1")).toBe("ch-1");
    expect(appels.some((a) => a.operation === "insert")).toBe(false);
    expect(appels.find((a) => a.operation === "update")?.valeurs).toMatchObject({
      numero_e164: "+221770001122",
      automatisation_id: "auto-1",
    });
  });
});

// --- Reconnexion après une déconnexion depuis l'application WhatsApp Business

const SOUS_COMPTE = "AC" + "1".repeat(32);
const ANCIEN_SENDER = "XE" + "a".repeat(32);
const NOUVEAU_SENDER = "XE" + "b".repeat(32);

// Faux client dont la ligne channel_accounts suit les mises à jour.
function fauxCanal(initiale: Record<string, unknown>) {
  let ligne = { ...initiale };
  const fake = creerFauxSupabase((appel) => {
    if (appel.table === "channel_accounts") {
      if (appel.operation === "update") {
        ligne = { ...ligne, ...(appel.valeurs as Record<string, unknown>) };
        return {};
      }
      return { data: { ...ligne } };
    }
    return {};
  });
  return { ...fake, ligne: () => ligne };
}

function fauxSenders(statutNouveau = "CREATING") {
  const supprimes: string[] = [];
  const crees: string[] = [];
  const senders: ClientSenders = {
    lire: vi.fn(async (_sc, sid) =>
      sid === ANCIEN_SENDER
        ? ({ sid, status: "ONLINE", sender_id: "whatsapp:+221770001122" } as SenderTwilio)
        : ({ sid, status: statutNouveau, sender_id: "whatsapp:+221770001122" } as SenderTwilio)
    ),
    listerWhatsapp: vi.fn(async () => []),
    creer: vi.fn(async () => {
      crees.push(NOUVEAU_SENDER);
      return { sid: NOUVEAU_SENDER, status: statutNouveau, sender_id: "whatsapp:+221770001122" } as SenderTwilio;
    }),
    supprimer: vi.fn(async (_sc, sid) => {
      supprimes.push(sid);
      return true;
    }),
  };
  return { senders, supprimes, crees };
}

const LIGNE_DECONNECTEE = {
  id: "ch-1",
  gestionnaire_id: "g-1",
  statut: "hors_ligne",
  etape: "termine",
  numero_e164: "+221770001122",
  waba_id: "123456789",
  phone_number_id: "987654321",
  twilio_sous_compte_sid: SOUS_COMPTE,
  twilio_sender_sid: ANCIEN_SENDER,
  automatisation_id: "auto-1",
  tentatives: 0,
  created_at: "2026-12-08T23:10:00Z",
  meta_connecte_le: "2026-12-08T23:10:00Z",
  meta_deconnecte_le: null,
  sender_a_reenregistrer: false,
};

describe("reconnexion après une déconnexion Meta", () => {
  it("PARTNER_REMOVED : numéro hors ligne et Sender marqué à réenregistrer", async () => {
    const { client, ligne } = fauxCanal({ ...LIGNE_DECONNECTEE, statut: "en_ligne" });
    const resultat = await traiterCompteMeta(
      "evt-1",
      {
        event: "PARTNER_REMOVED",
        waba_id: "123456789",
        disconnection_info: { reason: "ACCOUNT_DISCONNECTED", initiated_by: "USER" },
      },
      client
    );
    expect(resultat).toBe("compte");
    expect(ligne()).toMatchObject({ statut: "hors_ligne", sender_a_reenregistrer: true });
    expect(ligne().meta_deconnecte_le).toBeTruthy();
  });

  it("« Réessayer » ne suffit pas : il faut refaire la connexion Meta", async () => {
    const { client } = fauxCanal({ ...LIGNE_DECONNECTEE, sender_a_reenregistrer: true });
    const { senders, supprimes } = fauxSenders();
    const deps = { supabase: client, senders, maintenant: () => new Date() } as unknown as DependancesConnexion;
    await expect(relancerConnexion("ch-1", "g-1", deps)).rejects.toBeInstanceOf(ErreurConnexion);
    expect(supprimes).toHaveLength(0);
  });

  it("la reconnexion repart de maintenant et rouvre la synchronisation après une déconnexion", () => {
    const maintenant = new Date("2026-12-09T00:12:00Z");
    expect(
      doitRefaireSynchro(
        {
          meta_connecte_le: "2026-12-08T23:10:00Z",
          meta_deconnecte_le: "2026-12-09T00:06:00Z",
          meta_synchro_limite_le: "2026-12-09T23:10:00Z",
          synchro_contacts_le: "2026-12-08T23:10:05Z",
          synchro_historique_le: "2026-12-08T23:10:06Z",
        },
        maintenant
      )
    ).toBe(true);
    // Simple nouvelle inscription sans déconnexion : une synchro faite le reste.
    expect(
      doitRefaireSynchro(
        {
          meta_connecte_le: "2026-12-08T23:10:00Z",
          meta_deconnecte_le: null,
          meta_synchro_limite_le: "2026-12-09T23:10:00Z",
          synchro_contacts_le: "2026-12-08T23:10:05Z",
          synchro_historique_le: "2026-12-08T23:10:06Z",
        },
        maintenant
      )
    ).toBe(false);
  });

  it("enregistrerNumeroVerifie remet la date de connexion et le délai de 24 h à maintenant", async () => {
    const { client, appels } = creerFauxSupabase((appel) => {
      if (appel.table === "automatisations" && appel.filtres.some(([f]) => f === "in")) return { data: null };
      if (appel.table === "automatisations") return { data: { id: "auto-1" } };
      if (appel.table === "channel_accounts" && appel.operation === "select") {
        return {
          data: {
            id: "ch-1",
            gestionnaire_id: "g-1",
            meta_connecte_le: "2026-12-08T23:10:00Z",
            meta_deconnecte_le: "2026-12-09T00:06:00Z",
            meta_synchro_limite_le: "2026-12-09T23:10:00Z",
            synchro_contacts_le: null,
            synchro_historique_le: null,
          },
        };
      }
      return {};
    });
    const avant = Date.now();
    await enregistrerNumeroVerifie(client, "g-1", VERIFIE, "auto-1");
    const maj = appels.find((a) => a.operation === "update")?.valeurs as Record<string, string | null>;
    const connecte = new Date(maj.meta_connecte_le as string).getTime();
    expect(connecte).toBeGreaterThanOrEqual(avant);
    expect(new Date(maj.meta_synchro_limite_le as string).getTime() - connecte).toBe(24 * 60 * 60 * 1000);
    expect(maj).toMatchObject({ statut: "en_cours", synchro_contacts_erreur: null, synchro_prise_en_charge_le: null });
  });

  it("à la reconnexion, supprime puis recrée le Sender dans le même sous-compte, puis suit son statut", async () => {
    const { client, ligne } = fauxCanal({ ...LIGNE_DECONNECTEE, statut: "en_cours", sender_a_reenregistrer: true });
    const { senders, supprimes, crees } = fauxSenders("CREATING");
    process.env.APP_URL = "https://akilai.test";
    const deps: DependancesConnexion = {
      supabase: client,
      senders,
      chercherSousCompteParNom: vi.fn(),
      creerSousCompte: vi.fn(),
      maintenant: () => new Date("2026-12-09T00:12:00Z"),
    };
    const resultat = await poursuivreConnexion("ch-1", deps);

    expect(supprimes).toEqual([ANCIEN_SENDER]);
    expect(crees).toEqual([NOUVEAU_SENDER]);
    expect((senders.creer as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(SOUS_COMPTE);
    expect((senders.creer as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ wabaId: "123456789" });
    expect(ligne()).toMatchObject({
      twilio_sender_sid: NOUVEAU_SENDER,
      etape: "termine",
      sender_a_reenregistrer: false,
      statut: "en_cours",
    });
    expect(resultat.statut).toBe("en_cours");

    // Passage suivant de la reprise : le nouveau Sender est en ligne.
    (senders.lire as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      sid: NOUVEAU_SENDER,
      status: "ONLINE",
      sender_id: "whatsapp:+221770001122",
    });
    expect((await poursuivreConnexion("ch-1", deps)).statut).toBe("en_ligne");
    expect(supprimes).toHaveLength(1); // jamais supprimé deux fois
  });

  it("ne réenregistre jamais un Sender du compte principal", async () => {
    process.env.TWILIO_ACCOUNT_SID = SOUS_COMPTE;
    try {
      const { client, ligne } = fauxCanal({ ...LIGNE_DECONNECTEE, statut: "en_cours", sender_a_reenregistrer: true });
      const { senders, supprimes } = fauxSenders();
      const deps = {
        supabase: client,
        senders,
        chercherSousCompteParNom: vi.fn(),
        creerSousCompte: vi.fn(),
        maintenant: () => new Date(),
      } as DependancesConnexion;
      const resultat = await poursuivreConnexion("ch-1", deps);
      expect(supprimes).toHaveLength(0);
      expect(resultat.statut).toBe("erreur");
      expect(ligne().twilio_sender_sid).toBe(ANCIEN_SENDER);
    } finally {
      delete process.env.TWILIO_ACCOUNT_SID;
    }
  });
});

// --- Un sous-compte Twilio par WABA (migration 071) ----------------------------

describe("sous-compte Twilio par WABA", () => {
  const SC_221 = "AC" + "2".repeat(32);
  const SC_33 = "AC" + "3".repeat(32);
  const WABA_221 = "964488046369627";
  const WABA_33 = "948798601557449";

  // Faux client : ligne channel_accounts + table sous_comptes_twilio suivies.
  function fauxBase(ligneInitiale: Record<string, unknown>, sousComptes: { gestionnaire_id: string; account_sid: string; waba_id: string | null; nom_convivial?: string }[]) {
    let ligne = { ...ligneInitiale };
    const sc = sousComptes.map((s) => ({ ...s }));
    const fake = creerFauxSupabase((appel) => {
      const filtre = (nom: string) => appel.filtres.find((f) => f[0] === "eq" && f[1] === nom)?.[2];
      if (appel.table === "channel_accounts") {
        if (appel.operation === "update") {
          ligne = { ...ligne, ...(appel.valeurs as Record<string, unknown>) };
          return {};
        }
        return { data: { ...ligne } };
      }
      if (appel.table === "sous_comptes_twilio") {
        if (appel.operation === "insert") {
          sc.push({ ...(appel.valeurs as (typeof sc)[number]) });
          return {};
        }
        if (appel.operation === "update") {
          const cible = sc.find((s) => s.account_sid === filtre("account_sid") && s.waba_id === null);
          if (cible) Object.assign(cible, appel.valeurs);
          return { data: cible ? [{ account_sid: cible.account_sid }] : [] };
        }
        const parSid = filtre("account_sid");
        if (parSid) return { data: sc.find((s) => s.account_sid === parSid) ?? null };
        const g = filtre("gestionnaire_id");
        const w = filtre("waba_id");
        const lignes = sc.filter((s) => s.gestionnaire_id === g && (w === undefined || s.waba_id === w));
        return { data: appel.unique ? lignes[0] ?? null : lignes };
      }
      if (appel.table === "profils") return { data: { nom: "Mohamed Diop" } };
      return {};
    });
    return { ...fake, ligne: () => ligne, sousComptes: () => sc };
  }

  const LIGNE_33 = {
    id: "ch-33",
    gestionnaire_id: "g-1",
    statut: "erreur",
    etape: "sous_compte",
    numero_e164: "+33659888191",
    waba_id: WABA_33,
    phone_number_id: "111",
    twilio_sous_compte_sid: SC_221,
    twilio_sender_sid: null,
    automatisation_id: null,
    tentatives: 1,
    created_at: "2026-12-25T01:11:08Z",
    meta_connecte_le: "2026-12-25T01:11:08Z",
    sender_a_reenregistrer: false,
  };

  it("« Réessayer » après 63102 : nouveau sous-compte pour le WABA du numéro, Sender créé dedans, +221 inchangé", async () => {
    const base = fauxBase(LIGNE_33, [{ gestionnaire_id: "g-1", account_sid: SC_221, waba_id: WABA_221 }]);
    const { senders } = fauxSenders("CREATING");
    const creerSousCompte = vi.fn(async () => SC_33);
    process.env.APP_URL = "https://akilai.test";
    const deps: DependancesConnexion = {
      supabase: base.client,
      senders,
      chercherSousCompteParNom: vi.fn(async () => null),
      creerSousCompte,
      maintenant: () => new Date("2026-12-25T02:00:00Z"),
    };
    await relancerConnexion("ch-33", "g-1", deps);

    expect(creerSousCompte).toHaveBeenCalledTimes(1);
    expect((creerSousCompte.mock.calls[0] as unknown as [string])[0]).toBe("AkilAI – Mohamed Diop – g-1 – WABA 01557449");
    expect((senders.creer as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(SC_33);
    expect((senders.creer as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ wabaId: WABA_33 });
    expect(base.ligne()).toMatchObject({ twilio_sous_compte_sid: SC_33, twilio_sender_sid: NOUVEAU_SENDER });
    expect(base.sousComptes()).toEqual([
      { gestionnaire_id: "g-1", account_sid: SC_221, waba_id: WABA_221 },
      expect.objectContaining({ gestionnaire_id: "g-1", account_sid: SC_33, waba_id: WABA_33 }),
    ]);
    // Le Sender n'est jamais cherché ni créé dans le sous-compte du +221.
    expect((senders.listerWhatsapp as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])).toEqual([SC_33]);
  });

  it("même WABA : le sous-compte existant est réutilisé, aucun nouveau", async () => {
    const base = fauxBase(
      { ...LIGNE_33, waba_id: WABA_221, twilio_sous_compte_sid: null, etape: "verifie", statut: "en_cours", tentatives: 0 },
      [{ gestionnaire_id: "g-1", account_sid: SC_221, waba_id: WABA_221 }]
    );
    const { senders } = fauxSenders("CREATING");
    const creerSousCompte = vi.fn();
    process.env.APP_URL = "https://akilai.test";
    await poursuivreConnexion("ch-33", {
      supabase: base.client,
      senders,
      chercherSousCompteParNom: vi.fn(),
      creerSousCompte,
      maintenant: () => new Date(),
    });
    expect(creerSousCompte).not.toHaveBeenCalled();
    expect(base.ligne().twilio_sous_compte_sid).toBe(SC_221);
  });

  it("erreur 63102 : message clair, WABA noté, ligne libérée pour « Réessayer »", async () => {
    const base = fauxBase(
      { ...LIGNE_33, statut: "en_cours", tentatives: 0 },
      [{ gestionnaire_id: "g-1", account_sid: SC_221, waba_id: null }]
    );
    // Sous-compte encore sans WABA connu : rien ne le signale avant Twilio.
    const { senders } = fauxSenders();
    (senders.creer as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new ErreurTwilio("Account already linked with another WABA ID, 964488046369627, with 1 sender", 400, 63102)
    );
    process.env.APP_URL = "https://akilai.test";
    const r = await poursuivreConnexion("ch-33", {
      supabase: base.client,
      senders,
      chercherSousCompteParNom: vi.fn(),
      creerSousCompte: vi.fn(),
      maintenant: () => new Date(),
    });
    expect(r.statut).toBe("erreur");
    expect(r.derniereErreur).toMatch(/un compte WhatsApp Business par sous-compte/);
    expect(r.derniereErreur).toMatch(/Réessayer/);
    expect(r.derniereErreur).not.toMatch(/Account already linked/);
    expect(base.sousComptes()[0].waba_id).toBe(WABA_221);
    expect(base.ligne()).toMatchObject({ twilio_sous_compte_sid: null, etape: "verifie" });
  });

  it("nomme les sous-comptes suivants avec la fin du WABA, en 64 caractères au plus", () => {
    const nom = nomSousCompte("Un nom d'entreprise vraiment très très long", "0123456789abcdef", "948798601557449");
    expect(nom).toBe("AkilAI – Un nom d'entreprise vraime – 01234567 – WABA 01557449");
    expect(nom.length).toBeLessThanOrEqual(64);
    expect(wabaDepuisErreur63102("Account already linked with another WABA ID, 964488046369627, with 1 sender")).toBe("964488046369627");
  });
});

describe("modèles internes d'AkilAI", () => {
  it("respectent tous les règles Meta (akilai_alerte_allergie était refusé : deux variables collées)", async () => {
    const { MODELES_INTERNES, validerDefinition } = await import("@/lib/whatsapp/modeles");
    for (const d of MODELES_INTERNES) expect(() => validerDefinition(d as unknown as Record<string, unknown>)).not.toThrow();
  });
});
