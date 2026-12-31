import type { SupabaseClient } from "@supabase/supabase-js";
import { urlCheckout } from "./checkout-commun";
import { lireConversation } from "@/lib/canaux/conversations";
import { lireFuseauEtablissement } from "../fuseau-etablissement";
import type { notifierEquipeCommande } from "@/lib/assistant/notification-equipe";
import { formaterPrix } from "../menu-commun";
import { cheminCommandes, COLONNES_COMMANDE, libelleCreneau, messageSuivi, modelesPourSuivi, numeroCourt, type Commande } from "../commandes-commun";
import { preparerEnvoiCaisse } from "../hubrise/commandes-caisse";
import { accepterSiAutomatique, annoncerCommande, envoyerTexteConversation, envoyerTexteOuModele, ErreurHorsFenetre, lireCommande, optionsSuivi, rembourserOuSignaler, type DependancesSuivi } from "../commandes";
import { annulerLien, ErreurFournisseur, rembourserPaiement, verifierHashFlutterwave, verifierHashPaydunya, verifierPaiement, verifierSignatureStripe, type DependancesFournisseurs, type EtatPaiement } from "./fournisseurs";
import { compteAvecCles, marquerCompteFonctionnel, signalerErreurCompte, type CompteAvecCles } from "./paiements";
import { instantRappelPaiement, nomFournisseur, STATUTS_RAPPEL_PAIEMENT, type Fournisseur } from "./paiements-commun";
import { texteMessageSuivi, type MessagesSuiviPerso } from "../suivi-messages-commun";
import { lireReglagesPaiement } from "../commandes-commun";
import { lireExperience } from "../experience-commun";
import { libelleBoutonPayer, type Interactif } from "../interactifs";
import { urlApplication } from "@/lib/url-application";
import { commandesEnReprise } from "@/lib/commandes/reprise-commande";
import { MOTS_METIER, motsMetier, type MotsMetier } from "@/lib/commandes/mots-metier";

// ============================================================================
// Module Restaurant, R1-c : suivi des paiements en ligne. Notification du
// fournisseur (signature vérifiée, puis paiement relu chez le fournisseur),
// vérification régulière, rappel unique, expiration, remboursement à faire.
// Toutes les mises à jour sont conditionnelles (idempotentes) : une même
// notification reçue deux fois ne change rien la seconde fois.
// ============================================================================

export type PaiementLigne = {
  id: string;
  gestionnaire_id: string;
  etablissement_id: string;
  commande_id: string;
  compte_id: string | null;
  fournisseur: Fournisseur;
  mode_test: boolean;
  obligatoire: boolean;
  montant: number;
  devise: "XOF" | "EUR";
  statut: "en_attente" | "payee" | "expiree" | "annulee" | "echouee";
  reference_externe: string;
  url: string;
  expire_le: string;
  rappel_envoye_le: string | null;
  derniere_verification_le: string | null;
  created_at: string;
  code?: string | null;
};

export const COLONNES_PAIEMENT =
  "id, gestionnaire_id, etablissement_id, commande_id, compte_id, fournisseur, mode_test, obligatoire, montant, devise, statut, reference_externe, url, expire_le, rappel_envoye_le, derniere_verification_le, created_at, code";

export const lirePaiement = (l: Record<string, unknown>): PaiementLigne => ({ ...(l as unknown as PaiementLigne), montant: Number(l.montant) });

export type DependancesPaiements = DependancesSuivi & { fournisseurs?: DependancesFournisseurs; notifierEquipe?: typeof notifierEquipeCommande };

