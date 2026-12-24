import { describe, expect, it } from "vitest";
import { etatDemarrage, etapesDemarrage, type FaitsDemarrage } from "@/lib/demarrage/demarrage-commun";
import { normaliserSiteWeb, validerProfil } from "@/lib/entreprise/profil-commun";
import { liensVisibles } from "@/lib/dashboard/navigation";

const RIEN: FaitsDemarrage = {
  fuseauConfirme: false,
  canalMessagesConnecte: false,
  consignesRenseignees: false,
  reponseIaRecue: false,
  reseauSocialConnecte: false,
  publicationProgrammee: false,
  assistantId: null,
};
const TOUT: FaitsDemarrage = { ...RIEN, fuseauConfirme: true, canalMessagesConnecte: true, consignesRenseignees: true, reponseIaRecue: true, reseauSocialConnecte: true, publicationProgrammee: true, assistantId: "a1" };
const SANS_REGLAGE = { masqueLe: null, termineVuLe: null };

describe("démarrage guidé", () => {
  it("n'affiche que les étapes des modules actifs", () => {
    expect(etapesDemarrage(RIEN, []).map((e) => e.id)).toEqual(["fuseau", "canal", "assistant", "test"]);
    expect(etapesDemarrage(RIEN, ["publication"]).map((e) => e.id)).toEqual(["fuseau", "canal", "assistant", "test", "reseau", "publication"]);
  });

  it("coche les étapes d'après les faits et compte sur le bon total", () => {
    const etat = etatDemarrage({ ...RIEN, canalMessagesConnecte: true, consignesRenseignees: true }, ["publication"], SANS_REGLAGE);
    expect(etat.faites).toBe(2);
    expect(etat.total).toBe(6);
    expect(etat.termine).toBe(false);
    expect(etat.carteVisible).toBe(true);
    expect(etat.compteurVisible).toBe(true);
  });

  it("mène l'étape assistant au premier assistant du compte", () => {
    const assistant = etapesDemarrage({ ...RIEN, assistantId: "abc" }, []).find((e) => e.id === "assistant");
    expect(assistant?.href).toBe("/dashboard/assistants/abc");
    expect(etapesDemarrage(RIEN, []).find((e) => e.id === "assistant")?.href).toBe("/dashboard/assistants");
  });

  it("une fois tout fait : félicitations, puis la carte disparaît quand elles sont vues", () => {
    const termine = etatDemarrage(TOUT, [], SANS_REGLAGE);
    expect(termine.termine).toBe(true);
    expect(termine.carteVisible).toBe(true);
    expect(termine.compteurVisible).toBe(false);
    expect(etatDemarrage(TOUT, [], { masqueLe: null, termineVuLe: "2026-12-18T10:00:00Z" }).carteVisible).toBe(false);
  });

  it("fuseau horaire demandé tant qu'il n'est pas confirmé (migration 067)", () => {
    const etape = etapesDemarrage(RIEN, [])[0];
    expect(etape).toMatchObject({ id: "fuseau", faite: false, href: "/dashboard/parametres/compte" });
    expect(etapesDemarrage({ ...RIEN, fuseauConfirme: true }, [])[0].faite).toBe(true);
  });

  it("compte de parcours d'examen : jamais d'étape du fuseau", () => {
    expect(etapesDemarrage(RIEN, [], { parcoursExamen: true }).map((e) => e.id)).toEqual(["canal", "assistant", "test"]);
    const etat = etatDemarrage({ ...RIEN, canalMessagesConnecte: true }, ["publication"], SANS_REGLAGE, { parcoursExamen: true });
    expect(etat.total).toBe(5);
    expect(etat.etapes.some((e) => e.id === "fuseau")).toBe(false);
  });

  it("masqué avant la fin : ni carte ni compteur", () => {
    const etat = etatDemarrage(RIEN, ["publication"], { masqueLe: "2026-12-18T10:00:00Z", termineVuLe: null });
    expect(etat.carteVisible).toBe(false);
    expect(etat.compteurVisible).toBe(false);
  });
});

describe("profil de l'entreprise", () => {
  it("garde le code stable et le libellé du secteur", () => {
    const r = validerProfil({ secteur_code: "restauration", taille: "2_10", objectifs: ["rendez_vous", "inconnu", "rendez_vous"], langues: ["fr", "wo"] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.profil.secteur_code).toBe("restauration");
    expect(r.profil.secteur_libelle).toBe("Restauration et traiteur");
    expect(r.profil.objectifs).toEqual(["rendez_vous"]);
    expect(r.profil.langues).toEqual(["fr", "wo"]);
    expect(r.profil.langue_autre).toBeNull();
  });

  it("« Autre » exige un texte, gardé comme libellé", () => {
    expect(validerProfil({ secteur_code: "autre" }).ok).toBe(false);
    const r = validerProfil({ secteur_code: "autre", secteur_autre: "  Librairie   papeterie " });
    expect(r.ok && r.profil.secteur_libelle).toBe("Librairie papeterie");
  });

  it("refuse les codes inconnus et accepte un questionnaire vide", () => {
    expect(validerProfil({ secteur_code: "pirate" }).ok).toBe(false);
    expect(validerProfil({ taille: "1000" }).ok).toBe(false);
    expect(validerProfil({}).ok).toBe(true);
  });

  it("langue « autre » gardée seulement si cochée", () => {
    const sans = validerProfil({ langues: ["fr"], langue_autre: "pulaar" });
    expect(sans.ok && sans.profil.langue_autre).toBeNull();
    const avec = validerProfil({ langues: ["autre"], langue_autre: "pulaar" });
    expect(avec.ok && avec.profil.langue_autre).toBe("pulaar");
  });

  it("normalise l'adresse du site", () => {
    expect(normaliserSiteWeb("monentreprise.sn")).toEqual({ ok: true, valeur: "https://monentreprise.sn" });
    expect(normaliserSiteWeb("")).toEqual({ ok: true, valeur: null });
    expect(normaliserSiteWeb("javascript:alert(1)").ok).toBe(false);
    expect(normaliserSiteWeb("pas une adresse").ok).toBe(false);
  });
});

describe("menu Paramètres", () => {
  it("propose le profil de l'entreprise aux comptes clients, jamais au parcours d'examen", () => {
    expect(liensVisibles([]).map((l) => l.href)).toContain("/dashboard/parametres/entreprise");
    expect(liensVisibles(["publication"], "linkedin").map((l) => l.href)).not.toContain("/dashboard/parametres/entreprise");
  });
});
