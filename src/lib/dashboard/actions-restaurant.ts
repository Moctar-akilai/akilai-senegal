import { lireEtablissementCommande } from "@/lib/restaurant/commandes";
import { assurerModelesSuivi } from "@/lib/restaurant/modeles-suivi";
import { enregistrerFidelisation, ErreurFidelisation, preparerRelance, signalerReclamation } from "@/lib/restaurant/fidelisation";
import { MESSAGE_NUMERO_REQUIS } from "@/lib/restaurant/commandes-commun";
import { annulerGesteReclamation, ErreurReclamation, refuserGesteReclamation, validerGesteReclamation } from "@/lib/restaurant/reclamations";
import { apercuFlow, configurerFlow, enregistrerSuggestions, ErreurFlow, validerSuggestions } from "@/lib/restaurant/flows/flows";
import { lireVersionFlow } from "@/lib/restaurant/flows/flow-commun";
import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { modulesActifs } from "@/lib/publication/modules";
import {
  abandonnerImport,
  analyserImport,
  attribuerPhoto,
  changerStatut,
  enregistrerBrouillon,
  enregistrerCategorie,
  enregistrerEtablissement,
  enregistrerFormule,
  enregistrerGroupe,
  enregistrerProduit,
  ErreurMenu,
  exporterCsv,
  importerCsv,
  lancerImport,
  ordonnerCategories,
  ordonnerFormules,
  ordonnerGroupes,
  ordonnerProduits,
  preparerImport,
  preparerPhotos,
  retirerPhoto,
  supprimerCategorie,
  supprimerEtablissement,
  supprimerFormule,
  supprimerGroupe,
  supprimerProduit,
  validerImport,
} from "@/lib/restaurant/menu";
import {
  accepterCommande,
  ajouterTables,
  changerPause,
  changerStatutCommande,
  enregistrerReglagesCommande,
  ErreurCommande,
  marquerCourseCommandee,
  enregistrerLivreur,
  marquerRemboursee,
  marquerPayee,
  refuserCommande,
  renommerTable,
  renvoyerCourse,
  supprimerTable,
} from "@/lib/restaurant/commandes";
import { connecterComptePaiement, deconnecterComptePaiement, enregistrerClePubliable, ErreurPaiement } from "@/lib/restaurant/paiements/paiements";
import { changerEnvoiCommandes, changerImportCatalogue, changerSourceMenu, deconnecterHubrise, ErreurConnexionHubrise } from "@/lib/restaurant/hubrise/connexion";
import { synchroniserMaintenant } from "@/lib/restaurant/hubrise/synchro";
import { changerHorairesCaisse, relireLocation } from "@/lib/restaurant/hubrise/location";
import { renvoyerCommandeCaisse } from "@/lib/restaurant/hubrise/commandes-caisse";
import { connecterUber, deconnecterUber, ErreurCompteUber, modifierUber } from "@/lib/restaurant/uber/compte";
import { connecterStuart, deconnecterStuart, ErreurCompteStuart, modifierStuart } from "@/lib/restaurant/stuart/compte";
import { annulerCourse, creerCourse, ErreurCourse } from "@/lib/restaurant/livraison/courses";

// ============================================================================
// Module Restaurant, étape R1-a (migration 044) : actions du menu. Refusées
// si le module « restaurant » n'est pas actif pour le compte (backoffice) et
// pour les comptes d'examen (liste blanche de parcours-examen.ts).
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}
function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

export function estActionRestaurant(action: string) {
  return action.startsWith("restaurant.");
}

export async function traiterActionRestaurant(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient) {
  if (!(await modulesActifs(supabase, gestionnaireId)).includes("restaurant")) {
    return erreur("Le module Restaurant n'est pas activé sur votre compte.", 403);
  }
  try {
    return await traiter(action, body, gestionnaireId, supabase);
  } catch (e) {
    if (e instanceof ErreurFidelisation) return erreur(e.message, e.statut);
    if (e instanceof ErreurMenu || e instanceof ErreurCommande || e instanceof ErreurPaiement || e instanceof ErreurConnexionHubrise || e instanceof ErreurCompteUber || e instanceof ErreurCompteStuart || e instanceof ErreurCourse) return erreur(e.message, e.status);
    console.error("[restaurant] Action en échec", { action, erreur: (e as Error)?.name });
    return erreur("Action impossible pour le moment.", 500);
  }
}

