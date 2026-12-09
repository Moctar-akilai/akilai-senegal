import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { chiffrerCleApi } from "@/lib/integrations/chiffrement";
import { lireAbonnementPage, verifierAbonnementsPages, verificationDue } from "@/lib/meta-social/abonnement";
import { alerteInstagramDue, ALERTE_INSTAGRAM_SANS_DM, verifierSurveillanceInstagram } from "@/lib/meta-social/surveillance";

// Abonnement des Pages aux webhooks (relecture de subscribed_apps,
// réabonnement) et alerte « aucun message Direct Instagram depuis 7 jours ».

const APP = "1898231354947158";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.META_SOCIAL_APP_ID = APP;
  process.env.META_SOCIAL_APP_SECRET = "secret-social";
});

// Faux Graph : GET subscribed_apps renvoie les champs courants ; POST les
// remplace par ceux acceptés.
function fauxGraph(initiaux: string[], acceptes: string[] | null = null) {
  let champs = [...initiaux];
  return vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    expect(u.searchParams.has("access_token")).toBe(false);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer JETON-PAGE");
    if (init?.method === "POST") {
      const demandes = (u.searchParams.get("subscribed_fields") ?? "").split(",");
      champs = acceptes ?? demandes;
      return Response.json({ success: true });
    }
    return Response.json({
      data: [
        { id: "999", name: "Autre app", subscribed_fields: ["feed"] },
        { id: APP, name: "AkilAI Social", subscribed_fields: champs },
      ],
    });
  });
}

// Faux Supabase minimal : lecture des lignes, mises à jour mémorisées.
function fauxSupabase(lignes: Record<string, unknown>[]) {
  const majs: { valeurs: Record<string, unknown>; filtres: [string, unknown][] }[] = [];
  const insertions: Record<string, unknown>[] = [];
  const client = {
    from(table: string) {
      const filtres: [string, unknown][] = [];
      let valeurs: Record<string, unknown> | null = null;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => (filtres.push([c, v]), b),
        is: (c: string, v: unknown) => (filtres.push([c, v]), b),
        in: () => b,
        not: () => b,
        update: (v: Record<string, unknown>) => ((valeurs = v), b),
        insert: (v: Record<string, unknown>[]) => (insertions.push(...v), Promise.resolve({ error: null })),
        then: (resolve: (r: unknown) => unknown) => {
          if (table === "profils") return resolve({ data: [{ id: "admin-1" }], error: null });
          if (valeurs) {
            majs.push({ valeurs, filtres });
            return resolve({ data: [{ id: "x" }], error: null });
          }
          return resolve({ data: lignes, error: null });
        },
      };
      return b;
    },
  };
  return { client: client as never, majs, insertions };
}

const ligneFacebook = (extra: Record<string, unknown> = {}) => ({
  id: "fb-1",
  gestionnaire_id: "g-1",
  page_id: "1544336442091537",
  nom: "Akilai",
  statut: "en_ligne",
  jeton_chiffre: chiffrerCleApi("JETON-PAGE"),
  meta_abonnement_erreur: null,
  derniere_verification_le: null,
  meta_diagnostic: null,
  ...extra,
});

