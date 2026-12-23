import { describe, expect, it, vi } from "vitest";
import { BaseMemoire, rpcMouvementCredits } from "./base-memoire";
import { messageSuivi, modelesPourSuivi } from "@/lib/restaurant/commandes-commun";
import { envoyerSuiviClient, lireCommande, valeursSuivi } from "@/lib/restaurant/commandes";
import { MODELES_METIERS } from "@/lib/metiers/modeles-metiers";
import { validerDefinition } from "@/lib/whatsapp/modeles";

// Modèles utilitaires de suivi de livraison (livraison_en_route avec le lien
// de suivi, livraison_effectuee), envoyés hors de la fenêtre de 24 h.

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const T = new Date("2026-12-22T12:30:00Z");
const LIEN = "https://stuart.followmy.delivery/245119/a1b2c3";

const corps = {
  livraison_en_route: "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} est en route. Suivez votre livreur ici : {{lien_suivi}} . Merci pour votre commande !",
  commande_en_livraison: "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} est en route. Le livreur arrive bientôt.",
  livraison_effectuee: "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} a été livrée. Bon appétit et merci pour votre confiance !",
};

function base(dernierEntrant: string, modeles: (keyof typeof corps)[]) {
  const b = new BaseMemoire({}, { appliquer_mouvement_credits: rpcMouvementCredits });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: CA, dernier_entrant_le: dernierEntrant, statut: "ouvert", ia_active: true });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa Diop", telephone: "+33600000001" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa" });
  b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+33100000000", twilio_sous_compte_sid: "AC" + "1".repeat(32), statut: "en_ligne", numero_interne: false });
  b.inserer("tarifs_credits", { action: "message_modele", categorie: "utilitaire", pays: "*", credits: 1, cout_fournisseur_estime: 0.01, devise: "USD", actif: true });
  for (const nom of modeles) b.inserer("modeles_whatsapp", { id: `m-${nom}`, gestionnaire_id: G, channel_account_id: CA, nom, langue: "fr", categorie: "utilitaire", categorie_meta: "utilitaire", corps: corps[nom], variables: [], statut: "approuve", twilio_content_sid: `HX${nom}` });
  b.inserer("restaurant_commandes", { id: ID, gestionnaire_id: G, etablissement_id: E, numero: 42, conversation_id: CONV, contact_id: CONTACT, canal: "whatsapp", statut: "en_livraison", mode: "livraison", articles: [], devise: "EUR", sous_total: 20, frais_livraison: 4, total: 24, paiement_mode: "lien", paiement_statut: "a_payer", suivi_client: {}, livraison_prestataire: "stuart", livraison_suivi_url: LIEN });
  return b;
}

const commande = (b: BaseMemoire) => lireCommande(b.table("restaurant_commandes")[0]);
const ilYa = (h: number) => new Date(T.getTime() - h * 3600_000).toISOString();

