// ============================================================================
// Module Commerce, étape C2 : règles et textes de la commande sur WhatsApp
// (sans dépendance serveur). Première personne, au tutoiement,
// jamais un mot de mécanique interne (stock réservé, équipe, tableau de
// bord). Aucun texte n'annonce un retour que rien ne garantit.
// ============================================================================

import { couper, formaterPrix, type Devise } from "@/lib/commandes/prix-commun";
import { adresseComplete, libelleHeureSuivi, LIMITES_COMMANDE, numeroCourt, type AdresseLivraison, type ArticlePanier, type Commande, type ModeCommande, type ModePaiement, type OptionChoisie } from "@/lib/restaurant/commandes-commun";
import { PHRASE_REMBOURSEMENT, type TypeMessageSuivi } from "@/lib/restaurant/suivi-messages-commun";
import { cleVariante, disponible, normaliser, prixVariante, type Produit, type Variante } from "./catalogue-commun";

// --- Réglages propres à la boutique --------------------------------------------

export type ReglagesCommerce = {
  // Délais annoncés au client, en texte libre (« 24 à 48 h »).
  delai_livraison: string | null;
  delai_retrait: string | null;
};
export const DELAI_ACCEPTATION_BOUTIQUE = 1440;
// Panier gardé 24 h (fenêtre de réponse WhatsApp).
export const EXPIRATION_PANIER_BOUTIQUE_MS = 24 * 3600_000;
export const DELAIS_ACCEPTATION: { minutes: number; libelle: string }[] = [
  { minutes: 30, libelle: "30 minutes" },
  { minutes: 60, libelle: "1 heure" },
  { minutes: 180, libelle: "3 heures" },
  { minutes: 360, libelle: "6 heures" },
  { minutes: 720, libelle: "12 heures" },
  { minutes: 1440, libelle: "24 heures" },
  { minutes: 2880, libelle: "48 heures" },
];
const LONGUEUR_DELAI = 40;

export function lireReglagesCommerce(v: unknown): ReglagesCommerce {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const texte = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim().slice(0, LONGUEUR_DELAI) : null);
  return { delai_livraison: texte(o.delai_livraison), delai_retrait: texte(o.delai_retrait) };
}

export type SaisieReglagesBoutique = {
  commandes_actives: boolean;
  modes: ModeCommande[];
  delai_acceptation_minutes: number;
  acceptation_auto_payees: boolean;
  channel_account_id: string | null;
  reglages_commerce: ReglagesCommerce;
};

export function validerReglagesBoutique(v: unknown): SaisieReglagesBoutique | string {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const modes = (["livraison", "a_emporter"] as const).filter((m) => Array.isArray(o.modes) && o.modes.includes(m));
  const actives = o.commandes_actives === true;
  const delai = Number(o.delai_acceptation_minutes);
  if (!DELAIS_ACCEPTATION.some((d) => d.minutes === delai)) return "Délai d'acceptation invalide.";
  const compte = typeof o.channel_account_id === "string" && o.channel_account_id ? o.channel_account_id : null;
  if (actives && !modes.length) return "Choisissez au moins la livraison ou le retrait en boutique.";
  if (actives && !compte) return "Choisissez le numéro WhatsApp sur lequel l'assistant prend les commandes de cette boutique.";
  const c = o.reglages_commerce && typeof o.reglages_commerce === "object" ? (o.reglages_commerce as Record<string, unknown>) : {};
  if ([c.delai_livraison, c.delai_retrait].some((x) => typeof x === "string" && x.trim().length > LONGUEUR_DELAI)) return `Délai annoncé : ${LONGUEUR_DELAI} caractères au plus.`;
  return { commandes_actives: actives, modes: [...modes], delai_acceptation_minutes: delai, channel_account_id: compte, acceptation_auto_payees: o.acceptation_auto_payees === true, reglages_commerce: lireReglagesCommerce(c) };
}

