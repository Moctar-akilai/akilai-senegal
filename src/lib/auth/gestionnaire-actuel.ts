import { createClient } from "@/lib/supabase/server";
import { parcoursExamenDe } from "./parcours-examen";

// Résout le gestionnaire actuellement authentifié à partir de la session
// Supabase (cookies lus par @/lib/supabase/server). Utilisée par toutes
// les pages et routes API du dashboard comme source unique du
// gestionnaire courant.
//
// Les pages du dashboard sont protégées en amont par src/middleware.ts
// (redirection vers /login si aucune session), donc ce cas ne devrait
// normalement jamais se produire depuis une page — cette vérification
// protège malgré tout un appel direct à une route API sans session.
export async function getGestionnaireActuel() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new Error("Aucun utilisateur authentifié.");
  }

  // parcoursExamen : compte de démonstration limité (app_metadata, réglé
  // côté serveur seulement).
  // utilisateurId : la personne connectée (aujourd'hui toujours le
  // propriétaire du compte ; distinct de id quand les équipes arriveront).
  return { id: user.id, utilisateurId: user.id, parcoursExamen: parcoursExamenDe(user) };
}
