import { describe, expect, it } from "vitest";
import { BaseMemoire } from "./base-memoire";
import { metierPourCreation, metiersOuverts } from "@/lib/metiers/metiers";
import {
  ajouterLiens,
  consignesCollaboration,
  lienRecommandation,
  lireDescriptionCollaboration,
  NOM_OUTIL_RECOMMANDER,
  partenairesDe,
  recommandationOuverte,
  statistiquesRecommandations,
  viensDeLaPartDe,
  type AssistantCollaboration,
  type CompteCollaboration,
} from "@/lib/assistant/collaboration-commun";
import { chargerCollaboration, detecterOuvertureRecommandation, executerRecommandation } from "@/lib/assistant/collaboration";
import { lireMemoire, textePromptMemoire } from "@/lib/contacts/memoire-commun";
import { genererReponseAssistant, type DependancesAssistant, type ParametresAssistant } from "@/lib/assistant/ia";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";

const G = "11111111-1111-4111-8111-111111111111";
const HOTEL = "00000000-0000-4000-8000-0000000000b1";
const RESTO = "00000000-0000-4000-8000-0000000000b2";
const SPA = "00000000-0000-4000-8000-0000000000b3";
const CONTACT = "00000000-0000-4000-8000-0000000000c1";
const MAINTENANT = new Date("2026-12-24T10:00:00Z");

const assistants: AssistantCollaboration[] = [
  { id: HOTEL, nom: "Hôtel", metier_code: "hotellerie_tourisme", statut: "actif", collaboration_active: true, collaboration_description: "Réservations de chambres" },
  { id: RESTO, nom: "Le Resto", metier_code: "restauration", statut: "actif", collaboration_active: true, collaboration_description: "Tables et commandes du restaurant" },
  { id: SPA, nom: "Spa", metier_code: "beaute_bien_etre", statut: "actif", collaboration_active: false, collaboration_description: null },
];
const comptes: CompteCollaboration[] = [
  { id: "ca-hotel", automatisation_id: HOTEL, canal: "whatsapp", statut: "en_ligne", numero_e164: "+221770000001", page_id: null, ig_username: null },
  { id: "ca-resto-ig", automatisation_id: RESTO, canal: "instagram", statut: "en_ligne", numero_e164: null, page_id: null, ig_username: "le_resto" },
  { id: "ca-resto-wa", automatisation_id: RESTO, canal: "whatsapp", statut: "en_ligne", numero_e164: "+221770000002", page_id: null, ig_username: null },
  { id: "ca-spa", automatisation_id: SPA, canal: "whatsapp", statut: "en_ligne", numero_e164: "+221770000003", page_id: null, ig_username: null },
];

describe("métiers ouverts sur le compte (migration 069)", () => {
  it("métier principal d'abord, puis les métiers ajoutés par AkilAI ; « autre » si rien", () => {
    expect(metiersOuverts("hotellerie_tourisme", ["restauration", "hotellerie_tourisme", "inconnu"])).toEqual(["hotellerie_tourisme", "restauration"]);
    expect(metiersOuverts(null, ["restauration"])).toEqual(["restauration"]);
    expect(metiersOuverts(null, [])).toEqual(["autre"]);
  });
  it("un nouvel assistant se crée seulement dans un métier ouvert (par défaut : le principal)", () => {
    const ouverts = metiersOuverts("hotellerie_tourisme", ["restauration"]);
    expect(metierPourCreation(undefined, ouverts)).toBe("hotellerie_tourisme");
    expect(metierPourCreation("restauration", ouverts)).toBe("restauration");
    expect(metierPourCreation("immobilier", ouverts)).toBeNull();
    expect(metierPourCreation("n_importe_quoi", ouverts)).toBeNull();
  });
});

