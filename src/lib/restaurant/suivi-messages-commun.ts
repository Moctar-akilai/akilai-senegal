// ============================================================================
// Messages de suivi de commande envoyés au client (sans dépendance serveur).
// Le client discute déjà avec le restaurant : les messages sont écrits à la
// première personne, par le restaurant, sur le ton de la conversation
// (tutoiement ou vouvoiement), et adaptés au mode (sur place, à emporter,
// livraison). Le restaurant peut remplacer chaque texte dans Restaurant →
// Réglages → Expérience ; les textes ci-dessous servent par défaut.
// ============================================================================

export type TypeMessageSuivi = "envoyee" | "acceptee" | "refusee" | "prete" | "en_livraison" | "livree" | "annulee" | "reception" | "relance_paiement" | "rappel_panier" | "heure_modifiee";
export type MessagesSuiviPerso = Partial<Record<TypeMessageSuivi, string>>;
type Mode = "sur_place" | "a_emporter" | "livraison";

export const TYPES_MESSAGES_SUIVI: TypeMessageSuivi[] = ["envoyee", "acceptee", "heure_modifiee", "refusee", "prete", "en_livraison", "livree", "annulee", "reception", "relance_paiement", "rappel_panier"];

export const LIBELLES_MESSAGES_SUIVI: Record<TypeMessageSuivi, { titre: string; aide: string }> = {
  envoyee: { titre: "Commande envoyée", aide: "Juste après la confirmation du client." },
  acceptee: { titre: "Commande acceptée", aide: "Quand vous acceptez la commande ({heure} = heure prévue : prête, servie ou livrée selon le mode)." },
  heure_modifiee: { titre: "Heure modifiée par la caisse", aide: "Quand votre caisse (via HubRise) change l'heure de retrait, de service ou de livraison après l'acceptation ({heure} = nouvelle heure). Dans la fenêtre de 24 h seulement." },
  refusee: { titre: "Commande refusée", aide: "Quand vous refusez la commande ({motif} = raison, si vous en donnez une)." },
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
export const VARIABLES_MESSAGES_SUIVI = ["numero", "heure", "motif", "livreur", "lien_suivi", "lien_avis", "montant", "lien_paiement", "articles"] as const;

// Variables acceptées pour chaque type : les messages de commande gardent
// les variables d'avant ; montant, lien de paiement et articles sont
// réservés à la relance de paiement et au rappel de panier.
const VARIABLES_COMMANDE = ["numero", "heure", "motif", "livreur", "lien_suivi", "lien_avis"] as const;
export const VARIABLES_PAR_TYPE: Record<TypeMessageSuivi, readonly (typeof VARIABLES_MESSAGES_SUIVI)[number][]> = {
  envoyee: VARIABLES_COMMANDE,
  acceptee: VARIABLES_COMMANDE,
  heure_modifiee: VARIABLES_COMMANDE,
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
export const VARIABLES_PROPOSEES: Record<TypeMessageSuivi, readonly (typeof VARIABLES_MESSAGES_SUIVI)[number][]> = {
  envoyee: ["numero"],
  acceptee: ["numero", "heure"],
  heure_modifiee: ["numero", "heure"],
  refusee: ["numero", "motif"],
  prete: ["numero", "heure"],
  en_livraison: ["numero", "heure", "livreur", "lien_suivi"],
  livree: ["numero"],
  annulee: ["numero", "motif"],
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
};

// Contexte des textes par défaut qui ne dépend pas d'une variable.
export type ContexteDefaut = { obligatoire?: boolean; jusqua?: string | null };

// Texte par défaut, avec variables entre accolades.
export function messageSuiviParDefaut(type: TypeMessageSuivi, mode: Mode, tu: boolean, avecHeure = true, ctx: ContexteDefaut = {}): string {
  const t = (a: string, b: string) => (tu ? a : b);
  switch (type) {
    case "envoyee":
      return t("C'est parti, ta commande {numero} est transmise en cuisine 👨‍🍳", "C'est parti, votre commande {numero} est transmise en cuisine 👨‍🍳");
    case "acceptee": {
      const debut = t("Bonne nouvelle, on a lancé la préparation de ta commande {numero} !", "Bonne nouvelle, nous avons lancé la préparation de votre commande {numero} !");
      if (!avecHeure) return `${debut} ${t("On te prévient dès qu'elle est prête.", "Nous vous prévenons dès qu'elle est prête.")}`;
      if (mode === "livraison") return `${debut} ${t("Elle arrivera chez toi vers {heure}.", "Elle arrivera chez vous vers {heure}.")}`;
      if (mode === "sur_place") return `${debut} ${t("On te l'apporte à ta table vers {heure}.", "Nous vous l'apportons à votre table vers {heure}.")}`;
      return `${debut} Elle sera prête vers {heure}.`;
    }
    case "heure_modifiee": {
      const debut = t("Petit changement pour ta commande {numero} :", "Petit changement pour votre commande {numero} :");
      if (!avecHeure) return `${debut} ${t("l'heure a changé, on te prévient dès qu'elle est prête.", "l'heure a changé, nous vous prévenons dès qu'elle est prête.")}`;
      if (mode === "livraison") return `${debut} ${t("elle arrivera chez toi vers {heure}.", "elle arrivera chez vous vers {heure}.")}`;
      if (mode === "sur_place") return `${debut} ${t("on te l'apporte à ta table vers {heure}.", "nous vous l'apportons à votre table vers {heure}.")}`;
      return `${debut} elle sera prête vers {heure}.`;
    }
    case "refusee":
      return t("Désolé, on ne peut pas prendre ta commande {numero} pour le moment.", "Désolés, nous ne pouvons pas prendre votre commande {numero} pour le moment.");
    case "prete":
      if (mode === "sur_place") return t("Ta commande est prête, on te l'apporte à ta table !", "Votre commande est prête, nous vous l'apportons à votre table !");
      if (mode === "livraison") return t("Ta commande est prête, elle part très vite avec le livreur.", "Votre commande est prête, elle part très vite avec le livreur.");
      return t("Ta commande est prête, tu peux venir la récupérer !", "Votre commande est prête, vous pouvez venir la récupérer !");
    case "en_livraison":
      return avecHeure
        ? t("Ta commande vient de partir avec le livreur 🛵 Elle arrive vers {heure}.", "Votre commande vient de partir avec le livreur 🛵 Elle arrive vers {heure}.")
        : t("Ta commande vient de partir avec le livreur 🛵 Elle arrive bientôt.", "Votre commande vient de partir avec le livreur 🛵 Elle arrive bientôt.");
    case "livree":
      return t("Ta commande a été livrée. Bon appétit ! 😋", "Votre commande a été livrée. Bon appétit ! 😋");
    case "annulee":
      return t("Ta commande {numero} a été annulée.", "Votre commande {numero} a été annulée.");
    case "reception": {
      const debut =
        mode === "livraison"
          ? t("Ta commande est bien arrivée ? 😊", "Votre commande est bien arrivée ? 😊")
          : t("Tout s'est bien passé avec ta commande ? 😊", "Tout s'est bien passé avec votre commande ? 😊");
      return `${debut} ${t(
        "S'il y a le moindre souci, réponds-moi ici et on s'en occupe. Et si tu t'es régalé, ton avis nous aide beaucoup : {lien_avis}",
        "S'il y a le moindre souci, répondez-moi ici et nous nous en occupons. Et si vous vous êtes régalé, votre avis nous aide beaucoup : {lien_avis}"
      )}`;
    }
    case "relance_paiement": {
      // Ton chaleureux et contextuel : rien n'est parti en cuisine tant que
      // le paiement obligatoire n'est pas fait.
      const attente =
        ctx.obligatoire === false
          ? t("Petit rappel : le paiement en ligne de ta commande {numero} ({montant}) n'est pas encore fait.", "Petit rappel : le paiement en ligne de votre commande {numero} ({montant}) n'est pas encore fait.")
          : t(
              "Ta commande {numero} ({montant}) n'est pas encore payée, donc rien n'est parti en cuisine. Elle t'attend quand tu veux !",
              "Votre commande {numero} ({montant}) n'est pas encore payée, donc rien n'est parti en cuisine. Elle vous attend quand vous voulez !"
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

const phrase = (s: string) => s.trim().replace(/[.\s]+$/, "");

// Texte final d'un message de suivi. Un texte personnalisé dont une variable
// n'a pas de valeur (heure inconnue, pas de motif…) est remplacé par le texte
// par défaut. Le motif, le remboursement, le livreur et le lien de suivi sont
// ajoutés quand le texte ne les place pas lui-même.
export function texteMessageSuivi(type: TypeMessageSuivi, d: DonneesSuivi, opts: { tutoiement: boolean; perso?: MessagesSuiviPerso | null }): string {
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
  };
  const ctx: ContexteDefaut = { obligatoire: d.obligatoire, jusqua: d.jusqua };
  const sansLien = (m: string) => (type === "reception" && !valeurs.lien_avis ? sansPhraseLienAvis(m) : m);
  const perso = opts.perso?.[type]?.trim() ? sansLien(opts.perso[type]!.trim()) : undefined;
  let modele = perso || sansLien(messageSuiviParDefaut(type, d.mode, tu, !!d.heure, ctx));
  let r = remplacer(modele, valeurs);
  if (r.manque && perso) {
    modele = sansLien(messageSuiviParDefaut(type, d.mode, tu, !!d.heure, ctx));
    r = remplacer(modele, valeurs);
  }
  let texte = r.texte.replace(/[ \t]{2,}/g, " ").trim();
  const place = (nom: string) => modele.includes(`{${nom}}`);
  if (type === "refusee" || type === "annulee") {
    if (valeurs.motif && !place("motif")) texte += ` ${tu ? "Raison" : "Raison"} : ${valeurs.motif}.`;
    if (d.rembourse) texte += tu ? " Ton paiement va t'être remboursé, le remboursement est en cours." : " Votre paiement va vous être remboursé, le remboursement est en cours.";
    if (type === "refusee" && !perso) texte += tu ? " Écris-moi si tu veux commander autre chose." : " Écrivez-moi si vous souhaitez commander autre chose.";
  }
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

export type CleModeleSuivi = "acceptee" | "refusee" | "prete" | "en_livraison" | "en_route" | "livree" | "relance_paiement";

export const CORPS_MODELES_SUIVI: Record<CleModeleSuivi, { tu: string; vous: string; exemples: Record<string, string> }> = {
  acceptee: {
    tu: "Bonne nouvelle, on a lancé la préparation de ta commande {{numero}} ! Heure prévue : {{heure}}. À tout de suite !",
    vous: "Bonne nouvelle, nous avons lancé la préparation de votre commande {{numero}} ! Heure prévue : {{heure}}. À tout de suite !",
    exemples: { numero: "#042", heure: "12:45" },
  },
  refusee: {
    tu: "Désolé, on ne peut pas prendre ta commande {{numero}} pour le moment. Raison : {{motif}}. Écris-nous si tu veux commander autre chose.",
    vous: "Désolés, nous ne pouvons pas prendre votre commande {{numero}} pour le moment. Raison : {{motif}}. Écrivez-nous si vous souhaitez commander autre chose.",
    exemples: { numero: "#042", motif: "plat en rupture" },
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
    tu: "Ta commande {{numero}} attend ton paiement ({{montant}}). Pour la régler : {{lien_paiement}} . Écris-nous si tu as besoin d'aide.",
    vous: "Votre commande {{numero}} attend votre paiement ({{montant}}). Pour la régler : {{lien_paiement}} . Écrivez-nous si vous avez besoin d'aide.",
    exemples: { numero: "#042", montant: "12,50 €", lien_paiement: "https://app.akilai.sn/api/restaurant/payer/4f6c2a" },
  },
};

export const nomModeleSuivi = (cle: CleModeleSuivi, tu: boolean) => `suivi_${cle}_${tu ? "tu" : "vous"}`;
export const CLES_MODELES_SUIVI = Object.keys(CORPS_MODELES_SUIVI) as CleModeleSuivi[];