// « 23 h », « 45 min » : temps restant avant le refus automatique.
export function dureeCourte(minutes: number): string {
  return minutes >= 120 ? `${Math.round(minutes / 60)} h` : `${Math.max(1, Math.round(minutes))} min`;
}

// --- Produits et variantes -------------------------------------------------------

export const vendable = (p: Produit, v: Variante) => v.actif && (!p.suivi_stock || disponible(v) > 0);
export const variantesVendables = (p: Produit) => p.variantes.filter((v) => vendable(p, v));

// Valeurs encore disponibles de la caractéristique suivante, compte tenu de
// celles déjà choisies (choix = indices dans axe.valeurs).
export function valeursPossibles(p: Produit, choix: number[]): number[] {
  const axe = p.axes[choix.length];
  if (!axe) return [];
  const cles = choix.map((i, a) => cleVariante([p.axes[a].valeurs[i]]));
  const restantes = variantesVendables(p).filter((v) => cles.every((c, a) => cleVariante([v.valeurs[a]]) === c));
  return axe.valeurs.flatMap((val, i) => (restantes.some((v) => cleVariante([v.valeurs[choix.length]]) === cleVariante([val])) ? [i] : []));
}

// Complète les choix évidents (une seule valeur disponible).
export function completerChoix(p: Produit, choix: number[]): number[] {
  const r = [...choix];
  while (r.length < p.axes.length) {
    const possibles = valeursPossibles(p, r);
    if (possibles.length !== 1) break;
    r.push(possibles[0]);
  }
  return r;
}

export function varianteChoisie(p: Produit, choix: number[]): Variante | null {
  if (choix.length !== p.axes.length) return null;
  const cle = cleVariante(choix.map((i, a) => p.axes[a].valeurs[i]));
  return variantesVendables(p).find((v) => (p.axes.length ? cleVariante(v.valeurs) === cle : true)) ?? null;
}

// Choix gardé dans l'identifiant d'un bouton : les valeurs elles-mêmes, pas
// leur rang (un bouton d'un ancien message reste juste si l'ordre change).
export const idVariante = (p: Produit, choix: number[]) => `VARIANTE:${p.id}:${cleVariante(choix.map((i, a) => p.axes[a].valeurs[i]))}`;
export function choixDepuisId(p: Produit, cle: string): number[] | null {
  const choix = cle ? cle.split("|").map((c, a) => p.axes[a]?.valeurs.findIndex((v) => cleVariante([v]) === c) ?? -1) : [];
  return choix.includes(-1) ? null : choix;
}

// Valeurs écrites librement (« rouge en 42 », « la M ») : les
// caractéristiques reconnues, null pour les autres. Une valeur n'est retenue
// que si une seule valeur de la caractéristique correspond (la plus longue
// d'abord : « bleu marine » n'est pas « bleu »).
export function valeursCitees(p: Produit, texte: string): (number | null)[] {
  let n = ` ${normaliser(texte)} `;
  // « s'il te plaît », « l'autre », « m'envoyer » : ni S, ni L, ni M.
  const seules = ` ${normaliser(texte.replace(/(?<![\p{L}\d])[a-z]['’]/giu, " ")).replace(/\bs il (te|vous) plait\b/g, " ")} `;
  return p.axes.map((axe) => {
    const trouvees = axe.valeurs
      .map((v, i) => ({ i, n: normaliser(v) }))
      .filter((x) => x.n)
      .sort((a, b) => b.n.length - a.n.length)
      .filter((x) => {
        if (!n.includes(` ${x.n} `) || (x.n.length === 1 && !seules.includes(` ${x.n} `))) return false;
        n = n.replaceAll(` ${x.n} `, "  ");
        return true;
      });
    return trouvees.length === 1 ? trouvees[0].i : null;
  });
}

// --- Présentation d'un article ---------------------------------------------------