describe("collaboration : assistants recommandables et liens", () => {
  it("seulement les assistants actifs, participants et joignables ; WhatsApp d'abord", () => {
    const p = partenairesDe(HOTEL, assistants, comptes);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ ref: "R1", nom: "Le Resto", canal: "whatsapp", cible: "+221770000002", compteId: "ca-resto-wa" });
    // Source qui ne participe pas : personne.
    expect(partenairesDe(SPA, assistants, comptes)).toEqual([]);
    // Assistant inactif ou sans canal en ligne : exclu.
    expect(partenairesDe(HOTEL, assistants.map((a) => (a.id === RESTO ? { ...a, statut: "inactif" } : a)), comptes)).toEqual([]);
    expect(partenairesDe(HOTEL, assistants, comptes.map((c) => (c.automatisation_id === RESTO ? { ...c, statut: "hors_ligne" } : c)))).toEqual([]);
  });
  it("wa.me avec message pré-rempli ; m.me et ig.me sans texte", () => {
    const wa = lienRecommandation({ canal: "whatsapp", cible: "+221 77 000 00 02" }, "Hôtel", "réserver une table pour 4 ce soir");
    expect(wa.startsWith("https://wa.me/221770000002?text=")).toBe(true);
    expect(decodeURIComponent(wa.split("text=")[1])).toBe("Bonjour, je viens de la part de Hôtel : réserver une table pour 4 ce soir");
    expect(lienRecommandation({ canal: "messenger", cible: "123456" }, "Hôtel", "x")).toBe("https://m.me/123456");
    expect(lienRecommandation({ canal: "instagram", cible: "le_resto" }, "Hôtel", "x")).toBe("https://ig.me/m/le_resto");
  });
  it("consigne : liste des assistants, une phrase, jamais à la place de l'autre", () => {
    const c = consignesCollaboration(partenairesDe(HOTEL, assistants, comptes));
    expect(c).toContain("R1 : Le Resto (Restauration et traiteur, sur WhatsApp) : Tables et commandes du restaurant");
    expect(c).toContain("Ne réponds jamais à la place de l'autre assistant");
    expect(consignesCollaboration([])).toBe("");
  });
  it("le lien est ajouté par le serveur ; un lien recopié de travers est retiré", () => {
    const e = [{ nom: "Le Resto", canal: "whatsapp" as const, lien: "https://wa.me/221770000002?text=Bonjour" }];
    expect(ajouterLiens("Notre restaurant s'en occupe.", e)).toBe("Notre restaurant s'en occupe.\n\nLe Resto (WhatsApp) : https://wa.me/221770000002?text=Bonjour");
    expect(ajouterLiens("Écrivez ici : https://wa.me/2217700 merci", e)).not.toContain("wa.me/2217700 ");
    expect(ajouterLiens(`Lien : ${e[0].lien}`, e)).toBe(`Lien : ${e[0].lien}`);
  });
  it("phrase « ce qu'il gère » : 200 caractères au plus", () => {
    expect(lireDescriptionCollaboration("  Réservations  ")).toBe("Réservations");
    expect(lireDescriptionCollaboration("")).toBeNull();
    expect(lireDescriptionCollaboration("x".repeat(201))).toBeUndefined();
  });
});

describe("collaboration : conversations ouvertes et statistiques", () => {
  const candidates = [{ id: "r1", contact_id: "autre-contact", nom_source: "Hôtel", created_at: "2026-12-23T10:00:00Z" }];
  it("même contact, ou message pré-rempli qui nomme l'assistant source, dans les 7 jours", () => {
    expect(recommandationOuverte(candidates, "autre-contact", "Salut", MAINTENANT)?.id).toBe("r1");
    expect(recommandationOuverte(candidates, CONTACT, "Bonjour, je viens de la part de Hotel : une table", MAINTENANT)?.id).toBe("r1");
    expect(recommandationOuverte(candidates, CONTACT, "Bonjour", MAINTENANT)).toBeNull();
    expect(recommandationOuverte(candidates, "autre-contact", "Salut", new Date("2027-01-05T10:00:00Z"))).toBeNull();
    expect(viensDeLaPartDe("bonjour je viens DE LA PART DE hôtel", "Hôtel")).toBe(true);
  });
  it("recommandations envoyées et conversations ouvertes, par assistant", () => {
    const s = statistiquesRecommandations([
      { nom_source: "Hôtel", ouverte_le: "2026-12-24T10:00:00Z" },
      { nom_source: "Hôtel", ouverte_le: null },
      { nom_source: "Le Resto", ouverte_le: null },
    ]);
    expect(s).toMatchObject({ envoyees: 3, ouvertes: 1 });
    expect(s.parAssistant[0]).toEqual({ nom: "Hôtel", envoyees: 2, ouvertes: 1 });
  });
  it("la recommandation est rappelée dans le résumé du contact", () => {
    const m = lireMemoire({ recommandations: [{ par: "Hôtel", vers: "Le Resto", le: "2026-12-24T10:00:00Z", demande: "table pour 4" }] });
    expect(textePromptMemoire(m)).toContain("Recommandé par l'assistant Hôtel vers l'assistant Le Resto le 24/12 (demande : table pour 4)");
  });
});

