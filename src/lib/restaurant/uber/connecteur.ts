import type { EtatCourse } from "../livraison/livraison-commun";
import type { Connecteur } from "../livraison/prestataires";
import { annulerLivraisonUber, creerLivraisonUber, devisUber, ErreurUber, lireLivraisonUber } from "./api";
import { avecJetonUber, compteUber, type CompteUber } from "./compte";
import { centimes, corpsCourse, corpsDevis, libelleVehicule, livreurDepuis, montantDepuisCentimes, statutCommunUber } from "./uber-commun";

// ============================================================================
// Uber Direct dans le cadre commun des prestataires (migration 049). Mêmes
// requêtes qu'à la migration 048 (devis, course avec quote_id et
// idempotency_key, lecture, annulation, webhooks event.delivery_status) ;
// les statuts Uber sont traduits en statuts communs.
// ============================================================================

const devise2 = (d: string) => (d === "XOF" ? "XOF" : "EUR");

// État d'une livraison renvoyée par Uber (création, lecture, webhook).
export function etatUber(d: Record<string, unknown>): EtatCourse {
  const devise = typeof d.currency === "string" ? d.currency.toUpperCase() : null;
  const livreur = livreurDepuis(d.courier);
  const statut = statutCommunUber(d.status);
  return {
    id: typeof d.id === "string" ? d.id : null,
    statut,
    suivi_url: typeof d.tracking_url === "string" && /^https:\/\//.test(d.tracking_url) ? d.tracking_url.slice(0, 500) : null,
    frais: typeof d.fee === "number" && (devise === "EUR" || devise === "XOF") ? montantDepuisCentimes(d.fee, devise) : null,
    devise: devise === "EUR" || devise === "XOF" ? devise : null,
    mode_test: typeof d.live_mode === "boolean" ? !d.live_mode : null,
    livreur: livreur ? { ...livreur, vehicule: libelleVehicule(livreur.vehicule) } : null,
    retrait_eta: typeof d.pickup_eta === "string" ? d.pickup_eta : null,
    arrivee_eta: typeof d.dropoff_eta === "string" ? d.dropoff_eta : null,
    raison: typeof d.undeliverable_reason === "string" && d.undeliverable_reason ? d.undeliverable_reason.slice(0, 120) : null,
    annulee_par_prestataire: statut === "annulee",
  };
}

export const connecteurUber: Connecteur<CompteUber> = {
  prestataire: "uber_direct",
  table: "restaurant_uber_direct",
  lireCompte: (supabase, etablissementId, gestionnaireId) => compteUber(supabase, etablissementId, gestionnaireId),

  async devis(supabase, compte, d, deps) {
    const corps = corpsDevis(d.retrait, d.adresse, { telephoneClient: d.telephoneClient, totalCentimes: centimes(d.sousTotal), pretLe: d.pretLe, maintenant: d.maintenant });
    const r = await avecJetonUber(supabase, compte, (jeton) => devisUber(jeton, compte.customer_id, corps, deps), deps);
    const devise = String(r.currency_type ?? r.currency ?? "").toUpperCase();
    if (typeof r.id !== "string" || typeof r.fee !== "number") throw new ErreurUber(null, 500);
    return {
      reference: r.id,
      tarif: montantDepuisCentimes(r.fee, devise2(devise)),
      devise,
      expire_le: typeof r.expires === "string" ? r.expires : new Date(d.maintenant.getTime() + 15 * 60_000).toISOString(),
      livraison_eta: typeof r.dropoff_eta === "string" ? r.dropoff_eta : null,
    };
  },

  async creer(supabase, compte, d, deps) {
    const corps = corpsCourse(
      d.retrait,
      d.adresse,
      { id: d.commande.id, numero: d.commande.numero, nomClient: d.commande.nomClient, telephoneClient: d.commande.telephoneClient, articles: d.commande.articles, total: d.commande.total, remarque: d.commande.remarque, pretLe: d.commande.pretLe },
      { quoteId: d.devisId, modeTest: compte.mode_test, maintenant: d.maintenant }
    );
    const r = await avecJetonUber(supabase, compte, (jeton) => creerLivraisonUber(jeton, compte.customer_id, corps, deps), deps);
    if (typeof r.id !== "string") throw new ErreurUber(null, 500);
    return etatUber(r);
  },

  async lire(supabase, compte, course, deps) {
    return etatUber(await avecJetonUber(supabase, compte, (jeton) => lireLivraisonUber(jeton, compte.customer_id, course.id, deps), deps));
  },

  async annuler(supabase, compte, course, motif, deps) {
    const corps = { cancelation_reason: "other", additional_description: motif === "commande_annulee" ? "Commande annulée par le restaurant" : "Livraison organisée autrement par le restaurant" };
    const r = await avecJetonUber(supabase, compte, (jeton) => annulerLivraisonUber(jeton, compte.customer_id, course.id, corps, deps), deps);
    return { ...etatUber({ ...r, status: "canceled" }), annulee_par_prestataire: false };
  },

  lireEvenement(corps, compte) {
    const data = (corps.data && typeof corps.data === "object" ? corps.data : {}) as Record<string, unknown>;
    const livraisonId = typeof corps.delivery_id === "string" ? corps.delivery_id : typeof data.id === "string" ? data.id : null;
    if (!livraisonId) return null;
    if (typeof corps.customer_id === "string" && corps.customer_id !== compte.customer_id) return null;
    return { livraisonId, etat: etatUber({ ...data, id: livraisonId, status: data.status ?? corps.status }) };
  },
};