// Description de quelques mots sans ponctuation (« slim ») : elle complète le
// nom (« Manteau slim ») ; plus longue, elle s'affiche en dessous.
export function presentation(p: Pick<Produit, "nom" | "description">): { titre: string; description: string | null } {
  const d = p.description?.trim() || null;
  const courte = !!d && d.length <= 24 && d.split(/\s+/).length <= 3 && !/[.,;:!?()\n]/.test(d);
  if (!courte) return { titre: p.nom, description: d };
  return { titre: ` ${normaliser(p.nom)} `.includes(` ${normaliser(d)} `) ? p.nom : `${p.nom} ${d}`, description: null };
}

export function questionAxe(nom: string): string {
  const n = nom.trim().toLowerCase();
  if (/^(taille|pointure|couleur|matière|matiere|longueur|largeur|capacité|capacite|version|finition|coupe|forme|contenance|senteur)$/.test(n)) return `Quelle ${n} veux-tu ?`;
  if (/^(modèle|modele|format|parfum|motif|style|poids|coloris)$/.test(n)) return `Quel ${n} veux-tu ?`;
  return `Quel choix veux-tu pour « ${nom.trim()} » ?`;
}

// « Bienvenue chez Awa Mode ! » (nom déjà écrit « Chez Awa Mode » compris).
export const bienvenue = (boutique: string) => `Bienvenue chez ${boutique.trim().replace(/^chez\s+/i, "")} !`;

// Invitation unique devant les articles (jamais le mot « menu »).
// Pause des commandes : « Je reprends les commandes à 14 h 30. » ; au-delà d'une
// journée (« jusqu'à la reprise »), aucune heure n'est annoncée.
export function messagePauseBoutique(fin: Date, maintenant: Date, fuseau: string): string {
  const debut = "Je ne prends pas de commande pour le moment 🙏";
  if (fin.getTime() - maintenant.getTime() > 24 * 3600_000) return `${debut} Écris-moi un peu plus tard.`;
  const heure = libelleHeureSuivi(fin, maintenant, fuseau).replace(/(\d{1,2}):(\d{2})/, (_, h, m) => `${Number(h)} h${m === "00" ? "" : ` ${m}`}`);
  return `${debut} Je reprends les commandes à ${heure}.`;
}

export const INVITATION_ARTICLES = "Découvre nos articles ci-dessous, ou écris-moi ce que tu cherches 👇";

// « Disponible en beige, taille 34. » : la couleur d'abord et sans son nom.
export function phraseDisponible(axes: { nom: string }[], valeurs: string[]): string {
  const couleur = (i: number) => /^(couleur|coloris|teinte)s?$/.test(normaliser(axes[i].nom));
  const rangs = axes.map((_, i) => i).filter((i) => valeurs[i]?.trim());
  if (!rangs.length) return "";
  const dites = [...rangs.filter(couleur), ...rangs.filter((i) => !couleur(i))].map((i) => (couleur(i) ? valeurs[i].charAt(0).toLowerCase() + valeurs[i].slice(1) : `${axes[i].nom.toLowerCase()} ${valeurs[i]}`));
  return `Disponible en ${dites.join(", ")}.`;
}

// --- Panier -----------------------------------------------------------------------

// Prix, nom et disponibilité relus en base : un article épuisé est retiré,
// une quantité trop grande est ramenée à ce qui reste ; avis = à dire au client.
export function actualiserArticles(articles: ArticlePanier[], produits: Map<string, Produit>, jour: string, devise: Devise): { articles: ArticleBoutique[]; avis: string[] } {
  const avis: string[] = [];
  const restants = articles.filter(estArticleBoutique).flatMap((a) => {
    const produit = produits.get(a.ref_id);
    const v = produit?.statut === "en_vente" ? produit.variantes.find((x) => x.id === a.variante_id && vendable(produit, x)) : undefined;
    if (!produit || !v) {
      avis.push(`Je n'ai plus de ${libelleArticle(a)}, je l'ai retiré de ton panier.`);
      return [];
    }
    const max = produit.suivi_stock ? disponible(v) : LIMITES_COMMANDE.quantite;
    if (a.quantite > max) avis.push(`Il ne me reste que ${max} × ${libelleArticle(a)}, j'ai ajusté ton panier.`);
    return [articlePour(produit, v, Math.min(a.quantite, max), jour, devise, a.id)];
  });
  return { articles: restants, avis };
}

