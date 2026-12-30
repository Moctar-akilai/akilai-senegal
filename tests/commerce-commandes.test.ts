import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import type { Conversation } from "@/lib/canaux/conversations";
import { chargerCommerce, montantsEcrits, type DependancesCommerce } from "@/lib/assistant/commerce";
import { genererReponseAssistant } from "@/lib/assistant/ia";
import { repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import { dureeCourte, MODELES_BOUTIQUE } from "@/lib/commerce/commande-commun";
import { enregistrerReglagesBoutique } from "@/lib/commerce/reglages";
import type { Interactif } from "@/lib/commandes/interactifs";
import { accepterCommande, changerStatutCommande, creerCommande, refuserCommande, traiterTachesBoutiques } from "@/lib/restaurant/commandes";
import { lirePageCheckout } from "@/lib/restaurant/paiements/checkout";
import { compteAvecCles, connecterComptePaiement } from "@/lib/restaurant/paiements/paiements";
import { traiterNotification, traiterPaiementsEnAttente } from "@/lib/restaurant/paiements/suivi-paiements";
import { B, BASKET, BaseBoutique, boutiqueDemo, CONTACT, CONV, G, idVariante, NUMERO, ROBE, SAC } from "./boutique-demo";

// Module Commerce, étape C2 : la vraie chaîne de l'assistant (repondreAuClient
// → chargerCommerce → ia.ts), avec une IA simulée ou interdite.

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY ?? randomBytes(32).toString("base64");
const DEBUT = Date.parse("2026-12-30T10:00:00Z");
const AUTOMATISATION = {
  id: "88888888-8888-4888-8888-888888888888", gestionnaire_id: G, statut: "actif", nom: "Awa", prompt: "", ton: "amical",
  outil_faq_actif: true, outil_prise_rdv_actif: false, outil_transfert_humain_actif: true, outil_infos_pratiques_actif: false, sujets_sensibles: [], delai_reprise_ia_minutes: 120,
} satisfies AutomatisationAssistant;

type Appel = { outils?: { nom: string; args: unknown }[]; texte?: string };
const net = (t: string) => t.replace(/[\u00a0\u202f]/g, " ");
// Mots qu'un client ne doit jamais lire.
const INTERDITS = /\b(vous|votre|vos|nous|notre|l'équipe|équipe|stock|réserv\w*|tableau de bord|système|valid\w*|outil|cuisine|commerçant)\b/i;

function conversation(b: BaseBoutique, opts: { deps?: DependancesCommerce; conv?: string } = {}) {
  let instant = DEBUT;
  const envois: { texte: string; interactif?: Interactif; photo?: string; carte?: string }[] = [];
  const invites: string[] = [];
  async function dire(texte: string, o: { choix?: string; position?: { latitude: number; longitude: number }; ia?: Appel[]; plusTard?: number } = {}) {
    instant += (o.plusTard ?? 0) + 20_000;
    const le = new Date(instant);
    const conv = opts.conv ?? CONV;
    b.inserer("messages", { conversation_id: conv, gestionnaire_id: G, direction: "entrant", auteur: "client", type: "texte", contenu: texte, metadonnees: { ...(o.choix ? { interactif_choix: `${texte} (${o.choix})` } : {}), ...(o.position ? { localisation_client: o.position } : {}) }, media_url: null, created_at: le.toISOString() });
    const debut = envois.length;
    const garder = (t: string, x: object = {}) => {
      envois.push({ texte: net(t), ...x });
      b.inserer("messages", { conversation_id: conv, gestionnaire_id: G, direction: "sortant", auteur: "ia", type: "texte", contenu: t, metadonnees: {}, media_url: null, created_at: new Date((instant += 1000)).toISOString() });
      return Promise.resolve(null);
    };
    const appels = [...(o.ia ?? [])];
    const resultat = await repondreAuClient({
      supabase: b.client(),
      conversation: { ...(b.table("conversations").find((c) => c.id === conv) as object), ia_reprise_prevue_le: null, dernier_entrant_le: le.toISOString() } as unknown as Conversation,
      automatisation: AUTOMATISATION,
      contactNom: "Fatou Sow",
      capacites: CAPACITES_WHATSAPP,
      envoyer: (t) => garder(t),
      envoyerInteractif: (t, interactif) => garder(t, { interactif }),
      envoyerMedia: (m, legende) => garder(legende, { photo: m.url }),
      envoyerPosition: (p) => garder("", { carte: p.adresse }),
      preparerPhotoBoutique: async (_s, _g, _c, chemin) => ({ chemin, url: `https://photo.invalid/${chemin}`, type: "image", typeMime: "image/jpeg", nomFichier: null }),
      chargerCommerce: (s, e) => chargerCommerce(s, e, { commandesSuspendues: async () => false, ...opts.deps }),
      commandesSuspendues: async () => false,
      genererReponse: ((p: never, n: never, h: never, c: never) =>
        genererReponseAssistant(p, n, h, c, {
          creerCompletion: (async (r: { messages: { content: string }[] }) => {
            const a = appels.shift();
            if (!a) throw new Error("aucun appel à OpenAI attendu");
            invites.push(r.messages[0].content);
            return { choices: [{ finish_reason: "stop", message: { role: "assistant", content: a.texte ?? null, tool_calls: a.outils?.map((x, i) => ({ id: `t${i}`, type: "function", function: { name: x.nom, arguments: JSON.stringify(x.args) } })) } }] };
          }) as never,
        })) as never,
      googleCalendarConnecte: async () => false,
      notifierEquipe: (async () => ({ envoyes: 1 })) as never,
      maintenant: le,
    });
    expect(appels, "réponses d'IA prévues non utilisées").toHaveLength(0);
    const nouveaux = envois.slice(debut);
    for (const e of nouveaux) expect(e.texte).not.toMatch(INTERDITS);
    // Limites de WhatsApp.
    for (const { interactif: i } of nouveaux) {
      if (i?.type === "boutons") expect(i.boutons.every((x) => x.titre.length <= 20) && i.boutons.length <= 3).toBe(true);
      if (i?.type === "liste") {
        expect(i.items.length).toBeLessThanOrEqual(10);
        expect(new Set(i.items.map((x) => x.id)).size).toBe(i.items.length);
        for (const x of i.items) expect(x.titre.length <= 24 && (x.description ?? "").length <= 72, x.titre).toBe(true);
      }
    }
    return { resultat, envois: nouveaux, texte: nouveaux.at(-1)?.texte ?? "", interactif: nouveaux.at(-1)?.interactif };
  }
  // Appui sur un bouton ou une ligne du dernier message.
  async function toucher(titre: string) {
    const i = envois.at(-1)?.interactif;
    const liste = i?.type === "boutons" ? i.boutons : i?.type === "liste" ? i.items : [];
    const x = liste.find((l) => l.titre === titre);
    if (!x) throw new Error(`« ${titre} » absent de : ${liste.map((l) => l.titre).join(", ")}`);
    return dire(titre, { choix: x.id });
  }
  return { dire, toucher, envois, invites, maintenant: () => new Date(instant) };
}

const commandeDe = (b: BaseBoutique, i = 0) => b.table("restaurant_commandes")[i] as Record<string, unknown> & { id: string };
const panierDe = (b: BaseBoutique) => b.table("restaurant_paniers").find((p) => p.statut === "actif") as { articles: { nom: string; quantite: number }[] } | undefined;
const V = (n: number) => idVariante(ROBE, n);

function suivi(maintenant: () => Date) {
  const envoyes: string[] = [];
  const envoyer = (async (_c: unknown, p: { corps?: string; body?: string; contentVariables?: Record<string, string> }) => (envoyes.push(net(p.corps ?? p.body ?? p.contentVariables?.["1"] ?? "")), { sid: `SM${envoyes.length}` })) as never;
  return { envoyes, deps: { envoyer, creerContenu: (async () => "HX1") as never, maintenant, notifierEquipe: (async () => ({ envoyes: 0 })) as never } as never };
}

describe("commande livrée au Sénégal, sans aucun appel à l'IA", () => {
  it("rayon → robe avec photo → taille → couleur → panier → quartier → récapitulatif → confirmation → acceptation → suivi", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    expect((await c.dire("Bonjour, je veux voir vos produits")).texte).toBe("Avec plaisir Fatou ! 😊 Choisis un rayon, ou écris-moi ce que tu cherches 👇");
    const articles = await c.toucher("Mode femme");
    expect(articles.interactif).toMatchObject({ items: [{ titre: "Robe Awa", description: expect.stringMatching(/15.000 F CFA · S, M/) }] });
    const fiche = await c.toucher("Robe Awa");
    expect(fiche.envois[0].photo).toContain("robe.jpg");
    expect(fiche.texte).toBe("*Robe Awa* : 15 000 F CFA\nRobe longue en wax\n\nQuelle taille ?");
    // L (épuisée) n'est pas proposée.
    expect(fiche.interactif).toMatchObject({ boutons: [{ titre: "S" }, { titre: "M" }] });
    const taille = await c.toucher("M");
    expect(taille.texte).toBe("Robe Awa (M) : quelle couleur ?");
    const ajout = await c.toucher("Bleu");
    expect(ajout.texte).toBe("Robe Awa (M, Bleu) ajouté à ton panier ✓\nTotal : 15 000 F CFA");
    // Rien n'est bloqué avant la confirmation.
    expect(b.stock(V(2))).toBe("1/0");
    expect((await c.toucher("Commander")).texte).toBe("Tu veux te faire livrer, ou venir récupérer ta commande en boutique ?");
    expect((await c.toucher("Livraison")).texte).toBe("Je te livre où ? Écris-moi ton adresse et ton quartier.");
    // Quartier nommé dans l'adresse : pas redemandé.
    const recap = await c.dire("Rue 10 villa 4, Médina");
    expect(recap.texte).toMatch(/Robe Awa[^]*M, Bleu/);
    expect(recap.texte).toMatch(/Médina/);
    expect(recap.texte).toMatch(/2 000 F CFA/);
    expect(recap.texte).toMatch(/17 000 F CFA/);
    expect(recap.texte).toMatch(/24 à 48 h/);
    expect(recap.texte).toMatch(/Je lance ta commande \?$/);
    const fin = await c.toucher("Je confirme");
    expect(fin.texte).toBe("C'est noté, ta commande #001 est bien enregistrée ! 🙌 Je te confirme tout ça ici.");
    expect(b.stock(V(2))).toBe("1/1");
    expect(commandeDe(b)).toMatchObject({ metier: "commerce", statut: "nouvelle", mode: "livraison", total: 17000, frais_livraison: 2000, paiement_mode: "livraison", articles: [{ variante_id: V(2), sku: "AWA-M-B", quantite: 1 }] });
    expect(b.table("notifications").find((n) => n.type === "nouvelle_commande")).toMatchObject({ lien: `/dashboard/commerce/commandes?e=${B}` });

    // Appui sur un ancien bouton : aucune seconde commande.
    expect((await c.dire("Je confirme", { choix: "CONFIRMER" })).texte).toMatch(/^J'ai bien ta commande #001/);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect((await c.dire("Merci !")).texte).toMatch(/^Avec plaisir/);

    const s = suivi(c.maintenant);
    b.table("conversations")[0].dernier_entrant_le = c.maintenant().toISOString();
    await accepterCommande(b.client(), G, { id: commandeDe(b).id, delai: "demain dans la journée" }, s.deps);
    expect((await c.dire("Où en est ma commande ?")).texte).toMatch(/#001/);
    await changerStatutCommande(b.client(), G, { id: commandeDe(b).id, statut: "prete" }, s.deps);
    await changerStatutCommande(b.client(), G, { id: commandeDe(b).id, statut: "en_livraison" }, s.deps);
    expect(b.stock(V(2))).toBe("0/0");
    await changerStatutCommande(b.client(), G, { id: commandeDe(b).id, statut: "terminee" }, s.deps);
    expect(b.stock(V(2))).toBe("0/0");
    expect(s.envoyes).toEqual([
      "Bonne nouvelle Fatou, ta commande #001 est confirmée ! 🎉 Livraison : demain dans la journée.",
      "Ta commande #001 est en route 🛵 Prévois 17 000 F CFA à régler à la livraison.",
      "Ta commande #001 est livrée. Merci Fatou et à bientôt ! 😊",
    ]);
  });

  it("réponses écrites au lieu des boutons : « M rouge », « à emporter », « oui »", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Robe", { choix: `PRODUIT:${ROBE}` });
    expect((await c.dire("en M rouge stp")).texte).toMatch(/^Robe Awa \(M, Rouge\) ajouté/);
    await c.dire("c'est tout");
    const recap = await c.dire("je passe la chercher");
    expect(recap.texte).toMatch(/Je lance ta commande \?$/);
    expect(recap.texte).toMatch(/dès demain/);
    expect((await c.dire("oui")).texte).toMatch(/#001 est bien enregistrée/);
    expect(commandeDe(b)).toMatchObject({ mode: "a_emporter", total: 15000, paiement_mode: "sur_place" });
  });

  it("combinaison épuisée : jamais ajoutée, les valeurs restantes sont proposées", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Robe", { choix: `PRODUIT:${ROBE}` });
    const r = await c.dire("S bleu");
    expect(r.texte).toMatch(/Je n'ai plus de Robe Awa en S, Bleu/);
    expect(panierDe(b)?.articles).toHaveLength(0);
  });

  it("plus de 10 pointures : seconde liste, sans perdre de valeur", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    const r = await c.dire("Basket", { choix: `PRODUIT:${BASKET}` });
    const p1 = (r.interactif as { items: { titre: string }[] }).items.map((x) => x.titre);
    const p2 = ((await c.toucher("Voir la suite")).interactif as { items: { titre: string }[] }).items.map((x) => x.titre);
    expect([...p1.slice(0, -1), ...p2]).toEqual(Array.from({ length: 14 }, (_, i) => String(35 + i)));
    expect((await c.toucher("48")).texte).toMatch(/Basket Dakar \(48\) ajouté/);
  });

  it("quartier hors zone : retrait proposé ; quantité et retrait d'article depuis « Modifier »", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Livraison");
    expect((await c.dire("Cité Mixta, porte 12")).texte).toBe("C'est dans quel quartier ?");
    expect((await c.dire("Ngor")).texte).toMatch(/Je ne livre pas encore à cette adresse/);
    expect((await c.toucher("Retrait en boutique")).texte).toMatch(/10 000 F CFA/);
    await c.toucher("Modifier");
    await c.toucher("1 × Sac cabas");
    expect((await c.toucher("3")).texte).toMatch(/30 000 F CFA/);
    await c.toucher("Modifier");
    await c.toucher("3 × Sac cabas");
    expect((await c.toucher("Retirer du panier")).texte).toMatch(/Choisis un rayon/);
  });
});

describe("stock : jamais de survente", () => {
  it("dernière pièce demandée par deux clients : un seul l'obtient, l'autre en est informé avant toute commande", async () => {
    const b = boutiqueDemo();
    const conv2 = "50000000-0000-4000-8000-000000000002";
    b.inserer("contacts", { id: "40000000-0000-4000-8000-000000000002", gestionnaire_id: G, nom: "Ndeye", telephone: "+221770000003", memoire: {} });
    b.inserer("conversations", { id: conv2, gestionnaire_id: G, contact_id: "40000000-0000-4000-8000-000000000002", canal: "whatsapp", channel_account_id: NUMERO, statut: "ouvert", ia_active: true });
    const [x, y] = [conversation(b), conversation(b, { conv: conv2 })];
    for (const c of [x, y]) {
      await c.dire("Robe", { choix: `VARIANTE:${ROBE}:1.1` });
      await c.dire("Commander", { choix: "VALIDER" });
      await c.toucher("Retrait en boutique");
    }
    const [r1, r2] = await Promise.all([x.toucher("Je confirme"), y.toucher("Je confirme")]);
    const textes = [r1.texte, r2.texte];
    expect(textes.filter((t) => /est bien enregistrée/.test(t))).toHaveLength(1);
    expect(textes.find((t) => !/est bien enregistrée/.test(t))).toMatch(/Robe Awa \(M, Bleu\)/);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(b.stock(V(2))).toBe("1/1");
  });

  it("même confirmation reçue deux fois en même temps : une seule commande", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Retrait en boutique");
    await Promise.all([c.dire("Je confirme", { choix: "CONFIRMER" }), c.dire("Je confirme", { choix: "CONFIRMER" })]);
    expect(b.table("restaurant_commandes")).toHaveLength(1);
    expect(b.stock(idVariante(SAC, 0))).toBe("3/1");
  });

  it("quantité réduite entre-temps : panier ajusté et dit au client, pas de commande sans nouvel accord", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("Modifier", { choix: "MODIFIER" });
    await c.toucher("1 × Sac cabas");
    await c.toucher("3");
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Retrait en boutique");
    b.variante(idVariante(SAC, 0)).stock = 2;
    const r = await c.toucher("Je confirme");
    expect(r.texte).toMatch(/Il ne me reste que 2 × Sac cabas/);
    expect(r.texte).toMatch(/20 000 F CFA/);
    expect(b.table("restaurant_commandes")).toHaveLength(0);
    await c.toucher("Je confirme");
    expect(commandeDe(b)).toMatchObject({ total: 20000 });
  });

  it("échec d'enregistrement : stock rendu, panier gardé", async () => {
    const b = boutiqueDemo();
    const c = conversation(b, { deps: { creer: (async () => { throw new Error("panne"); }) as never } });
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Retrait en boutique");
    expect((await c.toucher("Je confirme")).texte).toMatch(/Ton panier est gardé/);
    expect(b.stock(idVariante(SAC, 0))).toBe("3/0");
    expect(panierDe(b)?.articles).toHaveLength(1);
  });
});