describe("abonnement de la Page aux webhooks", () => {
  it("lit les champs de NOTRE app et signale feed manquant", async () => {
    const g = fauxGraph(["messages", "messaging_postbacks", "message_echoes"]);
    const etat = await lireAbonnementPage("1544336442091537", "JETON-PAGE", g as never);
    expect(etat).toEqual({
      champs: ["messages", "messaging_postbacks", "message_echoes"],
      manquants: ["feed"],
      appInstallee: true,
    });
  });

  it("réabonne la Page si feed manque et enregistre les champs avant / après", async () => {
    const g = fauxGraph(["messages", "messaging_postbacks", "message_echoes"]);
    const { client, majs } = fauxSupabase([ligneFacebook()]);
    const bilan = await verifierAbonnementsPages(client, { requete: g as never });
    expect(bilan).toEqual({ verifiees: 1, reparees: 1, erreurs: 0 });
    expect(g.mock.calls.filter(([, i]) => i?.method === "POST")).toHaveLength(1);
    const maj = majs[0].valeurs;
    expect(maj.meta_abonnement_erreur).toBeNull();
    expect((maj.meta_diagnostic as { abonnement_page: Record<string, unknown> }).abonnement_page).toMatchObject({
      constates: ["messages", "messaging_postbacks", "message_echoes"],
      apres_reabonnement: ["messages", "messaging_postbacks", "message_echoes", "feed"],
    });
  });

  it("garde une erreur claire si Meta ne retient toujours pas feed", async () => {
    const g = fauxGraph(["messages"], ["messages"]);
    const { client, majs } = fauxSupabase([ligneFacebook()]);
    const bilan = await verifierAbonnementsPages(client, { requete: g as never });
    expect(bilan.erreurs).toBe(1);
    expect(majs[0].valeurs.meta_abonnement_erreur).toContain("commentaires");
  });

  it("ne réabonne pas quand tout est déjà abonné", async () => {
    const g = fauxGraph(["messages", "messaging_postbacks", "message_echoes", "feed"]);
    const { client, majs } = fauxSupabase([ligneFacebook()]);
    await verifierAbonnementsPages(client, { requete: g as never });
    expect(g.mock.calls.some(([, i]) => i?.method === "POST")).toBe(false);
    expect(majs[0].valeurs.meta_abonnement_erreur).toBeNull();
  });

  it("vérifie toutes les 6 h, toutes les 30 min en cas d'erreur", () => {
    const maintenant = new Date("2026-12-09T16:00:00Z");
    expect(verificationDue({ derniere_verification_le: null, meta_abonnement_erreur: null }, maintenant)).toBe(true);
    expect(verificationDue({ derniere_verification_le: "2026-12-09T13:00:00Z", meta_abonnement_erreur: null }, maintenant)).toBe(false);
    expect(verificationDue({ derniere_verification_le: "2026-12-09T15:00:00Z", meta_abonnement_erreur: "x" }, maintenant)).toBe(true);
  });
});

describe("alerte Instagram sans message Direct", () => {
  const compte = (extra: Record<string, unknown> = {}) => ({
    id: "ig-1",
    gestionnaire_id: "g-1",
    nom: "@akilai_sn",
    statut: "en_ligne",
    en_ligne_le: "2026-12-01T10:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
    dernier_entrant_social_le: null,
    alerte_surveillance: null,
    ...extra,
  });

  it("alerte après 7 jours sans DM depuis la connexion, pas avant", () => {
    expect(alerteInstagramDue(compte(), new Date("2026-12-07T10:00:00Z"))).toBeNull();
    expect(alerteInstagramDue(compte(), new Date("2026-12-08T11:00:00Z"))).toBe(ALERTE_INSTAGRAM_SANS_DM);
    expect(
      alerteInstagramDue(compte({ dernier_entrant_social_le: "2026-12-05T10:00:00Z" }), new Date("2026-12-08T11:00:00Z"))
    ).toBeNull();
    expect(alerteInstagramDue(compte({ statut: "a_reconnecter" }), new Date("2026-12-20T10:00:00Z"))).toBeNull();
  });

  it("notifie les administrateurs une seule fois", async () => {
    const { client, insertions } = fauxSupabase([compte()]);
    const r = await verifierSurveillanceInstagram(client, new Date("2026-12-09T12:00:00Z"));
    expect(r.alertes).toBe(1);
    expect(insertions[0]).toMatchObject({ gestionnaire_id: "admin-1", type: "alerte_numero", lien: "/admin/clients/g-1" });

    const deja = fauxSupabase([compte({ alerte_surveillance: ALERTE_INSTAGRAM_SANS_DM })]);
    expect((await verifierSurveillanceInstagram(deja.client, new Date("2026-12-09T12:00:00Z"))).alertes).toBe(0);
  });
});
