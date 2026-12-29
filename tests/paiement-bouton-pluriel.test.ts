import { describe, expect, it } from "vitest";
import { definitionContenu, libelleBoutonPayer, texteAvecChoix, texteConserve, type Interactif } from "@/lib/restaurant/interactifs";
import { nombreEt } from "@/lib/pluriel";

// Test réel du 29/12 (#001) : lien de paiement en bouton « Payer 21,70 € »,
// adresse brute seulement en repli ; accord du pluriel après un nombre.
describe("bouton de paiement", () => {
  const cta: Interactif = { type: "cta", bouton: libelleBoutonPayer("21,70 €"), chemin: "pai-1", url: "https://app.akilai.sn/api/restaurant/payer/pai-1" };

  it("libellé avec le montant, 20 caractères au plus", () => {
    expect(libelleBoutonPayer("21,70 €")).toBe("Payer 21,70 €");
    expect(libelleBoutonPayer("12 500 F CFA")).toBe("Payer 12 500 F CFA");
    expect(libelleBoutonPayer("1 234 567 890 F CFA")).toBe("Payer");
    expect(libelleBoutonPayer(null)).toBe("Payer");
  });

  it("contenu call-to-action : bouton URL « Payer 21,70 € » vers l'adresse AkilAI", () => {
    expect(definitionContenu(cta)).toEqual({ "twilio/call-to-action": { body: "{{1}}", actions: [{ type: "URL", title: "Payer 21,70 €", url: "https://app.akilai.sn/api/restaurant/payer/{{2}}" }] } });
  });

  it("texte gardé dans la conversation sans adresse brute ; repli avec l'adresse", () => {
    const corps = "Ta commande #001 est enregistrée. Je la lance en cuisine dès que tu l'as payée.";
    expect(texteConserve(corps, cta)).toBe(`${corps}\n\n[Payer 21,70 €]`);
    expect(texteConserve(corps, cta)).not.toContain("https://");
    expect(texteAvecChoix(corps, cta)).toBe(`${corps}\n\nhttps://app.akilai.sn/api/restaurant/payer/pai-1`);
  });
});

describe("accord du pluriel", () => {
  it("1 plat, 3 plats, 0 plat", () => {
    expect(nombreEt(1, "plat")).toBe("1 plat");
    expect(nombreEt(3, "plat")).toBe("3 plats");
    expect(nombreEt(0, "plat")).toBe("0 plat");
    expect(nombreEt(2, "travail", "travaux")).toBe("2 travaux");
  });

  it("aucun « N plat » écrit sans accord dans les textes envoyés au client", async () => {
    const { readFileSync } = await import("node:fs");
    const fichiers = ["src/lib/assistant/outils-restaurant.ts", "src/lib/restaurant/flows/flow-commun.ts", "src/lib/restaurant/flows/flow-v3.ts", "src/lib/restaurant/interactifs.ts"];
    for (const f of fichiers) {
      const lignes = readFileSync(f, "utf8").split("\n").filter((l) => /\.length\} (plat|produit|formule|commande|article)\b/.test(l));
      expect(lignes, f).toEqual([]);
    }
  });
});
