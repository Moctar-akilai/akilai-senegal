// ============================================================================
// Module Restaurant : réclamations après une commande (migration 060), côté
// serveur. Ouverture (réponse au message de bonne réception, ou plainte
// écrite juste après une commande), déroulé décidé par deciderReclamation
// (reclamations-commun.ts), enregistrement, notification de l'équipe, geste
// accordé (code personnel à usage unique, appliqué tout seul à la commande
// suivante). Jamais de remboursement automatique.
// ============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { lireExperience, type GesteValable } from "./experience-commun";
import { numeroCourt, type Commande } from "./commandes-commun";
import { signalerARembourser } from "./commandes";
import { lireReponseReception } from "./fidelisation";
import { signaleProbleme } from "./fidelisation-commun";
import type { Devise } from "./menu-commun";
import {
  calculerReclamations,
  deciderReclamation,
  LIBELLES_MOTIF_TRANSFERT,
  LIBELLES_PROBLEME,
  resumeReclamation,
  texteGeste,
  TYPES_PROBLEME,
  type Decision,
  type EtatReclamation,
  type GesteAccorde,
  type InteractifReclamation,
  type Issue,
  type MessageReclamation,
  type StatistiquesReclamations,
  type TypeProbleme,
} from "./reclamations-commun";

// Une réclamation sans réponse du client depuis 24 h n'est plus poursuivie.
const DUREE_RECLAMATION_ACTIVE_MS = 24 * 3600_000;
// Plainte écrite sans le message de bonne réception : commande terminée
// depuis moins de 6 h, ou en livraison.
const FENETRE_PLAINTE_MS = 6 * 3600_000;

export type ActionReclamation = {
  reclamationId: string;
  commandeId: string;
  numero: string;
  texte: string;
  interactif?: InteractifReclamation;
  issue: Issue;
  motif: string | null;
  // Résumé pour l'équipe (carte, notification, transfert).
  resume: string;
  tutoiement: boolean;
};

type LigneReclamation = EtatReclamation & { id: string; commande_id: string; etablissement_id: string; contact_id: string | null };

type CommandeReclamation = Pick<Commande, "id" | "numero" | "articles" | "total" | "frais_livraison" | "devise" | "paiement_statut" | "paiement_mode" | "etablissement_id"> & { contact_id: string | null };

const COLONNES = "id, commande_id, etablissement_id, contact_id, mode, statut, etape, type, plats, photos, description, remboursement_demande, geste, relances";

export type DependancesReclamation = { aleatoire?: () => number };

export async function gestesValables(supabase: SupabaseClient, gestionnaireId: string, contactId: string | null, etablissementId: string, maintenant: Date): Promise<GesteValable[]> {
  if (!contactId) return [];
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select("geste, created_at")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .eq("etablissement_id", etablissementId)
    .eq("statut", "acceptee")
    .order("created_at", { ascending: false })
    .limit(10);
  return ((data ?? []) as { geste: GesteAccorde | null }[])
    .map((r) => r.geste)
    .filter((g): g is GesteAccorde => !!g && !!g.code && !!g.expire_le && new Date(g.expire_le).getTime() >= maintenant.getTime())
    .map((g) => ({ type: g.type, code: g.code, montant_type: g.montant_type, valeur: g.valeur, plafond: g.plafond, produit_id: g.produit_id, produit_nom: g.produit_nom, expire_le: g.expire_le }));
}

async function reclamationActive(supabase: SupabaseClient, gestionnaireId: string, conversationId: string, maintenant: Date): Promise<LigneReclamation | null> {
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select(COLONNES)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("conversation_id", conversationId)
    .in("statut", ["collecte", "proposee"])
    .gte("maj_le", new Date(maintenant.getTime() - DUREE_RECLAMATION_ACTIVE_MS).toISOString())
    .order("maj_le", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as LigneReclamation | null) ?? null;
}

