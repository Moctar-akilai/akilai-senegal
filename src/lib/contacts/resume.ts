// Résumé client (migration 058) : après chaque conversation terminée (aucun
// message depuis 2 h), gpt-4o-mini écrit un résumé de 2 lignes au plus des
// informations utiles pour la suite ; il remplace le précédent dans
// contacts.memoire.resume. Appelé par le job de reprise (/api/whatsapp/reprise).
// Un appel par conversation, aucun crédit facturé à l'entreprise.
// Tout reste dans le compte de l'entreprise (gestionnaire_id) : le contact,
// ses conversations et son résumé ne sont jamais lus depuis un autre compte.
import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lireMemoire, nettoyerResume, PROMPT_RESUME, transcriptionPourResume } from "./memoire-commun";

export type AppelResume = (systeme: string, contenu: string) => Promise<string | null>;

let client: OpenAI | null = null;

// Instancié au premier appel seulement (jamais au chargement du module).
const appelOpenAi: AppelResume = async (systeme, contenu) => {
  if (!client) client = new OpenAI();
  const r = await client.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0,
    max_tokens: 200,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: systeme },
      { role: "user", content: contenu },
    ],
  });
  return r.choices[0]?.message?.content ?? null;
};

const PAR_PASSAGE = 8;
const MESSAGES_MAX = 40;

type Conversation = { id: string; gestionnaire_id: string; contact_id: string; dernier_message_le: string | null; resume_le: string | null; resume_echecs: number };

export async function resumerConversationsTerminees(supabase: SupabaseClient, deps: { appel?: AppelResume; maintenant?: Date } = {}) {
  const { data, error } = await supabase.rpc("conversations_a_resumer", { p_limite: PAR_PASSAGE });
  if (error) throw error;
  const ids = ((data ?? []) as (string | { conversations_a_resumer?: string })[]).map((x) => (typeof x === "string" ? x : (x.conversations_a_resumer ?? ""))).filter(Boolean);
  let resumes = 0;
  for (const id of ids) {
    if (await resumerConversation(supabase, id, deps)) resumes++;
  }
  return { traitees: ids.length, resumes };
}

// Renvoie true si le résumé du contact a été écrit.
export async function resumerConversation(supabase: SupabaseClient, conversationId: string, deps: { appel?: AppelResume; maintenant?: Date } = {}): Promise<boolean> {
  const { data: conv } = await supabase
    .from("conversations")
    .select("id, gestionnaire_id, contact_id, dernier_message_le, resume_le, resume_echecs")
    .eq("id", conversationId)
    .maybeSingle();
  const c = conv as Conversation | null;
  if (!c?.dernier_message_le) return false;
  const marquer = (champs: Record<string, unknown>) =>
    supabase.from("conversations").update(champs).eq("id", c.id).eq("gestionnaire_id", c.gestionnaire_id);

  try {
    const { data: contact } = await supabase.from("contacts").select("memoire").eq("id", c.contact_id).eq("gestionnaire_id", c.gestionnaire_id).maybeSingle();
    const memoire = lireMemoire((contact as { memoire?: unknown } | null)?.memoire);
    // Messages depuis le dernier résumé, jamais d'avant une demande d'oubli.
    const depuis = [c.resume_le, memoire.oubli_le].filter((x): x is string => !!x).sort().pop() ?? null;
    let q = supabase
      .from("messages")
      .select("direction, auteur, contenu, created_at")
      .eq("conversation_id", c.id)
      .eq("gestionnaire_id", c.gestionnaire_id);
    if (depuis) q = q.gt("created_at", depuis);
    const { data: lus } = await q.order("created_at", { ascending: false }).limit(MESSAGES_MAX);
    const messages = ((lus ?? []) as { direction: string; auteur: string | null; contenu: string | null }[]).reverse();
    // Rien du client depuis le dernier résumé : pas d'appel au modèle.
    if (!messages.some((m) => m.direction === "entrant" && m.contenu?.trim())) {
      await marquer({ resume_le: c.dernier_message_le, resume_echecs: 0 });
      return false;
    }
    const contenu = `Résumé précédent : ${memoire.resume?.texte ?? "(aucun)"}\n\nDerniers messages :\n${transcriptionPourResume(messages)}`;
    const brut = await (deps.appel ?? appelOpenAi)(PROMPT_RESUME, contenu);
    let resume: string | null = null;
    try {
      resume = nettoyerResume((JSON.parse(brut ?? "{}") as { resume?: unknown }).resume);
    } catch {
      throw new Error("Réponse du modèle illisible");
    }
    let ecrit = false;
    if (resume && resume !== memoire.resume?.texte) {
      // Relu juste avant l'écriture : une demande d'oubli ou une
      // modification de l'entreprise pendant l'appel n'est jamais écrasée.
      const { data: actuel } = await supabase.from("contacts").select("memoire").eq("id", c.contact_id).eq("gestionnaire_id", c.gestionnaire_id).maybeSingle();
      const m = lireMemoire((actuel as { memoire?: unknown } | null)?.memoire);
      const change = m.oubli_le !== memoire.oubli_le || (m.resume?.le ?? null) !== (memoire.resume?.le ?? null);
      if (!change) {
        const { error } = await supabase
          .from("contacts")
          .update({ memoire: { ...m, resume: { texte: resume, le: (deps.maintenant ?? new Date()).toISOString(), source: "ia" } } })
          .eq("id", c.contact_id)
          .eq("gestionnaire_id", c.gestionnaire_id);
        if (error) throw error;
        ecrit = true;
      }
    }
    await marquer({ resume_le: c.dernier_message_le, resume_echecs: 0 });
    return ecrit;
  } catch (erreur) {
    console.error("[resume] Résumé de la conversation impossible", { conversation: c.id, erreur: (erreur as Error)?.name });
    await marquer({ resume_echecs: (c.resume_echecs ?? 0) + 1 });
    return false;
  }
}
