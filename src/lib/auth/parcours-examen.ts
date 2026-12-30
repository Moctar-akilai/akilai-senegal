// ============================================================================
// Parcours d'examen : un compte de démonstration remis aux examinateurs d'une
// plateforme (LinkedIn, Community Management API) ne voit que le parcours
// examiné. Réglé uniquement côté serveur dans auth.users.raw_app_meta_data
// (« parcours_examen »), que l'utilisateur ne peut pas modifier : lu sans
// requête de plus par le middleware (getUser) et par les pages.
//
// Parcours « linkedin » :
// - pages : Publications (calendrier, éditeur, médiathèque) et Paramètres ;
//   le reste du dashboard redirige vers /dashboard/publication ;
// - Paramètres : compte, comptes de publication (LinkedIn page seule),
//   sécurité ; ni WhatsApp, ni Facebook/Instagram ;
// - éditeur : réseau LinkedIn seul ;
// - actions : publication, médiathèque, comptes de publication LinkedIn
//   page, notifications, nom et mot de passe du compte ; tout le reste est
//   refusé côté serveur ;
// - pas de pastille de crédits.
// Module sans dépendance serveur (utilisé par le middleware).
// ============================================================================

export type ParcoursExamen = "linkedin";

export function parcoursExamenDe(user: { app_metadata?: Record<string, unknown> | null } | null | undefined): ParcoursExamen | null {
  return user?.app_metadata?.parcours_examen === "linkedin" ? "linkedin" : null;
}

const PAGES: Record<ParcoursExamen, string[]> = {
  linkedin: ["/dashboard/publication", "/dashboard/parametres"],
};

export const ACCUEIL_PARCOURS: Record<ParcoursExamen, string> = { linkedin: "/dashboard/publication" };

export function pageAutorisee(parcours: ParcoursExamen, chemin: string) {
  return PAGES[parcours].some((p) => chemin === p || chemin.startsWith(`${p}/`));
}

// Réseaux de publication et fournisseurs de comptes proposés.
export const RESEAUX_PARCOURS: Record<ParcoursExamen, string[]> = { linkedin: ["linkedin"] };
export const FOURNISSEURS_PARCOURS: Record<ParcoursExamen, string[]> = { linkedin: ["linkedin"] };

const ACTIONS: Record<ParcoursExamen, { exactes: string[]; prefixes: string[] }> = {
  linkedin: {
    exactes: ["compte.update", "compte.updatePassword", "compte.setLangue", "comptePublication.connecter", "comptePublication.deconnecter", "parametres.setValidationPublication"],
    prefixes: ["publication.", "media.", "notification."],
  },
};

export function actionAutorisee(parcours: ParcoursExamen, action: string) {
  const a = ACTIONS[parcours];
  return a.exactes.includes(action) || a.prefixes.some((p) => action.startsWith(p));
}

// Versions envoyées par l'éditeur : seulement les réseaux du parcours.
export function versionsAutorisees(parcours: ParcoursExamen, versions: unknown) {
  if (!Array.isArray(versions)) return true;
  return versions.every((v) => RESEAUX_PARCOURS[parcours].includes(String((v as { reseau?: unknown })?.reseau)));
}
