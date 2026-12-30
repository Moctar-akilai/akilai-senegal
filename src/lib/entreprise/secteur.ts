import type { SupabaseClient } from "@supabase/supabase-js";
import { libelleSecteur, MAX_SECTEUR_AUTRE, SECTEURS, type CodeSecteur } from "./profil-commun";

import { libelleMetier, metiersOuverts } from "@/lib/metiers/metiers";
import { modulesActifs } from "@/lib/publication/modules";

// ============================================================================
// Secteur et métiers du compte (migrations 068-069).
// - Le secteur (métier principal) se choisit une seule fois (questionnaire
//   d'accueil, ou Profil de l'entreprise s'il n'en a pas encore).
// - Chaque assistant a SON métier, fixé à la création puis verrouillé.
// - Un nouvel assistant se crée seulement dans un métier ouvert : le métier
//   principal, un métier ajouté par AkilAI (metiers_supplementaires) ou le
//   métier d'un module actif (restaurant, commerce).
// Seul un administrateur change le secteur, les métiers ouverts ou le métier
// d'un assistant, par des fonctions de la base (les déclencheurs refusent
// tout le reste), avec une trace dans le journal d'activité.
// ============================================================================

export const MESSAGE_SECTEUR_VERROUILLE = "Votre secteur d'activité est déjà choisi. Pour changer de métier, contactez AkilAI.";
export const MESSAGE_METIER_VERROUILLE = "Le métier d'un assistant est fixé à sa création. Pour le changer, contactez AkilAI.";
export const MESSAGE_METIER_A_CHOISIR = "Choisissez le métier de l'assistant.";
export const MESSAGE_METIER_NON_OUVERT = "Ce métier n'est pas encore ouvert sur votre compte. Utilisez « Ajouter un métier » pour le demander à AkilAI.";

export type SecteurCompte = { code: CodeSecteur | null; libelle: string | null; supplementaires: CodeSecteur[] };

export async function lireSecteurCompte(supabase: SupabaseClient, gestionnaireId: string): Promise<SecteurCompte> {
  const { data } = await supabase.from("profils_entreprise").select("secteur_code, secteur_libelle, metiers_supplementaires").eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const ligne = data as { secteur_code: string | null; secteur_libelle: string | null; metiers_supplementaires: string[] | null } | null;
  const code = SECTEURS.find((s) => s.code === ligne?.secteur_code)?.code ?? null;
  const supplementaires = (ligne?.metiers_supplementaires ?? []).filter((m): m is CodeSecteur => SECTEURS.some((s) => s.code === m));
  return { code, libelle: ligne?.secteur_libelle ?? null, supplementaires };
}

export async function lireMetiersOuverts(supabase: SupabaseClient, gestionnaireId: string): Promise<CodeSecteur[]> {
  const [s, modules] = await Promise.all([lireSecteurCompte(supabase, gestionnaireId), modulesActifs(supabase, gestionnaireId)]);
  return metiersOuverts(s.code, s.supplementaires, modules);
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
  const ajout = corps.nature === "ajout";
  const [actuel, ouverts] = await Promise.all([lireSecteurCompte(supabase, gestionnaireId), lireMetiersOuverts(supabase, gestionnaireId)]);
  if (ajout) {
    if (ouverts.includes(demande.code) && demande.code !== "autre") return { ok: false, erreur: "Ce métier est déjà ouvert sur votre compte." };
  } else if (actuel.code === demande.code && (demande.code !== "autre" || actuel.libelle === demande.libelle)) return { ok: false, erreur: "C'est déjà le secteur de votre entreprise." };
  const titre = ajout ? "Demande d'ajout de métier" : "Demande de changement de métier";
  const lien = `/admin/clients/${gestionnaireId}#secteur`;
  const depuis = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recente } = await supabase.from("notifications").select("id").eq("type", "demande_changement_secteur").eq("lien", lien).eq("titre", titre).gte("created_at", depuis).limit(1);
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
    titre,
    message: ajout
      ? `${nom} souhaite ajouter le métier « ${demande.libelle} » (métiers ouverts : ${ouverts.map(libelleMetier).join(", ")})${motif ? `. Motif : ${motif}` : ""}`
      : `${nom} : ${libelleSecteurCompte(actuel)} → ${demande.libelle}${motif ? `. Motif : ${motif}` : ""}`,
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

// Trace dans le journal d'activité du compte (jamais bloquante).
async function journaliser(supabase: SupabaseClient, gestionnaireId: string, adminId: string, action: string, cibleType: string, cibleId: string | null) {
  const { error } = await supabase
    .from("journal_activite")
    .insert({ gestionnaire_id: gestionnaireId, utilisateur_id: adminId, role: "administrateur", action: action.slice(0, 60), cible_type: cibleType, cible_id: cibleId });
  if (error) console.error("[admin] Journal d'activité non écrit", { action: action.split(":")[0], code: error.code });
}

