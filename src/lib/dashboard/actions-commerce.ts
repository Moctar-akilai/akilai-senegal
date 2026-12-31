import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { modulesActifs } from "@/lib/publication/modules";
import {
  ajouterPhoto,
  ajusterStock,
  apercuImport,
  changerStatut,
  enregistrerBoutique,
  enregistrerPhotos,
  enregistrerProduit,
  enregistrerRayon,
  ErreurCatalogue,
  exporterCatalogue,
  ordonnerRayons,
  preparerPhotos,
  supprimerBoutique,
  supprimerProduit,
  supprimerRayon,
  validerImport,
} from "@/lib/commerce/catalogue";
import { enregistrerReglagesBoutique, soumettreModelesBoutique } from "@/lib/commerce/reglages";
import { accepterCommande, changerPause, changerStatutCommande, enregistrerLivreur, ErreurCommande, marquerCourseCommandee, marquerPayee, marquerRemboursee, refuserCommande, renvoyerCourse } from "@/lib/restaurant/commandes";
import { apercuFlowBoutique, numeroBoutique, publierFlowBoutique } from "@/lib/commerce/flow";
import { signalerReclamation } from "@/lib/restaurant/fidelisation";
import { ErreurFlow } from "@/lib/restaurant/flows/flows";
import { ErreurMenu } from "@/lib/restaurant/menu";
import { connecterComptePaiement, deconnecterComptePaiement, enregistrerClePubliable, ErreurPaiement } from "@/lib/restaurant/paiements/paiements";
import { exigerBoutique } from "@/lib/commerce/catalogue";

// ============================================================================
// Module Commerce (migrations 083 et 085) : actions du catalogue, du stock,
// des commandes et de leurs réglages. Refusées si le module « commerce » n'est pas actif pour le compte et
// pour les comptes d'examen (liste blanche de parcours-examen.ts).
// ============================================================================

export const estActionCommerce = (action: string) => action.startsWith("commerce.");

export async function traiterActionCommerce(action: string, body: Record<string, unknown>, g: string, auteur: string, supabase: SupabaseClient) {
  if (!(await modulesActifs(supabase, g)).includes("commerce")) return NextResponse.json({ ok: false, error: "Le module Commerce n'est pas actif pour votre compte." }, { status: 403 });
  try {
    const data = await executer(action, body, g, auteur, supabase);
    return NextResponse.json({ ok: true, data });
  } catch (e) {
    if (e instanceof ErreurCatalogue) return NextResponse.json({ ok: false, error: e.message, details: e.champ ? { champ: e.champ } : undefined }, { status: e.statut });
    if (e instanceof ErreurCommande || e instanceof ErreurPaiement || e instanceof ErreurMenu) return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    if (e instanceof ErreurFlow) return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    console.error("[commerce] Action en erreur", { action, erreur: (e as Error)?.message });
    return NextResponse.json({ ok: false, error: "Une erreur est survenue. Réessayez." }, { status: 500 });
  }
}

// Une commande du Restaurant ne se traite pas depuis la boutique.
async function exigerCommandeBoutique(s: SupabaseClient, g: string, id: unknown) {
  const { data } = typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? await s.from("restaurant_commandes").select("id").eq("id", id).eq("gestionnaire_id", g).eq("metier", "commerce").maybeSingle() : { data: null };
  if (!data) throw new ErreurCommande("Commande introuvable.", 404);
}

async function executer(action: string, body: Record<string, unknown>, g: string, auteur: string, s: SupabaseClient): Promise<unknown> {
  if (action.startsWith("commerce.commande.")) await exigerCommandeBoutique(s, g, body.id);
  if (action.startsWith("commerce.paiement.")) await exigerBoutique(s, g, body.etablissement_id);
  switch (action) {
    case "commerce.reglages.enregistrer": {
      const numero = await enregistrerReglagesBoutique(s, g, body);
      // Messages envoyés après 24 h de silence : modèles créés et soumis à Meta.
      if (numero) after(() => soumettreModelesBoutique(s, g, numero));
      return undefined;
    }
    case "commerce.flow.publier":
      return publierFlowBoutique(s, g, await numeroBoutique(s, g, body.etablissement_id));
    case "commerce.flow.apercu":
      return apercuFlowBoutique(s, g, await numeroBoutique(s, g, body.etablissement_id));
    case "commerce.pause":
      await exigerBoutique(s, g, body.etablissement_id);
      return changerPause(s, g, body);
    case "commerce.commande.courseCommandee":
      return marquerCourseCommandee(s, g, body.id);
    case "commerce.commande.reclamation":
      return signalerReclamation(s, g, body);
    case "commerce.commande.accepter":
      return accepterCommande(s, g, body);
    case "commerce.commande.refuser":
      return refuserCommande(s, g, body);
    case "commerce.commande.statut":
      return changerStatutCommande(s, g, body);
    case "commerce.commande.payee":
      return marquerPayee(s, g, body.id);
    case "commerce.commande.remboursee":
      return marquerRemboursee(s, g, body.id);
    case "commerce.commande.livreur":
      return enregistrerLivreur(s, g, body);
    case "commerce.commande.envoyerLivreurs":
      return { envoyes: await renvoyerCourse(s, g, body.id) };
    case "commerce.paiement.connecter":
      return connecterComptePaiement(s, g, body);
    case "commerce.paiement.clePubliable":
      return enregistrerClePubliable(s, g, body);
    case "commerce.paiement.deconnecter":
      return deconnecterComptePaiement(s, g, body);
    case "commerce.boutique.enregistrer":
      return enregistrerBoutique(s, g, body);
    case "commerce.boutique.supprimer":
      return supprimerBoutique(s, g, body.id);
    case "commerce.rayon.enregistrer":
      return enregistrerRayon(s, g, body);
    case "commerce.rayon.supprimer":
      return supprimerRayon(s, g, body.id);
    case "commerce.rayons.ordonner":
      return ordonnerRayons(s, g, body);
    case "commerce.produit.enregistrer":
      return enregistrerProduit(s, g, auteur, body);
    case "commerce.produit.statut":
      return changerStatut(s, g, body);
    case "commerce.produit.supprimer":
      return supprimerProduit(s, g, auteur, body.id);
    case "commerce.stock.ajuster":
      return ajusterStock(s, g, auteur, body);
    case "commerce.photos.preparer":
      return preparerPhotos(s, g, body);
    case "commerce.photo.ajouter":
      return ajouterPhoto(s, g, body);
    case "commerce.photos.enregistrer":
      return enregistrerPhotos(s, g, body);
    case "commerce.import.apercu":
      return apercuImport(s, g, body);
    case "commerce.import.valider":
      return validerImport(s, g, auteur, body);
    case "commerce.exporter":
      return exporterCatalogue(s, g, body.boutiqueId);
    default:
      throw new ErreurCatalogue("Action inconnue.");
  }
}
