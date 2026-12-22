import { describe, expect, it } from "vitest";
import { etatOuverture, libelleProchaineOuverture, phraseTransfertFerme, validerFermeture, validerPlages, HORAIRES_PAR_DEFAUT, type Horaires } from "@/lib/horaires/horaires-commun";
import { coordonneesDepuisLien, lienMapsDepuis, lienMapsValide, validerAdresse } from "@/lib/localisation/adresses-commun";
import { adresseSiteValide, decouperTexte, liensInternes, texteDepuisHtml, tranchesIndexation, validerEtiquettes } from "@/lib/connaissances/connaissances-commun";
import { ipPrivee } from "@/lib/connaissances/connaissances";
import { csvDemandes, formulaireDepuisMetier, messageConfirmation, validerFormulaire, validerValeur, type ChampFormulaire } from "@/lib/demandes/demandes-commun";
import { executerOutilModule, piecesVides, type ContexteModule } from "@/lib/assistant/outils-module";
import { outilsModuleDuMetier } from "@/lib/metiers/metiers";
import type { SupabaseClient } from "@supabase/supabase-js";

const horaires: Horaires = { ...HORAIRES_PAR_DEFAUT, actif: true };

describe("horaires d'ouverture", () => {
  it("valide les plages (format, ordre, chevauchement)", () => {
    expect(validerPlages({ "1": [{ debut: "08:00", fin: "12:00" }, { debut: "14:00", fin: "18:00" }] })).toMatchObject({ "1": expect.any(Array) });
    expect(typeof validerPlages({ "1": [{ debut: "12:00", fin: "08:00" }] })).toBe("string");
    expect(typeof validerPlages({ "1": [{ debut: "08:00", fin: "12:00" }, { debut: "11:00", fin: "13:00" }] })).toBe("string");
    expect(typeof validerPlages({ "1": [{ debut: "8h", fin: "12:00" }] })).toBe("string");
  });

  it("calcule l'ouverture dans le fuseau de l'entreprise", () => {
    // Lundi 21 décembre 2026, 10 h à Dakar (UTC+0).
    expect(etatOuverture(horaires, [], new Date("2026-12-21T10:00:00Z"), "Africa/Dakar").ouvert).toBe(true);
    // 8 h 30 UTC = 9 h 30 à Paris : ouvert ; 7 h 30 UTC = 8 h 30 à Paris.
    expect(etatOuverture(horaires, [], new Date("2026-12-21T06:30:00Z"), "Europe/Paris").ouvert).toBe(false);
    expect(etatOuverture(horaires, [], new Date("2026-12-21T07:30:00Z"), "Europe/Paris").ouvert).toBe(true);
  });

  it("horaires désactivés : toujours ouvert", () => {
    expect(etatOuverture({ ...horaires, actif: false }, [], new Date("2026-12-20T03:00:00Z"), "Africa/Dakar").ouvert).toBe(true);
  });

  it("jour férié : fermé, prochaine ouverture le lendemain", () => {
    const etat = etatOuverture(horaires, [{ type: "ferie", date_debut: "2026-12-25", date_fin: "2026-12-25", motif: "Noël" }], new Date("2026-12-25T10:00:00Z"), "Africa/Dakar");
    expect(etat.ouvert).toBe(false);
    expect(etat.fermeture?.motif).toBe("Noël");
    expect(etat.prochaine).toEqual({ date: "2026-12-26", heure: "09:00" });
  });

  it("libellé de réouverture et phrase de transfert", () => {
    const maintenant = new Date("2026-12-21T19:00:00Z");
    const etat = etatOuverture(horaires, [], maintenant, "Africa/Dakar");
    const libelle = libelleProchaineOuverture(etat.prochaine, maintenant, "Africa/Dakar");
    expect(libelle).toBe("demain à 08 h");
    expect(phraseTransfertFerme(libelle)).toContain("demain à 08 h");
  });

  it("valide une fermeture", () => {
    expect(typeof validerFermeture({ type: "exceptionnelle", date_debut: "2026-12-30", date_fin: "2026-12-28" })).toBe("string");
    expect(validerFermeture({ type: "exceptionnelle", date_debut: "2026-12-28", date_fin: "2026-12-30", motif: "Inventaire" })).toMatchObject({ motif: "Inventaire" });
  });
});

