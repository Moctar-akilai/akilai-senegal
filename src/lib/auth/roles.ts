// ============================================================================
// Rôles pour les actions sensibles du dashboard. Aujourd'hui un compte = un
// seul accès (le propriétaire, dont l'id est celui du gestionnaire) ; les
// administrateurs d'AkilAI (profils.est_admin) sont aussi admis. Les futurs
// membres d'une équipe (phase 7) n'auront pas ces droits par défaut.
// ============================================================================

export type RoleSensible = "proprietaire" | "administrateur";

export function roleSensible(utilisateurId: string, gestionnaireId: string, estAdmin: boolean): RoleSensible | null {
  if (utilisateurId === gestionnaireId) return "proprietaire";
  if (estAdmin) return "administrateur";
  return null;
}

export const MESSAGE_ROLE_REQUIS = "Seuls le propriétaire du compte et les administrateurs peuvent supprimer un contact.";
