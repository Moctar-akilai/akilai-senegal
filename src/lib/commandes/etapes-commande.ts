import {
  instantSuivi,
  libelleCreneau,
  libelleMode,
  libellePaiement,
  ligneArticle,
  normaliser,
  numeroCourt,
  regrouperArticles,
  type ArticlePanier,
  type Langue,
  type ModeCommande,
  type ModePaiement,
  type Panier,
  type StatutCommande,
} from "@/lib/restaurant/commandes-commun";
import { texteMessageSuivi, type MessagesSuiviPerso } from "@/lib/restaurant/suivi-messages-commun";
import { appliquerChoixAdresse, evaluerAdresse, reponseModeLibre, reponseOui, ressembleAdresse, type ContexteEtapeAdresse, type ReponseMode } from "./etape-adresse";
import type { Interactif } from "./interactifs";
import { MOTS_METIER, type MotsMetier } from "./mots-metier";
import { couper, formaterPrix, type Devise } from "./prix-commun";

// ============================================================================
// Étapes d'une commande WhatsApp, UNIQUES pour tous les métiers (Restaurant,
// Commerce…) : livraison ou retrait, panier, paiement, nom, confirmation,
// messages après la confirmation, état de la commande. L'adresse est dans
// etape-adresse.ts, le récapitulatif dans texteRecapitulatif, le suivi dans
// texteMessageSuivi. Aucun métier n'en écrit sa version : seuls les mots
// changent (mots-metier.ts).
// ============================================================================

export type ContexteEtapes = ContexteEtapeAdresse & {
  // Mode de la commande précédente du client (null : aucune).
  dernierMode: ModeCommande | null;
};
export type QuestionCommande<E extends string> = { etape: E; texte: string; rappel: string; explication: string; interactif: Interactif | null; localisation: null };

const ton = (tu: boolean, langue: Langue) => (formeTu: string, formeVous: string, formeEn: string) => (langue === "en" ? formeEn : tu ? formeTu : formeVous);
export function listeOu(mots: string[], langue: Langue) {
  if (mots.length <= 1) return mots[0] ?? "";
  return `${mots.slice(0, -1).join(", ")} ${langue === "en" ? "or" : "ou"} ${mots[mots.length - 1]}`;
}
const boutons = (liste: { id: string; titre: string }[], permis: boolean): Interactif | null => (permis && liste.length ? { type: "boutons", boutons: liste.slice(0, 3) } : null);
const titreMode = (m: ModeCommande, retrait: string) => (m === "a_emporter" ? retrait : libelleMode(m));

// --- Livraison ou retrait ------------------------------------------------------------

// « Tu veux te faire livrer ou passer récupérer ? » selon les modes de
// l'établissement.
export function questionMode(modes: readonly ModeCommande[], tu: boolean, langue: Langue): string {
  if (langue === "en") {
    const en: Record<ModeCommande, string> = { livraison: "delivery", a_emporter: "pick-up", sur_place: "dine in" };
    return `Would you like ${listeOu(modes.map((m) => en[m]), langue)}?`;
  }
  const verbes: Record<ModeCommande, string> = { livraison: tu ? "te faire livrer" : "être livré", a_emporter: "passer récupérer", sur_place: "manger sur place" };
  return `${tu ? "Tu veux" : "Souhaitez-vous"} ${listeOu(modes.map((m) => verbes[m]), langue)} ?`;
}

// Adresse de livraison habituelle (mémoire client) proposée au début de la
// commande : livraison proposée, dernière commande livrée (ou aucune) et
// adresse toujours desservie.
export function adresseHabituelleProposee(c: ContexteEtapes): string | null {
  const h = c.memoire.adresse;
  if (!h?.texte || !c.modes.includes("livraison") || c.panier.adresse_habituelle_refusee) return null;
  if (c.dernierMode && c.dernierMode !== "livraison") return null;
  const essai = JSON.parse(JSON.stringify(c.panier)) as ContexteEtapes["panier"];
  appliquerChoixAdresse("ADRESSE_HABITUELLE", essai, c.modes, c.memoire);
  return evaluerAdresse({ ...c, panier: essai }).manque ? null : h.texte;
}

