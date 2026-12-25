import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { enregistrerJetonClient, etatJetonClient, jetonGestionDepuisLigne, surveillerJetonsWhatsapp } from "@/lib/whatsapp/jeton-compte";
import { ErreurProfil, lireProfilWhatsapp, modifierProfilWhatsapp } from "@/lib/whatsapp/profil";
import { BaseMemoire } from "./base-memoire";

const G = "11111111-1111-4111-8111-111111111111";
const C = "22222222-2222-4222-8222-222222222222";
const profil = { about: "Ouvert 7j/7", address: "", description: "", email: "", websites: [] as string[], vertical: "RESTAURANT" };

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.META_SYSTEM_USER_TOKEN = "jeton-akilai";
});

// Meta : le jeton système d'AkilAI lit mais ne modifie pas le profil d'un
// compte client (code 200) ; le jeton du client modifie ; « expire » → 190.
function meta() {
  const appels: { url: string; methode: string; auth: string }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const auth = ((init?.headers ?? {}) as Record<string, string>).Authorization ?? "";
    const methode = init?.method ?? "GET";
    appels.push({ url, methode, auth });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    if (auth === "Bearer jeton-expire") return json({ error: { code: 190, message: "expired" } }, 400);
    if (url.includes("whatsapp_business_profile") && methode === "POST") {
      return auth === "Bearer jeton-client" ? json({ success: true }) : json({ error: { code: 200, message: "Permissions error" } }, 403);
    }
    if (url.includes("whatsapp_business_profile")) return json({ data: [{ about: "Bonjour" }] });
    return json({});
  }) as unknown as typeof fetch;
  return { f, appels };
}

function base(colonnes: Record<string, unknown> = {}) {
  const b = new BaseMemoire();
  b.inserer("channel_accounts", { id: C, gestionnaire_id: G, canal: "whatsapp", numero_interne: false, statut: "en_ligne", numero_e164: "+221770000000", phone_number_id: "PNID", waba_id: "WABA", mode: "coexistence", ...colonnes });
  return b;
}

