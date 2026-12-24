import type { SupabaseClient } from "@supabase/supabase-js";
import { ajouterRecommandation } from "@/lib/contacts/memoire-commun";
import { lireMemoireContact, ecrireMemoire } from "@/lib/contacts/memoire";
import {
  lienRecommandation,
  MAX_DEMANDE_RECOMMANDATION,
  partenairesDe,
  recommandationOuverte,
  DELAI_OUVERTURE_MS,
  type AssistantCollaboration,
  type CanalRecommandation,
  type CompteCollaboration,
  type Partenaire,
} from "./collaboration-commun";

// ============================================================================
// Collaboration entre assistants (migration 069), côté serveur : contexte de
// l'assistant source, exécution de l'outil recommander_assistant, et repérage
// des conversations ouvertes grâce à une recommandation.
// ============================================================================

export type ContexteCollaboration = {
  assistantId: string;
  nomSource: string;
  partenaires: Partenaire[];
  // Recommandations faites pendant ce tour : lien ajouté à la réponse.
  envoyees: { nom: string; canal: CanalRecommandation; lien: string }[];
};

// null : option désactivée, assistant non participant ou personne à
// recommander.
export async function chargerCollaboration(supabase: SupabaseClient, gestionnaireId: string, assistantId: string): Promise<ContexteCollaboration | null> {
  const { data: parametres } = await supabase.from("parametres_compte").select("collaboration_assistants").eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!(parametres as { collaboration_assistants?: boolean } | null)?.collaboration_assistants) return null;
  const [{ data: assistants }, { data: comptes }] = await Promise.all([
    supabase.from("automatisations").select("id, nom, metier_code, statut, collaboration_active, collaboration_description").eq("gestionnaire_id", gestionnaireId),
    supabase
      .from("channel_accounts")
      .select("id, automatisation_id, canal, statut, numero_e164, page_id, ig_username, numero_interne")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("statut", "en_ligne"),
  ]);
  const liste = (assistants ?? []) as AssistantCollaboration[];
  const partenaires = partenairesDe(assistantId, liste, (comptes ?? []) as CompteCollaboration[]);
  if (!partenaires.length) return null;
  return { assistantId, nomSource: liste.find((a) => a.id === assistantId)?.nom ?? "", partenaires, envoyees: [] };
}

// Outil recommander_assistant : lien construit par le serveur, recommandation
// enregistrée (statistiques) et ajoutée à la mémoire du contact.
export async function executerRecommandation(
  argumentsBruts: string,
  x: { supabase: SupabaseClient; gestionnaireId: string; contactId: string; conversationId?: string | null; collaboration: ContexteCollaboration; maintenant: Date }
): Promise<string> {
  let args: { ref?: unknown; demande?: unknown } = {};
  try {
    args = JSON.parse(argumentsBruts || "{}");
  } catch {
    return JSON.stringify({ succes: false, erreur: "Arguments illisibles." });
  }
  const p = x.collaboration.partenaires.find((q) => q.ref === String(args.ref ?? "").trim().toUpperCase());
  if (!p) return JSON.stringify({ succes: false, erreur: "Référence inconnue : utilise une référence de la liste (R1, R2…)." });
  // Une seule recommandation par assistant et par tour.
  if (x.collaboration.envoyees.some((e) => e.nom === p.nom)) return JSON.stringify({ succes: true, deja: true });
  const demande = typeof args.demande === "string" ? args.demande.replace(/\s+/g, " ").trim().slice(0, MAX_DEMANDE_RECOMMANDATION) : "";
  const lien = lienRecommandation(p, x.collaboration.nomSource, demande);
  x.collaboration.envoyees.push({ nom: p.nom, canal: p.canal, lien });
  const { error } = await x.supabase.from("recommandations_assistants").insert({
    gestionnaire_id: x.gestionnaireId,
    assistant_source_id: x.collaboration.assistantId,
    assistant_cible_id: p.assistantId,
    compte_cible_id: p.compteId,
    canal_cible: p.canal,
    nom_source: x.collaboration.nomSource.slice(0, 120),
    nom_cible: p.nom.slice(0, 120),
    contact_id: x.contactId,
    conversation_id: x.conversationId ?? null,
    demande: demande || null,
    lien: lien.slice(0, 2000),
  });
  if (error) console.error("[collaboration] Recommandation non enregistrée", { code: error.code });
  // Contact commun au compte (même numéro WhatsApp) : l'assistant suivant voit
  // la recommandation dans le résumé.
  try {
    const memoire = await lireMemoireContact(x.supabase, x.gestionnaireId, x.contactId);
    await ecrireMemoire(x.supabase, x.gestionnaireId, x.contactId, ajouterRecommandation(memoire, { par: x.collaboration.nomSource, vers: p.nom, le: x.maintenant.toISOString(), demande: demande || null }));
  } catch (erreur) {
    console.error("[collaboration] Mémoire du contact non mise à jour", { erreur: (erreur as Error)?.name });
  }
  return JSON.stringify({ succes: true, assistant: p.nom, canal: p.canal, consigne: "Dis-le en une phrase ; le lien est ajouté à ta réponse par le serveur, ne l'écris pas." });
}

// Premier message reçu par l'assistant cible : la recommandation la plus
// récente encore ouverte pour ce numéro/compte est marquée « ouverte » ; si
// le contact n'est pas le même (autre canal), elle est copiée dans sa mémoire.
export async function detecterOuvertureRecommandation(
  supabase: SupabaseClient,
  x: { gestionnaireId: string; compteId: string | null; conversationId: string; contactId: string; texte: string | null | undefined; maintenant: Date }
): Promise<boolean> {
  if (!x.compteId) return false;
  const depuis = new Date(x.maintenant.getTime() - DELAI_OUVERTURE_MS).toISOString();
  const { data } = await supabase
    .from("recommandations_assistants")
    .select("id, contact_id, nom_source, nom_cible, demande, created_at")
    .eq("gestionnaire_id", x.gestionnaireId)
    .eq("compte_cible_id", x.compteId)
    .is("ouverte_le", null)
    .gte("created_at", depuis)
    .order("created_at", { ascending: false })
    .limit(20);
  const lignes = (data ?? []) as { id: string; contact_id: string | null; nom_source: string; nom_cible: string; demande: string | null; created_at: string }[];
  if (!lignes.length) return false;
  const r = recommandationOuverte(lignes, x.contactId, x.texte, x.maintenant);
  if (!r) return false;
  const ligne = lignes.find((l) => l.id === r.id)!;
  const { data: maj } = await supabase
    .from("recommandations_assistants")
    .update({ ouverte_le: x.maintenant.toISOString(), conversation_ouverte_id: x.conversationId, contact_ouvert_id: x.contactId })
    .eq("id", r.id)
    .eq("gestionnaire_id", x.gestionnaireId)
    .is("ouverte_le", null)
    .select("id");
  if (!(maj ?? []).length) return false;
  if (ligne.contact_id !== x.contactId) {
    const memoire = await lireMemoireContact(supabase, x.gestionnaireId, x.contactId);
    await ecrireMemoire(supabase, x.gestionnaireId, x.contactId, ajouterRecommandation(memoire, { par: ligne.nom_source, vers: ligne.nom_cible, le: ligne.created_at, demande: ligne.demande }));
  }
  console.info("[collaboration] Conversation ouverte grâce à une recommandation", { recommandation: r.id, conversation: x.conversationId });
  return true;
}
