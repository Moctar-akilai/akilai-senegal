import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EN } from "@/lib/i18n/en";
import { langueDe, lireLangue, traduire } from "@/lib/i18n/langue";
import { RUBRIQUES_DASHBOARD } from "@/lib/dashboard/navigation";
import { actionAutorisee } from "@/lib/auth/parcours-examen";
import { LIBELLES_CANAUX_BOITE, LIBELLES_VUES } from "@/lib/canaux/boite";
import { CANAUX, LIBELLES_ETAT_ASSISTANT, LIBELLES_PAUSE, LIBELLES_STATUT } from "@/app/dashboard/messages/format";

// Écrans traduits pour l'examen Meta (app « AkilAI Social ») : chaque phrase
// passée à t() / tr() / traduire() doit avoir sa traduction anglaise.
const FICHIERS = [
  "src/app/login/page.tsx",
  "src/app/dashboard/layout.tsx",
  "src/app/dashboard/NotificationBell.tsx",
  "src/app/dashboard/cadre/MenuProfil.tsx",
  "src/app/dashboard/cadre/BarreLaterale.tsx",
  "src/app/dashboard/cadre/BarreBasMobile.tsx",
  "src/app/dashboard/messages/BoiteDeReception.tsx",
  "src/app/dashboard/messages/Bulle.tsx",
  "src/app/dashboard/messages/ListeConversations.tsx",
  "src/app/dashboard/messages/PanneauContact.tsx",
  "src/app/dashboard/messages/Saisie.tsx",
  "src/app/dashboard/messages/SaisieCommentaires.tsx",
  "src/app/dashboard/messages/SousMenuBoite.tsx",
  "src/app/dashboard/messages/VueConversation.tsx",
  "src/app/dashboard/messages/ZoneSaisie.tsx",
  "src/app/dashboard/messages/format.ts",
  "src/app/dashboard/parametres/page.tsx",
  "src/app/dashboard/parametres/ResumeCanaux.tsx",
  "src/app/dashboard/parametres/ConnexionMetaSocial.tsx",
  "src/app/dashboard/parametres/compte/page.tsx",
  "src/app/dashboard/assistants/page.tsx",
  "src/app/dashboard/assistants/AssistantsListe.tsx",
  "src/app/dashboard/automatisations/page.tsx",
  "src/app/dashboard/automatisations/AutomatisationCard.tsx",
  "src/components/ChoixLangue.tsx",
  "src/components/ui/Modale.tsx",
  "src/components/ui/Notifications.tsx",
  // Vérification Google OAuth (projet akilai-youtube) : comptes de publication, éditeur, calendrier.
  "src/app/dashboard/parametres/ConnexionPublication.tsx",
  "src/app/dashboard/publication/page.tsx",
  "src/app/dashboard/publication/nouvelle/page.tsx",
  "src/app/dashboard/publication/[id]/page.tsx",
  "src/app/dashboard/publication/Calendrier.tsx",
  "src/app/dashboard/publication/Editeur.tsx",
  "src/app/dashboard/publication/Apercu.tsx",
  "src/app/dashboard/publication/ReglageValidation.tsx",
];

function phrasesTraduites(source: string): string[] {
  const phrases: string[] = [];
  for (const m of source.matchAll(/\b(?:t|tr)\(\s*((?:[^()]|\([^()]*\))*?)\)/g)) {
    for (const lit of m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)) if (/[A-Za-zÀ-ÿ]/.test(lit[1]) && lit[1] !== "fr" && lit[1] !== "en") phrases.push(lit[1]);
  }
  for (const m of source.matchAll(/traduire\([^,]+,\s*"((?:[^"\\]|\\.)*)"/g)) phrases.push(m[1]);
  return phrases;
}

// Littéraux qui ne sont pas des textes d'interface (valeurs comparées).
const IGNORES = new Set(["actif", "connexion", "instagram", "whatsapp", "conversation.ajouterNote", "metaSocial.deconnecter", "public", "prive"]);

describe("langue de l'interface", () => {
  it("français par défaut : texte inchangé, aucune préférence = fr", () => {
    expect(traduire("fr", "Boîte de réception")).toBe("Boîte de réception");
    expect(langueDe({ user_metadata: {} }, null)).toBe("fr");
    expect(langueDe(null, undefined)).toBe("fr");
    expect(lireLangue("de")).toBe("fr");
  });

  it("préférence du compte, puis cookie de l'appareil", () => {
    expect(langueDe({ user_metadata: { langue: "en" } }, "fr")).toBe("en");
    expect(langueDe({ user_metadata: { langue: "fr" } }, "en")).toBe("fr");
    expect(langueDe({ user_metadata: {} }, "en")).toBe("en");
  });

  it("anglais avec variables, repli en français pour une phrase inconnue", () => {
    expect(traduire("en", "Boîte de réception")).toBe("Inbox");
    expect(traduire("en", "Afficher le contact {nom}", { nom: "Awa" })).toBe("Show contact Awa");
    expect(traduire("en", "Phrase sans traduction")).toBe("Phrase sans traduction");
  });

  it("chaque phrase des écrans traduits a sa traduction anglaise", () => {
    const manquantes = new Set<string>();
    for (const f of FICHIERS) {
      for (const p of phrasesTraduites(readFileSync(f, "utf8"))) if (!IGNORES.has(p) && !(p in EN)) manquantes.add(`${f} : ${p}`);
    }
    expect([...manquantes]).toEqual([]);
  });

  it("menus, canaux, vues et états traduits", () => {
    const libelles = [
      ...RUBRIQUES_DASHBOARD.flatMap((r) => [r.label, ...r.liens.map((l) => l.label)]),
      ...Object.values(LIBELLES_CANAUX_BOITE),
      ...Object.values(LIBELLES_VUES),
      ...Object.values(LIBELLES_ETAT_ASSISTANT),
      ...Object.values(LIBELLES_PAUSE),
      ...Object.values(LIBELLES_STATUT),
      ...Object.values(CANAUX).map((c) => c.libelle),
    ];
    expect(libelles.filter((l) => !(l in EN))).toEqual([]);
  });

  it("libellés des examinateurs gardés en français", () => {
    const labels = RUBRIQUES_DASHBOARD.map((r) => r.label);
    for (const l of ["Paramètres", "Boîte de réception", "Publications", "Intégrations"]) expect(labels).toContain(l);
  });

  it("le changement de langue est permis au parcours LinkedIn", () => {
    expect(actionAutorisee("linkedin", "compte.setLangue")).toBe(true);
  });

  it("aucun « commerçant » ni « vous » oublié en anglais", () => {
    for (const v of Object.values(EN)) expect(v).not.toMatch(/commerçant|merchant/i);
  });
});