// Article du panier pour une variante. Le prix est toujours relu en base.
export type ArticleBoutique = ArticlePanier & { variante_id: string; sku: string | null };
export function articlePour(p: Produit, v: Variante, quantite: number, jour: string, devise: Devise, id: string): ArticleBoutique {
  const options: OptionChoisie[] = p.axes.map((a, i) => ({ groupe: a.nom, nom: v.valeurs[i] ?? "", prix: 0 }));
  return { id, type: "produit", ref_id: p.id, nom: p.nom, quantite, prix_unitaire: prixVariante(p, v, jour, devise).prix, options, choix: [], remarque: null, variante_id: v.id, sku: v.sku };
}
export const estArticleBoutique = (a: ArticlePanier): a is ArticleBoutique => typeof (a as Partial<ArticleBoutique>).variante_id === "string";

export const libelleArticle = (a: Pick<ArticlePanier, "nom" | "options">) => {
  const o = a.options.map((x) => x.nom).filter(Boolean).join(", ");
  return o ? `${a.nom} (${o})` : a.nom;
};
export const ligneBoutique = (a: ArticlePanier, devise: Devise) => `• ${a.quantite} × ${libelleArticle(a)} : ${formaterPrix(a.prix_unitaire * a.quantite, devise)}`;

// « Robe Awa » → 24 caractères au plus pour une ligne de liste.
export const titreLigne = (t: string) => couper(t, 24);

// --- Intention du client -----------------------------------------------------------

// Le client veut commander, sans dire quoi (« Je voudrai commander », « je
// veu comander svp », « on peut passer une nouvelle commande ? »).
const POLITESSES = /\b(bonjour|bonsoir|salut|salam|hello|coucou|bjr|slt|alors|ok|oui|merci|stp|svp|s il (te|vous) plait|maintenant|encore|a nouveau|de nouveau|une autre fois|aujourd hui|en ligne|ici|chez (toi|vous)|quelque chose|autre chose|un truc|des articles|un article|un autre article|d autres articles)\b/g;
const COMMANDER = "(?:re ?)?(?:com+[ae]nd(?:er|e|ez|ee|é)|acheter|achete)";
export function intentionCommander(t: string | null | undefined): boolean {
  const n = normaliser(t ?? "").replace(POLITESSES, " ").replace(/\s+/g, " ").trim();
  if (!n || n.length > 90) return false;
  if (new RegExp(`^(?:(?:je|j|on|moi) )?(?:(?:peux|peut|pourrais|pourrai|puis je|voudrai\\w*|voudrez|voulais|voulai|veux|veut|veu|vx|souhait\\w*|aimerai\\w*|vais|viens|aurais aime) )?(?:bien )?${COMMANDER}$`).test(n)) return true;
  if (new RegExp(`^(?:comment|est ce que|c est possible de|possible de)\\b.{0,25}\\b${COMMANDER}$`).test(n)) return true;
  return /^(.{0,30}\b)?(passer|passe|faire|fais|refaire|lancer|prendre)( (une|ma|la|d))?( (nouvelle|autre|petite))? com+[ae]nde$/.test(n) || /^((une|la) )?((nouvelle|autre|petite) )?com+[ae]nde$/.test(n);
}

