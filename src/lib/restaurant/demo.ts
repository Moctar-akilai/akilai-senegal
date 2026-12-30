import type { SupabaseClient } from "@supabase/supabase-js";
import {
  acceptationDemoDue,
  ARRIVEE_DEMO_MINUTES,
  DELAI_ACCEPTATION_DEMO_MS,
  decisionLimiteDemo,
  jourDemo,
  lireReglagesDemo,
  LIVREUR_DEMO,
  MOYEN_PAIEMENT_DEMO,
  PREPARATION_DEMO_MINUTES,
  prochaineEtapeDemo,
  type CompteursDemo,
  type ReglagesDemo,
} from "./demo-commun";

// ============================================================================
// Établissement de démonstration (migration 081), côté serveur.
// Toujours vérifié d'après la base (établissement de la commande ou du
// numéro), jamais d'après une valeur envoyée par le navigateur.
// ============================================================================

type Deps = { maintenant?: () => Date };

export async function lireReglagesDemoServeur(supabase: SupabaseClient): Promise<ReglagesDemo> {
  const { data } = await supabase.from("demo_reglages").select("*").eq("id", true).maybeSingle();
  return lireReglagesDemo(data as Record<string, unknown> | null);
}

export async function etablissementEnDemonstration(supabase: SupabaseClient, etablissementId: string | null | undefined): Promise<boolean> {
  if (!etablissementId) return false;
  const { data } = await supabase.from("restaurant_etablissements").select("demonstration").eq("id", etablissementId).maybeSingle();
  return (data as { demonstration?: boolean } | null)?.demonstration === true;
}

// Numéro WhatsApp d'un établissement de démonstration qui prend les
// commandes : toutes les conversations de ce numéro sont des visites de la
// démonstration.
export async function numeroEnDemonstration(
  supabase: SupabaseClient,
  gestionnaireId: string,
  conversation: { canal?: string | null; channel_account_id?: string | null }
): Promise<boolean> {
  if (conversation.canal !== "whatsapp" || !conversation.channel_account_id) return false;
  const { data } = await supabase
    .from("restaurant_etablissements")
    .select("id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("channel_account_id", conversation.channel_account_id)
    .eq("demonstration", true)
    .eq("commandes_actives", true)
    .limit(1);
  return ((data ?? []) as unknown[]).length > 0;
}

// Numéros de l'équipe (notifications) : jamais limités ni purgés.
export async function numerosEquipe(supabase: SupabaseClient, gestionnaireId: string): Promise<Set<string>> {
  const { data } = await supabase.from("numeros_equipe_notification").select("telephone").eq("gestionnaire_id", gestionnaireId);
  return new Set(((data ?? []) as { telephone: string | null }[]).map((n) => n.telephone ?? "").filter(Boolean));
}

// --- Limites -----------------------------------------------------------------------

export type ResultatLimiteDemo = { limite: boolean; annoncer: boolean; commandesBloquees: boolean };

// Compte un message reçu d'un visiteur (seuls les messages reçus comptent),
// décide de la limite et prévient les administrateurs à 80 % puis 100 % du
// plafond global du jour.
export async function compterMessageDemo(supabase: SupabaseClient, telephone: string, deps: Deps = {}): Promise<ResultatLimiteDemo> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const jour = jourDemo(maintenant);
  const [reglages, { data, error }] = await Promise.all([lireReglagesDemoServeur(supabase), supabase.rpc("demo_compter_message", { p_jour: jour, p_telephone: telephone })]);
  if (error) {
    console.error("[demo] Comptage impossible", { code: error.code });
    return { limite: false, annoncer: false, commandesBloquees: false };
  }
  const ligne = (Array.isArray(data) ? data[0] : data) as CompteursDemo | null;
  const c: CompteursDemo = { messages: Number(ligne?.messages ?? 0), commandes: Number(ligne?.commandes ?? 0), limite_annoncee_le: ligne?.limite_annoncee_le ?? null, messages_jour: Number(ligne?.messages_jour ?? 0), commandes_jour: Number(ligne?.commandes_jour ?? 0) };
  const d = decisionLimiteDemo(c, reglages, jour);
  if (d.alerte) await alerterPlafond(supabase, d.alerte, c, reglages, jour).catch(() => undefined);
  let annoncer = d.annoncer;
  if (annoncer) {
    // Réservation : le message de limite part une seule fois par jour.
    const { data: pris } = await supabase.from("demo_compteurs").update({ limite_annoncee_le: maintenant.toISOString() }).eq("jour", jour).eq("telephone", telephone).is("limite_annoncee_le", null).select("telephone");
    annoncer = !!pris?.length;
  }
  const commandesBloquees = c.commandes >= reglages.commandes_par_numero || c.commandes_jour >= reglages.commandes_par_jour;
  if (d.limite) console.info("[demo] Limite de la démonstration atteinte", { jour, global: c.messages_jour > reglages.messages_par_jour });
  return { limite: d.limite, annoncer, commandesBloquees };
}

