// ============================================================================
// Module Restaurant, R1-c (migration 046) : paiement en ligne avec le compte
// du restaurant. Partie sans dépendance serveur (interface, tests) :
// fournisseurs, guides pas à pas, champs des clés, détection du mode test,
// libellés des moyens de paiement. L'argent ne transite jamais par AkilAI :
// le lien de paiement est créé sur le compte du restaurant.
// ============================================================================

export type Fournisseur = "stripe" | "flutterwave" | "paydunya";
export const FOURNISSEURS_PAIEMENT: Fournisseur[] = ["stripe", "flutterwave", "paydunya"];
export type ModeNotification = "webhook" | "verification" | "signature";
export type ChoixEnLigne = "obligatoire" | "choix" | "non";

export type ChampCle = { cle: string; libelle: string; aide: string; placeholder: string; secret: boolean; facultatif?: boolean };

export type DefinitionFournisseur = {
  code: Fournisseur;
  nom: string;
  zone: string;
  moyens: string;
  devises: ("XOF" | "EUR")[];
  champs: ChampCle[];
  guide: { titre: string; etapes: string[] };
  tableau: string;
};

export const DEFINITIONS_PAIEMENT: Record<Fournisseur, DefinitionFournisseur> = {
  stripe: {
    code: "stripe",
    nom: "Stripe",
    zone: "France et Europe",
    moyens: "Carte bancaire, Apple Pay et Google Pay",
    devises: ["EUR", "XOF"],
    tableau: "https://dashboard.stripe.com",
    champs: [
      {
        cle: "cle",
        libelle: "Clé restreinte",
        aide: "Commence par rk_live_ (ou rk_test_ pour essayer). Les clés secrètes complètes (sk_…) sont refusées.",
        placeholder: "rk_live_…",
        secret: true,
      },
      {
        cle: "publiable",
        libelle: "Clé publiable",
        aide: "Commence par pk_live_ (ou pk_test_), du même compte et du même mode que la clé restreinte. Elle affiche le formulaire de paiement directement sur la page AkilAI ; sans elle, le client paie sur la page Stripe.",
        placeholder: "pk_live_…",
        secret: false,
        facultatif: true,
      },
    ],
    guide: {
      titre: "Créer une clé restreinte Stripe",
      etapes: [
        "Connectez-vous à dashboard.stripe.com. Pour essayer sans vrai paiement, activez d'abord le « Mode test » en haut à droite.",
        "Ouvrez Développeurs → Clés API, puis cliquez « Créer une clé restreinte ».",
        "Choisissez « Fournir cette clé à une autre application » si Stripe le demande, et nommez-la « AkilAI ».",
        "Dans la liste des autorisations, laissez tout sur « Aucune », sauf : Checkout Sessions → « Écriture ».",
        "Recommandé : Webhook Endpoints → « Écriture ». AkilAI crée alors lui-même l'adresse de notification : la commande passe « Payée » dès le paiement. Sans cette autorisation, AkilAI vérifie le paiement toutes les minutes.",
        "Facultatif : PaymentIntents → « Lecture », pour afficher le moyen utilisé (carte, Apple Pay…) sur la commande.",
        "Recommandé : Refunds → « Écriture ». Une commande payée puis refusée ou annulée est alors remboursée automatiquement ; sans cette autorisation, vous la remboursez depuis Stripe.",
        "Recommandé : Payment Method Domains → « Écriture ». AkilAI enregistre alors la page de paiement AkilAI pour Apple Pay et Google Pay.",
        "Cliquez « Créer une clé », copiez la clé qui commence par rk_ et collez-la ci-dessous.",
        "Recommandé : dans Développeurs → Clés API, copiez aussi la « Clé publiable » (pk_live_…, ou pk_test_… en mode test) et collez-la ci-dessous. Le client paie alors sans quitter la page AkilAI.",
        "Apple Pay et Google Pay s'affichent automatiquement s'ils sont actifs dans Paramètres → Moyens de paiement de votre compte Stripe.",
      ],
    },
  },
  flutterwave: {
    code: "flutterwave",
    nom: "Flutterwave",
    zone: "Sénégal et Afrique",
    moyens: "Mobile Money (Orange Money, Free Money, Wave selon votre compte) et carte",
    devises: ["XOF"],
    tableau: "https://app.flutterwave.com/dashboard/transactions/list",
    champs: [
      {
        cle: "cle",
        libelle: "Clé secrète",
        aide: "Commence par FLWSECK- (ou FLWSECK_TEST- pour essayer).",
        placeholder: "FLWSECK-…",
        secret: true,
      },
      {
        cle: "hash",
        libelle: "Hash secret des webhooks",
        aide: "Un mot de passe que vous choisissez (20 caractères ou plus), saisi à l'identique dans Flutterwave et ici. Il prouve que la notification vient bien de Flutterwave.",
        placeholder: "Votre hash secret",
        secret: true,
      },
    ],
    guide: {
      titre: "Connecter votre compte Flutterwave",
      etapes: [
        "Connectez-vous à app.flutterwave.com. Pour essayer sans vrai paiement, passez en « Test mode » (interrupteur en haut).",
        "Ouvrez Settings → API Keys et copiez la « Secret Key » (FLWSECK-…). Ne partagez jamais cette clé ailleurs.",
        "Ouvrez Settings → Webhooks. Dans « URL », collez l'adresse de notification affichée ci-dessous.",
        "Dans « Secret hash », inventez un mot de passe long (20 caractères ou plus) et notez-le.",
        "Cochez « Receive webhook response in JSON format » si l'option existe, puis enregistrez.",
        "Collez ci-dessous la clé secrète et le même hash secret, puis cliquez « Vérifier et connecter ».",
        "Les moyens proposés au client (Orange Money, Free Money, Wave, carte) sont ceux activés sur votre compte Flutterwave.",
      ],
    },
  },
  paydunya: {
    code: "paydunya",
    nom: "PayDunya",
    zone: "Sénégal",
    moyens: "Wave, Orange Money, Free Money et carte selon votre compte",
    devises: ["XOF"],
    tableau: "https://paydunya.com/dashboard",
    champs: [
      { cle: "master", libelle: "Clé principale (Master Key)", aide: "Identique en mode test et en production.", placeholder: "Master Key", secret: true },
      { cle: "prive", libelle: "Clé privée", aide: "Commence par live_private_ (ou test_private_ pour essayer).", placeholder: "live_private_…", secret: true },
      { cle: "jeton", libelle: "Token", aide: "Commence par live_ (ou test_).", placeholder: "Token", secret: true },
    ],
    guide: {
      titre: "Connecter votre compte PayDunya",
      etapes: [
        "Connectez-vous à paydunya.com et ouvrez « Intégrez notre API » (ou Paramètres → Applications).",
        "Créez une application « AkilAI » (type « Site web ») si vous n'en avez pas encore.",
        "Pour essayer sans vrai paiement, choisissez le mode « Test » de l'application ; passez en « Production » quand tout fonctionne.",
        "Copiez la Master Key, la clé privée et le token de l'application.",
        "Collez-les ci-dessous puis cliquez « Vérifier et connecter ». AkilAI donne lui-même à PayDunya l'adresse de notification de chaque paiement.",
        "Les moyens proposés au client (Wave, Orange Money, Free Money, carte) sont ceux activés sur votre compte PayDunya.",
      ],
    },
  },
};

