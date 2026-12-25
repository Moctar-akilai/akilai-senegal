import { describe, expect, it } from "vitest";
import { blocsAccueil, familleDuMetier, famillesAccueil } from "@/lib/accueil/blocs-commun";
import { controleLogo, initialesEntreprise, validerNomEntreprise } from "@/lib/entreprise/identite-commun";
import { arbreAplati, cheminDossier, libelleChemin, sousDossiers, validerNomDossier, type DossierMedia } from "@/lib/publication/dossiers-commun";
import { nomCopie } from "@/lib/campagnes/campagnes";

describe("identité de l'entreprise", () => {
  it("initiales : premier et dernier mot, une lettre pour un mot", () => {
    expect(initialesEntreprise("Chez Fatou Traiteur")).toBe("CT");
    expect(initialesEntreprise("akilai")).toBe("A");
    expect(initialesEntreprise("  ")).toBe("?");
    expect(initialesEntreprise("Le Petit-Bistrot")).toBe("LB");
  });
  it("logo : PNG, JPEG ou SVG, 2 Mo au plus", () => {
    expect(controleLogo({ type: "image/png", taille: 1000 })).toBeNull();
    expect(controleLogo({ type: "image/svg+xml", taille: 1000 })).toBeNull();
    expect(controleLogo({ type: "image/gif", taille: 1000 })).toMatch(/PNG, JPEG ou SVG/);
    expect(controleLogo({ type: "image/jpeg", taille: 3 * 1024 * 1024 })).toMatch(/2 Mo/);
  });
  it("nom : espaces réduits, vide = nom du profil, 120 caractères", () => {
    expect(validerNomEntreprise("  Chez   Fatou ")).toEqual({ ok: true, nom: "Chez Fatou" });
    expect(validerNomEntreprise("")).toEqual({ ok: true, nom: null });
    expect(validerNomEntreprise("x".repeat(121)).ok).toBe(false);
  });
});

describe("accueil adapté aux métiers", () => {
  it("familles des métiers", () => {
    expect(familleDuMetier("restauration")).toBe("restaurant");
    expect(familleDuMetier("ecommerce")).toBe("commerce");
    expect(familleDuMetier("hotellerie_tourisme")).toBe("hotellerie");
    expect(familleDuMetier("sante")).toBe("general");
  });
  it("restaurant avec module : blocs Restaurant + communs, pas les blocs généraux", () => {
    const b = blocsAccueil(["restauration"], ["restaurant"]);
    expect(b).toContain("commandes_a_accepter");
    expect(b).toContain("reclamations");
    expect(b).not.toContain("demandes");
    expect(b[0]).toBe("demarrage");
    expect(b).toContain("non_lus");
    expect(b).toContain("credits");
  });
  it("restaurant sans le module : blocs généraux", () => {
    expect(famillesAccueil(["restauration"], [])).toEqual(["general"]);
  });
  it("plusieurs métiers : blocs de chacun, sans doublon", () => {
    const b = blocsAccueil(["restauration", "hotellerie_tourisme", "immobilier"], ["restaurant", "publication"]);
    expect(b.filter((x) => x === "demandes")).toHaveLength(1);
    expect(b).toContain("commandes_a_accepter");
    expect(b).toContain("rdv_du_jour");
    expect(b).toContain("publications");
  });
  it("métiers pas encore construits : blocs du général", () => {
    expect(famillesAccueil(["commerce"], [])).toEqual(["general"]);
    expect(famillesAccueil([], [])).toEqual(["general"]);
  });
});

describe("dossiers de la médiathèque", () => {
  const d: DossierMedia[] = [
    { id: "a", nom: "Produits", parentId: null },
    { id: "b", nom: "Été", parentId: "a" },
    { id: "c", nom: "Ambiance", parentId: null },
  ];
  it("fil d'Ariane et libellé", () => {
    expect(cheminDossier(d, "b").map((x) => x.nom)).toEqual(["Produits", "Été"]);
    expect(libelleChemin(d, "b")).toBe("Produits / Été");
    expect(libelleChemin(d, null)).toBe("Médiathèque");
  });
  it("une boucle ne bloque pas", () => {
    const boucle: DossierMedia[] = [
      { id: "x", nom: "X", parentId: "y" },
      { id: "y", nom: "Y", parentId: "x" },
    ];
    expect(cheminDossier(boucle, "x").length).toBe(2);
  });
  it("sous-dossiers triés et arbre aplati", () => {
    expect(sousDossiers(d, null).map((x) => x.nom)).toEqual(["Ambiance", "Produits"]);
    expect(arbreAplati(d).map((x) => `${x.profondeur}:${x.dossier.nom}`)).toEqual(["0:Ambiance", "0:Produits", "1:Été"]);
  });
  it("nom de dossier", () => {
    expect(validerNomDossier("  Photos  2026 ")).toEqual({ ok: true, nom: "Photos 2026" });
    expect(validerNomDossier("").ok).toBe(false);
    expect(validerNomDossier("a/b").ok).toBe(false);
  });
});

describe("dupliquer une campagne", () => {
  it("nom « Copie de … », 120 caractères au plus", () => {
    expect(nomCopie("Soldes d'hiver")).toBe("Copie de Soldes d'hiver");
    expect([...nomCopie("x".repeat(120))].length).toBe(120);
  });
});

import { navigationActive, rubriquesVisibles } from "@/lib/dashboard/navigation";

describe("fusion Assistants / Automatisations", () => {
  it("compte standard : une seule entrée « Assistants », sans Automatisations", () => {
    const r = rubriquesVisibles([], null).filter((x) => x.id === "assistant");
    expect(r).toHaveLength(1);
    expect(r[0].label).toBe("Assistants");
    expect(r[0].liens.map((l) => l.href)).toEqual(["/dashboard/assistants"]);
    for (const chemin of ["/dashboard/automatisations", "/dashboard/assistants/horaires", "/dashboard/programmation"]) {
      expect(navigationActive(rubriquesVisibles([], null), chemin, null).rubrique?.label).toBe("Assistants");
    }
  });
  it("compte d'examen : ancien menu « Assistant IA » avec Automatisations", () => {
    const r = rubriquesVisibles([], null, true).filter((x) => x.id === "assistant");
    expect(r).toHaveLength(1);
    expect(r[0].label).toBe("Assistant IA");
    expect(r[0].liens.map((l) => l.label)).toContain("Automatisations");
    expect(navigationActive(rubriquesVisibles([], null, true), "/dashboard/automatisations", null).href).toBe("/dashboard/automatisations");
  });
});
