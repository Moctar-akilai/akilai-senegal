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
import { envoyerTexteConversation, ErreurHorsFenetre, signalerARembourser } from "./commandes";
import { lireReponseReception } from "./fidelisation";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { fuseauDe } from "./fuseau-etablissement";
import { signaleProbleme } from "./fidelisation-commun";
import type { Devise } from "./menu-commun";
import {
  accorderGeste,
  calculerReclamations,
  deciderReclamation,
  detailLimite,
  ETAT_INITIAL,
  jusquauGeste,
  libelleArticle,
  texteGesteRefuse,
  texteGesteValide,
  type ArticleCommande,
  type ArticleConcerne,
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

export type EntreeHistorique = { numero: string; type: string | null; statut: string; le: string };
type LigneComplete = LigneReclamation & { historique?: EntreeHistorique[] | null };

const COLONNES = "id, commande_id, etablissement_id, contact_id, mode, statut, etape, type, plats, articles, absents, absent_signale, verifie, photos, description, remboursement_demande, geste, relances, historique";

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
    .is("geste_annule_le", null)
    .order("created_at", { ascending: false })
    .limit(10);
  return ((data ?? []) as { geste: GesteAccorde | null }[])
    .map((r) => r.geste)
    .filter((g): g is GesteAccorde => !!g && !!g.code && !!g.expire_le && new Date(g.expire_le).getTime() >= maintenant.getTime())
    .map((g) => ({ type: g.type, code: g.code, montant_type: g.montant_type, valeur: g.valeur, plafond: g.plafond, produit_id: g.produit_id, produit_nom: g.produit_nom, expire_le: g.expire_le }));
}