export function demandeCatalogue(t: string | null | undefined): boolean {
  const n = normaliser(t ?? "");
  if (!n || n.length > 90) return false;
  // « Où en est ma commande », « ma commande n'est pas arrivée » : jamais.
  if (/\bma commande\b/.test(n) && !/\b(passer|faire) ma commande\b/.test(n)) return false;
  return (
    intentionCommander(t) ||
    /\b(je (veux|voudrais|souhaite|souhaiterais|aimerais) (commander|acheter)|passer (une |ma )?commande|faire (une |ma )?commande|j aimerais (commander|acheter))$/.test(n) ||
    /\b(voir|montre|montrez|envoie|envoyez)\b.*\b(catalogue|produits|articles|collection|boutique|nouveautes|menu)\b/.test(n) ||
    /^(le |votre |ton )?(catalogue|produits|articles|collection|boutique|menu)$/.test(n) ||
    /\b(vous vendez quoi|tu vends quoi|vous avez quoi|t as quoi|qu est ce que (vous|tu) (avez|as|vendez|vends|proposez|proposes))\b/.test(n)
  );
}

export function demandePanier(t: string | null | undefined): boolean {
  return /^(voir |montre moi |c est quoi )?(mon|le) panier$/.test(normaliser(t ?? ""));
}
export function demandeValidation(t: string | null | undefined): boolean {
  return /^(je (valide|commande)|valider|valide|c est tout|c est bon|terminer|terminer ma commande|passer la commande|je prends|ok (je )?commande|non( merci)? c est tout|c est tout merci)$/.test(normaliser(t ?? ""));
}

// --- Récapitulatif et confirmation ------------------------------------------------

const libellePaiementBoutique = (p: ModePaiement, mode: ModeCommande) =>
  p === "en_ligne" ? "Paiement en ligne" : p === "lien" ? "Paiement par lien ou numéro" : p === "livraison" ? "Paiement à la livraison" : mode === "a_emporter" ? "Paiement en boutique au retrait" : "Paiement sur place";

export function recapitulatifBoutique(r: {
  articles: ArticlePanier[];
  devise: Devise;
  mode: ModeCommande;
  adresse: AdresseLivraison | null;
  adresseBoutique: string | null;
  frais: number;
  sousTotal: number;
  total: number;
  paiement: ModePaiement;
  lienTexte: string | null;
  delai: string | null;
  nom: string | null;
}): string {
  const prix = (n: number) => formaterPrix(n, r.devise);
  return [
    "*Ta commande*",
    ...r.articles.map((a) => ligneBoutique(a, r.devise)),
    "",
    r.mode === "livraison" ? `📍 Livraison : ${adresseComplete(r.adresse)}` : `🛍️ Retrait en boutique${r.adresseBoutique ? ` : ${r.adresseBoutique}` : ""}`,
    ...(r.delai ? [`🕒 Délai : ${r.delai}`] : []),
    ...(r.mode === "livraison" ? [`🚚 ${r.frais > 0 ? `Frais de livraison : ${prix(r.frais)}` : "Livraison offerte"}`] : []),
    `💳 ${libellePaiementBoutique(r.paiement, r.mode)}${r.paiement === "lien" && r.lienTexte ? ` : ${r.lienTexte}` : ""}`,
    ...(r.nom ? [`👤 ${r.nom}`] : []),
    "",
    `*Total : ${prix(r.total)}*`,
  ].join("\n");
}

// --- Messages de suivi --------------------------------------------------------------

type SuiviBoutique = Pick<Commande, "numero" | "mode" | "total" | "devise" | "paiement_mode" | "paiement_statut" | "motif_refus_type" | "motif_refus_produit" | "remboursement" | "refus_automatique" | "livreur_nom" | "livreur_telephone" | "delai_annonce">;

const prenomOu = (p: string | null | undefined) => (p ? ` ${p}` : "");

// Montant que le client règle à la remise (livreur ou boutique), null s'il a
// déjà payé ou s'il paie autrement.
export function aReglerALaRemise(c: Pick<SuiviBoutique, "paiement_mode" | "paiement_statut" | "total" | "devise">): string | null {
  return c.paiement_statut === "a_payer" && (c.paiement_mode === "livraison" || c.paiement_mode === "sur_place") ? formaterPrix(c.total, c.devise) : null;
}