async function alerterPlafond(supabase: SupabaseClient, niveau: "80" | "100", c: CompteursDemo, r: ReglagesDemo, jour: string) {
  const colonne = niveau === "100" ? "alerte_100_le" : "alerte_80_le";
  const { data: pris } = await supabase.from("demo_reglages").update({ [colonne]: jour }).eq("id", true).or(`${colonne}.is.null,${colonne}.neq.${jour}`).select("id");
  if (!pris?.length) return;
  const { data: admins } = await supabase.from("profils").select("id").eq("est_admin", true);
  const titre = niveau === "100" ? "Démonstration : plafond du jour atteint" : "Démonstration : 80 % du plafond du jour";
  const message = `${c.messages_jour} messages reçus sur ${r.messages_par_jour} et ${c.commandes_jour} commandes sur ${r.commandes_par_jour} aujourd'hui.${niveau === "100" ? " Les visiteurs reçoivent le message de limite." : ""}`;
  const lignes = ((admins ?? []) as { id: string }[]).map((a) => ({ gestionnaire_id: a.id, type: "demo_plafond", titre, message, lien: "/admin/demonstration" }));
  if (lignes.length) await supabase.from("notifications").insert(lignes);
}

// Plafond de commandes atteint (par numéro ou global) : vérifié aussi à la
// création de la commande.
export async function commandesDemoBloquees(supabase: SupabaseClient, telephone: string | null, deps: Deps = {}): Promise<boolean> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const jour = jourDemo(maintenant);
  const [reglages, { data }] = await Promise.all([lireReglagesDemoServeur(supabase), supabase.from("demo_compteurs").select("telephone, commandes").eq("jour", jour).limit(100000)]);
  const lignes = (data ?? []) as { telephone: string; commandes: number }[];
  const total = lignes.reduce((s, l) => s + Number(l.commandes ?? 0), 0);
  const duNumero = telephone ? Number(lignes.find((l) => l.telephone === telephone)?.commandes ?? 0) : 0;
  return duNumero >= reglages.commandes_par_numero || total >= reglages.commandes_par_jour;
}

export async function compterCommandeDemo(supabase: SupabaseClient, telephone: string | null, deps: Deps = {}) {
  if (!telephone) return;
  const jour = jourDemo(deps.maintenant?.() ?? new Date());
  const { error } = await supabase.rpc("demo_compter_commande", { p_jour: jour, p_telephone: telephone });
  if (error) console.error("[demo] Comptage de la commande impossible", { code: error.code });
}

// --- Acceptation et étapes simulées --------------------------------------------------

// Lancement différé (quelques secondes) après la réponse ; hors requête
// (tests, tâche), rien n'est lancé : la tâche de chaque minute prend le relais.
export type Planificateur = (tache: () => Promise<void>) => void;

