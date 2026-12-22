import { describe, expect, it } from "vitest";
import { BaseMemoire, rpcMouvementCredits } from "./base-memoire";
import {
  accordAffiche,
  csvContacts,
  lireFiltresContacts,
  urlContacts,
  validerEtiquettes,
  PAS_CONTACTS,
  MAX_CONTACTS_AFFICHES,
} from "@/lib/crm/contacts-commun";
import { analyserCsv, correspondanceAuto, decouperCsv } from "@/lib/crm/import";
import { decrireAudience, ErreurAudienceIa, lireProposition } from "@/lib/campagnes/audience-ia";
import { contactDansSegment, resumeFiltres, validerFiltres, type FicheSegment } from "@/lib/campagnes/segments-commun";
import { evaluerSegment } from "@/lib/campagnes/segments";
import { LIBELLE_STATUT_ENVOI, TON_STATUT_CAMPAGNE } from "@/lib/campagnes/campagnes-commun";
import { navigationActive, RUBRIQUES_DASHBOARD } from "@/lib/dashboard/navigation";

const G = "11111111-1111-4111-8111-111111111111";

describe("contacts : filtres, accord affiché, export CSV", () => {
  it("lit les filtres de l'adresse et borne le chargement progressif", () => {
    const f = lireFiltresContacts({ q: "  awa ", canal: "instagram", accord: "refuse", n: "120", tri: "nom", segment: "pas-un-uuid" });
    expect(f).toMatchObject({ q: "awa", canal: "instagram", accord: "refuse", tri: "nom", segment: "", n: 150 });
    expect(lireFiltresContacts({ n: "999999" }).n).toBe(MAX_CONTACTS_AFFICHES);
    expect(lireFiltresContacts({ canal: "sms", accord: "x" })).toMatchObject({ canal: "", accord: "", n: PAS_CONTACTS, tri: "recent" });
    expect(urlContacts(f, { canal: "" })).toBe("/dashboard/crm?q=awa&accord=refuse&tri=nom");
  });

  it("un STOP l'emporte toujours sur l'accord enregistré", () => {
    expect(accordAffiche("oui", true)).toBe("refuse");
    expect(accordAffiche("non", false)).toBe("refuse");
    expect(accordAffiche("oui", false)).toBe("accepte");
    expect(accordAffiche(null, false)).toBe("inconnu");
  });

  it("export : séparateur ;, BOM, cellules protégées contre les formules", () => {
    const csv = csvContacts([
      { nom: "=HYPERLINK(\"x\")", telephone: "+221771234567", identifiant: null, email: null, canaux: ["WhatsApp"], accord: "accepte", etiquettes: ["vip", "salon"], derniereInteraction: null, source: "Import" },
    ]);
    expect(csv.startsWith("\uFEFFnom;telephone;")).toBe(true);
    const ligne = csv.split("\r\n")[1];
    expect(ligne).toContain(`"'=HYPERLINK(""x"")"`);
    expect(ligne).toContain(";+221771234567;");
    expect(ligne).toContain("Accepté;vip | salon;");
  });

  it("étiquettes : 20 au plus, 30 caractères, sans doublon", () => {
    expect(validerEtiquettes(["vip", " vip ", "salon"])).toEqual(["vip", "salon"]);
    expect(validerEtiquettes(["x".repeat(31)])).toBeNull();
    expect(validerEtiquettes(Array.from({ length: 21 }, (_, i) => `e${i}`))).toBeNull();
  });
});