async function prevenirClient(
  supabase: SupabaseClient,
  c: Commande,
  cle: string,
  texte: string,
  deps: DependancesPaiements,
  interactif: Interactif | null = null,
  // Hors fenêtre de 24 h : modèles utilitaires approuvés essayés dans l'ordre.
  modele: { noms: string[]; valeurs: Record<string, string> } | null = null
) {
  const enregistrer = async (moyen: "session" | "modele" | "aucun", erreur: string | null) => {
    const suivi = { ...c.suivi_client, [cle]: { le: new Date().toISOString(), moyen, erreur } };
    c.suivi_client = suivi;
    await supabase.from("restaurant_commandes").update({ suivi_client: suivi }).eq("id", c.id);
  };
  try {
    if (!c.conversation_id) return await enregistrer("aucun", "Conversation introuvable");
    const conversation = await lireConversation(supabase, c.conversation_id);
    const metadonnees = { restaurant: { commande_id: c.id, suivi: cle } };
    if (modele) {
      const r = await envoyerTexteOuModele(supabase, conversation, texte, { metadonnees, interactif, noms: modele.noms, valeurs: modele.valeurs, reference: `${c.id}:${cle}`, motif: `Relance de paiement ${numeroCourt(c.numero)}` }, deps);
      return await enregistrer(r.moyen, null);
    }
    await envoyerTexteConversation(supabase, conversation, texte, metadonnees, deps, interactif);
    await enregistrer("session", null);
  } catch (erreur) {
    if (!(erreur instanceof ErreurHorsFenetre)) console.error("[restaurant] Message de paiement non envoyé", { commande: c.id, cle, erreur: (erreur as Error)?.name });
    await enregistrer("aucun", erreur instanceof ErreurHorsFenetre ? "Le client n'a pas écrit depuis plus de 24 h" : "Envoi impossible").catch(() => undefined);
  }
}

type ReglagesRappel = { rappel_minutes: number; tutoiement: boolean; perso: MessagesSuiviPerso };
async function reglagesPaiementEtab(supabase: SupabaseClient, id: string, cache: Map<string, ReglagesRappel>): Promise<ReglagesRappel> {
  const deja = cache.get(id);
  if (deja) return deja;
  const { data } = await supabase.from("restaurant_etablissements").select("paiement, experience").eq("id", id).maybeSingle();
  const e = data as { paiement?: unknown; experience?: unknown } | null;
  const experience = lireExperience(e?.experience);
  const r = { rappel_minutes: lireReglagesPaiement(e?.paiement).rappel_minutes, tutoiement: experience.ton !== "vouvoiement", perso: experience.messages ?? {} };
  cache.set(id, r);
  return r;
}

async function lireCommandeParId(supabase: SupabaseClient, id: string) {
  const { data } = await supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("id", id).maybeSingle();
  return data ? lireCommande(data as Record<string, unknown>) : null;
}

async function etablissementNom(supabase: SupabaseClient, id: string) {
  const { data } = await supabase.from("restaurant_etablissements").select("id, nom").eq("id", id).maybeSingle();
  return (data as { id: string; nom: string } | null) ?? { id, nom: "Le restaurant" };
}

// Message au client quand son paiement est reçu : première personne, au ton
// de l'établissement. enCuisine = la commande attendait ce paiement pour
// partir en cuisine (sinon elle y était déjà).
export function messagePaiementRecu(montant: string, numero: string, tu: boolean, enCuisine: boolean, mots: MotsMetier = MOTS_METIER.restaurant): string {
  if (enCuisine) return tu ? `Paiement de ${montant} reçu, merci ! C'est parti, ta commande ${numero} est ${mots.transmise}` : `Paiement de ${montant} reçu, merci ! C'est parti, votre commande ${numero} est ${mots.transmise}`;
  return tu ? `Paiement de ${montant} reçu pour ta commande ${numero}, merci !` : `Paiement de ${montant} reçu pour votre commande ${numero}, merci !`;
}

