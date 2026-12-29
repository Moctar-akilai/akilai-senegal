import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { genererReponseAssistant, type MessageHistorique, type ParametresAssistant } from "@/lib/assistant/ia";
import { chargerContexteRestaurant, lireChoixPlat } from "@/lib/assistant/outils-restaurant";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import { definitionContenu, texteConserve, type Interactif } from "@/lib/restaurant/interactifs";
import { jetonPhotoProduit, lireJetonPhoto, urlPhotoProduit } from "@/lib/restaurant/photo-publique";
import { articleParDefaut } from "@/lib/restaurant/commandes-commun";
import { extrasPanier } from "@/lib/restaurant/flows/flow-commun";
import { BaseMemoire } from "./base-memoire";
import { G, NUMERO_DEMO, idEtablissement, idProduit, md5uuid, remplirDemo } from "./demo-burger";

// Test réel du 29/12 à 20:30 (AkilAI Burger – Toulouse Capitole, #002) :
// « Très bon choix ! 😋 Une boisson avec ça ? Thé glacé pêche (2,90 €) »,
// boutons « Ajouter ✓ » / « Non merci ». L'appui sur « Ajouter ✓ »
// (AJOUTER:<ref>) échouait (taille et glaçons obligatoires), l'IA reprenait
// la main et renvoyait le menu ; « Non merci » donnait le récapitulatif sans
// le thé glacé. La carte partait sans photo.

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY ?? randomBytes(32).toString("base64");
const TOULOUSE = idEtablissement("toulouse");
const CONV = "c0c0c0c0-0000-4000-8000-00000000c0c2";
const CONTACT = "c1c1c1c1-0000-4000-8000-00000000c1c2";
const SOIR = new Date("2026-12-29T19:30:00Z"); // 20:30 à Toulouse
const PARAMETRES: ParametresAssistant = {
  assistant_nom: "Akilai Restaurant",
  assistant_prompt: "Tu prends les commandes d'AkilAI Burger.",
  assistant_ton: "amical",
  outil_faq_actif: true,
  outil_prise_rdv_actif: false,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
};

type Sortie = { texte: string; interactif: Interactif | null };
type Tour = { client: string; choix?: (precedent: Sortie | null) => string | null };

// Panier de #002 au retour du menu WhatsApp : Menu Poulet (Crispy Chicken,
// Potatoes +0,30 €, Eau minérale) 12,80 € + Bacon BBQ 11,50 € + Onion rings
// 4,20 €, à emporter : la suggestion restante du Bacon BBQ est le Thé glacé
// pêche (taille et glaçons obligatoires).
function preparer(b: BaseMemoire, photos: boolean) {
  remplirDemo(b, { etablissements: ["toulouse"], photos, accueil: false });
  // Client déjà venu : pas de remise de bienvenue (#002 n'en avait pas).
  const e = b.table("restaurant_etablissements")[0] as { experience: { offres: { bienvenue: { actif: boolean } } } };
  e.experience.offres.bienvenue.actif = false;
  b.inserer("restaurant_paniers", {
    id: "pan-002",
    gestionnaire_id: G,
    etablissement_id: TOULOUSE,
    etablissement_choisi: true,
    conversation_id: CONV,
    contact_id: CONTACT,
    statut: "actif",
    articles: [
      {
        id: "l1",
        type: "formule",
        ref_id: md5uuid(`akilai-burger:${TOULOUSE}:formule:menu_poulet`),
        nom: "Menu Poulet",
        quantite: 1,
        prix_unitaire: 12.8,
        options: [],
        choix: [{ etape: "Poulet", produit_id: idProduit("crispy"), nom: "Crispy Chicken", supplement: 0 }],
        remarque: null,
      },
      { id: "l2", type: "produit", ref_id: idProduit("bacon"), nom: "Bacon BBQ", quantite: 1, prix_unitaire: 11.5, options: [], choix: [], remarque: null },
      { id: "l3", type: "produit", ref_id: idProduit("onion"), nom: "Onion rings x8", quantite: 1, prix_unitaire: 4.2, options: [], choix: [], remarque: null },
    ],
    mode: "a_emporter",
    table_nom: null,
    creneau: null,
    adresse: null,
    paiement: "sur_place",
    nom_client: "Mohamed",
    remarque: null,
    vente_additionnelle: null,
    vente_detail: { type: "aucune", ref_id: null, sous_total_avant: 28.5, articles_avant: ["l1", "l2", "l3"], menu_vu: true },
    recap_empreinte: null,
    recap_le: null,
    derniere_activite_le: new Date(SOIR.getTime() - 60_000).toISOString(),
  });
}