export function messageSuiviBoutique(type: TypeMessageSuivi, c: SuiviBoutique, o: { prenom?: string | null; adresseBoutique?: string | null } = {}): string {
  const n = numeroCourt(c.numero);
  const reste = aReglerALaRemise(c);
  const rembourse = c.paiement_statut === "a_rembourser" || (c.paiement_statut === "remboursee" && !!c.remboursement?.automatique) ? ` ${PHRASE_REMBOURSEMENT}` : "";
  switch (type) {
    case "acceptee": {
      const delai = c.delai_annonce?.trim();
      return `Bonne nouvelle${prenomOu(o.prenom)}, ta commande ${n} est confirmée ! 🎉${delai ? ` ${c.mode === "livraison" ? "Livraison" : "Retrait"} : ${delai}.` : ""}`;
    }
    case "prete":
      return `Ta commande ${n} est prête, tu peux venir la récupérer 🛍️${o.adresseBoutique ? `\n📍 ${o.adresseBoutique}` : ""}${reste ? `\nPrévois ${reste} à régler sur place.` : ""}`;
    case "en_livraison": {
      const livreur = [c.livreur_nom?.trim(), c.livreur_telephone?.trim()].filter(Boolean).join(", ");
      return `Ta commande ${n} est en route 🛵${livreur ? ` C'est ${livreur} qui te l'apporte.` : ""}${reste ? ` Prévois ${reste} à régler à la livraison.` : ""}`;
    }
    case "livree":
      return `Ta commande ${n} est livrée. Merci${prenomOu(o.prenom)} et à bientôt ! 😊`;
    case "refusee":
      if (c.refus_automatique) return `Désolé${prenomOu(o.prenom)}, je n'ai pas pu confirmer ta commande ${n} à temps 😔${rembourse}`;
      if (c.motif_refus_type === "affluence") return `Désolé${prenomOu(o.prenom)}, j'ai trop de commandes en ce moment et je ne peux pas préparer la tienne (${n}) 😔${rembourse}`;
      if (c.motif_refus_type === "fermeture") return `Désolé${prenomOu(o.prenom)}, la boutique est fermée en ce moment, je ne peux donc pas préparer ta commande ${n} 😔${rembourse}`;
      if (c.motif_refus_type === "rupture" && c.motif_refus_produit) return `Désolé${prenomOu(o.prenom)}, je n'ai plus de ${c.motif_refus_produit} 😔 Je ne peux donc pas préparer ta commande ${n}.${rembourse} Tu veux choisir autre chose ?`;
      return `Désolé${prenomOu(o.prenom)}, je ne peux pas prendre ta commande ${n} cette fois-ci 😔${rembourse}`;
    default:
      return `J'ai annulé ta commande ${n}.${rembourse}`;
  }
}

// Commande enregistrée. En ligne : le bouton « Payer » suit.
export function messageEnregistree(numero: string, enLigne: { minutes: number } | null, lienTexte: string | null, total: string): string {
  if (enLigne) return `C'est noté ! Il ne reste que le paiement de ta commande ${numero}. Je te la garde ${enLigne.minutes} minutes 👇`;
  return `C'est noté, ta commande ${numero} est bien enregistrée ! 🙌${lienTexte ? ` Tu peux régler ${total} ici : ${lienTexte}.` : ""} Je te confirme tout ça ici.`;
}
export const messagePaiementRecuBoutique = (montant: string, numero: string) => `Paiement de ${montant} reçu, merci ! Je prépare la suite de ta commande ${numero} et je te confirme tout ça ici.`;
export const messagePaiementExpireBoutique = (numero: string) => `Je n'ai pas reçu le paiement de ta commande ${numero}, alors je l'ai annulée. Rien ne t'a été débité. Écris-moi si tu la veux toujours.`;
export const messageRelancePaiementBoutique = (numero: string, montant: string, jusqua: string | null) => `Il ne manque que le paiement de ta commande ${numero} (${montant}) pour que je la prépare 😊 Touche « Payer » ci-dessous${jusqua ? `, c'est possible jusqu'à ${jusqua}` : ""}.`;
export const texteLienBoutique = (url: string, montant: string) => `Pour payer ${montant} : ${url}`;

