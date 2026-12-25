import { after, NextResponse } from "next/server";
import { rafraichirAvatarsDuGestionnaire } from "@/lib/comptes/avatars";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  annulerPublication,
  changerDate,
  confirmerPublication,
  demanderValidation,
  enregistrerPublication,
  ErreurPublication,
  lirePublication,
  publierMaintenant,
  reessayerPublication,
  renvoyerTiktokEnBrouillon,
  refuserPublication,
  supprimerPublication,
  validerPublication,
  verifierPublication,
} from "@/lib/publication/publications";
import { ErreurMedia, finaliserImport, modifierEtiquettes, preparerImport, supprimerMedia } from "@/lib/publication/medias";
import { lireReglagesPublication } from "@/lib/publication/modules";
import { creerDossier, deplacerMedias, renommerDossier, supprimerDossier } from "@/lib/publication/dossiers";
import { connecterComptesChoisis, deconnecterComptePublication, ErreurCompte, jetonValide, lireComptePublication } from "@/lib/publication/comptes/comptes";
import { lireInfosCreateurTiktok } from "@/lib/publication/comptes/fournisseurs";
import { messageErreurCreateurTiktok } from "@/lib/publication/tiktok-direct";
import { tiktokAudite } from "@/lib/publication/comptes/limites";

// ============================================================================
// Actions du dashboard pour le module de publication (migration 033).
// Appelé par /api/dashboard/write : le gestionnaire vient toujours de la
// session ; chaque fonction appelée filtre par gestionnaire_id et refuse si le
// module n'est pas actif pour le compte.
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string; details?: unknown };

function erreur(message: string, status = 400, details?: unknown) {
  return NextResponse.json<Reponse>({ ok: false, error: message, ...(details ? { details } : {}) }, { status });
}

function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

export const PREFIXES_ACTIONS_PUBLICATION = ["publication.", "media.", "comptePublication.", "parametres.setValidationPublication"];

export function estActionPublication(action: string) {
  return PREFIXES_ACTIONS_PUBLICATION.some((p) => action.startsWith(p));
}

export async function traiterActionPublication(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient) {
  const acteur = { id: gestionnaireId };
  try {
    if (action.startsWith("comptePublication.")) {
      // Comptes de publication : réservés aux comptes dont le module est actif.
      const reglages = await lireReglagesPublication(supabase, gestionnaireId);
      if (!reglages.moduleActif) return erreur("Le module de publication n'est pas activé pour votre compte.", 403);
    }
    switch (action) {
      case "comptePublication.connecter":
      {
        const resultat = await connecterComptesChoisis(supabase, gestionnaireId, body.attenteId, body.ids);
        // Avatars des comptes connectés, après la réponse.
        after(() => rafraichirAvatarsDuGestionnaire(supabase, gestionnaireId).catch(() => undefined));
        return ok(resultat);
      }
      case "comptePublication.deconnecter":
        await deconnecterComptePublication(supabase, gestionnaireId, body.id);
        return ok(undefined);
      case "comptePublication.infosTiktok": {
        // Règles d'interface TikTok : nom du compte, confidentialités proposées,
        // interactions désactivées et durée maximale, relus avant chaque publication.
        if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/.test(body.id)) return erreur("Compte invalide.");
        const compte = await lireComptePublication(supabase, gestionnaireId, body.id);
        if (!compte || compte.canal !== "tiktok") return erreur("Compte TikTok introuvable.", 404);
        try {
          const infos = await lireInfosCreateurTiktok(await jetonValide(supabase, compte));
          return ok({ ...infos, audite: tiktokAudite() });
        } catch (e) {
          const { message, statut } = messageErreurCreateurTiktok(e);
          return erreur(message, statut);
        }
      }
      case "publication.enregistrer":
        return ok(await enregistrerPublication(supabase, acteur, body));
      case "publication.verifier": {
        const reglages = await lireReglagesPublication(supabase, gestionnaireId);
        const { publication, versions } = await lirePublication(supabase, gestionnaireId, body.id);
        return ok(await verifierPublication(supabase, publication, versions, reglages));
      }
      case "publication.envoyer":
        return ok(await demanderValidation(supabase, acteur, body.id, {}, body.immediat === true));
      case "publication.publierMaintenant":
        return ok(await publierMaintenant(supabase, acteur, body.id));
      case "publication.valider":
        return ok(await validerPublication(supabase, acteur, body.id, body.commentaire));
      case "publication.refuser":
        return ok(await refuserPublication(supabase, acteur, body.id, body.commentaire));
      case "publication.changerDate":
        return ok(await changerDate(supabase, acteur, body));
      case "publication.annuler":
        return ok(await annulerPublication(supabase, acteur, body.id));
      case "publication.supprimer":
        await supprimerPublication(supabase, acteur, body.id);
        return ok(undefined);
      case "publication.reessayer":
        return ok(await reessayerPublication(supabase, acteur, body.id));
      case "publication.renvoyerTiktokBrouillon":
        return ok(await renvoyerTiktokEnBrouillon(supabase, acteur, body.id));
      case "publication.confirmer":
        return ok(await confirmerPublication(supabase, acteur, body.versionId));
      case "media.preparerImport":
        return ok(await preparerImport(supabase, gestionnaireId, { typeMime: body.typeMime, taille: body.taille, nomFichier: body.nomFichier, etiquettes: body.etiquettes, dossierId: body.dossierId }));
      case "media.finaliserImport": {
        const media = await finaliserImport(supabase, gestionnaireId, body.id);
        return ok({ id: media.id, type: media.type, statut: media.statut });
      }
      // Dossiers de la médiathèque (migration 070).
      case "media.dossier.creer":
        return ok(await creerDossier(supabase, gestionnaireId, { nom: body.nom, parentId: body.parentId }));
      case "media.dossier.renommer":
        await renommerDossier(supabase, gestionnaireId, { id: body.id, nom: body.nom });
        return ok(undefined);
      case "media.dossier.supprimer":
        await supprimerDossier(supabase, gestionnaireId, body.id);
        return ok(undefined);
      case "media.deplacer":
        return ok(await deplacerMedias(supabase, gestionnaireId, { ids: body.ids, dossierId: body.dossierId }));
      case "media.setEtiquettes":
        return ok(await modifierEtiquettes(supabase, gestionnaireId, body.id, body.etiquettes));
      case "media.supprimer":
        await supprimerMedia(supabase, gestionnaireId, body.id);
        return ok(undefined);
      case "parametres.setValidationPublication": {
        if (typeof body.actif !== "boolean") return erreur("Valeur invalide.");
        const reglages = await lireReglagesPublication(supabase, gestionnaireId);
        if (!reglages.moduleActif) return erreur("Le module de publication n'est pas activé pour votre compte.", 403);
        const { error } = await supabase
          .from("parametres_compte")
          .update({ validation_publication: body.actif })
          .eq("gestionnaire_id", gestionnaireId);
        if (error) return erreur("Enregistrement impossible.", 500);
        return ok(undefined);
      }
      default:
        return erreur("Action inconnue.");
    }
  } catch (e) {
    if (e instanceof ErreurPublication) return erreur(e.message, e.statut, e.details);
    if (e instanceof ErreurMedia) return erreur(e.message, e.statut);
    if (e instanceof ErreurCompte) return erreur(e.message, e.statut);
    console.error("[publication] Action impossible", { action, erreur: (e as Error)?.name });
    return erreur("Une erreur est survenue.", 500);
  }
}