async function reclamationActive(supabase: SupabaseClient, gestionnaireId: string, conversationId: string, maintenant: Date): Promise<LigneComplete | null> {
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select(COLONNES)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("conversation_id", conversationId)
    .in("statut", ["collecte", "proposee", "a_valider"])
    .gte("maj_le", new Date(maintenant.getTime() - DUREE_RECLAMATION_ACTIVE_MS).toISOString())
    .order("maj_le", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as LigneComplete | null) ?? null;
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
      .eq("metier", "restaurant")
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

// Réclamations précédentes du client (tous établissements du compte) sur la
// période de fréquence : visibles par l'équipe.
async function historiqueClient(supabase: SupabaseClient, gestionnaireId: string, contactId: string | null, jours: number, maintenant: Date, sauf: string): Promise<EntreeHistorique[]> {
  if (!contactId) return [];
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select("commande_id, type, statut, created_at")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .gte("created_at", new Date(maintenant.getTime() - jours * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(20);
  const precedentes = ((data ?? []) as { commande_id: string; type: string | null; statut: string; created_at: string }[]).filter((l) => l.commande_id !== sauf);
  if (!precedentes.length) return [];
  const { data: commandes } = await supabase.from("restaurant_commandes").select("id, numero").eq("gestionnaire_id", gestionnaireId).in("id", precedentes.map((l) => l.commande_id));
  const numeros = new Map(((commandes ?? []) as { id: string; numero: number }[]).map((c) => [c.id, numeroCourt(c.numero)]));
  return precedentes.map((l) => ({ numero: numeros.get(l.commande_id) ?? "?", type: l.type, statut: l.statut, le: l.created_at }));
}

export function texteHistorique(h: EntreeHistorique[] | null | undefined, jours: number) {
  if (!h?.length) return "";
  const date = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(iso));
  return `Déjà ${h.length} réclamation${h.length > 1 ? "s" : ""} sur ${jours} jours : ${h
    .slice(0, 5)
    .map((x) => `${x.numero} (${x.type ? LIBELLES_PROBLEME[x.type as TypeProbleme].toLowerCase() : "autre"}, ${date(x.le)})`)
    .join(", ")}`;
}

async function ouvrir(supabase: SupabaseClient, e: { gestionnaireId: string; conversationId: string; contactId: string | null; commandeId: string; maintenant: Date }): Promise<LigneComplete | null> {
  const { data: c } = await supabase.from("restaurant_commandes").select("etablissement_id").eq("id", e.commandeId).eq("gestionnaire_id", e.gestionnaireId).maybeSingle();
  const etabId = (c as { etablissement_id: string } | null)?.etablissement_id;
  if (!etabId) return null;
  const { data: etab } = await supabase.from("restaurant_etablissements").select("experience").eq("id", etabId).maybeSingle();
  const reglages = lireExperience((etab as { experience?: unknown } | null)?.experience).reclamations;
  const mode = reglages.mode;
  const historique = await historiqueClient(supabase, e.gestionnaireId, e.contactId, reglages.frequence_jours, e.maintenant, e.commandeId);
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
      historique,
      created_at: e.maintenant.toISOString(),
      maj_le: e.maintenant.toISOString(),
    })
    .select(COLONNES)
    .single();
  // Une réclamation existe déjà pour cette commande : on ne recommence pas.
  if (error) return null;
  return data as LigneComplete;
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
    supabase.from("restaurant_etablissements").select("experience, devise, fuseau_horaire").eq("id", ligne.etablissement_id).maybeSingle(),
  ]);
  const commande = commandeLue as CommandeReclamation | null;
  if (!commande) return null;
  const exp = lireExperience((etabLu as { experience?: unknown } | null)?.experience);
  const reglages = exp.reclamations;
  const tutoiement = exp.ton !== "vouvoiement";
  const devise = ((commande.devise ?? (etabLu as { devise?: string } | null)?.devise) === "EUR" ? "EUR" : "XOF") as Devise;

  // Lignes de la commande (avec la catégorie du menu, pour reconnaître « la
  // boisson »), plats du menu absents de la commande, gestes déjà accordés
  // à ce client sur la période.
  const lignes = (Array.isArray(commande.articles) ? commande.articles : []) as unknown as { nom?: string; quantite?: number; prix_unitaire?: number; ref_id?: string; type?: string }[];
  const debutPeriode = new Date(e.maintenant.getTime() - reglages.periode_jours * 86_400_000).toISOString();
  const [{ data: produits }, { data: categories }, { data: gestesPeriode }, fuseau] = await Promise.all([
    supabase.from("restaurant_produits").select("id, nom, categorie_id, statut").eq("gestionnaire_id", e.gestionnaireId).eq("etablissement_id", ligne.etablissement_id).limit(500),
    supabase.from("restaurant_categories").select("id, nom").eq("gestionnaire_id", e.gestionnaireId).eq("etablissement_id", ligne.etablissement_id).limit(200),
    ligne.contact_id
      ? supabase
          .from("restaurant_reclamations")
          .select("geste, created_at, valide_le")
          .eq("gestionnaire_id", e.gestionnaireId)
          .eq("contact_id", ligne.contact_id)
          .eq("statut", "acceptee")
          .is("geste_annule_le", null)
          .gte("created_at", debutPeriode)
          .order("created_at", { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [] }),
    lireFuseau(supabase, e.gestionnaireId).catch(() => "Africa/Dakar").then((f) => fuseauDe(etabLu as { fuseau_horaire?: unknown } | null, f)) as Promise<string>,
  ]);
  const gestesAccordes = (gestesPeriode ?? []) as { geste: GesteAccorde | null; created_at: string; valide_le: string | null }[];
  const recents = gestesAccordes.length;
  const dernier = gestesAccordes[0];
  const dernierGeste = dernier ? { code: dernier.geste?.code ?? "", le: dernier.valide_le ?? dernier.created_at } : null;
  const listeProduits = (produits ?? []) as { id: string; nom: string; categorie_id: string | null; statut: string }[];
  const nomsCategories = new Map(((categories ?? []) as { id: string; nom: string }[]).map((x) => [x.id, x.nom]));
  const articles: ArticleCommande[] = lignes
    .filter((a) => a.nom && !/\(offert\)$/.test(a.nom) && Number(a.prix_unitaire) > 0)
    .map((a) => {
      const p = a.type === "produit" ? listeProduits.find((x) => x.id === a.ref_id) : null;
      return {
        nom: String(a.nom),
        quantite: Math.max(1, Number(a.quantite) || 1),
        montant: Math.round((Number(a.prix_unitaire) || 0) * Math.max(1, Number(a.quantite) || 1) * 100) / 100,
        ref_id: a.ref_id ?? null,
        type: a.type === "formule" ? "formule" : "produit",
        categorie: p?.categorie_id ? (nomsCategories.get(p.categorie_id) ?? null) : null,
      };
    });
  const menu = listeProduits.filter((p) => p.statut !== "masque" && !articles.some((a) => a.ref_id === p.id)).map((p) => p.nom);
  const numero = numeroCourt(commande.numero);

  const etatLu: EtatReclamation = {
    ...ETAT_INITIAL,
    mode: ligne.mode,
    statut: ligne.statut,
    etape: ligne.etape ?? null,
    type: ligne.type ?? null,
    plats: ligne.plats ?? [],
    articles: (ligne.articles ?? []) as ArticleConcerne[],
    absents: ligne.absents ?? [],
    absent_signale: ligne.absent_signale === true,
    verifie: ligne.verifie === true,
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
      menu,
      totalCommande: Number(commande.total) || 0,
      fraisLivraison: Number(commande.frais_livraison) || 0,
      devise,
      tutoiement,
      gestesRecents: recents,
      reclamationsRecentes: (ligne.historique ?? []).length,
      dernierGeste,
    },
    e.maintenant,
    deps.aleatoire ? () => genererAvec(deps.aleatoire!) : undefined
  );
  if (decision.issue === "ignorer") return null;
  const motifDetail = decision.motif === "limite" ? detailLimite(recents, reglages.periode_jours, dernierGeste, fuseau) : (decision.motifDetail ?? null);

  // Rétractation : aucune réclamation gardée, la commande redevient
  // réclamable, ni transfert ni pause.
  if (decision.issue === "close") {
    await supabase.from("restaurant_reclamations").delete().eq("id", ligne.id).eq("gestionnaire_id", e.gestionnaireId);
    await supabase
      .from("restaurant_commandes")
      .update({ reclamation_le: null, reclamation_resume: null, reclamation_geste: null })
      .eq("id", commande.id)
      .eq("gestionnaire_id", e.gestionnaireId);
    console.info("[restaurant] Réclamation retirée par le client", { reclamation: ligne.id });
    return { reclamationId: ligne.id, commandeId: commande.id, numero, texte: decision.texte, interactif: undefined, issue: "close", motif: null, resume: "", tutoiement };
  }

  const etat = decision.etat;
  const resume = resumeReclamation({
    type: etat.type,
    plats: etat.articles.length ? etat.articles.map(libelleArticle) : etat.plats,
    description: etat.description,
    photos: etat.photos.length,
    remboursement: etat.remboursement_demande,
    absents: etat.absents,
  });
  const historique = texteHistorique(ligne.historique, reglages.frequence_jours);
  const gesteTexte =
    etat.statut === "acceptee" && etat.geste
      ? `${texteGeste(etat.geste, false).replace(/^./, (x) => x.toUpperCase())} · code ${etat.geste.code}`
      : etat.statut === "a_valider" && etat.geste
        ? `À valider : ${texteGeste(etat.geste, false)}`
        : etat.statut === "transferee" && etat.geste && !etat.geste.code
          ? `${motifDetail ? `${motifDetail}. ` : ""}Geste possible : ${texteGeste(etat.geste, false)}`
          : null;
  await supabase
    .from("restaurant_reclamations")
    .update({
      statut: etat.statut,
      etape: etat.etape,
      type: etat.type,
      plats: etat.plats,
      articles: etat.articles,
      absents: etat.absents,
      absent_signale: etat.absent_signale,
      verifie: etat.verifie,
      photos: etat.photos,
      description: etat.description,
      remboursement_demande: etat.remboursement_demande,
      geste: etat.geste,
      relances: etat.relances,
      resume,
      motif_transfert: decision.motif ?? null,
      motif_detail: motifDetail,
      traitee_sans_equipe: decision.issue === "acceptee",
      maj_le: e.maintenant.toISOString(),
    })
    .eq("id", ligne.id)
    .eq("gestionnaire_id", e.gestionnaireId);
  if (decision.issue === "transfert" || decision.issue === "acceptee" || decision.issue === "a_valider") {
    await supabase
      .from("restaurant_commandes")
      .update({ reclamation_resume: resume, reclamation_geste: gesteTexte?.slice(0, 200) ?? null, reclamation_le: e.maintenant.toISOString() })
      .eq("id", commande.id)
      .eq("gestionnaire_id", e.gestionnaireId);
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
    // Limite atteinte : raison détaillée et geste qui aurait été proposé,
    // accordable d'un clic sur l'écran Commandes.
    const gestePossible = decision.motif === "limite" && etat.geste ? etat.geste : null;
    const raison = motifDetail ?? (decision.motif ? `transférée : ${LIBELLES_MOTIF_TRANSFERT[decision.motif]}` : null);
    await supabase.from("notifications").insert({
      gestionnaire_id: e.gestionnaireId,
      type: "reclamation_commande",
      titre: `Réclamation sur la commande ${numero}`,
      message: (gestePossible
        ? `${motifDetail}. ${resume}. Geste qui aurait été proposé : ${texteGeste(gestePossible, false)}. Accordez-le d'un clic sur l'écran Commandes si vous le souhaitez.${historique ? ` ${historique}.` : ""}`
        : `${resume}${raison ? ` (${raison})` : ""}.${historique ? ` ${historique}.` : ""} La conversation vous est transférée.`
      ).slice(0, 500),
      lien: gestePossible ? lienCommandes(commande.etablissement_id) : `/dashboard/messages?c=${e.conversationId}`,
    });
  } else if (decision.issue === "a_valider" && etat.geste) {
    await supabase.from("notifications").insert({
      gestionnaire_id: e.gestionnaireId,
      type: "reclamation_a_valider",
      titre: `Geste à valider : commande ${numero}`,
      message: `${resume}. Geste proposé : ${texteGeste(etat.geste, false)}.${historique ? ` ${historique}.` : ""} Validez ou refusez sur l'écran Commandes.`.slice(0, 500),
      lien: lienCommandes(commande.etablissement_id),
    });
  } else if (decision.issue === "acceptee" && etat.geste) {
    await supabase.from("notifications").insert({
      gestionnaire_id: e.gestionnaireId,
      type: "reclamation_geste",
      titre: `Geste accordé : commande ${numero}`,
      message: `${resume}. Geste accordé par l'assistant : ${gesteTexte}.`.slice(0, 500),
      lien: lienCommandes(commande.etablissement_id),
    });
  }
  console.info("[restaurant] Réclamation", { reclamation: ligne.id, issue: decision.issue, motif: decision.motif ?? null, type: etat.type });
  return { reclamationId: ligne.id, commandeId: commande.id, numero, texte: decision.texte, interactif: decision.interactif, issue: decision.issue, motif: decision.motif ?? null, resume, tutoiement };
}

