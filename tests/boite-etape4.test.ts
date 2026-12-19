import { describe, expect, it } from "vitest";
import {
  canalBoite,
  canauxConnectes,
  etatAssistant,
  lireFiltres,
  nonLusParCanal,
  PAS_CONVERSATIONS,
  MAX_CONVERSATIONS,
} from "@/lib/canaux/boite";
import {
  commandeEnCours,
  filtrerReponses,
  insererReponse,
  normaliserRaccourci,
  validerReponseRapide,
} from "@/lib/boite/reponses-rapides-commun";
import { contactDansSegment, type FicheSegment } from "@/lib/campagnes/segments-commun";

describe("boîte de réception : filtres, canaux et vues", () => {
  it("lit les vues et reste compatible avec les anciens paramètres", () => {
    expect(lireFiltres({}).vue).toBe("toutes");
    expect(lireFiltres({ vue: "humain" }).vue).toBe("humain");
    expect(lireFiltres({ pause: "1" }).vue).toBe("humain");
    expect(lireFiltres({ nonlus: "1" }).vue).toBe("nonlues");
    expect(lireFiltres({ statut: "resolu" }).vue).toBe("traitees");
    expect(lireFiltres({ vue: "inconnue" }).vue).toBe("toutes");
  });

  it("borne le nombre de conversations chargées", () => {
    expect(lireFiltres({}).nombre).toBe(PAS_CONVERSATIONS);
    expect(lireFiltres({ n: "100" }).nombre).toBe(100);
    expect(lireFiltres({ n: "3" }).nombre).toBe(PAS_CONVERSATIONS);
    expect(lireFiltres({ n: "99999" }).nombre).toBe(MAX_CONVERSATIONS);
    expect(lireFiltres({ n: "abc" }).nombre).toBe(PAS_CONVERSATIONS);
  });

  it("comprend l'ancien canal « facebook » comme les commentaires", () => {
    expect(lireFiltres({ canal: "facebook" }).canal).toBe("commentaires");
    expect(lireFiltres({ canal: "messenger" }).canal).toBe("messenger");
    expect(lireFiltres({ canal: "tiktok" }).canal).toBe("");
  });

  it("range chaque conversation dans un canal du sous-menu", () => {
    expect(canalBoite("whatsapp", null)).toBe("whatsapp");
    expect(canalBoite("messenger", null)).toBe("messenger");
    expect(canalBoite("instagram", null)).toBe("instagram");
    expect(canalBoite("instagram", "pub1")).toBe("commentaires");
    expect(canalBoite("facebook", "pub1")).toBe("commentaires");
  });

  it("n'affiche que les canaux connectés", () => {
    expect(canauxConnectes([{ canal: "whatsapp" }])).toEqual(["whatsapp"]);
    expect(canauxConnectes([{ canal: "facebook" }])).toEqual(["messenger", "commentaires"]);
    expect(canauxConnectes([{ canal: "instagram" }, { canal: "whatsapp" }])).toEqual(["whatsapp", "instagram", "commentaires"]);
    expect(canauxConnectes([])).toEqual([]);
  });

  it("compte les non lus par canal", () => {
    const n = nonLusParCanal([
      { canal: "whatsapp", publication_id: null, non_lus: 2 },
      { canal: "instagram", publication_id: null, non_lus: 1 },
      { canal: "instagram", publication_id: "p", non_lus: 3 },
      { canal: "facebook", publication_id: "p", non_lus: 0 },
    ]);
    expect(n).toEqual({ tous: 6, whatsapp: 2, messenger: 0, instagram: 1, commentaires: 3 });
  });

  it("donne l'état de l'assistant", () => {
    expect(etatAssistant({ ia_active: true, ia_pause_raison: null, statut: "ouvert" })).toBe("active");
    expect(etatAssistant({ ia_active: false, ia_pause_raison: "transfert_outil", statut: "ouvert" })).toBe("transferee");
    expect(etatAssistant({ ia_active: false, ia_pause_raison: "echo_humain", statut: "ouvert" })).toBe("pause");
  });
});

