import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { validerProfil } from "@/lib/entreprise/profil-commun";
import { ecrireProfilEntreprise } from "@/lib/entreprise/profil";
import { estFuseau } from "@/lib/fuseau";
import { validerNomEntreprise } from "@/lib/entreprise/identite-commun";
import { enregistrerLogo, ErreurLogo, supprimerLogo } from "@/lib/entreprise/identite";
import { demanderChangementSecteur, lireSecteurCompte, MESSAGE_SECTEUR_VERROUILLE } from "@/lib/entreprise/secteur";

// ============================================================================
// Actions du profil de l'entreprise et du démarrage guidé (migration 038) :
// - entreprise.enregistrerProfil : réponses du questionnaire (accueil ou
//   Paramètres → Profil de l'entreprise) ;
//   Le secteur se choisit une seule fois : ensuite, un secteur différent est
//   refusé (403) et le secteur enregistré est gardé (migration 068) ;
// - entreprise.demanderChangementSecteur : demande envoyée aux admins ;
// - entreprise.nom / entreprise.logo / entreprise.supprimerLogo : identité
//   affichée en haut de la barre latérale (migration 070) ;
// - entreprise.passerQuestionnaire : bouton « Passer » ;
// - demarrage.masquer : carte « Démarrage » masquée avant la fin ;
// - demarrage.terminerVu : félicitations vues, la carte disparaît.
// Toujours sur la ligne du compte de la session (gestionnaireId).
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

export function estActionEntreprise(action: string) {
  return action.startsWith("entreprise.") || action.startsWith("demarrage.");
}

export async function traiterActionEntreprise(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient) {
  const maintenant = new Date().toISOString();
  let valeurs: Record<string, unknown>;
  switch (action) {
    case "entreprise.enregistrerProfil": {
      const resultat = validerProfil(body);
      if (!resultat.ok) return erreur(resultat.erreur);
      valeurs = { ...resultat.profil, questionnaire_rempli_le: maintenant };
      const secteur = await lireSecteurCompte(supabase, gestionnaireId);
      if (secteur.code) {
        const envoye = resultat.profil.secteur_code;
        const different = envoye !== null && (envoye !== secteur.code || (envoye === "autre" && resultat.profil.secteur_libelle !== secteur.libelle));
        if (different) return erreur(MESSAGE_SECTEUR_VERROUILLE, 403);
        delete valeurs.secteur_code;
        delete valeurs.secteur_libelle;
      }
      // Fuseau choisi au questionnaire d'accueil (migration 067) : fuseau du
      // compte, confirmé (le démarrage guidé ne le demande plus).
      if (body.fuseau !== undefined && body.fuseau !== null && body.fuseau !== "") {
        if (!estFuseau(body.fuseau)) return erreur("Fuseau horaire inconnu : choisissez-le dans la liste.");
        const { error } = await supabase.from("parametres_compte").update({ fuseau_horaire: body.fuseau, fuseau_confirme_le: maintenant }).eq("gestionnaire_id", gestionnaireId);
        if (error) return erreur("Enregistrement du fuseau horaire impossible.", 500);
      }
      break;
    }
    case "entreprise.demanderChangementSecteur": {
      const r = await demanderChangementSecteur(supabase, gestionnaireId, body);
      if (!r.ok) return erreur(r.erreur, r.status ?? 400);
      return NextResponse.json<Reponse<{ dejaEnvoyee: boolean }>>({ ok: true, data: { dejaEnvoyee: r.dejaEnvoyee } });
    }
    case "entreprise.nom": {
      const r = validerNomEntreprise(body.nom);
      if (!r.ok) return erreur(r.erreur);
      valeurs = { nom_entreprise: r.nom };
      break;
    }
    case "entreprise.logo":
    case "entreprise.supprimerLogo":
      try {
        if (action === "entreprise.logo") await enregistrerLogo(supabase, gestionnaireId, body.image);
        else await supprimerLogo(supabase, gestionnaireId);
        return NextResponse.json<Reponse>({ ok: true, data: undefined });
      } catch (e) {
        if (e instanceof ErreurLogo) return erreur(e.message, e.statut);
        throw e;
      }
    case "entreprise.passerQuestionnaire":
      valeurs = { questionnaire_passe_le: maintenant };
      break;
    case "demarrage.masquer":
      valeurs = { demarrage_masque_le: maintenant };
      break;
    case "demarrage.terminerVu":
      valeurs = { demarrage_termine_vu_le: maintenant };
      break;
    default:
      return erreur("Action inconnue.");
  }
  const err = await ecrireProfilEntreprise(supabase, gestionnaireId, valeurs);
  if (err) {
    console.error("[entreprise] Écriture du profil impossible", err.message);
    return erreur("Enregistrement impossible pour le moment. Réessayez.", 500);
  }
  return NextResponse.json<Reponse>({ ok: true, data: undefined });
}