// Réclamation transférée à l'équipe dans les dernières 24 h sur cette
// conversation (encore à traiter par l'équipe).
export async function reclamationTransferee(supabase: SupabaseClient, gestionnaireId: string, conversationId: string, maintenant: Date): Promise<{ id: string; numero: string; tutoiement: boolean } | null> {
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select("id, commande_id, etablissement_id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("conversation_id", conversationId)
    .eq("statut", "transferee")
    .gte("maj_le", new Date(maintenant.getTime() - DUREE_RECLAMATION_ACTIVE_MS).toISOString())
    .order("maj_le", { ascending: false })
    .limit(1)
    .maybeSingle();
  const r = data as { id: string; commande_id: string; etablissement_id: string } | null;
  if (!r) return null;
  const [{ data: c }, { data: etab }] = await Promise.all([
    supabase.from("restaurant_commandes").select("numero").eq("id", r.commande_id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    supabase.from("restaurant_etablissements").select("experience").eq("id", r.etablissement_id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
  ]);
  return { id: r.id, numero: numeroCourt((c as { numero: number } | null)?.numero ?? 0), tutoiement: lireExperience((etab as { experience?: unknown } | null)?.experience).ton !== "vouvoiement" };
}

const lienCommandes = (etablissementId: string) => `/dashboard/restaurant/commandes?e=${etablissementId}#reclamations`;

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
    .select("type, statut, traitee_sans_equipe, geste, geste_annule_le")
    .eq("gestionnaire_id", gestionnaireId)
    .gte("created_at", periode.debut.toISOString())
    .lt("created_at", periode.fin.toISOString())
    .limit(5000);
  if (etablissementId) requete = requete.eq("etablissement_id", etablissementId);
  const { data } = await requete;
  return calculerReclamations((data ?? []) as Parameters<typeof calculerReclamations>[0]);
}

export const libelleType = (t: string | null) => (t && (TYPES_PROBLEME as string[]).includes(t) ? LIBELLES_PROBLEME[t as TypeProbleme] : "Autre");

// --- Décision de l'équipe (migration 061) --------------------------------------------------

export class ErreurReclamation extends Error {
  constructor(message: string, readonly statut = 400) {
    super(message);
    this.name = "ErreurReclamation";
  }
}

export type DependancesDecision = { aleatoire?: () => number; maintenant?: Date; envoyerTexte?: typeof envoyerTexteConversation };

type LigneDecision = { id: string; statut: string; geste: GesteAccorde | null; commande_id: string; conversation_id: string | null; contact_id: string | null; etablissement_id: string; resume: string; geste_annule_le: string | null; created_at: string; motif_transfert?: string | null; motif_detail?: string | null };

// Dossier où l'équipe peut accorder le geste : en attente de validation, ou
// transféré pour limite atteinte avec le geste qui aurait été proposé.
export const gesteEnAttente = (r: Pick<LigneDecision, "statut" | "geste" | "motif_transfert">) =>
  !!r.geste && !r.geste.code && (r.statut === "a_valider" || (r.statut === "transferee" && r.motif_transfert === "limite"));

async function lireReclamation(supabase: SupabaseClient, gestionnaireId: string, id: unknown): Promise<LigneDecision> {
  if (typeof id !== "string" || !id) throw new ErreurReclamation("Réclamation introuvable.", 404);
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select("id, statut, geste, commande_id, conversation_id, contact_id, etablissement_id, resume, geste_annule_le, created_at, motif_transfert, motif_detail")
    .eq("id", id)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (!data) throw new ErreurReclamation("Réclamation introuvable.", 404);
  return data as LigneDecision;
}

// Message au client dans la conversation de la réclamation (fenêtre de 24 h ;
// hors fenêtre, rien n'est envoyé et l'équipe le voit sur le dossier).
async function prevenirClient(supabase: SupabaseClient, gestionnaireId: string, r: LigneDecision, texte: string, deps: DependancesDecision): Promise<boolean> {
  if (!r.conversation_id) return false;
  const { data: conv } = await supabase
    .from("conversations")
    .select("id, gestionnaire_id, canal, channel_account_id, contact_id, dernier_entrant_le")
    .eq("id", r.conversation_id)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (!conv) return false;
  try {
    await (deps.envoyerTexte ?? envoyerTexteConversation)(supabase, conv as Parameters<typeof envoyerTexteConversation>[1], texte, { restaurant: { reclamation: r.commande_id, decision_equipe: true } }, { maintenant: () => deps.maintenant ?? new Date() });
    return true;
  } catch (erreur) {
    if (!(erreur instanceof ErreurHorsFenetre)) console.error("[restaurant] Décision de réclamation non envoyée au client", { reclamation: r.id, erreur: (erreur as Error)?.name });
    return false;
  }
}

async function contexteDecision(supabase: SupabaseClient, gestionnaireId: string, r: LigneDecision) {
  const [{ data: commande }, { data: etab }] = await Promise.all([
    supabase.from("restaurant_commandes").select("id, numero").eq("id", r.commande_id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    supabase.from("restaurant_etablissements").select("experience").eq("id", r.etablissement_id).eq("gestionnaire_id", gestionnaireId).maybeSingle(),
  ]);
  const exp = lireExperience((etab as { experience?: unknown } | null)?.experience);
  return { numero: numeroCourt((commande as { numero: number } | null)?.numero ?? 0), reglages: exp.reclamations, tutoiement: exp.ton !== "vouvoiement" };
}

// Valider d'un clic : code personnel créé, client prévenu.
export async function validerGesteReclamation(supabase: SupabaseClient, gestionnaireId: string, id: unknown, deps: DependancesDecision = {}) {
  const maintenant = deps.maintenant ?? new Date();
  const r = await lireReclamation(supabase, gestionnaireId, id);
  if (!gesteEnAttente(r) || !r.geste) throw new ErreurReclamation("Ce geste n'est plus en attente de validation.", 409);
  const { numero, reglages, tutoiement } = await contexteDecision(supabase, gestionnaireId, r);
  const geste = accorderGeste(r.geste, reglages.validite_jours, maintenant, deps.aleatoire ? () => genererAvec(deps.aleatoire!) : undefined);
  // Mise à jour conditionnelle : deux clics simultanés ne créent qu'un code.
  const { data } = await supabase
    .from("restaurant_reclamations")
    .update({ statut: "acceptee", geste, valide_le: maintenant.toISOString(), traitee_sans_equipe: r.statut === "a_valider", maj_le: maintenant.toISOString() })
    .eq("id", r.id)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", r.statut)
    .select("id")
    .maybeSingle();
  if (!data) throw new ErreurReclamation("Ce geste n'est plus en attente de validation.", 409);
  const gesteTexte = `${texteGeste(geste, false).replace(/^./, (x) => x.toUpperCase())} · code ${geste.code}`;
  await supabase.from("restaurant_commandes").update({ reclamation_geste: gesteTexte.slice(0, 200) }).eq("id", r.commande_id).eq("gestionnaire_id", gestionnaireId);
  const prevenu = await prevenirClient(supabase, gestionnaireId, r, texteGesteValide({ numero, geste: texteGeste(geste, tutoiement), code: geste.code, jusquau: jusquauGeste(geste.expire_le) }, tutoiement), deps);
  await supabase.from("restaurant_reclamations").update({ client_prevenu: prevenu }).eq("id", r.id).eq("gestionnaire_id", gestionnaireId);
  console.info("[restaurant] Geste validé par l'équipe", { reclamation: r.id, client_prevenu: prevenu });
  return { code: geste.code, clientPrevenu: prevenu };
}

// Refuser d'un clic : aucun code, client prévenu.
export async function refuserGesteReclamation(supabase: SupabaseClient, gestionnaireId: string, id: unknown, deps: DependancesDecision = {}) {
  const maintenant = deps.maintenant ?? new Date();
  const r = await lireReclamation(supabase, gestionnaireId, id);
  if (!gesteEnAttente(r)) throw new ErreurReclamation("Ce geste n'est plus en attente de validation.", 409);
  const { numero, tutoiement } = await contexteDecision(supabase, gestionnaireId, r);
  const { data } = await supabase
    .from("restaurant_reclamations")
    .update({ statut: "refusee", refuse_le: maintenant.toISOString(), traitee_sans_equipe: false, maj_le: maintenant.toISOString() })
    .eq("id", r.id)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("statut", r.statut)
    .select("id")
    .maybeSingle();
  if (!data) throw new ErreurReclamation("Ce geste n'est plus en attente de validation.", 409);
  await supabase.from("restaurant_commandes").update({ reclamation_geste: "Geste refusé par votre équipe" }).eq("id", r.commande_id).eq("gestionnaire_id", gestionnaireId);
  // Dossier transféré (limite atteinte) : l'équipe a la conversation en
  // main, aucun message automatique au client.
  if (r.statut === "transferee") {
    console.info("[restaurant] Geste non accordé par l'équipe", { reclamation: r.id });
    return { clientPrevenu: null };
  }
  const prevenu = await prevenirClient(supabase, gestionnaireId, r, texteGesteRefuse(numero, tutoiement), deps);
  await supabase.from("restaurant_reclamations").update({ client_prevenu: prevenu }).eq("id", r.id).eq("gestionnaire_id", gestionnaireId);
  console.info("[restaurant] Geste refusé par l'équipe", { reclamation: r.id, client_prevenu: prevenu });
  return { clientPrevenu: prevenu };
}

// Un code de geste a-t-il déjà servi (remise d'une commande valide) ?
async function codeUtilise(supabase: SupabaseClient, gestionnaireId: string, r: LigneDecision): Promise<boolean> {
  const code = r.geste?.code;
  if (!code || !r.contact_id) return false;
  const { data } = await supabase
    .from("restaurant_commandes")
    .select("remises, statut")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", r.contact_id)
    .gte("created_at", r.created_at)
    .limit(200);
  return ((data ?? []) as { remises: { code?: string }[] | null; statut: string }[]).some(
    (c) => !["refusee", "annulee"].includes(c.statut) && (c.remises ?? []).some((x) => (x.code ?? "").toUpperCase() === code.toUpperCase())
  );
}

// Annuler un code accordé tant qu'il n'a pas servi.
export async function annulerGesteReclamation(supabase: SupabaseClient, gestionnaireId: string, id: unknown, maintenant: Date = new Date()) {
  const r = await lireReclamation(supabase, gestionnaireId, id);
  if (r.statut !== "acceptee" || !r.geste?.code) throw new ErreurReclamation("Aucun code accordé pour cette réclamation.", 409);
  if (r.geste_annule_le) throw new ErreurReclamation("Ce code est déjà annulé.", 409);
  if (await codeUtilise(supabase, gestionnaireId, r)) throw new ErreurReclamation("Ce code a déjà été utilisé sur une commande : il ne peut plus être annulé.", 409);
  await supabase.from("restaurant_reclamations").update({ geste_annule_le: maintenant.toISOString(), maj_le: maintenant.toISOString() }).eq("id", r.id).eq("gestionnaire_id", gestionnaireId);
  const { data: c } = await supabase.from("restaurant_commandes").select("reclamation_geste").eq("id", r.commande_id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const avant = (c as { reclamation_geste: string | null } | null)?.reclamation_geste ?? r.geste.code;
  await supabase.from("restaurant_commandes").update({ reclamation_geste: `${avant.replace(/ \(annulé\)$/, "")} (annulé)`.slice(0, 200) }).eq("id", r.commande_id).eq("gestionnaire_id", gestionnaireId);
  console.info("[restaurant] Code de geste annulé", { reclamation: r.id });
  return { annule: true };
}

// Rappel unique à l'équipe pour un geste non validé après le délai réglé
// (job /api/restaurant/taches).
export async function rappelerValidations(supabase: SupabaseClient, maintenant: Date = new Date()) {
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select("id, gestionnaire_id, etablissement_id, commande_id, resume, geste, maj_le")
    .eq("statut", "a_valider")
    .is("rappel_validation_le", null)
    .order("maj_le", { ascending: true })
    .limit(50);
  let rappels = 0;
  for (const r of (data ?? []) as { id: string; gestionnaire_id: string; etablissement_id: string; commande_id: string; resume: string; geste: GesteAccorde | null; maj_le: string }[]) {
    const [{ data: etab }, { data: commande }] = await Promise.all([
      supabase.from("restaurant_etablissements").select("experience").eq("id", r.etablissement_id).eq("gestionnaire_id", r.gestionnaire_id).maybeSingle(),
      supabase.from("restaurant_commandes").select("numero").eq("id", r.commande_id).eq("gestionnaire_id", r.gestionnaire_id).maybeSingle(),
    ]);
    const delai = lireExperience((etab as { experience?: unknown } | null)?.experience).reclamations.delai_validation_minutes;
    if (maintenant.getTime() - Date.parse(r.maj_le) < delai * 60_000) continue;
    const { data: pris } = await supabase.from("restaurant_reclamations").update({ rappel_validation_le: maintenant.toISOString() }).eq("id", r.id).eq("statut", "a_valider").is("rappel_validation_le", null).select("id").maybeSingle();
    if (!pris) continue;
    const numero = numeroCourt((commande as { numero: number } | null)?.numero ?? 0);
    await supabase.from("notifications").insert({
      gestionnaire_id: r.gestionnaire_id,
      type: "reclamation_a_valider",
      titre: `Rappel : geste à valider, commande ${numero}`,
      message: `Le client attend votre réponse depuis ${delai} minutes. ${r.resume}${r.geste ? `. Geste proposé : ${texteGeste(r.geste, false)}` : ""}.`.slice(0, 500),
      lien: lienCommandes(r.etablissement_id),
    });
    rappels++;
  }
  return { rappels };
}

// --- Dossiers affichés sur l'écran Commandes ------------------------------------------------

export type DossierReclamation = {
  id: string;
  commandeId: string;
  numero: string;
  statut: string;
  type: string | null;
  articles: { nom: string; quantite: number; montant: number }[];
  absents: string[];
  photos: string[];
  resume: string;
  geste: GesteAccorde | null;
  gesteTexte: string | null;
  // Geste que l'équipe peut accorder d'un clic, et raison du transfert.
  aDecider: boolean;
  motifDetail: string | null;
  historique: string;
  clientPrevenu: boolean | null;
  annule: boolean;
  utilise: boolean;
  creeLe: string;
};

// Gestes à valider (14 jours) et codes accordés encore valables, avec les
// photos (URL signées 1 h, jamais le chemin du stockage).
export async function listerDossiersReclamation(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string, maintenant: Date = new Date()): Promise<DossierReclamation[]> {
  const { data } = await supabase
    .from("restaurant_reclamations")
    .select("id, commande_id, contact_id, etablissement_id, conversation_id, statut, type, articles, absents, photos, resume, geste, historique, client_prevenu, geste_annule_le, created_at, motif_transfert, motif_detail")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("etablissement_id", etablissementId)
    .in("statut", ["a_valider", "acceptee", "transferee"])
    .gte("created_at", new Date(maintenant.getTime() - 90 * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(30);
  const lignes = ((data ?? []) as (LigneDecision & { type: string | null; articles: ArticleConcerne[] | null; absents: string[] | null; photos: string[] | null; historique: EntreeHistorique[] | null; client_prevenu: boolean | null })[]).filter(
    (r) =>
      r.statut === "a_valider" ||
      (gesteEnAttente(r) && Date.parse(r.created_at) >= maintenant.getTime() - 14 * 86_400_000) ||
      (r.statut === "acceptee" && r.geste?.expire_le && Date.parse(r.geste.expire_le) >= maintenant.getTime())
  );
  if (!lignes.length) return [];
  const { data: commandes } = await supabase.from("restaurant_commandes").select("id, numero").eq("gestionnaire_id", gestionnaireId).in("id", lignes.map((l) => l.commande_id));
  const numeros = new Map(((commandes ?? []) as { id: string; numero: number }[]).map((c) => [c.id, numeroCourt(c.numero)]));
  return Promise.all(
    lignes.map(async (r) => {
      const photos = (
        await Promise.all(
          (r.photos ?? [])
            .filter((p) => p.startsWith(`${gestionnaireId}/`))
            .slice(0, 6)
            .map(async (p) => (await supabase.storage.from("medias-messages").createSignedUrl(p, 3600)).data?.signedUrl ?? null)
        )
      ).filter((u): u is string => !!u);
      return {
        id: r.id,
        commandeId: r.commande_id,
        numero: numeros.get(r.commande_id) ?? "?",
        statut: r.statut,
        type: r.type,
        articles: (r.articles ?? []).map((a) => ({ nom: a.nom, quantite: a.quantite, montant: a.montant })),
        absents: r.absents ?? [],
        photos,
        resume: r.resume,
        geste: r.geste,
        gesteTexte: r.geste ? texteGeste(r.geste, false) : null,
        aDecider: gesteEnAttente(r),
        motifDetail: r.motif_detail ?? null,
        historique: texteHistorique(r.historique, 90),
        clientPrevenu: r.client_prevenu,
        annule: !!r.geste_annule_le,
        utilise: r.statut === "acceptee" ? await codeUtilise(supabase, gestionnaireId, r) : false,
        creeLe: r.created_at,
      };
    })
  );
}
