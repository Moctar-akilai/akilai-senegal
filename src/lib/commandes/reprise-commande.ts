import type { SupabaseClient } from "@supabase/supabase-js";
import { ajoutCommandePossible, idCourt, memeArticle, normaliser, type ArticlePanier, type Commande, type StatutCommande } from "@/lib/restaurant/commandes-commun";
import { nombreEt } from "@/lib/pluriel";
import { motsHorsDemande, sansAccroche } from "./articles-ecrits";
import type { MotsMetier } from "./mots-metier";

// ============================================================================
// Compléter une commande ni payée ni acceptée (test réel du 31/12, #013),
// commun à tous les métiers. « Je veux rajouter des articles » rouvre le panier
// avec les articles, le mode, l'adresse et le paiement de CETTE commande
// (restaurant_paniers.commande_reprise_id, migration 088) ; sa validation met
// la commande à jour (creerCommande) avec un nouveau lien, l'ancien est annulé.
// Tant que le client n'a pas validé, la commande et son lien restent valables :
// un ajout abandonné ne perd rien. Payée ou acceptée entre-temps : seuls les
// ajouts restent au panier, pour une nouvelle commande.
// ============================================================================

type EtatCommande = { statut?: StatutCommande | null; paiement_mode?: string | null; paiement_statut?: string | null; hubrise_statut?: string | null };

// Pendant ce temps d'inactivité, ni relance ni expiration de l'ancien lien.
export const REPRISE_ACTIVE_MS = 20 * 60_000;

// La commande n'est plus modifiable (payée ou acceptée entre-temps).
export class ErreurRepriseFermee extends Error {
  constructor() {
    super("Commande déjà payée ou acceptée.");
    this.name = "ErreurRepriseFermee";
  }
}

export type EtatReprise = "ouverte" | "fermee" | "libre";
// libre : commande annulée ou refusée, le panier devient une commande neuve.
export function etatReprise(c: EtatCommande | null | undefined): EtatReprise {
  if (!c?.statut || c.statut === "refusee" || c.statut === "annulee") return "libre";
  if (c.statut === "attente_paiement" && c.paiement_statut !== "payee") return "ouverte";
  return ajoutCommandePossible(c) ? "ouverte" : "fermee";
}

// « Je veux rajouter des articles », « ajoute aussi un coca », « j'ai oublié
// les boissons », « je veux compléter ma commande ».
export function demandeAjout(t: string | null | undefined): boolean {
  const n = sansAccroche(t ?? "");
  if (!n || n.length > 160 || demandeNouvelleCommande(t)) return false;
  // Autre chose que des articles : adresse, code, heure, nom, paiement…
  if (/\b(adresse|codes?|etage|digicode|interphone|telephone|numero|payer|paye|paiement|heures?|minutes?|allergi\w*|prenom|mon nom|recu|facture|annul\w*)\b/.test(n)) return false;
  return (
    /\b(r?aj+out+\w*|j ai (juste )?oubli\w*|j avais oubli\w*|i forgot|add)\b/.test(n) ||
    /\b(completer?|modifier|changer) (ma|la) commande\b/.test(n) ||
    /^(encore|aussi) (un|une|des|du|de la|deux|trois|\d+)\b/.test(n) ||
    /\b(je (veux|voudrais?|prends|prendrais?|voulais)|mets|mettez|met|donne|donnez)( moi| nous)? (aussi|encore|en plus)\b/.test(n) ||
    /^((je (veux|voudrais?|prends|prendrais?|voulais)|mets|mettez|met|donne|donnez)( moi| nous)? )?(un|une|deux|trois|\d{1,2}) [a-z].{1,40} (en plus|aussi|encore|de plus)( (stp|svp|merci))?$/.test(n)
  );
}

export const demandeNouvelleCommande = (t: string | null | undefined) => /\b((nouvelle|autre|deuxieme|seconde) commande|(new|another|second) order)\b/.test(normaliser(t ?? ""));

