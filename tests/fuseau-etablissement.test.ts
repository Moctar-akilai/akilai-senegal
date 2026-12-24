import { describe, expect, it } from "vitest";
import { chercherFuseaux, decalageFuseau, estFuseauIana, fuseauPropose, heureDansFuseau, listeFuseaux } from "@/lib/fuseaux-iana";
import { localVersUtc, utcVersLocal } from "@/lib/fuseau";
import { etatCommande, validerEtablissement, HORAIRES_COMMANDE_DEFAUT } from "@/lib/restaurant/menu-commun";
import { libelleCreneau, libelleHeureSuivi, messageSuivi } from "@/lib/restaurant/commandes-commun";
import { isoAvecDecalage } from "@/lib/restaurant/hubrise/hubrise-commun";
import { fuseauCommun, fuseauConversation, lireFuseauEtablissement } from "@/lib/restaurant/fuseau-etablissement";
import { BaseMemoire } from "./base-memoire";

const G = "11111111-1111-4111-8111-111111111111";
const E = "22222222-2222-4222-8222-222222222222";
const TOULOUSE = "Europe/Paris";
const min = (n: number) => n * 60_000;

describe("Fuseaux IANA (migration 066)", () => {
  it("liste complète, validation et recherche par ville ou pays", () => {
    const liste = listeFuseaux();
    expect(liste.length).toBeGreaterThan(300);
    expect(liste).toContain("Europe/Paris");
    expect(estFuseauIana("Europe/Paris")).toBe(true);
    expect(estFuseauIana("America/Argentina/Buenos_Aires")).toBe(true);
    expect(estFuseauIana("Europe/Toulouse")).toBe(false);
    expect(estFuseauIana("'; drop table")).toBe(false);
    expect(chercherFuseaux("dakar")).toEqual(["Africa/Dakar"]);
    expect(chercherFuseaux("Côte d'Ivoire")).toContain("Africa/Abidjan");
    expect(chercherFuseaux("france")).toContain("Europe/Paris");
    expect(chercherFuseaux("buenos aires").some((f) => f.endsWith("Buenos_Aires"))).toBe(true);
  });

  it("heure actuelle et décalage suivent l'heure d'été", () => {
    const hiver = new Date("2026-01-15T12:00:00Z");
    const ete = new Date("2026-07-15T12:00:00Z");
    expect(heureDansFuseau(TOULOUSE, hiver)).toBe("13:00");
    expect(heureDansFuseau(TOULOUSE, ete)).toBe("14:00");
    expect(decalageFuseau(TOULOUSE, hiver)).toBe("UTC+1");
    expect(decalageFuseau(TOULOUSE, ete)).toBe("UTC+2");
    expect(heureDansFuseau("Africa/Dakar", ete)).toBe("12:00");
  });

  it("fuseau proposé d'après le pays ou la position de l'adresse", () => {
    expect(fuseauPropose({ adresse: "12 rue d'Alsace-Lorraine, 31000 Toulouse", latitude: 43.6045, longitude: 1.444 })).toBe("Europe/Paris");
    expect(fuseauPropose({ adresse: "12 rue d'Alsace-Lorraine, 31000 Toulouse" })).toBe("Europe/Paris");
    expect(fuseauPropose({ adresse: "Avenue Cheikh Anta Diop, Dakar, Sénégal" })).toBe("Africa/Dakar");
    expect(fuseauPropose({ adresse: "Cocody, Abidjan, Côte d'Ivoire" })).toBe("Africa/Abidjan");
    expect(fuseauPropose({ adresse: "Rue Neuve, Bruxelles" })).toBe("Europe/Brussels");
    // Pays à plusieurs fuseaux : la position décide.
    expect(fuseauPropose({ adresse: "Saint-Denis", latitude: -20.88, longitude: 55.45 })).toBe("Indian/Reunion");
    expect(fuseauPropose({ adresse: "Lubumbashi", latitude: -11.66, longitude: 27.48 })).toBe("Africa/Lubumbashi");
    expect(fuseauPropose({ adresse: "Kinshasa", latitude: -4.32, longitude: 15.31 })).toBe("Africa/Kinshasa");
    expect(fuseauPropose({ adresse: "Montréal, Canada", latitude: 45.5, longitude: -73.57 })).toBe("America/Toronto");
    // Rien de connu : devise.
    expect(fuseauPropose({ adresse: "", devise: "EUR" })).toBe("Europe/Paris");
    expect(fuseauPropose({ adresse: null, devise: "XOF" })).toBe("Africa/Dakar");
  });

  it("validation de l'établissement : fuseau IANA seulement", () => {
    expect(validerEtablissement({ nom: "Toulouse", devise: "EUR", fuseau_horaire: "Europe/Paris" })).toMatchObject({ fuseau_horaire: "Europe/Paris" });
    expect(validerEtablissement({ nom: "Toulouse", devise: "EUR", fuseau_horaire: "Mars/Olympus" })).toMatch(/Fuseau horaire inconnu/);
    expect(validerEtablissement({ nom: "Toulouse", devise: "EUR" })).not.toHaveProperty("fuseau_horaire");
  });
});