describe("import CSV : correspondance des colonnes et étiquettes", () => {
  const csv = "Prénom Nom;Mobile;Courriel;OK marketing;Groupe\nAwa Diop;+221 77 123 45 67;awa@exemple.sn;oui;vip|salon\nMoussa;0033612345678;;non;\n;pas un numéro;;;";

  it("devine ce qu'il peut et laisse choisir le reste", () => {
    const { entete, separateur, lignes } = decouperCsv(csv);
    expect(separateur).toBe(";");
    expect(lignes).toHaveLength(3);
    // Mots reconnus (Mobile, Courriel, Prénom Nom) ; « OK marketing » et « Groupe » restent à choisir.
    expect(correspondanceAuto(entete)).toEqual({ nom: 0, telephone: 1, email: 2 });
    expect(analyserCsv("Société;Ville\nA;B").erreurs[0]).toMatch(/colonne qui contient le téléphone/);
  });

  it("applique la correspondance choisie, y compris les étiquettes", () => {
    const r = analyserCsv(csv, { nom: 0, telephone: 1, email: 2, consentement: 3, etiquettes: 4 });
    expect(r.lignes).toEqual([
      { nom: "Awa Diop", telephone: "+221771234567", email: "awa@exemple.sn", consentement: "oui", etiquettes: ["vip", "salon"] },
      { nom: "Moussa", telephone: "+33612345678", email: null, consentement: "non" },
    ]);
    expect(r.erreurs).toHaveLength(1);
  });
});

describe("segments : rendez-vous, segments statiques, libellés", () => {
  const fiche: FicheSegment = { telephone: "+221770000001", consentement_marketing: "oui", statut: "client", canal_origine: "whatsapp", importe: false, nom: "Awa", email: null, derniere_interaction: new Date().toISOString() };

  it("un segment statique ne retient que ses membres", () => {
    expect(contactDansSegment(fiche, { membresSegment: "s1" }, [], new Date(), { membreDe: ["s2"] })).toBe(false);
    expect(contactDansSegment(fiche, { membresSegment: "s1" }, [], new Date(), { membreDe: ["s1"] })).toBe(true);
  });

  it("condition de rendez-vous", () => {
    expect(contactDansSegment(fiche, { rendezVous: "a_venir" }, [], new Date(), { rendezVous: { aVenir: true, passe: false } })).toBe(true);
    expect(contactDansSegment(fiche, { rendezVous: "aucun" }, [], new Date(), { rendezVous: { aVenir: false, passe: true } })).toBe(false);
  });

  it("le navigateur ne peut jamais imposer la liste des membres", () => {
    expect(validerFiltres({ membresSegment: "s1", rendezVous: "passe" })).toEqual({ rendezVous: "passe" });
    expect(resumeFiltres({ consentement: ["oui"], rendezVous: "a_venir" })).toBe("accord : accepté · rendez-vous à venir");
  });

  it("évaluation d'un segment statique : accord et STOP toujours appliqués", async () => {
    const base = new BaseMemoire();
    const a = base.inserer("contacts", { gestionnaire_id: G, nom: "A", telephone: "+221770000001", consentement_marketing: "oui", derniere_interaction: new Date().toISOString(), canal_origine: "whatsapp", etiquettes: [] });
    const b = base.inserer("contacts", { gestionnaire_id: G, nom: "B", telephone: "+221770000002", consentement_marketing: "inconnu", derniere_interaction: new Date().toISOString(), canal_origine: "whatsapp", etiquettes: [] });
    const c = base.inserer("contacts", { gestionnaire_id: G, nom: "C", telephone: "+221770000003", consentement_marketing: "oui", derniere_interaction: new Date().toISOString(), canal_origine: "whatsapp", etiquettes: [] });
    base.inserer("contacts", { gestionnaire_id: G, nom: "Hors segment", telephone: "+221770000004", consentement_marketing: "oui", derniere_interaction: new Date().toISOString(), canal_origine: "whatsapp", etiquettes: [] });
    base.inserer("exclusions_whatsapp", { gestionnaire_id: G, telephone: "+221770000003" });
    for (const contact of [a, b, c]) base.inserer("segments_membres", { segment_id: "seg", contact_id: contact.id, gestionnaire_id: G });
    const r = await evaluerSegment(base.client(), G, { membresSegment: "seg" });
    expect(r.retenus.map((x) => x.nom)).toEqual(["A"]);
    expect(r.exclus.map((x) => [x.contact.nom, x.motif]).sort()).toEqual([
      ["B", "sans_accord"],
      ["C", "stop"],
    ]);
  });
});