// null : le mode est déjà choisi.
export function questionEtapeMode(c: ContexteEtapes, langue: Langue = "fr"): QuestionCommande<"mode"> | null {
  if (c.panier.mode) return null;
  const T = ton(c.tutoiement, langue);
  const en = langue === "en";
  // Ordre fixe : livraison, à emporter, sur place.
  const modes = (["livraison", "a_emporter", "sur_place"] as ModeCommande[]).filter((m) => c.modes.includes(m));
  const titre = (m: ModeCommande) => titreMode(m, c.mots.retrait);
  // Client déjà livré (adresse de la mémoire, desservie) : « Je te livre
  // au 6 rue de la Pomme comme d'habitude, ou tu passes la récupérer ? ».
  const habituelle = adresseHabituelleProposee(c);
  if (habituelle) {
    const au = /^\d/.test(habituelle) ? `au ${habituelle}` : `à l'adresse ${habituelle}`;
    const autres = modes.filter((m) => m !== "livraison");
    const liste = autres.length
      ? [{ id: "ADRESSE_HABITUELLE", titre: en ? "Delivery" : "Livraison" }, ...autres.map((m) => ({ id: `MODE:${m}`, titre: titre(m) }))]
      : [{ id: "ADRESSE_HABITUELLE", titre: en ? "Yes" : "Oui" }, { id: "ADRESSE_AUTRE", titre: en ? "Other address" : "Autre adresse" }];
    const ouRetrait = c.modes.includes("a_emporter");
    return {
      etape: "mode",
      texte: T(`Je te livre ${au} comme d'habitude${ouRetrait ? ", ou tu passes la récupérer" : ""} ?`, `Je vous livre ${au} comme d'habitude${ouRetrait ? ", ou vous passez la récupérer" : ""} ?`, `Shall I deliver to ${habituelle} as usual${ouRetrait ? ", or will you pick it up" : ""}?`),
      rappel: T(`Il me manque juste ça : je te livre ${au}${ouRetrait ? ", ou tu passes la récupérer" : ""} ?`, `Il me manque juste ça : je vous livre ${au}${ouRetrait ? ", ou vous passez la récupérer" : ""} ?`, `I just need to know: delivery to ${habituelle}${ouRetrait ? ", or pick-up" : ""}?`),
      explication: T(
        `Touche « Livraison » pour être livré ${au}${ouRetrait ? `, ou « ${c.mots.retrait} » pour passer la récupérer` : ""}. Pour une autre adresse, écris-la moi simplement.`,
        `Touchez « Livraison » pour être livré ${au}${ouRetrait ? `, ou « ${c.mots.retrait} » pour passer la récupérer` : ""}. Pour une autre adresse, écrivez-la moi simplement.`,
        `Tap "Delivery" to be delivered to ${habituelle}${ouRetrait ? ', or "Pick up" to collect it' : ""}. For another address, just type it.`
      ),
      interactif: boutons(liste, c.interactifs),
      localisation: null,
    };
  }
  const question = questionMode(modes, c.tutoiement, langue);
  const noms = listeOu(modes.map((m) => titre(m).toLowerCase()), langue);
  const suite = `Il me manque juste ça : ${question.charAt(0).toLowerCase()}${question.slice(1)}`;
  return {
    etape: "mode",
    texte: question,
    rappel: T(suite, suite, `I just need to know: ${noms}?`),
    explication: T(`Dis-moi comment tu veux récupérer ta commande : touche un des boutons ci-dessous (${noms}).`, `Dites-moi comment vous souhaitez récupérer votre commande : touchez un des boutons ci-dessous (${noms}).`, `Tell me how you want to get your order: tap one of the buttons below (${noms}).`),
    interactif: boutons(modes.map((m) => ({ id: `MODE:${m}`, titre: titre(m) })), c.interactifs),
    localisation: null,
  };
}

// Le dernier message envoyé posait la question du mode (écrite par le
// serveur ou imitée par l'IA) : la réponse libre est lue comme telle.
export function questionModePosee(texte: string | null | undefined): boolean {
  if (!texte) return false;
  const n = normaliser(texte);
  return /\b(livre|livrer)\b.*\b(recuperer|emporter|sur place)\b/.test(n) || /\bcomme d habitude\b.*\b(recuperer|emporter)\b/.test(n) || /\bte faire livrer\b|\betre livre\b/.test(n);
}