describe("Lecture du fuseau de l'établissement", () => {
  it("fuseau de l'établissement, sinon celui du compte", async () => {
    const b = new BaseMemoire();
    b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar" });
    b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, fuseau_horaire: TOULOUSE, channel_account_id: "ca1", position: 0 });
    const s = b.client();
    expect(await lireFuseauEtablissement(s, G, E)).toBe(TOULOUSE);
    expect(await lireFuseauEtablissement(s, G, null)).toBe("Africa/Dakar");
    // Cloisonné par compte.
    expect(await lireFuseauEtablissement(s, "33333333-3333-4333-8333-333333333333", E)).toBe("Africa/Dakar");
    expect(await fuseauConversation(s, G, { canal: "whatsapp", channel_account_id: "ca1" }, "Africa/Dakar")).toBe(TOULOUSE);
    expect(await fuseauConversation(s, G, { canal: "whatsapp", channel_account_id: "autre" }, "Africa/Dakar")).toBe("Africa/Dakar");
    expect(await fuseauConversation(s, G, { canal: "instagram", channel_account_id: "ca1" }, "Africa/Dakar")).toBe("Africa/Dakar");
    expect(fuseauCommun([{ fuseau_horaire: TOULOUSE }, { fuseau_horaire: "Africa/Dakar" }], "UTC")).toBe(TOULOUSE);
    expect(fuseauCommun([], "Africa/Dakar")).toBe("Africa/Dakar");
  });
});

