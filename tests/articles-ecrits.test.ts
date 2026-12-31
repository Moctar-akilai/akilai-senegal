import { describe, expect, it } from "vitest";
import { articleAConfirmer, controlerArticle, demandeSimple, lireArticlesEcrits, motsHorsDemande } from "@/lib/commandes/articles-ecrits";
import { demandeAjout } from "@/lib/commandes/reprise-commande";
import menu from "../supabase/demo/akilai-burger-menu.json";

// Test réel du 31/12 de 19:10 à 19:12 (#015) : « 1 crispy chicken » avait
// ajouté un Double Cheese. Noms lus dans le menu de démonstration.
const plats = (menu as unknown as { produits: { nom: string }[] }).produits.map((p) => p.nom);
const catalogue = [...plats, "Menu Classic", "Menu Signature", "Menu Poulet"].map((nom) => ({ id: nom, nom }));
const lire = (t: string) => lireArticlesEcrits(t, catalogue);
const certains = (t: string) => lire(t).certains.map((a) => `${a.quantite} ${a.nom}`);
const doutes = (t: string) => lire(t).doutes.map((a) => `${a.quantite} ${a.nom}`);

describe("articles écrits librement", () => {
  it("chaque plat du menu, écrit exactement, donne ce plat et aucun autre", () => {
    for (const nom of catalogue.map((c) => c.nom))
      for (const t of [nom, nom.toUpperCase(), `1 ${nom.toLowerCase()}`, `Tu peux rajouter un ${nom} stp`, `encore un ${nom}`]) {
        expect(certains(t), t).toEqual([`1 ${nom}`]);
        expect(lire(t), t).toMatchObject({ doutes: [], reste: [] });
      }
  });

  it("Crispy Chicken : majuscules, quantités, formules de demande", () => {
    for (const t of ["1 crispy chicken", "un crispy chicken", "CRISPY CHICKEN", "Tu peux rajouter un crispy chicken", "tu peux rajouter un crispy chicken ?", "encore un Crispy Chicken svp", "crispychicken", "je voudrai un crispy chicken", "rajoute 1 crispy chicken stp", "j'ai oublier un crispy chicken", "Pardon, je voudrais aussi rajouter un crispy chicken.", "Finalement et aussi un crispy chicken", "Excuse-moi, du coup rajoute un crispy chicken pour mon fils"]) {
      expect(certains(t), t).toEqual(["1 Crispy Chicken"]);
      expect(demandeSimple(t, lire(t)), t).toBe(true);
    }
    for (const t of ["2 crispy chicken", "deux crispy chickens", "crispy chicken x2", "2x crispy chicken", "2 x crispy chicken"]) expect(certains(t), t).toEqual(["2 Crispy Chicken"]);
    expect(certains("1 crispy chicken, 2 frites et un cola zéro")).toEqual(["1 Crispy Chicken", "2 Frites", "1 Cola zéro"]);
    expect([certains("nuggets"), certains("2 nuggets x9"), certains("cola"), certains("cheeseburger")]).toEqual([["1 Nuggets x9"], ["2 Nuggets x9"], ["1 Cola"], ["1 Cheese Burger"]]);
  });

  it("faute ou nom incomplet : jamais certain, à confirmer", () => {
    for (const t of ["1 cripsy chiken", "un crispi chicken", "krispy chicken", "tu peux rajouter un crispy", "encore un crispy chiken"]) {
      expect(certains(t), t).toEqual([]);
      expect(doutes(t), t).toEqual(["1 Crispy Chicken"]);
      expect(demandeSimple(t, lire(t)), t).toBe(true);
    }
    expect(doutes("2 cripsy chiken")).toEqual(["2 Crispy Chicken"]);
    expect(doutes("un double cheese burger")).toEqual(["1 Double Cheese", "1 Cheese Burger"]);
    expect(doutes("rajoute un cheese")).toEqual(["1 Cheese Burger", "1 Double Cheese"]);
  });

  it("autre chose qu'un ajout : laissé à l'IA", () => {
    for (const t of ["retire le crispy chicken", "c'est quoi le crispy chicken ?", "crispy chicken sans sauce", "remplace le cola par un crispy chicken", "il y a du gluten dans le crispy chicken", "un kebab", "crispy chicken ?", "non pas le crispy chicken", "rajoute un crispy chicken bien cuit"]) expect(demandeSimple(t, lire(t)), t).toBe(false);
  });

  it("« un article » n'est pas un plat : le menu s'ouvre", () => {
    for (const t of ["Je voudrai rajouter un article", "je voudrais rajouté 1 article", "JE VEUX RAJOUTER UN PLAT", "tu peux rajouter quelque chose ?", "je voudrait ajouter encore un article svp", "rajouter des articles"]) {
      expect(demandeAjout(t), t).toBe(true);
      expect(motsHorsDemande(t), t).toEqual([]);
    }
  });

  it("référence de l'IA : corrigée, refusée ou à confirmer, jamais un autre plat", () => {
    const c = (nom: string, t: string, echanges: string[] = [], cat = catalogue) => controlerArticle({ id: nom, nom, quantite: 1 }, t, cat, { echanges, connus: (m) => ["l", "taille", "sans", "glacons"].includes(m) });
    expect(c("Double Cheese", "1 crispy chicken", ["1 × Double Cheese"])).toMatchObject({ remplacer: { id: "Crispy Chicken" } });
    expect(c("Double Cheese", "un cripsy chiken")).toMatchObject({ confirmer: [{ id: "Crispy Chicken" }] });
    expect(c("Double Cheese", "un kebab", ["1 × Double Cheese, 1 × Cola"])).toMatchObject({ confirmer: [{ id: "Double Cheese" }] });
    expect(c("Crispy Chicken", "1 crispy chicken bien cuit")).toEqual({ ok: true });
    expect(c("Cola", "en taille L sans glaçons", ["Quelle taille pour ton Cola ?"])).toEqual({ ok: true });
    expect(c("Brownie", "oui et un crispy chicken", ["Un Brownie avec ça ?"])).toEqual({ ok: true });
    // En rupture : jamais le Cola à la place du Cola zéro.
    expect(c("Cola", "un cola zéro", [], catalogue.map((x) => (x.nom === "Cola zéro" ? { ...x, indisponible: true } : x)))).toEqual({ indisponible: "Cola zéro" });
  });

  it("« oui » à « Tu veux dire … ? »", () => {
    expect(articleAConfirmer("Tu veux dire 2 × Crispy Chicken ?\n\n[Oui, l'ajouter] [Voir le menu]", catalogue)).toMatchObject({ id: "Crispy Chicken", quantite: 2 });
    expect(articleAConfirmer("Tu veux autre chose ?", catalogue)).toBeNull();
  });
});