export const modeDepuisTexte = (t: string): ModeCommande | null => {
  const n = normaliser(t);
  if (/\b(livr\w*|domicile|chez moi|delivery|deliver)\b/.test(n)) return "livraison";
  if (/\b(emporter|a emporter|retrait|recuperer|chercher|je passe|take ?away|pick ?up|collect)\b/.test(n)) return "a_emporter";
  if (/\b(sur place|ici|au restaurant|dine in|eat in|on site)\b/.test(n)) return "sur_place";
  return null;
};

// Réponse libre à la question du mode. `preciser` enregistre le mode et
// l'adresse ; `classer` : secours de l'IA, une requête courte.
// habituelle : l'adresse proposée est retenue ; mode : mode enregistré ;
// adresse : la suite est la question de l'adresse ; ia : l'IA répond.
export async function repondreEtapeMode(
  c: ContexteEtapes,
  msg: string,
  hors: boolean,
  o: {
    preciser: (args: { mode: ModeCommande; adresse?: string }) => Promise<unknown>;
    classer?: (question: string, message: string) => Promise<ReponseMode | null>;
    langue?: Langue;
    // Commande sur place impossible : l'autre mode est demandé.
    surPlaceFerme?: boolean;
  }
): Promise<"habituelle" | "mode" | "adresse" | "rappel" | "ia"> {
  const p = c.panier;
  const modes = c.modes;
  const mode = modeDepuisTexte(msg);
  const surPlaceFerme = !!o.surPlaceFerme;
  const adresseDe = (t: string) => t.slice(Math.max(0, t.search(/\d/))).trim();
  // Adresse habituelle proposée : « livraison » ou « oui » la retient ;
  // une autre adresse écrite remplace l'adresse habituelle.
  if (!surPlaceFerme && modes.includes("livraison")) {
    const habituelle = adresseHabituelleProposee(c);
    if (ressembleAdresse(msg) && (!mode || mode === "livraison")) {
      p.adresse_habituelle_refusee = true;
      p.adresse = null;
      await o.preciser({ mode: "livraison", adresse: adresseDe(msg) });
      return "adresse";
    }
    const libre = reponseModeLibre(msg, !!habituelle);
    if (habituelle && (mode === "livraison" || (!mode && reponseOui(msg)) || libre === "livraison_habituelle")) return "habituelle";
  }
  const libre = reponseModeLibre(msg, !surPlaceFerme && !!adresseHabituelleProposee(c));
  if (!mode && (libre === "a_emporter" || libre === "sur_place") && modes.includes(libre)) {
    await o.preciser({ mode: libre });
    if (p.mode === libre) return "mode";
  }
  // Règles insuffisantes : l'IA classe la réponse (une seule requête
  // courte), jamais pour une question ou un message sans rapport.
  if (!mode && !libre && !hors && !surPlaceFerme && msg.length <= 160 && o.classer) {
    const question = questionEtapeMode({ ...c, panier: { ...p, mode: null } }, o.langue)!.texte;
    const choix = await o.classer(question, msg).catch(() => null);
    if (choix === "livraison_habituelle" && adresseHabituelleProposee(c)) return "habituelle";
    if ((choix === "a_emporter" || choix === "sur_place" || choix === "livraison") && modes.includes(choix)) {
      await o.preciser({ mode: choix });
      if (p.mode === choix) return "mode";
    }
    if (choix === "autre_adresse" && modes.includes("livraison")) {
      p.adresse_habituelle_refusee = true;
      p.adresse = null;
      await o.preciser({ mode: "livraison" });
      return "adresse";
    }
  }
  if (mode && modes.includes(mode) && !(surPlaceFerme && mode === "sur_place")) {
    // « Livré au 6 rue de la Pomme 31000 Toulouse » : mode et adresse
    // enregistrés ensemble.
    const adresse = mode === "livraison" && ressembleAdresse(msg) ? adresseDe(msg) : "";
    await o.preciser(adresse ? { mode, adresse } : { mode });
    if (p.mode === mode) return adresse ? "adresse" : "mode";
  }
  return hors ? "ia" : "rappel";
}

// --- Panier --------------------------------------------------------------------------------