function stripe() {
  const etat = { paye: false, montant: 0, rembourse: 0 };
  const fetch = (async (url: string, init?: RequestInit) => {
    const chemin = String(url).replace("https://api.stripe.com/v1", "");
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    const corps = new URLSearchParams(String(init?.body ?? ""));
    if (chemin.startsWith("/webhook_endpoints") && init?.method === "POST") return json({ id: "we_1", secret: "whsec_1" });
    if (chemin === "/checkout/sessions" && init?.method === "POST") {
      etat.montant = Number(corps.get("line_items[0][price_data][unit_amount]"));
      return json({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    }
    if (chemin.includes("/expire")) return json({ id: "cs_test_1", status: "expired" });
    if (chemin.startsWith("/checkout/sessions/cs_test_1"))
      return json(etat.paye ? { id: "cs_test_1", status: "complete", payment_status: "paid", amount_total: etat.montant, currency: "eur", payment_intent: { id: "pi_1", payment_method: { type: "card", card: {} } } } : { id: "cs_test_1", status: "open", payment_status: "unpaid", amount_total: etat.montant, currency: "eur", payment_intent: null });
    if (chemin === "/refunds") return (etat.rembourse++, json({ id: "re_1" }));
    return json({ data: [] });
  }) as typeof globalThis.fetch;
  return { etat, fetch };
}

async function commandeFrance() {
  const b = boutiqueDemo({ devise: "EUR" });
  const s = stripe();
  await connecterComptePaiement(b.client(), G, { etablissement_id: B, fournisseur: "stripe", cles: { cle: "rk_test_boutiqueDemo0123" } }, { fetch: s.fetch });
  const c = conversation(b, { deps: { creer: ((x: never, e: never, d: object) => creerCommande(x, e, { ...d, fournisseurs: { fetch: s.fetch } } as never)) as never } });
  await c.dire("Robe", { choix: `PRODUIT:${ROBE}` });
  await c.toucher("M");
  await c.toucher("Rouge");
  await c.toucher("Commander");
  await c.toucher("Livraison");
  const recap = await c.dire("12 rue Oberkampf 75011 Paris");
  expect(recap.texte).toMatch(/34,90 €/);
  const fin = await c.toucher("Je confirme");
  b.table("restaurant_paiements")[0].statut ??= "en_attente";
  b.table("conversations")[0].dernier_entrant_le = c.maintenant().toISOString();
  const p = suivi(c.maintenant);
  const deps = { ...(p.deps as object), fournisseurs: { fetch: s.fetch }, paiements: { fetch: s.fetch } };
  return { b, s, c, fin, envoyes: p.envoyes, deps };
}

describe("commande livrée en France : paiement en ligne avant tout", () => {
  it("bouton « Payer », rien chez la boutique avant le paiement, puis paiement test → acceptation → livraison", async () => {
    const { b, s, c, fin, envoyes, deps } = await commandeFrance();
    expect(fin.texte).toBe("C'est noté ! Il ne reste que le paiement de ta commande #001. Je te la garde 30 minutes 👇");
    expect(fin.interactif).toMatchObject({ type: "cta", bouton: expect.stringMatching(/^Payer 34,90/) });
    expect(commandeDe(b)).toMatchObject({ statut: "attente_paiement", paiement_mode: "en_ligne", total: 34.9 });
    expect(s.etat.montant).toBe(3490);
    expect(b.stock(V(1))).toBe("2/1");
    expect(b.table("notifications").filter((n) => n.type === "nouvelle_commande")).toHaveLength(0);
    const page = await lirePageCheckout(b.client(), b.table("restaurant_paiements")[0].code as string, c.maintenant());
    expect(page).toMatchObject({ etat: "a_payer", commerce: true, restaurant: { nom: "Chez Awa Mode" } });

    s.etat.paye = true;
    await traiterNotification(b.client(), (await compteAvecCles(b.client(), { etablissementId: B }))!, ["cs_test_1"], deps as never);
    expect(commandeDe(b)).toMatchObject({ statut: "nouvelle", paiement_statut: "payee" });
    expect(b.table("notifications").filter((n) => n.type === "nouvelle_commande")).toHaveLength(1);
    await accepterCommande(b.client(), G, { id: commandeDe(b).id, delai: "24 à 48 h" }, deps as never);
    await changerStatutCommande(b.client(), G, { id: commandeDe(b).id, statut: "prete" }, deps as never);
    await changerStatutCommande(b.client(), G, { id: commandeDe(b).id, statut: "en_livraison" }, deps as never);
    expect(b.stock(V(1))).toBe("1/0");
    expect(envoyes).toEqual([
      "Paiement de 34,90 € reçu, merci ! Je prépare la suite de ta commande #001 et je te confirme tout ça ici.",
      "Bonne nouvelle Fatou, ta commande #001 est confirmée ! 🎉 Livraison : 24 à 48 h.",
      "Ta commande #001 est en route 🛵",
    ]);
  });

  it("paiement jamais fait : une relance, puis commande annulée et stock rendu", async () => {
    const { b, c, envoyes, deps } = await commandeFrance();
    const apres = (min: number) => ({ ...deps, maintenant: () => new Date(c.maintenant().getTime() + min * 60_000) }) as never;
    await traiterPaiementsEnAttente(b.client(), apres(21));
    expect(envoyes.at(-1)).toMatch(/^Il ne manque que le paiement de ta commande #001/);
    await traiterPaiementsEnAttente(b.client(), apres(40));
    expect(commandeDe(b)).toMatchObject({ statut: "annulee" });
    expect(b.stock(V(1))).toBe("2/0");
    expect(envoyes.at(-1)).toBe("Je n'ai pas reçu le paiement de ta commande #001, alors je l'ai annulée. Rien ne t'a été débité. Écris-moi si tu la veux toujours.");
    for (const t of envoyes) expect(t).not.toMatch(INTERDITS);
  });

  it("payée puis refusée : remboursement automatique, stock rendu, message clair", async () => {
    const { b, s, envoyes, deps } = await commandeFrance();
    s.etat.paye = true;
    await traiterNotification(b.client(), (await compteAvecCles(b.client(), { etablissementId: B }))!, ["cs_test_1"], deps as never);
    await refuserCommande(b.client(), G, { id: commandeDe(b).id, type: "rupture", produit: "Robe Awa (M, Rouge)", motif: "note interne" }, deps as never);
    expect(commandeDe(b)).toMatchObject({ statut: "refusee", paiement_statut: "remboursee" });
    expect(s.etat.rembourse).toBe(1);
    expect(b.stock(V(1))).toBe("2/0");
    expect(envoyes.at(-1)).toBe("Désolé Fatou, je n'ai plus de Robe Awa (M, Rouge) 😔 Je ne peux donc pas préparer ta commande #001. Le remboursement est en cours. Tu veux choisir autre chose ?\n\n[Voir les produits]");
  });

  it("« annule » avant de payer : commande annulée, stock rendu", async () => {
    const { b, c } = await commandeFrance();
    expect((await c.dire("annule ma commande")).texte).toBe("Pas de souci, j'ai annulé ta commande #001. Rien ne t'a été débité.");
    expect(b.stock(V(1))).toBe("2/0");
  });

  it("sans compte de paiement : la livraison n'est pas proposée", async () => {
    const b = boutiqueDemo({ devise: "EUR" });
    const c = conversation(b);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    expect((await c.dire("Commander", { choix: "VALIDER" })).texte).toMatch(/Retrait/);
  });
});

describe("acceptation par la boutique", () => {
  async function commande() {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("Commander", { choix: "VALIDER" });
    await c.toucher("Retrait en boutique");
    await c.toucher("Je confirme");
    b.table("conversations")[0].dernier_entrant_le = c.maintenant().toISOString();
    const age = (h: number) => () => new Date(Date.parse(commandeDe(b).created_at as string) + h * 3600_000);
    return { b, c, age };
  }

  it("jamais acceptée d'office ; rappel à 12 h, dernier rappel à 90 %, refus et stock rendu à 24 h", async () => {
    const { b, age } = await commande();
    const passer = async (h: number) => {
      const s = suivi(age(h));
      return { ...(await traiterTachesBoutiques(b.client(), s.deps)), envoyes: s.envoyes };
    };
    expect(await passer(5)).toMatchObject({ rappels: 0, refusees: 0 });
    expect(commandeDe(b).statut).toBe("nouvelle");
    expect(await passer(12.5)).toMatchObject({ rappels: 1 });
    expect(await passer(13)).toMatchObject({ rappels: 0 });
    expect(await passer(22)).toMatchObject({ rappels: 1 });
    expect(b.stock(idVariante(SAC, 0))).toBe("3/1");
    const fin = await passer(24.1);
    expect(fin).toMatchObject({ refusees: 1 });
    expect(b.stock(idVariante(SAC, 0))).toBe("3/0");
    expect(commandeDe(b)).toMatchObject({ statut: "refusee", refus_automatique: true });
  });

  it("messages hors fenêtre : un modèle par étape, au tutoiement, sans mécanique interne", () => {
    for (const m of Object.values(MODELES_BOUTIQUE)) expect(m.corps).not.toMatch(INTERDITS);
    expect(dureeCourte(150)).toBe("3 h");
  });
});

describe("questions libres : l'IA cherche, le serveur écrit", () => {
  it("cherche puis ajoute avec taille et couleur : prix et texte du serveur", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    const r = await c.dire("tu as une robe en wax ? je prends la M rouge", {
      ia: [{ outils: [{ nom: "chercher_produits", args: { recherche: "robes wax" } }] }, { outils: [{ nom: "ajouter_au_panier", args: { ref: "P1", valeurs: ["M", "Rouge"], quantite: 1 } }] }],
    });
    expect(r.texte).toMatch(/^Robe Awa \(M, Rouge\) ajouté/);
    expect(c.invites[0]).toContain("TUTOIEMENT OBLIGATOIRE");
    expect(c.invites[0]).not.toMatch(/restaurant/i);
  });

  it("taille non donnée : question du serveur ; combinaison épuisée : jamais ajoutée", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    const cherche = { outils: [{ nom: "chercher_produits", args: { recherche: "robe" } }] };
    expect((await c.dire("je veux la robe", { ia: [cherche, { outils: [{ nom: "ajouter_au_panier", args: { ref: "P1", valeurs: [] } }] }] })).texte).toMatch(/Quelle taille \?$/);
    const r = await c.dire("ajoute la L bleue, je l'adore vraiment beaucoup celle-là, merci", { ia: [cherche, { outils: [{ nom: "ajouter_au_panier", args: { ref: "P1", valeurs: ["L", "Bleu"] } }] }] });
    expect(r.texte).toMatch(/Je n'ai plus de Robe Awa en L, Bleu/);
    expect(panierDe(b)?.articles ?? []).toHaveLength(0);
  });

  it("prix inventé ou ajout annoncé sans action : jamais envoyés", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    const faux = await c.dire("combien coûte la robe ?", { ia: [{ texte: "Elle est à 9 000 F CFA." }, { texte: "Elle est à 9 000 F CFA." }] });
    expect(faux.texte).not.toMatch(/9.000/);
    const annonce = await c.dire("mets-moi deux sacs dans mon panier", { ia: [{ texte: "Je t'ai mis deux sacs dans ton panier !" }, { texte: "J'ai ajouté deux sacs à ton panier." }] });
    expect(annonce.texte).not.toMatch(/deux sacs/);
    expect(b.table("restaurant_paniers").flatMap((p) => p.articles as unknown[])).toHaveLength(0);
    // Prix exact venu du catalogue : gardé.
    const vrai = await c.dire("et le sac ?", { ia: [{ outils: [{ nom: "chercher_produits", args: { recherche: "sac" } }] }, { texte: "Le sac cabas est à 10 000 F CFA." }] });
    expect(vrai.texte).toBe("Le sac cabas est à 10 000 F CFA.");
    expect(montantsEcrits("15.000 FCFA, 29,90 € et 3 robes")).toEqual([15000, 29.9]);
  });

  it("question pendant une étape : réponse de l'IA puis la même question reposée", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    await c.dire("Sac", { choix: `VARIANTE:${SAC}:` });
    await c.dire("Commander", { choix: "VALIDER" });
    const r = await c.dire("c'est du vrai cuir ?", { ia: [{ texte: "Je n'ai pas cette précision sur la fiche." }] });
    expect(r.texte).toBe("Je n'ai pas cette précision sur la fiche.\n\nTu veux te faire livrer, ou venir récupérer ta commande en boutique ?");
    expect(r.interactif).toMatchObject({ boutons: [{ id: "MODE:livraison" }, { id: "MODE:a_emporter" }] });
  });

  it("transfert : phrase à la première personne et conversation passée à l'équipe", async () => {
    const b = boutiqueDemo();
    const c = conversation(b);
    const r = await c.dire("ma robe est déchirée, je veux être remboursée", { ia: [{ outils: [{ nom: "transferer_a_un_humain", args: { raison: "sujet_sensible", resume: "Robe déchirée" } }] }] });
    expect(r.resultat).toBe("transfert");
    expect(r.texte).toBe("Je regarde ça et je te réponds ici très vite.");
  });
});