describe("Restaurant de Toulouse : heures dans son fuseau", () => {
  const etab = { horaires_mode: "specifiques" as const, horaires_commande: HORAIRES_COMMANDE_DEFAUT, debut_service_soir: "16:00" };

  it("horaires de commande : 18:45 à Toulouse est ouvert (17:45 à Dakar ne l'est pas)", () => {
    const instant = new Date("2026-01-15T17:45:00Z"); // jeudi
    expect(etatCommande(etab, null, [], instant, TOULOUSE)).toMatchObject({ ouvert: true, service: "soir", heure: "18:45" });
    expect(etatCommande(etab, null, [], instant, "Africa/Dakar").ouvert).toBe(false);
    // Été : 18:45 à Toulouse = 16:45 UTC.
    expect(etatCommande(etab, null, [], new Date("2026-07-16T16:45:00Z"), TOULOUSE)).toMatchObject({ ouvert: true, heure: "18:45" });
  });

  it("commande à 23:50 la veille du passage à l'heure d'été (nuit du 28 au 29 mars 2026)", () => {
    const passee = localVersUtc("2026-03-28", "23:50", TOULOUSE)!;
    expect(passee.toISOString()).toBe("2026-03-28T22:50:00.000Z"); // UTC+1
    // Prête 2 h 30 plus tard : 03:20 (et non 02:20), l'heure a avancé à 02:00.
    const prete = new Date(passee.getTime() + min(150));
    expect(utcVersLocal(prete, TOULOUSE)).toEqual({ date: "2026-03-29", heure: "03:20" });
    expect(libelleHeureSuivi(prete, passee, TOULOUSE)).toBe("03:20 cette nuit");
    // 35 min de préparation + 30 min de livraison : 00:55, avant le changement.
    const c = { numero: 6, mode: "livraison" as const, pret_estime_le: new Date(passee.getTime() + min(35)).toISOString(), temps_estime_minutes: 35, motif_refus: null };
    const texte = messageSuivi("acceptee", c, "Restaurant test", passee, TOULOUSE, { delaiLivraisonMinutes: 30 });
    expect(texte).toContain("00:55");
    expect(texte).not.toContain("23:55");
    // Créneau choisi « 01:30 » le 29 : 00:30 UTC ; « 03:30 » : 01:30 UTC (heure d'été).
    expect(localVersUtc("2026-03-29", "01:30", TOULOUSE)!.toISOString()).toBe("2026-03-29T00:30:00.000Z");
    expect(localVersUtc("2026-03-29", "03:30", TOULOUSE)!.toISOString()).toBe("2026-03-29T01:30:00.000Z");
    // HubRise : décalage du point de vente à chaque instant.
    expect(isoAvecDecalage(passee, TOULOUSE)).toBe("2026-03-28T23:50:00+01:00");
    expect(isoAvecDecalage(prete, TOULOUSE)).toBe("2026-03-29T03:20:00+02:00");
  });

  it("commande à 23:50 la veille du retour à l'heure d'hiver (nuit du 24 au 25 octobre 2026)", () => {
    const passee = localVersUtc("2026-10-24", "23:50", TOULOUSE)!;
    expect(passee.toISOString()).toBe("2026-10-24T21:50:00.000Z"); // UTC+2
    // 3 h puis 4 h plus tard : 02:50 deux fois (l'heure recule à 03:00).
    const a = new Date(passee.getTime() + min(180));
    const b = new Date(passee.getTime() + min(240));
    expect(libelleHeureSuivi(a, passee, TOULOUSE)).toBe("02:50 cette nuit");
    expect(libelleHeureSuivi(b, passee, TOULOUSE)).toBe("02:50 cette nuit");
    expect(isoAvecDecalage(a, TOULOUSE)).toBe("2026-10-25T02:50:00+02:00");
    expect(isoAvecDecalage(b, TOULOUSE)).toBe("2026-10-25T02:50:00+01:00");
    // Le lendemain midi : « demain ».
    expect(libelleCreneau(localVersUtc("2026-10-25", "12:30", TOULOUSE)!, passee, TOULOUSE)).toMatch(/12:30/);
    expect(libelleHeureSuivi(localVersUtc("2026-10-25", "12:30", TOULOUSE)!, passee, TOULOUSE)).toBe("12:30 demain");
  });

  it("même instant, deux établissements : heures annoncées différentes", () => {
    const maintenant = new Date("2026-12-23T22:00:00Z");
    const pret = new Date("2026-12-23T22:35:00Z");
    expect(libelleHeureSuivi(pret, maintenant, TOULOUSE)).toBe("23:35");
    expect(libelleHeureSuivi(pret, maintenant, "Africa/Dakar")).toBe("22:35");
  });
});