export const nomFournisseur = (f: string | null | undefined) => (f && f in DEFINITIONS_PAIEMENT ? DEFINITIONS_PAIEMENT[f as Fournisseur].nom : "Paiement en ligne");

// Mode test d'après la forme des clés (aucun appel réseau).
export function modeTestDepuisCles(f: Fournisseur, cles: Record<string, string>): boolean {
  if (f === "stripe") return /^rk_test_/.test(cles.cle ?? "");
  if (f === "flutterwave") return /^FLWSECK_TEST-/.test(cles.cle ?? "");
  return /^test_/.test(cles.prive ?? "") || /^test_/.test(cles.jeton ?? "");
}

// Validation de la forme des clés avant tout appel au fournisseur.
export function validerClesForme(f: Fournisseur, brut: unknown): Record<string, string> | string {
  const o = brut && typeof brut === "object" ? (brut as Record<string, unknown>) : {};
  const v: Record<string, string> = {};
  for (const champ of DEFINITIONS_PAIEMENT[f].champs) {
    const s = typeof o[champ.cle] === "string" ? (o[champ.cle] as string).trim() : "";
    if (!s && champ.facultatif) continue;
    if (!s) return `Indiquez : ${champ.libelle}.`;
    if (s.length > 300 || /\s/.test(s)) return `${champ.libelle} : valeur invalide (sans espace).`;
    v[champ.cle] = s;
  }
  if (f === "stripe") {
    if (/^sk_/.test(v.cle)) return "Cette clé est une clé secrète complète (sk_…). Créez une clé restreinte (rk_…) avec seulement les autorisations indiquées : c'est plus sûr pour votre compte.";
    if (/^pk_/.test(v.cle)) return "Cette clé est une clé publiable (pk_…). Il faut une clé restreinte (rk_…).";
    if (!/^rk_(live|test)_[A-Za-z0-9]{10,}$/.test(v.cle)) return "La clé restreinte Stripe commence par rk_live_ ou rk_test_.";
    if (v.publiable) {
      const erreur = erreurClePubliable(v.publiable, v.cle);
      if (erreur) return erreur;
    }
  }
  if (f === "flutterwave") {
    if (!/^FLWSECK(_TEST)?-[A-Za-z0-9-]{10,}$/.test(v.cle)) return "La clé secrète Flutterwave commence par FLWSECK- ou FLWSECK_TEST-.";
    if (v.hash.length < 20) return "Choisissez un hash secret d'au moins 20 caractères.";
  }
  if (f === "paydunya") {
    const prive = /^(test|live)_private_/.test(v.prive);
    if (!prive) return "La clé privée PayDunya commence par live_private_ ou test_private_.";
    const testPrive = v.prive.startsWith("test_");
    if (/^(test|live)_/.test(v.jeton) && v.jeton.startsWith("test_") !== testPrive) return "La clé privée et le token doivent être tous les deux en mode test, ou tous les deux en production.";
  }
  return v;
}

