import { describe, expect, it, vi } from "vitest";
import { BaseMemoire, rpcMouvementCredits } from "./base-memoire";
import { traiterPaiementsEnAttente } from "@/lib/restaurant/paiements/suivi-paiements";
import { traiterTachesRestaurant } from "@/lib/restaurant/commandes";
import { modelesPourSuivi } from "@/lib/restaurant/commandes-commun";
import { CLES_MODELES_SUIVI, messageSuiviParDefaut, texteMessageSuivi, validerMessagesSuivi, VARIABLES_PROPOSEES } from "@/lib/restaurant/suivi-messages-commun";

// Réglages → Expérience → Messages de suivi : « Relance de paiement » et
// « Rappel de panier abandonné » personnalisables, au ton de l'établissement.

const G = "11111111-1111-4111-8111-111111111111";
const E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CMD = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const PAI = "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0";
const T = new Date("2026-12-24T12:00:00Z");
const min = (m: number) => new Date(T.getTime() + m * 60_000);

function base(experience: Record<string, unknown> = { ton: "tutoiement" }, dernierEntrant = T.toISOString()) {
  const b = new BaseMemoire({}, { appliquer_mouvement_credits: rpcMouvementCredits });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: CA, dernier_entrant_le: dernierEntrant, statut: "ouvert", ia_active: true, ia_pause_raison: null, ia_pause_le: null });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Awa", telephone: "+221770000001" });
  b.inserer("channel_accounts", { id: CA, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+221330000000", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
  b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar" });
  b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, nom: "Chez Awa", devise: "XOF", experience, fidelisation: {}, paiement: {}, livraison: { delai_minutes: 30 }, channel_account_id: CA, fuseau_horaire: "Africa/Dakar" });
  return b;
}

const envois = () => {
  const appels: { corps?: string; contentSid?: string; contentVariables?: Record<string, string> }[] = [];
  const envoyer = vi.fn(async (_c: unknown, p: { corps?: string; contentSid?: string; contentVariables?: Record<string, string> }) => {
    appels.push(p);
    return { sid: `SM${appels.length}`, status: "queued" } as never;
  });
  return { appels, envoyer };
};

function commandeEnAttente(b: BaseMemoire) {
  b.inserer("restaurant_commandes", { id: CMD, gestionnaire_id: G, etablissement_id: E, numero: 4, conversation_id: CONV, contact_id: CONTACT, statut: "attente_paiement", paiement_statut: "a_payer", paiement_mode: "en_ligne", mode: "livraison", devise: "XOF", total: 6000, articles: [], suivi_client: {}, created_at: T.toISOString() });
  b.inserer("restaurant_paiements", { id: PAI, gestionnaire_id: G, etablissement_id: E, commande_id: CMD, compte_id: null, fournisseur: "paydunya", mode_test: true, obligatoire: true, montant: 6000, devise: "XOF", statut: "en_attente", reference_externe: "tok_1", url: "https://paydunya.com/checkout/invoice/tok_1", expire_le: min(30).toISOString(), rappel_envoye_le: null, derniere_verification_le: null, created_at: T.toISOString() });
}

const ARTICLES = [
  { id: "l1", type: "produit", ref_id: "p1", nom: "Burger Royal", quantite: 2, prix_unitaire: 3500, options: [], choix: [], remarque: null },
  { id: "l2", type: "produit", ref_id: "p2", nom: "Bissap", quantite: 1, prix_unitaire: 1000, options: [], choix: [], remarque: null },
];
function panier(b: BaseMemoire, inactifMinutes: number) {
  b.inserer("restaurant_paniers", { id: "pan-1", gestionnaire_id: G, etablissement_id: E, conversation_id: CONV, statut: "actif", articles: ARTICLES, derniere_activite_le: new Date(T.getTime() - inactifMinutes * 60_000).toISOString(), rappel_envoye_le: null });
}

