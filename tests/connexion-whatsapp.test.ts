import { describe, expect, it } from "vitest";
import { enregistrerNumeroVerifie, ErreurConnexion } from "@/lib/whatsapp/connexion";
import { versE164, type NumeroVerifie } from "@/lib/whatsapp/meta-inscription";
import { statutChannelDepuisSender } from "@/lib/whatsapp/twilio-senders";
import { nomSousCompte } from "@/lib/whatsapp/sous-comptes";
import { creerFauxSupabase } from "./faux-supabase";

const VERIFIE: NumeroVerifie = {
  wabaId: "123456789",
  phoneNumberId: "987654321",
  numeroE164: "+221770001122",
  nomAffiche: "Boutique test",
  mode: "coexistence",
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
