// ============================================================================
// Messages de suivi de commande envoyés au client (sans dépendance serveur).
// Le client discute déjà avec le restaurant : les messages sont écrits à la
// première personne, par le restaurant, sur le ton de la conversation
// (tutoiement ou vouvoiement), et adaptés au mode (sur place, à emporter,
// livraison). Le restaurant peut remplacer chaque texte dans Restaurant →
// Réglages → Expérience ; les textes ci-dessous servent par défaut.
// ============================================================================

import { MOTS_METIER, type MotsMetier } from "@/lib/commandes/mots-metier";

export type TypeMessageSuivi = "envoyee" | "acceptee" | "refusee" | "prete" | "en_livraison" | "livree" | "annulee" | "reception" | "relance_paiement" | "rappel_panier" | "heure_modifiee";
// Textes personnalisables : les types de suivi, plus les variantes du refus
// selon le motif (le refus « libre » garde la clé « refusee »).
export type CleMessagePerso = TypeMessageSuivi | "refusee_affluence" | "refusee_rupture" | "refusee_fermeture" | "refusee_delai";
export type MessagesSuiviPerso = Partial<Record<CleMessagePerso, string>>;
// « delai » : refus automatique, commande non acceptée dans le délai réglé.
export type TypeMotif = "affluence" | "rupture" | "fermeture" | "libre" | "delai";
export const cleRefus = (t: TypeMotif | null | undefined): CleMessagePerso => (t === "affluence" ? "refusee_affluence" : t === "rupture" ? "refusee_rupture" : t === "fermeture" ? "refusee_fermeture" : t === "delai" ? "refusee_delai" : "refusee");
type Mode = "sur_place" | "a_emporter" | "livraison";

export const TYPES_MESSAGES_SUIVI: CleMessagePerso[] = ["envoyee", "acceptee", "heure_modifiee", "refusee_affluence", "refusee_rupture", "refusee_fermeture", "refusee_delai", "refusee", "prete", "en_livraison", "livree", "annulee", "reception", "relance_paiement", "rappel_panier"];

export const LIBELLES_MESSAGES_SUIVI: Record<CleMessagePerso, { titre: string; aide: string }> = {
  envoyee: { titre: "Commande envoyée", aide: "Juste après la confirmation du client." },
  acceptee: { titre: "Commande acceptée", aide: "Quand vous acceptez la commande ({heure} = heure prévue : prête, servie ou livrée selon le mode)." },
  heure_modifiee: { titre: "Heure modifiée par la caisse", aide: "Quand votre caisse (via HubRise) change l'heure de retrait, de service ou de livraison après l'acceptation ({heure} = nouvelle heure). Dans la fenêtre de 24 h seulement." },
  refusee_affluence: { titre: "Refus : trop de commandes", aide: "Quand vous refusez la commande avec le motif « Trop de commandes » ({prenom} = prénom du client, retiré s'il est inconnu)." },
  refusee_rupture: { titre: "Refus : produit en rupture", aide: "Motif « Produit en rupture » ({produit} = plat manquant). Le bouton « Voir le menu » est ajouté automatiquement." },
  refusee_fermeture: { titre: "Refus : fermé", aide: "Motif « Fermé » ({horaires} = phrase avec la prochaine ouverture, par exemple « Je rouvre demain à 11:30. »)." },
  refusee_delai: { titre: "Refus : non acceptée à temps", aide: "Refus automatique quand personne n'a accepté la commande dans le délai réglé dans Réglages → Commandes. Le remboursement est mentionné automatiquement s'il a payé en ligne." },
  refusee: { titre: "Refus : autre motif", aide: "Autre motif ou annulation dans votre caisse. Le motif n'est pas envoyé au client. Le remboursement est mentionné automatiquement s'il a payé en ligne." },
  prete: { titre: "Commande prête", aide: "Retrait et sur place, quand la commande passe à « Prête »." },
  en_livraison: { titre: "En route", aide: "Quand la commande part en livraison ({heure} = arrivée estimée, {livreur}, {lien_suivi})." },
  livree: { titre: "Livrée", aide: "Quand la livraison est terminée." },
  annulee: { titre: "Annulée", aide: "Commande annulée (par exemple délai de paiement dépassé)." },
  reception: {
    titre: "Bonne réception",
    aide: "Après la livraison ou le retrait, si le message est activé dans Restaurant → Fidélisation ({lien_avis} = lien d'avis Google ; sans lien, la phrase qui le contient est retirée).",
  },
  relance_paiement: {
    titre: "Relance de paiement",
    aide: "Commande validée mais pas encore payée, au délai réglé dans Réglages → Paiement ({montant} = total, {lien_paiement} = lien de paiement). Le bouton « Payer » est ajouté automatiquement.",
  },
  rappel_panier: {
    titre: "Rappel de panier abandonné",
    aide: "Panier commencé mais pas validé, 1 h après le dernier message du client ({articles} = contenu du panier, {montant} = total des articles). Le panier est gardé encore 1 h.",
  },
};

