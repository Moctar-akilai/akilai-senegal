import { describe, expect, it, vi } from "vitest";
import type OpenAI from "openai";
import { BaseMemoire } from "./base-memoire";
import { contexteDateActuelle, joursDeReference, phraseDateActuelle } from "@/lib/assistant/date-du-jour";
import {
  annonceRendezVous,
  construireSystemPrompt,
  genererReponseAssistant,
  MESSAGE_RDV_EQUIPE,
  type DependancesAssistant,
  type ParametresAssistant,
} from "@/lib/assistant/ia";
import { refusCreneauPasse } from "@/lib/assistant/outils-rendezvous";
import { repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import { signalerGoogleAgendaDeconnecte, TYPE_NOTIFICATION_AGENDA } from "@/lib/integrations/statut";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import type { Conversation } from "@/lib/canaux/conversations";

// ============================================================================
// Prise de rendez-vous par l'assistant : date du jour injectée dans le fuseau
// de l'entreprise, dates relatives, refus des créneaux passés, aucune
// annonce de rendez-vous sans succès de l'outil dans le même tour, agenda
// absent ou en erreur (outil non proposé, entreprise prévenue).
// ============================================================================

const G = "55555555-5555-4555-8555-555555555555";
const CONTACT = "66666666-6666-4666-8666-666666666666";
// Mardi 15 décembre 2026, 14 h 05 à Dakar (UTC+0).
const MAINTENANT = new Date("2026-12-15T14:05:00Z");

const PARAMETRES: ParametresAssistant = {
  assistant_nom: "Mohamed",
  assistant_prompt: "Prends des rendez-vous de démonstration.",
  assistant_ton: "professionnel",
  outil_faq_actif: true,
  outil_prise_rdv_actif: true,
  outil_transfert_humain_actif: true,
  outil_infos_pratiques_actif: false,
  sujets_sensibles: [],
};

type Requete = Parameters<NonNullable<DependancesAssistant["creerCompletion"]>>[0];

// Faux modèle : rejoue une suite de réponses (texte ou appels d'outils).
function fauxModele(reponses: ({ texte: string } | { outils: { nom: string; args: Record<string, unknown> }[] })[]) {
  const requetes: Requete[] = [];
  let i = 0;
  const creerCompletion = vi.fn(async (r: Requete) => {
    requetes.push(JSON.parse(JSON.stringify(r)));
    const rep = reponses[Math.min(i++, reponses.length - 1)];
    const message =
      "texte" in rep
        ? { role: "assistant", content: rep.texte, refusal: null }
        : {
            role: "assistant",
            content: null,
            refusal: null,
            tool_calls: rep.outils.map((o, n) => ({ id: `appel-${i}-${n}`, type: "function", function: { name: o.nom, arguments: JSON.stringify(o.args) } })),
          };
    return { id: `c-${i}`, choices: [{ index: 0, finish_reason: "texte" in rep ? "stop" : "tool_calls", message }] } as unknown as OpenAI.Chat.Completions.ChatCompletion;
  });
  return { creerCompletion, requetes };
}

const contexte = (extra: Partial<Parameters<typeof genererReponseAssistant>[3]> = {}) => ({
  gestionnaireId: G,
  contactId: CONTACT,
  googleCalendarConnecte: true,
  capacites: CAPACITES_WHATSAPP,
  fuseau: "Africa/Dakar",
  maintenant: MAINTENANT,
  ...extra,
});

const HISTORIQUE = [{ direction: "entrant" as const, contenu: "Je voudrais un rdv demain à 10h" }];

// --- Date du jour ----------------------------------------------------------------

describe("date du jour donnée à l'assistant", () => {
  it("date et heure complètes dans le fuseau de l'entreprise", () => {
    expect(phraseDateActuelle(MAINTENANT, "Africa/Dakar")).toBe("Nous sommes le mardi 15 décembre 2026, il est 14 h 05 (fuseau Africa/Dakar).");
    // 23 h 30 UTC = 0 h 30 le lendemain à Paris.
    expect(phraseDateActuelle(new Date("2026-12-15T23:30:00Z"), "Europe/Paris")).toBe("Nous sommes le mercredi 16 décembre 2026, il est 0 h 30 (fuseau Europe/Paris).");
  });

  it("repères pour les dates relatives : demain, après-demain, mardi prochain", () => {
    const texte = contexteDateActuelle(MAINTENANT, "Africa/Dakar");
    expect(texte).toContain("aujourd'hui : mardi 15 décembre 2026 = 2026-12-15");
    expect(texte).toContain("demain : mercredi 16 décembre 2026 = 2026-12-16");
    expect(texte).toContain("après-demain : jeudi 17 décembre 2026 = 2026-12-17");
    const jours = joursDeReference(MAINTENANT, "Africa/Dakar");
    // « Mardi prochain » un mardi : celui de la semaine suivante.
    expect(jours.slice(1).find((j) => j.libelle.startsWith("mardi"))?.iso).toBe("2026-12-22");
    expect(jours.slice(1).find((j) => j.libelle.startsWith("samedi"))?.iso).toBe("2026-12-19");
    // Passage d'année.
    const fin = joursDeReference(new Date("2026-12-31T10:00:00Z"), "Africa/Dakar");
    expect(fin[1]).toEqual({ iso: "2027-01-01", libelle: "vendredi 1 janvier 2027" });
  });

  it("injectée dans le prompt système à chaque génération, pour tous les canaux", async () => {
    const modele = fauxModele([{ texte: "Bonjour, quel créneau vous conviendrait ?" }]);
    await genererReponseAssistant(PARAMETRES, null, HISTORIQUE, contexte(), { creerCompletion: modele.creerCompletion });
    const systeme = String(modele.requetes[0].messages[0].content);
    expect(systeme).toContain("Nous sommes le mardi 15 décembre 2026, il est 14 h 05 (fuseau Africa/Dakar).");
    expect(systeme).toContain("demain : mercredi 16 décembre 2026 = 2026-12-16");
    // Instagram, Messenger : même prompt (seules les capacités changent).
    const prompt = construireSystemPrompt(PARAMETRES, null, true, { ...CAPACITES_WHATSAPP, libelle: "Instagram" }, MAINTENANT, "Europe/Paris");
    expect(prompt).toContain("il est 15 h 05 (fuseau Europe/Paris)");
  });

  it("un créneau passé (ex. résolu en 2023) est refusé par l'outil avant tout appel à Google", () => {
    const refus = refusCreneauPasse("2023-12-15T10:00:00.000Z", MAINTENANT, "Africa/Dakar");
    expect(refus).not.toBeNull();
    expect(JSON.parse(refus!)).toMatchObject({ succes: false });
    expect(JSON.parse(refus!).erreur).toContain("mardi 15 décembre 2026");
    expect(refusCreneauPasse("2026-12-16T10:00:00.000Z", MAINTENANT, "Africa/Dakar")).toBeNull();
  });
});

// --- Confirmation fiable -----------------------------------------------------------

describe("aucune annonce de rendez-vous sans succès de l'outil", () => {
  it("détecte les annonces, pas les propositions ni les renvois à l'équipe", () => {
    for (const t of [
      "Parfait, votre rendez-vous est confirmé pour demain à 10 h.",
      "C'est noté ✅ Rendez-vous enregistré pour mercredi 16 décembre à 10 h.",
      "J'ai bien réservé votre rendez-vous.",
      "Votre rendez-vous a bien été annulé.",
      "Your appointment is confirmed.",
    ]) {
      expect(annonceRendezVous(t), t).toBe(true);
    }
    for (const t of [
      "Le créneau de 10 h est déjà pris, je vous propose 11 h ?",
      "Le créneau de demain 10 h est disponible. Voulez-vous que je le réserve ?",
      "J'ai noté votre demande de rendez-vous, l'équipe va vous le confirmer rapidement.",
      "Quel jour vous conviendrait ?",
    ]) {
      expect(annonceRendezVous(t), t).toBe(false);
    }
  });

  it("annonce sans appel d'outil : réponse remplacée et conversation transférée", async () => {
    const modele = fauxModele([{ texte: "C'est noté ✅ Votre rendez-vous est confirmé demain à 10 h." }]);
    const executerOutil = vi.fn();
    const r = await genererReponseAssistant(PARAMETRES, null, HISTORIQUE, contexte(), { creerCompletion: modele.creerCompletion, executerOutil });
    expect(r.texte).toBe(MESSAGE_RDV_EQUIPE);
    expect(r.transfert?.resume).toContain("rendez-vous");
    expect(executerOutil).not.toHaveBeenCalled();
  });

  it("annonce après un échec de l'outil (créneau refusé) : transférée", async () => {
    const modele = fauxModele([
      { outils: [{ nom: "prendre_rendez_vous", args: { titre: "Démo", date: "2023-12-15", heure_debut: "10:00", heure_fin: "10:30" } }] },
      { texte: "Votre rendez-vous est confirmé le vendredi 15 décembre à 10 h." },
    ]);
    const executerOutil = vi.fn(async () => refusCreneauPasse("2023-12-15T10:00:00.000Z", MAINTENANT, "Africa/Dakar")!);
    const r = await genererReponseAssistant(PARAMETRES, null, HISTORIQUE, contexte(), { creerCompletion: modele.creerCompletion, executerOutil });
    expect(r.texte).toBe(MESSAGE_RDV_EQUIPE);
    expect(r.transfert).toBeDefined();
    expect(r.outils).toEqual([expect.objectContaining({ outil: "prendre_rendez_vous", succes: false, date: "2023-12-15", heure: "10:00" })]);
  });

  it("succès de l'outil dans le même tour : confirmation envoyée, trace avec l'identifiant de l'événement, sans données personnelles", async () => {
    const modele = fauxModele([
      {
        outils: [
          {
            nom: "prendre_rendez_vous",
            args: { titre: "Démo Neosen", date: "2026-12-16", heure_debut: "10:00", heure_fin: "10:30", nom_contact: "Mohamed Diop", email_contact: "m@example.com" },
          },
        ],
      },
      { texte: "Votre rendez-vous est confirmé le mercredi 16 décembre 2026 à 10 h." },
    ]);
    const executerOutil = vi.fn(async () => JSON.stringify({ succes: true, evenement_id: "evt-42", message: "ok" }));
    const r = await genererReponseAssistant(PARAMETRES, null, HISTORIQUE, contexte(), { creerCompletion: modele.creerCompletion, executerOutil });
    expect(r.texte).toBe("Votre rendez-vous est confirmé le mercredi 16 décembre 2026 à 10 h.");
    expect(r.transfert).toBeUndefined();
    expect(executerOutil).toHaveBeenCalledWith("prendre_rendez_vous", expect.any(String), expect.objectContaining({ maintenant: MAINTENANT }));
    expect(r.outils).toEqual([{ outil: "prendre_rendez_vous", succes: true, evenement_id: "evt-42", date: "2026-12-16", heure: "10:00" }]);
    expect(JSON.stringify(r.outils)).not.toMatch(/Mohamed|example\.com|Neosen/);
  });

  it("un succès d'un tour précédent ne vaut pas pour ce tour", async () => {
    // Seule la vérification de disponibilité a réussi : pas de création.
    const modele = fauxModele([
      { outils: [{ nom: "verifier_disponibilite", args: { date: "2026-12-16", heure_debut: "10:00", heure_fin: "10:30" } }] },
      { texte: "C'est noté, votre rendez-vous est enregistré." },
    ]);
    const executerOutil = vi.fn(async () => JSON.stringify({ succes: true, disponible: true }));
    const r = await genererReponseAssistant(PARAMETRES, null, HISTORIQUE, contexte(), { creerCompletion: modele.creerCompletion, executerOutil });
    expect(r.texte).toBe(MESSAGE_RDV_EQUIPE);
  });

  it("agenda injoignable ou déconnecté pendant le tour : transfert immédiat, sans nouvel appel au modèle", async () => {
    const modele = fauxModele([
      { outils: [{ nom: "prendre_rendez_vous", args: { titre: "Démo", date: "2026-12-16", heure_debut: "10:00", heure_fin: "10:30" } }] },
      { texte: "Votre rendez-vous est confirmé." },
    ]);
    const executerOutil = vi.fn(async () => JSON.stringify({ succes: false, technique: true, erreur: "Google Agenda n'est plus connecté." }));
    const r = await genererReponseAssistant(PARAMETRES, null, HISTORIQUE, contexte(), { creerCompletion: modele.creerCompletion, executerOutil });
    expect(r.texte).toBe(MESSAGE_RDV_EQUIPE);
    expect(r.transfert).toBeDefined();
    expect(modele.creerCompletion).toHaveBeenCalledTimes(1);
  });
});

// --- Intégration absente ou en erreur ------------------------------------------------

describe("Google Agenda absent ou en erreur", () => {
  it("l'outil de rendez-vous n'est pas proposé et le prompt interdit toute annonce", async () => {
    const modele = fauxModele([{ texte: "Quel jour et quelle heure vous conviendraient ? L'équipe vous confirmera le rendez-vous." }]);
    const r = await genererReponseAssistant(PARAMETRES, null, HISTORIQUE, contexte({ googleCalendarConnecte: false }), { creerCompletion: modele.creerCompletion });
    const noms = (modele.requetes[0].tools ?? []).map((t) => (t.type === "function" ? t.function.name : ""));
    expect(noms).toEqual(["transferer_a_un_humain"]);
    expect(String(modele.requetes[0].messages[0].content)).toContain("Ne dis JAMAIS qu'un rendez-vous est pris");
    expect(r.transfert).toBeUndefined();
  });

  it("repondreAuClient prévient l'entreprise, transmet fuseau et date, et garde la trace des outils sur le message", async () => {
    const base = new BaseMemoire();
    const supabase = base.client();
    base.inserer("parametres_compte", { gestionnaire_id: G, fuseau_horaire: "Europe/Paris" });
    const conversation = { id: "77777777-7777-4777-8777-777777777777", gestionnaire_id: G, contact_id: CONTACT, ia_active: true } as Conversation;
    const automatisation = {
      id: "88888888-8888-4888-8888-888888888888",
      gestionnaire_id: G,
      statut: "actif",
      nom: "Mohamed",
      prompt: "",
      ton: "professionnel",
      outil_faq_actif: true,
      outil_prise_rdv_actif: true,
      outil_transfert_humain_actif: true,
      outil_infos_pratiques_actif: false,
      sujets_sensibles: [],
      delai_reprise_ia_minutes: 120,
    } satisfies AutomatisationAssistant;
    const signalerAgenda = vi.fn(async () => true);
    const genererReponse = vi.fn(async () => ({ texte: "Quel jour vous conviendrait ?", outils: [{ outil: "verifier_disponibilite", succes: false }] }));
    const envoyer = vi.fn(async () => null);
    const resultat = await repondreAuClient({
      supabase,
      conversation,
      automatisation,
      contactNom: null,
      capacites: CAPACITES_WHATSAPP,
      envoyer,
      genererReponse,
      googleCalendarConnecte: async () => false,
      signalerAgenda,
      maintenant: MAINTENANT,
    });
    expect(resultat).toBe("reponse");
    expect(signalerAgenda).toHaveBeenCalledWith(supabase, G, MAINTENANT);
    expect(genererReponse).toHaveBeenCalledWith(
      expect.anything(),
      null,
      expect.anything(),
      expect.objectContaining({ googleCalendarConnecte: false, fuseau: "Europe/Paris", maintenant: MAINTENANT })
    );
    expect(envoyer).toHaveBeenCalledWith("Quel jour vous conviendrait ?", "ia", { outils: [{ outil: "verifier_disponibilite", succes: false }] });
  });

  it("notification « Google Agenda déconnecté » une seule fois par 24 h, avec le lien pour reconnecter", async () => {
    const base = new BaseMemoire();
    const supabase = base.client();
    // Les lignes de la base en mémoire sont datées du 1er janvier 2026.
    const t = new Date("2026-01-01T12:00:00Z");
    expect(await signalerGoogleAgendaDeconnecte(supabase, G, t)).toBe(true);
    expect(await signalerGoogleAgendaDeconnecte(supabase, G, new Date(t.getTime() + 3600_000))).toBe(false);
    const notifs = base.table("notifications");
    expect(notifs).toHaveLength(1);
    expect(notifs[0]).toMatchObject({ type: TYPE_NOTIFICATION_AGENDA, titre: "Google Agenda déconnecté", lien: "/dashboard/integrations" });
    expect(String(notifs[0].message)).not.toMatch(/commerçant/i);
    // 25 h plus tard : nouvelle alerte possible.
    expect(await signalerGoogleAgendaDeconnecte(supabase, G, new Date(t.getTime() + 25 * 3600_000))).toBe(true);
  });
});
