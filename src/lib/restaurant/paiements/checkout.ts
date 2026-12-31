import type { SupabaseClient } from "@supabase/supabase-js";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { lireIdentite } from "@/lib/entreprise/identite";
import { urlApplication } from "@/lib/url-application";
import type { ArticlePanier, AdresseLivraison } from "../commandes-commun";
import { annulerLienStripe, creerLienStripe, type DependancesFournisseurs } from "./fournisseurs";
import { compteAvecCles, stripeTousMoyensEtablissement, urlNotificationPaiement } from "./paiements";
import { CODE_PAIEMENT, etatCheckout, lienRetourWhatsapp, recapCheckout, urlCheckout, type EtatCheckout, type RecapCheckout } from "./checkout-commun";
import type { Fournisseur } from "./paiements-commun";

// ============================================================================
// Page de paiement AkilAI (migration 075), côté serveur. Lecture publique
// par le code court (non devinable) : seules les informations utiles au
// client sont renvoyées (restaurant, récapitulatif, mode, adresse). Aucune
// donnée n'est modifiée par la page, sauf le repli vers la page hébergée
// du fournisseur quand le formulaire intégré ne s'ouvre pas.
// ============================================================================

export type PageCheckout = {
  etat: EtatCheckout;
  code: string;
  restaurant: { nom: string; logo: string | null };
  recap: RecapCheckout | null;
  tu: boolean;
  whatsapp: string | null;
  fournisseur: Fournisseur | null;
  modeTest: boolean;
  // Stripe intégré : clé publiable + secret de la session.
  integre: { publiable: string; clientSecret: string } | null;
  // Page du fournisseur (Stripe sans clé publiable, Flutterwave, PayDunya).
  redirection: string | null;
  // Ancien lien d'une commande complétée : page du nouveau lien.
  nouveauLien: string | null;
  // Paiement simulé du restaurant de démonstration (migration 081).
  demo: boolean;
  // Boutique (module Commerce) : textes sans cuisine.
  commerce?: boolean;
};

type LignePaiement = {
  id: string;
  gestionnaire_id: string;
  etablissement_id: string;
  commande_id: string;
  compte_id: string | null;
  fournisseur: Fournisseur;
  mode_test: boolean;
  statut: string;
  url: string;
  expire_le: string | null;
  interface: string;
  client_secret_chiffre: string | null;
  reference_externe: string;
  montant: number;
  devise: "EUR" | "XOF";
};

const COLONNES = "id, gestionnaire_id, etablissement_id, commande_id, compte_id, fournisseur, mode_test, statut, url, expire_le, interface, client_secret_chiffre, reference_externe, montant, devise";

async function lirePaiementParCode(supabase: SupabaseClient, code: string): Promise<LignePaiement | null> {
  if (!CODE_PAIEMENT.test(code)) return null;
  const { data } = await supabase.from("restaurant_paiements").select(COLONNES).eq("code", code).maybeSingle();
  return data ? ({ ...(data as LignePaiement), montant: Number((data as LignePaiement).montant) } as LignePaiement) : null;
}

const VIDE = (code: string): PageCheckout => ({ etat: "introuvable", code, restaurant: { nom: "AkilAI", logo: null }, recap: null, tu: true, whatsapp: null, fournisseur: null, modeTest: false, integre: null, redirection: null, nouveauLien: null, demo: false });

