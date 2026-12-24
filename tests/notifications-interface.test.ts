import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  afficherMessage,
  annulerSuppression,
  DUREES,
  envoyerSuppressionsEnAttente,
  lireCompteurSucces,
  lireMasques,
  lireNotifications,
  masquerElement,
  demasquerElement,
  MAX_NOTIFICATIONS,
  messageErreur,
  notifier,
  reinitialiserNotifications,
  secoursDashboard,
  suppressionsEnAttente,
  supprimerAvecAnnulation,
  texteSucces,
} from "@/lib/interface/notifications";

beforeEach(() => {
  vi.useFakeTimers();
  reinitialiserNotifications();
});
afterEach(() => {
  reinitialiserNotifications();
  vi.useRealTimers();
});

describe("notifications éphémères", () => {
  it("durées : 4 s pour un succès, plus longtemps pour une erreur", () => {
    notifier.succes("Horaires enregistrés");
    notifier.erreur("Le serveur refuse.");
    const [succes, erreur] = lireNotifications();
    expect(succes.duree).toBe(DUREES.succes);
    expect(succes.duree).toBe(4000);
    expect(erreur.duree).toBeGreaterThan(succes.duree);
  });

  it("un message long reste le temps d'être lu, 12 s au plus", () => {
    notifier.info("x".repeat(150));
    expect(lireNotifications()[0].duree).toBe(9000);
    notifier.info("y".repeat(1000));
    expect(lireNotifications()[1].duree).toBe(12000);
  });

  it("succès : court, sans point final", () => {
    expect(texteSucces(" Profil enregistré. ")).toBe("Profil enregistré");
    notifier.succes("Plat enregistré.");
    expect(lireNotifications()[0].message).toBe("Plat enregistré");
  });

  it("même message affiché deux fois : une seule notification", () => {
    notifier.succes("Plat enregistré");
    notifier.succes("Plat enregistré");
    expect(lireNotifications()).toHaveLength(1);
  });

  it(`${MAX_NOTIFICATIONS} notifications au plus, la plus ancienne part`, () => {
    for (const m of ["A", "B", "C", "D"]) notifier.info(m);
    expect(lireNotifications().map((n) => n.message)).toEqual(["B", "C", "D"]);
  });

  it("chaque succès fait avancer le compteur (✓ Enregistré sur le bouton)", () => {
    const avant = lireCompteurSucces();
    notifier.succes("Un");
    notifier.erreur("Deux");
    expect(lireCompteurSucces()).toBe(avant + 1);
  });

  it("afficherMessage : erreur, info, succès ; null ne fait rien", () => {
    afficherMessage(null);
    afficherMessage({ ok: false, texte: "Refusé" });
    afficherMessage({ type: "info", texte: "À savoir" });
    afficherMessage({ ok: true, texte: "Fait." });
    expect(lireNotifications().map((n) => [n.type, n.message])).toEqual([
      ["erreur", "Refusé"],
      ["info", "À savoir"],
      ["succes", "Fait"],
    ]);
  });

  it("erreur sans texte du serveur : message générique utile", () => {
    expect(messageErreur(undefined)).toMatch(/Réessayez/);
    expect(messageErreur("Nom obligatoire.")).toBe("Nom obligatoire.");
  });
});

describe("suppressions annulables", () => {
  it("l'élément disparaît tout de suite, l'action part au bout de 6 s", async () => {
    const masquer = vi.fn();
    const executer = vi.fn().mockResolvedValue({ ok: true });
    const apres = vi.fn();
    supprimerAvecAnnulation({ message: "Plat supprimé", masquer, executer, apres });
    expect(masquer).toHaveBeenCalledOnce();
    const n = lireNotifications()[0];
    expect(n.action?.libelle).toBe("Annuler");
    expect(n.compteARebours).toBe(true);
    expect(n.duree).toBe(6000);
    await vi.advanceTimersByTimeAsync(5999);
    expect(executer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(executer).toHaveBeenCalledOnce();
    expect(apres).toHaveBeenCalledOnce();
    expect(suppressionsEnAttente()).toBe(0);
  });

  it("« Annuler » : rien n'est envoyé au serveur, l'élément revient", async () => {
    const restaurer = vi.fn();
    const executer = vi.fn().mockResolvedValue({ ok: true });
    supprimerAvecAnnulation({ message: "Plat supprimé", restaurer, executer });
    lireNotifications()[0].action!.executer();
    await vi.advanceTimersByTimeAsync(10000);
    expect(executer).not.toHaveBeenCalled();
    expect(restaurer).toHaveBeenCalledOnce();
    expect(lireNotifications().map((n) => n.message)).toEqual(["Suppression annulée"]);
  });

  it("refus du serveur : l'élément est remis et l'erreur affichée", async () => {
    const restaurer = vi.fn();
    const id = supprimerAvecAnnulation({ message: "Modèle supprimé", restaurer, executer: async () => ({ ok: false, error: "Modèle utilisé par une campagne." }) });
    await vi.advanceTimersByTimeAsync(6000);
    expect(restaurer).toHaveBeenCalledOnce();
    expect(lireNotifications().at(-1)).toMatchObject({ type: "erreur", message: "Modèle utilisé par une campagne." });
    expect(annulerSuppression(id)).toBe(false);
  });

  it("page fermée avant la fin du délai : envoi de secours immédiat", async () => {
    const executer = vi.fn().mockResolvedValue({ ok: true });
    supprimerAvecAnnulation({ message: "Table supprimée", executer, envoiDeSecours: secoursDashboard("restaurant.table.supprimer", { id: "t1" }) });
    const envoyer = vi.fn();
    envoyerSuppressionsEnAttente(envoyer);
    expect(envoyer).toHaveBeenCalledWith("/api/dashboard/write", JSON.stringify({ action: "restaurant.table.supprimer", id: "t1" }));
    await vi.advanceTimersByTimeAsync(10000);
    expect(executer).not.toHaveBeenCalled();
    expect(suppressionsEnAttente()).toBe(0);
  });

  it("éléments masqués : partagés entre les pages pendant le délai", () => {
    masquerElement("p1");
    expect(lireMasques().has("p1")).toBe(true);
    demasquerElement("p1");
    expect(lireMasques().has("p1")).toBe(false);
  });
});