// Changement du secteur (métier principal) par un administrateur. Les
// assistants gardent leur métier ; l'ancien secteur reste ouvert s'il est
// encore utilisé (fonction de la base). Modules jamais modifiés.
export async function changerSecteurParAdmin(
  supabase: SupabaseClient,
  adminId: string,
  gestionnaireId: string,
  corps: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; erreur: string; status?: number }> {
  const demande = lireSecteurDemande(corps);
  if (!demande.ok) return demande;
  const { error } = await supabase.rpc("changer_secteur_compte", { p_gestionnaire: gestionnaireId, p_code: demande.code, p_libelle: demande.libelle });
  if (error) {
    console.error("[admin] Changement de secteur impossible", { code: error.code });
    return { ok: false, erreur: "Changement du secteur impossible pour le moment.", status: 500 };
  }
  await journaliser(supabase, gestionnaireId, adminId, `secteur.changer:${demande.code}`, "secteur", null);
  return { ok: true };
}

// Ajout ou retrait d'un métier ouvert sur le compte (administrateur). Le
// retrait est refusé tant qu'un assistant utilise ce métier, et pour le
// métier principal (il se change avec le secteur).
export async function modifierMetiersParAdmin(
  supabase: SupabaseClient,
  adminId: string,
  gestionnaireId: string,
  corps: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; erreur: string; status?: number }> {
  const metier = SECTEURS.find((s) => s.code === corps.metier)?.code;
  const operation = corps.operation === "retirer" ? "retirer" : corps.operation === "ajouter" ? "ajouter" : null;
  if (!metier || !operation) return { ok: false, erreur: "Requête invalide." };
  const actuel = await lireSecteurCompte(supabase, gestionnaireId);
  let suivants = [...actuel.supplementaires];
  if (operation === "ajouter") {
    if (metier === actuel.code || suivants.includes(metier)) return { ok: false, erreur: "Ce métier est déjà ouvert sur ce compte." };
    suivants.push(metier);
  } else {
    if (metier === actuel.code) return { ok: false, erreur: "C'est le métier principal du compte : changez le secteur pour le remplacer." };
    if (!suivants.includes(metier)) return { ok: false, erreur: "Ce métier n'est pas ouvert sur ce compte." };
    const { count } = await supabase.from("automatisations").select("id", { count: "exact", head: true }).eq("gestionnaire_id", gestionnaireId).eq("metier_code", metier);
    if ((count ?? 0) > 0) return { ok: false, erreur: `Retrait impossible : ${count} assistant${(count ?? 0) > 1 ? "s utilisent" : " utilise"} encore ce métier.`, status: 409 };
    suivants = suivants.filter((m) => m !== metier);
  }
  const { error } = await supabase.rpc("modifier_metiers_compte", { p_gestionnaire: gestionnaireId, p_metiers: suivants });
  if (error) {
    console.error("[admin] Métiers du compte non modifiés", { code: error.code });
    return { ok: false, erreur: "Modification des métiers impossible pour le moment.", status: 500 };
  }
  await journaliser(supabase, gestionnaireId, adminId, `metier.${operation}:${metier}`, "metier", null);
  return { ok: true };
}

// Changement du métier d'un assistant (administrateur). Le nouveau métier est
// ouvert sur le compte s'il ne l'est pas. Option : proposer le nouveau modèle
// (bandeau « Appliquer un modèle de métier » côté client, rien n'est appliqué).
export async function changerMetierAssistantParAdmin(
  supabase: SupabaseClient,
  adminId: string,
  gestionnaireId: string,
  corps: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; erreur: string; status?: number }> {
  const metier = SECTEURS.find((s) => s.code === corps.metier)?.code;
  if (!metier || typeof corps.assistantId !== "string") return { ok: false, erreur: "Requête invalide." };
  const { data: assistant } = await supabase.from("automatisations").select("id, nom, metier_code").eq("id", corps.assistantId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (!assistant) return { ok: false, erreur: "Assistant introuvable.", status: 404 };
  if ((assistant as { metier_code: string | null }).metier_code === metier) return { ok: false, erreur: "C'est déjà le métier de cet assistant." };
  const actuel = await lireSecteurCompte(supabase, gestionnaireId);
  if (metier !== actuel.code && !actuel.supplementaires.includes(metier)) {
    const { error } = await supabase.rpc("modifier_metiers_compte", { p_gestionnaire: gestionnaireId, p_metiers: [...actuel.supplementaires, metier] });
    if (error) {
      console.error("[admin] Ouverture du métier impossible", { code: error.code });
      return { ok: false, erreur: "Changement du métier impossible pour le moment.", status: 500 };
    }
  }
  const proposer = corps.proposerModele === true;
  const { data: trouve, error } = await supabase.rpc("changer_metier_assistant", { p_gestionnaire: gestionnaireId, p_assistant: corps.assistantId, p_code: metier, p_proposer_modele: proposer });
  if (error || !trouve) {
    console.error("[admin] Changement du métier de l'assistant impossible", { code: error?.code });
    return { ok: false, erreur: "Changement du métier impossible pour le moment.", status: 500 };
  }
  await journaliser(supabase, gestionnaireId, adminId, `assistant.changer_metier:${metier}`, "assistant", corps.assistantId);
  if (proposer) {
    await supabase.from("notifications").insert({
      gestionnaire_id: gestionnaireId,
      type: "modele_metier_propose",
      titre: "Nouveau modèle de métier disponible",
      message: `Le métier de l'assistant « ${(assistant as { nom: string }).nom} » est maintenant « ${libelleMetier(metier)} ». Vous pouvez appliquer le modèle correspondant, sans rien perdre.`,
      lien: `/dashboard/assistants/${corps.assistantId}`,
    });
  }
  return { ok: true };
}
