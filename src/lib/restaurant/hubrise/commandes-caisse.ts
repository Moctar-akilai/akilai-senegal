import type { SupabaseClient } from "@supabase/supabase-js";
import { chercherCommandeParRef, creerCommandeHubrise, ErreurHubrise, lireCommandeHubrise, modifierStatutHubrise, type DependancesHubrise } from "./api";
import { connexionAvecJeton, enPauseLimite, marquerHubriseFonctionnel, noterLimiteHubrise, signalerEchecHubrise, type ConnexionAvecJeton } from "./connexion";
import { clientPourCommande } from "./clients";
import {
  changementPossible,
  clientHubrise,
  corpsCommandeHubrise,
  DELAIS_ESSAIS_MS,
  isoAvecDecalage,
  LIBELLES_STATUT_CAISSE,
  MAX_ESSAIS_ENVOI,
  memesModifications,
  modificationsDepuisHubrise,
  STATUT_VERS_CAISSE,
  statutDepuisCaisse,
  type CorrespondanceProduit,
} from "./hubrise-commun";
import { COLONNES_COMMANDE, motifDepuisCaisse, numeroCourt, type Commande, type DetailsStatutCaisse, type StatutCommande } from "../commandes-commun";
import { FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { estFuseauIana } from "@/lib/fuseaux-iana";
import { fuseauDe, lireFuseauEtablissement } from "../fuseau-etablissement";

// ============================================================================
// Commandes vers la caisse (HubRise) et statuts de la caisse vers AkilAI.
// - Envoi : dès qu'une commande est annoncée au restaurant (validée, et payée
//   si le paiement en ligne est obligatoire). Nouvel essai après 1, 2 puis
//   5 minutes (en vérifiant d'abord par private_ref qu'un essai précédent
//   n'est pas déjà arrivé), puis alerte au restaurant : la commande reste sur
//   l'écran Commandes, jamais perdue.
// - Statuts : callback « own_order.update » → statut AkilAI et messages au
//   client déjà en place (sans renvoyer le changement à la caisse).
// - Relais : une action faite sur l'écran Commandes est renvoyée à HubRise ;
//   en cas d'échec, la carte indique que la commande est gérée dans la caisse.
// ============================================================================

const COLONNES_ENVOI = `${COLONNES_COMMANDE}, gestionnaire_id`;
type CommandeEnvoi = Commande & { gestionnaire_id: string };

export type DependancesCaisse = DependancesHubrise & { maintenant?: () => Date };

function lire(l: Record<string, unknown>): CommandeEnvoi {
  return {
    ...(l as unknown as CommandeEnvoi),
    sous_total: Number(l.sous_total),
    frais_livraison: Number(l.frais_livraison),
    total: Number(l.total),
    articles: (l.articles as Commande["articles"]) ?? [],
    suivi_client: (l.suivi_client as Commande["suivi_client"]) ?? {},
    hubrise_tentatives: Number(l.hubrise_tentatives) || 0,
  };
}

// Références de caisse des plats, options et formules d'une commande : celles
// du catalogue HubRise (menu importé), sinon la « Référence caisse » saisie
// dans AkilAI (menu géré dans AkilAI, migration 063).
export async function correspondancesCommande(supabase: SupabaseClient, g: string, c: Pick<Commande, "articles">): Promise<Record<string, CorrespondanceProduit>> {
  const ids = [...new Set(c.articles.filter((a) => a.type === "produit").map((a) => a.ref_id))];
  const idsFormules = [...new Set(c.articles.filter((a) => a.type === "formule").map((a) => a.ref_id))];
  const sortie: Record<string, CorrespondanceProduit> = {};
  if (idsFormules.length) {
    const choix = c.articles.filter((a) => a.type === "formule").flatMap((a) => a.choix);
    const idsChoix = [...new Set(choix.map((x) => x.produit_id))];
    const [{ data: formules }, { data: platsChoisis }] = await Promise.all([
      supabase.from("restaurant_formules").select("id, nom, ref_caisse").eq("gestionnaire_id", g).in("id", idsFormules),
      idsChoix.length ? supabase.from("restaurant_produits").select("id, hubrise_sku_ref, ref_caisse").eq("gestionnaire_id", g).in("id", idsChoix) : Promise.resolve({ data: [] }),
    ]);
    const refPlat = new Map(((platsChoisis ?? []) as { id: string; hubrise_sku_ref: string | null; ref_caisse: string | null }[]).map((x) => [x.id, x.hubrise_sku_ref ?? x.ref_caisse]));
    for (const f of (formules ?? []) as { id: string; nom: string; ref_caisse: string | null }[]) {
      // Plats choisis dans la formule : leur référence en option (étape → plat).
      const options: CorrespondanceProduit["options"] = {};
      for (const a of c.articles) {
        if (a.type !== "formule" || a.ref_id !== f.id) continue;
        for (const x of a.choix) (options[x.etape] ??= {})[x.nom] = refPlat.get(x.produit_id) ?? null;
      }
      sortie[f.id] = { produit_nom: f.nom, sku_nom: null, sku_ref: f.ref_caisse, options };
    }
  }
  if (!ids.length) return sortie;
  const { data: produits } = await supabase
    .from("restaurant_produits")
    .select("id, nom, hubrise_produit_nom, hubrise_sku_nom, hubrise_sku_ref, ref_caisse, groupes_options")
    .eq("gestionnaire_id", g)
    .in("id", ids);
  const liste = (produits ?? []) as { id: string; nom: string; hubrise_produit_nom: string | null; hubrise_sku_nom: string | null; hubrise_sku_ref: string | null; ref_caisse: string | null; groupes_options: string[] }[];
  const idsGroupes = [...new Set(liste.flatMap((p) => p.groupes_options ?? []))];
  const { data: groupes } = idsGroupes.length
    ? await supabase.from("restaurant_groupes_options").select("id, nom, options").eq("gestionnaire_id", g).in("id", idsGroupes)
    : { data: [] };
  const parId = new Map(((groupes ?? []) as { id: string; nom: string; options: { nom: string; ref?: string | null }[] }[]).map((x) => [x.id, x]));
  for (const p of liste) {
    const options: CorrespondanceProduit["options"] = {};
    for (const gid of p.groupes_options ?? []) {
      const gr = parId.get(gid);
      if (!gr) continue;
      options[gr.nom] = Object.fromEntries((gr.options ?? []).map((o) => [o.nom, o.ref ?? null]));
    }
    sortie[p.id] = { produit_nom: p.hubrise_produit_nom ?? p.nom, sku_nom: p.hubrise_produit_nom ? p.hubrise_sku_nom : null, sku_ref: p.hubrise_sku_ref ?? p.ref_caisse, options };
  }
  return sortie;
}

// Appelé quand une commande est annoncée au restaurant : la marque « à
// envoyer » si l'établissement est connecté, puis tente l'envoi tout de suite.
export const envoiCaissePermis = (c: { paiement_mode: string; paiement_statut: string; statut: string }) =>
  c.statut !== "attente_paiement" && c.statut !== "refusee" && c.statut !== "annulee" && (c.paiement_mode !== "en_ligne" || c.paiement_statut === "payee");

export async function preparerEnvoiCaisse(supabase: SupabaseClient, g: string, commandeId: string, etablissementId: string, deps: DependancesCaisse = {}) {
  const { data: cx } = await supabase.from("restaurant_hubrise").select("id, envoyer_commandes").eq("etablissement_id", etablissementId).eq("gestionnaire_id", g).maybeSingle();
  if (!cx || !(cx as { envoyer_commandes: boolean }).envoyer_commandes) return;
  // Paiement en ligne : la commande part à la caisse seulement une fois le
  // paiement confirmé (Integration Guide HubRise), même quand le paiement en
  // ligne n'est qu'un choix du client.
  const { data: cmd } = await supabase.from("restaurant_commandes").select("paiement_mode, paiement_statut, statut").eq("id", commandeId).eq("gestionnaire_id", g).maybeSingle();
  const p = cmd as { paiement_mode: string; paiement_statut: string; statut: string } | null;
  if (!p || !envoiCaissePermis(p)) return;
  const { data } = await supabase
    .from("restaurant_commandes")
    .update({ hubrise_statut: "a_envoyer", hubrise_tentatives: 0, hubrise_prochain_essai_le: new Date().toISOString() })
    .eq("id", commandeId)
    .eq("gestionnaire_id", g)
    .is("hubrise_statut", null)
    .select("id");
  if (data?.length) await envoyerCommandeCaisse(supabase, commandeId, deps);
}

export async function envoyerCommandeCaisse(supabase: SupabaseClient, commandeId: string, deps: DependancesCaisse = {}): Promise<"envoyee" | "erreur" | "echec" | "ignoree"> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const { data } = await supabase.from("restaurant_commandes").select(COLONNES_ENVOI).eq("id", commandeId).in("hubrise_statut", ["a_envoyer", "erreur"]).maybeSingle();
  if (!data) return "ignoree";
  const c = lire(data as Record<string, unknown>);
  // Réservation de l'essai (deux passages en même temps n'envoient pas deux fois).
  const tentative = c.hubrise_tentatives + 1;
  const { data: reserve } = await supabase
    .from("restaurant_commandes")
    .update({ hubrise_tentatives: tentative, hubrise_prochain_essai_le: new Date(maintenant.getTime() + 90_000).toISOString() })
    .eq("id", c.id)
    .eq("hubrise_tentatives", c.hubrise_tentatives)
    .select("id");
  if (!reserve?.length) return "ignoree";

  const cx = await connexionAvecJeton(supabase, { etablissementId: c.etablissement_id, gestionnaireId: c.gestionnaire_id });
  if (!cx) return finEchec(supabase, c, "HubRise n'est plus connecté.", maintenant);
  // Pause après un 429 : la commande attend la fin de la pause, sans compter d'essai.
  if (enPauseLimite(cx, maintenant)) {
    await supabase.from("restaurant_commandes").update({ hubrise_statut: "erreur", hubrise_tentatives: c.hubrise_tentatives, hubrise_prochain_essai_le: cx.limite_jusqu_au }).eq("id", c.id);
    return "erreur";
  }
  try {
    let resultat = tentative > 1 ? await chercherCommandeParRef(cx.jeton, c.id, deps) : null;
    if (!resultat) {
      const { data: etab } = await supabase.from("restaurant_etablissements").select("livraison, fuseau_horaire").eq("id", c.etablissement_id).eq("gestionnaire_id", c.gestionnaire_id).maybeSingle();
      const expedition = (etab as { livraison?: { expedition?: unknown } | null } | null)?.livraison?.expedition;
      const exp = typeof expedition === "string" ? expedition : undefined;
      // Client HubRise créé ou mis à jour juste avant la commande (guide).
      const customerId = await clientPourCommande(supabase, cx, c.contact_id, clientHubrise(c, c.mode === "livraison" && exp === "caisse"), deps);
      const corps = corpsCommandeHubrise({
        commande: c,
        correspondances: await correspondancesCommande(supabase, c.gestionnaire_id, c),
        // Fuseau du point de vente HubRise, sinon celui de l'établissement.
        fuseau: estFuseauIana(cx.fuseau) ? cx.fuseau : fuseauDe(etab as { fuseau_horaire?: unknown } | null, FUSEAU_PAR_DEFAUT),
        maintenant,
        chargeLivraison: cx.charge_livraison_ref || cx.charge_livraison_nom ? { ref: cx.charge_livraison_ref, nom: cx.charge_livraison_nom ?? "Livraison" } : null,
        chargeService: cx.charge_service_ref || cx.charge_service_nom ? { ref: cx.charge_service_ref, nom: cx.charge_service_nom ?? "Frais de service" } : null,
        customerId,
        expedition: exp,
      });
      resultat = await creerCommandeHubrise(cx.jeton, corps, deps);
    }
    await supabase
      .from("restaurant_commandes")
      .update({
        hubrise_statut: "envoyee",
        hubrise_order_id: resultat.id,
        hubrise_statut_caisse: resultat.status ?? "new",
        hubrise_envoyee_le: maintenant.toISOString(),
        hubrise_erreur: null,
        hubrise_prochain_essai_le: null,
        updated_at: maintenant.toISOString(),
      })
      .eq("id", c.id);
    await marquerHubriseFonctionnel(supabase, cx.id);
    console.info("[hubrise] Commande envoyée", { commande: c.id, tentative });
    return "envoyee";
  } catch (erreur) {
    const message = erreur instanceof ErreurHubrise ? erreur.message : "Envoi à la caisse impossible.";
    if (erreur instanceof ErreurHubrise && erreur.status === 401) await signalerEchecHubrise(supabase, cx, erreur);
    console.error("[hubrise] Envoi de commande", { commande: c.id, tentative, status: erreur instanceof ErreurHubrise ? erreur.status : undefined });
    // 429 (limite d'appels) : nouvel essai après la pause, sans compter l'essai.
    if (erreur instanceof ErreurHubrise && erreur.status === 429) {
      await noterLimiteHubrise(supabase, cx.id, erreur, maintenant);
      await supabase
        .from("restaurant_commandes")
        .update({ hubrise_statut: "erreur", hubrise_tentatives: c.hubrise_tentatives, hubrise_erreur: message.slice(0, 300), hubrise_prochain_essai_le: new Date(maintenant.getTime() + (erreur.reessayerApresMs ?? 60_000)).toISOString() })
        .eq("id", c.id);
      return "erreur";
    }
    // 422 : la caisse refuse le contenu, un nouvel essai ne changera rien.
    const definitif = erreur instanceof ErreurHubrise && erreur.status === 422;
    if (definitif || tentative >= MAX_ESSAIS_ENVOI) return finEchec(supabase, c, message, maintenant);
    await supabase
      .from("restaurant_commandes")
      .update({ hubrise_statut: "erreur", hubrise_erreur: message.slice(0, 300), hubrise_prochain_essai_le: new Date(maintenant.getTime() + DELAIS_ESSAIS_MS[tentative - 1]).toISOString() })
      .eq("id", c.id);
    return "erreur";
  }
}