export async function planificateurParDefaut(): Promise<Planificateur | null> {
  try {
    const { after } = await import("next/server");
    return (tache) => after(tache);
  } catch {
    return null;
  }
}

type DepsDemo = Deps & { planifier?: Planificateur | null; attendre?: (ms: number) => Promise<void> };

export async function planifierAcceptationDemo(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, deps: DepsDemo & Record<string, unknown> = {}) {
  const planifier = deps.planifier === undefined ? await planificateurParDefaut() : deps.planifier;
  if (!planifier) return;
  const attendre = deps.attendre ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  try {
    planifier(async () => {
      await attendre(DELAI_ACCEPTATION_DEMO_MS);
      await accepterDemo(supabase, gestionnaireId, commandeId, { ...deps, maintenant: undefined }).catch((erreur) =>
        console.error("[demo] Acceptation différée impossible : la tâche prend le relais", { commande: commandeId, erreur: (erreur as Error)?.name })
      );
    });
  } catch {
    // Hors du contexte d'une requête : la tâche de chaque minute prend le relais.
  }
}

// Accepte une commande de démonstration (heure annoncée cohérente avec les
// étapes simulées). Conditionnel : une seule acceptation, un seul message.
export async function accepterDemo(supabase: SupabaseClient, gestionnaireId: string, commandeId: string, deps: Record<string, unknown> & Deps = {}): Promise<boolean> {
  const { data } = await supabase.from("restaurant_commandes").select("id, statut, mode, demonstration").eq("id", commandeId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const c = data as { id: string; statut: string; mode: string; demonstration?: boolean } | null;
  if (!c || c.demonstration !== true || c.statut !== "nouvelle") return false;
  const maintenant = deps.maintenant?.() ?? new Date();
  if (c.mode === "livraison") {
    await supabase
      .from("restaurant_commandes")
      .update({ livraison_arrivee_eta: new Date(maintenant.getTime() + ARRIVEE_DEMO_MINUTES * 60_000).toISOString() })
      .eq("id", c.id)
      .eq("statut", "nouvelle");
  }
  const { accepterCommande, ErreurCommande } = await import("./commandes");
  try {
    await accepterCommande(supabase, gestionnaireId, { id: c.id, minutes: PREPARATION_DEMO_MINUTES }, deps);
    await supabase.from("restaurant_commandes").update({ acceptee_auto: true }).eq("id", c.id);
    console.info("[demo] Commande de démonstration acceptée", { commande: c.id });
    return true;
  } catch (erreur) {
    if (!(erreur instanceof ErreurCommande && erreur.status === 409)) throw erreur;
    return false;
  }
}

// Tâche de chaque minute : acceptation en secours, puis une étape à la fois
// (préparation, prête, en route avec un livreur fictif, livrée). Chaque
// changement est conditionnel sur le statut lu : aucune étape ni aucun
// message ne part deux fois, même si deux passages se chevauchent.
export async function avancerCommandesDemo(supabase: SupabaseClient, deps: Record<string, unknown> & Deps = {}) {
  const maintenant = deps.maintenant?.() ?? new Date();
  const bilan = { acceptees: 0, etapes: 0 };
  const { data } = await supabase
    .from("restaurant_commandes")
    .select("id, gestionnaire_id, statut, mode, acceptee_le, recue_le, created_at, livreur_nom, suivi_client")
    .eq("demonstration", true)
    .in("statut", ["nouvelle", "acceptee", "en_preparation", "prete", "en_livraison"])
    .gt("created_at", new Date(maintenant.getTime() - 86_400_000).toISOString())
    .limit(100);
  const { changerStatutCommande, envoyerSuiviClient, ErreurCommande } = await import("./commandes");
  for (const c of (data ?? []) as { id: string; gestionnaire_id: string; statut: string; mode: string; acceptee_le: string | null; recue_le: string | null; created_at: string; livreur_nom: string | null; suivi_client: Record<string, unknown> | null }[]) {
    try {
      if (acceptationDemoDue(c, maintenant)) {
        if (await accepterDemo(supabase, c.gestionnaire_id, c.id, deps)) bilan.acceptees++;
        continue;
      }
      const etape = prochaineEtapeDemo(c, maintenant);
      if (!etape) continue;
      if (etape === "en_livraison" && !c.livreur_nom) {
        await supabase.from("restaurant_commandes").update({ livreur_nom: LIVREUR_DEMO }).eq("id", c.id).eq("statut", "prete");
      }
      const maj = await changerStatutCommande(supabase, c.gestionnaire_id, { id: c.id, statut: etape }, deps);
      bilan.etapes++;
      // Livraison simulée terminée : message « livrée » (une fois).
      if (etape === "terminee" && c.mode === "livraison" && !maj.suivi_client?.livree) await envoyerSuiviClient(supabase, maj, "livree", deps);
    } catch (erreur) {
      if (!(erreur instanceof ErreurCommande && erreur.status === 409)) console.error("[demo] Étape simulée impossible", { commande: c.id, erreur: (erreur as Error)?.name });
    }
  }
  return bilan;
}

// --- Paiement simulé ---------------------------------------------------------------

export class ErreurPaiementDemo extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
    this.name = "ErreurPaiementDemo";
  }
}

