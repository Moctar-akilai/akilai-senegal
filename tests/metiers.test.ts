import { describe, expect, it } from "vitest";
import { SECTEURS } from "@/lib/entreprise/profil-commun";
import { MODELES_METIERS } from "@/lib/metiers/modeles-metiers";
import {
  champsACompleter,
  changementsModele,
  configurationDepuisMetier,
  estCodeMetier,
  fusionnerModele,
  metierParDefaut,
  metiersOuverts,
  questionsPourAssistant,
  TOUTES_LES_PARTIES,
  validerQuestionsFrequentes,
  type EtatAssistant,
} from "@/lib/metiers/metiers";
import { validerDefinition } from "@/lib/whatsapp/modeles";
import { construireSystemPrompt, type ParametresAssistant } from "@/lib/assistant/ia";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";

// ============================================================================
// Assistant pré-configuré par métier (refonte, étape 3).
// ============================================================================

describe("modèles de métier", () => {
  it("un modèle par secteur du questionnaire, mêmes codes stables", () => {
    expect(MODELES_METIERS.map((m) => m.code).sort()).toEqual(SECTEURS.map((s) => s.code).sort());
  });

  it.each(MODELES_METIERS.map((m) => [m.code, m] as const))("%s : contenu complet et dans les limites", (_code, m) => {
    // Questions de base + questions proposées seulement sans le module
    // concerné (Restauration v2 : menu, livraison, horaires hors module).
    const total = m.questions.length + (m.questionsSansModule?.questions.length ?? 0);
    expect(m.questions.length).toBeGreaterThanOrEqual(3);
    expect(total).toBeGreaterThanOrEqual(5);
    expect(total).toBeLessThanOrEqual(10);
    expect(m.sujets.length).toBeGreaterThan(0);
    expect(m.sujets.length).toBeLessThanOrEqual(20);
    for (const s of m.sujets) expect(s.length).toBeLessThanOrEqual(80);
    expect(validerQuestionsFrequentes(m.questions)).not.toBeNull();
    expect(m.consignes).toMatch(/\[nom de l/);
    expect(m.modelesWhatsapp.length).toBeGreaterThanOrEqual(2);
    // Vocabulaire neutre.
    expect(JSON.stringify(m).toLowerCase()).not.toContain("commerçant");
  });

  it("tous les modèles WhatsApp suggérés respectent les règles de Meta", () => {
    for (const m of MODELES_METIERS.flatMap((x) => x.modelesWhatsapp)) {
      expect(() => validerDefinition({ ...m }), m.nom).not.toThrow();
      if (m.categorie === "marketing") expect(m.boutons.length).toBe(1);
    }
  });

  it("santé : urgence → secours (SAMU 1515, 15 ou 112), aucune question médicale traitée", () => {
    const sante = MODELES_METIERS.find((m) => m.code === "sante")!;
    expect(sante.consignes).toContain("1515");
    expect(sante.consignes).toMatch(/le 15 ou le 112/);
    expect(sante.sujets.some((s) => /médical/i.test(s))).toBe(true);
  });
});

describe("métier « Commerce » unique (boutique et vente en ligne)", () => {
  const commerce = MODELES_METIERS.find((m) => m.code === "commerce")!;
  it("un seul métier Commerce, plus de « Boutique » ni « E-commerce » dans les listes", () => {
    expect(SECTEURS.filter((s) => /commerce|boutique/i.test(s.libelle)).map((s) => s.libelle)).toEqual(["Commerce"]);
    expect(estCodeMetier("ecommerce")).toBe(false);
  });
  it("reprend ce que seul l'ancien métier E-commerce avait", () => {
    expect(commerce.consignes).toMatch(/suivi de commande/);
    expect(commerce.consignes).toMatch(/\[adresse du site\]/);
    expect(commerce.consignes).toMatch(/numéro de suivi/);
    expect(commerce.sujets).toEqual(expect.arrayContaining(["Litige de paiement", "Colis perdu", "Colis endommagé"]));
    expect(commerce.modelesWhatsapp.map((m) => m.nom)).toEqual(expect.arrayContaining(["confirmation_commande_en_ligne", "commande_expediee", "panier_abandonne", "promotion_boutique"]));
    const avec = configurationDepuisMetier("commerce", { ton: "chaleureux", langues: ["fr"], googleAgendaConnecte: false, modules: ["commerce"] });
    expect(avec.sujets_sensibles).toEqual(expect.arrayContaining(["Litige de paiement", "Colis perdu ou endommagé"]));
    expect(avec.prompt).toMatch(/numéro de suivi/);
  });
});

describe("métier proposé à la création", () => {
  it("celui du seul module métier actif, sinon aucun", () => {
    expect(metierParDefaut(["publication", "commerce"])).toBe("commerce");
    expect(metierParDefaut(["restaurant"])).toBe("restauration");
    expect(metierParDefaut(["restaurant", "commerce"])).toBeNull();
    expect(metierParDefaut(["publication"])).toBeNull();
    expect(metierParDefaut(null)).toBeNull();
  });
  it("seulement les métiers activés : secteur, ajouts d'AkilAI et modules actifs", () => {
    expect(metiersOuverts(null, ["restauration"], ["publication", "restaurant", "commerce"])).toEqual(["restauration", "commerce"]);
    expect(metiersOuverts("sante", [], [])).toEqual(["sante"]);
    expect(metiersOuverts(null, [], [])).toEqual(["autre"]);
  });
});

describe("Restauration version 2 (migration 068)", () => {
  const restauration = MODELES_METIERS.find((m) => m.code === "restauration")!;
  const config = (modules: string[], ton: "formel" | "chaleureux" = "formel") =>
    configurationDepuisMetier("restauration", { ton, langues: ["fr"], googleAgendaConnecte: true, modules });

  it("sans prise de commande, sans champs menu ni livraison, sans ton imposé", () => {
    const c = config(["restaurant"]);
    expect(c.metier_version).toBeGreaterThanOrEqual(2);
    expect(c.prompt).not.toMatch(/\[(menu|plats|zones? de livraison|frais de livraison|délai de livraison)/i);
    expect(c.prompt).not.toMatch(/prends? (la|les) commandes?/i);
    expect(c.prompt).not.toMatch(/vouvoie|tutoie|ton (formel|chaleureux)/i);
    expect(c.prompt).toMatch(/table/);
    expect(c.prompt).toMatch(/traiteur/);
    expect(c.outil_transfert_humain_actif).toBe(true);
    expect(c.outil_prise_rdv_actif).toBe(true);
  });

  it("module Restaurant actif : questions sur le menu, la livraison et les horaires retirées, aucune question entre crochets", () => {
    const avec = questionsPourAssistant(config(["restaurant"]).questions_frequentes);
    const tout = config(["restaurant"]).questions_frequentes;
    expect(tout.length).toBe(restauration.questions.length);
    for (const q of tout) expect(`${q.question} ${q.reponse}`).not.toMatch(/\[/);
    expect(avec.length).toBe(tout.length);
    expect(tout.map((q) => q.question).join(" ")).not.toMatch(/menu|livr|horaire|heure/i);
  });

  it("module inactif : questions sur le menu, la livraison et les horaires proposées (à compléter)", () => {
    const sans = config([]).questions_frequentes;
    expect(sans.length).toBe(restauration.questions.length + (restauration.questionsSansModule?.questions.length ?? 0));
    expect(sans.map((q) => q.question).join(" ")).toMatch(/livr/i);
  });
});

describe("configuration d'un assistant depuis un métier", () => {
  it("rendez-vous activés seulement si le métier s'en sert et que Google Agenda est connecté", () => {
    expect(configurationDepuisMetier("beaute_bien_etre", { ton: "chaleureux", langues: ["fr"], googleAgendaConnecte: true }).outil_prise_rdv_actif).toBe(true);
    expect(configurationDepuisMetier("beaute_bien_etre", { ton: "chaleureux", langues: ["fr"], googleAgendaConnecte: false }).outil_prise_rdv_actif).toBe(false);
    expect(configurationDepuisMetier("commerce", { ton: "formel", langues: ["fr"], googleAgendaConnecte: true }).outil_prise_rdv_actif).toBe(false);
  });

  it("ton, langues cochées et transfert immédiat dans les consignes", () => {
    const c = configurationDepuisMetier("commerce", { ton: "formel", langues: ["fr", "wo", "en", "autre"], googleAgendaConnecte: false });
    expect(c.ton).toBe("professionnel");
    expect(c.langue).toBe("Français");
    expect(c.prompt).toContain("français, wolof ou anglais");
    expect(c.prompt).toContain("passe-lui la main immédiatement");
    expect(c.outil_transfert_humain_actif).toBe(true);
    const anglais = configurationDepuisMetier("commerce", { ton: "chaleureux", langues: ["en"], googleAgendaConnecte: false });
    expect(anglais.ton).toBe("amical");
    expect(anglais.langue).toBe("Anglais");
  });

  it("métier inconnu → modèle générique « Autre »", () => {
    expect(configurationDepuisMetier("inconnu", { ton: "formel", langues: [], googleAgendaConnecte: false }).metier_code).toBe("autre");
  });

  it("repère les champs entre crochets, sans doublon", () => {
    expect(champsACompleter(["Bienvenue chez [nom de l'entreprise], ouvert [horaires].", "Adresse : [adresse] — [horaires]"])).toEqual([
      "[nom de l'entreprise]",
      "[horaires]",
      "[adresse]",
    ]);
    expect(champsACompleter(["Tout est rempli."])).toEqual([]);
  });

  it("l'assistant n'utilise que les questions fréquentes complètes", () => {
    const q = questionsPourAssistant([
      { question: "Horaires ?", reponse: "De 9 h à 18 h." },
      { question: "Adresse ?", reponse: "[adresse]" },
    ]);
    expect(q).toEqual([{ question: "Horaires ?", reponse: "De 9 h à 18 h." }]);
  });

  it("questions invalides refusées", () => {
    expect(validerQuestionsFrequentes([{ question: "", reponse: "x" }])).toBeNull();
    expect(validerQuestionsFrequentes("non")).toBeNull();
    expect(validerQuestionsFrequentes([{ question: " ", reponse: " " }])).toEqual([]);
  });
});

describe("appliquer un modèle à un assistant existant", () => {
  const actuel: EtatAssistant = {
    prompt: "Mes consignes.",
    ton: "professionnel",
    questions_frequentes: [{ question: "Quels sont vos horaires d'ouverture ?", reponse: "9 h - 18 h" }],
    sujets_sensibles: ["Remboursement", "Sujet à moi"],
    outil_faq_actif: false,
    outil_infos_pratiques_actif: true,
    outil_transfert_humain_actif: true,
    outil_prise_rdv_actif: true,
  };
  const config = configurationDepuisMetier("commerce", { ton: "chaleureux", langues: ["fr"], googleAgendaConnecte: false });

  it("n'efface rien : ajoute questions et sujets, active seulement des outils", () => {
    const maj = fusionnerModele(actuel, config, TOUTES_LES_PARTIES);
    expect(maj.sujets_sensibles?.slice(0, 2)).toEqual(["Remboursement", "Sujet à moi"]);
    expect(maj.questions_frequentes?.[0]).toEqual(actuel.questions_frequentes[0]);
    expect(maj.outil_faq_actif).toBe(true);
    // Le rendez-vous déjà actif n'est jamais désactivé.
    expect(maj.outil_prise_rdv_actif).toBeUndefined();
    expect(maj.prompt).toBe(config.prompt);
    expect(maj.ton).toBe("amical");
  });

  it("seules les parties acceptées changent", () => {
    const maj = fusionnerModele(actuel, config, { consignes: false, questions: true, sujets: false, outils: false, ton: false });
    expect(maj.prompt).toBeUndefined();
    expect(maj.ton).toBeUndefined();
    expect(maj.sujets_sensibles).toBeUndefined();
    expect(maj.questions_frequentes!.length).toBeGreaterThan(1);
  });

  it("aperçu : sujets déjà présents non dupliqués", () => {
    const c = changementsModele(actuel, config);
    expect(c.sujetsAjoutes.some((s) => s.toLowerCase().startsWith("remboursement"))).toBe(false);
  });
});

describe("prompt système", () => {
  const PARAMETRES: ParametresAssistant = {
    assistant_nom: "Accueil",
    assistant_prompt: "Bienvenue chez [nom de l'entreprise].",
    assistant_ton: "professionnel",
    outil_faq_actif: true,
    outil_prise_rdv_actif: false,
    outil_transfert_humain_actif: true,
    outil_infos_pratiques_actif: true,
    sujets_sensibles: [],
    questions_frequentes: [
      { question: "Livrez-vous ?", reponse: "Oui, à Dakar." },
      { question: "Adresse ?", reponse: "[adresse]" },
    ],
  };

  it("questions validées incluses, crochets jamais recopiés", () => {
    const prompt = construireSystemPrompt(PARAMETRES, null, false, CAPACITES_WHATSAPP, new Date("2026-12-15T14:05:00Z"), "Africa/Dakar");
    expect(prompt).toContain("Livrez-vous ?");
    expect(prompt).toContain("Oui, à Dakar.");
    expect(prompt).not.toContain("Adresse ?");
    expect(prompt).toMatch(/entre crochets/);
  });
});
