import { createClient } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { parcoursExamenDe } from "./parcours-examen";
import { COOKIE_LANGUE, langueDe } from "@/lib/i18n/langue";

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
  // compteExamen : compte de démonstration remis aux examinateurs (parcours
  // limité, ou app_metadata.compte_examen pour meta-review, migration 070) :
  // il garde les écrans d'avant (accueil, barre latérale, médiathèque…).
  const parcoursExamen = parcoursExamenDe(user);
  const compteExamen = parcoursExamen !== null || user.app_metadata?.compte_examen === true;
  // langue : préférence de la personne (user_metadata.langue), sinon cookie,
  // sinon français.
  const langue = langueDe(user, (await cookies()).get(COOKIE_LANGUE)?.value ?? null);
  return { id: user.id, utilisateurId: user.id, parcoursExamen, compteExamen, langue };
}