describe("Textes par défaut et personnalisés", () => {
  it("relance de paiement : tutoiement et vouvoiement, variables {numero} {montant} {lien_paiement}", () => {
    const d = { numero: "#004", mode: "livraison" as const, heure: null, montant: "6 000 F CFA", lienPaiement: "https://app.akilai.sn/api/restaurant/payer/x", obligatoire: true, jusqua: "12:30" };
    expect(texteMessageSuivi("relance_paiement", d, { tutoiement: true })).toBe("Ta commande #004 (6 000 F CFA) n'est pas encore payée, donc rien n'est parti en cuisine. Elle t'attend quand tu veux ! Touche « Payer » ci-dessous (lien valable jusqu'à 12:30).");
    expect(texteMessageSuivi("relance_paiement", d, { tutoiement: false })).toMatch(/^Votre commande #004 .* n'est pas encore payée, donc rien n'est parti en cuisine\. Elle vous attend quand vous voulez ! Touchez « Payer »/);
    const perso = { relance_paiement: "Petit rappel : {numero} = {montant}. Lien : {lien_paiement}" };
    expect(texteMessageSuivi("relance_paiement", d, { tutoiement: true, perso })).toBe("Petit rappel : #004 = 6 000 F CFA. Lien : https://app.akilai.sn/api/restaurant/payer/x");
    // Variable sans valeur (lien non https) : texte par défaut.
    expect(texteMessageSuivi("relance_paiement", { ...d, lienPaiement: "http://x" }, { tutoiement: true, perso })).toMatch(/^Ta commande #004 .* n'est pas encore payée/);
  });

  it("rappel de panier : {articles} et {montant}, au ton de l'établissement", () => {
    const d = { numero: "", mode: "a_emporter" as const, heure: null, articles: "2 × Burger Royal, 1 × Bissap", montant: "8 000 F CFA" };
    expect(texteMessageSuivi("rappel_panier", d, { tutoiement: true })).toBe("Tu as oublié quelque chose ? 😊 Ton panier t'attend : 2 × Burger Royal, 1 × Bissap (8 000 F CFA). Je te le garde encore 1 heure, réponds-moi quand tu veux pour terminer ta commande.");
    expect(texteMessageSuivi("rappel_panier", d, { tutoiement: false })).toMatch(/^Vous avez oublié quelque chose \? 😊 Votre panier vous attend : .* répondez-moi quand vous voulez/);
    expect(texteMessageSuivi("rappel_panier", d, { tutoiement: true, perso: { rappel_panier: "Tu oublies {articles} ?" } })).toBe("Tu oublies 2 × Burger Royal, 1 × Bissap ?");
    expect(texteMessageSuivi("rappel_panier", { ...d, articles: null }, { tutoiement: true, perso: { rappel_panier: "Tu oublies {articles} ?" } })).toMatch(/^Tu as oublié quelque chose \? 😊 Ton panier t'attend/);
    expect(messageSuiviParDefaut("rappel_panier", "a_emporter", true)).toContain("{articles}");
  });

  it("validation à l'enregistrement : variables propres à chaque type ; anciens textes gardés à la lecture", () => {
    expect(validerMessagesSuivi({ rappel_panier: "Panier {heure}" }, true)).toMatch(/variable \{heure\} inconnue \(possibles : \{articles\}, \{montant\}\)/);
    expect(validerMessagesSuivi({ acceptee: "Commande {articles}" }, true)).toMatch(/inconnue/);
    expect(validerMessagesSuivi({ relance_paiement: "{numero} : {montant} {lien_paiement}", acceptee: "{numero} vers {heure}" }, true)).toEqual({ relance_paiement: "{numero} : {montant} {lien_paiement}", acceptee: "{numero} vers {heure}" });
    expect(validerMessagesSuivi({ rappel_panier: "{lien_avis}" }, true)).toMatch(/inconnue/);
    expect(VARIABLES_PROPOSEES.relance_paiement).toEqual(["numero", "montant", "lien_paiement"]);
  });

  it("modèle hors fenêtre : relance de paiement soumise automatiquement (utilitaire) ; panier : modèle de l'entreprise seulement", () => {
    expect(CLES_MODELES_SUIVI).toContain("relance_paiement");
    expect(modelesPourSuivi("relance_paiement", {}, true)).toEqual(["suivi_relance_paiement_v2_tu"]);
    expect(modelesPourSuivi("relance_paiement", {}, false)).toEqual(["suivi_relance_paiement_v2_vous"]);
  });
});

describe("Envoi réel", () => {
  it("relance de paiement personnalisée, avec le bouton « Payer » ajouté", async () => {
    const b = base({ ton: "tutoiement", messages: { relance_paiement: "Hello ! Ta commande {numero} ({montant}) n'est pas encore réglée." } });
    commandeEnAttente(b);
    const e = envois();
    const deps = { envoyer: e.envoyer as never, creerContenu: (async () => "HXpayer") as never, maintenant: () => min(10) };
    expect((await traiterPaiementsEnAttente(b.client(), deps)).rappels).toBe(1);
    expect(e.appels[0].contentSid).toBe("HXpayer");
    expect(e.appels[0].contentVariables?.["1"]).toMatch(/^Hello ! Ta commande #004 \(6.000 F CFA\) n'est pas encore réglée\.$/);
    expect(e.appels[0].contentVariables?.["2"]).toBe(PAI);
  });

  it("hors fenêtre de 24 h sans modèle approuvé : rien n'est envoyé, raison gardée", async () => {
    const b = base({ ton: "tutoiement" }, new Date(T.getTime() - 30 * 3600_000).toISOString());
    commandeEnAttente(b);
    const e = envois();
    await traiterPaiementsEnAttente(b.client(), { envoyer: e.envoyer as never, maintenant: () => min(10) });
    expect(e.envoyer).not.toHaveBeenCalled();
    expect((b.table("restaurant_commandes")[0] as { suivi_client: Record<string, { moyen: string }> }).suivi_client.rappel_paiement.moyen).toBe("aucun");
  });

  it("rappel de panier 1 h après le dernier message : texte au ton de l'établissement, avec le montant ; une seule fois", async () => {
    const b = base({ ton: "tutoiement" });
    panier(b, 61);
    const e = envois();
    const bilan = await traiterTachesRestaurant(b.client(), { envoyer: e.envoyer as never, maintenant: () => T } as never);
    expect(bilan.rappels).toBe(1);
    expect(e.appels[0].corps).toMatch(/^Tu as oublié quelque chose \? 😊 Ton panier t'attend : 2 × Burger Royal, 1 × Bissap \(8.000 F CFA\)\. Je te le garde encore 1 heure/);
    await traiterTachesRestaurant(b.client(), { envoyer: e.envoyer as never, maintenant: () => min(5) } as never);
    expect(e.appels).toHaveLength(1);
  });

  it("rappel de panier personnalisé, au vouvoiement", async () => {
    const b = base({ ton: "vouvoiement", messages: { rappel_panier: "Vous aviez choisi {articles} pour {montant}. On termine ?" } });
    panier(b, 70);
    const e = envois();
    await traiterTachesRestaurant(b.client(), { envoyer: e.envoyer as never, maintenant: () => T } as never);
    expect(e.appels[0].corps).toMatch(/^Vous aviez choisi 2 × Burger Royal, 1 × Bissap pour 8.000 F CFA\. On termine \?$/);
  });
});
