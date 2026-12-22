import { arrondiDevise, type EtatCourse } from "../livraison/livraison-commun";
import type { Connecteur } from "../livraison/prestataires";
import { annulerLivraisonStuart, chercherJobStuart, creerJobStuart, ErreurStuart, lireJobStuart, tarifStuart } from "./api";
import { avecJetonStuart, compteStuart, type CompteStuart } from "./compte";
import { corpsCourseStuart, corpsTarifStuart, libelleTransportStuart, RAISONS_SANS_LIVREUR, statutCommunStuart, statutDepuisSujet, traduireRaisonStuart } from "./stuart-commun";

// ============================================================================
// Stuart dans le cadre commun des prestataires (migration 049).
//   - devis : POST /v2/jobs/pricing (amount_with_tax, currency) ; Stuart ne
//     donne pas d'identifiant de devis : le tarif est gardé 15 minutes comme
//     pour Uber, sans réservation ;
//   - course : POST /v2/jobs avec une référence stable ; délai dépassé,
//     erreur 5xx ou JOB_INVALID_DUPLICATED_ORDER_ID → la course est
//     recherchée par sa référence avant tout nouvel essai (doc
//     « Resilience and error handling ») ;
//   - lecture : GET /v2/jobs/{id}, seulement en rapprochement espacé ;
//   - annulation : POST /v2/deliveries/{id}/cancel ;
//   - webhooks v3 : details.package.id = identifiant de la livraison.
// ============================================================================

const objet = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const https = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v.slice(0, 500) : null);
const devise2 = (d: string) => (d === "XOF" ? "XOF" : "EUR");

// État d'un job Stuart (création, lecture) pour la livraison donnée.
export function etatJobStuart(job: Record<string, unknown>, cible: { id?: string | null; reference?: string | null } = {}): EtatCourse {
  const livraisons = Array.isArray(job.deliveries) ? (job.deliveries as unknown[]).map(objet) : [];
  const d = livraisons.find((x) => (cible.id && String(x.id) === cible.id) || (cible.reference && x.client_reference === cible.reference)) ?? livraisons[0] ?? {};
  const pricing = objet(job.pricing);
  const devise = typeof pricing.currency === "string" ? pricing.currency.toUpperCase() : null;
  const driver = objet(job.driver);
  const eta = objet(d.eta);
  const annulation = objet(d.cancellation);
  const expire = job.status === "expired";
  let statut = statutCommunStuart(d.status);
  if (expire) statut = "annulee";
  const cle = typeof annulation.reason_key === "string" ? annulation.reason_key : null;
  const nom = typeof driver.display_name === "string" && driver.display_name.trim() ? driver.display_name.trim().slice(0, 60) : null;
  const vehicule = libelleTransportStuart(driver.transport_type);
  return {
    id: d.id != null ? String(d.id) : null,
    job_id: job.id != null ? String(job.id) : null,
    statut,
    suivi_url: https(d.tracking_url),
    frais: typeof pricing.price_tax_included === "number" && devise ? arrondiDevise(pricing.price_tax_included, devise2(devise)) : null,
    devise: devise === "EUR" || devise === "XOF" ? devise : null,
    livreur: nom || vehicule ? { nom, vehicule, note: null } : null,
    retrait_eta: typeof eta.pickup === "string" ? eta.pickup : null,
    arrivee_eta: typeof eta.dropoff === "string" ? eta.dropoff : null,
    raison: expire ? traduireRaisonStuart("job_expired") : traduireRaisonStuart(cle),
    sans_livreur: expire || (!!cle && RAISONS_SANS_LIVREUR.has(cle)),
    annulee_par_prestataire: statut === "annulee" && annulation.canceled_by !== "client",
  };
}