describe("réponses rapides", () => {
  it("normalise et valide le raccourci", () => {
    expect(normaliserRaccourci("/Horaires d'été")).toBe("horaires-d-ete");
    expect(validerReponseRapide({ raccourci: "horaires", contenu: " Ouvert de 9 h à 19 h. " })).toEqual({
      ok: true,
      raccourci: "horaires",
      contenu: "Ouvert de 9 h à 19 h.",
    });
    expect(validerReponseRapide({ raccourci: "", contenu: "x" }).ok).toBe(false);
    expect(validerReponseRapide({ raccourci: "ok", contenu: "   " }).ok).toBe(false);
    expect(validerReponseRapide({ raccourci: "ok", contenu: "a".repeat(2001) }).ok).toBe(false);
  });

  it("repère la commande « / » juste avant le curseur", () => {
    expect(commandeEnCours("/hor", 4)).toEqual({ debut: 0, terme: "hor" });
    expect(commandeEnCours("Bonjour /adr", 12)).toEqual({ debut: 8, terme: "adr" });
    expect(commandeEnCours("Bonjour /", 9)).toEqual({ debut: 8, terme: "" });
    // Une URL ou une date ne déclenche pas le menu.
    expect(commandeEnCours("voir https://a.sn/x", 19)).toBeNull();
    expect(commandeEnCours("le 12/05", 8)).toBeNull();
  });

  it("insère la réponse à la place de la commande ou au curseur", () => {
    const texte = "Bonjour /hor merci";
    const cmd = commandeEnCours(texte, 12);
    expect(insererReponse(texte, cmd, 12, "Ouvert 9 h-19 h.")).toEqual({ texte: "Bonjour Ouvert 9 h-19 h. merci", curseur: 24 });
    expect(insererReponse("Bonjour", null, 7, "Merci")).toEqual({ texte: "Bonjour Merci", curseur: 13 });
    expect(insererReponse("", null, 0, "Merci")).toEqual({ texte: "Merci", curseur: 5 });
  });

  it("filtre par raccourci puis par texte", () => {
    const liste = [
      { id: "1", raccourci: "adresse", contenu: "Rue 10, Dakar" },
      { id: "2", raccourci: "horaires", contenu: "9 h à 19 h" },
      { id: "3", raccourci: "livraison", contenu: "Livraison à Dakar en 24 h" },
    ];
    expect(filtrerReponses(liste, "").map((r) => r.id)).toEqual(["1", "2", "3"]);
    expect(filtrerReponses(liste, "hor").map((r) => r.id)).toEqual(["2"]);
    expect(filtrerReponses(liste, "dakar").map((r) => r.id)).toEqual(["1", "3"]);
  });
});

describe("segments du panneau du contact", () => {
  const fiche: FicheSegment = {
    telephone: "+221770000000",
    consentement_marketing: "oui",
    statut: "client",
    canal_origine: null,
    importe: false,
    nom: "Awa Ndiaye",
    email: null,
    derniere_interaction: "2026-12-18T10:00:00Z",
  };
  const maintenant = new Date("2026-12-19T10:00:00Z");

  it("applique les mêmes règles que la sélection des campagnes", () => {
    expect(contactDansSegment(fiche, { consentement: ["oui"] }, [], maintenant)).toBe(true);
    expect(contactDansSegment(fiche, { consentement: ["non"] }, [], maintenant)).toBe(false);
    expect(contactDansSegment(fiche, { canaux: ["whatsapp"] }, [], maintenant)).toBe(true);
    expect(contactDansSegment(fiche, { avecEmail: true }, [], maintenant)).toBe(false);
    expect(contactDansSegment(fiche, { etiquettes: ["vip"] }, ["vip"], maintenant)).toBe(true);
    expect(contactDansSegment(fiche, { dernierMessage: { mode: "moins_de", jours: 7 } }, [], maintenant)).toBe(true);
    expect(contactDansSegment(fiche, { dernierMessage: { mode: "plus_de", jours: 7 } }, [], maintenant)).toBe(false);
  });
});
