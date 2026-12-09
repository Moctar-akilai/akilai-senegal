import type { SupabaseClient } from "@supabase/supabase-js";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { appelGraph, ErreurGraph, identifiantsApp, type Requete } from "./graph";
import { abonnerPage, CHAMPS_PAGE, marquerAReconnecter } from "./connexion";

// ============================================================================
// Vérification de l'abonnement des Pages aux webhooks de l'app AkilAI Social.
//
// POST /{page}/subscribed_apps répond { success: true } même quand Meta ne
// retient pas tous les champs : on relit donc GET /{page}/subscribed_apps et
// on compare les champs abonnés pour NOTRE app (id = META_SOCIAL_APP_ID) aux
// champs attendus (CHAMPS_PAGE).
//
// - À la connexion : abonnement puis vérification ; un champ manquant est
//   enregistré dans meta_abonnement_erreur (carte du client, fiche admin).
// - Toutes les 6 h (job de reprise / surveillance, toutes les 10 min) et
//   toutes les 30 min tant qu'il y a une erreur : relecture ; si un champ
//   manque, nouvel abonnement puis relecture. Les champs constatés avant et
//   après sont gardés dans meta_diagnostic (sans secret) et journalisés
//   (identifiants techniques et noms de champs seulement).
// ============================================================================

export const INTERVALLE_VERIFICATION_MS = 6 * 60 * 60 * 1000;
export const INTERVALLE_SI_ERREUR_MS = 30 * 60 * 1000;

export type EtatAbonnement = {
  champs: string[];
  manquants: string[];
  // false : l'app n'apparaît pas du tout dans les applications de la Page.
  appInstallee: boolean;
};

export function champsManquants(champs: string[]) {
  return CHAMPS_PAGE.filter((c) => !champs.includes(c));
}

export async function lireAbonnementPage(pageId: string, jeton: string, requete?: Requete): Promise<EtatAbonnement> {
  const { appId } = identifiantsApp();
  const reponse = await appelGraph<{ data?: { id?: string; subscribed_fields?: unknown }[] }>(
    `${encodeURIComponent(pageId)}/subscribed_apps`,
    { jeton, requete }
  );
  const notreApp = (reponse.data ?? []).find((a) => a.id === appId);
  const champs = Array.isArray(notreApp?.subscribed_fields)
    ? (notreApp.subscribed_fields as unknown[]).filter((c): c is string => typeof c === "string")
    : [];
  return { champs, manquants: champsManquants(champs), appInstallee: !!notreApp };
}

export function messageErreurAbonnement(etat: EtatAbonnement) {
  if (!etat.appInstallee) return "Meta n'a pas enregistré l'abonnement d'AkilAI à cette Page : aucun message ni commentaire ne sera reçu.";
  const libelles: Record<string, string> = {
    messages: "messages Messenger",
    messaging_postbacks: "boutons Messenger",
    message_echoes: "réponses envoyées depuis Facebook",
    feed: "commentaires",
  };
  return `Abonnement incomplet chez Meta, non reçus : ${etat.manquants.map((c) => libelles[c] ?? c).join(", ")}.`;
}

export function messageErreurGraph(erreur: unknown) {
  if (erreur instanceof ErreurGraph) {
    if (erreur.code === 200 || erreur.code === 10) {
      return "Meta refuse l'abonnement de la Page (permission manquante). Reconnectez Facebook & Instagram en acceptant toutes les autorisations.";
    }
    return `Meta a refusé l'abonnement de la Page (code ${erreur.code ?? erreur.statut}).`;
  }
  return "Vérification de l'abonnement de la Page impossible.";
}

// Abonne la Page puis vérifie. Renvoie l'état relu (manquants vide si tout
// est bon). Lève ErreurGraph si Meta refuse l'abonnement ou la lecture.
export async function abonnerEtVerifier(pageId: string, jeton: string, requete?: Requete) {
  await abonnerPage(pageId, jeton, requete);
  return lireAbonnementPage(pageId, jeton, requete);
}

type LigneFacebook = {
  id: string;
  gestionnaire_id: string;
  page_id: string;
  nom: string | null;
  statut: string;
  jeton_chiffre: string | null;
  meta_abonnement_erreur: string | null;
  derniere_verification_le: string | null;
  meta_diagnostic: Record<string, unknown> | null;
};