export const BOUTONS: Record<Langue, Record<string, string>> = {
  fr: { ajouter: "Ajouter", autre: "Ajouter autre chose", panier: "Voir le panier", valider: "Valider la commande", menu: "Voir le menu", confirmer: "Je confirme", modifier: "Modifier", plats: "Voir les plats", categories: "Voir le menu" },
  en: { ajouter: "Add", autre: "Add something else", panier: "View cart", valider: "Place order", menu: "See the menu", confirmer: "I confirm", modifier: "Change", plats: "See dishes", categories: "See the menu" },
};

// Boutons envoyés après chaque ajout ou changement du panier : les listes
// WhatsApp ne permettent qu'un choix à la fois.
export function boutonsApresAjout(langue: Langue): Interactif {
  const b = BOUTONS[langue];
  return { type: "boutons", boutons: [{ id: "MENU", titre: b.autre }, { id: "PANIER", titre: b.panier }, { id: "VALIDER", titre: b.valider }] };
}
// Pendant une pause « jusqu'à la reprise ».
export const sansValider = (i: Interactif | null): Interactif | null => (i?.type === "boutons" ? { ...i, boutons: i.boutons.filter((b) => b.id !== "VALIDER") } : i);

// « Sac : c'est ajouté à ton panier. Tu veux autre chose ? »
export function texteAjout(nom: string, tu: boolean, langue: Langue, pause: string | null = null): string {
  const ajout = langue === "en" ? `${nom} added to your cart.` : `${nom} : c'est ajouté à ${tu ? "ton" : "votre"} panier.`;
  return `${ajout} ${pause ?? (langue === "en" ? "Anything else?" : tu ? "Tu veux autre chose ?" : "Souhaitez-vous autre chose ?")}`;
}

export function textePanier(articles: ArticlePanier[], sousTotal: string, devise: Devise, tu: boolean, langue: Langue, pause: string | null = null): string {
  const en = langue === "en";
  return `${en ? "Your cart" : tu ? "Ton panier" : "Votre panier"} :\n${articles.map((a) => `• ${ligneArticle(a, devise)}`).join("\n")}\n${en ? "Subtotal" : "Sous-total"} : ${sousTotal}${pause ? `\n\n${pause}` : ""}`;
}

// « 2 Burger Royal et 1 Tiramisu ».
export function resumePanier(articles: ArticlePanier[], langue: Langue): string {
  const lignes = regrouperArticles(articles).map((a) => `${a.quantite} ${a.nom}`);
  return lignes.length <= 1 ? (lignes[0] ?? "") : `${lignes.slice(0, -1).join(", ")} ${langue === "en" ? "and" : "et"} ${lignes[lignes.length - 1]}`;
}

// Bouton « Modifier » ou « non » au récapitulatif.
export const texteModifier = (tu: boolean, langue: Langue, mots: MotsMetier = MOTS_METIER.restaurant): string =>
  ton(tu, langue)(
    `Qu'est-ce que tu veux modifier ? Tu peux ajouter ou retirer ${mots.article}, ${mots.changer}.`,
    `Que souhaitez-vous modifier ? Vous pouvez ajouter ou retirer ${mots.article}, ${mots.changer}.`,
    "What would you like to change? You can add or remove a dish, or change the mode, address or time."
  );
export const boutonsModifier = (langue: Langue, mots: MotsMetier = MOTS_METIER.restaurant): Interactif => ({
  type: "boutons",
  boutons: [{ id: "MENU", titre: langue === "en" ? "Add a dish" : `Ajouter ${mots.article}` }, { id: "PANIER", titre: BOUTONS[langue].panier }],
});

// Minimum de livraison non atteint : montant manquant, idées pour
// l'atteindre, ou passage en retrait.
export function questionMinimum(
  e: { minimum: number; sousTotal: number; devise: Devise; retrait: boolean; idees?: { id: string; nom: string; prix: number }[]; tutoiement: boolean; interactifs: boolean; autres?: { id: string; titre: string }[] }
): { texte: string; interactif: Interactif | null } {
  const manque = Math.max(0, e.minimum - e.sousTotal);
  const tu = e.tutoiement;
  const petits = e.idees ?? [];
  const idees = petits.map((x) => `${x.nom} (${formaterPrix(x.prix, e.devise)})`).join(" ou ");
  const texte =
    `Il manque ${formaterPrix(manque, e.devise)} pour la livraison (minimum ${formaterPrix(e.minimum, e.devise)}).` +
    (idees ? ` ${tu ? "Tu peux ajouter" : "Vous pouvez ajouter"} par exemple ${idees}` : "") +
    (e.retrait ? `${idees ? ", ou" : ` ${tu ? "Tu peux aussi" : "Vous pouvez aussi"}`} passer la récupérer.` : idees ? "." : "");
  return { texte, interactif: boutons([...petits.map((x) => ({ id: x.id, titre: `+ ${x.nom}` })), ...(e.autres ?? []), ...(e.retrait ? [{ id: "MODE:a_emporter", titre: "Passer en retrait" }] : [])], e.interactifs) };
}