// « Payer (démonstration) » sur la page de paiement : l'établissement est lu
// depuis la commande en base ; refusé (403) s'il n'est pas en
// démonstration ou si le paiement n'est pas simulé. Même chemin qu'un vrai
// paiement confirmé (appliquerPaiementConfirme), sans aucun fournisseur.
export async function payerDemo(supabase: SupabaseClient, code: string, deps: Record<string, unknown> & Deps = {}) {
  if (!/^[A-Za-z0-9]{12}$/.test(code)) throw new ErreurPaiementDemo("Lien de paiement invalide.", 404);
  const { COLONNES_PAIEMENT, lirePaiement, appliquerPaiementConfirme } = await import("./paiements/suivi-paiements");
  const { data } = await supabase.from("restaurant_paiements").select(COLONNES_PAIEMENT).eq("code", code).maybeSingle();
  if (!data) throw new ErreurPaiementDemo("Lien de paiement introuvable.", 404);
  const p = lirePaiement(data as Record<string, unknown>);
  const { data: commande } = await supabase.from("restaurant_commandes").select("id, etablissement_id, gestionnaire_id").eq("id", p.commande_id).maybeSingle();
  const c = commande as { id: string; etablissement_id: string; gestionnaire_id: string } | null;
  const demo = c ? await etablissementEnDemonstration(supabase, c.etablissement_id) : false;
  if (!c || !demo || p.fournisseur !== ("demo" as typeof p.fournisseur) || c.gestionnaire_id !== p.gestionnaire_id) {
    console.warn("[demo] Paiement simulé refusé", { paiement: p.id });
    throw new ErreurPaiementDemo("Paiement simulé indisponible pour cette commande.", 403);
  }
  if (p.statut !== "en_attente") return { statut: p.statut };
  const maintenant = deps.maintenant?.() ?? new Date();
  if (maintenant.getTime() >= Date.parse(p.expire_le)) return { statut: "expiree" };
  const r = await appliquerPaiementConfirme(supabase, p, { statut: "payee", moyen: MOYEN_PAIEMENT_DEMO, reference: `demo-${p.id.slice(0, 8)}`, lienTableau: null }, deps);
  return { statut: "payee", resultat: r };
}

// --- Purge des données des visiteurs --------------------------------------------------

export type BilanPurgeDemo = {
  a_blanc: boolean;
  avant: string;
  etablissements: number;
  conversations: number;
  messages: number;
  contacts: number;
  commandes: number;
  paniers: number;
  fichiers: number;
  evenements: number;
  exemples: { conversations: string[]; contacts: string[] };
};