describe("adresses", () => {
  it("génère un lien Google Maps sans API payante", () => {
    expect(lienMapsDepuis("12 avenue Senghor, Dakar")).toBe("https://www.google.com/maps/search/?api=1&query=12%20avenue%20Senghor%2C%20Dakar");
    expect(lienMapsDepuis("x", 14.69, -17.44)).toContain("query=14.69%2C-17.44");
  });
  it("accepte seulement les liens Google Maps en https", () => {
    expect(lienMapsValide("https://maps.app.goo.gl/abc")).toBe(true);
    expect(lienMapsValide("https://www.google.com/maps/place/x")).toBe(true);
    expect(lienMapsValide("http://maps.app.goo.gl/abc")).toBe(false);
    expect(lienMapsValide("https://exemple.com/maps")).toBe(false);
  });
  it("lit les coordonnées d'un lien collé", () => {
    expect(coordonneesDepuisLien("https://www.google.com/maps/place/X/@14.6928,-17.4467,17z")).toEqual({ latitude: 14.6928, longitude: -17.4467 });
    const a = validerAdresse({ nom: "Siège", adresse: "Plateau", lien_maps: "https://www.google.com/maps/@14.6928,-17.4467,17z" });
    expect(a).toMatchObject({ latitude: 14.6928, longitude: -17.4467 });
  });
  it("refuse une seule coordonnée", () => {
    expect(typeof validerAdresse({ nom: "A", adresse: "B", latitude: "14.6" })).toBe("string");
  });
});

describe("base de connaissances", () => {
  it("découpe un texte long en passages qui se chevauchent", () => {
    const texte = Array.from({ length: 60 }, (_, i) => `Phrase numéro ${i} qui parle des tarifs de livraison.`).join(" ");
    const morceaux = decouperTexte(texte, 400, 80);
    expect(morceaux.length).toBeGreaterThan(3);
    expect(morceaux.every((m) => m.length <= 480)).toBe(true);
  });
  it("compte les tranches d'indexation", () => {
    expect(tranchesIndexation(1)).toBe(1);
    expect(tranchesIndexation(20_000)).toBe(1);
    expect(tranchesIndexation(20_001)).toBe(2);
  });
  it("extrait le texte visible d'une page", () => {
    const r = texteDepuisHtml("<html><head><title>Accueil</title><script>alert(1)</script></head><body><nav>Menu</nav><p>Livraison &amp; retrait</p></body></html>");
    expect(r.titre).toBe("Accueil");
    expect(r.texte).toContain("Livraison & retrait");
    expect(r.texte).not.toContain("alert");
  });
  it("ne garde que les liens internes", () => {
    const liens = liensInternes('<a href="/tarifs">T</a><a href="https://autre.com/x">X</a><a href="/doc.pdf">P</a>', new URL("https://exemple.sn/"));
    expect(liens).toContain("https://exemple.sn/tarifs");
    expect(liens.some((l) => l.includes("autre.com"))).toBe(false);
  });
  it("refuse les adresses de site locales", () => {
    expect(adresseSiteValide("exemple.sn")?.href).toBe("https://exemple.sn/");
    expect(adresseSiteValide("http://localhost:3000")).toBeNull();
    expect(adresseSiteValide("file:///etc/passwd")).toBeNull();
  });
  it("reconnaît les IP privées (protection SSRF)", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1"]) expect(ipPrivee(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "2606:4700::1111"]) expect(ipPrivee(ip)).toBe(false);
  });
  it("limite les étiquettes", () => {
    expect(validerEtiquettes(["a", " b ", "a"])).toEqual(["a", "b"]);
    expect(validerEtiquettes(Array.from({ length: 11 }, (_, i) => `e${i}`))).toBeNull();
  });
});

describe("demandes qualifiées", () => {
  const champ = (c: Partial<ChampFormulaire>): ChampFormulaire => ({ cle: "x", libelle: "X", type: "texte", obligatoire: true, consigne: "", choix: [], ...c });
  it("valide les valeurs par type", () => {
    expect(validerValeur(champ({ type: "email" }), "A@B.SN")).toEqual({ valeur: "a@b.sn" });
    expect(validerValeur(champ({ type: "email" }), "pas-un-mail")).toHaveProperty("erreur");
    expect(validerValeur(champ({ type: "nombre" }), "150 000")).toEqual({ valeur: "150 000" });
    expect(validerValeur(champ({ type: "choix", choix: ["Urgent", "Ce mois-ci"] }), "urgent")).toEqual({ valeur: "Urgent" });
    expect(validerValeur(champ({}), "")).toHaveProperty("erreur");
  });
  it("valide le formulaire et crée les clés", () => {
    const f = validerFormulaire({ nom: "Devis", champs: [{ libelle: "Adresse du chantier", type: "adresse", obligatoire: true }, { libelle: "Délai", type: "choix", choix: ["Urgent", "Ce mois-ci"] }] });
    expect(typeof f).not.toBe("string");
    if (typeof f !== "string") expect(f.champs[0].cle).toBe("adresse_du_chantier");
    expect(typeof validerFormulaire({ nom: "Devis", champs: [{ libelle: "Délai", type: "choix", choix: ["Seul"] }] })).toBe("string");
  });
  it("modèle de départ selon le métier", () => {
    const f = formulaireDepuisMetier("artisanat_btp");
    expect(f.champs.map((c) => c.type)).toContain("photo");
    expect(formulaireDepuisMetier(null).champs.length).toBeGreaterThan(0);
  });
  it("message de confirmation avec la référence", () => {
    expect(messageConfirmation(null, "A1B2C3")).toContain("A1B2C3");
    expect(messageConfirmation({ message_confirmation: "Merci ! Réf. {reference}" }, "XYZ")).toBe("Merci ! Réf. XYZ");
  });
  it("export CSV neutralisé contre les formules", () => {
    const csv = csvDemandes(
      [{ reference: "A1", created_at: "2026-12-21T10:00:00Z", statut: "nouvelle", contact: "=HYPERLINK()", canal: "whatsapp", resume: "Toiture", valeurs: [{ cle: "b", libelle: "Budget", type: "nombre", valeur: "500000" }], notes: null }],
      (d) => d.slice(0, 10)
    );
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv).toContain("Budget");
    expect(csv).toContain("'=HYPERLINK()");
  });
});