// Variables possibles dans les textes personnalisés.
export const VARIABLES_MESSAGES_SUIVI = ["numero", "heure", "motif", "livreur", "lien_suivi", "lien_avis", "montant", "lien_paiement", "articles", "prenom", "produit", "horaires"] as const;

// Variables acceptées pour chaque type : les messages de commande gardent
// les variables d'avant ; montant, lien de paiement et articles sont
// réservés à la relance de paiement et au rappel de panier.
const VARIABLES_COMMANDE = ["numero", "heure", "motif", "livreur", "lien_suivi", "lien_avis", "prenom"] as const;
export const VARIABLES_PAR_TYPE: Record<CleMessagePerso, readonly (typeof VARIABLES_MESSAGES_SUIVI)[number][]> = {
  envoyee: VARIABLES_COMMANDE,
  acceptee: VARIABLES_COMMANDE,
  heure_modifiee: VARIABLES_COMMANDE,
  refusee_affluence: VARIABLES_COMMANDE,
  refusee_rupture: [...VARIABLES_COMMANDE, "produit"],
  refusee_fermeture: [...VARIABLES_COMMANDE, "horaires"],
  refusee_delai: VARIABLES_COMMANDE,
  refusee: VARIABLES_COMMANDE,
  prete: VARIABLES_COMMANDE,
  en_livraison: VARIABLES_COMMANDE,
  livree: VARIABLES_COMMANDE,
  annulee: VARIABLES_COMMANDE,
  reception: VARIABLES_COMMANDE,
  relance_paiement: ["numero", "montant", "lien_paiement"],
  rappel_panier: ["articles", "montant"],
};

// Variables proposées à l'écran sous chaque message.
export const VARIABLES_PROPOSEES: Record<CleMessagePerso, readonly (typeof VARIABLES_MESSAGES_SUIVI)[number][]> = {
  envoyee: ["numero"],
  acceptee: ["numero", "heure"],
  heure_modifiee: ["numero", "heure"],
  refusee_affluence: ["prenom", "numero"],
  refusee_rupture: ["prenom", "produit"],
  refusee_fermeture: ["prenom", "numero", "horaires"],
  refusee_delai: ["prenom", "numero"],
  refusee: ["prenom", "numero"],
  prete: ["numero", "heure"],
  en_livraison: ["numero", "heure", "livreur", "lien_suivi"],
  livree: ["numero"],
  annulee: ["prenom", "numero"],
  reception: ["numero", "lien_avis"],
  relance_paiement: ["numero", "montant", "lien_paiement"],
  rappel_panier: ["articles", "montant"],
};
export const LONGUEUR_MAX_MESSAGE_SUIVI = 400;

export type DonneesSuivi = {
  numero: string;
  mode: Mode;
  // Heure prévue déjà formatée (« 15:50 », « demain 12:30 »), ou null.
  heure: string | null;
  motif?: string | null;
  // Prénom ou numéro du livreur (saisi par le restaurant ou donné par le
  // prestataire), ou null.
  livreur?: string | null;
  lienSuivi?: string | null;
  rembourse?: boolean;
  // Message de bonne réception : lien d'avis suivi (null = pas de lien).
  lienAvis?: string | null;
  // Relance de paiement et rappel de panier : montant déjà formaté
  // (« 12,50 € »), lien de paiement (https), contenu du panier.
  montant?: string | null;
  lienPaiement?: string | null;
  articles?: string | null;
  // Relance de paiement : paiement obligatoire pour partir en cuisine, et
  // heure d'expiration du lien déjà formatée (texte par défaut seulement).
  obligatoire?: boolean;
  jusqua?: string | null;
  // Refus (migration 074) : prénom du client (vérifié), type du motif, plat
  // en rupture, phrase de réouverture (« Je rouvre demain à 11:30. »), moment
  // de la journée (« ce soir », « aujourd'hui »).
  prenom?: string | null;
  motifType?: TypeMotif | null;
  produit?: string | null;
  horaires?: string | null;
  moment?: string | null;
  // Boutique : délai annoncé à l'acceptation, en texte libre (« 24 à 48 h »).
  delaiAnnonce?: string | null;
};