// --- L'IA et l'état réel de la commande (test réel du 31/12 à 19:30) -----------
// « Je ne peux pas ajouter de nouveau plat à cette commande, je te recommande
// de faire une nouvelle commande » : jamais tant que le serveur ne l'a pas
// refusé (article épuisé ou absent du catalogue mis à part).
export function refuseAjout(reponse: string): boolean {
  const n = normaliser(reponse);
  if (/\b(rupture|epuise\w*|(plus|pas) disponible|indisponible|pas (au|dans le|sur le|a la|dans notre|dans mon) (menu|catalogue|carte))\b/.test(n)) return false;
  const change = "(r?ajout\\w*|modifi\\w*|complet(er|e) (ta|votre|cette|la)|chang\\w* (ta|votre|cette|la) commande)";
  const refus = "(ne (peux|peut|pouvons|pourrai|pourrais) (pas|plus)|n est (pas|plus) possible|impossible|(pas|plus) possible|trop tard|pas (la possibilite|en mesure))";
  return (
    new RegExp(`\\b${refus}\\b.{0,60}\\b${change}\\b`).test(n) ||
    new RegExp(`\\b${change}\\b.{0,60}\\b${refus}\\b`).test(n) ||
    /\b(faire|passer|creer|preparer|lancer|ouvrir|faut|faudra\w*) (une|1) (nouvelle|autre|deuxieme|seconde) commande\b/.test(n) ||
    /\b(can t|cannot|can not|unable to) (add|change|modify)\b|\b(place|make|create) (a new|another) order\b/.test(n)
  );
}
export const RELANCE_AJOUT = (outil: string) =>
  `Ta réponse dit qu'un ajout est impossible ou qu'il faut une nouvelle commande : c'est FAUX. La commande du client n'est ni payée ni acceptée, il peut encore y ajouter ce qu'il veut. S'il a nommé un article, appelle maintenant ${outil} avec sa référence : le serveur l'ajoute à cette commande. Si ce qu'il demande n'est pas proposé, dis seulement que tu ne l'as pas.`;
// État de la dernière commande, pour les consignes de l'IA.
export function etatPourIA(c: EtatCommande, numero: string, outil: string): string {
  if (etatReprise(c) === "ouverte") return `- Commande ${numero} : ni payée ni acceptée, donc AJOUT POSSIBLE. Le client veut un article de plus : appelle ${outil}, le serveur l'ajoute à cette commande. Ne dis jamais qu'un ajout est impossible, ni qu'il faut une nouvelle commande.`;
  return `- Commande ${numero} : déjà ${c.paiement_statut === "payee" ? "payée" : "prise en charge"}, elle ne se modifie plus. Pour un article de plus, propose une nouvelle commande.`;
}

// Ce que le client nomme, une fois la demande d'ajout retirée ; [] : il veut
// voir les articles.
export const motsAjoutes = motsHorsDemande;

const estOffert = (a: ArticlePanier) => a.prix_unitaire === 0 && / \(offert\)$/.test(a.nom);
export const articlesPayants = (articles: ArticlePanier[] | null | undefined) => (articles ?? []).filter((a) => !estOffert(a));

// Articles du panier qui n'étaient pas dans la commande.
export function seulementAjouts<A extends ArticlePanier>(panier: A[], commande: ArticlePanier[] | null | undefined): A[] {
  const reste = articlesPayants(commande).map((a) => ({ ...a }));
  return panier.flatMap((a) => {
    let quantite = a.quantite;
    for (const c of reste) {
      if (!c.quantite || !memeArticle(a, c)) continue;
      const pris = Math.min(quantite, c.quantite);
      quantite -= pris;
      c.quantite -= pris;
    }
    return quantite > 0 ? [{ ...a, quantite }] : [];
  });
}

// Lignes du panier reprises d'une commande.
export function panierDepuis(c: Commande, maintenant: Date) {
  const code = (c.remises ?? []).find((r) => r.type === "code")?.code ?? null;
  return {
    etablissement_id: c.etablissement_id,
    articles: articlesPayants(c.articles).map((a) => ({ ...a, id: a.id ?? idCourt() })),
    mode: c.mode,
    table_nom: c.table_nom,
    creneau: c.creneau && Date.parse(c.creneau) > maintenant.getTime() ? c.creneau : null,
    adresse: c.adresse ? { ...c.adresse, confirmee: c.adresse.latitude != null ? true : (c.adresse.confirmee ?? null) } : null,
    nom_client: c.nom_client,
    remarque: c.remarque,
    code_promo: code,
    vente_additionnelle: "aucune",
    etablissement_choisi: true,
    derniere_activite_le: maintenant.toISOString(),
    // Pas de « Tu as oublié quelque chose ? ».
    rappel_envoye_le: maintenant.toISOString(),
    updated_at: maintenant.toISOString(),
  };
}