describe("jeton de gestion du compte WhatsApp d'un client", () => {
  it("état du jeton : absent, valide, expiré, refusé", () => {
    const maintenant = Date.parse("2026-12-24T12:00:00Z");
    expect(etatJetonClient({}, maintenant)).toBe("absent");
    expect(etatJetonClient({ jeton_chiffre: "x" }, maintenant)).toBe("valide");
    expect(etatJetonClient({ jeton_chiffre: "x", jeton_expire_le: "2027-02-01T00:00:00Z" }, maintenant)).toBe("valide");
    expect(etatJetonClient({ jeton_chiffre: "x", jeton_expire_le: "2026-12-24T12:02:00Z" }, maintenant)).toBe("expire");
    expect(etatJetonClient({ jeton_chiffre: "x", jeton_invalide_le: "2026-12-20T00:00:00Z" }, maintenant)).toBe("refuse");
  });

  it("le jeton du client l'emporte ; sinon le jeton système d'AkilAI", () => {
    expect(jetonGestionDepuisLigne({ jeton_chiffre: chiffrerCleApi("jeton-client") })).toEqual({ jeton: "jeton-client", source: "client" });
    expect(jetonGestionDepuisLigne({})).toEqual({ jeton: "jeton-akilai", source: "akilai" });
    expect(jetonGestionDepuisLigne({ jeton_chiffre: chiffrerCleApi("jeton-client"), jeton_invalide_le: "2026-12-01T00:00:00Z" })?.source).toBe("akilai");
    expect(jetonGestionDepuisLigne({}, Date.now(), "")).toBeNull();
  });

  it("l'inscription garde le jeton chiffré avec son échéance", async () => {
    const b = base({ jeton_invalide_le: "2026-12-01T00:00:00Z" });
    await enregistrerJetonClient(b.client(), C, "jeton-client", 1801960949);
    const ligne = b.table("channel_accounts")[0];
    expect(ligne.jeton_chiffre).not.toContain("jeton-client");
    expect(ligne.jeton_expire_le).toBe(new Date(1801960949 * 1000).toISOString());
    expect(ligne.jeton_invalide_le).toBeNull();
    expect(jetonGestionDepuisLigne(ligne)?.jeton).toBe("jeton-client");
  });

  it("profil modifié avec le jeton du client", async () => {
    const { f, appels } = meta();
    const b = base({ jeton_chiffre: chiffrerCleApi("jeton-client") });
    const v = await lireProfilWhatsapp(b.client(), G, C, { fetch: f });
    expect(v.modifiable).toBe(true);
    expect(v.avisAutorisation).toBeNull();
    await modifierProfilWhatsapp(b.client(), G, C, profil, { fetch: f });
    expect(appels.every((a) => a.auth === "Bearer jeton-client")).toBe(true);
  });

  it("sans jeton du client (+221 inscrit avant) : lecture possible, refus expliqué", async () => {
    const { f } = meta();
    const b = base();
    const v = await lireProfilWhatsapp(b.client(), G, C, { fetch: f });
    expect(v.modifiable).toBe(false);
    expect(v.avisAutorisation).toMatch(/application WhatsApp Business/);
    expect(v.avisAutorisation).not.toMatch(/Renouveler|reconnectez/i);
    const e = await modifierProfilWhatsapp(b.client(), G, C, profil, { fetch: f }).catch((x) => x);
    expect(e).toBeInstanceOf(ErreurProfil);
    expect(e.statutHttp).toBe(403);
    expect(e.message).toMatch(/application WhatsApp Business/);
    expect(e.message).not.toMatch(/reconnectez/i);
  });

  it("jeton du client refusé par Meta (190) : noté et message de reconnexion", async () => {
    const { f } = meta();
    const b = base({ jeton_chiffre: chiffrerCleApi("jeton-expire") });
    const e = await modifierProfilWhatsapp(b.client(), G, C, profil, { fetch: f }).catch((x) => x);
    expect(e.message).toMatch(/expiré ou a été retirée/);
    expect(b.table("channel_accounts")[0].jeton_invalide_le).toBeTruthy();
  });

  it("alerte unique 7 jours avant l'échéance", async () => {
    const maintenant = Date.parse("2026-12-24T12:00:00Z");
    const b = base({ jeton_chiffre: "x", jeton_expire_le: "2026-12-28T00:00:00Z", jeton_invalide_le: null, alerte_expiration_le: null });
    expect((await surveillerJetonsWhatsapp(b.client(), maintenant)).alertes).toBe(1);
    expect((await surveillerJetonsWhatsapp(b.client(), maintenant)).alertes).toBe(0);
    const notif = b.table("notifications")[0];
    expect(notif.type).toBe("whatsapp_a_reconnecter");
    expect(notif.lien).toBe("/dashboard/parametres#whatsapp");
  });

  it("jeton sans échéance (configuration 1624803132739995) : gardé sans date, jamais d'alerte", async () => {
    const b = base({ jeton_chiffre: "x", jeton_expire_le: "2026-12-28T00:00:00Z", alerte_expiration_le: "2026-12-20T00:00:00Z" });
    await enregistrerJetonClient(b.client(), C, "jeton-systeme", 0);
    const ligne = b.table("channel_accounts")[0];
    expect(ligne.jeton_expire_le).toBeNull();
    expect(ligne.alerte_expiration_le).toBeNull();
    expect(etatJetonClient(ligne, Date.parse("2036-01-01T00:00:00Z"))).toBe("valide");
    expect((await surveillerJetonsWhatsapp(b.client(), Date.parse("2026-12-24T12:00:00Z"))).alertes).toBe(0);
    expect(b.table("notifications")).toHaveLength(0);
  });
});