// Aperçu masqué (jamais la clé entière) : préfixe court + 4 derniers caractères.
export function apercuCle(cle: string) {
  if (cle.length <= 12) return "••••";
  const prefixe = cle.match(/^(rk_(?:live|test)_|FLWSECK(?:_TEST)?-|(?:test|live)_private_)/)?.[0] ?? "";
  return `${prefixe}••••${cle.slice(-4)}`;
}

export const LIBELLE_NOTIFICATION: Record<ModeNotification, string> = {
  webhook: "Notification automatique (adresse créée sur votre compte)",
  signature: "Notification signée par le fournisseur",
  verification: "Vérification du paiement toutes les minutes",
};

export const CHOIX_EN_LIGNE: { code: ChoixEnLigne; libelle: string; aide: string }[] = [
  { code: "non", libelle: "Non proposé", aide: "Les moyens de paiement ci-dessus seulement." },
  { code: "choix", libelle: "Au choix du client", aide: "Le client peut payer en ligne ou avec un autre moyen accepté. La commande arrive tout de suite." },
  { code: "obligatoire", libelle: "Paiement en ligne obligatoire avant l'envoi en cuisine", aide: "La commande n'arrive sur l'écran Commandes qu'une fois payée." },
];

export const DELAIS_LIEN = [15, 30, 45, 60, 90, 120];
export const DELAI_LIEN_DEFAUT = 30;
// Relance d'un lien de paiement non payé (migration 059) : minutes après la
// validation de la commande, une seule fois, avant l'expiration du lien.
export const DELAIS_RAPPEL_PAIEMENT = [5, 10, 15, 20, 30, 45, 60];
export const RAPPEL_PAIEMENT_DEFAUT = 10;

// Moyen de paiement lisible depuis le code renvoyé par le fournisseur.
export function libelleMoyen(code: string | null | undefined): string | null {
  if (!code) return null;
  const c = code.toLowerCase();
  if (c.includes("apple")) return "Apple Pay";
  if (c.includes("google")) return "Google Pay";
  if (c.includes("wave")) return "Wave";
  if (c.includes("orange")) return "Orange Money";
  if (c.includes("free")) return "Free Money";
  if (c.includes("mobilemoney") || c.includes("mobile_money") || c.includes("momo")) return "Mobile Money";
  if (c.includes("card") || c.includes("carte")) return "Carte bancaire";
  if (c.includes("ussd")) return "USSD";
  if (c.includes("bank") || c.includes("virement")) return "Virement";
  return code.length <= 40 ? code : code.slice(0, 40);
}