// --- Paiement et nom -----------------------------------------------------------------------

export function questionEtapePaiement(c: Pick<ContexteEtapes, "tutoiement" | "interactifs">, paiements: ModePaiement[], langue: Langue = "fr"): QuestionCommande<"paiement"> {
  const T = ton(c.tutoiement, langue);
  const liste = listeOu(paiements.map((m) => libellePaiement(m).toLowerCase()), langue);
  return {
    etape: "paiement",
    texte: T(`Comment veux-tu payer : ${liste} ?`, `Comment souhaitez-vous payer : ${liste} ?`, `How would you like to pay: ${liste}?`),
    rappel: T(`Il me manque juste le paiement : ${liste} ?`, `Il me manque juste le paiement : ${liste} ?`, `I just need the payment method: ${liste}?`),
    explication: T(`Dis-moi comment tu vas payer ta commande : touche un des boutons ci-dessous (${liste}).`, `Dites-moi comment vous allez payer votre commande : touchez un des boutons ci-dessous (${liste}).`, `Tell me how you will pay: tap one of the buttons below (${liste}).`),
    interactif: boutons(paiements.map((m) => ({ id: `PAIEMENT:${m}`, titre: couper(libellePaiement(m), 20) })), c.interactifs),
    localisation: null,
  };
}

export function paiementDepuisTexte(t: string, possibles: ModePaiement[]): ModePaiement | null {
  const n = normaliser(t);
  const trouves = possibles.filter((m) => {
    if (n.includes(normaliser(libellePaiement(m)))) return true;
    if (m === "sur_place") return /\b(sur place|au restaurant|en boutique|a la boutique|en magasin|au magasin|comptoir|en caisse|au retrait|cash|especes|liquide)\b/.test(n);
    if (m === "livraison") return /\b(a la livraison|au livreur|livreur|especes|cash|liquide|livraison)\b/.test(n);
    if (m === "en_ligne") return /\b(en ligne|carte|cb|online|card|lien)\b/.test(n);
    if (m === "lien") return /\b(lien|wave|orange money|om|virement|mobile money)\b/.test(n);
    return false;
  });
  return trouves.length === 1 ? trouves[0] : null;
}

// Prénom inconnu : demandé une seule fois, juste avant le récapitulatif.
export function questionEtapeNom(c: Pick<ContexteEtapes, "tutoiement">, langue: Langue = "fr"): QuestionCommande<"nom"> {
  const T = ton(c.tutoiement, langue);
  return {
    etape: "nom",
    texte: T("À quel nom je mets la commande ?", "À quel nom dois-je mettre la commande ?", "What name should I put the order under?"),
    rappel: T("Il me manque juste ton prénom pour la commande.", "Il me manque juste votre prénom pour la commande.", "I just need your first name for the order."),
    explication: T("Écris simplement ton prénom, par exemple « Awa » : il sera noté sur la commande.", "Écrivez simplement votre prénom, par exemple « Awa » : il sera noté sur la commande.", 'Just type your first name, e.g. "Awa": it goes on the order.'),
    interactif: null,
    localisation: null,
  };
}

// --- Récapitulatif et confirmation -----------------------------------------------------------

export const boutonsRecapitulatif = (langue: Langue): Interactif => ({ type: "boutons", boutons: [{ id: "CONFIRMER", titre: BOUTONS[langue].confirmer }, { id: "MODIFIER", titre: BOUTONS[langue].modifier }] });