// Paiement confirmé par le fournisseur : commande « Payée », arrivée en
// cuisine si le paiement était obligatoire, client prévenu. Un paiement reçu
// pour une commande refusée ou annulée devient « À rembourser ».
export async function appliquerPaiementConfirme(supabase: SupabaseClient, p: PaiementLigne, etat: EtatPaiement, deps: DependancesPaiements = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const { data: maj } = await supabase
    .from("restaurant_paiements")
    .update({ statut: "payee", payee_le: maintenant.toISOString(), moyen: etat.moyen, reference_paiement: etat.reference, lien_tableau: etat.lienTableau, derniere_verification_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", p.id)
    .neq("statut", "payee")
    .select("id");
  if (!maj || maj.length === 0) return "deja_traite" as const;

  const c = await lireCommandeParId(supabase, p.commande_id);
  if (!c) return "commande_introuvable" as const;
  // Ancien lien d'une commande complétée depuis (migration 088), payé quand
  // même : son montant n'est plus le bon, il est rendu et la commande attend
  // toujours le paiement du nouveau lien.
  if (p.statut === "annulee" && c.statut !== "refusee" && c.statut !== "annulee") return rendreAncienPaiement(supabase, p, c, deps);
  const champs = {
    paiement_fournisseur: p.fournisseur,
    paiement_moyen: etat.moyen ?? nomFournisseur(p.fournisseur),
    paiement_reference: etat.reference?.slice(0, 120) ?? null,
    paiement_lien_tableau: etat.lienTableau?.slice(0, 300) ?? null,
    paiement_mode_test: p.mode_test,
    payee_le: maintenant.toISOString(),
    updated_at: maintenant.toISOString(),
  };
  const montant = formaterPrix(p.montant, p.devise);
  const { data: reglagesEtab } = await supabase.from("restaurant_etablissements").select("experience, livraison").eq("id", c.etablissement_id).maybeSingle();
  // Ton de l'établissement (tutoiement par défaut), à la première personne.
  const tu = optionsSuivi(reglagesEtab as { experience?: unknown; livraison?: unknown } | null).tutoiement;
  const etab = await etablissementNom(supabase, c.etablissement_id);

  if (c.statut === "refusee" || c.statut === "annulee") {
    const { data } = await supabase.from("restaurant_commandes").update({ ...champs, paiement_statut: "a_rembourser" }).eq("id", c.id).in("paiement_statut", ["a_payer"]).select(COLONNES_COMMANDE).maybeSingle();
    if (data) {
      const cm = await rembourserOuSignaler(supabase, lireCommande(data as Record<string, unknown>), { paiements: deps.fournisseurs, maintenant: deps.maintenant });
      const n = numeroCourt(c.numero);
      await prevenirClient(
        supabase,
        cm,
        "paiement_a_rembourser",
        tu
          ? `J'ai bien reçu ton paiement de ${montant} pour la commande ${n}, mais elle était déjà annulée. Le remboursement est en cours.`
          : `J'ai bien reçu votre paiement de ${montant} pour la commande ${n}, mais elle était déjà annulée. Le remboursement est en cours.`,
        deps
      );
    }
    return "a_rembourser" as const;
  }

  if (c.statut === "attente_paiement") {
    const { data } = await supabase
      .from("restaurant_commandes")
      .update({ ...champs, paiement_statut: "payee", statut: "nouvelle", recue_le: maintenant.toISOString() })
      .eq("id", c.id)
      .eq("statut", "attente_paiement")
      .select(COLONNES_COMMANDE)
      .maybeSingle();
    if (data) {
      const cm = lireCommande(data as Record<string, unknown>);
      await annoncerCommande(supabase, p.gestionnaire_id, cm, etab, deps);
      await prevenirClient(supabase, cm, "paiement_recu", messagePaiementRecu(montant, numeroCourt(c.numero), tu, true, motsMetier(c.metier)), deps);
      await accepterSiAutomatique(supabase, p.gestionnaire_id, cm.id, deps);
    }
    return "envoyee_en_cuisine" as const;
  }

  const { data } = await supabase.from("restaurant_commandes").update({ ...champs, paiement_statut: "payee" }).eq("id", c.id).eq("paiement_statut", "a_payer").select(COLONNES_COMMANDE).maybeSingle();
  if (data) {
    const cm = lireCommande(data as Record<string, unknown>);
    // Commande payée en ligne au choix du client : envoyée à la caisse maintenant
    // (jamais pour la démonstration : aucun appel externe).
    try {
      if (!cm.demonstration) await preparerEnvoiCaisse(supabase, p.gestionnaire_id, cm.id, cm.etablissement_id, deps.caisse);
    } catch (erreur) {
      console.error("[paiements] Envoi à la caisse", { commande: cm.id, erreur: (erreur as Error)?.name });
    }
    await prevenirClient(supabase, cm, "paiement_recu", messagePaiementRecu(montant, numeroCourt(c.numero), tu, false), deps);
    await accepterSiAutomatique(supabase, p.gestionnaire_id, cm.id, deps);
  }
  return "payee" as const;
}

async function rendreAncienPaiement(supabase: SupabaseClient, p: PaiementLigne, c: Commande, deps: DependancesPaiements) {
  // « echouee » : ne compte jamais comme le paiement de la commande.
  await supabase.from("restaurant_paiements").update({ statut: "echouee" }).eq("id", p.id);
  const n = numeroCourt(c.numero);
  const montant = formaterPrix(p.montant, p.devise);
  const compte = p.compte_id ? await compteAvecCles(supabase, { id: p.compte_id }) : null;
  const r = compte
    ? await rembourserPaiement(p.fournisseur, compte.cles, p.reference_externe, { montant: p.montant, idempotence: p.id }, deps.fournisseurs).catch(() => ({ ok: false as const, raison: "Remboursement automatique impossible." }))
    : { ok: false as const, raison: "Compte de paiement déconnecté." };
  await supabase.from("notifications").insert({
    gestionnaire_id: p.gestionnaire_id,
    type: "commande_a_rembourser",
    titre: r.ok ? `Commande ${n} : ancien paiement remboursé` : `Commande ${n} : ancien paiement à rembourser`,
    message: `Votre client a payé ${montant} sur l'ancien lien de cette commande, complétée depuis. ${r.ok ? "Ce montant a été remboursé automatiquement" : `Remboursez ${montant} depuis votre compte ${nomFournisseur(p.fournisseur)} (${r.raison.replace(/[.\s]+$/, "")})`} ; la commande suit son nouveau lien.`,
    lien: `${cheminCommandes(c.metier, c.etablissement_id)}&vue=historique&q=${c.numero}`,
  });
  const { data: etab } = await supabase.from("restaurant_etablissements").select("experience, livraison").eq("id", c.etablissement_id).maybeSingle();
  const tu = optionsSuivi(etab as { experience?: unknown; livraison?: unknown } | null).tutoiement;
  const suite = c.statut === "attente_paiement" ? (tu ? " Pour la lancer, touche le dernier bouton « Payer »." : " Pour la lancer, touchez le dernier bouton « Payer ».") : "";
  await prevenirClient(supabase, c, "ancien_paiement", `J'ai reçu ${tu ? "ton" : "votre"} paiement de ${montant} sur l'ancien lien de ${tu ? "ta" : "votre"} commande ${n}. Le remboursement est en cours.${suite}`, deps);
  return "ancien_lien" as const;
}

// Liens encore ouverts d'une commande, relus chez le fournisseur avant de la
// compléter (le client vient peut-être de payer).
export async function verifierPaiementsCommande(supabase: SupabaseClient, commandeId: string, deps: DependancesPaiements = {}) {
  const { data } = await supabase.from("restaurant_paiements").select(COLONNES_PAIEMENT).eq("commande_id", commandeId).eq("statut", "en_attente");
  for (const brut of (data ?? []) as Record<string, unknown>[]) {
    const p = lirePaiement(brut);
    if (p.compte_id) await verifierEtAppliquer(supabase, p, await compteAvecCles(supabase, { id: p.compte_id }), deps);
  }
}

// Relit le paiement chez le fournisseur et applique le résultat.
export async function verifierEtAppliquer(supabase: SupabaseClient, p: PaiementLigne, compte: CompteAvecCles | null, deps: DependancesPaiements = {}): Promise<EtatPaiement | null> {
  const maintenant = deps.maintenant?.() ?? new Date();
  if (!compte) return null;
  let etat: EtatPaiement;
  try {
    etat = await verifierPaiement(p.fournisseur, compte.cles, p.reference_externe, { montant: p.montant, devise: p.devise, test: p.mode_test }, deps.fournisseurs);
  } catch (erreur) {
    await supabase.from("restaurant_paiements").update({ derniere_verification_le: maintenant.toISOString() }).eq("id", p.id);
    if (erreur instanceof ErreurFournisseur && erreur.code === "cle_invalide") await signalerErreurCompte(supabase, compte, erreur.message);
    else console.error("[restaurant] Vérification de paiement impossible", { paiement: p.id, erreur: (erreur as Error)?.name });
    return null;
  }
  await marquerCompteFonctionnel(supabase, compte.id);
  if (etat.statut === "payee") {
    await appliquerPaiementConfirme(supabase, p, etat, deps);
  } else {
    await supabase.from("restaurant_paiements").update({ derniere_verification_le: maintenant.toISOString(), ...(etat.lienTableau ? { lien_tableau: etat.lienTableau } : {}) }).eq("id", p.id);
  }
  return etat;
}

// --- Notifications des fournisseurs ---------------------------------------------

// Vérifie la signature et renvoie les références de paiement à relire.
// null = signature refusée.
export function referencesNotification(fournisseur: Fournisseur, compte: CompteAvecCles, corps: string, entetes: Headers, maintenant = new Date()): string[] | null {
  if (fournisseur === "stripe") {
    const secret = compte.cles.webhook_secret;
    if (!secret || !verifierSignatureStripe(corps, entetes.get("stripe-signature"), secret, maintenant)) return null;
    try {
      const ev = JSON.parse(corps) as { type?: string; data?: { object?: { id?: string; object?: string } } };
      const o = ev.data?.object;
      return o?.object === "checkout.session" && typeof o.id === "string" ? [o.id] : [];
    } catch {
      return [];
    }
  }
  if (fournisseur === "flutterwave") {
    if (!verifierHashFlutterwave(entetes.get("verif-hash"), compte.cles.hash ?? "")) return null;
    try {
      const j = JSON.parse(corps) as { data?: { tx_ref?: string }; txRef?: string; tx_ref?: string };
      const ref = j.data?.tx_ref ?? j.txRef ?? j.tx_ref;
      return typeof ref === "string" ? [ref] : [];
    } catch {
      return [];
    }
  }
  // PayDunya : formulaire « data[hash]=…&data[invoice][token]=… » (ou JSON).
  let hash: string | null = null;
  let token: string | null = null;
  const type = entetes.get("content-type") ?? "";
  if (type.includes("json")) {
    try {
      const j = JSON.parse(corps) as { data?: { hash?: string; invoice?: { token?: string } } };
      hash = j.data?.hash ?? null;
      token = j.data?.invoice?.token ?? null;
    } catch {
      return null;
    }
  } else {
    const f = new URLSearchParams(corps);
    hash = f.get("data[hash]");
    token = f.get("data[invoice][token]");
  }
  if (!verifierHashPaydunya(hash, compte.cles.master ?? "")) return null;
  return token ? [token] : [];
}

export async function traiterNotification(supabase: SupabaseClient, compte: CompteAvecCles, references: string[], deps: DependancesPaiements = {}) {
  for (const ref of references.slice(0, 5)) {
    const { data } = await supabase
      .from("restaurant_paiements")
      .select(COLONNES_PAIEMENT)
      .eq("fournisseur", compte.fournisseur)
      .eq("reference_externe", ref)
      .eq("gestionnaire_id", compte.gestionnaire_id)
      .maybeSingle();
    if (!data) continue;
    const p = lirePaiement(data as Record<string, unknown>);
    if (p.statut === "payee" || p.statut === "echouee") continue;
    await verifierEtAppliquer(supabase, p, compte, deps);
  }
}

// --- Tâches (pg_cron « akilai-restaurant ») ----------------------------------------

export const MOTIF_ANNULATION_PAIEMENT = "Paiement non reçu dans le délai";

export async function traiterPaiementsEnAttente(supabase: SupabaseClient, deps: DependancesPaiements = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan = { verifies: 0, payes: 0, rappels: 0, expires: 0 };
  const { data } = await supabase.from("restaurant_paiements").select(COLONNES_PAIEMENT).eq("statut", "en_attente").order("expire_le").limit(40);
  const comptes = new Map<string, CompteAvecCles | null>();
  const cacheReglages = new Map<string, ReglagesRappel>();
  // Commande que le client est en train de compléter : ni relance ni
  // expiration au milieu de ses ajouts (l'ancien lien reste vérifié).
  const enReprise = await commandesEnReprise(supabase, ((data ?? []) as { commande_id: string }[]).map((l) => l.commande_id), maintenant);
  for (const brut of (data ?? []) as Record<string, unknown>[]) {
    const p = lirePaiement(brut);
    if (p.compte_id && !comptes.has(p.compte_id)) comptes.set(p.compte_id, await compteAvecCles(supabase, { id: p.compte_id }));
    const compte = p.compte_id ? comptes.get(p.compte_id) ?? null : null;
    const expire = maintenant.getTime() >= Date.parse(p.expire_le);

    // Vérification régulière : chaque minute sans notification, toutes les
    // 5 minutes en secours sinon, et toujours juste avant l'expiration.
    const intervalle = compte?.notification === "verification" ? 50_000 : 5 * 60_000;
    const due = !p.derniere_verification_le || maintenant.getTime() - Date.parse(p.derniere_verification_le) >= intervalle;
    if (compte && (due || expire)) {
      bilan.verifies++;
      const etat = await verifierEtAppliquer(supabase, p, compte, deps);
      if (etat?.statut === "payee") {
        bilan.payes++;
        continue;
      }
    }

    if (enReprise.has(p.commande_id)) continue;
    if (expire) {
      const { data: fermes } = await supabase
        .from("restaurant_paiements")
        .update({ statut: "expiree", updated_at: maintenant.toISOString() })
        .eq("id", p.id)
        .eq("statut", "en_attente")
        .select("id");
      if (!fermes?.length) continue;
      bilan.expires++;
      if (compte) await annulerLien(p.fournisseur, compte.cles, p.reference_externe, deps.fournisseurs).catch(() => undefined);
      if (p.obligatoire) {
        const { data: annulee } = await supabase
          .from("restaurant_commandes")
          .update({ statut: "annulee", annulee_le: maintenant.toISOString(), motif_annulation: MOTIF_ANNULATION_PAIEMENT, updated_at: maintenant.toISOString() })
          .eq("id", p.commande_id)
          .eq("statut", "attente_paiement")
          .select(COLONNES_COMMANDE)
          .maybeSingle();
        if (annulee) {
          const c = lireCommande(annulee as Record<string, unknown>);
          const { data: etab } = await supabase.from("restaurant_etablissements").select("experience, livraison").eq("id", c.etablissement_id).maybeSingle();
          const opts = optionsSuivi(etab as { experience?: unknown; livraison?: unknown } | null);
          const texte =
            messageSuivi("annulee", c, "", maintenant, "UTC", opts) +
            (opts.tutoiement ? " Le délai de paiement est dépassé, rien ne t'a été débité. Écris-moi si tu veux commander à nouveau." : " Le délai de paiement est dépassé, rien ne vous a été débité. Écrivez-moi si vous souhaitez commander à nouveau.");
          await prevenirClient(supabase, c, "paiement_expire", texte, deps);
        }
      }
      continue;
    }

    // Relance unique (migration 059) : rappel_minutes après la validation
    // (Réglages → Paiement, 10 min par défaut), avec le bouton « Payer »,
    // pour tout paiement en ligne encore en attente.
    if (!p.rappel_envoye_le) {
      const reglages = await reglagesPaiementEtab(supabase, p.etablissement_id, cacheReglages);
      if (maintenant.getTime() >= instantRappelPaiement(p.created_at, p.expire_le, reglages.rappel_minutes)) {
        const c = await lireCommandeParId(supabase, p.commande_id);
        if (!c || !STATUTS_RAPPEL_PAIEMENT.includes(c.statut) || c.paiement_statut === "payee") continue;
        const { data: marque } = await supabase.from("restaurant_paiements").update({ rappel_envoye_le: maintenant.toISOString() }).eq("id", p.id).is("rappel_envoye_le", null).select("id");
        if (!marque?.length) continue;
        const fuseau = await lireFuseauEtablissement(supabase, p.gestionnaire_id, p.etablissement_id);
        // Texte personnalisable (Réglages → Expérience → Relance de
        // paiement), au ton de l'établissement ; bouton « Payer » ajouté.
        // Page de paiement AkilAI (migration 075), sinon ancienne redirection.
        const lien = p.code ? urlCheckout(p.code, p.devise, urlApplication()) : `${urlApplication()}/api/restaurant/payer/${p.id}`;
        const numero = numeroCourt(c.numero);
        const montant = formaterPrix(p.montant, p.devise);
        const texte = texteMessageSuivi(
          "relance_paiement",
          { numero, mode: c.mode, heure: null, montant, lienPaiement: lien, obligatoire: p.obligatoire, jusqua: libelleCreneau(p.expire_le, maintenant, fuseau) },
          { tutoiement: reglages.tutoiement, perso: reglages.perso, mots: motsMetier(c.metier) }
        );
        await prevenirClient(supabase, c, "rappel_paiement", texte, deps, { type: "cta", bouton: libelleBoutonPayer(montant), chemin: p.code ?? p.id, url: lien }, {
          noms: modelesPourSuivi("relance_paiement", c, reglages.tutoiement),
          valeurs: { numero, montant, lien_paiement: lien },
        });
        bilan.rappels++;
      }
    }
  }
  return bilan;
}

// --- R1-d : abandon avant paiement ---------------------------------------------------

export const MOTIF_ANNULATION_CLIENT = "Annulée par le client avant paiement";

// Le client renonce à une commande qui attend son paiement obligatoire :
// lien annulé chez le fournisseur, commande annulée (rien n'était parti en
// cuisine). Renvoie le numéro de la commande annulée, sinon null.
export async function annulerCommandeNonPayee(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, deps: DependancesPaiements = {}): Promise<number | null> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const { data } = await supabase
    .from("restaurant_commandes")
    .update({ statut: "annulee", annulee_le: maintenant.toISOString(), motif_annulation: MOTIF_ANNULATION_CLIENT, updated_at: maintenant.toISOString() })
    .eq("id", commandeId)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", "attente_paiement")
    .select("numero")
    .maybeSingle();
  if (!data) return null;
  const { data: paiements } = await supabase
    .from("restaurant_paiements")
    .update({ statut: "annulee", updated_at: maintenant.toISOString() })
    .eq("commande_id", commandeId)
    .eq("statut", "en_attente")
    .select(COLONNES_PAIEMENT);
  for (const brut of (paiements ?? []) as Record<string, unknown>[]) {
    const p = lirePaiement(brut);
    const compte = p.compte_id ? await compteAvecCles(supabase, { id: p.compte_id }) : null;
    if (compte) await annulerLien(p.fournisseur, compte.cles, p.reference_externe, deps.fournisseurs).catch(() => undefined);
  }
  console.info("[restaurant] Commande annulée par le client avant paiement", { commande: commandeId });
  return (data as { numero: number }).numero;
}