async function traiter(action: string, body: Record<string, unknown>, g: string, supabase: SupabaseClient) {
  switch (action) {
    // R1-b : réglages de commande, pause, tables, écran Commandes.
    case "restaurant.reglagesCommande.enregistrer": {
      await enregistrerReglagesCommande(supabase, g, body);
      // Ton ou numéro changé : modèles de suivi au bon ton créés et soumis.
      if (body.section === "experience" || body.section === "commande") {
        after(async () => {
          const e = await lireEtablissementCommande(supabase, g, body.etablissement_id).catch(() => null);
          if (e?.reglages.commandes_actives && e.reglages.channel_account_id) {
            await assurerModelesSuivi(supabase, { gestionnaireId: g, channelAccountId: e.reglages.channel_account_id, tutoiement: e.reglages.experience.ton !== "vouvoiement" }).catch(() => undefined);
          }
        });
      }
      return ok(undefined);
    }
    // R4 : fidélisation (avis Google, seuils des segments automatiques,
    // relance des clients inactifs, réclamation sur une commande).
    case "restaurant.fidelisation.enregistrer": {
      const r = await enregistrerFidelisation(supabase, g, body);
      // Demande d'avis activée : modèles au ton de l'établissement créés et
      // soumis (repli hors fenêtre de 24 h).
      if (r.fidelisation.avis.actif && r.etablissement.channel_account_id) {
        const channelAccountId = r.etablissement.channel_account_id;
        after(async () => {
          const e = await lireEtablissementCommande(supabase, g, r.etablissement.id).catch(() => null);
          await assurerModelesSuivi(supabase, { gestionnaireId: g, channelAccountId, tutoiement: e?.reglages.experience.ton !== "vouvoiement", avis: true }).catch(() => undefined);
        });
      }
      return ok(undefined);
    }
    case "restaurant.relance.preparer":
      return ok(await preparerRelance(supabase, g, body));
    case "restaurant.commande.reclamation":
      await signalerReclamation(supabase, g, body);
      return ok(undefined);
    // Migration 061 : décision de l'équipe sur un geste de réclamation.
    case "restaurant.reclamation.valider":
    case "restaurant.reclamation.refuser":
    case "restaurant.reclamation.annulerGeste":
      try {
        if (action === "restaurant.reclamation.valider") return ok(await validerGesteReclamation(supabase, g, body.id));
        if (action === "restaurant.reclamation.refuser") return ok(await refuserGesteReclamation(supabase, g, body.id));
        return ok(await annulerGesteReclamation(supabase, g, body.id));
      } catch (x) {
        if (x instanceof ErreurReclamation) return erreur(x.message, x.statut);
        throw x;
      }
    // R1-d : menu WhatsApp (Flow) et suggestions de départ du numéro de
    // l'établissement.
    case "restaurant.flow.configurer": {
      const e = await lireEtablissementCommande(supabase, g, body.etablissement_id);
      if (!e.reglages.channel_account_id) return erreur(MESSAGE_NUMERO_REQUIS);
      try {
        // Menu à listes (v5, par défaut) ou menu classique (v3).
        return ok(await configurerFlow(supabase, g, e.reglages.channel_account_id, {}, lireVersionFlow(body.version)));
      } catch (x) {
        if (x instanceof ErreurFlow) return erreur(x.message, 409);
        throw x;
      }
    }
    case "restaurant.flow.apercu": {
      const e = await lireEtablissementCommande(supabase, g, body.etablissement_id);
      if (!e.reglages.channel_account_id) return erreur(MESSAGE_NUMERO_REQUIS);
      try {
        return ok(await apercuFlow(supabase, g, e.reglages.channel_account_id));
      } catch (x) {
        if (x instanceof ErreurFlow) return erreur(x.message, 409);
        throw x;
      }
    }
    case "restaurant.suggestions.enregistrer": {
      const e = await lireEtablissementCommande(supabase, g, body.etablissement_id);
      if (!e.reglages.channel_account_id) return erreur(MESSAGE_NUMERO_REQUIS);
      const v = validerSuggestions(body.suggestions);
      if ("erreur" in v) return erreur(v.erreur);
      try {
        return ok(await enregistrerSuggestions(supabase, g, e.reglages.channel_account_id, v.suggestions));
      } catch (x) {
        if (x instanceof ErreurFlow) return erreur(x.message, 409);
        throw x;
      }
    }
    case "restaurant.pause":
      return ok(await changerPause(supabase, g, body));
    case "restaurant.table.ajouter":
      return ok(await ajouterTables(supabase, g, body));
    case "restaurant.table.renommer":
      await renommerTable(supabase, g, body);
      return ok(undefined);
    case "restaurant.table.supprimer":
      await supprimerTable(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.commande.accepter":
      return ok(await accepterCommande(supabase, g, body));
    case "restaurant.commande.refuser":
      return ok(await refuserCommande(supabase, g, body));
    case "restaurant.commande.statut":
      return ok(await changerStatutCommande(supabase, g, body));
    case "restaurant.commande.payee":
      await marquerPayee(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.commande.remboursee":
      await marquerRemboursee(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.paiement.connecter":
      return ok(await connecterComptePaiement(supabase, g, body));
    case "restaurant.paiement.clePubliable":
      return ok(await enregistrerClePubliable(supabase, g, body));
    case "restaurant.paiement.deconnecter":
      await deconnecterComptePaiement(supabase, g, body);
      return ok(undefined);
    // AkilAI Connect : caisse via HubRise (migration 047).
    case "restaurant.hubrise.deconnecter":
      await deconnecterHubrise(supabase, g, body.etablissementId);
      return ok(undefined);
    case "restaurant.hubrise.source": {
      const source = await changerSourceMenu(supabase, g, body.etablissementId, body.source);
      // Première synchronisation en arrière-plan (catalogue parfois long).
      if (source === "hubrise") after(() => synchroniserMaintenant(supabase, g, body.etablissementId).then(() => undefined));
      return ok({ source });
    }
    case "restaurant.hubrise.envoyerCommandes":
      await changerEnvoiCommandes(supabase, g, body.etablissementId, body.actif);
      return ok(undefined);
    case "restaurant.hubrise.importCatalogue":
      return ok({ auto: await changerImportCatalogue(supabase, g, body.etablissementId, body.auto) });
    case "restaurant.hubrise.synchroniser": {
      const r = await synchroniserMaintenant(supabase, g, body.etablissementId);
      return r.ok ? ok(r) : erreur(r.erreur, 409);
    }
    // Horaires et temps de préparation de la caisse (migration 073).
    case "restaurant.hubrise.horairesCaisse": {
      const r = await changerHorairesCaisse(supabase, g, body.etablissementId, body.actif);
      return r.ok ? ok(r) : erreur(r.erreur, 502);
    }
    case "restaurant.hubrise.relireLocation": {
      const r = await relireLocation(supabase, g, body.etablissementId);
      return r.ok ? ok(r) : erreur(r.erreur, 502);
    }
    case "restaurant.commande.renvoyerCaisse": {
      const r = await renvoyerCommandeCaisse(supabase, g, body.id);
      return r.ok ? ok({ resultat: r.resultat }) : erreur(r.erreur, 409);
    }
    // AkilAI Connect : livraison par Uber Direct (migration 048).
    case "restaurant.uber.connecter":
      return ok(await connecterUber(supabase, g, body));
    case "restaurant.uber.modifier":
      await modifierUber(supabase, g, body);
      return ok(undefined);
    case "restaurant.uber.deconnecter":
      await deconnecterUber(supabase, g, body);
      return ok(undefined);
    // AkilAI Connect : livraison par Stuart (migration 049).
    case "restaurant.stuart.connecter":
      return ok(await connecterStuart(supabase, g, body));
    case "restaurant.stuart.modifier":
      return ok(await modifierStuart(supabase, g, body));
    case "restaurant.stuart.deconnecter":
      await deconnecterStuart(supabase, g, body);
      return ok(undefined);
    // Courses chez le prestataire de la commande (Uber Direct ou Stuart).
    case "restaurant.commande.creerCourse": {
      if (typeof body.id !== "string") return erreur("Commande invalide.");
      const c = await creerCourse(supabase, g, body.id, {}, true);
      return ok({ statut: c?.livraison_statut ?? null, prestataire: c?.livraison_prestataire ?? null });
    }
    case "restaurant.commande.annulerCourse":
      await annulerCourse(supabase, g, body.id, "restaurant");
      return ok(undefined);
    case "restaurant.commande.courseCommandee":
      await marquerCourseCommandee(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.commande.livreur":
      await enregistrerLivreur(supabase, g, body);
      return ok(undefined);
    case "restaurant.commande.envoyerLivreurs":
      return ok({ envoyes: await renvoyerCourse(supabase, g, body.id) });
    case "restaurant.etablissement.enregistrer":
      return ok(await enregistrerEtablissement(supabase, g, body));
    case "restaurant.etablissement.supprimer":
      await supprimerEtablissement(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.categorie.enregistrer":
      return ok(await enregistrerCategorie(supabase, g, body));
    case "restaurant.categorie.supprimer":
      await supprimerCategorie(supabase, g, body);
      return ok(undefined);
    case "restaurant.categorie.ordonner":
      await ordonnerCategories(supabase, g, body);
      return ok(undefined);
    case "restaurant.produit.enregistrer":
      return ok(await enregistrerProduit(supabase, g, body));
    case "restaurant.produit.supprimer":
      await supprimerProduit(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.produit.ordonner":
      await ordonnerProduits(supabase, g, body);
      return ok(undefined);
    case "restaurant.statut":
      await changerStatut(supabase, g, body);
      return ok(undefined);
    case "restaurant.groupe.enregistrer":
      return ok(await enregistrerGroupe(supabase, g, body));
    case "restaurant.groupe.supprimer":
      await supprimerGroupe(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.groupe.ordonner":
      await ordonnerGroupes(supabase, g, body);
      return ok(undefined);
    case "restaurant.formule.enregistrer":
      return ok(await enregistrerFormule(supabase, g, body));
    case "restaurant.formule.supprimer":
      await supprimerFormule(supabase, g, body.id);
      return ok(undefined);
    case "restaurant.formule.ordonner":
      await ordonnerFormules(supabase, g, body);
      return ok(undefined);
    case "restaurant.photos.preparer":
      return ok(await preparerPhotos(supabase, g, body));
    case "restaurant.photo.attribuer":
      return ok(await attribuerPhoto(supabase, g, body));
    case "restaurant.photo.retirer":
      await retirerPhoto(supabase, g, body);
      return ok(undefined);
    case "restaurant.csv.exporter":
      return ok(await exporterCsv(supabase, g, body.etablissementId));
    case "restaurant.csv.importer":
      return ok(await importerCsv(supabase, g, body));
    case "restaurant.import.preparer":
      return ok(await preparerImport(supabase, g, body));
    case "restaurant.import.lancer": {
      const id = await lancerImport(supabase, g, body.id);
      after(() => analyserImport(supabase, g, id));
      return ok({ id });
    }
    case "restaurant.import.enregistrer":
      await enregistrerBrouillon(supabase, g, body);
      return ok(undefined);
    case "restaurant.import.valider":
      return ok(await validerImport(supabase, g, body));
    case "restaurant.import.abandonner":
      await abandonnerImport(supabase, g, body.id);
      return ok(undefined);
    default:
      return erreur("Action inconnue.");
  }
}