describe("audience décrite en langage naturel", () => {
  it("ne garde que des conditions existantes et des étiquettes connues", () => {
    const p = lireProposition(
      JSON.stringify({
        conditions: { etiquettes: ["vip", "inventée"], consentement: ["oui"], telephones: ["+221770000000"], membresSegment: "x", dernierMessage: { mode: "plus_de", jours: 60 } },
        explication: "Clients VIP inactifs",
        non_pris_en_compte: ["habitent Dakar"],
      }),
      ["vip"]
    );
    expect(p.filtres).toEqual({ etiquettes: ["vip"], consentement: ["oui"], dernierMessage: { mode: "plus_de", jours: 60 } });
    expect(p.nonPrisEnCompte).toEqual(expect.arrayContaining(["habitent Dakar", "étiquette « inventée » inconnue"]));
  });

  function baseCredits() {
    const base = new BaseMemoire({}, { appliquer_mouvement_credits: rpcMouvementCredits });
    base.inserer("credits_parametres", { id: true, mode: "mesure", seuil_alerte_defaut: 0 });
    base.inserer("comptes_credits", { gestionnaire_id: G, solde: 10, seuil_alerte: null, alerte_le: null });
    base.inserer("tarifs_credits", { action: "ia_segment", categorie: null, pays: "*", credits: 1, cout_fournisseur_estime: 0.002, devise: "USD", actif: true });
    return base;
  }

  it("débite un crédit et ne crée aucun segment", async () => {
    const base = baseCredits();
    const r = await decrireAudience(base.client(), G, { description: "les clients qui ont accepté", etiquettes: [] }, { appeler: async () => JSON.stringify({ conditions: { consentement: ["oui"] }, explication: "ok" }) });
    expect(r).toMatchObject({ filtres: { consentement: ["oui"] }, credits: 1 });
    expect(base.table("mouvements_credits").map((m) => [m.type, m.module, m.action])).toEqual([["debit", "ia", "ia_segment"]]);
    expect(base.table("segments_contacts")).toHaveLength(0);
  });

  it("rend les crédits si le service d'IA ne répond pas", async () => {
    const base = baseCredits();
    await expect(
      decrireAudience(base.client(), G, { description: "les clients fidèles", etiquettes: [] }, {
        appeler: async () => {
          throw new Error("panne");
        },
      })
    ).rejects.toBeInstanceOf(ErreurAudienceIa);
    expect(base.table("mouvements_credits").map((m) => m.type)).toEqual(["debit", "remboursement"]);
  });

  it("refuse une description trop courte sans rien débiter", async () => {
    const base = baseCredits();
    await expect(decrireAudience(base.client(), G, { description: "ab", etiquettes: [] }, { appeler: async () => "{}" })).rejects.toThrow(/une phrase/);
    expect(base.table("mouvements_credits")).toHaveLength(0);
  });
});

describe("campagnes : libellés et navigation", () => {
  it("pastilles de statut et statuts d'envoi", () => {
    expect(TON_STATUT_CAMPAGNE.echec).toBe("erreur");
    expect(LIBELLE_STATUT_ENVOI.livre).toBe("Distribué");
  });

  it("sous-menu Campagnes : programmées et rappels ; segments restent dans Contacts", () => {
    const actif = (chemin: string, requete = "") => navigationActive(RUBRIQUES_DASHBOARD, chemin, new URLSearchParams(requete));
    expect(actif("/dashboard/campagnes", "vue=programmees").href).toBe("/dashboard/campagnes?vue=programmees");
    expect(actif("/dashboard/campagnes", "vue=rappels").href).toBe("/dashboard/campagnes?vue=rappels");
    expect(actif("/dashboard/campagnes", "vue=nouvelle").href).toBe("/dashboard/campagnes");
    expect(actif("/dashboard/campagnes", "vue=segments").rubrique?.id).toBe("contacts");
  });
});

describe("correspondance automatique par mots", () => {
  it("reconnaît Mobile, Courriel et Prénom et nom", async () => {
    const { correspondanceAuto } = await import("@/lib/crm/import");
    expect(correspondanceAuto(["Prénom et nom", "Mobile", "Courriel", "Accord", "Tags"])).toEqual({ nom: 0, telephone: 1, email: 2, consentement: 3, etiquettes: 4 });
  });
});