// etablissementsSimules : exécution à blanc « comme si » ces établissements
// étaient en démonstration (backoffice, avant l'activation) ; jamais de
// suppression dans ce cas.
type DepsPurge = Deps & { aBlanc?: boolean; conservationJours?: number; etablissementsSimules?: string[] };

const PAR_LOT = 200;

function lots<T>(liste: T[], taille = PAR_LOT): T[][] {
  const r: T[][] = [];
  for (let i = 0; i < liste.length; i += taille) r.push(liste.slice(i, i + taille));
  return r;
}

async function listerDossier(supabase: SupabaseClient, bucket: string, dossier: string): Promise<string[]> {
  try {
    const { data } = await supabase.storage.from(bucket).list(dossier, { limit: 1000 });
    return ((data ?? []) as { name: string; id?: string | null }[]).filter((f) => f.id !== null).map((f) => `${dossier}/${f.name}`);
  } catch {
    return [];
  }
}

// Supprime (ou compte, à blanc) ce qui concerne les visiteurs de la
// démonstration plus vieux que la durée de conservation : conversations du
// numéro de démonstration sans activité depuis, leurs messages et fichiers
// (API Storage : une suppression SQL ne retire pas les fichiers), les
// commandes et paniers des établissements de démonstration, et les contacts
// qui n'existent nulle part ailleurs. Jamais : les numéros de l'équipe, une
// conversation qui porte une commande d'un établissement normal (« Restaurant
// test Akilai » partage le même numéro), un contact présent ailleurs.
export async function purgerDemo(supabase: SupabaseClient, deps: DepsPurge = {}): Promise<BilanPurgeDemo> {
  const maintenant = deps.maintenant?.() ?? new Date();
  const reglages = await lireReglagesDemoServeur(supabase);
  const aBlanc = deps.etablissementsSimules ? true : (deps.aBlanc ?? !reglages.purge_active);
  const jours = deps.conservationJours ?? reglages.conservation_jours;
  const avant = new Date(maintenant.getTime() - jours * 86_400_000).toISOString();
  const bilan: BilanPurgeDemo = { a_blanc: aBlanc, avant, etablissements: 0, conversations: 0, messages: 0, contacts: 0, commandes: 0, paniers: 0, fichiers: 0, evenements: 0, exemples: { conversations: [], contacts: [] } };

  const requete = supabase.from("restaurant_etablissements").select("id, gestionnaire_id, channel_account_id");
  const { data: etabs } = deps.etablissementsSimules ? await requete.in("id", deps.etablissementsSimules) : await requete.eq("demonstration", true);
  const etablissements = (etabs ?? []) as { id: string; gestionnaire_id: string; channel_account_id: string | null }[];
  bilan.etablissements = etablissements.length;
  if (!etablissements.length) return bilan;
  const idsEtab = etablissements.map((e) => e.id);
  const comptes = [...new Set(etablissements.map((e) => e.channel_account_id).filter((x): x is string => !!x))];
  const gestionnaires = [...new Set(etablissements.map((e) => e.gestionnaire_id))];
  const equipe = new Set<string>();
  for (const g of gestionnaires) for (const t of await numerosEquipe(supabase, g)) equipe.add(t);

  // Conversations du numéro de démonstration sans activité depuis la limite.
  const conversations: { id: string; gestionnaire_id: string; contact_id: string }[] = [];
  if (comptes.length) {
    const { data } = await supabase
      .from("conversations")
      .select("id, gestionnaire_id, contact_id, dernier_message_le, created_at")
      .in("channel_account_id", comptes)
      .eq("canal", "whatsapp")
      .limit(5000);
    for (const c of (data ?? []) as { id: string; gestionnaire_id: string; contact_id: string; dernier_message_le: string | null; created_at: string }[]) {
      if ((c.dernier_message_le ?? c.created_at) < avant) conversations.push(c);
    }
  }
  const contactsIds = [...new Set(conversations.map((c) => c.contact_id))];
  const contacts = new Map<string, { id: string; telephone: string | null; gestionnaire_id: string }>();
  for (const lot of lots(contactsIds)) {
    const { data } = await supabase.from("contacts").select("id, telephone, gestionnaire_id").in("id", lot);
    for (const c of (data ?? []) as { id: string; telephone: string | null; gestionnaire_id: string }[]) contacts.set(c.id, c);
  }
  // Exclusions : numéros de l'équipe, conversations avec une commande d'un
  // établissement normal.
  const convIds = conversations.map((c) => c.id);
  const convProtegees = new Set<string>();
  for (const lot of lots(convIds)) {
    const { data } = await supabase.from("restaurant_commandes").select("conversation_id, demonstration").in("conversation_id", lot);
    for (const r of (data ?? []) as { conversation_id: string; demonstration?: boolean }[]) if (r.demonstration !== true) convProtegees.add(r.conversation_id);
  }
  const aPurger = conversations.filter((c) => !convProtegees.has(c.id) && !equipe.has(contacts.get(c.contact_id)?.telephone ?? "\u0000"));
  const idsPurge = new Set(aPurger.map((c) => c.id));
  bilan.conversations = aPurger.length;
  bilan.exemples.conversations = aPurger.slice(0, 5).map((c) => c.id);

  // Contacts supprimés seulement s'ils n'existent nulle part ailleurs.
  const candidats = [...new Set(aPurger.map((c) => c.contact_id))];
  const contactsASupprimer: string[] = [];
  for (const id of candidats) {
    const [{ data: autres }, { data: cmd }, { data: rdv }, { data: dem }] = await Promise.all([
      supabase.from("conversations").select("id").eq("contact_id", id).limit(50),
      supabase.from("restaurant_commandes").select("id, demonstration").eq("contact_id", id).limit(200),
      supabase.from("rendez_vous").select("id").eq("contact_id", id).limit(1),
      supabase.from("demandes").select("id").eq("contact_id", id).limit(1),
    ]);
    const ailleurs =
      ((autres ?? []) as { id: string }[]).some((x) => !idsPurge.has(x.id)) ||
      ((cmd ?? []) as { demonstration?: boolean }[]).some((x) => x.demonstration !== true) ||
      ((rdv ?? []) as unknown[]).length > 0 ||
      ((dem ?? []) as unknown[]).length > 0;
    if (!ailleurs) contactsASupprimer.push(id);
  }
  bilan.contacts = contactsASupprimer.length;
  bilan.exemples.contacts = contactsASupprimer.slice(0, 5);

  // Messages et fichiers des conversations purgées.
  const fichiers: { bucket: string; chemin: string }[] = [];
  for (const lot of lots([...idsPurge])) {
    const { data } = await supabase.from("messages").select("media_url, media_type").in("conversation_id", lot).not("media_url", "is", null).limit(5000);
    for (const m of (data ?? []) as { media_url: string | null; media_type: string | null }[]) {
      if (!m.media_url || /^https?:/i.test(m.media_url)) continue;
      fichiers.push({ bucket: (m.media_type ?? "").startsWith("audio") ? "audios-whatsapp" : "medias-messages", chemin: m.media_url });
    }
    const { count: nb } = await supabase.from("messages").select("id", { count: "exact", head: true }).in("conversation_id", lot);
    bilan.messages += nb ?? 0;
  }
  for (const c of aPurger) for (const chemin of await listerDossier(supabase, "medias-messages", `${c.gestionnaire_id}/sortants/${c.id}`)) fichiers.push({ bucket: "medias-messages", chemin });
  for (const id of contactsASupprimer) {
    const g = contacts.get(id)?.gestionnaire_id;
    if (!g) continue;
    for (const bucket of ["medias-messages", "audios-whatsapp"]) for (const chemin of await listerDossier(supabase, bucket, `${g}/${id}`)) fichiers.push({ bucket, chemin });
  }
  const uniques = [...new Map(fichiers.map((f) => [`${f.bucket}:${f.chemin}`, f])).values()];
  bilan.fichiers = uniques.length;

  // Commandes et paniers des établissements de démonstration.
  const { count: nbCommandes } = await supabase.from("restaurant_commandes").select("id", { count: "exact", head: true }).in("etablissement_id", idsEtab).eq("demonstration", true).lt("created_at", avant);
  bilan.commandes = nbCommandes ?? 0;
  const { count: nbPaniers } = await supabase.from("restaurant_paniers").select("id", { count: "exact", head: true }).in("etablissement_id", idsEtab).lt("derniere_activite_le", avant);
  bilan.paniers = nbPaniers ?? 0;

  // Événements bruts des webhooks (numéro, texte) des visiteurs purgés.
  const { data: numeros } = comptes.length ? await supabase.from("channel_accounts").select("numero_e164").in("id", comptes) : { data: [] };
  const destinataires = ((numeros ?? []) as { numero_e164: string | null }[]).map((n) => n.numero_e164).filter((x): x is string => !!x).map((n) => `whatsapp:${n}`);
  const expediteurs = contactsASupprimer.map((id) => contacts.get(id)?.telephone).filter((x): x is string => !!x).map((t) => `whatsapp:${t}`);
  if (destinataires.length && expediteurs.length) {
    for (const lot of lots(expediteurs, 100)) {
      const { count } = await supabase.from("webhook_events").select("id", { count: "exact", head: true }).eq("fournisseur", "twilio").in("charge_utile->>To", destinataires).in("charge_utile->>From", lot).lt("recu_le", avant);
      bilan.evenements += count ?? 0;
    }
  }

  if (aBlanc) {
    console.info("[demo] Purge à blanc", { conversations: bilan.conversations, contacts: bilan.contacts, commandes: bilan.commandes, fichiers: bilan.fichiers });
    await supabase.from("demo_purges").insert({ a_blanc: true, avant, bilan: { ...bilan, simulation: deps.etablissementsSimules ?? null } });
    return bilan;
  }

  // Suppression réelle : fichiers d'abord (API Storage), puis les lignes.
  const parBucket = new Map<string, string[]>();
  for (const f of uniques) parBucket.set(f.bucket, [...(parBucket.get(f.bucket) ?? []), f.chemin]);
  for (const [bucket, chemins] of parBucket) for (const lot of lots(chemins, 100)) await supabase.storage.from(bucket).remove(lot);
  if (destinataires.length && expediteurs.length) {
    for (const lot of lots(expediteurs, 100)) await supabase.from("webhook_events").delete().eq("fournisseur", "twilio").in("charge_utile->>To", destinataires).in("charge_utile->>From", lot).lt("recu_le", avant);
  }
  await supabase.from("restaurant_commandes").delete().in("etablissement_id", idsEtab).eq("demonstration", true).lt("created_at", avant);
  await supabase.from("restaurant_paniers").delete().in("etablissement_id", idsEtab).lt("derniere_activite_le", avant);
  for (const lot of lots([...idsPurge])) await supabase.from("conversations").delete().in("id", lot);
  for (const lot of lots(contactsASupprimer)) await supabase.from("contacts").delete().in("id", lot);
  // Compteurs des limites au-delà de la durée de conservation.
  await supabase.from("demo_compteurs").delete().lt("jour", jourDemo(new Date(avant)));
  console.info("[demo] Purge faite", { conversations: bilan.conversations, contacts: bilan.contacts, commandes: bilan.commandes, fichiers: bilan.fichiers });
  await supabase.from("demo_purges").insert({ a_blanc: false, avant, bilan });
  return bilan;
}