describe("réglages et cloisonnement", () => {
  it("module inactif, autre numéro, commandes désactivées ou pause : aucune prise de commande", async () => {
    const entree = { gestionnaireId: G, conversation: { id: CONV, canal: "whatsapp", contact_id: CONTACT, channel_account_id: NUMERO }, contact: { nom: null, telephone: null }, historique: [], maintenant: new Date(DEBUT) };
    const lire = (b: BaseBoutique, e = entree) => chargerCommerce(b.client(), e, { commandesSuspendues: async () => false });
    expect(await lire(boutiqueDemo())).not.toBeNull();
    const sans = boutiqueDemo();
    sans.table("parametres_compte")[0].modules_actifs = ["restaurant"];
    expect(await lire(sans)).toBeNull();
    expect(await lire(boutiqueDemo({ etablissement: { commandes_actives: false } }))).toBeNull();
    expect(await lire(boutiqueDemo(), { ...entree, conversation: { ...entree.conversation, channel_account_id: "autre" } })).toBeNull();
    expect(await lire(boutiqueDemo(), { ...entree, conversation: { ...entree.conversation, canal: "instagram" } })).toBeNull();
    expect(await chargerCommerce(boutiqueDemo().client(), entree, { commandesSuspendues: async () => true })).toBeNull();
  });

  it("activation : numéro, zone et moyen de paiement exigés ; acceptation automatique jamais activée", async () => {
    const b = boutiqueDemo({ devise: "EUR", etablissement: { commandes_actives: false, paiement: { sur_place: false }, livraison: { zones: [] } } });
    const valeurs = { commandes_actives: true, modes: ["livraison"], channel_account_id: NUMERO, delai_acceptation_minutes: 1440, reglages_commerce: {} };
    const enregistrer = (v: object, section = "commande") => enregistrerReglagesBoutique(b.client(), G, { etablissement_id: B, section, valeurs: v });
    await expect(enregistrer({ ...valeurs, channel_account_id: "" })).rejects.toThrow(/numéro WhatsApp/);
    await expect(enregistrer(valeurs)).rejects.toThrow(/zone de livraison/);
    await expect(enregistrer({ zones: [], expedition: "uber_direct" }, "livraison")).rejects.toThrow(/expédition/);
    await enregistrer({ zones: [{ nom: "Paris", type: "codes_postaux", valeurs: "75011", frais: "4,90" }], expedition: "prestataire" }, "livraison");
    await expect(enregistrer(valeurs)).rejects.toThrow(/paie en ligne/);
    await enregistrer({ sur_place: true, en_ligne: {} }, "paiement");
    expect(await enregistrer({ ...valeurs, modes: ["a_emporter"] })).toBe(NUMERO);
    expect(b.table("restaurant_etablissements")[0]).toMatchObject({ commandes_actives: true, acceptation_auto_payees: false });
  });
});
