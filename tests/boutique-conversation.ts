import { expect } from "vitest";
import { CAPACITES_WHATSAPP } from "@/lib/canaux/whatsapp";
import type { Conversation } from "@/lib/canaux/conversations";
import { chargerCommerce, type DependancesCommerce } from "@/lib/assistant/commerce";
import { genererReponseAssistant } from "@/lib/assistant/ia";
import { repondreAuClient, type AutomatisationAssistant } from "@/lib/assistant/repondre";
import type { Interactif } from "@/lib/commandes/interactifs";
import { BaseBoutique, CONV, G } from "./boutique-demo";

// Conversation WhatsApp d'un client avec la boutique de test : la vraie chaîne
// de l'assistant, avec une IA simulée ou interdite.

export const DEBUT = Date.parse("2026-12-30T10:00:00Z");
const AUTOMATISATION = {
  id: "88888888-8888-4888-8888-888888888888", gestionnaire_id: G, statut: "actif", nom: "Awa", prompt: "", ton: "amical",
  outil_faq_actif: true, outil_prise_rdv_actif: false, outil_transfert_humain_actif: true, outil_infos_pratiques_actif: false, sujets_sensibles: [], delai_reprise_ia_minutes: 120,
} satisfies AutomatisationAssistant;

type Appel = { outils?: { nom: string; args: unknown }[]; texte?: string };
export const net = (t: string) => t.replace(/[\u00a0\u202f]/g, " ");
// Mots qu'un client ne doit jamais lire.
export const INTERDITS = /\b(vous|votre|vos|nous|notre|l'équipe|équipe|stock|réserv\w*|tableau de bord|système|valid\w*|outil|cuisine|commerçant|menus?)\b/i;

export function conversation(b: BaseBoutique, opts: { deps?: DependancesCommerce; conv?: string; debut?: number } = {}) {
  let instant = opts.debut ?? DEBUT;
  const envois: { texte: string; interactif?: Interactif; photo?: string; carte?: string }[] = [];
  const invites: string[] = [];
  async function dire(texte: string, o: { choix?: string; position?: { latitude: number; longitude: number }; ia?: Appel[]; plusTard?: number; metadonnees?: object } = {}) {
    instant += (o.plusTard ?? 0) + 20_000;
    const le = new Date(instant);
    const conv = opts.conv ?? CONV;
    b.inserer("messages", { conversation_id: conv, gestionnaire_id: G, direction: "entrant", auteur: "client", type: "texte", contenu: texte, metadonnees: { ...o.metadonnees, ...(o.choix ? { interactif_choix: `${texte} (${o.choix})` } : {}), ...(o.position ? { localisation_client: o.position } : {}) }, media_url: null, created_at: le.toISOString() });
    const debut = envois.length;
    const garder = (t: string, x: object = {}) => {
      envois.push({ texte: net(t), ...x });
      b.inserer("messages", { conversation_id: conv, gestionnaire_id: G, direction: "sortant", auteur: "ia", type: "texte", contenu: t, metadonnees: {}, media_url: null, created_at: new Date((instant += 1000)).toISOString() });
      return Promise.resolve(null);
    };
    const appels = [...(o.ia ?? [])];
    const resultat = await repondreAuClient({
      supabase: b.client(),
      conversation: { ...(b.table("conversations").find((c) => c.id === conv) as object), ia_reprise_prevue_le: null, dernier_entrant_le: le.toISOString() } as unknown as Conversation,
      automatisation: AUTOMATISATION,
      contactNom: "Fatou Sow",
      capacites: CAPACITES_WHATSAPP,
      envoyer: (t) => garder(t),
      envoyerInteractif: (t, interactif) => garder(t, { interactif }),
      envoyerMedia: (m, legende) => garder(legende, { photo: m.url }),
      envoyerPosition: (p) => garder("", { carte: p.adresse }),
      preparerPhotoBoutique: async (_s, _g, _c, chemin) => ({ chemin, url: `https://photo.invalid/${chemin}`, type: "image", typeMime: "image/jpeg", nomFichier: null }),
      chargerCommerce: (s, e) => chargerCommerce(s, e, { commandesSuspendues: async () => false, ...opts.deps }),
      commandesSuspendues: async () => false,
      genererReponse: ((p: never, n: never, h: never, c: never) =>
        genererReponseAssistant(p, n, h, c, {
          creerCompletion: (async (r: { messages: { content: string }[] }) => {
            const a = appels.shift();
            if (!a) throw new Error("aucun appel à OpenAI attendu");
            invites.push(r.messages[0].content);
            return { choices: [{ finish_reason: "stop", message: { role: "assistant", content: a.texte ?? null, tool_calls: a.outils?.map((x, i) => ({ id: `t${i}`, type: "function", function: { name: x.nom, arguments: JSON.stringify(x.args) } })) } }] };
          }) as never,
        })) as never,
      googleCalendarConnecte: async () => false,
      notifierEquipe: (async () => ({ envoyes: 1 })) as never,
      maintenant: le,
    });
    expect(appels, "réponses d'IA prévues non utilisées").toHaveLength(0);
    const nouveaux = envois.slice(debut);
    for (const e of nouveaux) expect(e.texte).not.toMatch(INTERDITS);
    // Limites de WhatsApp.
    for (const { interactif: i } of nouveaux) {
      if (i?.type === "boutons") expect(i.boutons.every((x) => x.titre.length <= 20) && i.boutons.length <= 3).toBe(true);
      if (i?.type === "liste") {
        expect(i.items.length).toBeLessThanOrEqual(10);
        expect(new Set(i.items.map((x) => x.id)).size).toBe(i.items.length);
        for (const x of i.items) expect(x.titre.length <= 24 && (x.description ?? "").length <= 72, x.titre).toBe(true);
      }
    }
    return { resultat, envois: nouveaux, texte: nouveaux.at(-1)?.texte ?? "", interactif: nouveaux.at(-1)?.interactif };
  }
  // Appui sur un bouton ou une ligne du dernier message.
  async function toucher(titre: string) {
    const i = envois.at(-1)?.interactif;
    const liste = i?.type === "boutons" ? i.boutons : i?.type === "liste" ? i.items : [];
    const x = liste.find((l) => l.titre === titre);
    if (!x) throw new Error(`« ${titre} » absent de : ${liste.map((l) => l.titre).join(", ")}`);
    return dire(titre, { choix: x.id });
  }
  return { dire, toucher, envois, invites, maintenant: () => new Date(instant) };
}