export async function lirePageCheckout(supabase: SupabaseClient, code: string, maintenant = new Date()): Promise<PageCheckout> {
  const p = await lirePaiementParCode(supabase, code);
  if (!p) return VIDE(code);
  const [{ data: commande }, { data: etab }] = await Promise.all([
    supabase
      .from("restaurant_commandes")
      .select("numero, articles, devise, sous_total, frais_livraison, frais_service, remise, total, mode, table_nom, adresse, statut, paiement_statut, metier")
      .eq("id", p.commande_id)
      .eq("gestionnaire_id", p.gestionnaire_id)
      .maybeSingle(),
    supabase.from("restaurant_etablissements").select("nom, experience, channel_account_id").eq("id", p.etablissement_id).eq("gestionnaire_id", p.gestionnaire_id).maybeSingle(),
  ]);
  const c = commande as Record<string, unknown> | null;
  const e = etab as { nom: string; experience: { ton?: string } | null; channel_account_id: string | null } | null;
  const tu = e?.experience?.ton !== "vouvoiement";
  const [identite, numero] = await Promise.all([
    lireIdentite(supabase, p.gestionnaire_id).catch(() => null),
    e?.channel_account_id
      ? supabase.from("channel_accounts").select("numero_e164").eq("id", e.channel_account_id).eq("gestionnaire_id", p.gestionnaire_id).maybeSingle().then((r) => (r.data as { numero_e164: string | null } | null)?.numero_e164 ?? null)
      : Promise.resolve(null),
  ]);
  const etat = etatCheckout(p, c ? { statut: String(c.statut), paiement_statut: (c.paiement_statut as string | null) ?? null } : null, maintenant);
  const page: PageCheckout = {
    etat,
    code,
    restaurant: { nom: e?.nom ?? identite?.nom ?? "Restaurant", logo: identite?.logoUrl ?? null },
    recap: c
      ? recapCheckout(
          {
            numero: Number(c.numero),
            articles: (c.articles as ArticlePanier[]) ?? [],
            devise: (c.devise as "EUR" | "XOF") ?? p.devise,
            sous_total: Number(c.sous_total ?? 0),
            frais_livraison: Number(c.frais_livraison ?? 0),
            frais_service: Number(c.frais_service ?? 0),
            remise: Number(c.remise ?? 0),
            total: Number(c.total ?? p.montant),
            mode: String(c.mode),
            table_nom: (c.table_nom as string | null) ?? null,
            adresse: (c.adresse as AdresseLivraison | null) ?? null,
            ...(c.metier === "commerce" ? { commerce: true } : {}),
          },
          tu
        )
      : null,
    tu,
    whatsapp: lienRetourWhatsapp(numero),
    fournisseur: p.fournisseur,
    modeTest: p.mode_test,
    integre: null,
    redirection: null,
    nouveauLien: null,
    demo: (p.fournisseur as string) === "demo",
    ...(c?.metier === "commerce" ? { commerce: true } : {}),
  };
  if (p.statut === "annulee" && c?.statut === "attente_paiement") {
    const { data: suivant } = await supabase.from("restaurant_paiements").select("code").eq("commande_id", p.commande_id).eq("statut", "en_attente").limit(1).maybeSingle();
    const code = (suivant as { code: string | null } | null)?.code;
    if (code) page.nouveauLien = urlCheckout(code, p.devise, urlApplication());
  }
  if (etat !== "a_payer") return page;
  if (p.interface === "integre" && p.client_secret_chiffre && p.compte_id) {
    const compte = await compteAvecCles(supabase, { id: p.compte_id });
    let secret: string | null = null;
    try {
      secret = dechiffrerCleApi(p.client_secret_chiffre);
    } catch {
      secret = null;
    }
    if (compte?.cles.publiable && secret) page.integre = { publiable: compte.cles.publiable, clientSecret: secret };
  }
  if (!page.integre && !page.demo && p.interface === "heberge" && /^https:\/\//.test(p.url)) page.redirection = p.url;
  return page;
}

// État seul, relu par la page après le paiement (jamais modifié par elle).
export async function etatPageCheckout(supabase: SupabaseClient, code: string, maintenant = new Date()): Promise<EtatCheckout> {
  const p = await lirePaiementParCode(supabase, code);
  if (!p) return "introuvable";
  const { data } = await supabase.from("restaurant_commandes").select("statut, paiement_statut").eq("id", p.commande_id).maybeSingle();
  const c = data as { statut: string; paiement_statut: string | null } | null;
  return etatCheckout(p, c, maintenant);
}

// Repli : le formulaire intégré ne s'ouvre pas (clé publiable refusée par
// Stripe.js…). Une session hébergée remplace la session intégrée, qui est
// expirée chez Stripe ; le webhook et la vérification suivent la nouvelle
// référence. Renvoie l'adresse de la page Stripe.
export async function basculerVersPageHebergee(supabase: SupabaseClient, code: string, deps: DependancesFournisseurs = {}, maintenant = new Date()): Promise<string | null> {
  const p = await lirePaiementParCode(supabase, code);
  if (!p || p.fournisseur !== "stripe" || !p.compte_id) return null;
  if (p.interface === "heberge") return /^https:\/\//.test(p.url) && p.url.includes("stripe.com") ? p.url : null;
  if ((await etatPageCheckout(supabase, code, maintenant)) !== "a_payer") return null;
  const compte = await compteAvecCles(supabase, { id: p.compte_id });
  if (!compte) return null;
  const { data } = await supabase.from("restaurant_commandes").select("numero").eq("id", p.commande_id).maybeSingle();
  const { data: etab } = await supabase.from("restaurant_etablissements").select("nom").eq("id", p.etablissement_id).maybeSingle();
  const urlPage = urlCheckout(code, p.devise, urlApplication());
  const lien = await creerLienStripe(
    compte.cles,
    {
      commandeId: p.commande_id,
      reference: `Commande #${String((data as { numero?: number } | null)?.numero ?? "").padStart(3, "0")}`,
      restaurant: (etab as { nom?: string } | null)?.nom ?? "Restaurant",
      montant: p.montant,
      devise: p.devise,
      expireLe: p.expire_le ? new Date(p.expire_le) : new Date(maintenant.getTime() + 30 * 60_000),
      maintenant,
      urlRetour: `${urlPage}?fin=1`,
      urlNotification: urlNotificationPaiement("stripe", p.etablissement_id),
      client: { nom: null, telephone: null, email: null },
      test: p.mode_test,
      stripeTousMoyens: await stripeTousMoyensEtablissement(supabase, p.etablissement_id),
    },
    deps.fetch
  );
  // Mise à jour conditionnelle : un seul repli, même avec deux clics.
  const { data: maj } = await supabase
    .from("restaurant_paiements")
    .update({ interface: "heberge", reference_externe: lien.referenceExterne, url: lien.url, client_secret_chiffre: null, updated_at: maintenant.toISOString() })
    .eq("id", p.id)
    .eq("interface", "integre")
    .eq("statut", "en_attente")
    .select("id");
  if (!maj?.length) {
    await annulerLienStripe(compte.cles, lien.referenceExterne, deps.fetch);
    const relu = await lirePaiementParCode(supabase, code);
    return relu?.interface === "heberge" ? relu.url : null;
  }
  await annulerLienStripe(compte.cles, p.reference_externe, deps.fetch);
  console.info("[restaurant] Page de paiement : repli vers la page Stripe", { paiement: p.id });
  return lien.url;
}