export function questionEtapeConfirmation(c: Pick<ContexteEtapes, "tutoiement" | "interactifs">, langue: Langue = "fr", mots: MotsMetier = MOTS_METIER.restaurant): QuestionCommande<"confirmation"> {
  const T = ton(c.tutoiement, langue);
  const b = BOUTONS[langue];
  return {
    etape: "confirmation",
    texte: T("Je lance ta commande ?", "Je lance votre commande ?", "Shall I send your order to the kitchen?"),
    rappel: T(`Il me manque juste ta confirmation : touche « ${b.confirmer} » pour envoyer ta commande, ou « ${b.modifier} ».`, `Il me manque juste votre confirmation : touchez « ${b.confirmer} » pour envoyer votre commande, ou « ${b.modifier} ».`, `I just need your confirmation: tap "${b.confirmer}" to send your order, or "${b.modifier}".`),
    explication: T(`Je t'ai envoyé le récapitulatif de ta commande. Si tout est correct, touche « ${b.confirmer} » et je ${mots.lance}. Sinon, touche « ${b.modifier} ».`, `Je vous ai envoyé le récapitulatif de votre commande. Si tout est correct, touchez « ${b.confirmer} » et je ${mots.lance}. Sinon, touchez « ${b.modifier} ».`, `I sent you the summary of your order. If everything is right, tap "${b.confirmer}" and I'll send it to the kitchen. Otherwise tap "${b.modifier}".`),
    interactif: c.interactifs ? boutonsRecapitulatif(langue) : null,
    localisation: null,
  };
}

// « Valider la commande » demandé pour ces articles (le client n'en a pas
// ajouté ni retiré depuis).
export function empreinteArticles(articles: ArticlePanier[]): string {
  return JSON.stringify(articles.map((a) => [a.ref_id, a.quantite, (a.options ?? []).map((o) => o.nom), a.remarque ?? null]));
}
export function validationDemandee(p: Panier): boolean {
  return !!p.validation_demandee && p.articles.length > 0 && p.validation_demandee === empreinteArticles(p.articles);
}

// Récapitulatif sans sa question finale (« Je lance ta commande ? … ») :
// envoyé avec la confirmation de la commande validée directement.
export function recapSansQuestion(recap: string): string {
  const lignes = recap.split("\n");
  if (/^(Je lance |Shall I )/.test(lignes.at(-1) ?? "")) lignes.pop();
  while (lignes.length && !lignes.at(-1)!.trim()) lignes.pop();
  return lignes.join("\n");
}

// Message du serveur après valider_commande (jamais « confirmée » : le
// restaurant doit encore l'accepter).
// Commande non enregistrée (erreur inattendue) : réponse honnête, sans
// promesse de retour que rien ne garantit.
export function messagePaiementIndisponible(langue: Langue, tutoiement?: boolean): string {
  if (langue === "en") return "Sorry, I couldn't save your order because of a technical problem 😕 Your cart is kept: try again in a few minutes.";
  return tutoiement === false
    ? "Désolé, un problème technique m'empêche d'enregistrer votre commande 😕 Votre panier est gardé : réessayez dans quelques minutes."
    : "Désolé, un problème technique m'empêche d'enregistrer ta commande 😕 Ton panier est gardé : réessaie dans quelques minutes.";
}

// Commande enregistrée sans lien de paiement (fournisseur en erreur) : le
// serveur réessaie 1, 5 et 15 minutes plus tard (relancerLiensPaiement) et
// envoie au client le lien OU un message d'échec avec une solution : la
// promesse est toujours tenue.
export function messageLienEnAttente(numero: string, langue: Langue, tutoiement?: boolean): string {
  if (langue === "en") return `Your order ${numero} is saved, but online payment has a small hiccup 😕 I'll try again in a minute and send you the payment link here as soon as it's ready.`;
  return tutoiement === false
    ? `Votre commande ${numero} est bien enregistrée, mais le paiement en ligne a un petit souci 😕 Je réessaie dans une minute et je vous envoie le lien de paiement ici dès qu'il est prêt.`
    : `Ta commande ${numero} est bien enregistrée, mais le paiement en ligne a un petit souci 😕 Je réessaie dans une minute et je t'envoie le lien de paiement ici dès qu'il est prêt.`;
}

