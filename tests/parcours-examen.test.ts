import { describe, expect, it } from "vitest";
import { actionAutorisee, pageAutorisee, parcoursExamenDe, versionsAutorisees } from "@/lib/auth/parcours-examen";
import { liensVisibles } from "@/lib/dashboard/navigation";

// Compte d'examen LinkedIn : seulement Publications et Paramètres, réseau
// LinkedIn seul, actions limitées côté serveur.
describe("Parcours d'examen LinkedIn", () => {
  it("se lit dans app_metadata seulement", () => {
    expect(parcoursExamenDe({ app_metadata: { parcours_examen: "linkedin" } })).toBe("linkedin");
    expect(parcoursExamenDe({ app_metadata: {} })).toBeNull();
    expect(parcoursExamenDe({ app_metadata: { parcours_examen: "autre" } })).toBeNull();
    expect(parcoursExamenDe(null)).toBeNull();
  });

  it("limite les pages et le menu", () => {
    expect(pageAutorisee("linkedin", "/dashboard/publication")).toBe(true);
    expect(pageAutorisee("linkedin", "/dashboard/publication/nouvelle")).toBe(true);
    expect(pageAutorisee("linkedin", "/dashboard/parametres")).toBe(true);
    for (const p of ["/dashboard", "/dashboard/messages", "/dashboard/campagnes", "/dashboard/credits", "/dashboard/publicationx"]) expect(pageAutorisee("linkedin", p)).toBe(false);
    expect(liensVisibles(["publication"], "linkedin").map((l) => l.href)).toEqual(["/dashboard/publication", "/dashboard/publication/medias", "/dashboard/parametres/compte", "/dashboard/parametres"]);
    expect(liensVisibles(["publication"]).length).toBeGreaterThan(3);
  });

  it("refuse les actions hors parcours et les autres réseaux", () => {
    expect(actionAutorisee("linkedin", "publication.enregistrer")).toBe(true);
    expect(actionAutorisee("linkedin", "media.preparerImport")).toBe(true);
    expect(actionAutorisee("linkedin", "comptePublication.connecter")).toBe(true);
    for (const a of ["campagne.creer", "conversation.repondre", "credits.acheter", "metaSocial.connecterPages", "comptePublication.infosTiktok", "assistant.update"]) expect(actionAutorisee("linkedin", a)).toBe(false);
    expect(versionsAutorisees("linkedin", [{ reseau: "linkedin" }])).toBe(true);
    expect(versionsAutorisees("linkedin", [{ reseau: "linkedin" }, { reseau: "tiktok" }])).toBe(false);
  });
});