// Montant au format attendu par le fournisseur : Stripe en plus petite unité
// (centimes pour l'euro ; le franc CFA n'a pas de décimales).
export function montantStripe(montant: number, devise: "XOF" | "EUR") {
  return devise === "EUR" ? Math.round(montant * 100) : Math.round(montant);
}

// Paragraphe fixe ajouté par le serveur à la réponse de l'assistant.
export function texteLienPaiement(e: { url: string; montant: string; minutes: number; obligatoire: boolean; test: boolean; langue?: "fr" | "en"; boutique?: boolean }) {
  if (e.langue === "en") {
    return [
      `To pay ${e.montant} online: ${e.url}`,
      e.obligatoire ? `The link is valid for ${e.minutes} minutes. Your order goes to the kitchen as soon as the payment is confirmed.` : `The link is valid for ${e.minutes} minutes.`,
      ...(e.test ? ["(Test mode: no real payment.)"] : []),
    ].join("\n");
  }
  return [
    `Pour payer ${e.montant} en ligne : ${e.url}`,
    e.obligatoire ? `Le lien est valable ${e.minutes} minutes. ${e.boutique ? "Je prépare la commande" : "Votre commande part en cuisine"} dès que le paiement est confirmé.` : `Le lien est valable ${e.minutes} minutes.`,
    ...(e.test ? ["(Mode test : aucun vrai paiement.)"] : []),
  ].join("\n");
}

// Commandes encore concernées par la relance du paiement.
export const STATUTS_RAPPEL_PAIEMENT = ["attente_paiement", "nouvelle", "acceptee", "en_preparation", "prete", "en_livraison"];

// Instant de la relance : rappel_minutes après la création du lien, et
// toujours avant son expiration (au plus tard 2 minutes avant).
export function instantRappelPaiement(creeLe: string, expireLe: string, rappelMinutes: number): number {
  const debut = Date.parse(creeLe);
  const fin = Date.parse(expireLe);
  return Math.min(debut + rappelMinutes * 60_000, fin - 2 * 60_000);
}

// Texte de la relance (le bouton « Payer » l'accompagne sur WhatsApp ; le
// lien n'est pas recopié dans le texte).
export function texteRappelPaiement(v: { numero: string; montant: string; jusqua: string; obligatoire: boolean; tutoiement: boolean }): string {
  const tu = v.tutoiement;
  const attente = v.obligatoire
    ? `${tu ? "Ta" : "Votre"} commande ${v.numero} attend ${tu ? "ton" : "votre"} paiement (${v.montant}) pour partir en cuisine.`
    : `Le paiement en ligne de ${tu ? "ta" : "votre"} commande ${v.numero} (${v.montant}) n'est pas encore fait.`;
  return `${attente} ${tu ? "Touche" : "Touchez"} « Payer » ci-dessous : le lien est valable jusqu'à ${v.jusqua}.`;
}

// --- Clé publiable Stripe (page de paiement AkilAI, migration 075) ------------------------------------------------------

// Partie « compte » des clés Stripe actuelles : pk_test_51<compte…>, la
// même pour les clés publiable, secrète et restreintes d'un compte. Les
// anciennes clés (sans « 5 » après le mode) ne permettent pas la comparaison.
export function compteDeCleStripe(cle: string): string | null {
  return cle.match(/^(?:pk|rk|sk)_(?:live|test)_5([A-Za-z0-9]{12})/)?.[1] ?? null;
}

export function erreurClePubliable(pk: string, rk: string | null | undefined): string | null {
  const p = pk.trim();
  if (/^(sk|rk)_/.test(p)) return "Cette clé n'est pas la clé publiable : copiez celle qui commence par pk_live_ (ou pk_test_).";
  if (!/^pk_(live|test)_[A-Za-z0-9]{10,}$/.test(p)) return "La clé publiable Stripe commence par pk_live_ ou pk_test_.";
  if (!rk) return null;
  const testPk = p.startsWith("pk_test_");
  const testRk = rk.startsWith("rk_test_");
  if (testPk !== testRk) {
    return testPk
      ? "La clé publiable est en mode test et la clé restreinte en production : utilisez deux clés du même mode."
      : "La clé publiable est en production et la clé restreinte en mode test : utilisez deux clés du même mode.";
  }
  const a = compteDeCleStripe(p);
  const b = compteDeCleStripe(rk);
  if (a && b && a !== b) return "Ces deux clés viennent de deux comptes Stripe différents : copiez la clé publiable du compte de la clé restreinte.";
  return null;
}

