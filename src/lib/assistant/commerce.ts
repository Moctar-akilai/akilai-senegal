import { nombreEt } from "@/lib/pluriel";
import { veutContinuer } from "@/lib/commandes/menu-suite";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { commandesSuspendues } from "@/lib/abonnements/factures";
import { jourBoutique } from "@/lib/commerce/catalogue";
import { exigerProduits, produitsDisponibles, rayonsDisponibles, type RayonDisponible } from "@/lib/commerce/vitrine";
import {
  actualiserArticles,
  rendreReserve,
  aReglerALaRemise,
  articlePour,
  bienvenue,
  choixDepuisId,
  completerChoix,
  demandeCatalogue,
  demandePanier,
  demandeValidation,
  EXPIRATION_PANIER_BOUTIQUE_MS,
  idVariante,
  INVITATION_ARTICLES,
  intentionCommander,
  messagePauseBoutique,
  libelleArticle,
  lireReglagesCommerce,
  messageStockInsuffisant,
  phraseDisponible,
  presentation,
  questionAxe,
  titreLigne,
  valeursCitees,
  valeursPossibles,
  varianteChoisie,
  vendable,
  type ArticleBoutique,
  type ReglagesCommerce,
} from "@/lib/commerce/commande-commun";
import {
  adresseEcrite,
  adresseHabituelleCitee,
  articlesNommes,
  axeNomme,
  choixDeArticle,
  demandeAutreAdresse,
  modeEcrit,
  nouveauChoix,
  parlePaiement,
  quantiteEcrite,
  valeurDemandee,
  veutAjouter,
  veutChanger,
  veutRetirer,
} from "@/lib/commerce/changements-commun";
import { ouvrirFlowBoutique } from "@/lib/commerce/flow";
import { cleVariante, disponible, fourchettePrix, prixVariante, type Produit } from "@/lib/commerce/catalogue-commun";
import {
  appliquerAdresse,
  appliquerChoixAdresse,
  ETAPES_ADRESSE,
  evaluerAdresse,
  questionEtapeAdresse,
  repondreEtapeAdresse,
  reponseNon,
  reponseOui,
  ressembleAdresse,
  situerAdresse,
  type ContexteEtapeAdresse,
  type EtapeAdresse,
  type ReponseMode,
} from "@/lib/commandes/etape-adresse";
import {
  adresseHabituelleProposee,
  BOUTONS,
  boutonsApresAjout,
  boutonsRecapitulatif,
  commandeEnCoursDepuis,
  empreinteArticles,
  incomprehension,
  messageAbandon,
  messageCommandeEnvoyee,
  messageLienEnAttente,
  messagePaiementIndisponible,
  paiementDepuisTexte,
  questionEtapeConfirmation,
  questionEtapeMode,
  questionEtapeNom,
  questionEtapePaiement,
  questionMinimum,
  recapSansQuestion,
  remerciement,
  repondreEtapeMode,
  resumePanier,
  sansValider,
  texteAjout,
  texteEtat,
  texteModifier,
  textePanier,
  validationDemandee,
  type CommandeRecente,
  type ContexteEtapes,
} from "@/lib/commandes/etapes-commande";
import type { Interactif } from "@/lib/commandes/interactifs";
import { MOTS_METIER } from "@/lib/commandes/mots-metier";
import { texteLienPaiement } from "@/lib/commandes/paiements/paiements-commun";
import { geocodageDisponible, type geocoderAdresse } from "@/lib/commandes/geocodage";
import { couper, formaterPrix } from "@/lib/commandes/prix-commun";
import { enregistrerAdresseHabituelle, nommerContact } from "@/lib/contacts/memoire";
import { lireMemoire, nomDepuisReponse, prenomPlausible, type MemoireContact } from "@/lib/contacts/memoire-commun";
import { modulesActifs } from "@/lib/publication/modules";
import { adresseEtablissement, alerterLienPaiementImpossible, creerCommande, etablissementsCommande, lireCommande, verifierReprise, type EtablissementCommande } from "@/lib/restaurant/commandes";
import {
  adresseComplete,
  COLONNES_COMMANDE,
  empreintePanier,
  fraisLivraison,
  idCourt,
  libellePaiement,
  LIMITES_COMMANDE,
  modesProposes,
  normaliser,
  numeroCourt,
  paiementsPossibles,
  panierVide,
  separerAdresse,
  sousTotal,
  texteRecapitulatif,
  type Commande,
  type ModeCommande,
  type ModePaiement,
  type Panier,
  type ZoneLivraison,
} from "@/lib/restaurant/commandes-commun";
import { terminerFlow } from "@/lib/restaurant/flows/flows";
import { articleAConfirmer, controlerArticle, demandeSimple, lireArticlesEcrits, nomPartiel, texteConfirmerArticle, type ArticleCatalogue, type ArticleEcrit } from "@/lib/commandes/articles-ecrits";
import type { DependancesFournisseurs } from "@/lib/restaurant/paiements/fournisseurs";
import { demandeAjout, demandeNouvelleCommande, ErreurRepriseFermee, etatPourIA, etatReprise, motsAjoutes, QUESTION_NOUVELLE_COMMANDE, refuseAjout, RELANCE_AJOUT, rouvrirCommande, seulementAjouts, texteAjoutImpossible, texteCommandeMiseAJour, texteRepriseFermee, texteRepriseOuverte } from "@/lib/commandes/reprise-commande";
import { annulerCommandeNonPayee } from "@/lib/restaurant/paiements/suivi-paiements";
import {
  choixInteractif,
  ETAPE_VALIDITE_MS,
  intentionAnnulation,
  piecesRestaurantVides,
  type EtapeAttendue,
} from "./outils-restaurant";
import type { ExtensionMetier, ReponseMetier } from "./metier";

// ============================================================================
// Module Commerce, étape C2 : commande sur WhatsApp. Le serveur mène la
// commande (rayons, produits, taille et couleur, panier, livraison ou
// retrait, paiement, récapitulatif, confirmation) et écrit tous les
// messages ; l'IA répond aux questions libres et appelle des outils. Prix et
// disponibilités sont relus en base à chaque message ; le stock est réservé
// à la confirmation, tout ou rien, puis suit le statut de la commande
// (déclencheur, migration 085).
// ============================================================================

type MessageHisto = { direction: string; contenu: string | null; metadonnees?: Record<string, unknown> | null; created_at?: string | null };
type PanierBoutique = Omit<Panier, "articles"> & { articles: ArticleBoutique[]; produit_en_cours?: { produit_id: string; choix: number[] } | null };
type Etape = Extract<EtapeAttendue, "articles" | "mode" | "adresse_habituelle" | "adresse" | "code_postal" | "quartier" | "hors_zone" | "position" | "confirmation_adresse" | "minimum" | "paiement" | "nom" | "confirmation"> | "variante";

export type DependancesCommerce = {
  geocoder?: typeof geocoderAdresse;
  creer?: typeof creerCommande;
  annulerNonPayee?: typeof annulerCommandeNonPayee;
  commandesSuspendues?: (s: SupabaseClient, g: string) => Promise<boolean>;
  fournisseurs?: DependancesFournisseurs;
};

export type EntreeCommerce = {
  gestionnaireId: string;
  conversation: { id: string; canal: string; contact_id: string; channel_account_id: string | null };
  contact: { nom: string | null; telephone: string | null; memoire?: MemoireContact };
  historique: MessageHisto[];
  maintenant: Date;
};

const MOTS = MOTS_METIER.commerce;
const PAR_LISTE = 9;
const VALIDITE_RESERVATION_MS = 10 * 60_000;
const BOUTON_CATALOGUE = { id: "CATALOGUE:1", titre: MOTS.voir };
const BOUTON_PANIER = { id: "PANIER", titre: BOUTONS.fr.panier };
const BOUTON_COMMANDER = { id: "VALIDER", titre: BOUTONS.fr.valider };
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

const ETAPES_LIEU: (Etape | null)[] = ["mode", ...(ETAPES_ADRESSE as EtapeAdresse[])];
const QUESTION_CHANGER = "Qu'est-ce que tu veux modifier ?";

// Zone « quartiers » remplie avec des codes postaux seulement : ce sont des
// codes postaux (le quartier n'est pas demandé pour rien).
const zonesLues = (zones: ZoneLivraison[]) => zones.map((z) => (z.type === "quartiers" && z.valeurs.length && z.valeurs.every((v) => /^\d{5}$/.test(v.replace(/\s/g, ""))) ? { ...z, type: "codes_postaux" as const } : z));

const PHRASE_TRANSFERT = "Je regarde ça et je te réponds ici très vite.";

const enPause = (b: EtablissementCommande, maintenant: Date) => !!b.reglages.pause_jusqu_au && Date.parse(b.reglages.pause_jusqu_au) > maintenant.getTime();