// Plainte écrite sans le message de bonne réception : dernière commande de la
// conversation terminée depuis moins de 6 h (ou en livraison), pas de panier
// en cours (« il manque la boisson » pendant une commande concerne le panier).
async function commandePourPlainte(supabase: SupabaseClient, gestionnaireId: string, conversationId: string, maintenant: Date): Promise<string | null> {
  const depuis = new Date(maintenant.getTime() - FENETRE_PLAINTE_MS).toISOString();
  const [{ data: commande }, { data: panier }] = await Promise.all([
    supabase
      .from("restaurant_commandes")
      .select("id, statut, terminee_le, reclamation_le, created_at")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("conversation_id", conversationId)
      .gte("created_at", new Date(maintenant.getTime() - 24 * 3600_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("restaurant_paniers").select("articles").eq("gestionnaire_id", gestionnaireId).eq("conversation_id", conversationId).eq("statut", "actif").maybeSingle(),
  ]);
  const c = commande as { id: string; statut: string; terminee_le: string | null; reclamation_le: string | null } | null;
  if (!c || c.reclamation_le) return null;
  if (Array.isArray((panier as { articles?: unknown[] } | null)?.articles) && ((panier as { articles: unknown[] }).articles.length ?? 0) > 0) return null;
  const recente = (c.statut === "terminee" && !!c.terminee_le && c.terminee_le >= depuis) || c.statut === "en_livraison";
  if (!recente) return null;
  const { data } = await supabase.from("restaurant_commandes").update({ reclamation_le: maintenant.toISOString() }).eq("id", c.id).eq("gestionnaire_id", gestionnaireId).is("reclamation_le", null).select("id").maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

async function ouvrir(supabase: SupabaseClient, e: { gestionnaireId: string; conversationId: string; contactId: string | null; commandeId: string; maintenant: Date }): Promise<LigneReclamation | null> {
  const { data: c } = await supabase.from("restaurant_commandes").select("etablissement_id").eq("id", e.commandeId).eq("gestionnaire_id", e.gestionnaireId).maybeSingle();
  const etabId = (c as { etablissement_id: string } | null)?.etablissement_id;
  if (!etabId) return null;
  const { data: etab } = await supabase.from("restaurant_etablissements").select("experience").eq("id", etabId).maybeSingle();
  const mode = lireExperience((etab as { experience?: unknown } | null)?.experience).reclamations.mode;
  const { data, error } = await supabase
    .from("restaurant_reclamations")
    .insert({
      gestionnaire_id: e.gestionnaireId,
      etablissement_id: etabId,
      commande_id: e.commandeId,
      contact_id: e.contactId,
      conversation_id: e.conversationId,
      mode,
      statut: "collecte",
      created_at: e.maintenant.toISOString(),
      maj_le: e.maintenant.toISOString(),
    })
    .select(COLONNES)
    .single();
  // Une réclamation existe déjà pour cette commande : on ne recommence pas.
  if (error) return null;
  return data as LigneReclamation;
}

// Point d'entrée appelé par repondreAuClient avant l'IA. null : le message
// ne concerne pas une réclamation.
export async function traiterReclamation(
  supabase: SupabaseClient,
  e: { gestionnaireId: string; conversationId: string; contactId: string | null; message: MessageReclamation; maintenant: Date },
  deps: DependancesReclamation = {}
): Promise<ActionReclamation | null> {
  let ligne = await reclamationActive(supabase, e.gestionnaireId, e.conversationId, e.maintenant);
  if (!ligne) {
    if (!e.message.texte?.trim()) return null;
    const reception = await lireReponseReception(supabase, { gestionnaireId: e.gestionnaireId, conversationId: e.conversationId, texte: e.message.texte, maintenant: e.maintenant });
    const commandeId = reception?.commandeId ?? (signaleProbleme(e.message.texte) ? await commandePourPlainte(supabase, e.gestionnaireId, e.conversationId, e.maintenant) : null);
    if (!commandeId) return null;
    ligne = await ouvrir(supabase, { ...e, commandeId });
    if (!ligne) return null;
  }

  const [{ data: commandeLue }, { data: etabLu }] = await Promise.all([
    supabase.from("restaurant_commandes").select("id, numero, articles, total, frais_livraison, devise, paiement_statut, paiement_mode, etablissement_id, contact_id").eq("id", ligne.commande_id).eq("gestionnaire_id", e.gestionnaireId).maybeSingle(),
    supabase.from("restaurant_etablissements").select("experience, devise").eq("id", ligne.etablissement_id).maybeSingle(),
  ]);
  const commande = commandeLue as CommandeReclamation | null;
  if (!commande) return null;
  const exp = lireExperience((etabLu as { experience?: unknown } | null)?.experience);
  const reglages = exp.reclamations;
  const tutoiement = exp.ton !== "vouvoiement";
  const devise = ((commande.devise ?? (etabLu as { devise?: string } | null)?.devise) === "EUR" ? "EUR" : "XOF") as Devise;

  // Plats offerts prévus par le restaurant (prix et nom actuels du menu) et
  // gestes déjà accordés à ce client sur la période.
  const idsProduits = TYPES_PROBLEME.map((t) => reglages.gestes[t]).flatMap((g) => (g.type === "plat_offert" ? [g.produit_id] : []));
  const debutPeriode = new Date(e.maintenant.getTime() - reglages.periode_jours * 86_400_000).toISOString();
  const [{ data: produits }, { count: recents }] = await Promise.all([
    idsProduits.length
      ? supabase.from("restaurant_produits").select("id, nom, prix, statut").eq("gestionnaire_id", e.gestionnaireId).in("id", idsProduits)
      : Promise.resolve({ data: [] as unknown[] }),
    ligne.contact_id
      ? supabase
          .from("restaurant_reclamations")
          .select("id", { count: "exact", head: true })
          .eq("gestionnaire_id", e.gestionnaireId)
          .eq("contact_id", ligne.contact_id)
          .eq("statut", "acceptee")
          .gte("created_at", debutPeriode)
      : Promise.resolve({ count: 0 }),
  ]);
  const listeProduits = (produits ?? []) as { id: string; nom: string; prix: number; statut: string }[];
  const articles = (Array.isArray(commande.articles) ? commande.articles : []).map((a) => String((a as { nom?: unknown }).nom ?? "")).filter((n) => n && !/\(offert\)$/.test(n));
  const numero = numeroCourt(commande.numero);

  const etatLu: EtatReclamation = {
    mode: ligne.mode,
    statut: ligne.statut,
    etape: ligne.etape ?? null,
    type: ligne.type ?? null,
    plats: ligne.plats ?? [],
    photos: ligne.photos ?? [],
    description: ligne.description ?? "",
    remboursement_demande: ligne.remboursement_demande === true,
    geste: ligne.geste ?? null,
    relances: ligne.relances ?? 0,
  };
  const decision: Decision = deciderReclamation(
    etatLu,
    e.message,
    {
      reglages,
      numero,
      articles,
      totalCommande: Number(commande.total) || 0,
      fraisLivraison: Number(commande.frais_livraison) || 0,
      devise,
      tutoiement,
      produit: (t: TypeProbleme) => {
        const g = reglages.gestes[t];
        if (g.type !== "plat_offert") return null;
        const p = listeProduits.find((x) => x.id === g.produit_id && x.statut !== "masque");
        return p ? { nom: p.nom, prix: Number(p.prix) } : null;
      },
      gestesRecents: recents ?? 0,
    },
    e.maintenant,
    deps.aleatoire ? () => genererAvec(deps.aleatoire!) : undefined
  );

  const etat = decision.etat;
  const resume = resumeReclamation({ type: etat.type, plats: etat.plats, description: etat.description, photos: etat.photos.length, remboursement: etat.remboursement_demande });
  const gesteTexte = etat.statut === "acceptee" && etat.geste ? `${texteGeste(etat.geste, false).replace(/^./, (x) => x.toUpperCase())} · code ${etat.geste.code}` : null;
  await supabase
    .from("restaurant_reclamations")
    .update({
      statut: etat.statut,
      etape: etat.etape,
      type: etat.type,
      plats: etat.plats,
      photos: etat.photos,
      description: etat.description,
      remboursement_demande: etat.remboursement_demande,
      geste: etat.geste,
      relances: etat.relances,
      resume,
      motif_transfert: decision.motif ?? null,
      traitee_sans_equipe: decision.issue === "acceptee",
      maj_le: e.maintenant.toISOString(),
    })
    .eq("id", ligne.id)
    .eq("gestionnaire_id", e.gestionnaireId);
  if (decision.issue === "transfert" || decision.issue === "acceptee") {
    await supabase
      .from("restaurant_commandes")
      .update({ reclamation_resume: resume, reclamation_geste: gesteTexte, reclamation_le: e.maintenant.toISOString() })
      .eq("id", commande.id)
      .eq("gestionnaire_id", e.gestionnaireId)
      .is("reclamation_geste", null);
  }

  if (decision.issue === "transfert") {
    // Demande de remboursement : jamais automatique. Payée en ligne → « À
    // rembourser » (l'équipe rembourse depuis le compte du fournisseur).
    if (etat.remboursement_demande && commande.paiement_statut === "payee" && commande.paiement_mode === "en_ligne") {
      const { data } = await supabase
        .from("restaurant_commandes")
        .update({ paiement_statut: "a_rembourser" })
        .eq("id", commande.id)
        .eq("gestionnaire_id", e.gestionnaireId)
        .eq("paiement_statut", "payee")
        .select("id, numero, total, devise, etablissement_id, paiement_fournisseur")
        .maybeSingle();
      if (data) await signalerARembourser(supabase, data as unknown as Commande);
    }
    await supabase.from("notifications").insert({
      gestionnaire_id: e.gestionnaireId,
      type: "reclamation_commande",
      titre: `Réclamation sur la commande ${numero}`,
      message: `${resume}${decision.motif ? ` (transférée : ${LIBELLES_MOTIF_TRANSFERT[decision.motif]})` : ""}. La conversation vous est transférée.`.slice(0, 500),
      lien: `/dashboard/messages?c=${e.conversationId}`,
    });
  } else if (decision.issue === "acceptee" && etat.geste) {
    await supabase.from("notifications").insert({
      gestionnaire_id: e.gestionnaireId,
      type: "reclamation_geste",
      titre: `Geste accordé : commande ${numero}`,
      message: `${resume}. Geste accordé par l'assistant : ${gesteTexte}.`.slice(0, 500),
      lien: `/dashboard/restaurant/commandes?e=${commande.etablissement_id}&vue=historique&q=${commande.numero}`,
    });
  }
  console.info("[restaurant] Réclamation", { reclamation: ligne.id, issue: decision.issue, motif: decision.motif ?? null, type: etat.type });
  return { reclamationId: ligne.id, commandeId: commande.id, numero, texte: decision.texte, interactif: decision.interactif, issue: decision.issue, motif: decision.motif ?? null, resume, tutoiement };
}

function genererAvec(aleatoire: () => number) {
  const lettres = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 5; i++) s += lettres[Math.floor(aleatoire() * lettres.length) % lettres.length];
  return `MERCI${s}`;
}

// --- Statistiques ------------------------------------------------------------------------------

export async function lireStatistiquesReclamations(supabase: SupabaseClient, gestionnaireId: string, periode: { debut: Date; fin: Date }, etablissementId?: string): Promise<StatistiquesReclamations> {
  let requete = supabase
    .from("restaurant_reclamations")
    .select("type, statut, traitee_sans_equipe, geste")
    .eq("gestionnaire_id", gestionnaireId)
    .gte("created_at", periode.debut.toISOString())
    .lt("created_at", periode.fin.toISOString())
    .limit(5000);
  if (etablissementId) requete = requete.eq("etablissement_id", etablissementId);
  const { data } = await requete;
  return calculerReclamations((data ?? []) as Parameters<typeof calculerReclamations>[0]);
}

export const libelleType = (t: string | null) => (t && (TYPES_PROBLEME as string[]).includes(t) ? LIBELLES_PROBLEME[t as TypeProbleme] : "Autre");