describe("Fuseau du compte (migration 067)", () => {
  it("le fuseau du compte accepte toute la liste IANA", async () => {
    const { estFuseau, nomCourtFuseau, libelleFuseau } = await import("@/lib/fuseau");
    expect(estFuseau("America/Toronto")).toBe(true);
    expect(estFuseau("Africa/Abidjan")).toBe(true);
    expect(estFuseau("Paris")).toBe(false);
    expect(nomCourtFuseau("Africa/Dakar")).toBe("Dakar");
    expect(nomCourtFuseau("Europe/Paris")).toBe("Paris");
    expect(nomCourtFuseau("America/Toronto")).toBe("Toronto");
    expect(libelleFuseau("Africa/Abidjan")).toBe("Abidjan — Côte d'Ivoire (Africa/Abidjan)");
  });

  it("fuseau proposé d'après le pays, puis le téléphone, puis l'appareil", async () => {
    const { fuseauProposeCompte, paysDepuisTelephone, fuseauPourPays } = await import("@/lib/fuseaux-iana");
    expect(fuseauProposeCompte({ pays: "FR" })).toBe("Europe/Paris");
    expect(fuseauProposeCompte({ pays: "SN" })).toBe("Africa/Dakar");
    expect(fuseauProposeCompte({ pays: "CI" })).toBe("Africa/Abidjan");
    // Pays à plusieurs fuseaux : l'appareil départage s'il est dans le pays.
    expect(fuseauPourPays("CA", "America/Vancouver")).toBe("America/Vancouver");
    expect(fuseauPourPays("CA", "Europe/Paris")).toBe("America/Toronto");
    expect(fuseauPourPays("FR", "Indian/Reunion")).toBe("Indian/Reunion");
    // Sans pays : téléphone.
    expect(paysDepuisTelephone("+33 6 12 34 56 78")).toEqual({ pays: "FR", fuseau: "Europe/Paris" });
    expect(paysDepuisTelephone("00221 77 000 00 00")).toEqual({ pays: "SN", fuseau: "Africa/Dakar" });
    expect(paysDepuisTelephone("+262 692 00 00 00")).toEqual({ pays: "FR", fuseau: "Indian/Reunion" });
    expect(fuseauProposeCompte({ telephone: "+33612345678", navigateur: "Africa/Dakar" })).toBe("Europe/Paris");
    expect(fuseauProposeCompte({ navigateur: "Europe/Brussels" })).toBe("Europe/Brussels");
    expect(fuseauProposeCompte({})).toBe("Africa/Dakar");
  });

  it("pays du profil validé", async () => {
    const { validerProfil } = await import("@/lib/entreprise/profil-commun");
    const r = validerProfil({ pays: "FR" });
    expect(r.ok && r.profil.pays).toBe("FR");
    expect(validerProfil({ pays: "XX" }).ok).toBe(false);
    const vide = validerProfil({});
    expect(vide.ok && vide.profil.pays).toBeNull();
  });
});

describe("Rendez-vous lié à un établissement (migration 067)", () => {
  it("son fuseau et son rappel suivent l'établissement", async () => {
    const { fuseauRendezVous } = await import("@/lib/automatiques/rappels");
    const { heureDuRappel } = await import("@/lib/automatiques/rappels-commun");
    const b = new BaseMemoire();
    b.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Africa/Dakar" });
    b.inserer("restaurant_etablissements", { id: E, gestionnaire_id: G, fuseau_horaire: TOULOUSE, position: 0 });
    const s = b.client();
    expect(await fuseauRendezVous(s, { gestionnaire_id: G, etablissement_id: E })).toBe(TOULOUSE);
    expect(await fuseauRendezVous(s, { gestionnaire_id: G, etablissement_id: null })).toBe("Africa/Dakar");
    // Rappel « la veille à 18:00 » d'un rendez-vous de Toulouse le 29 mars
    // (jour du passage à l'heure d'été) : 28 mars 18:00 à Toulouse = 17:00 UTC.
    const debut = localVersUtc("2026-03-29", "10:00", TOULOUSE)!;
    const rappel = heureDuRappel(debut, { mode: "veille", heure: "18:00" }, TOULOUSE);
    expect(rappel?.toISOString()).toBe("2026-03-28T17:00:00.000Z");
    expect(heureDuRappel(debut, { mode: "veille", heure: "18:00" }, "Africa/Dakar")?.toISOString()).toBe("2026-03-28T18:00:00.000Z");
  });
});