describe("Suivi de livraison : modèles utilitaires", () => {
  it("bibliothèque Restauration : livraison_en_route (lien en variable) et livraison_effectuee, valides pour Meta", () => {
    const resto = MODELES_METIERS.find((m) => m.code === "restauration")!;
    for (const nom of ["livraison_en_route", "livraison_effectuee"]) {
      const m = resto.modelesWhatsapp.find((x) => x.nom === nom)!;
      expect(m, nom).toBeTruthy();
      expect(m.categorie).toBe("utilitaire");
      expect(() => validerDefinition({ ...m })).not.toThrow();
    }
    expect(resto.modelesWhatsapp.find((x) => x.nom === "livraison_en_route")!.corps).toContain("{{lien_suivi}}");
  });

  it("choix du modèle : livraison_en_route d'abord s'il y a un lien de suivi ; livraison_effectuee à la livraison", () => {
    // Variante au ton de l'établissement d'abord, modèles plus anciens en repli.
    expect(modelesPourSuivi("en_livraison", { livraison_suivi_url: LIEN })).toEqual(["suivi_en_route_tu", "livraison_en_route", "suivi_en_livraison_tu", "commande_en_livraison"]);
    expect(modelesPourSuivi("en_livraison", { livraison_suivi_url: null }, false)).toEqual(["suivi_en_livraison_vous", "commande_en_livraison"]);
    expect(modelesPourSuivi("livree", {})).toEqual(["suivi_livree_tu", "livraison_effectuee"]);
    expect(messageSuivi("livree", { numero: 42, mode: "livraison", pret_estime_le: null, temps_estime_minutes: null, motif_refus: null }, "Chez Awa", T, "Europe/Paris")).toBe("Ta commande a été livrée. Bon appétit ! 😋");
    expect(messageSuivi("livree", { numero: 42, mode: "livraison", pret_estime_le: null, temps_estime_minutes: null, motif_refus: null }, "Chez Awa", T, "Europe/Paris", { tutoiement: false })).toBe("Votre commande a été livrée. Bon appétit ! 😋");
  });

  it("variables : lien de suivi https seulement, sinon le modèle n'est pas utilisable", () => {
    const b = base(ilYa(30), []);
    const c = commande(b);
    expect(valeursSuivi(corps.livraison_en_route, c, "Chez Awa", "Awa Diop", T, "Europe/Paris")).toEqual({ prenom: "Awa", numero: "#042", restaurant: "Chez Awa", lien_suivi: LIEN });
    expect(valeursSuivi(corps.livraison_en_route, { ...c, livraison_suivi_url: "javascript:alert(1)" }, "Chez Awa", "Awa", T, "Europe/Paris")).toBeNull();
  });

  it("hors fenêtre : livraison_en_route envoyé avec le lien, crédits débités", async () => {
    const b = base(ilYa(30), ["livraison_en_route", "commande_en_livraison"]);
    const envoyerModele = vi.fn(async () => ({ sid: "SM1", statut: "queued" }));
    await envoyerSuiviClient(b.client(), commande(b), "en_livraison", { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(envoyerModele).toHaveBeenCalledTimes(1);
    const envoi = (envoyerModele.mock.calls[0] as unknown[])[1] as { contentSid: string; variables: Record<string, string> };
    expect(envoi.contentSid).toBe("HXlivraison_en_route");
    expect(Object.values(envoi.variables)).toContain(LIEN);
    expect(b.table("restaurant_commandes")[0].suivi_client).toMatchObject({ en_livraison: { moyen: "modele", erreur: null } });
    expect(b.appelsRpc.some((r) => r.nom === "appliquer_mouvement_credits" && r.args.p_module === "restaurant")).toBe(true);
  });

  it("hors fenêtre sans livraison_en_route approuvé : repli sur commande_en_livraison", async () => {
    const b = base(ilYa(30), ["commande_en_livraison"]);
    const envoyerModele = vi.fn(async () => ({ sid: "SM2", statut: "queued" }));
    await envoyerSuiviClient(b.client(), commande(b), "en_livraison", { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(((envoyerModele.mock.calls[0] as unknown[])[1] as { contentSid: string }).contentSid).toBe("HXcommande_en_livraison");
  });

  it("hors fenêtre : livraison_effectuee à la livraison ; absent → rien n'est envoyé, raison gardée", async () => {
    const b = base(ilYa(30), ["livraison_effectuee"]);
    const envoyerModele = vi.fn(async () => ({ sid: "SM3", statut: "queued" }));
    await envoyerSuiviClient(b.client(), commande(b), "livree", { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(((envoyerModele.mock.calls[0] as unknown[])[1] as { contentSid: string }).contentSid).toBe("HXlivraison_effectuee");

    const sans = base(ilYa(30), []);
    const rien = vi.fn();
    await envoyerSuiviClient(sans.client(), commande(sans), "livree", { envoyerModele: rien as never, maintenant: () => T });
    expect(rien).not.toHaveBeenCalled();
    expect(sans.table("restaurant_commandes")[0].suivi_client).toMatchObject({ livree: { moyen: "aucun", erreur: expect.stringMatching(/suivi_livree_tu/) } });
  });

  it("contact désinscrit (STOP) : aucun modèle", async () => {
    const b = base(ilYa(30), ["livraison_effectuee"]);
    b.inserer("exclusions_whatsapp", { gestionnaire_id: G, telephone: "+33600000001" });
    const envoyerModele = vi.fn();
    await envoyerSuiviClient(b.client(), commande(b), "livree", { envoyerModele: envoyerModele as never, maintenant: () => T });
    expect(envoyerModele).not.toHaveBeenCalled();
  });
});