async function converser(tours: Tour[], photos = false) {
  const b = new BaseMemoire({}, { restaurant_numero_commande: () => ({ data: 2 }) });
  preparer(b, photos);
  const historique: (MessageHistorique & { created_at: string })[] = [];
  let instant = SOIR.getTime();
  const sorties: Sortie[] = [];
  let appelsIA = 0;
  for (const t of tours) {
    instant += 15_000;
    const maintenant = new Date(instant);
    const choix = t.choix?.(sorties.at(-1) ?? null) ?? null;
    historique.push({ direction: "entrant", contenu: t.client, metadonnees: choix ? { interactif_choix: `${t.client} (${choix})` } : {}, created_at: maintenant.toISOString() });
    const ctx = await chargerContexteRestaurant(b.client(), {
      gestionnaireId: G,
      conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO_DEMO, dernier_entrant_le: maintenant.toISOString() },
      contact: { nom: "Mohamed", telephone: "+33600000003" },
      historique,
      maintenant,
    });
    const r = await genererReponseAssistant(
      PARAMETRES,
      "Mohamed",
      historique,
      { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, fuseau: "Europe/Paris", maintenant, supabase: b.client(), restaurant: ctx ?? undefined },
      {
        creerCompletion: async () => {
          appelsIA++;
          throw new Error("aucun appel à OpenAI attendu");
        },
      }
    );
    const interactif = (r.restaurant?.interactif ?? null) as Interactif | null;
    instant += 2_000;
    historique.push({ direction: "sortant", contenu: interactif ? texteConserve(r.texte, interactif) : r.texte, metadonnees: {}, created_at: new Date(instant).toISOString() });
    sorties.push({ texte: r.texte, interactif });
  }
  return { b, sorties, appelsIA, historique };
}

// Identifiant du bouton dont le libellé commence par…
function bouton(s: Sortie | null, debut: string): string | null {
  const i = s?.interactif;
  if (!i) return null;
  const liste = i.type === "boutons" || i.type === "carte" ? i.boutons : i.type === "liste" ? i.items : [];
  return liste.find((x) => x.titre.startsWith(debut))?.id ?? null;
}

const VALIDER: Tour = { client: "Valider la commande", choix: () => "VALIDER" };
const PROPOSITION = /^Une boisson avec ça \? Thé glacé pêche \(2,90\s€\)$/;