// null : pas de boutique sur ce numéro (ou module inactif, prise de commande
// désactivée ou suspendue).
export async function chargerCommerce(supabase: SupabaseClient, entree: EntreeCommerce, deps: DependancesCommerce = {}): Promise<ExtensionMetier | null> {
  const { gestionnaireId: g, conversation, maintenant } = entree;
  if (conversation.canal !== "whatsapp" || !conversation.channel_account_id) return null;
  const [modules, toutes] = await Promise.all([modulesActifs(supabase, g), etablissementsCommande(supabase, g, "commerce")]);
  if (!modules.includes("commerce")) return null;
  const boutiques = toutes
    .filter((e) => e.reglages.commandes_actives && e.reglages.channel_account_id === conversation.channel_account_id)
    .map((e) => ({ ...e, reglages: { ...e.reglages, livraison: { ...e.reglages.livraison, zones: zonesLues(e.reglages.livraison.zones) }, modes: modesProposes(e.reglages).filter((m) => m !== "sur_place" && paiementsPossibles(m, e.reglages.paiement, !!e.reglages.paiement_connecte).length > 0) } }))
    .filter((e) => e.reglages.modes.length > 0);
  if (!boutiques.length) return null;

  const [{ data: lignePanier }, { data: derniere }] = await Promise.all([
    supabase.from("restaurant_paniers").select("*").eq("conversation_id", conversation.id).eq("gestionnaire_id", g).eq("statut", "actif").maybeSingle(),
    supabase
      .from("restaurant_commandes")
      .select(COLONNES_COMMANDE)
      .eq("gestionnaire_id", g)
      .eq("contact_id", conversation.contact_id)
      .eq("metier", "commerce")
      .gte("created_at", new Date(maintenant.getTime() - 30 * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  let existant = lignePanier as (PanierBoutique & { id: string; derniere_activite_le: string }) | null;
  const sienne = existant && boutiques.find((b) => b.id === existant!.etablissement_id);
  // Pendant une pause, le panier est gardé jusqu'à la reprise.
  if (existant && (!sienne || (maintenant.getTime() - Date.parse(existant.derniere_activite_le) >= EXPIRATION_PANIER_BOUTIQUE_MS && !enPause(sienne, maintenant)))) {
    await supabase.from("restaurant_paniers").update({ statut: "expire" }).eq("id", existant.id).eq("gestionnaire_id", g);
    existant = null;
  }
  if (!existant && (await (deps.commandesSuspendues ?? commandesSuspendues)(supabase, g).catch(() => false))) return null;

  const dernier = [...entree.historique].reverse().find((m) => m.direction === "entrant");
  const choix = choixInteractif(dernier?.metadonnees);
  const choisie = new RegExp(`^BOUTIQUE:(${UUID})$`, "i").exec(choix ?? "")?.[1];
  const boutique = boutiques.find((b) => b.id === (choisie ?? existant?.etablissement_id)) ?? boutiques.find((b) => !enPause(b, maintenant)) ?? boutiques[0];
  if (choisie && existant && existant.etablissement_id !== boutique.id) {
    // Une autre boutique : autre catalogue, panier vide.
    await supabase.from("restaurant_paniers").update({ statut: "expire" }).eq("id", existant.id).eq("gestionnaire_id", g);
    existant = null;
  }
  // Compléter une commande ni payée ni acceptée : même code que le Restaurant.
  const veutAjouter = !choix && dernier?.metadonnees?.flow_fin !== true && demandeAjout(dernier?.contenu);
  let reprise: Etat["reprise"] = null;
  let repriseFermee: string | null = null;
  let ajoutImpossible = false;
  const texteFermee = (c: Commande) => texteRepriseFermee(c, numeroCourt(c.numero), { tu: true, mots: MOTS });
  if (existant?.commande_reprise_id) {
    const { data } = await supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("id", existant.commande_reprise_id).eq("gestionnaire_id", g).maybeSingle();
    const c = data ? lireCommande(data as unknown as Record<string, unknown>) : null;
    const etat = etatReprise(c);
    if (etat === "ouverte") reprise = { commande: c!, ouverte: veutAjouter };
    else {
      const articles = etat === "fermee" ? seulementAjouts(existant.articles ?? [], c!.articles) : (existant.articles ?? []);
      const maj = { articles, commande_reprise_id: null, recap_empreinte: null, recap_le: null, validation_demandee: null };
      await supabase.from("restaurant_paniers").update({ ...maj, ...(articles.length ? {} : { statut: "expire" }) }).eq("id", existant.id).eq("gestionnaire_id", g);
      if (articles.length && etat === "fermee") repriseFermee = texteFermee(c!);
      existant = articles.length ? { ...existant, ...maj } : null;
    }
  } else if (veutAjouter && derniere && !existant?.articles?.length) {
    const c = lireCommande(derniere as unknown as Record<string, unknown>);
    const etat = etatReprise(c);
    if (etat === "fermee" && c.statut !== "terminee") ajoutImpossible = true;
    if (etat === "ouverte" && c.conversation_id === conversation.id && c.etablissement_id === boutique.id && !enPause(boutique, maintenant)) {
      const rouvert = await rouvrirCommande(supabase, g, c, existant?.id ?? null, maintenant);
      if (rouvert) {
        existant = rouvert as unknown as typeof existant;
        reprise = { commande: c, ouverte: true };
      }
    }
  }
  const [adresse, { data: ligneReglages }] = await Promise.all([
    adresseEtablissement(supabase, g, boutique),
    supabase.from("restaurant_etablissements").select("reglages_commerce").eq("id", boutique.id).eq("gestionnaire_id", g).maybeSingle(),
  ]);
  const panier: PanierBoutique = existant ?? { ...(panierVide(boutique.id) as PanierBoutique), etablissement_choisi: boutiques.length === 1 || !!choisie };
  if (choisie) panier.etablissement_choisi = true;
  const conduite = new Conduite(supabase, entree, deps, {
    boutique,
    boutiques,
    reglages: lireReglagesCommerce((ligneReglages as { reglages_commerce?: unknown } | null)?.reglages_commerce),
    adresseBoutique: adresse?.adresse ?? null,
    origine: adresse?.latitude != null && adresse.longitude != null ? { latitude: adresse.latitude, longitude: adresse.longitude } : null,
    panier,
    derniereCommande: derniere ? (derniere as unknown as Commande) : null,
    dernier: dernier ?? null,
    choix,
    reprise,
    ajoutImpossible,
  });
  if (repriseFermee) conduite.prevenir(repriseFermee);
  await conduite.actualiserPanier();
  return conduite.extension();
}

type Etat = {
  boutique: EtablissementCommande;
  boutiques: EtablissementCommande[];
  reglages: ReglagesCommerce;
  adresseBoutique: string | null;
  origine: { latitude: number; longitude: number } | null;
  panier: PanierBoutique;
  derniereCommande: Commande | null;
  dernier: MessageHisto | null;
  choix: string | null;
  // Commande que le panier complète (ouverte : demandé par ce message).
  reprise: { commande: Commande; ouverte: boolean } | null;
  ajoutImpossible: boolean;
};

type Question = { etape: Etape; texte: string; rappel: string; explication: string; interactif: Interactif | null; localisation: { latitude: number; longitude: number; label: string; adresse: string } | null };

class Conduite {
  private pieces = piecesRestaurantVides();
  private etapePosee: Etape | null = null;
  private etapeEnCours: Etape | null;
  // Produits lus dans ce tour ; références courtes données à l'IA.
  private produits = new Map<string, Produit>();
  private refs = new Map<string, string>();
  private reponse: string | null = null;
  // Changement du panier fait sans le client (rupture, quantité réduite) : dit
  // avant la suite.
  private avis: string[] = [];
  private jour: string;
  private agi = false;

  constructor(private supabase: SupabaseClient, private entree: EntreeCommerce, private deps: DependancesCommerce, private e: Etat) {
    this.jour = jourBoutique(e.boutique, entree.maintenant);
    const p = e.panier;
    const posee = p.etape_posee_le ? entree.maintenant.getTime() - Date.parse(p.etape_posee_le) <= ETAPE_VALIDITE_MS : false;
    this.etapeEnCours = posee ? ((p.etape_attendue as Etape | null | undefined) ?? null) : null;
  }

  private get p() {
    return this.e.panier;
  }
  private get devise() {
    return this.e.boutique.devise;
  }
  private get r() {
    return this.e.boutique.reglages;
  }
  private prix = (n: number) => formaterPrix(n, this.devise);
  private get prenom() {
    return prenomPlausible(this.entree.contact.nom?.split(/\s+/)[0]);
  }
  private get modes(): ModeCommande[] {
    return (["livraison", "a_emporter"] as const).filter((m) => this.r.modes.includes(m));
  }
  private delai(mode: ModeCommande | null) {
    return mode === "livraison" ? this.e.reglages.delai_livraison : mode === "a_emporter" ? this.e.reglages.delai_retrait : null;
  }

  // --- Pause des commandes ----------------------------------------------------
  // Un seul message (test réel du 31/12 à 02:02) : aucune commande, l'heure de
  // reprise si elle est connue, jamais d'invitation à commander. Les articles
  // ne sont montrés que si le client les demande.
  private pause(): string | null {
    const { boutique, boutiques } = this.e;
    const { maintenant } = this.entree;
    // Boutique pas encore choisie : en pause seulement si toutes le sont.
    const cibles = boutiques.length > 1 && !this.p.etablissement_choisi ? boutiques : [boutique];
    if (!cibles.every((b) => enPause(b, maintenant))) return null;
    const premiere = cibles.reduce((a, b) => (Date.parse(b.reglages.pause_jusqu_au!) < Date.parse(a.reglages.pause_jusqu_au!) ? b : a));
    return messagePauseBoutique(new Date(premiere.reglages.pause_jusqu_au!), maintenant, premiere.fuseau_horaire);
  }

  // Le client veut commander ou valider : rappel de la reprise, panier gardé.
  private async enAttente(): Promise<string> {
    this.etapePosee = null;
    this.pieces.interactif = null;
    this.pieces.localisation = null;
    if (!this.p.articles.length) return this.dire(this.pause()!);
    await this.sauver();
    return this.dire(`${this.pause()} Ton panier est gardé.`);
  }

  // Invitation à choisir ; pendant une pause, les articles sans y inviter.
  private invitation(rayon?: string | null): string {
    const pause = this.pause();
    const nos = rayon ? `nos articles en *${rayon}*` : "nos articles";
    return pause ? `Voici ${nos} 👇 ${pause}` : INVITATION_ARTICLES.replace("nos articles", nos);
  }

  // --- Panier -----------------------------------------------------------------

  private async lireProduits(ids: string[]) {
    const manquants = [...new Set(ids)].filter((id) => !this.produits.has(id));
    for (const p of await exigerProduits(this.supabase, this.entree.gestionnaireId, this.e.boutique.id, manquants)) this.produits.set(p.id, rendreReserve(p, this.e.reprise?.commande.articles));
    return ids.map((id) => this.produits.get(id)).filter((p): p is Produit => !!p);
  }

  // --- Articles écrits librement (src/lib/commandes/articles-ecrits.ts) ---------

  private noms: ArticleCatalogue[] | null = null;
  private async catalogueEcrit(): Promise<ArticleCatalogue[]> {
    if (this.noms) return this.noms;
    const { data } = await this.supabase.from("commerce_produits").select("id, nom").eq("gestionnaire_id", this.entree.gestionnaireId).eq("etablissement_id", this.e.boutique.id).eq("statut", "en_vente").limit(1000);
    return (this.noms = (data ?? []) as ArticleCatalogue[]);
  }

  // Dernière commande (6 h) ni payée ni acceptée, panier vide : le premier
  // ajout la complète, comme au Restaurant.
  private get aRouvrir(): Commande | null {
    const { reprise, derniereCommande, choix, boutique, dernier } = this.e;
    if (reprise || !derniereCommande || this.p.articles.length || choix || this.pause()) return null;
    const c = lireCommande(derniereCommande as unknown as Record<string, unknown>);
    const recente = this.entree.maintenant.getTime() - Date.parse(c.created_at) <= 6 * 3600_000;
    if (!recente || etatReprise(c) !== "ouverte" || c.conversation_id !== this.entree.conversation.id || c.etablissement_id !== boutique.id) return null;
    return demandeNouvelleCommande(dernier?.contenu) || intentionCommander(dernier?.contenu ?? "") ? null : c;
  }
  private async rouvrir() {
    const c = this.aRouvrir;
    const r = c && (await rouvrirCommande(this.supabase, this.entree.gestionnaireId, c, this.p.id ?? null, this.entree.maintenant));
    if (!c || !r) return;
    Object.assign(this.p, r);
    this.e.reprise = { commande: c, ouverte: true };
    // Stock réservé par cette commande rendu à ce client.
    this.produits.clear();
    await this.actualiserPanier();
  }

  // Produit ajouté, ou sa fiche quand il reste une taille ou une couleur à
  // choisir.
  private async ajouterProduit(p: Produit, valeurs: string, quantite: number): Promise<string> {
    const choix: number[] = [];
    for (const c of valeursCitees(p, valeurs)) {
      if (c === null) break;
      choix.push(c);
    }
    const v = varianteChoisie(p, completerChoix(p, choix));
    let texte: string;
    if (v && (choix.length === p.axes.length || completerChoix(p, []).length === p.axes.length)) texte = await this.ajouter(p, v.id, quantite);
    else if (choix.length === p.axes.length) texte = await this.choisirVariante(p.id, choix);
    else texte = this.fiche(p, choix, choix.length ? "suite" : "presentation");
    if (this.p.produit_en_cours) await this.sauver();
    return texte;
  }

  // « Tu veux dire Robe Awa ? »
  private confirmerArticle(articles: ArticleEcrit[]): string {
    if (articles.length === 1) this.boutons({ id: `PRODUIT:${articles[0].id}`, titre: "Oui" }, BOUTON_CATALOGUE);
    else this.pieces.interactif = { type: "liste", bouton: "Choisir", items: articles.slice(0, 10).map((a) => ({ id: `PRODUIT:${a.id}`, titre: titreLigne(a.nom) })) };
    return this.dire(texteConfirmerArticle(articles, { tu: true }));
  }

  // « Tu peux rajouter un sac cabas », « 1 robe awa rouge en M » : sans l'IA ;
  // au moindre doute, le client confirme.
  private async articlesEcrits(t: string): Promise<string | null> {
    if (this.pause() || this.e.ajoutImpossible || (this.e.boutiques.length > 1 && !this.p.etablissement_choisi)) return null;
    const etape = this.etapeEnCours;
    if (etape && !["articles", "variante", "confirmation"].includes(etape) && !demandeAjout(t)) return null;
    if (normaliser(t).split(" ").length > 20) return null;
    const catalogue = await this.catalogueEcrit();
    const l = lireArticlesEcrits(t, catalogue);
    const attendu = articleAConfirmer(this.dernierEnvoi(), catalogue);
    if (attendu && !l.certains.length) {
      const [p] = await this.lireProduits([attendu.id]);
      if (p && reponseOui(t)) return this.ajouterProduit(p, "", attendu.quantite);
      if (reponseNon(t)) return this.vitrine(1, "D'accord !");
    }
    if (l.certains.length + l.doutes.length === 0) return null;
    const [p] = l.certains.length === 1 ? await this.lireProduits([l.certains[0].id]) : [];
    // Taille, couleur : mots de cet article.
    const siens = new Set((p?.axes ?? []).flatMap((x) => [x.nom, ...x.valeurs]).flatMap((v) => normaliser(v).split(" ")).concat("en", "taille", "couleur", "pointure"));
    const lu = { ...l, reste: p ? l.reste.filter((m) => !siens.has(m)) : l.reste };
    if (!demandeSimple(t, lu)) return null;
    await this.rouvrir();
    if (l.doutes.length) {
      if (l.certains.length) return null;
      // « Je veux la robe » : sa fiche (nom, photo, prix), rien n'est ajouté
      // avant le choix du client.
      const [seul] = l.doutes.length === 1 && nomPartiel(t, l.doutes[0].nom) ? await this.lireProduits([l.doutes[0].id]) : [];
      if (!seul) return this.confirmerArticle(l.doutes);
      const fiche = this.fiche(seul, []);
      await this.sauver();
      return fiche;
    }
    if (!p) return null;
    // Article déjà au panier, écrit seul : pas forcément un de plus.
    if (this.p.articles.some((a) => a.ref_id === p.id) && !demandeAjout(t) && !/^(\d|un\b|une\b)/.test(normaliser(t))) return null;
    return this.ajouterProduit((await this.lireProduits([p.id]))[0] ?? p, t, l.certains[0].quantite);
  }

  // Phrase dite avant la prochaine réponse.
  prevenir(texte: string) {
    this.avis.push(texte);
  }

  // Prix, nom et disponibilité relus en base : un article épuisé est retiré,
  // une quantité trop grande est ramenée à ce qui reste, et le client le sait.
  async actualiserPanier() {
    const p = this.p;
    if (!p.articles?.length) {
      p.articles = [];
      return;
    }
    await this.lireProduits(p.articles.map((a) => a.ref_id));
    const avant = JSON.stringify(p.articles);
    const { articles, avis } = actualiserArticles(p.articles, this.produits, this.jour, this.devise);
    p.articles = articles;
    this.avis.push(...avis);
    if (JSON.stringify(p.articles) !== avant) await this.sauver();
  }

  private async sauver(statut: "actif" | "valide" | "expire" = "actif") {
    const p = this.p;
    const ligne = {
      gestionnaire_id: this.entree.gestionnaireId,
      etablissement_id: this.e.boutique.id,
      conversation_id: this.entree.conversation.id,
      contact_id: this.entree.conversation.contact_id,
      metier: "commerce",
      statut,
      articles: p.articles,
      mode: p.mode,
      adresse: p.adresse,
      paiement: p.paiement,
      nom_client: p.nom_client,
      recap_empreinte: p.recap_empreinte,
      recap_le: p.recap_le,
      etablissement_choisi: p.etablissement_choisi ?? false,
      etape_attendue: p.etape_attendue ?? null,
      etape_posee_le: p.etape_posee_le ?? null,
      nom_demande_le: p.nom_demande_le ?? null,
      adresse_habituelle_refusee: p.adresse_habituelle_refusee ?? false,
      validation_demandee: p.validation_demandee ?? null,
      commande_reprise_id: p.commande_reprise_id ?? null,
      produit_en_cours: p.produit_en_cours ?? null,
      derniere_activite_le: this.entree.maintenant.toISOString(),
      updated_at: this.entree.maintenant.toISOString(),
    };
    if (p.id) {
      // Jamais un panier déjà confirmé par un autre message.
      const { error } = await this.supabase.from("restaurant_paniers").update(ligne).eq("id", p.id).eq("gestionnaire_id", this.entree.gestionnaireId).eq("statut", "actif");
      if (error) throw new Error(`panier ${error.code}`);
      return;
    }
    const { data, error } = await this.supabase.from("restaurant_paniers").insert(ligne).select("id").single();
    if (error || !data) throw new Error(`panier ${error?.code}`);
    p.id = (data as { id: string }).id;
  }

  private viderChoix() {
    this.p.produit_en_cours = null;
  }

  // Avis en attente placés avant le texte (une seule fois).
  private dire(texte: string): string {
    const debut = this.avis.splice(0).join(" ");
    return debut ? `${debut}\n\n${texte}` : texte;
  }

  private boutons(...b: { id: string; titre: string }[]) {
    this.pieces.interactif = b.length ? { type: "boutons", boutons: b.slice(0, 3) } : null;
  }

  // --- Vitrine ------------------------------------------------------------------

  private async vitrine(page = 1, debut?: string): Promise<string> {
    if (this.e.boutiques.length > 1 && !this.p.etablissement_choisi) {
      this.pieces.interactif = { type: "liste", bouton: "Choisir", items: this.e.boutiques.slice(0, 10).map((b) => ({ id: `BOUTIQUE:${b.id}`, titre: titreLigne(b.nom) })) };
      return this.dire(`${debut ?? "Avec plaisir ! 😊"} Dans quelle boutique veux-tu commander ?`);
    }
    const rayons = await rayonsDisponibles(this.supabase, this.entree.gestionnaireId, this.e.boutique.id);
    if (!rayons.length) return this.dire("Je n'ai rien de disponible à la vente en ce moment 😔 Dis-moi ce que tu cherches si tu as une question.");
    this.etapePosee = "articles";
    let texte: string;
    if (rayons.length === 1) texte = await this.rayon(rayons[0], 1, debut);
    else {
      const items = this.paginer(rayons, page, (n) => `CATALOGUE:${n}`, (x) => ({ id: `RAYON:${x.id ?? "aucun"}:1`, titre: titreLigne(x.nom), description: `${x.nombre} article${x.nombre > 1 ? "s" : ""}` }));
      this.pieces.interactif = { type: "liste", bouton: "Voir les rayons", items };
      texte = this.dire(`${debut ?? this.accueil()} ${this.invitation()}`.trim());
    }
    // Catalogue WhatsApp publié : il s'ouvre à la place de la liste, gardée en repli.
    const repli = this.pieces.interactif;
    const flow = page === 1 && repli ? await ouvrirFlowBoutique(this.supabase, this.entree, this.e.boutique.id).catch(() => null) : null;
    if (!flow || !repli) return texte;
    this.pieces.interactif = { type: "flow", ...flow, bouton: "Voir les articles", repli };
    return texte;
  }

  // Accueil au nom de la boutique, pas répété dans la même journée ni en
  // pleine commande.
  private accueil(): string {
    const recent = this.entree.historique.some((m) => m.direction === "sortant" && m.contenu?.includes("Bienvenue chez") && (!m.created_at || this.entree.maintenant.getTime() - Date.parse(m.created_at) < 12 * 3600_000));
    return recent || this.p.articles.length ? "" : bienvenue(this.e.boutique.nom);
  }

  // 10 lignes au plus dans une liste WhatsApp : 9 et « Voir la suite ».
  private paginer<T>(tout: T[], page: number, suite: (n: number) => string, ligne: (x: T) => { id: string; titre: string; description?: string | null }) {
    if (tout.length <= 10) return tout.map(ligne);
    const n = Math.min(Math.max(1, page), Math.ceil(tout.length / PAR_LISTE));
    const items = tout.slice((n - 1) * PAR_LISTE, n * PAR_LISTE).map(ligne);
    return n * PAR_LISTE < tout.length ? [...items, { id: suite(n + 1), titre: "Voir la suite" }] : items;
  }

  private ligneProduit(p: Produit) {
    const f = fourchettePrix({ ...p, variantes: p.variantes.filter((v) => vendable(p, v)) }, this.jour, this.devise);
    const prix = f.min === f.max ? this.prix(f.min) : `Dès ${this.prix(f.min)}`;
    const axe = p.axes[0];
    const valeurs = axe ? valeursPossibles(p, []).map((i) => axe.valeurs[i]).join(", ") : "";
    return { id: `PRODUIT:${p.id}`, titre: titreLigne(presentation(p).titre), description: couper([prix, f.barre ? `au lieu de ${this.prix(f.barre)}` : "", valeurs].filter(Boolean).join(" · "), 72) };
  }

  private async rayon(rayon: RayonDisponible, page: number, debut?: string): Promise<string> {
    // Une page de plus que la liste : dit s'il y a une suite.
    const { produits, total } = await produitsDisponibles(this.supabase, this.entree.gestionnaireId, this.e.boutique.id, { rayon: rayon.id, sansRayon: !rayon.id, limite: page === 1 ? 10 : PAR_LISTE, decalage: (page - 1) * PAR_LISTE });
    if (!produits.length) return this.vitrine(1);
    for (const p of produits) this.produits.set(p.id, p);
    this.etapePosee = "articles";
    const seule = page === 1 && total <= 10;
    const items = (seule ? produits : produits.slice(0, PAR_LISTE)).map((p) => this.ligneProduit(p));
    if (!seule && page * PAR_LISTE < total) items.push({ id: `RAYON:${rayon.id ?? "aucun"}:${page + 1}`, titre: "Voir la suite", description: `${total - page * PAR_LISTE} autres articles` });
    this.pieces.interactif = { type: "liste", bouton: "Voir les articles", items };
    return this.dire(`${debut ?? this.accueil()} ${this.invitation(rayon.id ? rayon.nom : null)}`.trim());
  }

  private montrer(produits: Produit[]): string {
    if (produits.length === 1) return this.fiche(produits[0], []);
    this.etapePosee = "articles";
    this.pieces.interactif = { type: "liste", bouton: "Voir les articles", items: produits.slice(0, 10).map((p) => this.ligneProduit(p)) };
    return this.dire("Voici ce que j'ai trouvé pour toi 👇");
  }

  // Produit : photo, prix, puis la prochaine caractéristique à choisir.
  private fiche(p: Produit, choix: number[], recherche: "presentation" | "suite" = "presentation"): string {
    const fait = completerChoix(p, choix);
    const v = varianteChoisie(p, fait);
    this.p.produit_en_cours = { produit_id: p.id, choix: fait };
    const presente = recherche === "presentation";
    const photo = presente ? (p.photos.find((f) => fait.some((i, a) => p.axes[a].valeurs[i] === f.valeur)) ?? p.photos[0]) : p.photos.find((f) => f.valeur && fait.slice(choix.length - 1).some((i, k) => p.axes[choix.length - 1 + k]?.valeurs[i] === f.valeur));
    if (photo) this.pieces.photo = { chemin: photo.chemin, legende: p.nom };
    const f = fourchettePrix({ ...p, variantes: v ? [v] : p.variantes.filter((x) => vendable(p, x)) }, this.jour, this.devise);
    const prix = `${f.min === f.max ? this.prix(f.min) : `de ${this.prix(f.min)} à ${this.prix(f.max)}`}${f.barre ? ` (au lieu de ${this.prix(f.barre)})` : ""}`;
    const { titre, description } = presentation(p);
    const entete = presente ? [`*${titre}* — ${prix}`, description ? couper(description, 300) : ""].filter(Boolean).join("\n") : "";
    this.etapePosee = "variante";
    if (v) {
      const precision = phraseDisponible(p.axes, v.valeurs);
      this.boutons({ id: idVariante(p, fait), titre: "Ajouter au panier" }, { ...BOUTON_CATALOGUE, titre: "Autres articles" });
      return this.dire([entete, precision].filter(Boolean).join("\n\n") || `Je te mets ${p.nom} ?`);
    }
    const possibles = valeursPossibles(p, fait);
    if (!possibles.length) {
      this.viderChoix();
      this.etapePosee = null;
      this.boutons(BOUTON_CATALOGUE);
      return this.dire(`Je n'ai plus de ${p.nom} en ce moment 😔`);
    }
    const axe = p.axes[fait.length];
    const id = (i: number) => idVariante(p, [...fait, i]);
    if (possibles.length <= 3 && possibles.every((i) => axe.valeurs[i].length <= 20)) this.boutons(...possibles.map((i) => ({ id: id(i), titre: axe.valeurs[i] })));
    else this.pieces.interactif = { type: "liste", bouton: "Choisir", items: this.paginer(possibles, 1, () => `PRODUIT:${p.id}:2`, (i) => ({ id: id(i), titre: titreLigne(axe.valeurs[i]) })) };
    const deja = fait.length ? `${p.nom} (${fait.map((i, a) => p.axes[a].valeurs[i]).join(", ")}) : ` : "";
    return this.dire(presente ? `${entete}\n\n${questionAxe(axe.nom)}` : `${deja}${deja ? questionAxe(axe.nom).toLowerCase() : questionAxe(axe.nom)}`);
  }

  private async choisirVariante(produitId: string, choix: number[]): Promise<string> {
    const [p] = await this.lireProduits([produitId]);
    if (!p || p.statut !== "en_vente") {
      this.viderChoix();
      return this.vitrine(1, "Cet article n'est plus disponible.");
    }
    if (choix.some((i, a) => !p.axes[a]?.valeurs[i])) return this.fiche(p, []);
    const v = varianteChoisie(p, choix.length < p.axes.length ? completerChoix(p, choix) : choix);
    if (v) return this.ajouter(p, v.id, 1);
    if (choix.length < p.axes.length) return this.fiche(p, choix, "suite");
    const reste = valeursPossibles(p, choix.slice(0, -1)).length;
    this.avis.push(`Je n'ai plus de ${p.nom} en ${choix.map((i, a) => p.axes[a].valeurs[i]).join(", ")} 😔`);
    return this.fiche(p, reste ? choix.slice(0, -1) : [], "suite");
  }

  private async ajouter(p: Produit, varianteId: string, quantite: number): Promise<string> {
    const v = p.variantes.find((x) => x.id === varianteId)!;
    this.viderChoix();
    const deja = this.p.articles.find((a) => a.variante_id === v.id);
    const max = Math.min(LIMITES_COMMANDE.quantite, p.suivi_stock ? disponible(v) : LIMITES_COMMANDE.quantite);
    const voulu = (deja?.quantite ?? 0) + quantite;
    const article = articlePour(p, v, Math.min(voulu, max), this.jour, this.devise, deja?.id ?? idCourt());
    if (!deja && this.p.articles.length >= LIMITES_COMMANDE.articles) {
      this.boutons(BOUTON_COMMANDER, BOUTON_PANIER);
      return `Ton panier est plein (${LIMITES_COMMANDE.articles} articles différents). Tu veux commander ?`;
    }
    this.p.articles = deja ? this.p.articles.map((a) => (a === deja ? article : a)) : [...this.p.articles, article];
    this.p.recap_empreinte = null;
    this.agi = true;
    await this.sauver();
    const pause = this.pause();
    this.pieces.interactif = pause ? sansValider(boutonsApresAjout("fr")) : boutonsApresAjout("fr");
    if (voulu > max) this.avis.push(`Je n'en ai que ${max}, je les ai tous mis.`);
    return this.dire(texteAjout(libelleArticle(article), true, "fr", pause));
  }

  private async voirPanier(debut?: string): Promise<string> {
    if (!this.p.articles.length) return this.vitrine(1, debut ?? "Ton panier est vide.");
    const pause = this.pause();
    this.boutons(...(pause ? [] : [BOUTON_COMMANDER]), { id: "MODIFIER", titre: BOUTONS.fr.modifier }, { id: "MENU", titre: BOUTONS.fr.autre });
    return this.dire(`${debut ? `${debut}\n\n` : ""}${textePanier(this.p.articles, this.prix(sousTotal(this.p.articles)), this.devise, true, "fr", pause)}`);
  }

  // Question du Restaurant ; la liste sert à choisir l'article dont la taille,
  // la couleur ou la quantité change.
  private modifier(): string {
    this.p.validation_demandee = null;
    const articles = this.p.articles;
    const autres = [
      { id: "MENU", titre: `Ajouter ${MOTS.article}` },
      ...(this.p.mode ? [{ id: "CHANGER:mode", titre: "Livraison ou retrait", description: this.p.mode === "livraison" ? couper(adresseComplete(this.p.adresse) || "Livraison", 72) : MOTS.retrait }] : []),
      ...(this.p.paiement && paiementsPossibles(this.p.mode, this.r.paiement, !!this.r.paiement_connecte).length > 1 ? [{ id: "CHANGER:paiement", titre: "Paiement" }] : []),
    ];
    this.pieces.interactif = {
      type: "liste",
      bouton: "Choisir",
      items: [...articles.slice(0, 10 - autres.length).map((a) => ({ id: `ARTICLE:${a.id}`, titre: titreLigne(`${a.quantite} × ${a.nom}`), description: couper(a.options.map((o) => o.nom).join(", ") || "Changer la quantité", 72) })), ...autres],
    };
    return this.dire(texteModifier(true, "fr", MOTS));
  }

  private async quantiteArticle(id: string): Promise<string> {
    const a = this.p.articles.find((x) => x.id === id);
    if (!a) return this.voirPanier();
    const p = this.produits.get(a.ref_id);
    const v = p?.variantes.find((x) => x.id === a.variante_id);
    const max = Math.min(9, p?.suivi_stock && v ? disponible(v) : 9);
    this.pieces.interactif = { type: "liste", bouton: "Choisir", items: [{ id: `QUANTITE:${a.id}:0`, titre: "Retirer du panier" }, ...Array.from({ length: max }, (_, i) => ({ id: `QUANTITE:${a.id}:${i + 1}`, titre: `${i + 1}` }))] };
    return `Combien de ${libelleArticle(a)} veux-tu ?`;
  }

  // recap : changement écrit pendant la commande, le récapitulatif suit.
  private async changerQuantite(id: string, quantite: number, recap = false): Promise<string> {
    const a = this.p.articles.find((x) => x.id === id);
    if (!a) return this.voirPanier();
    if (quantite > 0) {
      const p = this.produits.get(a.ref_id);
      const v = p?.variantes.find((x) => x.id === a.variante_id);
      const max = Math.min(LIMITES_COMMANDE.quantite, p?.suivi_stock && v ? disponible(v) : LIMITES_COMMANDE.quantite);
      if (quantite > max) this.avis.push(`Je n'en ai que ${max}.`);
      a.quantite = Math.min(quantite, max);
    } else this.p.articles = this.p.articles.filter((x) => x !== a);
    this.p.recap_empreinte = null;
    this.agi = true;
    await this.sauver();
    return this.apresChangement(recap);
  }

  private async apresChangement(recap: boolean): Promise<string> {
    if (!recap || !this.p.articles.length) return this.voirPanier("C'est changé ✓");
    this.avis.push("C'est changé ✓");
    return this.suite();
  }

  // --- Changements écrits librement ---------------------------------------------------

  // Autre taille, autre couleur… : disponibilité vérifiée, l'article garde sa
  // place et sa quantité (dans la limite de ce qui reste).
  private async remplacer(id: string, choix: number[], recap: boolean): Promise<string> {
    const a = this.p.articles.find((x) => x.id === id);
    const p = a && this.produits.get(a.ref_id);
    if (!a || !p) return this.voirPanier();
    const v = varianteChoisie(p, choix);
    if (!v) return this.autresChoix(a, p, `Je n'ai plus de ${p.nom} en ${choix.map((i, k) => p.axes[k]?.valeurs[i] ?? "").filter(Boolean).join(", ")} 😔`, choix);
    if (v.id === a.variante_id) return recap ? this.suite() : this.voirPanier();
    const jumeau = this.p.articles.find((x) => x !== a && x.variante_id === v.id);
    const voulu = a.quantite + (jumeau?.quantite ?? 0);
    const max = Math.min(LIMITES_COMMANDE.quantite, p.suivi_stock ? disponible(v) : LIMITES_COMMANDE.quantite);
    const neuf = articlePour(p, v, Math.min(voulu, max), this.jour, this.devise, a.id);
    if (voulu > max) this.avis.push(`Je n'ai que ${max} × ${libelleArticle(neuf)}.`);
    this.p.articles = this.p.articles.filter((x) => x !== jumeau).map((x) => (x === a ? neuf : x));
    this.p.recap_empreinte = null;
    this.agi = true;
    await this.sauver();
    return this.apresChangement(recap);
  }

  // Choix restants pour un article du panier ; rien n'est changé sans l'appui
  // du client. axe : une seule caractéristique change.
  private async autresChoix(a: ArticleBoutique, p: Produit, debut: string, choix: number[] | null, axe = -1): Promise<string> {
    const actuel = choixDeArticle(p, a);
    const possibles = p.variantes
      .filter((v) => vendable(p, v) && v.id !== a.variante_id)
      .map((v) => ({ v, rangs: choixDeArticle(p, { options: v.valeurs.map((nom) => ({ groupe: "", nom, prix: 0 })) }) }));
    const memes = axe >= 0 ? possibles.filter((x) => x.rangs.every((r, k) => k === axe || r === actuel[k])) : possibles.filter((x) => choix?.some((r, k) => r !== actuel[k] && x.rangs[k] === r));
    const liste = memes.length ? memes : possibles;
    const seulAxe = axe >= 0 && memes.length > 0;
    if (!liste.length) {
      this.avis.push(`${debut ? `${debut} ` : ""}${libelleArticle(a)} est le seul choix que j'ai en ce moment.`);
      return this.suite();
    }
    this.pieces.interactif = {
      type: "liste",
      bouton: "Choisir",
      items: [...liste.slice(0, PAR_LISTE).map(({ v }) => ({ id: `REMPLACER:${a.id}:${cleVariante(v.valeurs)}`, titre: titreLigne(seulAxe ? v.valeurs[axe] : v.valeurs.join(", ")) })), { id: "GARDER", titre: "Garder mon choix", description: couper(libelleArticle(a), 72) }],
    };
    return this.dire([debut, seulAxe ? questionAxe(p.axes[axe].nom) : "Voici ce que j'ai 👇"].filter(Boolean).join(" "));
  }

  private async versLivraison(adresse: string | null): Promise<string> {
    const p = this.p;
    if (!this.modes.includes("livraison")) {
      p.mode = "a_emporter";
      p.adresse = null;
      this.avis.push("Je ne livre pas pour le moment, mais tu peux venir récupérer ta commande en boutique 😊");
      return this.suite();
    }
    if (p.mode !== "livraison") p.paiement = null;
    p.mode = "livraison";
    if (adresse) await this.preciserAdresse({ adresse });
    return this.suite();
  }

  private async versRetrait(): Promise<string> {
    const p = this.p;
    if (!this.modes.includes("a_emporter")) {
      this.avis.push("Je n'ai pas de retrait en boutique, mais je peux te livrer 😊");
      p.mode = "livraison";
      return this.suite();
    }
    return (await this.appliquerChoix("MODE:a_emporter"))!;
  }

  private dernierEnvoi(): string {
    return ([...this.entree.historique].reverse().find((m) => m.direction === "sortant")?.contenu ?? "").replace(/(\s*\[[^\]]+\])+\s*$/, "").trim();
  }

  // Le client écrit ce qu'il veut changer au lieu de toucher un bouton : au
  // récapitulatif comme pendant les étapes. null : ce n'est pas un changement.
  private async changement(t: string): Promise<string | null> {
    const p = this.p;
    if (!p.articles.length || (this.etapeEnCours === "variante" && p.produit_en_cours)) return null;
    const etape = this.etapeEnCours;
    // Récapitulatif ou « Qu'est-ce que tu veux changer ? » : « en M » suffit.
    const attendu = etape === "confirmation" || this.dernierEnvoi().includes(QUESTION_CHANGER);
    const recap = attendu || !!p.mode;

    if (p.mode && parlePaiement(t) && etape !== "paiement") {
      const m = paiementDepuisTexte(t, paiementsPossibles(p.mode, this.r.paiement, !!this.r.paiement_connecte));
      if (m) return this.appliquerChoix(`PAIEMENT:${m}`);
    }
    const mode = modeEcrit(t);
    const lieu = ETAPES_LIEU.includes(etape);
    const adresse = adresseEcrite(t);
    // Pendant la question de l'adresse, une adresse seule est lue par l'étape.
    if (adresse && mode !== "a_emporter" && (!lieu || (etape === "mode" && mode === "livraison"))) return this.versLivraison(adresse);
    if (mode === "a_emporter" && (p.mode !== "a_emporter" || attendu)) return this.versRetrait();
    if (mode === "livraison" && adresseHabituelleCitee(t) && lireMemoire(this.entree.contact.memoire).adresse && this.modes.includes("livraison") && !lieu) return this.appliquerChoix("ADRESSE_HABITUELLE");
    if (mode === "livraison" && (!this.modes.includes("livraison") || (p.mode !== "livraison" && etape !== "mode"))) return this.versLivraison(null);
    if (p.mode === "livraison" && !lieu && demandeAutreAdresse(t)) return this.appliquerChoix("ADRESSE_AUTRE");
    // « non, plutôt au 10 rue… » : une adresse, pas une quantité.
    if (lieu && (adresse || ressembleAdresse(t) || !veutChanger(t))) return null;

    const mots = normaliser(t).split(" ").length;
    const nommes = articlesNommes(p.articles, t);
    if (veutRetirer(t) && mots <= 12) {
      const cible = nommes.length === 1 ? nommes[0] : p.articles.length === 1 && /\b(retire|enleve|supprime)\w*( (le|la|les))?$/.test(normaliser(t)) ? p.articles[0] : null;
      if (cible) return this.changerQuantite(cible.id, Math.max(0, cible.quantite - (quantiteEcrite(t) ?? (/\bune? \w/.test(normaliser(t)) ? 1 : cible.quantite))), recap);
      return null;
    }
    const change = veutChanger(t);
    if (veutAjouter(t) || mots > (change ? 16 : 10) || !(change || attendu) || (t.includes("?") && !/\b(chang|modifi|remplac|mets|mett)/.test(normaliser(t)))) return null;
    const cibles = nommes.length ? nommes : p.articles;
    const candidats = cibles.flatMap((a) => {
      const x = this.produits.get(a.ref_id);
      const c = x && nouveauChoix(x, choixDeArticle(x, a), t);
      return x && c ? [{ a, x, c }] : [];
    });
    if (candidats.length === 1) return this.remplacer(candidats[0].a.id, candidats[0].c, recap);
    if (candidats.length > 1) {
      this.pieces.interactif = { type: "liste", bouton: "Choisir", items: candidats.slice(0, 10).map(({ a, x, c }) => ({ id: `REMPLACER:${a.id}:${cleVariante(c.map((i, k) => x.axes[k].valeurs[i]))}`, titre: titreLigne(a.nom), description: couper(a.options.map((o) => o.nom).join(", "), 72) })) };
      return this.dire("Pour quel article ?");
    }
    // Caractéristique nommée sans valeur que j'ai : les choix possibles.
    const parAxe = cibles.flatMap((a) => {
      const x = this.produits.get(a.ref_id);
      const k = x ? axeNomme(x, t) : -1;
      return x && k >= 0 ? [{ a, x, k }] : [];
    });
    if (parAxe.length === 1) {
      const { a, x, k } = parAxe[0];
      const v = valeurDemandee(t);
      const actuelle = v && normaliser(v) === normaliser(a.options[k]?.nom ?? "");
      return actuelle ? (recap ? this.suite() : this.voirPanier()) : this.autresChoix(a, x, v ? `Je n'ai pas de ${x.nom} en ${v}.` : "", null, k);
    }
    if (parAxe.length > 1) return this.modifierVariante(parAxe);
    const quantite = quantiteEcrite(t);
    if (quantite !== null) {
      if (cibles.length === 1) return this.changerQuantite(cibles[0].id, quantite, recap);
      this.pieces.interactif = { type: "liste", bouton: "Choisir", items: cibles.slice(0, 10).map((a) => ({ id: `QUANTITE:${a.id}:${quantite}`, titre: titreLigne(a.nom), description: couper(a.options.map((o) => o.nom).join(", "), 72) })) };
      return this.dire("Pour quel article ?");
    }
    return null;
  }

  private modifierVariante(l: { a: ArticleBoutique; k: number }[]): string {
    this.pieces.interactif = { type: "liste", bouton: "Choisir", items: l.slice(0, 10).map(({ a, k }) => ({ id: `AXE:${a.id}:${k}`, titre: titreLigne(a.nom), description: couper(a.options.map((o) => o.nom).join(", "), 72) })) };
    return this.dire("Pour quel article ?");
  }

  // --- Livraison, paiement, récapitulatif -----------------------------------------------

  // Étape adresse : celle du Restaurant, commune à tous les métiers
  // (src/lib/commandes/etape-adresse.ts). Seuls les mots changent.
  private etapeAdresse(position?: { latitude: number; longitude: number; adresse?: string }): ContexteEtapeAdresse {
    return {
      panier: this.p,
      livraison: this.r.livraison,
      modes: this.modes,
      origine: this.e.origine,
      devise: this.devise,
      canal: this.entree.conversation.canal,
      tutoiement: true,
      interactifs: true,
      memoire: lireMemoire(this.entree.contact.memoire),
      positionClient: position ? { latitude: position.latitude, longitude: position.longitude, adresse: position.adresse ?? null } : null,
      positionDuMessage: !!position,
      geocodage: !!this.deps.geocoder || geocodageDisponible(),
      nomEtablissement: null,
      villeProche: this.e.adresseBoutique ? separerAdresse(this.e.adresseBoutique).ville : null,
      mots: MOTS,
    };
  }

  private etapes(): ContexteEtapes {
    return { ...this.etapeAdresse(), dernierMode: this.e.derniereCommande?.mode ?? null };
  }

  private async preciserAdresse(args: { adresse?: string; code_postal?: string; quartier?: string }, position?: { latitude: number; longitude: number; adresse?: string }) {
    await appliquerAdresse(this.etapeAdresse(position), args, { geocoder: this.deps.geocoder });
    this.p.adresse_habituelle_refusee = true;
    this.p.recap_empreinte = null;
    return true;
  }

  private frais(): number {
    if (this.p.mode !== "livraison" || !this.p.adresse) return 0;
    const { zone } = evaluerAdresse(this.etapeAdresse());
    return zone ? fraisLivraison(zone, sousTotal(this.p.articles), this.r.livraison) : 0;
  }

  // Prochaine question ; null : tout est connu, récapitulatif.
  private question(): Question | null {
    const p = this.p;
    if (!p.articles.length) return null;
    const c = this.etapes();
    // Un seul mode proposé : rien à demander (sauf l'adresse habituelle).
    if (!p.mode && this.modes.length === 1 && !adresseHabituelleProposee(c)) p.mode = this.modes[0];
    const mode = questionEtapeMode(c);
    if (mode) return mode;
    if (p.mode === "livraison") {
      const adresse = questionEtapeAdresse(c);
      if (adresse) return adresse;
      if (p.adresse) p.adresse.zone = evaluerAdresse(this.etapeAdresse()).zone?.nom ?? null;
      const st = sousTotal(p.articles);
      const min = this.r.livraison.minimum;
      if (st < min) {
        const m = questionMinimum({ minimum: min, sousTotal: st, devise: this.devise, retrait: this.modes.includes("a_emporter"), tutoiement: true, interactifs: true, autres: [{ id: "MENU", titre: `Ajouter ${MOTS.article}` }] });
        return { etape: "minimum", texte: m.texte, rappel: m.texte, explication: m.texte, interactif: m.interactif, localisation: null };
      }
    }
    const paiements = paiementsPossibles(p.mode, this.r.paiement, !!this.r.paiement_connecte);
    if (p.paiement && !paiements.includes(p.paiement)) p.paiement = null;
    if (!p.paiement && paiements.length === 1) p.paiement = paiements[0];
    if (!p.paiement) return questionEtapePaiement(c, paiements);
    if (!p.nom_client && !this.entree.contact.nom && !p.nom_demande_le) return questionEtapeNom(c);
    return null;
  }

  private poser(q: Question, texte = q.texte): string {
    this.etapePosee = q.etape;
    this.pieces.interactif = q.interactif;
    this.pieces.localisation = q.localisation;
    if (q.etape === "nom") this.p.nom_demande_le = this.entree.maintenant.toISOString();
    return this.dire(texte);
  }

  // Suite de la commande : question manquante, sinon récapitulatif ; après
  // « Valider la commande », la commande part avec lui, sans seconde
  // confirmation (sauf si un article a changé entre-temps).
  private async suite(prefixe = ""): Promise<string> {
    if (!this.p.articles.length) return this.vitrine(1);
    if (this.pause()) return this.enAttente();
    // Adresse reprise d'une commande passée, jamais placée sur la carte.
    if (this.p.mode === "livraison") await situerAdresse(this.etapeAdresse(), { geocoder: this.deps.geocoder });
    const q = this.question();
    if (q) {
      const t = this.poser(q, prefixe ? `${prefixe} ${q.texte}` : q.texte);
      await this.sauver();
      return t;
    }
    const direct = validationDemandee(this.p as Panier) && !this.avis.length;
    const recap = this.recapitulatif(prefixe);
    await this.sauver();
    return direct ? this.confirmer(recapSansQuestion(recap)) : recap;
  }

  // « Valider la commande », dans la conversation ou dans le catalogue.
  private async valider(prefixe = ""): Promise<string> {
    this.p.validation_demandee = empreinteArticles(this.p.articles);
    return this.suite(prefixe);
  }

  private empreinte() {
    return `${empreintePanier(this.p as Panier)}:${sousTotal(this.p.articles)}:${this.frais()}`;
  }

  private recapitulatif(prefixe = ""): string {
    const p = this.p;
    const frais = this.frais();
    p.recap_empreinte = this.empreinte();
    p.recap_le = this.entree.maintenant.toISOString();
    this.etapePosee = "confirmation";
    this.pieces.interactif = boutonsRecapitulatif("fr");
    const { maintenant, contact } = this.entree;
    const recap = texteRecapitulatif(p as Panier, {
      devise: this.devise,
      frais,
      zoneOfferte: frais === 0,
      creneau: null,
      paiementTexte: this.r.paiement.lien_texte,
      maintenant,
      fuseau: this.e.boutique.fuseau_horaire,
      adresseRetrait: this.e.adresseBoutique,
      afficherNom: !!p.nom_client && p.nom_client !== contact.nom,
      tutoiement: true,
      mots: MOTS,
      delaiTexte: this.delai(p.mode),
    });
    return this.dire(prefixe ? `${prefixe}\n\n${recap}` : recap);
  }

  // Confirmation du client : réservation du stock, puis commande.
  // recap : récapitulatif envoyé avec la confirmation.
  private async confirmer(recap = ""): Promise<string> {
    const p = this.p;
    if (!p.articles.length || !p.id) return this.apresCommande() ?? this.vitrine(1);
    if (this.pause()) return this.enAttente();
    if (this.question() || p.recap_empreinte !== this.empreinte() || this.avis.length) return this.suite();
    const g = this.entree.gestionnaireId;
    // Commande complétée : relue (l'ancien lien vient peut-être d'être payé).
    let reprise: Commande | null = null;
    try {
      if (p.commande_reprise_id) reprise = await verifierReprise(this.supabase, g, p.commande_reprise_id, { fournisseurs: this.deps.fournisseurs, maintenant: () => this.entree.maintenant });
    } catch (erreur) {
      if (!(erreur instanceof ErreurRepriseFermee)) throw erreur;
      return this.fermerReprise();
    }
    // Un seul message confirme ce panier (double appui, deux messages ensemble).
    const { data: pris } = await this.supabase.from("restaurant_paniers").update({ statut: "valide", updated_at: this.entree.maintenant.toISOString() }).eq("id", p.id).eq("gestionnaire_id", g).eq("statut", "actif").select("id");
    if (!pris?.length) return "Ta commande est déjà partie, je m'en occupe 😊";
    const rouvrir = () => this.supabase.from("restaurant_paniers").update({ statut: "actif" }).eq("id", p.id!).eq("gestionnaire_id", g);
    const id = reprise?.id ?? crypto.randomUUID();
    const variantes = (articles: ArticleBoutique[]) => articles.map((a) => ({ variante_id: a.variante_id, quantite: a.quantite }));
    // Commande complétée : son stock réservé est remplacé, tout ou rien.
    const remplacer = (articles: ArticleBoutique[]) => this.supabase.rpc("commerce_remplacer_reservation", { p_gestionnaire: g, p_reference: id, p_articles: variantes(articles) });
    const { data: reservation, error } = reprise ? await remplacer(p.articles) : await this.supabase.rpc("commerce_reserver", {
      p_gestionnaire: g,
      p_origine: "commande",
      p_reference: id,
      p_articles: variantes(p.articles),
      p_expire_le: new Date(this.entree.maintenant.getTime() + VALIDITE_RESERVATION_MS).toISOString(),
    });
    const res = reservation as { ok: boolean; manquants?: { variante_id: string; disponible: number }[] } | null;
    if (error || !res) {
      console.error("[commerce] Réservation impossible", { conversation: this.entree.conversation.id, code: error?.code });
      await rouvrir();
      return this.panne();
    }
    if (!res.ok) {
      await rouvrir();
      const manquants = (res.manquants ?? []).flatMap((m) => {
        const a = p.articles.find((x) => x.variante_id === m.variante_id);
        return a ? [{ nom: libelleArticle(a), disponible: Number(m.disponible), id: a.variante_id }] : [];
      });
      if (!manquants.length) return this.panne();
      p.articles = p.articles.flatMap((a) => {
        const m = manquants.find((x) => x.id === a.variante_id);
        return !m ? [a] : m.disponible > 0 ? [{ ...a, quantite: Math.min(a.quantite, m.disponible) }] : [];
      });
      p.recap_empreinte = null;
      const texte = messageStockInsuffisant(manquants);
      if (!p.articles.length) {
        await this.sauver();
        return this.vitrine(1, texte);
      }
      this.avis.push(`${texte} J'ai mis ta commande à jour.`);
      return this.suite();
    }
    let commande: Awaited<ReturnType<typeof creerCommande>>;
    try {
      const { data: contact } = await this.supabase.from("contacts").select("email").eq("id", this.entree.conversation.contact_id).eq("gestionnaire_id", g).maybeSingle();
      const email = (contact as { email: string | null } | null)?.email ?? null;
      commande = await (this.deps.creer ?? creerCommande)(
        this.supabase,
        {
          id,
          gestionnaireId: g,
          etablissement: this.e.boutique,
          conversation: this.entree.conversation as never,
          contact: this.entree.contact,
          articles: p.articles,
          mode: p.mode!,
          table_nom: null,
          creneau: null,
          adresse: p.adresse,
          paiement: p.paiement!,
          nom_client: p.nom_client,
          remarque: null,
          frais: this.frais(),
          email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
          ...(reprise ? { reprise } : {}),
        },
        { maintenant: () => this.entree.maintenant, ...(this.deps.fournisseurs ? { fournisseurs: this.deps.fournisseurs } : {}) }
      );
    } catch (erreur) {
      if (reprise) {
        // Commande inchangée : elle retrouve son stock réservé.
        await remplacer(reprise.articles as ArticleBoutique[]);
        await rouvrir();
        if (erreur instanceof ErreurRepriseFermee) return this.fermerReprise();
        console.error("[commerce] Commande non complétée", { commande: id, erreur: (erreur as Error)?.name });
        return this.panne();
      }
      console.error("[commerce] Commande non enregistrée", { conversation: this.entree.conversation.id, erreur: (erreur as Error)?.name });
      // Enregistrée malgré l'erreur (notification en panne) : elle garde son stock.
      const { data: existe } = await this.supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("id", id).maybeSingle();
      if (!existe) {
        await this.supabase.rpc("commerce_cloturer_reservation", { p_gestionnaire: g, p_origine: "commande", p_reference: id, p_statut: "liberee" });
        await rouvrir();
        return this.panne();
      }
      commande = existe as unknown as Commande;
    }
    if (p.mode === "livraison" && p.adresse?.texte) await enregistrerAdresseHabituelle(this.supabase, g, this.entree.conversation.contact_id, p.adresse, this.entree.maintenant).catch(() => undefined);
    const numero = numeroCourt(commande.numero);
    const total = this.prix(Number(commande.total));
    this.pieces.validee = true;
    this.pieces.commande = { numero, total };
    this.pieces.interactif = null;
    this.etapePosee = null;
    const lp = commande.lien_paiement;
    const avec = (t: string) => (recap ? `${recap}\n\n${t}` : t);
    if (commande.lien_en_attente) {
      await alerterLienPaiementImpossible(this.supabase, { gestionnaireId: g, etablissementId: this.e.boutique.id, etablissementNom: this.e.boutique.nom, conversationId: this.entree.conversation.id, raison: commande.lien_en_attente.raison, metier: "commerce" }, this.entree.maintenant).catch(() => undefined);
      return avec(messageLienEnAttente(numero, "fr", true));
    }
    if (lp) {
      this.pieces.paiementId = lp.id ?? null;
      this.pieces.paiementLien = lp.code && lp.url.endsWith(`/${lp.code}`) ? { url: lp.url, chemin: lp.code } : null;
      this.pieces.lienPaiement = texteLienPaiement({ url: lp.url, montant: total, minutes: lp.minutes, obligatoire: lp.obligatoire, test: lp.test, boutique: true });
    }
    if (reprise) return avec(texteCommandeMiseAJour(numero, !!lp?.obligatoire, { tu: true, mots: MOTS }));
    return avec(messageCommandeEnvoyee(numero, { paiementObligatoire: !!lp?.obligatoire, langue: "fr", tutoiement: true, perso: this.r.experience.messages, mode: p.mode, mots: MOTS }));
  }

  // Commande payée ou acceptée pendant que le client la complétait : seuls ses
  // ajouts restent, pour une commande neuve.
  private async fermerReprise(): Promise<string> {
    const p = this.p;
    const { data } = await this.supabase.from("restaurant_commandes").select(COLONNES_COMMANDE).eq("id", p.commande_reprise_id!).maybeSingle();
    const c = lireCommande(data as unknown as Record<string, unknown>);
    p.articles = seulementAjouts(p.articles, c.articles);
    Object.assign(p, { commande_reprise_id: null, recap_empreinte: null, recap_le: null, validation_demandee: null });
    this.e.reprise = null;
    if (!p.articles.length) {
      await this.sauver("expire");
      return this.etat(c, false);
    }
    return this.suite(texteRepriseFermee(c, numeroCourt(c.numero), { tu: true, mots: MOTS }));
  }

  // « Je veux rajouter des articles ». null : article nommé, l'IA l'ajoute.
  private async repondreReprise(t: string): Promise<string | null> {
    const { reprise, ajoutImpossible, derniereCommande: c } = this.e;
    if (ajoutImpossible && c) {
      this.boutons({ id: "CATALOGUE:1", titre: "Nouvelle commande" });
      return texteAjoutImpossible(c, numeroCourt(c.numero), { tu: true, mots: MOTS });
    }
    if (!reprise?.ouverte || motsAjoutes(t).length) return null;
    return this.vitrine(1, texteRepriseOuverte(numeroCourt(reprise.commande.numero), this.p.articles.reduce((s, a) => s + a.quantite, 0), { tu: true, mots: MOTS }));
  }

  private panne(): string {
    this.boutons({ id: "CONFIRMER", titre: "Réessayer" });
    this.etapePosee = "confirmation";
    return messagePaiementIndisponible("fr", true);
  }

  // État d'une commande ; merci : réponse à un remerciement.
  private etat(c: Commande, merci: boolean): string {
    return texteEtat(c as CommandeRecente, this.entree.maintenant, "fr", { tutoiement: true, delaiLivraisonMinutes: null, fuseau: this.e.boutique.fuseau_horaire, mots: MOTS, delaiAnnonce: c.delai_annonce, merci });
  }

  // Bouton d'un ancien message alors que la commande est déjà passée.
  private apresCommande(): string | null {
    const c = this.e.derniereCommande;
    return c && commandeEnCoursDepuis(c as CommandeRecente, this.entree.maintenant) ? this.etat(c, false) : null;
  }

  // --- Choix de liste ou de bouton ------------------------------------------------------

  private async appliquerChoix(id: string): Promise<string | null> {
    const [type, a = "", b = ""] = id.split(":");
    const p = this.p;
    switch (type.toUpperCase()) {
      case "BOUTIQUE":
        await this.sauver();
        return this.vitrine(1);
      case "MENU":
      case "CATALOGUE":
        return this.vitrine(Number(a) || 1);
      case "RAYON": {
        const rayons = await rayonsDisponibles(this.supabase, this.entree.gestionnaireId, this.e.boutique.id);
        const r = rayons.find((x) => (x.id ?? "aucun") === a);
        return r ? this.rayon(r, Math.max(1, Number(b) || 1)) : this.vitrine(1);
      }
      case "PRODUIT": {
        const [x] = await this.lireProduits([a]);
        if (!x || x.statut !== "en_vente") return this.vitrine(1, "Cet article n'est plus disponible.");
        const t = Number(b) > 1 ? this.suiteValeurs(x) : this.fiche(x, []);
        await this.sauver();
        return t;
      }
      case "VARIANTE": {
        const [x] = await this.lireProduits([a]);
        // Valeur retirée depuis : la fiche à jour.
        const t = await this.choisirVariante(a, (x && choixDepuisId(x, id.split(":").slice(2).join(":"))) ?? []);
        if (p.produit_en_cours) await this.sauver();
        return t;
      }
      case "PANIER":
        return this.voirPanier();
      case "MODIFIER":
        return p.articles.length ? this.modifier() : (this.apresCommande() ?? this.vitrine(1));
      case "ARTICLE":
        return this.quantiteArticle(a);
      case "QUANTITE":
        return this.changerQuantite(a, Math.max(0, Number(b) || 0));
      case "REMPLACER": {
        const x = this.produits.get(p.articles.find((y) => y.id === a)?.ref_id ?? "");
        const choix = x && choixDepuisId(x, id.split(":").slice(2).join(":"));
        return choix ? this.remplacer(a, choix, !!p.mode) : (p.articles.length ? this.voirPanier() : (this.apresCommande() ?? this.vitrine(1)));
      }
      case "AXE": {
        const y = p.articles.find((z) => z.id === a);
        const x = y && this.produits.get(y.ref_id);
        return y && x?.axes[Number(b)] ? this.autresChoix(y, x, "", null, Number(b)) : this.voirPanier();
      }
      case "CHANGER":
        if (a === "paiement") p.paiement = null;
        else {
          p.mode = null;
          p.adresse = null;
          p.paiement = null;
        }
        return this.suite();
      case "GARDER":
        return this.suite();
      case "VALIDER":
        return p.articles.length ? this.valider() : (this.apresCommande() ?? this.vitrine(1));
      case "RETRAIT_SUR_PLACE":
        // Lien de paiement impossible : retrait payé en boutique.
        if (!p.articles.length) return this.apresCommande() ?? this.vitrine(1);
        p.mode = "a_emporter";
        p.paiement = "sur_place";
        return this.valider();
      case "CONFIRMER":
        return this.confirmer();
      case "MODE":
        if (!p.articles.length) return this.apresCommande() ?? this.vitrine(1);
        if (!this.modes.includes(a as ModeCommande)) return this.suite();
        if (p.mode !== a) p.paiement = null;
        p.mode = a as ModeCommande;
        if (p.mode === "a_emporter") p.adresse = null;
        return this.suite();
      case "PAIEMENT":
        if (!p.articles.length) return this.apresCommande() ?? this.vitrine(1);
        if (paiementsPossibles(p.mode, this.r.paiement, !!this.r.paiement_connecte).includes(a as ModePaiement)) p.paiement = a as ModePaiement;
        return this.suite();
      case "ADRESSE_HABITUELLE":
      case "ADRESSE_AUTRE":
      case "ADRESSE_KO":
      case "ADRESSE_OK":
        if (!p.articles.length) return this.apresCommande() ?? this.vitrine(1);
        appliquerChoixAdresse(id, p, this.modes, lireMemoire(this.entree.contact.memoire));
        return this.suite();
      default:
        return null;
    }
  }

  // Plus de 10 valeurs (pointures) : seconde liste.
  private suiteValeurs(p: Produit): string {
    const fait = this.p.produit_en_cours?.produit_id === p.id ? this.p.produit_en_cours.choix : [];
    const possibles = valeursPossibles(p, fait).slice(PAR_LISTE, PAR_LISTE + 10);
    if (!possibles.length) return this.fiche(p, fait, "suite");
    const axe = p.axes[fait.length];
    this.etapePosee = "variante";
    this.pieces.interactif = { type: "liste", bouton: "Choisir", items: possibles.map((i) => ({ id: idVariante(p, [...fait, i]), titre: titreLigne(axe.valeurs[i]) })) };
    return questionAxe(axe.nom);
  }

  // --- Message écrit pendant une étape ------------------------------------------------------

  private async repondreEtape(etape: Etape, t: string): Promise<string | null> {
    const p = this.p;
    if (incomprehension(t)) {
      if (!p.articles.length || etape === "variante") return null;
      const q = this.question() ?? (p.recap_empreinte === this.empreinte() ? questionEtapeConfirmation(this.etapes(), "fr", MOTS) : null);
      return q ? this.poser(q, q.explication) : null;
    }
    if (etape === "variante" && p.produit_en_cours) {
      const [x] = await this.lireProduits([p.produit_en_cours.produit_id]);
      if (!x || x.statut !== "en_vente") return null;
      const deja = p.produit_en_cours.choix;
      if (reponseNon(t)) {
        this.viderChoix();
        return this.vitrine(1, "Pas de souci !");
      }
      if (varianteChoisie(x, deja)) return reponseOui(t) ? this.choisirVariante(x.id, deja) : null;
      if (t.includes("?")) return null;
      const citees = valeursCitees(x, t);
      if (!citees.some((c) => c !== null) || normaliser(t).split(" ").length > 8) return null;
      // Dans l'ordre des caractéristiques, jusqu'à la première inconnue.
      const choix: number[] = [];
      for (let i = 0; i < x.axes.length; i++) {
        const v = citees[i] ?? deja[i];
        if (v === undefined || v === null) break;
        choix.push(v);
      }
      if (choix.length <= deja.length && !citees.slice(0, choix.length).some((c) => c !== null)) return null;
      const r = await this.choisirVariante(x.id, choix);
      if (p.produit_en_cours) await this.sauver();
      return r;
    }
    if (!p.articles.length) return null;
    if (ETAPES_ADRESSE.includes(etape)) {
      const hors = horsSujet(t) || articlesNommes(p.articles, t).length > 0;
      const r = await repondreEtapeAdresse(this.etapeAdresse(), etape as EtapeAdresse, t, hors, (args) => this.preciserAdresse(args));
      if (r === "ia") return null;
      const q = r === "rappel" || r === "refusee" ? this.question() : null;
      if (!q) return this.suite();
      const texte = this.poser(q, r === "refusee" ? `Pas de souci. ${q.texte}` : q.rappel);
      await this.sauver();
      return texte;
    }
    const hors = horsSujet(t);
    const rappel = async () => {
      const q = this.question();
      if (!q) return this.suite();
      const texte = this.poser(q, q.rappel);
      await this.sauver();
      return texte;
    };
    switch (etape) {
      case "mode": {
        const r = await repondreEtapeMode(this.etapes(), t, hors, {
          classer: this.classerMode,
          preciser: async ({ mode, adresse }) => {
            if (p.mode !== mode) p.paiement = null;
            p.mode = mode;
            if (mode === "a_emporter") p.adresse = null;
            p.recap_empreinte = null;
            if (adresse) await this.preciserAdresse({ adresse });
          },
        });
        if (r === "ia") return null;
        if (r === "rappel") return rappel();
        return r === "habituelle" ? this.appliquerChoix("ADRESSE_HABITUELLE") : this.suite();
      }
      case "paiement": {
        const m = paiementDepuisTexte(t, paiementsPossibles(p.mode, this.r.paiement, !!this.r.paiement_connecte));
        return m ? this.appliquerChoix(`PAIEMENT:${m}`) : hors ? null : rappel();
      }
      case "nom": {
        const nom = nomDepuisReponse(t);
        if (!nom) return hors ? null : this.suite();
        p.nom_client = nom;
        await nommerContact(this.supabase, this.entree.gestionnaireId, this.entree.conversation.contact_id, nom, "client").catch(() => null);
        return this.suite(`Merci ${nom}.`);
      }
      case "confirmation":
        if (hors) return null;
        if (reponseOui(t) || demandeValidation(t)) return this.confirmer();
        // « Non » suivi d'une vraie demande que je n'ai pas lue : l'IA la comprend.
        if (reponseNon(t)) return normaliser(t).split(" ").length <= 4 ? this.modifier() : null;
        return null;
      default:
        return null;
    }
  }

  // --- Avant l'IA -------------------------------------------------------------------------------

  private classerMode?: (question: string, message: string) => Promise<ReponseMode | null>;

  private async avantIA(): Promise<ReponseMetier | null> {
    const t = this.e.dernier?.contenu?.trim() ?? "";
    const c = this.e.derniereCommande;

    const texte = (r: string | null) => (r ? { texte: r } : null);
    // « Valider ma commande » dans le catalogue WhatsApp : le panier est déjà
    // enregistré, la commande continue ici.
    if (this.e.dernier?.metadonnees?.flow_fin === true) {
      const jeton = (this.e.dernier.metadonnees.flow_reponse as { jeton?: unknown } | undefined)?.jeton;
      await terminerFlow(this.supabase, this.entree.gestionnaireId, this.entree.conversation.id, typeof jeton === "string" ? { jeton, retirer: [] } : null, this.entree.maintenant);
      this.viderChoix();
      // « + Continuer mes achats » au dernier tour : catalogue neuf, panier
      // gardé, rien n'est validé.
      if (veutContinuer(this.e.dernier.metadonnees)) {
        const n = this.p.articles.reduce((s, a) => s + a.quantite, 0);
        return { texte: await this.vitrine(1, n ? `Ton panier est gardé (${nombreEt(n, "article")}).` : "Ton panier est vide.") };
      }
      // Texte gardé dans la boîte de réception : une boutique n'a pas de menu.
      await this.supabase
        .from("messages")
        .update({ contenu: "(panier enregistré depuis le catalogue WhatsApp)" })
        .eq("gestionnaire_id", this.entree.gestionnaireId)
        .eq("conversation_id", this.entree.conversation.id)
        .eq("contenu", "(commande enregistrée depuis le menu WhatsApp)")
        .gte("created_at", new Date(this.entree.maintenant.getTime() - 10 * 60_000).toISOString());
      if (!this.p.articles.length) return texte(this.apresCommande() ?? (await this.vitrine(1, "Ton panier est vide.")));
      if (this.pause()) return { texte: await this.enAttente() };
      // Le récapitulatif liste déjà les articles : une phrase courte avant lui.
      return { texte: await this.valider(this.question() ? `${resumePanier(this.p.articles, "fr")}, c'est noté !` : MOTS.bonChoix) };
    }
    if (this.e.choix) {
      const r = await this.appliquerChoix(this.e.choix);
      if (r) return { texte: r };
    }
    const position = this.e.dernier?.metadonnees?.localisation_client as { latitude?: number; longitude?: number; adresse?: string } | undefined;
    if (position && typeof position.latitude === "number" && typeof position.longitude === "number" && this.p.articles.length && this.modes.includes("livraison")) {
      this.p.mode = "livraison";
      await this.preciserAdresse({}, { latitude: position.latitude, longitude: position.longitude, adresse: position.adresse });
      return texte(await this.suite());
    }
    if (!t) return null;
    const rep = this.e.reprise;
    // Renoncer pendant les ajouts : la commande impayée est annulée avec eux.
    if (rep && intentionAnnulation(t) && !t.includes("?")) {
      await this.sauver("expire");
      this.p.articles = [];
    }
    const ajout = await this.repondreReprise(t);
    if (ajout) return { texte: ajout };
    if (reponseOui(t) && !this.p.articles.length && this.dernierEnvoi().includes(QUESTION_NOUVELLE_COMMANDE.tu)) return { texte: await this.vitrine(1) };
    if (intentionAnnulation(t) && !t.includes("?")) {
      if (this.p.articles.length) {
        await this.sauver("expire");
        this.p.articles = [];
        return { texte: "Pas de souci, j'ai vidé ton panier. Écris-moi quand tu veux 😊" };
      }
      if (c?.statut === "attente_paiement" && (await (this.deps.annulerNonPayee ?? annulerCommandeNonPayee)(this.supabase, this.entree.gestionnaireId, c.id)) !== null) return { texte: messageAbandon(true, "fr", MOTS) };
      // Déjà transmise : c'est l'équipe qui décide.
      if (c && !["refusee", "annulee", "terminee"].includes(c.statut)) return { texte: PHRASE_TRANSFERT, transfert: { raison: "demande_client", resume: `Le client demande l'annulation de la commande ${numeroCourt(c.numero)}.` } };
    }
    if (c && !this.p.articles.length && remerciement(t) && commandeEnCoursDepuis(c as CommandeRecente, this.entree.maintenant)) return { texte: this.etat(c, true) };
    if (c && demandeSuivi(t)) return { texte: this.etat(c, false) };
    if (demandePanier(t)) return texte(await this.voirPanier());
    const ajoutEcrit = demandeAjout(t) ? await this.articlesEcrits(t) : null;
    if (ajoutEcrit) return { texte: ajoutEcrit };
    const change = await this.changement(t);
    if (change) return { texte: change };
    const ecrit = await this.articlesEcrits(t);
    if (ecrit) return { texte: ecrit };
    if (this.etapeEnCours) {
      const r = await this.repondreEtape(this.etapeEnCours, t);
      if (r) return { texte: r };
    }
    // « Non » à « Tu veux autre chose ? » : la commande continue.
    const autreChose = this.dernierEnvoi().endsWith("Tu veux autre chose ?") && reponseNon(t) && normaliser(t).split(" ").length <= 4;
    if (this.p.articles.length && (autreChose || demandeValidation(t) || /^commander$/.test(normaliser(t)))) return texte(await (/\bvalid(e|er|ons)\b/.test(normaliser(t)) ? this.valider() : this.suite()));
    if (this.pause() && intentionCommander(t)) return texte(await this.enAttente());
    if (demandeCatalogue(t)) return texte(await this.vitrine(1));
    return null;
  }

  // --- Outils de l'IA ----------------------------------------------------------------------------

  private ref(p: Produit) {
    for (const [r, id] of this.refs) if (id === p.id) return r;
    const r = `P${this.refs.size + 1}`;
    this.refs.set(r, p.id);
    return r;
  }

  private pourIA(p: Produit) {
    const f = fourchettePrix({ ...p, variantes: p.variantes.filter((v) => vendable(p, v)) }, this.jour, this.devise);
    return {
      ref: this.ref(p),
      nom: p.nom,
      prix: f.min === f.max ? this.prix(f.min) : `de ${this.prix(f.min)} à ${this.prix(f.max)}`,
      ...(f.barre ? { prix_avant_promotion: this.prix(f.barre) } : {}),
      ...(p.marque ? { marque: p.marque } : {}),
      ...(p.matiere ? { matiere: p.matiere } : {}),
      ...(p.description ? { description: couper(p.description, 400) } : {}),
      ...(p.guide_tailles ? { guide_des_tailles: couper(p.guide_tailles, 600) } : {}),
      disponible: p.axes.length
        ? p.variantes.filter((v) => vendable(p, v)).slice(0, 40).map((v) => `${v.valeurs.join(" / ")}${v.prix !== null ? ` (${this.prix(prixVariante(p, v, this.jour, this.devise).prix)})` : ""}`)
        : "oui",
    };
  }

  private async executer(nom: string, brut: string): Promise<string> {
    const sortie = (o: Record<string, unknown>) => JSON.stringify(o);
    let a: Record<string, unknown>;
    try {
      a = JSON.parse(brut || "{}") as Record<string, unknown>;
    } catch {
      return sortie({ succes: false, erreur: "Arguments illisibles." });
    }
    const produit = async (ref: unknown) => {
      const id = this.refs.get(String(ref ?? "").trim().toUpperCase());
      return id ? ((await this.lireProduits([id]))[0] ?? null) : null;
    };
    const quantite = Math.min(LIMITES_COMMANDE.quantite, Math.max(1, Math.round(Number(a.quantite)) || 1));
    switch (nom) {
      case "chercher_produits": {
        const mots = motsRecherche(String(a.recherche ?? ""));
        const lire = async (m: string[]) => (await produitsDisponibles(this.supabase, this.entree.gestionnaireId, this.e.boutique.id, { mots: m, limite: 8 })).produits;
        let trouves = await lire(mots);
        // Tous les mots d'abord ; sinon chacun, du plus précis au plus court.
        let approche = false;
        for (const m of trouves.length || mots.length < 2 ? [] : [...mots].sort((x, y) => y.length - x.length)) {
          trouves = await lire([m]);
          if (trouves.length) {
            approche = true;
            break;
          }
        }
        trouves = trouves.map((p) => rendreReserve(p, this.e.reprise?.commande.articles));
        for (const p of trouves) this.produits.set(p.id, p);
        if (!trouves.length) return sortie({ succes: true, produits: [], consigne: "Rien de tel dans le catalogue. Dis-le simplement et propose de voir les produits. N'invente aucun article." });
        return sortie({ succes: true, ...(approche ? { attention: "Aucun article ne correspond exactement : voici les plus proches, dis-le." } : {}), produits: trouves.map((p) => this.pourIA(p)), consigne: "Pour présenter ces articles, appelle montrer_produits (photos, prix et boutons envoyés par le serveur). Pour une question précise, réponds avec ces informations seulement." });
      }
      case "montrer_produits": {
        const refs = (Array.isArray(a.refs) ? a.refs : [a.refs]).slice(0, 10);
        const liste = (await Promise.all(refs.map(produit))).filter((p): p is Produit => !!p);
        if (!liste.length) return sortie({ succes: false, erreur: "Référence inconnue : appelle d'abord chercher_produits." });
        this.reponse = this.montrer(liste);
        if (liste.length === 1) await this.sauver();
        return sortie({ succes: true });
      }
      case "ajouter_au_panier": {
        await this.rouvrir();
        let p = await produit(a.ref);
        if (!p) return sortie({ succes: false, erreur: "Référence inconnue : appelle d'abord chercher_produits." });
        // Jamais un article à la place de celui que le client a écrit.
        const t = this.e.dernier?.contenu ?? "";
        if (t && !this.e.choix && this.p.produit_en_cours?.produit_id !== p.id) {
          const h = this.entree.historique;
          const siens = new Set(p.axes.flatMap((x) => [x.nom, ...x.valeurs]).flatMap((v) => normaliser(v).split(" ")).concat("en", "taille", "couleur", "pointure"));
          const c = controlerArticle({ id: p.id, nom: p.nom, quantite }, t, await this.catalogueEcrit(), {
            echanges: h.slice(0, this.e.dernier ? h.lastIndexOf(this.e.dernier) : undefined).slice(-6).reverse().map((m) => m.contenu ?? ""),
            connus: (m) => siens.has(m),
            partiel: true,
          });
          if ("confirmer" in c) {
            this.reponse = this.confirmerArticle(c.confirmer);
            return sortie({ succes: false, erreur: "Article à confirmer par le client." });
          }
          if ("remplacer" in c) p = (await this.lireProduits([c.remplacer.id]))[0] ?? p;
        }
        this.reponse = await this.ajouterProduit(p, (Array.isArray(a.valeurs) ? a.valeurs : []).map(String).join(" "), quantite);
        return sortie({ succes: true });
      }
      case "modifier_panier": {
        const cible = normaliser(String(a.article ?? ""));
        const trouves = this.p.articles.filter((x) => cible && (normaliser(libelleArticle(x)).includes(cible) || cible.includes(normaliser(x.nom))));
        const n = Math.max(0, Math.round(Number(a.quantite)) || 0);
        const valeurs = (Array.isArray(a.valeurs) ? a.valeurs : []).map(String).join(" ");
        const x = trouves.length === 1 ? this.produits.get(trouves[0].ref_id) : undefined;
        const neuf = x && valeurs ? nouveauChoix(x, choixDeArticle(x, trouves[0]), valeurs) : null;
        if (neuf) this.reponse = await this.remplacer(trouves[0].id, neuf, !!this.p.mode);
        else if (valeurs && x) this.reponse = await this.autresChoix(trouves[0], x, `Je n'ai pas de ${x.nom} en ${valeurs}.`, null);
        else this.reponse = trouves.length === 1 && a.quantite !== undefined ? await this.changerQuantite(trouves[0].id, n, this.etapeEnCours === "confirmation") : this.p.articles.length ? this.modifier() : await this.voirPanier();
        return sortie({ succes: true });
      }
      case "continuer_commande": {
        const adresse = typeof a.adresse === "string" && a.adresse.trim().length > 3 ? a.adresse.trim() : null;
        if (this.p.articles.length && (adresse || a.mode === "livraison")) this.reponse = await this.versLivraison(adresse);
        else if (this.p.articles.length && a.mode === "a_emporter") this.reponse = await this.versRetrait();
        else this.reponse = await this.suite();
        return sortie({ succes: true });
      }
      default:
        return sortie({ succes: false, erreur: "Outil inconnu." });
    }
  }

  // --- Garde-fous --------------------------------------------------------------------------------

  private async verifier(contenu: string, sources: string[], dejaRelance: boolean): Promise<{ relance: string } | { texte: string } | null> {
    const n = normaliser(contenu);
    const annonce = !this.agi && (/\b(ajoute|mis|retire|enleve|mets)\b.*\bpanier\b/.test(n) || /\bcommande\b.{0,20}\b(enregistree|confirmee|validee|passee|prise en compte)\b/.test(n));
    if (annonce) {
      if (!dejaRelance) return { relance: "Rien n'a été enregistré : tu ne changes le panier ou la commande qu'avec un outil. Appelle maintenant chercher_produits puis ajouter_au_panier (ou modifier_panier, continuer_commande), sans rien annoncer toi-même." };
      return { texte: this.p.articles.length ? await this.voirPanier("Voici où nous en sommes :") : await this.vitrine(1, "Le plus simple est de regarder directement.") };
    }
    // Ajout refusé alors que la commande n'est ni payée ni acceptée.
    if (!this.agi && (this.e.reprise || this.aRouvrir) && !this.pause() && refuseAjout(contenu)) {
      console.warn("[commerce] Ajout refusé par l'IA sans refus du serveur", { conversation: this.entree.conversation.id, relance: !dejaRelance });
      if (!dejaRelance) return { relance: RELANCE_AJOUT("chercher_produits puis ajouter_au_panier") };
      await this.rouvrir();
      const l = lireArticlesEcrits(this.e.dernier?.contenu ?? "", await this.catalogueEcrit());
      const vus = [...l.certains, ...l.doutes];
      if (vus.length) return { texte: this.confirmerArticle(vus) };
      const { reprise } = this.e;
      return { texte: await this.vitrine(1, reprise ? texteRepriseOuverte(numeroCourt(reprise.commande.numero), this.p.articles.reduce((s, a) => s + a.quantite, 0), { tu: true, mots: MOTS }) : "Bien sûr !") };
    }
    // Envie de commander sans aucun article présenté : les articles, jamais
    // une question en l'air (« Que veux-tu commander ? »).
    if (!this.agi && !this.produits.size && !this.p.articles.length && /^(je|j|on) .{0,15}\b(com+[ae]nd|achet)/.test(normaliser(this.e.dernier?.contenu ?? ""))) return { texte: this.pause() ? await this.enAttente() : await this.vitrine(1) };
    const connus = new Set(sources.flatMap((s) => nombres(s)));
    const inconnu = montantsEcrits(contenu).find((m) => !connus.has(m));
    if (inconnu !== undefined) {
      console.warn("[commerce] Prix écrit par l'IA absent des sources", { conversation: this.entree.conversation.id, relance: !dejaRelance });
      if (!dejaRelance) return { relance: "Ta réponse donne un montant qui ne vient d'aucun outil ni des instructions. Appelle chercher_produits et réponds avec les prix exacts, sans calcul." };
      return { texte: await this.vitrine(1, "Le plus simple est de regarder directement, avec les prix à jour.") };
    }
    return null;
  }

  private completer(brut: string): string {
    // Le mot « menu » ne convient pas à une boutique.
    const contenu = brut.replace(/(?<![\p{L}])menu(s?)(?![\p{L}])/gu, "catalogue$1").replace(/(?<![\p{L}])Menu(s?)(?![\p{L}])/gu, "Catalogue$1");
    if (this.etapePosee || this.pieces.interactif || this.pause()) return contenu;
    const etape = this.etapeEnCours;
    if (etape === "variante" && this.p.produit_en_cours) {
      this.etapePosee = "variante";
      return contenu;
    }
    if (!this.p.articles.length || contenu.trim().endsWith("?")) {
      this.etapePosee = etape;
      return contenu;
    }
    if (etape && etape !== "articles") {
      const q = this.question();
      if (q) return `${contenu}\n\n${this.poser(q, q.rappel)}`;
      if (this.p.recap_empreinte !== this.empreinte()) return contenu;
      return `${contenu}\n\n${this.poser(questionEtapeConfirmation(this.etapes(), "fr", MOTS), "Je lance ta commande ?")}`;
    }
    this.boutons(BOUTON_COMMANDER, BOUTON_PANIER);
    return contenu;
  }

  // --- Prompt --------------------------------------------------------------------------------------

  private regles(): string[] {
    const r = this.r;
    const p = this.p;
    const c = this.e.derniereCommande;
    const zones = r.livraison.zones.map((z) => `${z.nom} (${z.type === "rayon" ? `${z.rayon_km} km` : z.valeurs.slice(0, 15).join(", ")}) : ${z.frais ? this.prix(z.frais) : "offerte"}`).join(" ; ");
    const paiements = [...new Set(this.modes.flatMap((m) => paiementsPossibles(m, r.paiement, !!r.paiement_connecte).map((x) => `${m === "livraison" ? "livraison" : "retrait"} : ${libellePaiement(x).toLowerCase()}`)))].join(" ; ");
    return [
      "- Parle toujours à la première personne (« je »), comme la personne qui tient la boutique. Ne parle jamais d'équipe, de système, de stock réservé, de validation, d'outil ni de tableau de bord. N'écris jamais « on » ni « nous ». Ne dis jamais « menu » : dis « articles ».",
      "- Tu ne connais les articles, prix, tailles, couleurs et disponibilités que par chercher_produits : appelle-le AVANT de parler d'un article, à chaque message. N'invente jamais un article, un prix, une remise, une matière ou une disponibilité.",
      "- Pour présenter des articles : montrer_produits (le serveur envoie photos, prix et boutons). Ne recopie jamais une liste d'articles.",
      "- Le client veut un article : ajouter_au_panier avec la référence et les valeurs qu'il a données (taille, couleur…). S'il en manque, le serveur les demande lui-même.",
      "- Changer une quantité, une taille, une couleur ou retirer : modifier_panier. Il a fini ou donne son mode de livraison ou son adresse : continuer_commande. Le serveur pose toutes les questions de la commande et écrit le récapitulatif : ne les écris jamais.",
      "- Conseil de taille : d'après le guide des tailles de l'article seulement ; sans guide, demande sa taille habituelle et ne garantis rien.",
      "- Réclamation, échange, retour, remboursement, prix à négocier, article introuvable que le client veut absolument : passe la main avec l'outil de transfert s'il existe ; ne promets jamais un remboursement, une remise ni un retour de ta part.",
      `- Livraison : ${this.modes.includes("livraison") ? `${zones || "aucune zone"}${r.livraison.minimum ? ` ; à partir de ${this.prix(r.livraison.minimum)}` : ""}${r.livraison.seuil_gratuit != null ? ` ; offerte dès ${this.prix(r.livraison.seuil_gratuit)}` : ""}${this.e.reglages.delai_livraison ? ` ; délai : ${this.e.reglages.delai_livraison}` : ""}` : "je ne livre pas"}.`,
      `- Retrait : ${this.modes.includes("a_emporter") ? `en boutique${this.e.adresseBoutique ? `, ${this.e.adresseBoutique}` : ""}${this.e.reglages.delai_retrait ? ` ; délai : ${this.e.reglages.delai_retrait}` : ""}` : "pas de retrait en boutique"}.`,
      `- Paiement : ${paiements}.`,
      ...(this.pause() ? [`- COMMANDES EN PAUSE : ne prends et n'annonce aucune commande. Si le client veut commander, dis : « ${this.pause()} ». N'invite jamais à commander. S'il demande à voir les articles ou pose une question, réponds-lui.`] : []),
      `- Panier actuel : ${p.articles.length ? `${p.articles.map((a) => `${a.quantite} × ${libelleArticle(a)} à ${this.prix(a.prix_unitaire)}`).join(" ; ")} (total des articles ${this.prix(sousTotal(p.articles))})` : "vide"}.`,
      ...(this.e.reprise ? [`- Le client complète sa commande ${numeroCourt(this.e.reprise.commande.numero)}, pas encore payée ni acceptée : ses articles, son mode et son adresse sont déjà dans le panier. Ajoute ce qu'il demande avec ajouter_au_panier, ne redemande rien d'autre. Ne dis jamais qu'un ajout est impossible, ni qu'il faut une nouvelle commande.`] : []),
      ...(c && !this.e.reprise ? [`- Dernière commande du client : ${numeroCourt(c.numero)}, ${this.etat(c, false)}${aReglerALaRemise(c) ? ` Reste à régler : ${aReglerALaRemise(c)}.` : ""}`] : []),
      ...(c && this.aRouvrir ? [etatPourIA(c, numeroCourt(c.numero), "ajouter_au_panier")] : []),
    ];
  }

  extension(): ExtensionMetier {
    return {
      pieces: this.pieces,
      identite: (assistant, canal) => [
        `Tu es ${assistant}, l'assistant ${canal} de la boutique ${this.e.boutique.nom}. Reste chaleureux, simple et bref.`,
        "TUTOIEMENT OBLIGATOIRE : tutoie toujours le client (« tu », « ton », « ta », « tes »), même s'il te vouvoie ou si les instructions ci-dessous disent autre chose.",
      ],
      regles: () => this.regles(),
      phraseTransfert: PHRASE_TRANSFERT,
      commandeEnCours: () => this.p.articles.length > 0,
      avantIA: (o) => {
        this.classerMode = o?.classerMode;
        return this.avantIA();
      },
      outils: OUTILS_COMMERCE,
      executer: (nom, args) => this.executer(nom, args),
      apresOutils: () => this.reponse,
      verifier: (contenu, sources, relance) => this.verifier(contenu, sources, relance),
      completer: (contenu) => this.completer(contenu),
      enregistrer: () => this.memoriser(),
    };
  }

  // Étape posée dans ce tour : le prochain message libre y répond.
  private async memoriser() {
    const p = this.p;
    if (!p.id || this.pieces.validee || (!this.etapePosee && !p.etape_attendue)) return;
    const { error } = await this.supabase
      .from("restaurant_paniers")
      .update({ etape_attendue: this.etapePosee, etape_posee_le: this.etapePosee ? this.entree.maintenant.toISOString() : null })
      .eq("id", p.id)
      .eq("gestionnaire_id", this.entree.gestionnaireId)
      .eq("statut", "actif");
    if (error) console.error("[commerce] Étape non enregistrée", { code: error.code });
  }
}



// Question ou demande sans rapport avec l'étape : l'IA répond.
function horsSujet(t: string): boolean {
  return t.includes("?") || /\b(combien|prix|coute|autre article|autres articles|catalogue|produits?|ajoute\w*|rajoute\w*|retire\w*|enleve\w*|echange\w*|rembours\w*|humain|conseiller|quelqu un|taille|couleur|promo\w*|remise)\b/.test(normaliser(t));
}

export function demandeSuivi(t: string): boolean {
  const n = normaliser(t);
  return n.length <= 90 && /\b(ou en est|suivi|des nouvelles|statut|etat|elle arrive quand|arrive quand|pas (encore )?(recu|arrivee?)|quand (est ce que )?(je recois|elle arrive|tu livres|vous livrez))\b/.test(n) && /\b(commande|colis|livraison|elle|recois|recu)\b/.test(n);
}

const MOTS_VIDES = new Set("je tu il un une des le la les du de d l en et ou pour avec est ce que qu as avez vous ai cherche cherches veux voudrais aimerais svp stp bonjour salut c a au aux mon ma mes ton ta tes quel quelle quels quelles y sur il n pas plus me te".split(" "));
export function motsRecherche(t: string): string[] {
  // Pluriel retiré : la recherche compare des morceaux de mots.
  return normaliser(t).split(" ").filter((m) => m && !MOTS_VIDES.has(m)).map((m) => (m.length > 3 ? m.replace(/[sx]$/, "") : m)).slice(0, 6);
}

// Nombres d'un texte (« 15 000 », « 21,70 » → 15000, 21.7).
const REGEX_NOMBRE = /\d{1,3}(?:[\s\u00a0\u202f.]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?/g;
const versNombre = (s: string) => Number(s.replace(/[\s\u00a0\u202f]/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", "."));
export const nombres = (t: string) => (t.match(REGEX_NOMBRE) ?? []).map(versNombre);
export function montantsEcrits(t: string): number[] {
  const re = new RegExp(`(${REGEX_NOMBRE.source})[\\s\\u00a0\\u202f]*(?:€|euros?\\b|f[\\s\\u00a0\\u202f]?cfa\\b|fcfa\\b|francs?\\b|xof\\b|f\\b)`, "gi");
  return [...t.matchAll(re)].map((m) => versNombre(m[1]));
}

const outil = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ChatCompletionTool => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });

export const OUTILS_COMMERCE: ChatCompletionTool[] = [
  outil("chercher_produits", "Cherche dans le catalogue les articles disponibles (prix, tailles, couleurs, description à jour). À appeler avant de parler d'un article.", { recherche: { type: "string", description: "Mots simples : type d'article, marque, couleur, taille. Vide = tout." } }, ["recherche"]),
  outil("montrer_produits", "Envoie au client un ou plusieurs articles trouvés (photo, prix, boutons).", { refs: { type: "array", items: { type: "string" }, description: "Références P1, P2… données par chercher_produits." } }, ["refs"]),
  outil("ajouter_au_panier", "Ajoute un article au panier. Le serveur demande lui-même la taille ou la couleur manquante.", { ref: { type: "string" }, valeurs: { type: "array", items: { type: "string" }, description: "Taille, couleur… données par le client, jamais devinées." }, quantite: { type: "integer" } }, ["ref"]),
  outil("modifier_panier", "Change un article du panier : quantité (0 = retirer), ou autre taille, couleur… avec valeurs.", { article: { type: "string", description: "Nom de l'article tel que dans le panier." }, quantite: { type: "integer" }, valeurs: { type: "array", items: { type: "string" }, description: "Nouvelle taille, couleur… seulement si le client en veut une autre." } }, ["article"]),
  outil("continuer_commande", "Le client a fini de choisir, ou précise livraison, retrait ou adresse : le serveur pose la question suivante ou envoie le récapitulatif.", { mode: { type: "string", enum: ["livraison", "a_emporter"] }, adresse: { type: "string", description: "Adresse écrite par le client, telle quelle." } }),
];