export function verificationDue(l: Pick<LigneFacebook, "derniere_verification_le" | "meta_abonnement_erreur">, maintenant: Date) {
  if (!l.derniere_verification_le) return true;
  const ecart = maintenant.getTime() - new Date(l.derniere_verification_le).getTime();
  return ecart >= (l.meta_abonnement_erreur ? INTERVALLE_SI_ERREUR_MS : INTERVALLE_VERIFICATION_MS);
}

// Enregistre le résultat d'une vérification sur la ligne « facebook ».
export async function enregistrerVerification(
  supabase: SupabaseClient,
  ligne: { id: string; meta_diagnostic?: Record<string, unknown> | null },
  resultat: { erreur: string | null; constate?: string[] | null; apres?: string[] | null; code?: number | null },
  maintenant: Date
) {
  const diagnostic = {
    ...(ligne.meta_diagnostic ?? {}),
    abonnement_page: {
      verifie_le: maintenant.toISOString(),
      attendus: CHAMPS_PAGE,
      constates: resultat.constate ?? null,
      apres_reabonnement: resultat.apres ?? null,
      code_meta: resultat.code ?? null,
    },
  };
  const { error } = await supabase
    .from("channel_accounts")
    .update({
      derniere_verification_le: maintenant.toISOString(),
      meta_abonnement_erreur: resultat.erreur,
      ...(resultat.erreur ? {} : { meta_abonnement_le: maintenant.toISOString() }),
      meta_diagnostic: diagnostic,
    })
    .eq("id", ligne.id);
  if (error) console.error("[meta-social] Vérification de l'abonnement non enregistrée", { compte: ligne.id, code: error.code });
}

export type DependancesVerification = { requete?: Requete; maintenant?: Date };

// Vérifie (et répare si besoin) l'abonnement des Pages connectées dont la
// vérification est due. Appelée par le job de reprise.
export async function verifierAbonnementsPages(supabase: SupabaseClient, deps: DependancesVerification = {}) {
  const maintenant = deps.maintenant ?? new Date();
  const { data, error } = await supabase
    .from("channel_accounts")
    .select("id, gestionnaire_id, page_id, nom, statut, jeton_chiffre, meta_abonnement_erreur, derniere_verification_le, meta_diagnostic")
    .eq("canal", "facebook")
    .eq("statut", "en_ligne")
    .not("jeton_chiffre", "is", null);
  if (error) {
    console.error("[meta-social] Lecture des Pages à vérifier impossible", { code: error.code });
    return { verifiees: 0, reparees: 0, erreurs: 0 };
  }

  const bilan = { verifiees: 0, reparees: 0, erreurs: 0 };
  for (const ligne of (data ?? []) as LigneFacebook[]) {
    if (!verificationDue(ligne, maintenant)) continue;
    bilan.verifiees++;
    const jeton = dechiffrerCleApi(ligne.jeton_chiffre as string);
    let constate: EtatAbonnement | null = null;
    try {
      constate = await lireAbonnementPage(ligne.page_id, jeton, deps.requete);
      console.info("[meta-social] Abonnement constaté", {
        compte: ligne.id,
        page: ligne.page_id,
        app_installee: constate.appInstallee,
        champs: constate.champs,
        manquants: constate.manquants,
      });
      if (constate.manquants.length === 0) {
        await enregistrerVerification(supabase, ligne, { erreur: null, constate: constate.champs }, maintenant);
        continue;
      }
      const apres = await abonnerEtVerifier(ligne.page_id, jeton, deps.requete);
      console.info("[meta-social] Abonnement après réabonnement", {
        compte: ligne.id,
        page: ligne.page_id,
        champs: apres.champs,
        manquants: apres.manquants,
      });
      const erreur = apres.manquants.length === 0 ? null : messageErreurAbonnement(apres);
      if (erreur) bilan.erreurs++;
      else bilan.reparees++;
      await enregistrerVerification(supabase, ligne, { erreur, constate: constate.champs, apres: apres.champs }, maintenant);
    } catch (e) {
      if (e instanceof ErreurGraph && e.jetonInvalide) {
        await marquerAReconnecter(supabase, ligne);
        continue;
      }
      bilan.erreurs++;
      console.error("[meta-social] Vérification de l'abonnement impossible", {
        compte: ligne.id,
        code: e instanceof ErreurGraph ? e.code : undefined,
      });
      await enregistrerVerification(
        supabase,
        ligne,
        { erreur: messageErreurGraph(e), constate: constate?.champs ?? null, code: e instanceof ErreurGraph ? (e.code ?? null) : null },
        maintenant
      );
    }
  }
  return bilan;
}