describe("vente additionnelle « après le récapitulatif » : rejeu de #002 (29/12 à 20:30)", () => {
  it("la proposition part avec « Ajouter ✓ » (AJOUTER:<ref> du Thé glacé pêche) et « Non merci », étape « vente » attendue", async () => {
    const { sorties, b, historique } = await converser([VALIDER]);
    expect(sorties[0].texte).toMatch(PROPOSITION);
    const ajouter = bouton(sorties[0], "Ajouter");
    expect(lireChoixPlat(ajouter)).toMatchObject({ prefixe: "AJOUTER:", choisis: [] });
    expect(bouton(sorties[0], "Non merci")).toBe("VENTE_NON");
    const panier = b.table("restaurant_paniers")[0] as { etape_attendue: string; vente_detail: { ref_id: string } };
    expect(panier.etape_attendue).toBe("vente");
    expect(panier.vente_detail.ref_id).toBe(idProduit("the"));
    // Le texte gardé dans la conversation montre les boutons envoyés.
    expect(historique[1].contenu).toMatch(/\n\n\[Ajouter ✓\] \[Non merci\]$/);
  });

  it("appui « Ajouter ✓ » : taille demandée (boutons à prix), puis glaçons, puis « Thé glacé pêche ajouté ✓ » et le récapitulatif à jour, sans le menu ni l'IA", async () => {
    const { sorties, appelsIA, b } = await converser([
      VALIDER,
      { client: "Ajouter ✓", choix: (s) => bouton(s, "Ajouter") },
      { client: "L (50 cl) +0,50 €", choix: (s) => bouton(s, "L (50 cl)") },
      { client: "Avec glaçons", choix: (s) => bouton(s, "Avec glaçons") },
    ]);
    expect(appelsIA).toBe(0);
    expect(sorties[1].texte).toBe("Taille de la boisson pour ton Thé glacé pêche ?");
    expect(sorties[1].interactif).toMatchObject({ type: "boutons" });
    expect((sorties[1].interactif as { boutons: { titre: string }[] }).boutons.map((x) => x.titre)).toEqual(["M (33 cl)", "L (50 cl) +0,50\u00a0€", "XL (70 cl) +1,00\u00a0€"]);
    expect(sorties[2].texte).toBe("Avec ou sans glaçons pour ton Thé glacé pêche ?");
    expect(sorties[3].texte).toMatch(/^Thé glacé pêche ajouté ✓\n\n\*Ta commande\*/);
    expect(sorties[3].texte).toContain("1 × Thé glacé pêche — L (50 cl) (+0,50\u00a0€), Avec glaçons : 3,40\u00a0€");
    expect(sorties[3].texte).not.toMatch(/Choisis tes plats dans le menu/);
    // 12,80 + 11,50 + 4,20 + 3,40 = 31,90 €.
    expect(sorties[3].texte).toMatch(/\*Total : 31,90\s€\*/);
    // « Valider la commande » touché avant la proposition : la commande part
    // avec le récapitulatif à jour, sans redemander « Je confirme » (29/12).
    expect(sorties[3].texte).not.toContain("Je lance ta commande ?");
    expect(sorties[3].texte).toMatch(/C'est parti, ta commande #\d+ est transmise en cuisine 👨‍🍳$/);
    const commande = b.table("restaurant_commandes")[0] as { total: number; articles: { nom: string; options: { nom: string }[] }[] };
    expect(commande.total).toBeCloseTo(31.9, 2);
    expect(commande.articles.map((a) => a.nom)).toEqual(["Menu Poulet", "Bacon BBQ", "Onion rings x8", "Thé glacé pêche"]);
    expect(commande.articles[3].options.map((o) => o.nom)).toEqual(["L (50 cl)", "Avec glaçons"]);
  });

  it("appui « Non merci » : récapitulatif tel quel, sans le thé glacé (28,50 €)", async () => {
    const { sorties, appelsIA } = await converser([VALIDER, { client: "Non merci", choix: () => "VENTE_NON" }]);
    expect(appelsIA).toBe(0);
    expect(sorties[1].texte).toMatch(/^Pas de souci !\n\n\*Ta commande\*/);
    expect(sorties[1].texte).not.toContain("Thé glacé");
    expect(sorties[1].texte).toMatch(/\*Total : 28,50\s€\*/);
  });

  for (const oui of ["oui", "ok", "vas-y", "Oui volontiers"]) {
    it(`réponse écrite « ${oui} » : même chemin que « Ajouter ✓ »`, async () => {
      const { sorties, appelsIA } = await converser([
        VALIDER,
        { client: oui },
        { client: "M (33 cl)", choix: (s) => bouton(s, "M (33 cl)") },
        { client: "Sans glaçons", choix: (s) => bouton(s, "Sans glaçons") },
      ]);
      expect(appelsIA).toBe(0);
      expect(sorties[1].texte).toBe("Taille de la boisson pour ton Thé glacé pêche ?");
      expect(sorties[3].texte).toMatch(/^Thé glacé pêche ajouté ✓\n\n\*Ta commande\*/);
      expect(sorties[3].texte).toMatch(/\*Total : 31,40\s€\*/);
    });
  }

  for (const non of ["non", "Non merci", "non c'est bon"]) {
    it(`réponse écrite « ${non} » : récapitulatif sans le thé glacé`, async () => {
      const { sorties, appelsIA } = await converser([VALIDER, { client: non }]);
      expect(appelsIA).toBe(0);
      expect(sorties[1].texte).toMatch(/\*Ta commande\*/);
      expect(sorties[1].texte).not.toContain("Thé glacé");
      expect(sorties[1].texte).toMatch(/\*Total : 28,50\s€\*/);
    });
  }

  it("« non » à la question de taille : la proposition est abandonnée, récapitulatif sans le thé glacé", async () => {
    const { sorties, appelsIA } = await converser([VALIDER, { client: "Ajouter ✓", choix: (s) => bouton(s, "Ajouter") }, { client: "non merci" }]);
    expect(appelsIA).toBe(0);
    expect(sorties[2].texte).not.toContain("Thé glacé");
    expect(sorties[2].texte).toMatch(/\*Total : 28,50\s€\*/);
  });
});

describe("photo des propositions : adresse stable servie par AkilAI", () => {
  it("carte avec photo : variable courte « <jeton>.jpg » (ni « / », ni « ? »), jeton vérifié", async () => {
    const { sorties } = await converser([VALIDER], true);
    const carte = sorties[0].interactif as Extract<Interactif, { type: "carte" }>;
    expect(carte.type).toBe("carte");
    const variable = carte.image.slice(carte.base_image.length);
    expect(carte.base_image).toBe("https://app.akilai.sn/api/restaurant/photo/");
    expect(variable).toMatch(/^[0-9a-f-]{36}\.[0-9a-f]{8}\.[0-9a-f]{24}\.jpg$/);
    expect(lireJetonPhoto(variable)?.produitId).toBe(idProduit("the"));
    const def = definitionContenu(carte) as { "twilio/card": { media: string[]; actions: { id: string; title: string }[] } };
    expect(def["twilio/card"].media).toEqual(["https://app.akilai.sn/api/restaurant/photo/{{2}}"]);
    expect(def["twilio/card"].actions.map((a) => a.title)).toEqual(["Ajouter ✓", "Non merci"]);
    // Même plat, même photo : même adresse (contenu Twilio réutilisé).
    expect(urlPhotoProduit(idProduit("the"), "x/produits/the.jpg")).toBe(urlPhotoProduit(idProduit("the"), "x/produits/the.jpg"));
    expect(jetonPhotoProduit(idProduit("the"), "x/produits/the.jpg")).not.toBe(jetonPhotoProduit(idProduit("the"), "x/produits/the-2.jpg"));
    // Jeton modifié : refusé.
    expect(lireJetonPhoto(variable.replace(/\.[0-9a-f]{24}\./, ".000000000000000000000000."))).toBeNull();
  });
});

describe("autres propositions : plat à options obligatoires", () => {
  it("écran « Un petit extra ? » du menu WhatsApp (les deux) : seuls les plats sans option à demander, ajoutés tels quels", async () => {
    const b = new BaseMemoire({}, {});
    remplirDemo(b, { etablissements: ["toulouse"] });
    const { menuDisponible } = await import("@/lib/restaurant/menu");
    const menu = (await menuDisponible(b.client(), G, TOULOUSE, SOIR))!;
    const panier = { articles: [{ id: "l2", type: "produit", ref_id: idProduit("bacon"), nom: "Bacon BBQ", quantite: 1, prix_unitaire: 11.5, options: [], choix: [], remarque: null }], vente_detail: null } as never;
    const extras = extrasPanier(menu, panier, { mode: "les_deux", suggestion_generale: null });
    for (const p of extras) expect(articleParDefaut(menu, p.ref)).not.toBeNull();
    expect(extras.map((p) => p.nom)).not.toContain("Thé glacé pêche");
    const the = menu.categories.flatMap((c) => c.produits).find((p) => p.nom === "Thé glacé pêche")!;
    expect(articleParDefaut(menu, the.ref)).toBeNull();
  });
});