function baseCompte(actif = true) {
  const b = new BaseMemoire();
  b.origineDates = MAINTENANT.getTime();
  b.inserer("parametres_compte", { gestionnaire_id: G, collaboration_assistants: actif });
  for (const a of assistants) b.inserer("automatisations", { ...a, gestionnaire_id: G });
  for (const c of comptes) b.inserer("channel_accounts", { ...c, gestionnaire_id: G, numero_interne: false });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, memoire: {} });
  return b;
}

describe("collaboration : serveur", () => {
  it("option désactivée par défaut : aucun contexte", async () => {
    expect(await chargerCollaboration(baseCompte(false).client(), G, HOTEL)).toBeNull();
    const ctx = await chargerCollaboration(baseCompte().client(), G, HOTEL);
    expect(ctx?.partenaires.map((p) => p.nom)).toEqual(["Le Resto"]);
  });
  it("recommander : ligne enregistrée, lien construit par le serveur, mémoire du contact", async () => {
    const b = baseCompte();
    const ctx = (await chargerCollaboration(b.client(), G, HOTEL))!;
    const inconnu = JSON.parse(await executerRecommandation(JSON.stringify({ ref: "R9", demande: "x" }), { supabase: b.client(), gestionnaireId: G, contactId: CONTACT, collaboration: ctx, maintenant: MAINTENANT }));
    expect(inconnu.succes).toBe(false);
    const r = JSON.parse(await executerRecommandation(JSON.stringify({ ref: "r1", demande: "une table pour 4 ce soir" }), { supabase: b.client(), gestionnaireId: G, contactId: CONTACT, conversationId: null, collaboration: ctx, maintenant: MAINTENANT }));
    expect(r.succes).toBe(true);
    expect(ctx.envoyees[0].lien).toContain("https://wa.me/221770000002?text=");
    const ligne = b.table("recommandations_assistants")[0];
    expect(ligne).toMatchObject({ gestionnaire_id: G, assistant_source_id: HOTEL, assistant_cible_id: RESTO, compte_cible_id: "ca-resto-wa", canal_cible: "whatsapp", nom_source: "Hôtel", nom_cible: "Le Resto" });
    expect(lireMemoire(b.table("contacts")[0].memoire).recommandations?.[0]).toMatchObject({ par: "Hôtel", vers: "Le Resto" });

    // Le client écrit ensuite au restaurant (même numéro → même contact) : conversation ouverte grâce à la recommandation.
    const ouverte = await detecterOuvertureRecommandation(b.client(), { gestionnaireId: G, compteId: "ca-resto-wa", conversationId: "conv-resto", contactId: CONTACT, texte: "Bonjour, je viens de la part de Hôtel : une table", maintenant: new Date(MAINTENANT.getTime() + 60_000) });
    expect(ouverte).toBe(true);
    expect(b.table("recommandations_assistants")[0].conversation_ouverte_id).toBe("conv-resto");
    // Jamais comptée deux fois.
    expect(await detecterOuvertureRecommandation(b.client(), { gestionnaireId: G, compteId: "ca-resto-wa", conversationId: "conv-resto", contactId: CONTACT, texte: "Re", maintenant: new Date(MAINTENANT.getTime() + 120_000) })).toBe(false);
  });
});

const PARAMETRES: ParametresAssistant = {
  assistant_nom: "Hôtel",
  assistant_prompt: "Tu réponds aux clients de l'hôtel.",
  assistant_ton: "amical",
  outil_faq_actif: true,
  outil_prise_rdv_actif: false,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
};
type Requete = Parameters<NonNullable<DependancesAssistant["creerCompletion"]>>[0];
const texteIA = (t: string) => ({ id: "c", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, finish_reason: "stop", logprobs: null, message: { role: "assistant", content: t, refusal: null } }] }) as never;
const appelIA = (nom: string, args: Record<string, unknown>) =>
  ({ id: "c", object: "chat.completion", created: 0, model: "t", choices: [{ index: 0, finish_reason: "tool_calls", logprobs: null, message: { role: "assistant", content: null, refusal: null, tool_calls: [{ id: "t1", type: "function", function: { name: nom, arguments: JSON.stringify(args) } }] } }] }) as never;