// Où en est la commande (« où en est ma commande ? », « merci »).
export function etatCommandeBoutique(c: SuiviBoutique & Pick<Commande, "statut">, adresseBoutique: string | null): string {
  const n = numeroCourt(c.numero);
  switch (c.statut) {
    case "attente_paiement":
      return `Ta commande ${n} attend juste ton paiement, avec le bouton envoyé plus haut.`;
    case "nouvelle":
      return `J'ai bien ta commande ${n}, je te confirme tout ça ici.`;
    case "acceptee":
    case "en_preparation":
      return `Ta commande ${n} est confirmée, je la prépare.${c.delai_annonce ? ` ${c.mode === "livraison" ? "Livraison" : "Retrait"} : ${c.delai_annonce}.` : ""}`;
    case "prete":
      return c.mode === "livraison" ? `Ta commande ${n} est prête à partir en livraison.` : messageSuiviBoutique("prete", c, { adresseBoutique });
    case "en_livraison":
      return messageSuiviBoutique("en_livraison", c);
    case "terminee":
      return c.mode === "livraison" ? `Ta commande ${n} a été livrée.` : `Ta commande ${n} a été récupérée.`;
    case "refusee":
      return `Je n'ai pas pu prendre ta commande ${n}.`;
    default:
      return `Ta commande ${n} est annulée.`;
  }
}

// Quantités manquantes au moment de confirmer.
export function messageStockInsuffisant(manquants: { nom: string; disponible: number }[]): string {
  const lignes = manquants.map((m) => (m.disponible > 0 ? `il ne me reste que ${m.disponible} × ${m.nom}` : `je n'ai plus de ${m.nom}`));
  return `Désolé, ${lignes.join(" et ")} 😔`;
}

// --- Modèles WhatsApp hors de la fenêtre de 24 h --------------------------------------

export type CleModeleBoutique = "confirmee" | "refusee" | "refusee_rembourse" | "prete" | "en_route" | "livree";
export const MODELES_BOUTIQUE: Record<CleModeleBoutique, { corps: string; exemples: Record<string, string> }> = {
  confirmee: { corps: "Bonne nouvelle, ta commande {{numero}} est confirmée ! Merci pour ta confiance.", exemples: { numero: "#012" } },
  refusee: { corps: "Désolé, je ne peux pas prendre ta commande {{numero}} cette fois-ci. Écris-moi si tu veux choisir autre chose.", exemples: { numero: "#012" } },
  refusee_rembourse: { corps: "Désolé, je ne peux pas prendre ta commande {{numero}} cette fois-ci. Le remboursement est en cours.", exemples: { numero: "#012" } },
  prete: { corps: "Ta commande {{numero}} est prête, tu peux venir la récupérer en boutique.", exemples: { numero: "#012" } },
  en_route: { corps: "Ta commande {{numero}} est en route, elle arrive bientôt chez toi.", exemples: { numero: "#012" } },
  livree: { corps: "Ta commande {{numero}} est livrée. Merci et à bientôt !", exemples: { numero: "#012" } },
};
export const nomModeleBoutique = (c: CleModeleBoutique) => `boutique_commande_${c}`;

export function modelesSuiviBoutique(type: TypeMessageSuivi, c: { paiement_statut?: string | null }): string[] {
  const cle: CleModeleBoutique | null =
    type === "acceptee" ? "confirmee" : type === "prete" ? "prete" : type === "en_livraison" ? "en_route" : type === "livree" ? "livree" : type === "refusee" ? (c.paiement_statut === "a_rembourser" || c.paiement_statut === "remboursee" ? "refusee_rembourse" : "refusee") : null;
  return cle ? [nomModeleBoutique(cle)] : [];
}