// Contexte des textes par défaut qui ne dépend pas d'une variable.
export type ContexteDefaut = { obligatoire?: boolean; jusqua?: string | null; moment?: string | null; avecHoraires?: boolean; mots?: MotsMetier };

// Texte par défaut, avec variables entre accolades.
export function messageSuiviParDefaut(type: CleMessagePerso, mode: Mode, tu: boolean, avecHeure = true, ctx: ContexteDefaut = {}): string {
  const t = (a: string, b: string) => (tu ? a : b);
  const mots = ctx.mots ?? MOTS_METIER.restaurant;
  switch (type) {
    case "envoyee":
      return t(`C'est parti, ta commande {numero} est ${mots.transmise}`, `C'est parti, votre commande {numero} est ${mots.transmise}`);
    case "acceptee": {
      const debut = t("Bonne nouvelle, j'ai lancé la préparation de ta commande {numero} !", "Bonne nouvelle, j'ai lancé la préparation de votre commande {numero} !");
      // Sans heure connue : aucun message « prête » n'est garanti, rien n'est promis.
      if (!avecHeure) return debut;
      if (mode === "livraison") return `${debut} ${t("Elle arrivera chez toi vers {heure}.", "Elle arrivera chez vous vers {heure}.")}`;
      if (mode === "sur_place") return `${debut} ${t("Je te l'apporte à ta table vers {heure}.", "Je vous l'apporte à votre table vers {heure}.")}`;
      return `${debut} Elle sera prête vers {heure}.`;
    }
    case "heure_modifiee": {
      const debut = t("Petit changement pour ta commande {numero} :", "Petit changement pour votre commande {numero} :");
      if (!avecHeure) return `${debut} l'heure a changé.`;
      if (mode === "livraison") return `${debut} ${t("elle arrivera chez toi vers {heure}.", "elle arrivera chez vous vers {heure}.")}`;
      if (mode === "sur_place") return `${debut} ${t("je te l'apporte à ta table vers {heure}.", "je vous l'apporte à votre table vers {heure}.")}`;
      return `${debut} elle sera prête vers {heure}.`;
    }
    case "refusee_affluence":
      return t(
        `Désolé {prenom}, je ne peux pas prendre ta commande {numero} tout de suite : j'ai trop de commandes en ce moment 😔 Tu peux réessayer ${mots.reessayer}.`,
        `Désolé {prenom}, je ne peux pas prendre votre commande {numero} tout de suite : j'ai trop de commandes en ce moment 😔 Vous pouvez réessayer ${mots.reessayer}.`
      );
    case "refusee_rupture": {
      const moment = mots.momentRupture ?? ctx.moment ?? "aujourd'hui";
      return t(`Désolé {prenom}, je n'ai plus de {produit} ${moment} 😔 Tu veux que je te propose autre chose ?`, `Désolé {prenom}, je n'ai plus de {produit} ${moment} 😔 Voulez-vous que je vous propose autre chose ?`);
    }
    case "refusee_fermeture":
      return t("Désolé {prenom}, je ne peux pas prendre ta commande {numero} : je suis fermé en ce moment 😔", "Désolé {prenom}, je ne peux pas prendre votre commande {numero} : je suis fermé en ce moment 😔") + (ctx.avecHoraires ? " {horaires}" : "");
    case "refusee_delai":
      return t("Désolé {prenom}, je n'ai pas pu confirmer ta commande {numero} à temps 😔", "Désolé {prenom}, je n'ai pas pu confirmer votre commande {numero} à temps 😔");
    case "refusee":
      return t("Désolé {prenom}, je ne peux pas prendre ta commande {numero} cette fois-ci 😔", "Désolé {prenom}, je ne peux pas prendre votre commande {numero} cette fois-ci 😔");
    case "prete":
      if (mode === "sur_place") return t("Ta commande {numero} est prête, je te l'apporte à ta table !", "Votre commande {numero} est prête, je vous l'apporte à votre table !");
      if (mode === "livraison") return t("Ta commande {numero} est prête, elle part très vite avec le livreur.", "Votre commande {numero} est prête, elle part très vite avec le livreur.");
      return t("Ta commande {numero} est prête, tu peux venir la récupérer !", "Votre commande {numero} est prête, vous pouvez venir la récupérer !");
    case "en_livraison":
      return avecHeure
        ? t("Ta commande vient de partir avec le livreur 🛵 Elle arrive vers {heure}.", "Votre commande vient de partir avec le livreur 🛵 Elle arrive vers {heure}.")
        : t("Ta commande vient de partir avec le livreur 🛵 Elle arrive bientôt.", "Votre commande vient de partir avec le livreur 🛵 Elle arrive bientôt.");
    case "livree":
      return t(`Ta commande a été livrée. ${mots.finLivraison}`, `Votre commande a été livrée. ${mots.finLivraison}`);
    case "annulee":
      return t("J'ai annulé ta commande {numero}.", "J'ai annulé votre commande {numero}.");
    case "reception": {
      const debut =
        mode === "livraison"
          ? t("Ta commande est bien arrivée ? 😊", "Votre commande est bien arrivée ? 😊")
          : t("Tout s'est bien passé avec ta commande ? 😊", "Tout s'est bien passé avec votre commande ? 😊");
      return `${debut} ${t(
        "S'il y a le moindre souci, réponds-moi ici et je m'en occupe. Et si tu t'es régalé, ton avis m'aide beaucoup : {lien_avis}",
        "S'il y a le moindre souci, répondez-moi ici et je m'en occupe. Et si vous vous êtes régalé, votre avis m'aide beaucoup : {lien_avis}"
      )}`;
    }
    case "relance_paiement": {
      // Ton chaleureux et contextuel : rien n'est parti en cuisine tant que
      // le paiement obligatoire n'est pas fait.
      const attente =
        ctx.obligatoire === false
          ? t("Petit rappel : le paiement en ligne de ta commande {numero} ({montant}) n'est pas encore fait.", "Petit rappel : le paiement en ligne de votre commande {numero} ({montant}) n'est pas encore fait.")
          : t(
              `Ta commande {numero} ({montant}) n'est pas encore payée, donc ${mots.rienParti}. Elle t'attend quand tu veux !`,
              `Votre commande {numero} ({montant}) n'est pas encore payée, donc ${mots.rienParti}. Elle vous attend quand vous voulez !`
            );
      const jusqua = ctx.jusqua ? ` (lien valable jusqu'à ${ctx.jusqua})` : "";
      return `${attente} ${t("Touche", "Touchez")} « Payer » ci-dessous${jusqua}.`;
    }
    case "rappel_panier":
      return t(
        "Tu as oublié quelque chose ? 😊 Ton panier t'attend : {articles} ({montant}). Je te le garde encore 1 heure, réponds-moi quand tu veux pour terminer ta commande.",
        "Vous avez oublié quelque chose ? 😊 Votre panier vous attend : {articles} ({montant}). Je vous le garde encore 1 heure, répondez-moi quand vous voulez pour terminer votre commande."
      );
  }
}