describe("collaboration : assistant", () => {
  it("consigne et outil proposés ; jamais sur une réponse publique à un commentaire", async () => {
    const b = baseCompte();
    const collaboration = await chargerCollaboration(b.client(), G, HOTEL);
    const requetes: Requete[] = [];
    const reponse = await genererReponseAssistant(
      PARAMETRES,
      "Awa",
      [{ direction: "entrant", contenu: "Je voudrais réserver une table au restaurant ce soir", metadonnees: {} }],
      { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, maintenant: MAINTENANT, supabase: b.client(), collaboration },
      {
        creerCompletion: async (req) => {
          requetes.push(structuredClone(req));
          return requetes.length === 1 ? appelIA(NOM_OUTIL_RECOMMANDER, { ref: "R1", demande: "table ce soir" }) : texteIA("Notre restaurant s'en occupe directement, voici son lien.");
        },
      }
    );
    expect(String(requetes[0].messages[0].content)).toContain("AUTRES ASSISTANTS DE L'ENTREPRISE");
    expect(requetes[0].tools?.some((t) => t.type === "function" && t.function.name === NOM_OUTIL_RECOMMANDER)).toBe(true);
    expect(collaboration?.envoyees).toHaveLength(1);
    expect(ajouterLiens(reponse.texte, collaboration!.envoyees)).toContain("Le Resto (WhatsApp) : https://wa.me/221770000002?text=");

    const publiques: Requete[] = [];
    await genererReponseAssistant(
      PARAMETRES,
      "Awa",
      [{ direction: "entrant", contenu: "Le restaurant est ouvert ?", metadonnees: {} }],
      { gestionnaireId: G, contactId: CONTACT, googleCalendarConnecte: false, capacites: CAPACITES_WHATSAPP, maintenant: MAINTENANT, supabase: b.client(), collaboration: await chargerCollaboration(b.client(), G, HOTEL), commentairePublic: true },
      { creerCompletion: async (req) => (publiques.push(structuredClone(req)), texteIA("Oui !")) }
    );
    expect(String(publiques[0].messages[0].content)).not.toContain("AUTRES ASSISTANTS");
    expect(publiques[0].tools?.some((t) => t.type === "function" && t.function.name === NOM_OUTIL_RECOMMANDER) ?? false).toBe(false);
  });
});

describe("métiers : actions de l'administrateur", () => {
  async function baseAdmin() {
    const b: BaseMemoire = new BaseMemoire({}, {
      modifier_metiers_compte: (args: Record<string, unknown>) => {
        b.table("profils_entreprise")[0].metiers_supplementaires = args.p_metiers;
        return { data: null };
      },
      changer_metier_assistant: (args: Record<string, unknown>) => {
        const a = b.table("automatisations").find((x) => x.id === args.p_assistant);
        if (a) a.metier_code = args.p_code;
        return { data: !!a };
      },
    });
    b.inserer("profils_entreprise", { gestionnaire_id: G, secteur_code: "hotellerie_tourisme", secteur_libelle: "Hôtellerie et tourisme", metiers_supplementaires: [] });
    b.inserer("automatisations", { id: HOTEL, gestionnaire_id: G, nom: "Hôtel", metier_code: "hotellerie_tourisme" });
    return b;
  }
  it("ajouter, retirer (refusé si un assistant l'utilise ou si c'est le principal), avec trace dans le journal", async () => {
    const { modifierMetiersParAdmin, changerMetierAssistantParAdmin } = await import("@/lib/entreprise/secteur");
    const b = await baseAdmin();
    const s = b.client();
    expect(await modifierMetiersParAdmin(s, "admin", G, { operation: "ajouter", metier: "restauration" })).toEqual({ ok: true });
    expect(b.table("profils_entreprise")[0].metiers_supplementaires).toEqual(["restauration"]);
    expect((await modifierMetiersParAdmin(s, "admin", G, { operation: "retirer", metier: "hotellerie_tourisme" })).ok).toBe(false);

    // Assistant passé en Restauration par l'admin : le métier ne peut plus être retiré.
    expect(await changerMetierAssistantParAdmin(s, "admin", G, { assistantId: HOTEL, metier: "restauration", proposerModele: true })).toEqual({ ok: true });
    expect(b.table("notifications")[0]).toMatchObject({ gestionnaire_id: G, type: "modele_metier_propose" });
    const refus = await modifierMetiersParAdmin(s, "admin", G, { operation: "retirer", metier: "restauration" });
    expect(refus).toMatchObject({ ok: false, status: 409 });

    expect(b.table("journal_activite").map((l) => l.action)).toEqual(["metier.ajouter:restauration", "assistant.changer_metier:restauration"]);
    expect(b.table("journal_activite").every((l) => l.role === "administrateur" && l.utilisateur_id === "admin")).toBe(true);
  });
});