// Rouvre le panier de la conversation avec la commande (panierId : panier vide
// déjà ouvert). null : panier non enregistré.
export async function rouvrirCommande(supabase: SupabaseClient, gestionnaireId: string, c: Commande, panierId: string | null, maintenant: Date): Promise<Record<string, unknown> | null> {
  const ligne = {
    ...panierDepuis(c, maintenant),
    gestionnaire_id: gestionnaireId,
    conversation_id: c.conversation_id,
    contact_id: c.contact_id,
    ...(c.metier === "commerce" ? { metier: "commerce" } : {}),
    statut: "actif",
    paiement: c.paiement_mode,
    commande_reprise_id: c.id,
    recap_empreinte: null,
    recap_le: null,
    validation_demandee: null,
    etape_attendue: null,
    etape_posee_le: null,
    nom_demande_le: maintenant.toISOString(),
  };
  const t = supabase.from("restaurant_paniers");
  const { data, error } = panierId ? await t.update(ligne).eq("id", panierId).eq("statut", "actif").select("*").maybeSingle() : await t.insert(ligne).select("*").single();
  if (error) console.error("[commandes] Commande non rouverte", { commande: c.id, code: error.code });
  return (data as Record<string, unknown> | null) ?? null;
}

// Commandes dont le client complète le panier en ce moment.
export async function commandesEnReprise(supabase: SupabaseClient, ids: string[], maintenant: Date): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await supabase
    .from("restaurant_paniers")
    .select("commande_reprise_id")
    .in("commande_reprise_id", ids)
    .eq("statut", "actif")
    .gte("derniere_activite_le", new Date(maintenant.getTime() - REPRISE_ACTIVE_MS).toISOString());
  return new Set(((data ?? []) as { commande_reprise_id: string }[]).map((l) => l.commande_reprise_id));
}

// --- Messages ----------------------------------------------------------------

type Ton = { tu: boolean; en?: boolean; mots: MotsMetier };
const boutique = (m: MotsMetier) => m.article !== "un plat";

export function texteRepriseOuverte(numero: string, nombre: number, { tu, en, mots }: Ton): string {
  if (en) return `Sure! 😊 Here is your order ${numero} again (${nombreEt(nombre, "item")}). Add what you like 👇`;
  const debut = `Bien sûr ! 😊 Je rouvre ${tu ? "ta" : "votre"} commande ${numero} (${nombreEt(nombre, mots.article.replace(/^un /, ""))}).`;
  // Boutique : l'invitation à choisir suit déjà.
  if (boutique(mots)) return debut;
  return `${debut} ${tu ? "Ajoute ce que tu veux" : "Ajoutez ce que vous voulez"} dans le menu 👇`;
}

function raisonFermee(statut: StatutCommande | null | undefined, paye: boolean, mots: MotsMetier, en?: boolean): string {
  if (statut === "en_livraison") return en ? "is already on its way" : "est déjà en route";
  if (statut === "prete") return en ? "is already ready" : "est déjà prête";
  if (statut === "nouvelle" && paye) return en ? "is already paid" : "est déjà payée";
  return en ? "is already being prepared" : boutique(mots) ? "est déjà confirmée" : "est déjà en préparation";
}

// Demande d'ajout à une commande qui ne se modifie plus.
export const QUESTION_NOUVELLE_COMMANDE = { tu: "Tu veux passer une nouvelle commande ?", vous: "Souhaitez-vous passer une nouvelle commande ?", en: "Would you like to place a new order?" };
export function texteAjoutImpossible(c: EtatCommande, numero: string, { tu, en, mots }: Ton): string {
  const r = raisonFermee(c.statut, c.paiement_statut === "payee", mots, en);
  if (en) return `Your order ${numero} ${r}, I can't change it anymore. ${QUESTION_NOUVELLE_COMMANDE.en}`;
  return `${tu ? "Ta" : "Votre"} commande ${numero} ${r}, je ne peux plus la modifier. ${tu ? QUESTION_NOUVELLE_COMMANDE.tu : QUESTION_NOUVELLE_COMMANDE.vous}`;
}

// Payée ou acceptée pendant que le client ajoutait des articles.
export function texteRepriseFermee(c: EtatCommande, numero: string, { tu, en, mots }: Ton): string {
  const r = raisonFermee(c.statut, c.paiement_statut === "payee", mots, en);
  if (en) return `Your order ${numero} ${r}, so I'm putting what you added in a new order.`;
  return tu ? `Ta commande ${numero} ${r} : je mets tes ajouts dans une nouvelle commande.` : `Votre commande ${numero} ${r} : je mets vos ajouts dans une nouvelle commande.`;
}

export function texteCommandeMiseAJour(numero: string, paiementObligatoire: boolean, { tu, en, mots }: Ton): string {
  if (en) return paiementObligatoire ? `Your order ${numero} is updated. I'll start it as soon as it is paid with this new link.` : `Your order ${numero} is updated.`;
  const debut = `${tu ? "Ta" : "Votre"} commande ${numero} est à jour.`;
  if (!paiementObligatoire) return `${debut} Je ${tu ? "te" : "vous"} confirme très vite.`;
  return `${debut} Je ${mots.lance} dès que ${tu ? "tu l'as payée" : "vous l'avez payée"} avec ce nouveau lien.`;
}