export const connecteurStuart: Connecteur<CompteStuart> = {
  prestataire: "stuart",
  table: "restaurant_stuart",
  lireCompte: (supabase, etablissementId, gestionnaireId) => compteStuart(supabase, etablissementId, gestionnaireId),

  async devis(supabase, compte, d, deps) {
    const corps = corpsTarifStuart(d.retrait, d.adresse, { taille: d.taille, pretLe: d.pretLe, maintenant: d.maintenant });
    const r = await avecJetonStuart(supabase, compte, (jeton) => tarifStuart(jeton, compte.mode_test, corps, deps), deps);
    const devise = String(r.currency ?? "").toUpperCase();
    const montant = typeof r.amount_with_tax === "number" ? r.amount_with_tax : typeof r.amount === "number" ? r.amount : null;
    if (montant == null || !devise) throw new ErreurStuart(null, 500);
    return { reference: null, tarif: arrondiDevise(montant, devise2(devise)), devise, expire_le: new Date(d.maintenant.getTime() + 15 * 60_000).toISOString(), livraison_eta: null };
  },

  async creer(supabase, compte, d, deps) {
    const corps = corpsCourseStuart(
      d.retrait,
      d.adresse,
      { numero: d.commande.numero, reference: d.reference, nomClient: d.commande.nomClient, telephoneClient: d.commande.telephoneClient, articles: d.commande.articles, remarque: d.commande.remarque, pretLe: d.commande.pretLe },
      { taille: d.taille, maintenant: d.maintenant }
    );
    try {
      const job = await avecJetonStuart(supabase, compte, (jeton) => creerJobStuart(jeton, compte.mode_test, corps, deps), deps);
      if (job.id == null) throw new ErreurStuart(null, 500);
      return etatJobStuart(job, { reference: d.reference });
    } catch (erreur) {
      // Résultat ambigu ou référence déjà active : la course existe peut-être.
      const ambigu = erreur instanceof ErreurStuart && (erreur.status == null || erreur.status >= 500 || erreur.code === "JOB_INVALID_DUPLICATED_ORDER_ID");
      if (!ambigu) throw erreur;
      const existant = await avecJetonStuart(supabase, compte, (jeton) => chercherJobStuart(jeton, compte.mode_test, d.reference, deps), deps).catch(() => null);
      if (existant && existant.id != null) {
        console.info("[stuart] Course retrouvée par sa référence", { commande: d.commande.id });
        return etatJobStuart(existant, { reference: d.reference });
      }
      throw erreur;
    }
  },

  async lire(supabase, compte, course, deps) {
    if (!course.job_id) throw new ErreurStuart(null, 404);
    return etatJobStuart(await avecJetonStuart(supabase, compte, (jeton) => lireJobStuart(jeton, compte.mode_test, course.job_id!, deps), deps), { id: course.id });
  },

  async annuler(supabase, compte, course, motif, deps) {
    const corps =
      motif === "commande_annulee"
        ? { public_reason_key: "customer_cancellation_requested", comment: "Commande annulée par le restaurant" }
        : { public_reason_key: "other", comment: "Livraison organisée autrement par le restaurant" };
    await avecJetonStuart(supabase, compte, (jeton) => annulerLivraisonStuart(jeton, compte.mode_test, course.id, corps, deps), deps);
    return { id: course.id, job_id: course.job_id, statut: "annulee", annulee_par_prestataire: false };
  },

  lireEvenement(corps) {
    if (corps.version !== "v3") return null;
    const details = objet(corps.details);
    const colis = objet(details.package);
    const livraisonId = colis.id != null ? String(colis.id) : null;
    const sujet = typeof corps.topic === "string" ? corps.topic : "";
    if (!livraisonId || !sujet) return null;
    const statut = statutDepuisSujet(sujet, details.task);
    const coursier = objet(details.courier);
    const annulation = objet(details.cancelation);
    const retour = objet(details.return);
    const cle = typeof annulation.key === "string" ? annulation.key : typeof retour.key === "string" ? retour.key : null;
    const nom = typeof coursier.name === "string" && coursier.name.trim() ? coursier.name.trim().slice(0, 60) : null;
    return {
      livraisonId,
      etat: {
        id: livraisonId,
        statut,
        suivi_url: https(colis.end_customer_tracking_url),
        livreur: nom ? { nom, vehicule: null, note: null } : null,
        raison: traduireRaisonStuart(cle),
        sans_livreur: sujet === "package_canceled" && !!cle && RAISONS_SANS_LIVREUR.has(cle),
        annulee_par_prestataire: sujet === "package_canceled" && annulation.actor !== "client",
      },
    };
  },
};