// Sans lien d'avis : la phrase qui contient {lien_avis} est retirée.
export function sansPhraseLienAvis(texte: string): string {
  return texte
    .replace(/[^.!?\n]*\{lien_avis\}[^.!?\n]*[.!?]?/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

const remplacer = (texte: string, valeurs: Record<string, string | null | undefined>) => {
  let manque = false;
  const r = texte.replace(/\{([a-z_]+)\}/g, (tout, nom: string) => {
    if (!(VARIABLES_MESSAGES_SUIVI as readonly string[]).includes(nom)) return tout;
    const v = valeurs[nom];
    if (!v) {
      manque = true;
      return "";
    }
    return v;
  });
  return { texte: r, manque };
};

// Phrase ajoutée à tout refus ou annulation d'une commande payée en ligne
// (même texte au tutoiement et au vouvoiement).
export const PHRASE_REMBOURSEMENT = "Le remboursement est en cours.";

const phrase = (s: string) => s.trim().replace(/[.\s]+$/, "");

// Texte final d'un message de suivi. Un texte personnalisé dont une variable
// n'a pas de valeur (heure inconnue, pas de motif…) est remplacé par le texte
// par défaut. Le motif, le remboursement, le livreur et le lien de suivi sont
// ajoutés quand le texte ne les place pas lui-même.
export function texteMessageSuivi(type: TypeMessageSuivi, d: DonneesSuivi, opts: { tutoiement: boolean; perso?: MessagesSuiviPerso | null; mots?: MotsMetier }): string {
  const tu = opts.tutoiement;
  const valeurs = {
    numero: d.numero,
    heure: d.heure,
    motif: d.motif ? phrase(d.motif) : null,
    livreur: d.livreur ?? null,
    lien_suivi: d.lienSuivi && /^https:\/\//.test(d.lienSuivi) ? d.lienSuivi : null,
    lien_avis: d.lienAvis && /^https:\/\//.test(d.lienAvis) ? d.lienAvis : null,
    montant: d.montant ?? null,
    lien_paiement: d.lienPaiement && /^https:\/\//.test(d.lienPaiement) ? d.lienPaiement : null,
    articles: d.articles ?? null,
    prenom: d.prenom?.trim() || null,
    produit: d.produit?.trim() || null,
    horaires: d.horaires?.trim() || null,
  };
  // Refus : variante selon le motif ; rupture sans plat connu → texte libre.
  const motifType = type === "refusee" ? (d.motifType === "rupture" && !valeurs.produit ? "libre" : d.motifType) : null;
  const cle: CleMessagePerso = type === "refusee" ? cleRefus(motifType) : type;
  const ctx: ContexteDefaut = { obligatoire: d.obligatoire, jusqua: d.jusqua, moment: d.moment, avecHoraires: !!valeurs.horaires, mots: opts.mots };
  // Prénom inconnu : « Désolé {prenom}, » devient « Désolé, » (jamais un trou).
  const prenomOuRien = (m: string) => (valeurs.prenom ? m : m.replace(/ ?\{prenom\}/g, ""));
  const prepare = (m: string) => prenomOuRien(type === "reception" && !valeurs.lien_avis ? sansPhraseLienAvis(m) : m);
  const perso = opts.perso?.[cle]?.trim() ? prepare(opts.perso[cle]!.trim()) : undefined;
  let modele = perso || prepare(messageSuiviParDefaut(cle, d.mode, tu, !!d.heure, ctx));
  let r = remplacer(modele, valeurs);
  if (r.manque && perso) {
    modele = prepare(messageSuiviParDefaut(cle, d.mode, tu, !!d.heure, ctx));
    r = remplacer(modele, valeurs);
  }
  let texte = r.texte.replace(/[ \t]{2,}/g, " ").trim();
  const place = (nom: string) => modele.includes(`{${nom}}`);
  // Refus et annulation : le motif n'est jamais recopié (il reste sur l'écran
  // Commandes) ; le remboursement est mentionné s'il y a lieu.
  if ((type === "refusee" || type === "annulee") && d.rembourse) {
    texte += ` ${PHRASE_REMBOURSEMENT}`;
  }
  if (type === "acceptee" && d.delaiAnnonce?.trim()) texte += ` ${d.mode === "livraison" ? "Livraison" : "Retrait"} : ${phrase(d.delaiAnnonce)}.`;
  if (type === "en_livraison") {
    if (valeurs.livreur && !place("livreur")) texte += tu ? ` Ton livreur : ${valeurs.livreur}.` : ` Votre livreur : ${valeurs.livreur}.`;
    if (valeurs.lien_suivi && !place("lien_suivi")) texte += `\n${tu ? "Suis ton livreur en direct" : "Suivez votre livreur en direct"} : ${valeurs.lien_suivi}`;
  }
  return texte;
}

// Message quand le prestataire change de livreur ou de lien de suivi.
export function texteChangementLivreur(d: { livreur: string | null; lienSuivi: string | null }, tu: boolean): string {
  const qui = d.livreur ? (tu ? `Petit changement : c'est ${d.livreur} qui t'apporte ta commande.` : `Petit changement : c'est ${d.livreur} qui vous apporte votre commande.`) : tu ? "Petit changement de livreur pour ta commande." : "Petit changement de livreur pour votre commande.";
  const lien = d.lienSuivi && /^https:\/\//.test(d.lienSuivi) ? `\n${tu ? "Suis ton livreur en direct" : "Suivez votre livreur en direct"} : ${d.lienSuivi}` : "";
  return qui + lien;
}

// Validation des textes saisis dans Réglages → Expérience : vide = texte par
// défaut ; variables connues seulement ; 400 caractères au plus.
// `parType` (enregistrement) : seules les variables du type sont acceptées ;
// à la lecture, toutes les variables connues restent acceptées pour ne pas
// perdre un texte enregistré avant.
export function validerMessagesSuivi(v: unknown, parType = false): MessagesSuiviPerso | string {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const r: MessagesSuiviPerso = {};
  for (const type of TYPES_MESSAGES_SUIVI) {
    const brut = o[type];
    if (brut == null) continue;
    if (typeof brut !== "string") return `Message « ${LIBELLES_MESSAGES_SUIVI[type].titre} » invalide.`;
    const texte = brut.replace(/\r/g, "").trim();
    if (!texte) continue;
    if (texte.length > LONGUEUR_MAX_MESSAGE_SUIVI) return `Message « ${LIBELLES_MESSAGES_SUIVI[type].titre} » : ${LONGUEUR_MAX_MESSAGE_SUIVI} caractères au plus.`;
    const possibles: readonly string[] = parType ? VARIABLES_PAR_TYPE[type] : VARIABLES_MESSAGES_SUIVI;
    const inconnue = [...texte.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).find((n) => !possibles.includes(n));
    if (inconnue !== undefined) return `Message « ${LIBELLES_MESSAGES_SUIVI[type].titre} » : variable {${inconnue}} inconnue (possibles : ${possibles.map((x) => `{${x}}`).join(", ")}).`;
    r[type] = texte;
  }
  return r;
}

export function lireMessagesSuivi(v: unknown): MessagesSuiviPerso {
  const r = validerMessagesSuivi(v);
  return typeof r === "string" ? {} : r;
}

// --- Modèles WhatsApp de suivi (hors fenêtre de 24 h) -----------------------------
// Variantes au tutoiement et au vouvoiement, créées et soumises
// automatiquement dans le sous-compte du numéro de l'établissement ; les
// modèles plus anciens de la bibliothèque restent en repli tant qu'elles ne
// sont pas approuvées.

export type CleModeleSuivi = "acceptee" | "refusee" | "refusee_rembourse" | "prete" | "en_livraison" | "en_route" | "livree" | "relance_paiement";

export const CORPS_MODELES_SUIVI: Record<CleModeleSuivi, { tu: string; vous: string; exemples: Record<string, string> }> = {
  acceptee: {
    tu: "Bonne nouvelle, j'ai lancé la préparation de ta commande {{numero}} ! Heure prévue : {{heure}}. À tout de suite !",
    vous: "Bonne nouvelle, j'ai lancé la préparation de votre commande {{numero}} ! Heure prévue : {{heure}}. À tout de suite !",
    exemples: { numero: "#042", heure: "12:45" },
  },
  refusee: {
    tu: "Désolé, je ne peux pas prendre ta commande {{numero}} cette fois-ci. Écris-moi si tu veux commander autre chose.",
    vous: "Désolé, je ne peux pas prendre votre commande {{numero}} cette fois-ci. Écrivez-moi si vous souhaitez commander autre chose.",
    exemples: { numero: "#042" },
  },
  // Commande payée en ligne puis refusée ou annulée (29/12) : même phrase de
  // remboursement que dans la fenêtre de 24 h.
  refusee_rembourse: {
    tu: "Désolé, je ne peux pas prendre ta commande {{numero}} cette fois-ci. Le remboursement est en cours.",
    vous: "Désolé, je ne peux pas prendre votre commande {{numero}} cette fois-ci. Le remboursement est en cours.",
    exemples: { numero: "#042" },
  },
  prete: {
    tu: "Ta commande {{numero}} est prête, tu peux venir la récupérer ! À tout de suite.",
    vous: "Votre commande {{numero}} est prête, vous pouvez venir la récupérer ! À tout de suite.",
    exemples: { numero: "#042" },
  },
  en_livraison: {
    tu: "Ta commande {{numero}} vient de partir avec le livreur 🛵 Elle arrive vers {{heure}}. À tout de suite !",
    vous: "Votre commande {{numero}} vient de partir avec le livreur 🛵 Elle arrive vers {{heure}}. À tout de suite !",
    exemples: { numero: "#042", heure: "12:45" },
  },
  en_route: {
    tu: "Ta commande {{numero}} vient de partir avec le livreur 🛵 Suis ton livreur en direct : {{lien_suivi}} . À tout de suite !",
    vous: "Votre commande {{numero}} vient de partir avec le livreur 🛵 Suivez votre livreur en direct : {{lien_suivi}} . À tout de suite !",
    exemples: { numero: "#042", lien_suivi: "https://stuart.followmy.delivery/245119/a1b2c3" },
  },
  livree: {
    tu: "Ta commande {{numero}} a été livrée. Bon appétit ! 😋 Merci pour ta commande.",
    vous: "Votre commande {{numero}} a été livrée. Bon appétit ! 😋 Merci pour votre commande.",
    exemples: { numero: "#042" },
  },
  relance_paiement: {
    tu: "Ta commande {{numero}} attend ton paiement ({{montant}}). Pour la régler : {{lien_paiement}} . Écris-moi si tu as besoin d'aide.",
    vous: "Votre commande {{numero}} attend votre paiement ({{montant}}). Pour la régler : {{lien_paiement}} . Écrivez-moi si vous avez besoin d'aide.",
    exemples: { numero: "#042", montant: "12,50 €", lien_paiement: "https://app.akilai.sn/api/restaurant/payer/4f6c2a" },
  },
};

// v2 (29/12) : textes passés à la première personne ; un nouveau nom fait
// créer et soumettre le nouveau modèle (Meta ne modifie pas un modèle approuvé).
const VERSIONS_MODELES_SUIVI: Partial<Record<CleModeleSuivi, number>> = { acceptee: 2, refusee: 2, relance_paiement: 2 };
export const nomModeleSuivi = (cle: CleModeleSuivi, tu: boolean) => `suivi_${cle}${VERSIONS_MODELES_SUIVI[cle] ? `_v${VERSIONS_MODELES_SUIVI[cle]}` : ""}_${tu ? "tu" : "vous"}`;
export const CLES_MODELES_SUIVI = Object.keys(CORPS_MODELES_SUIVI) as CleModeleSuivi[];

// --- Relance du lien de paiement (migration 076) ------------------------------------
// Le client a reçu « je réessaie dans une minute et je t'envoie le lien » :
// il reçoit forcément l'un de ces deux messages (sauf si l'équipe lui répond
// elle-même entre-temps).

export function texteLienCree(numero: string, tu: boolean): string {
  return tu ? `C'est réglé ! Tu peux payer ta commande ${numero} ici 👇` : `C'est réglé ! Vous pouvez payer votre commande ${numero} ici 👇`;
}

// Échec définitif : honnête, à la première personne, avec une solution.
export function texteLienAbandon(numero: string, tu: boolean, o: { retraitSurPlace: boolean; prenom?: string | null }): string {
  const debut = `Désolé${o.prenom ? ` ${o.prenom}` : ""}, je n'arrive toujours pas à créer ${tu ? "ton" : "votre"} lien de paiement 😔 J'ai annulé ${tu ? "ta" : "votre"} commande ${numero}, rien ne ${tu ? "t'a" : "vous a"} été débité.`;
  const retrait = o.retraitSurPlace
    ? tu
      ? " Si tu veux, tu peux passer la récupérer et payer sur place : touche « Je passe la chercher » et je la lance."
      : " Si vous le souhaitez, vous pouvez passer la récupérer et payer sur place : touchez « Je passe la chercher » et je la lance."
    : "";
  const sinon = tu ? " Sinon, réessaie un peu plus tard, ton panier est gardé." : " Sinon, réessayez un peu plus tard, votre panier est gardé.";
  return debut + retrait + sinon;
}
