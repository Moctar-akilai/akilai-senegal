import { describe, expect, it } from "vitest";
import { FICHES_METIER } from "@/lib/commandes/fiche-metier";
import { MOTS_METIER } from "@/lib/commandes/mots-metier";
import { messagePauseBoutique } from "@/lib/commerce/commande-commun";
import { messageSuivi } from "@/lib/restaurant/commandes-commun";
import { RUBRIQUES_DASHBOARD } from "@/lib/dashboard/navigation";
import { accepterSiAutomatique, traiterTachesBoutiques } from "@/lib/restaurant/commandes";
import { conversation, INTERDITS } from "./boutique-conversation";
import { BaseBoutique, boutiqueDemo } from "./boutique-demo";

// Commerce aligné sur le Restaurant, étape 1 : écran Commandes commun, pause,
// motifs de refus, option d'acceptation automatique.

const pause = (heures: number) => ({ pause_jusqu_au: new Date(Date.parse("2026-12-30T10:00:00Z") + heures * 3600_000).toISOString() });
const etab = (b: BaseBoutique) => b.table("restaurant_etablissements")[0];

describe("pause des commandes d'une boutique", () => {
  it("un seul message avec l'heure de reprise ; articles sur demande, aucune commande prise", async () => {
    const b = boutiqueDemo({ etablissement: pause(2) });
    const c = conversation(b);
    const r = await c.dire("Je veux commander");
    expect(r.texte).toBe("Je ne prends pas de commande pour le moment 🙏 Je reprends les commandes à 12 h.");
    expect(r.interactif).toBeUndefined();
    const vue = await c.dire("Je veux voir les articles");
    expect(vue.texte).toBe("Bienvenue chez Awa Mode ! Voici nos articles 👇 Je ne prends pas de commande pour le moment 🙏 Je reprends les commandes à 12 h.");
    expect(vue.interactif?.type).toBe("liste");
    await c.toucher("Accessoires");
    const ajout = await c.toucher("Sac cabas");
    expect(ajout.texte).toContain("Sac cabas");
    const panier = await c.toucher("Ajouter au panier");
    expect(panier.texte).toMatch(/ajouté à ton panier\.[^]*Je reprends les commandes à 12 h\.$/);
    expect((panier.interactif as { boutons: { titre: string }[] }).boutons.map((x) => x.titre)).toEqual(["Ajouter autre chose", "Voir le panier"]);
    expect(b.table("restaurant_commandes")).toHaveLength(0);
  });

  it("panier en cours : « Je confirme » pendant la pause ne crée rien, puis reprend après", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Je veux voir les articles");
    await c.toucher("Accessoires");
    await c.toucher("Sac cabas");
    await c.toucher("Ajouter au panier");
    const panier = b.table("restaurant_paniers").find((p) => p.statut === "actif") as { articles: unknown[] } | undefined;
    expect(panier?.articles.length).toBeGreaterThan(0);
    Object.assign(etab(b), pause(2));
    for (const choix of ["VALIDER", "CONFIRMER"]) {
      const r = await c.dire("Je confirme", { choix });
      expect(r.texte).toMatch(/^Je ne prends pas de commande pour le moment 🙏 Je reprends les commandes à 12 h\. Ton panier est gardé\.$/);
    }
    expect(b.table("restaurant_commandes")).toHaveLength(0);
    etab(b).pause_jusqu_au = null;
    expect((await c.dire("Commander", { choix: "VALIDER" })).texte).toMatch(/livrer/);
  });

  it("pause jusqu'à la reprise manuelle : aucune heure annoncée", async () => {
    const r = await conversation(boutiqueDemo({ etablissement: pause(24 * 30) })).dire("Je veux commander");
    expect(r.texte).toBe("Je ne prends pas de commande pour le moment 🙏 Écris-moi un peu plus tard.");
    const f = "Africa/Dakar";
    const le = (d: string) => messagePauseBoutique(new Date(d), new Date("2026-12-30T10:00:00Z"), f).split("🙏 ")[1];
    expect([le("2026-12-30T14:30:00Z"), le("2026-12-31T09:05:00Z")]).toEqual(["Je reprends les commandes à 14 h 30.", "Je reprends les commandes à 9 h 05 demain."]);
  });
});

describe("refus d'une commande de boutique", () => {
  const c = { numero: 7, mode: "livraison", total: 10, devise: "EUR", paiement_mode: "en_ligne", paiement_statut: "a_rembourser", refus_automatique: false } as never as Parameters<typeof messageSuivi>[1];
  it("un message par motif, remboursement compris, sans mécanique interne", () => {
    const textes = (["affluence", "rupture", "fermeture", "libre"] as const).map((t) => messageSuivi("refusee", { ...c, motif_refus_type: t, motif_refus_produit: "Robe (M)" }, "", new Date("2026-12-31T10:00:00Z"), "Africa/Dakar", { prenom: "Awa", mots: MOTS_METIER.commerce }));
    expect(new Set(textes).size).toBe(4);
    for (const t of textes) {
      expect(t).toMatch(/^Désolé Awa, /);
      expect(t).toContain("Le remboursement est en cours.");
      expect(t).not.toMatch(INTERDITS);
    }
  });
});

describe("acceptation automatique (option désactivée par défaut)", () => {
  const commander = (auto: boolean) => {
    const b = boutiqueDemo({ etablissement: { acceptation_auto_payees: auto } });
    const id = "99999999-0000-4000-8000-000000000001";
    b.table("commerce_reservations").push({ reference: id, statut: "active", variante_id: b.table("commerce_variantes")[0].id, quantite: 0 });
    b.inserer("restaurant_commandes", { id, gestionnaire_id: etab(b).gestionnaire_id, etablissement_id: etab(b).id, numero: 1, statut: "nouvelle", mode: "livraison", paiement_mode: "en_ligne", paiement_statut: "payee", articles: [], total: 10, devise: "XOF", hubrise_statut: null, created_at: "2026-12-30T10:00:00Z", recue_le: "2026-12-30T10:00:00Z" });
    return { b, id };
  };
  const deps = { envoyer: (async () => ({ sid: "SM1" })) as never, maintenant: () => new Date("2026-12-30T10:01:00Z") } as never;
  it("commande payée acceptée avec le délai de la boutique, seulement si l'option est cochée", async () => {
    const non = commander(false);
    expect(await accepterSiAutomatique(non.b.client(), etab(non.b).gestionnaire_id as string, non.id, deps)).toBe(false);
    const oui = commander(true);
    expect(await accepterSiAutomatique(oui.b.client(), etab(oui.b).gestionnaire_id as string, oui.id, deps)).toBe(true);
    expect(oui.b.table("restaurant_commandes")[0]).toMatchObject({ statut: "acceptee", delai_annonce: "24 à 48 h" });
  });
  it("rattrapage par la tâche de chaque minute", async () => {
    const { b } = commander(true);
    await traiterTachesBoutiques(b.client(), deps);
    expect(b.table("restaurant_commandes")[0].statut).toBe("acceptee");
  });
});

it("menu du Commerce : premier lien = page d'arrivée, boutiques dans les Réglages", () => {
  const liens = RUBRIQUES_DASHBOARD.find((r) => r.id === "commerce")!.liens.map((l) => l.label);
  expect(liens).toEqual(["Catalogue", "Stock", "Commandes", "Réglages"]);
  expect(FICHES_METIER.commerce.pause).not.toMatch(/\bmenu\b/i);
});