export function messageCommandeEnvoyee(numero: string, opts: { mots?: MotsMetier; paiementObligatoire: boolean; langue: Langue; tutoiement?: boolean; perso?: MessagesSuiviPerso | null; mode?: ModeCommande | null }): string {
  const tu = !!opts.tutoiement;
  const mots = opts.mots ?? MOTS_METIER.restaurant;
  if (opts.langue === "en") {
    return opts.paiementObligatoire
      ? `Your order ${numero} is saved. I'll send it to the kitchen as soon as it is paid.`
      : `Your order ${numero} is in the kitchen 👨‍🍳 I'll let you know as soon as it's accepted.`;
  }
  if (opts.paiementObligatoire) {
    return tu
      ? `Ta commande ${numero} est enregistrée. Je ${mots.lance} dès que tu l'as payée.`
      : `Votre commande ${numero} est enregistrée. Je ${mots.lance} dès que vous l'avez payée.`;
  }
  // Message « envoyée » à la première personne, au ton de l'établissement
  // (texte personnalisable dans Réglages → Expérience).
  return texteMessageSuivi("envoyee", { numero, mode: opts.mode ?? "a_emporter", heure: null }, { tutoiement: tu, perso: opts.perso, mots });
}

export function messageAbandon(tutoiement: boolean, langue: Langue, mots: MotsMetier = MOTS_METIER.restaurant): string {
  if (langue === "en") return "No problem: your order hasn't been paid, so nothing was sent to the kitchen.";
  return tutoiement
    ? `Pas de souci, ta commande n'est pas payée, donc ${mots.rienParti}.`
    : `Pas de souci, votre commande n'est pas payée, donc ${mots.rienParti}.`;
}

// --- État de la commande -----------------------------------------------------------------------

export type CommandeRecente = {
  id: string;
  numero: number;
  statut?: StatutCommande;
  mode?: ModeCommande;
  created_at?: string;
  pret_estime_le?: string | null;
  livraison_arrivee_eta?: string | null;
  livraison_suivi_url?: string | null;
  terminee_le?: string | null;
  paiement_mode?: string | null;
  paiement_statut?: string | null;
  hubrise_statut?: string | null;
};

export function commandeEnCoursDepuis(c: CommandeRecente | null, maintenant: Date): CommandeRecente | null {
  if (!c?.statut || !c.mode || ["refusee", "annulee"].includes(c.statut)) return null;
  if (c.statut === "terminee" && (!c.terminee_le || maintenant.getTime() - Date.parse(c.terminee_le) > 30 * 60_000)) return null;
  return c;
}

// Remerciement ou accusé de réception court (« Merci », « ok super », 👍).
export function remerciement(t: string | null | undefined): boolean {
  if (!t) return false;
  const n = normaliser(t);
  if (!n) return /[\u{1F44D}\u{1F64F}\u2764\u{1F60A}\u{1F600}-\u{1F64F}]/u.test(t);
  if (n.length > 40) return false;
  return /^(?:(?:ok|okay|d accord|super|parfait|top|genial|cool|nickel|tres bien|c est bon|ca marche|merci|merci beaucoup|merci bien|merci a vous|merci a toi|mille mercis|thanks|thank you|thx|great|perfect)\s*)+$/.test(n);
}