async function finEchec(supabase: SupabaseClient, c: CommandeEnvoi, message: string, maintenant: Date): Promise<"echec"> {
  await supabase
    .from("restaurant_commandes")
    .update({ hubrise_statut: "echec", hubrise_erreur: message.slice(0, 300), hubrise_prochain_essai_le: null, hubrise_alerte_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
    .eq("id", c.id);
  await supabase.from("notifications").insert({
    gestionnaire_id: c.gestionnaire_id,
    type: "caisse_erreur",
    titre: `Commande ${numeroCourt(c.numero)} non transmise à la caisse`,
    message: `Elle n'a pas pu être envoyée à votre caisse : traitez-la depuis l'écran Commandes d'AkilAI.${MENTION_REFS}`,
    lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
  });
  // Rien n'est dit au client : la mécanique interne ne le regarde pas, il
  // reçoit l'acceptation ou le refus quand le restaurant traite la commande.
  return "echec";
}

// Rappel dans l'alerte : une caisse refuse souvent un produit sans référence.
const MENTION_REFS = " Vérifiez que les plats et options ont une référence caisse (Réglages → Connexions).";

// Bouton « Renvoyer à la caisse » de l'écran Commandes (commande jamais
// arrivée). Le premier essai relancé commence par chercher la commande chez
// HubRise (private_ref) pour ne jamais la créer deux fois. Une commande
// rejetée par la caisse se traite sur l'écran Commandes.
export async function renvoyerCommandeCaisse(supabase: SupabaseClient, g: string, id: unknown, deps: DependancesCaisse = {}) {
  if (typeof id !== "string") return { ok: false as const, erreur: "Commande invalide." };
  const { data } = await supabase
    .from("restaurant_commandes")
    .update({ hubrise_statut: "a_envoyer", hubrise_tentatives: 1, hubrise_erreur: null, hubrise_alerte_le: null, hubrise_prochain_essai_le: new Date().toISOString() })
    .eq("id", id)
    .eq("gestionnaire_id", g)
    .in("hubrise_statut", ["echec", "erreur"])
    .in("statut", ["nouvelle", "acceptee", "en_preparation"])
    .select("id");
  if (!data?.length) return { ok: false as const, erreur: "Cette commande ne peut pas être renvoyée à la caisse." };
  const r = await envoyerCommandeCaisse(supabase, id, deps);
  return { ok: true as const, resultat: r };
}

export async function traiterEnvoisCaisse(supabase: SupabaseClient, deps: DependancesCaisse = {}, limite = 10) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const { data } = await supabase
    .from("restaurant_commandes")
    .select("id")
    .in("hubrise_statut", ["a_envoyer", "erreur"])
    .lte("hubrise_prochain_essai_le", maintenant.toISOString())
    .order("hubrise_prochain_essai_le")
    .limit(limite);
  let n = 0;
  for (const l of (data ?? []) as { id: string }[]) {
    await envoyerCommandeCaisse(supabase, l.id, deps);
    n++;
  }
  return n;
}

// --- Relais d'une action de l'écran Commandes vers la caisse -------------------

export async function relayerStatutCaisse(supabase: SupabaseClient, c: Pick<Commande, "id" | "etablissement_id" | "hubrise_order_id" | "statut" | "pret_estime_le"> & { mode?: Commande["mode"] }, deps: DependancesCaisse = {}) {
  if (!c.hubrise_order_id) return;
  const statut = STATUT_VERS_CAISSE[c.statut];
  if (!statut) return;
  const cx = await connexionAvecJeton(supabase, { etablissementId: c.etablissement_id });
  if (!cx) return;
  try {
    const fuseau = estFuseauIana(cx.fuseau) ? cx.fuseau : await lireFuseauEtablissement(supabase, cx.gestionnaire_id, c.etablissement_id);
    // confirmed_time = heure promise au client : prête (retrait), servie
    // (sur place) ou livrée (prête + trajet réglé dans Réglages → Livraison).
    let confirmed: string | null = null;
    if (c.statut === "acceptee" && c.pret_estime_le) {
      let instant = new Date(c.pret_estime_le).getTime();
      if (c.mode === "livraison") {
        const { data: etab } = await supabase.from("restaurant_etablissements").select("livraison").eq("id", c.etablissement_id).maybeSingle();
        const delai = Number(((etab as { livraison?: { delai_minutes?: unknown } } | null)?.livraison ?? {}).delai_minutes);
        instant += (Number.isFinite(delai) && delai >= 0 ? delai : 30) * 60_000;
      }
      confirmed = isoAvecDecalage(new Date(instant), fuseau);
    }
    await modifierStatutHubrise(cx.jeton, c.hubrise_order_id, statut, confirmed, deps);
    await supabase.from("restaurant_commandes").update({ hubrise_statut_caisse: statut, hubrise_relais_erreur: null }).eq("id", c.id);
  } catch (erreur) {
    if (erreur instanceof ErreurHubrise && erreur.status === 401) await signalerEchecHubrise(supabase, cx, erreur);
    const message = erreur instanceof ErreurHubrise ? erreur.message : "HubRise est injoignable pour le moment.";
    await supabase.from("restaurant_commandes").update({ hubrise_relais_erreur: message.slice(0, 300) }).eq("id", c.id);
    console.error("[hubrise] Relais de statut", { commande: c.id, status: erreur instanceof ErreurHubrise ? erreur.status : undefined });
  }
}

// --- Statuts venant de la caisse (callback own_order.update) --------------------

export type AppliquerStatut = (c: CommandeEnvoi, cible: StatutCommande, details: DetailsStatutCaisse) => Promise<void>;
// Heure définitive changée par la caisse après l'acceptation (confirmed_time).
export type SignalerHeure = (c: CommandeEnvoi, nouvelle: Date, precedente: Date | null) => Promise<void>;
export const ECART_MIN_HEURE_MS = 60_000;

const lireDate = (v: unknown) => {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export async function traiterMiseAJourCaisse(
  supabase: SupabaseClient,
  evenement: { order_id?: unknown; location_id?: unknown; new_state?: unknown },
  appliquer: AppliquerStatut,
  deps: DependancesCaisse = {},
  // Livraison gérée par la caisse (migration 050) : champ delivery de la
  // commande HubRise. Renvoie vrai si la commande a changé (relue ensuite).
  livraison?: (c: CommandeEnvoi, delivery: Record<string, unknown>) => Promise<boolean>,
  // Heure définitive changée après l'acceptation (migration 073).
  heure?: SignalerHeure
) {
  if (typeof evenement.order_id !== "string" || typeof evenement.location_id !== "string") return "ignore";
  const { data } = await supabase.from("restaurant_commandes").select(COLONNES_ENVOI).eq("hubrise_order_id", evenement.order_id).maybeSingle();
  if (!data) return "inconnue";
  const c0 = lire(data as Record<string, unknown>);
  const cx: ConnexionAvecJeton | null = await connexionAvecJeton(supabase, { locationId: evenement.location_id, gestionnaireId: c0.gestionnaire_id });
  if (!cx || cx.etablissement_id !== c0.etablissement_id) return "ignore";
  let etat = (evenement.new_state ?? null) as { status?: string; confirmed_time?: string | null; delivery?: Record<string, unknown> | null; items?: unknown; total?: unknown; seller_notes?: unknown } | null;
  if (!etat?.status) {
    // Sans état joint : relu chez HubRise.
    try {
      etat = await lireCommandeHubrise(cx.jeton, evenement.order_id, deps);
    } catch (erreur) {
      if (erreur instanceof ErreurHubrise && erreur.status === 401) await signalerEchecHubrise(supabase, cx, erreur);
      throw erreur;
    }
  }
  let c = c0;
  // Modifications faites dans la caisse (articles ajoutés ou retirés, total,
  // note du restaurant) : résumé gardé pour l'écran Commandes.
  if (etat && ("items" in etat || "total" in etat || "seller_notes" in etat)) {
    const modifs = modificationsDepuisHubrise(etat, c0);
    if (!memesModifications(c0.caisse_modifications, modifs)) {
      await supabase.from("restaurant_commandes").update({ caisse_modifications: modifs }).eq("id", c0.id);
      c = { ...c, caisse_modifications: modifs };
      console.info("[hubrise] Commande modifiée dans la caisse", { commande: c0.id, articles: modifs?.articles.length ?? 0, retires: modifs?.retires.length ?? 0 });
    }
  }
  // Livraison d'abord : le lien de suivi est enregistré avant le message
  // « en livraison » au client.
  let livraisonTraitee = false;
  if (livraison && c.mode === "livraison" && etat?.delivery && typeof etat.delivery === "object") {
    if (await livraison(c, etat.delivery)) {
      livraisonTraitee = true;
      const { data: relue } = await supabase.from("restaurant_commandes").select(COLONNES_ENVOI).eq("id", c.id).maybeSingle();
      if (relue) c = lire(relue as Record<string, unknown>);
    }
  }
  const statutCaisse = etat?.status ?? null;
  if (!statutCaisse) return livraisonTraitee ? "livraison" : "ignore";
  await supabase.from("restaurant_commandes").update({ hubrise_statut_caisse: statutCaisse }).eq("id", c.id);
  const cible = statutDepuisCaisse(statutCaisse);
  if (cible === "rejetee") {
    // « rejected » (doc HubRise : la commande n'a pas pu être transmise au
    // point de vente, en général une erreur technique) : alerte au restaurant,
    // la commande reste à traiter sur l'écran Commandes ; aucun message au
    // client.
    const { data: maj } = await supabase.from("restaurant_commandes").update({ hubrise_statut: "rejetee", hubrise_alerte_le: new Date().toISOString() }).eq("id", c.id).neq("hubrise_statut", "rejetee").select("id");
    if (maj?.length) {
      await supabase.from("notifications").insert({
        gestionnaire_id: c.gestionnaire_id,
        type: "caisse_erreur",
        titre: `Commande ${numeroCourt(c.numero)} refusée par la caisse`,
        message: `La caisse n'a pas pu prendre la commande (${LIBELLES_STATUT_CAISSE.rejected}). Traitez-la depuis l'écran Commandes d'AkilAI.${MENTION_REFS}`,
        lien: `/dashboard/restaurant/commandes?e=${c.etablissement_id}`,
      });
    }
    return "rejetee";
  }
  const confirmedTime = lireDate(etat?.confirmed_time);
  let resultat: string = livraisonTraitee ? "livraison" : "inchange";
  if (cible && changementPossible(c.statut, cible)) {
    // « cancelled » (doc HubRise : annulée par le client ou le restaurant) :
    // décision du restaurant, la commande est refusée dans AkilAI, le client
    // prévenu (message selon le motif lu dans la note du restaurant) et
    // remboursé s'il a payé en ligne.
    const refus = cible === "refusee" ? motifDepuisCaisse(etat?.seller_notes, c.articles) : null;
    await appliquer(c, cible, { confirmedTime, motif: refus?.motif ?? null, motifType: refus?.type ?? null, motifProduit: refus?.produit ?? null });
    await marquerHubriseFonctionnel(supabase, cx.id);
    resultat = cible;
  }
  // Heure définitive changée après l'acceptation (l'acceptation enregistre
  // elle-même la première heure) : commande mise à jour et client prévenu.
  const precedente = lireDate(c0.heure_confirmee_caisse);
  const encoursApres = cible && cible !== "refusee" && changementPossible(c.statut, cible) ? cible : c.statut;
  if (
    heure &&
    confirmedTime &&
    c0.statut !== "nouvelle" &&
    ["acceptee", "en_preparation", "prete", "en_livraison"].includes(encoursApres) &&
    (!precedente || Math.abs(confirmedTime.getTime() - precedente.getTime()) >= ECART_MIN_HEURE_MS)
  ) {
    await heure({ ...c, statut: encoursApres }, confirmedTime, precedente);
    if (resultat === "inchange") resultat = "heure";
  }
  return resultat;
}