describe("outils de l'assistant", () => {
  const contexte = (partiel: Partial<ContexteModule> = {}): ContexteModule => ({
    outils: { connaissances: true, photos: true, localisation: true, demandes: true },
    photos: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, titre: `Photo ${i}`, description: "d", etiquettes: [], chemin: `g/photos/p${i}.jpg` })),
    adresses: [
      { id: "a1", nom: "Siège", adresse: "Plateau", lien_maps: "https://www.google.com/maps/search/?api=1&query=Plateau", latitude: null, longitude: null, position: 0 },
      { id: "a2", nom: "Boutique", adresse: "Almadies", lien_maps: "https://www.google.com/maps/search/?api=1&query=Almadies", latitude: 14.7, longitude: -17.5, position: 1 },
    ],
    formulaire: { nom: "Devis", champs: [{ cle: "travaux", libelle: "Travaux", type: "texte", obligatoire: true, consigne: "", choix: [] }], message_confirmation: null, decrire_photos: false },
    fermeture: null,
    conversationId: "c1",
    automatisationId: "auto1",
    canal: "whatsapp",
    contactNom: null,
    ...partiel,
  });
  const base = (module: ContexteModule) => ({ supabase: {} as SupabaseClient, gestionnaireId: "g1", contactId: "k1", module, pieces: piecesVides(), maintenant: new Date() });

  it("envoyer_photo : 3 photos au plus par réponse", async () => {
    const ctx = base(contexte());
    const r = JSON.parse(await executerOutilModule("envoyer_photo", JSON.stringify({ photos: ["P1", "P2", "P3", "P4", "P5"] }), ctx));
    expect(r.succes).toBe(true);
    expect(ctx.pieces.photos).toHaveLength(3);
  });

  it("envoyer_localisation : demande laquelle s'il y a plusieurs adresses", async () => {
    const ctx = base(contexte());
    const r = JSON.parse(await executerOutilModule("envoyer_localisation", "{}", ctx));
    expect(r.succes).toBe(false);
    expect(r.erreur).toContain("Boutique");
    await executerOutilModule("envoyer_localisation", JSON.stringify({ adresse: "A2" }), ctx);
    expect(ctx.pieces.localisation?.nom).toBe("Boutique");
  });

  it("enregistrer_demande : exige la confirmation du contact", async () => {
    let appels = 0;
    const ctx = { ...base(contexte()), deps: { enregistrer: async () => (appels++, { ok: true as const, id: "d1", reference: "ABC123", photos: 0 }) } };
    const refus = JSON.parse(await executerOutilModule("enregistrer_demande", JSON.stringify({ valeurs: { travaux: "Toiture" } }), ctx));
    expect(refus.succes).toBe(false);
    expect(appels).toBe(0);
    const ok = JSON.parse(await executerOutilModule("enregistrer_demande", JSON.stringify({ valeurs: { travaux: "Toiture" }, confirmation_contact: true }), ctx));
    expect(ok.reference).toBe("ABC123");
    // Un seul enregistrement par réponse.
    await executerOutilModule("enregistrer_demande", JSON.stringify({ valeurs: { travaux: "Toiture" }, confirmation_contact: true }), ctx);
    expect(appels).toBe(1);
  });

  it("rechercher_connaissances : aucun passage → consigne de ne pas inventer", async () => {
    const ctx = { ...base(contexte()), deps: { rechercher: async () => ({ passages: [], credits: 0 }) } };
    const r = JSON.parse(await executerOutilModule("rechercher_connaissances", JSON.stringify({ question: "prix ?" }), ctx as never));
    expect(r.consigne).toContain("sans inventer");
  });

  it("outil désactivé : refusé", async () => {
    const ctx = base(contexte({ outils: { connaissances: false, photos: false, localisation: false, demandes: false } }));
    for (const nom of ["rechercher_connaissances", "envoyer_photo", "envoyer_localisation", "enregistrer_demande"]) {
      expect(JSON.parse(await executerOutilModule(nom, "{}", ctx)).succes).toBe(false);
    }
  });

  it("les modèles de métier activent les outils selon le métier", () => {
    expect(outilsModuleDuMetier("restauration")).toMatchObject({ outil_connaissances_actif: true, outil_photos_actif: true, outil_localisation_actif: true, outil_demandes_actif: true });
    expect(outilsModuleDuMetier("sante").outil_demandes_actif).toBe(false);
  });
});