// État de la commande en cours, rappelé simplement (au ton de l'établissement).
export type OptionsEtat = { tutoiement: boolean; delaiLivraisonMinutes: number | null; fuseau: string; mots?: MotsMetier; delaiAnnonce?: string | null; merci?: boolean };
export function texteEtat(c: CommandeRecente, maintenant: Date, langue: Langue, o: OptionsEtat): string {
  const T = ton(o.tutoiement, langue);
  const mots = o.mots ?? MOTS_METIER.restaurant;
  const n = numeroCourt(c.numero);
  const delai = o.delaiLivraisonMinutes;
  const heure = (type: "acceptee" | "en_livraison") => {
    const i = instantSuivi(type, { numero: c.numero, mode: c.mode!, pret_estime_le: c.pret_estime_le ?? null, temps_estime_minutes: null, motif_refus: null, livraison_arrivee_eta: c.livraison_arrivee_eta ?? null }, maintenant, delai);
    return i ? libelleCreneau(i, maintenant, o.fuseau) : null;
  };
  const lien = c.livraison_suivi_url && /^https:\/\//.test(c.livraison_suivi_url) ? c.livraison_suivi_url : null;
  // « Merci » : « Avec plaisir ! » d'abord ; « où en est ma commande ? » : l'état seul.
  const debut = o.merci === false ? "" : `${T("Avec plaisir !", "Avec plaisir !", "You're welcome!")} `;
  switch (c.statut) {
    case "attente_paiement":
      return `${debut}${T(`Ta commande ${n} attend juste ton paiement, avec le lien envoyé plus haut.`, `Votre commande ${n} attend juste votre paiement, avec le lien envoyé plus haut.`, `Your order ${n} is just waiting for your payment (link above).`)}`;
    case "nouvelle":
      return `${debut}${T(`J'ai bien reçu ta commande ${n}, ${mots.confirme}.`, `J'ai bien reçu votre commande ${n}, ${mots.confirme}.`, `Your order ${n} has reached us, we'll confirm it in a moment.`)}`;
    case "acceptee":
    case "en_preparation": {
      const h = heure("acceptee");
      const quand = !h ? "" : c.mode === "livraison" ? T(`, elle arrivera chez toi vers ${h}`, `, elle arrivera chez vous vers ${h}`, `, it will arrive around ${h}`) : c.mode === "sur_place" ? T(`, je te l'apporte vers ${h}`, `, je vous l'apporte vers ${h}`, `, we'll bring it around ${h}`) : T(`, elle sera prête vers ${h}`, `, elle sera prête vers ${h}`, `, it will be ready around ${h}`);
      return `${debut}${T(`Ta commande ${n} est en préparation`, `Votre commande ${n} est en préparation`, `Your order ${n} is being prepared`)}${quand}.${o.delaiAnnonce ? ` ${c.mode === "livraison" ? "Livraison" : "Retrait"} : ${o.delaiAnnonce}.` : ""}`;
    }
    case "prete":
      return `${debut}${
        c.mode === "livraison"
          ? T(`Ta commande ${n} est prête, elle part très vite avec le livreur.`, `Votre commande ${n} est prête, elle part très vite avec le livreur.`, `Your order ${n} is ready and will leave with the courier shortly.`)
          : c.mode === "sur_place"
            ? T(`Ta commande ${n} est prête, je te l'apporte à ta table.`, `Votre commande ${n} est prête, je vous l'apporte à votre table.`, `Your order ${n} is ready, we're bringing it to your table.`)
            : T(`Ta commande ${n} est prête, tu peux venir la récupérer.`, `Votre commande ${n} est prête, vous pouvez venir la récupérer.`, `Your order ${n} is ready for pick-up.`)
      }`;
    case "en_livraison": {
      const h = heure("en_livraison");
      return `${debut}${T(`Ta commande ${n} est en route`, `Votre commande ${n} est en route`, `Your order ${n} is on its way`)}${h ? T(`, elle arrive vers ${h}`, `, elle arrive vers ${h}`, `, arriving around ${h}`) : ""}.${lien ? `\n${T("Suis ton livreur en direct", "Suivez votre livreur en direct", "Track your courier live")} : ${lien}` : ""}`;
    }
    case "refusee":
      return T(`Je n'ai pas pu prendre ta commande ${n}.`, `Je n'ai pas pu prendre votre commande ${n}.`, `I couldn't take your order ${n}.`);
    case "annulee":
      return T(`Ta commande ${n} est annulée.`, `Votre commande ${n} est annulée.`, `Your order ${n} is cancelled.`);
    default:
      if (o.merci === false) return T(`Ta commande ${n} est terminée.`, `Votre commande ${n} est terminée.`, `Your order ${n} is completed.`);
      return T(mots.finMerci, mots.finMerci, "You're welcome, enjoy your meal!");
  }
}

// --- Client perdu -------------------------------------------------------------------------------

// « Je comprends pas », « quoi ? », « hein » : le client est perdu.
export function incomprehension(t: string | null | undefined): boolean {
  if (!t) return false;
  if (/^[\s?!.]+$/.test(t)) return true;
  const n = normaliser(t);
  if (!n || n.length > 45) return false;
  return (
    /^(quoi|hein|comment|pardon|euh+|heu+|c est a dire|cad|comprends? pas|what|sorry|huh|pardon me)$/.test(n) ||
    /\b(comprends? pas|comprend pas|pas compris|rien compris|comprends? rien|comprend rien|pas capte|capte pas|pige pas|pas pige|je suis perdue?|c est pas clair|don ?t understand|do not understand|not sure what you mean)\b/.test(n)
  );
}
