import type { SupabaseClient } from "@supabase/supabase-js";
import { libelleSecteur, MAX_SECTEUR_AUTRE, SECTEURS, type CodeSecteur } from "./profil-commun";

// ============================================================================
// Secteur d'activité verrouillé (migration 068). Le client le choisit une
// seule fois (questionnaire d'accueil, ou Profil de l'entreprise s'il n'en a
// pas encore) ; ensuite il peut seulement demander un changement à AkilAI.
// Seul un administrateur le change, depuis le backoffice, par la fonction
// changer_secteur_compte() (le déclencheur de la base refuse tout le reste).
// Le métier des assistants suit toujours le secteur du compte.
// ============================================================================

export const MESSAGE_SECTEUR_VERROUILLE = "Votre secteur d'activité est déjà choisi. Pour changer de métier, contactez AkilAI.";
export const MESSAGE_METIER_VERROUILLE = "Le métier de vos assistants est celui de votre entreprise. Pour changer de métier, contactez AkilAI.";

export type SecteurCompte = { code: CodeSecteur | null; libelle: string | null; metierProposeLe: string | null };

export async function lireSecteurCompte(supabase: SupabaseClient, gestionnaireId: string): Promise<SecteurCompte> {
  const { data } = await supabase.from("profils_entreprise").select("secteur_code, secteur_libelle, metier_propose_le").eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const ligne = data as { secteur_code: string | null; secteur_libelle: string | null; metier_propose_le: string | null } | null;
  const code = SECTEURS.find((s) => s.code === ligne?.secteur_code)?.code ?? null;
  return { code, libelle: ligne?.secteur_libelle ?? null, metierProposeLe: ligne?.metier_propose_le ?? null };
}

// Secteur demandé (code connu ; libellé libre pour « autre »).
export function lireSecteurDemande(corps: Record<string, unknown>): { ok: true; code: CodeSecteur; libelle: string } | { ok: false; erreur: string } {
  const code = SECTEURS.find((s) => s.code === corps.secteur_code)?.code;
  if (!code) return { ok: false, erreur: "Choisissez un secteur d'activité dans la liste." };
  if (code === "autre") {
    const libre = typeof corps.secteur_autre === "string" ? corps.secteur_autre.replace(/\s+/g, " ").trim().slice(0, MAX_SECTEUR_AUTRE) : "";
    if (!libre) return { ok: false, erreur: "Précisez le secteur d'activité." };
    return { ok: true, code, libelle: libre };
  }
  return { ok: true, code, libelle: libelleSecteur(code) ?? code };
}

export function libelleSecteurCompte(s: { code: string | null; libelle: string | null }) {
  if (!s.code) return "Non choisi";
  return s.libelle || libelleSecteur(s.code) || s.code;
}

// Demande de changement envoyée par le client : notification à chaque
// administrateur (une seule par compte et par 24 h).
export async function demanderChangementSecteur(
  supabase: SupabaseClient,
  gestionnaireId: string,
  corps: Record<string, unknown>
): Promise<{ ok: true; dejaEnvoyee: boolean } | { ok: false; erreur: string; status?: number }> {
  const demande = lireSecteurDemande(corps);
  if (!demande.ok) return demande;
  const actuel = await lireSecteurCompte(supabase, gestionnaireId);
  if (actuel.code === demande.code && (demande.code !== "autre" || actuel.libelle === demande.libelle)) return { ok: false, erreur: "C'est déjà le secteur de votre entreprise." };
  const lien = `/admin/clients/${gestionnaireId}#secteur`;
  const depuis = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recente } = await supabase.from("notifications").select("id").eq("type", "demande_changement_secteur").eq("lien", lien).gte("created_at", depuis).limit(1);
  if ((recente ?? []).length > 0) return { ok: true, dejaEnvoyee: true };
  const [{ data: admins, error }, { data: profil }] = await Promise.all([
    supabase.from("profils").select("id").eq("est_admin", true),
    supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle(),
  ]);
  if (error) {
    console.error("[entreprise] Lecture des administrateurs impossible", { code: error.code });
    return { ok: false, erreur: "Envoi de la demande impossible pour le moment. Réessayez.", status: 500 };
  }
  const motif = typeof corps.motif === "string" ? corps.motif.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  const nom = (profil as { nom?: string | null } | null)?.nom?.trim() || "Un compte client";
  const lignes = ((admins ?? []) as { id: string }[]).map((a) => ({
    gestionnaire_id: a.id,
    type: "demande_changement_secteur",
    titre: "Demande de changement de métier",
    message: `${nom} : ${libelleSecteurCompte(actuel)} → ${demande.libelle}${motif ? `. Motif : ${motif}` : ""}`,
    lien,
  }));
  if (lignes.length > 0) {
    const { error: err } = await supabase.from("notifications").insert(lignes);
    if (err) {
      console.error("[entreprise] Demande de changement de secteur non envoyée", { code: err.code });
      return { ok: false, erreur: "Envoi de la demande impossible pour le moment. Réessayez.", status: 500 };
    }
  }
  return { ok: true, dejaEnvoyee: false };
}

// Changement par un administrateur : secteur changé (fonction de la base),
// trace dans le journal d'activité du compte, et, si demandé, nouveau
// modèle proposé aux assistants (bandeau côté client, rien n'est modifié).
// Les modules et les assistants ne sont jamais modifiés automatiquement.
export async function changerSecteurParAdmin(
  supabase: SupabaseClient,
  adminId: string,
  gestionnaireId: string,
  corps: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; erreur: string; status?: number }> {
  const demande = lireSecteurDemande(corps);
  if (!demande.ok) return demande;
  const proposer = corps.proposerModele === true;
  const { error } = await supabase.rpc("changer_secteur_compte", { p_gestionnaire: gestionnaireId, p_code: demande.code, p_libelle: demande.libelle, p_proposer_modele: proposer });
  if (error) {
    console.error("[admin] Changement de secteur impossible", { code: error.code });
    return { ok: false, erreur: "Changement du secteur impossible pour le moment.", status: 500 };
  }
  const { error: errJournal } = await supabase
    .from("journal_activite")
    .insert({ gestionnaire_id: gestionnaireId, utilisateur_id: adminId, role: "administrateur", action: proposer ? "secteur.changer_modele_propose" : "secteur.changer", cible_type: "secteur", cible_id: null });
  if (errJournal) console.error("[admin] Journal du changement de secteur non écrit", { code: errJournal.code });
  if (proposer) {
    await supabase.from("notifications").insert({
      gestionnaire_id: gestionnaireId,
      type: "modele_metier_propose",
      titre: "Nouveau modèle de métier disponible",
      message: `Le métier de votre entreprise est maintenant « ${demande.libelle} ». Vous pouvez appliquer le nouveau modèle à vos assistants, sans rien perdre.`,
      lien: "/dashboard/assistants",
    });
  }
  return { ok: true };
}
