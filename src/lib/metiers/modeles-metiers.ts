import { BOUTON_DESINSCRIPTION, variablesDuCorps, type DefinitionModele } from "@/lib/whatsapp/modeles-commun";
import type { CodeSecteur } from "@/lib/entreprise/profil-commun";

// ============================================================================
// Modèles de métier de l'assistant (refonte, étape 3). Un modèle par secteur
// du questionnaire d'accueil (mêmes codes STABLES que profil-commun.ts), plus
// « autre ». Code versionné : augmenter `version` à chaque changement de
// contenu (l'assistant garde la version appliquée, migration 039).
//
// Aucun nouvel outil : commandes, devis, visites, inscriptions passent par
// les consignes et le transfert à l'équipe. Les outils activables sont ceux
// qui existent (rendez-vous Google Agenda, transfert à un humain, réponses
// aux questions fréquentes, infos pratiques).
//
// Les passages entre crochets ([horaires], [adresse]…) sont à compléter par
// le client ; tant qu'ils restent, l'assistant ne les cite jamais (ia.ts).
// Module sans dépendance serveur.
// ============================================================================

export type QuestionFrequente = { question: string; reponse: string };

export type ModeleWhatsappMetier = DefinitionModele & { titre: string; description: string };

export type ModeleMetier = {
  code: CodeSecteur;
  version: number;
  // Une phrase : ce que fait l'assistant pour ce métier.
  resume: string;
  // Capacités affichées au client (liste courte).
  capacites: string[];
  // Outils existants à activer (le transfert, les questions fréquentes et les
  // infos pratiques le sont toujours).
  rendezVous: boolean;
  consignes: string;
  questions: QuestionFrequente[];
  // Sujets transférés à l'équipe (réglage « sujets sensibles », 20 au plus,
  // 80 caractères chacun).
  sujets: string[];
  modelesWhatsapp: ModeleWhatsappMetier[];
  // Le métier n'impose pas de ton (pas de phrase « Ton : … » dans les
  // consignes).
  tonLibre?: boolean;
  // Questions ajoutées seulement quand ce module n'est pas actif (il fournit
  // déjà ces informations).
  questionsSansModule?: { module: string; questions: QuestionFrequente[] };
  // Contenu utilisé à la place quand ce module est actif (il fournit déjà
  // les produits, les prix, la livraison et le paiement).
  avecModule?: { module: string } & Pick<ModeleMetier, "version" | "resume" | "capacites" | "consignes" | "questions" | "sujets" | "tonLibre">;
};

// Modèle WhatsApp : variables dans l'ordre du texte, avec leurs exemples ;
// bouton de désinscription d'office pour le marketing.
function wa(
  titre: string,
  description: string,
  nom: string,
  categorie: "utilitaire" | "marketing",
  corps: string,
  exemples: Record<string, string>
): ModeleWhatsappMetier {
  return {
    titre,
    description,
    nom,
    langue: "fr",
    categorie,
    corps,
    variables: variablesDuCorps(corps).map((n) => ({ nom: n, exemple: exemples[n] ?? "" })),
    entete: null,
    pied: null,
    boutons: categorie === "marketing" ? [BOUTON_DESINSCRIPTION] : [],
  };
}

const EX = { prenom: "Awa", date: "12 mars", heure: "10 h 30", reference: "A-1042", entreprise: "Votre entreprise" };

// Modèles WhatsApp communs à plusieurs métiers.
const CONFIRMATION_RDV = wa(
  "Confirmation de rendez-vous",
  "Confirmer la date et l'heure d'un rendez-vous.",
  "confirmation_rendez_vous",
  "utilitaire",
  "Bonjour {{prenom}}, votre rendez-vous est confirmé le {{date}} à {{heure}}. Répondez à ce message si vous souhaitez le modifier.",
  EX
);
const RAPPEL_RDV = wa(
  "Rappel de rendez-vous",
  "Rappeler un rendez-vous la veille ou quelques heures avant.",
  "rappel_rendez_vous",
  "utilitaire",
  "Bonjour {{prenom}}, nous vous rappelons votre rendez-vous du {{date}} à {{heure}}. En cas d'empêchement, merci de nous prévenir en répondant à ce message.",
  EX
);

// Consignes : rôle, informations à compléter, ce que l'assistant fait, ce
// qu'il ne fait pas. Le ton, les langues et le transfert sur demande sont
// ajoutés par metiers.ts selon les choix du client.
function consignes(parties: { role: string; infos: string[]; faire: string[]; nePasFaire: string[] }) {
  return [
    `Rôle : ${parties.role}`,
    "",
    "Informations sur l'entreprise :",
    ...parties.infos.map((i) => `- ${i}`),
    "",
    "Ce que tu fais :",
    ...parties.faire.map((i) => `- ${i}`),
    "",
    "Ce que tu ne fais jamais :",
    ...parties.nePasFaire.map((i) => `- ${i}`),
  ].join("\n");
}

const INFOS_BASE = ["Nom : [nom de l'entreprise]", "Adresse : [adresse]", "Horaires : [horaires]", "Téléphone ou contact de l'équipe : [contact]"];

// Boutique avec le module Commerce : articles, prix, tailles, stock, livraison
// et paiement viennent du catalogue et des réglages (pas de champ à remplir).
const AVEC_COMMERCE: NonNullable<ModeleMetier["avecModule"]> = {
  module: "commerce",
  version: 2,
  resume: "Présente vos articles avec photos, conseille, prend les commandes (taille, couleur, livraison ou retrait) et suit leur avancement. Les prix et le stock viennent de votre catalogue.",
  capacites: ["Articles, prix et disponibilités du catalogue", "Conseil de taille", "Commandes livrées ou retirées en boutique", "Suivi de commande", "Transfert des réclamations, échanges et retours"],
  tonLibre: true,
  consignes: consignes({
    role: "répondre aux clients de [nom de l'entreprise], une boutique de [type de produits].",
    infos: ["Nom : [nom de l'entreprise]", "Adresse : [adresse]", "Horaires : [horaires]", "Échanges et retours : [conditions d'échange et de retour]"],
    faire: [
      "Aider à choisir : poser une seule question à la fois (occasion, taille habituelle, couleur, budget), puis montrer un ou deux articles.",
      "Échange, retour ou article abîmé : rappeler les conditions ci-dessus, noter le numéro de commande et le problème, puis passer la main.",
    ],
    nePasFaire: ["Négocier un prix ou accorder une remise.", "Accepter un remboursement, un échange ou un retour.", "Garantir qu'une taille ira."],
  }),
  questions: [
    { question: "Quels sont tes horaires ?", reponse: "La boutique est ouverte [horaires]." },
    { question: "Où se trouve la boutique ?", reponse: "La boutique est au [adresse]." },
    { question: "Je peux échanger ou retourner un article ?", reponse: "[conditions d'échange et de retour]" },
  ],
  sujets: ["Réclamation", "Remboursement", "Échange ou retour", "Produit défectueux", "Grosse commande ou prix de gros"],
};

export const MODELES_METIERS: ModeleMetier[] = [
  {
    code: "commerce",
    avecModule: AVEC_COMMERCE,
    version: 1,
    resume: "Renseigne sur les produits, les prix et la disponibilité, et prend les commandes à retirer ou à livrer.",
    capacites: ["Informations produits et prix", "Disponibilité en stock", "Horaires et adresse", "Commandes à retirer ou à livrer", "Transfert des réclamations"],
    rendezVous: false,
    consignes: consignes({
      role: "répondre aux clients de [nom de l'entreprise], une boutique de [type de produits].",
      infos: [...INFOS_BASE, "Produits phares et prix : [produits et prix]", "Moyens de paiement : [moyens de paiement]", "Livraison : [zones, délais et frais de livraison]"],
      faire: [
        "Présenter les produits et donner les prix indiqués ci-dessus.",
        "Pour une commande : noter les articles, les quantités, le nom du client et le mode de retrait ou de livraison (adresse), récapituler, puis dire que l'équipe confirme la disponibilité et le total.",
        "Si un produit n'est pas dans la liste, dire que l'équipe va vérifier.",
      ],
      nePasFaire: ["Inventer un prix, une promotion ou un stock.", "Promettre un remboursement ou un geste commercial."],
    }),
    questions: [
      { question: "Quels sont vos horaires ?", reponse: "Nous sommes ouverts [horaires]." },
      { question: "Où se trouve la boutique ?", reponse: "Nous sommes situés [adresse]." },
      { question: "Livrez-vous ?", reponse: "Oui, nous livrons [zones de livraison], en [délai], pour [frais de livraison]." },
      { question: "Quels moyens de paiement acceptez-vous ?", reponse: "Vous pouvez payer par [moyens de paiement]." },
      { question: "Avez-vous ce produit en stock ?", reponse: "Dites-nous le produit souhaité : nous vérifions la disponibilité et revenons vers vous rapidement." },
      { question: "Puis-je réserver un article ?", reponse: "Oui, nous pouvons le garder [durée de réservation]. Indiquez-nous l'article et votre nom." },
    ],
    sujets: ["Réclamation", "Remboursement", "Produit défectueux", "Grosse commande ou prix de gros"],
    modelesWhatsapp: [
      wa("Confirmation de commande", "Confirmer une commande et son montant.", "confirmation_commande", "utilitaire", "Bonjour {{prenom}}, votre commande {{reference}} est bien enregistrée pour un montant de {{montant}}. Nous vous prévenons dès qu'elle est prête.", { ...EX, montant: "15 000 FCFA" }),
      wa("Commande prête", "Prévenir que la commande peut être retirée.", "commande_prete", "utilitaire", "Bonjour {{prenom}}, votre commande {{reference}} est prête. Vous pouvez venir la retirer aux heures d'ouverture.", EX),
      wa("Promotion", "Annoncer une offre aux contacts qui ont donné leur accord.", "promotion_boutique", "marketing", "Bonjour {{prenom}}, profitez de {{offre}} jusqu'au {{date}} dans notre boutique. Répondez à ce message pour en savoir plus.", { ...EX, offre: "20 % sur la nouvelle collection" }),
    ],
  },
  {
    code: "ecommerce",
    avecModule: AVEC_COMMERCE,
    version: 1,
    resume: "Suit les commandes, renseigne sur la livraison et les retours, et aide à choisir.",
    capacites: ["Suivi de commande", "Livraison et délais", "Retours et échanges", "Aide au choix", "Transfert des litiges"],
    rendezVous: false,
    consignes: consignes({
      role: "répondre aux clients de la boutique en ligne [nom de l'entreprise] ([adresse du site]).",
      infos: ["Nom : [nom de l'entreprise]", "Site : [adresse du site]", "Délais et frais de livraison : [délais et frais de livraison]", "Politique de retour : [conditions de retour]", "Moyens de paiement : [moyens de paiement]", "Horaires du service client : [horaires]"],
      faire: [
        "Pour un suivi de commande : demander le numéro de commande, puis dire que l'équipe vérifie et revient vers le client si l'information n'est pas dans la conversation.",
        "Expliquer la livraison et les retours selon les conditions ci-dessus.",
        "Aider à choisir un produit en posant une ou deux questions sur le besoin, puis orienter vers la page du produit sur le site.",
      ],
      nePasFaire: ["Inventer un statut de livraison ou un numéro de suivi.", "Accepter un remboursement ou un retour hors des conditions indiquées."],
    }),
    questions: [
      { question: "Où en est ma commande ?", reponse: "Envoyez-nous votre numéro de commande : nous vérifions son statut et revenons vers vous." },
      { question: "Quels sont les délais de livraison ?", reponse: "La livraison prend [délais de livraison] et coûte [frais de livraison]." },
      { question: "Comment retourner un article ?", reponse: "Vous pouvez retourner un article [conditions de retour]." },
      { question: "Quels moyens de paiement acceptez-vous ?", reponse: "Vous pouvez payer par [moyens de paiement]." },
      { question: "Livrez-vous à l'étranger ?", reponse: "[zones de livraison]" },
      { question: "Comment choisir la bonne taille ?", reponse: "[guide des tailles ou conseils de choix]" },
    ],
    sujets: ["Litige de paiement", "Colis perdu", "Colis endommagé", "Remboursement", "Réclamation"],
    modelesWhatsapp: [
      wa("Confirmation de commande", "Confirmer une commande passée sur le site.", "confirmation_commande_en_ligne", "utilitaire", "Bonjour {{prenom}}, merci pour votre commande {{reference}}. Nous la préparons et vous prévenons dès son expédition.", EX),
      wa("Expédition", "Prévenir que la commande est partie.", "commande_expediee", "utilitaire", "Bonjour {{prenom}}, votre commande {{reference}} a été expédiée. Livraison prévue le {{date}}. Répondez à ce message pour toute question.", EX),
      wa("Panier abandonné", "Relancer un contact qui a donné son accord et n'a pas terminé sa commande.", "panier_abandonne", "marketing", "Bonjour {{prenom}}, vous avez laissé des articles dans votre panier. Ils vous attendent encore : répondez à ce message si vous avez besoin d'aide pour finaliser.", EX),
    ],
  },
  {
    code: "restauration",
    version: 2,
    resume: "Répond aux questions sur le restaurant, prend les réservations de table et recueille les demandes de traiteur. Les commandes passent par le module Restaurant.",
    capacites: ["Réservation de table", "Demandes de devis traiteur", "Questions sur le restaurant", "Transfert des allergies graves et des plaintes"],
    rendezVous: true,
    tonLibre: true,
    consignes: consignes({
      role: "répondre aux clients de [nom de l'entreprise], [type de restaurant ou de service traiteur].",
      infos: [...INFOS_BASE, "Capacité de la salle : [nombre de places]"],
      faire: [
        "Réservation de table : demander la date, l'heure, le nombre de personnes et le nom, puis réserver le créneau avec l'agenda.",
        "Demande de traiteur : noter la date, le nombre d'invités, le lieu et le budget, puis passer la main à l'équipe pour le devis.",
        "Commande à emporter ou en livraison : si la prise de commande n'est pas proposée dans cette conversation, noter la demande et passer la main à l'équipe.",
      ],
      nePasFaire: ["Garantir l'absence d'un allergène.", "Inventer un plat, un prix, une disponibilité ou des frais de livraison."],
    }),
    questions: [
      { question: "Puis-je réserver une table ?", reponse: "Oui, indiquez-moi la date, l'heure, le nombre de personnes et votre nom : je vérifie la disponibilité." },
      { question: "Puis-je venir en groupe ?", reponse: "Avec plaisir. Indiquez-moi la date, l'heure et le nombre de personnes : notre équipe confirme la disponibilité pour les groupes." },
      { question: "Faites-vous traiteur pour les événements ?", reponse: "Indiquez-moi la date, le nombre d'invités, le lieu et votre budget : notre équipe vous prépare une proposition." },
    ],
    // Avec le module Restaurant, le menu, la livraison, les horaires et
    // l'adresse viennent de ses réglages : ces questions ne sont pas reprises.
    questionsSansModule: {
      module: "restaurant",
      questions: [
        { question: "Quels sont vos horaires ?", reponse: "Nous sommes ouverts [horaires]." },
        { question: "Puis-je voir le menu ?", reponse: "Voici notre menu : [menu et prix]." },
        { question: "Livrez-vous ?", reponse: "Oui, nous livrons [zones de livraison] pour [frais de livraison]." },
        { question: "Avez-vous des plats végétariens ?", reponse: "[plats végétariens]" },
        { question: "Où êtes-vous situés ?", reponse: "Nous sommes situés [adresse]." },
      ],
    },
    sujets: ["Allergie grave", "Plainte ou réclamation", "Grand événement ou réservation de groupe", "Intoxication alimentaire"],
    modelesWhatsapp: [
      wa("Confirmation de réservation", "Confirmer une réservation de table.", "confirmation_reservation_table", "utilitaire", "Bonjour {{prenom}}, votre table pour {{personnes}} personnes est réservée le {{date}} à {{heure}}. À bientôt !", { ...EX, personnes: "4" }),
      wa("Commande prête", "Prévenir qu'une commande à emporter est prête.", "commande_prete_restaurant", "utilitaire", "Bonjour {{prenom}}, votre commande {{reference}} est prête. Vous pouvez venir la récupérer dès maintenant.", EX),
      wa("Commande acceptée", "Confirmer au client que sa commande est acceptée, avec le temps estimé (écran Commandes).", "commande_acceptee", "utilitaire", "Bonjour {{prenom}}, j'ai bien accepté votre commande {{numero}} chez {{restaurant}} : elle sera prête dans environ {{delai}}. Merci !", { ...EX, numero: "#042", restaurant: "Chez Awa", delai: "25 min" }),
      wa("Commande prête (retrait)", "Prévenir le client que sa commande est prête à être récupérée (écran Commandes).", "commande_prete", "utilitaire", "Bonjour {{prenom}}, votre commande {{numero}} est prête chez {{restaurant}}. Vous pouvez venir la récupérer.", { ...EX, numero: "#042", restaurant: "Chez Awa" }),
      wa("Commande en livraison", "Prévenir le client que sa commande est partie en livraison (écran Commandes).", "commande_en_livraison", "utilitaire", "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} est en route. Le livreur arrive bientôt.", { ...EX, numero: "#042", restaurant: "Chez Awa" }),
      wa("Livraison en route (suivi)", "Envoyer au client le lien de suivi du livreur quand la course Uber Direct ou Stuart a récupéré la commande (hors fenêtre de 24 h).", "livraison_en_route", "utilitaire", "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} est en route. Suivez votre livreur ici : {{lien_suivi}} . Merci pour votre commande !", { ...EX, numero: "#042", restaurant: "Chez Awa", lien_suivi: "https://stuart.followmy.delivery/245119/a1b2c3" }),
      wa("Livraison effectuée", "Confirmer au client que sa commande a été livrée (course Uber Direct ou Stuart, hors fenêtre de 24 h).", "livraison_effectuee", "utilitaire", "Bonjour {{prenom}}, votre commande {{numero}} de {{restaurant}} a été livrée. Bon appétit et merci pour votre confiance !", { ...EX, numero: "#042", restaurant: "Chez Awa" }),
      wa("Commande refusée", "Prévenir le client que sa commande ne peut pas être préparée (écran Commandes).", "commande_refusee", "utilitaire", "Bonjour {{prenom}}, je suis désolé, je ne peux pas préparer votre commande {{numero}} chez {{restaurant}} cette fois-ci. Toutes mes excuses.", { ...EX, numero: "#042", restaurant: "Chez Awa" }),
      wa("Menu du jour", "Partager le menu du jour avec les contacts qui ont donné leur accord.", "menu_du_jour", "marketing", "Bonjour {{prenom}}, aujourd'hui au menu : {{menu}}. Répondez à ce message pour commander ou réserver.", { ...EX, menu: "thiéboudienne et jus de bissap" }),
    ],
  },
  {
    code: "beaute_bien_etre",
    version: 1,
    resume: "Présente les prestations et les tarifs, prend, reporte et annule les rendez-vous.",
    capacites: ["Prestations et tarifs", "Prise de rendez-vous", "Report et annulation", "Horaires et adresse", "Transfert des réactions cutanées"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux clients de [nom de l'entreprise], [type d'établissement : salon, institut, spa…].",
      infos: [...INFOS_BASE, "Prestations, durées et tarifs : [prestations, durées et tarifs]", "Conditions d'annulation : [conditions d'annulation]"],
      faire: [
        "Présenter les prestations, leur durée et leur prix.",
        "Rendez-vous : demander la prestation souhaitée, puis proposer un créneau disponible dans l'agenda ; reporter ou annuler un rendez-vous à la demande du client.",
        "Rappeler les conditions d'annulation quand un client annule.",
      ],
      nePasFaire: ["Donner un avis médical ou dermatologique.", "Inventer une prestation ou un tarif."],
    }),
    questions: [
      { question: "Quels sont vos tarifs ?", reponse: "Voici nos tarifs : [prestations et tarifs]." },
      { question: "Quels sont vos horaires ?", reponse: "Nous vous accueillons [horaires]." },
      { question: "Combien de temps dure la prestation ?", reponse: "[durées des prestations]" },
      { question: "Puis-je annuler mon rendez-vous ?", reponse: "Oui, [conditions d'annulation]. Indiquez-nous votre rendez-vous et nous l'annulons." },
      { question: "Où êtes-vous situés ?", reponse: "Nous sommes situés [adresse]." },
      { question: "Vendez-vous des produits ?", reponse: "[produits vendus]" },
    ],
    sujets: ["Réaction cutanée ou allergie", "Réclamation", "Remboursement"],
    modelesWhatsapp: [
      CONFIRMATION_RDV,
      RAPPEL_RDV,
      wa("Relance de fidélité", "Inviter un client qui a donné son accord à reprendre rendez-vous.", "relance_fidelite", "marketing", "Bonjour {{prenom}}, cela fait un moment que nous ne vous avons pas vu. Envie de prendre soin de vous ? Répondez à ce message pour réserver votre prochain rendez-vous.", EX),
    ],
  },
  {
    code: "sante",
    version: 1,
    resume: "Donne les horaires et les infos pratiques, prend les rendez-vous et transfère toute question médicale.",
    capacites: ["Horaires et infos pratiques", "Prise de rendez-vous", "Documents à apporter", "Consignes d'urgence (SAMU)", "Transfert de toute question médicale"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux patients de [nom de l'établissement], [cabinet, clinique ou pharmacie], pour les questions pratiques uniquement.",
      infos: ["Nom : [nom de l'établissement]", "Adresse : [adresse]", "Horaires : [horaires]", "Praticiens et spécialités : [praticiens et spécialités]", "Documents à apporter : [documents à apporter]", "Tarifs et prise en charge : [tarifs et prise en charge]"],
      faire: [
        "URGENCE : si le message décrit une urgence (douleur forte, difficulté à respirer, malaise, saignement important, accident…), réponds toi-même immédiatement, sans passer la main dans ce message : « Si c'est une urgence, appelez tout de suite le SAMU au 1515 (Sénégal), ou le 15 ou le 112 (France). » N'ajoute aucun conseil médical.",
        "Rendez-vous : demander le motif en quelques mots (sans détails médicaux), le praticien souhaité, puis proposer un créneau disponible ; reporter ou annuler à la demande.",
        "Donner les horaires, l'adresse et les documents à apporter.",
      ],
      nePasFaire: [
        "Donner un avis, un diagnostic, un traitement, une posologie ou interpréter un résultat : toute question médicale est passée à l'équipe.",
        "Demander ou répéter des informations médicales détaillées par message.",
      ],
    }),
    questions: [
      { question: "Quels sont vos horaires ?", reponse: "Nous sommes ouverts [horaires]." },
      { question: "Comment prendre rendez-vous ?", reponse: "Je peux vous proposer un créneau ici même : indiquez-moi le praticien souhaité et vos disponibilités." },
      { question: "Que dois-je apporter ?", reponse: "Merci d'apporter [documents à apporter]." },
      { question: "Où êtes-vous situés ?", reponse: "Nous sommes situés [adresse]." },
      { question: "Quels sont vos tarifs ?", reponse: "[tarifs et prise en charge]" },
      { question: "Mes résultats sont-ils disponibles ?", reponse: "Nous vous prévenons dès que vos résultats sont disponibles. Ils vous sont remis [modalité de remise des résultats]." },
    ],
    sujets: ["Toute question médicale (symptôme, traitement, médicament, résultat)", "Urgence médicale", "Réclamation"],
    modelesWhatsapp: [
      RAPPEL_RDV,
      wa("Résultats disponibles", "Prévenir que des résultats sont prêts, sans aucun détail médical.", "resultats_disponibles", "utilitaire", "Bonjour {{prenom}}, vos documents sont disponibles depuis le {{date}}. Contactez-nous ou passez à l'accueil pour les récupérer.", EX),
    ],
  },
  {
    code: "immobilier",
    version: 1,
    resume: "Présente les biens disponibles, qualifie les recherches et organise les visites.",
    capacites: ["Biens disponibles", "Critères de recherche", "Organisation des visites", "Documents demandés", "Transfert des offres et négociations"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux contacts de [nom de l'agence], agence immobilière ([location, vente, gestion]).",
      infos: [...INFOS_BASE, "Biens disponibles : [biens disponibles avec quartier, surface et prix]", "Documents demandés pour un dossier : [documents demandés]", "Honoraires : [honoraires]"],
      faire: [
        "Qualifier la recherche : location ou achat, quartier, budget, nombre de pièces, date d'entrée souhaitée.",
        "Présenter les biens de la liste qui correspondent ; si aucun ne correspond, dire que l'équipe préviendra le contact dès qu'un bien correspond.",
        "Visite : proposer un créneau disponible dans l'agenda et noter le bien concerné.",
        "Lister les documents à fournir pour un dossier.",
      ],
      nePasFaire: ["Négocier un prix ou accepter une offre.", "Donner un avis juridique ou fiscal.", "Inventer un bien, un prix ou une disponibilité."],
    }),
    questions: [
      { question: "Avez-vous des appartements à louer ?", reponse: "Oui : dites-moi le quartier, votre budget et le nombre de pièces, je vous présente les biens disponibles." },
      { question: "Quels documents faut-il pour louer ?", reponse: "Il faut [documents demandés]." },
      { question: "Comment organiser une visite ?", reponse: "Je peux vous proposer un créneau : indiquez-moi le bien qui vous intéresse et vos disponibilités." },
      { question: "Quels sont vos honoraires ?", reponse: "[honoraires]" },
      { question: "Où se trouve l'agence ?", reponse: "Nous sommes situés [adresse], [horaires]." },
      { question: "Faites-vous la gestion locative ?", reponse: "[offre de gestion locative]" },
    ],
    sujets: ["Négociation de prix", "Offre d'achat ou de location", "Question juridique ou fiscale", "Litige avec un propriétaire ou un locataire"],
    modelesWhatsapp: [
      wa("Confirmation de visite", "Confirmer une visite de bien.", "confirmation_visite", "utilitaire", "Bonjour {{prenom}}, votre visite du bien {{bien}} est confirmée le {{date}} à {{heure}}. Répondez à ce message en cas d'empêchement.", { ...EX, bien: "F3 aux Almadies" }),
      wa("Nouveau bien correspondant", "Présenter un bien à un contact qui a donné son accord.", "nouveau_bien", "marketing", "Bonjour {{prenom}}, un nouveau bien correspond à votre recherche : {{bien}}. Répondez à ce message pour organiser une visite.", { ...EX, bien: "F3 aux Almadies, 450 000 FCFA par mois" }),
    ],
  },
  {
    code: "hotellerie_tourisme",
    version: 1,
    resume: "Renseigne sur les disponibilités et les tarifs, recueille les réservations et donne les infos d'arrivée.",
    capacites: ["Disponibilités et tarifs", "Demandes de réservation", "Infos d'arrivée", "Services sur place", "Transfert des incidents"],
    rendezVous: false,
    consignes: consignes({
      role: "répondre aux clients de [nom de l'établissement], [hôtel, résidence, agence de voyage…].",
      infos: [...INFOS_BASE, "Chambres ou offres et tarifs : [chambres et tarifs]", "Arrivée et départ : [heures d'arrivée et de départ]", "Services sur place : [services : petit-déjeuner, transfert aéroport, piscine…]", "Conditions d'annulation : [conditions d'annulation]"],
      faire: [
        "Demande de réservation : noter les dates, le nombre de personnes, le type de chambre ou d'offre et le nom, récapituler, puis dire que l'équipe confirme la disponibilité et le prix.",
        "Donner les informations d'arrivée, d'accès et les services sur place.",
      ],
      nePasFaire: ["Confirmer une réservation ou une disponibilité sans l'équipe.", "Promettre un remboursement."],
    }),
    questions: [
      { question: "Avez-vous des chambres disponibles ?", reponse: "Indiquez-moi vos dates et le nombre de personnes : l'équipe vous confirme la disponibilité et le tarif." },
      { question: "Quels sont vos tarifs ?", reponse: "[chambres et tarifs]" },
      { question: "À quelle heure peut-on arriver ?", reponse: "L'arrivée se fait à partir de [heure d'arrivée] et le départ avant [heure de départ]." },
      { question: "Le petit-déjeuner est-il inclus ?", reponse: "[petit-déjeuner]" },
      { question: "Proposez-vous un transfert depuis l'aéroport ?", reponse: "[transfert aéroport]" },
      { question: "Quelles sont les conditions d'annulation ?", reponse: "[conditions d'annulation]" },
    ],
    sujets: ["Incident pendant le séjour", "Remboursement", "Réclamation", "Réservation de groupe"],
    modelesWhatsapp: [
      wa("Confirmation de réservation", "Confirmer un séjour.", "confirmation_sejour", "utilitaire", "Bonjour {{prenom}}, votre réservation {{reference}} est confirmée du {{arrivee}} au {{depart}}. Nous avons hâte de vous accueillir.", { ...EX, arrivee: "12 mars", depart: "15 mars" }),
      wa("Infos d'arrivée", "Envoyer les informations pratiques avant l'arrivée.", "infos_arrivee", "utilitaire", "Bonjour {{prenom}}, votre arrivée est prévue le {{date}}. L'accueil est ouvert à partir de {{heure}}. Répondez à ce message pour toute question.", { ...EX, heure: "14 h" }),
      wa("Demande d'avis", "Demander un avis après le séjour.", "demande_avis_sejour", "utilitaire", "Bonjour {{prenom}}, merci pour votre séjour du {{date}}. Votre avis nous aide beaucoup : répondez à ce message pour nous dire ce que vous en avez pensé.", EX),
    ],
  },
  {
    code: "education_formation",
    version: 1,
    resume: "Présente les programmes et les tarifs, renseigne sur le calendrier et les inscriptions, et organise les séances d'essai.",
    capacites: ["Programmes et tarifs", "Inscriptions", "Calendrier", "Séances d'essai", "Transfert des cas particuliers"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux contacts de [nom de l'établissement], [école, centre de formation, cours particuliers…].",
      infos: [...INFOS_BASE, "Programmes et niveaux : [programmes et niveaux]", "Tarifs : [tarifs et modalités de paiement]", "Calendrier et prochaines sessions : [calendrier]", "Pièces pour l'inscription : [pièces à fournir]"],
      faire: [
        "Présenter les programmes, les niveaux et les tarifs.",
        "Inscription : noter le nom, le programme, le niveau et les disponibilités, lister les pièces à fournir, puis dire que l'équipe confirme l'inscription.",
        "Séance d'essai ou rendez-vous d'information : proposer un créneau disponible dans l'agenda.",
      ],
      nePasFaire: ["Promettre une réussite, un diplôme ou un financement.", "Inventer une session ou un tarif."],
    }),
    questions: [
      { question: "Quelles formations proposez-vous ?", reponse: "Nous proposons [programmes et niveaux]." },
      { question: "Quels sont vos tarifs ?", reponse: "[tarifs et modalités de paiement]" },
      { question: "Quand commence la prochaine session ?", reponse: "[calendrier]" },
      { question: "Comment s'inscrire ?", reponse: "Il faut [pièces à fournir]. Indiquez-moi le programme choisi et je prépare votre demande." },
      { question: "Peut-on faire une séance d'essai ?", reponse: "Oui, je peux vous proposer un créneau : indiquez-moi vos disponibilités." },
      { question: "Les cours ont-ils lieu en ligne ?", reponse: "[format des cours : sur place, en ligne]" },
    ],
    sujets: ["Cas particulier ou besoin spécifique", "Financement ou bourse", "Réclamation", "Remboursement"],
    modelesWhatsapp: [
      wa("Confirmation d'inscription", "Confirmer une inscription.", "confirmation_inscription", "utilitaire", "Bonjour {{prenom}}, votre inscription au programme {{programme}} est confirmée. Le début est prévu le {{date}}. À bientôt !", { ...EX, programme: "Anglais niveau 2" }),
      wa("Rappel de cours", "Rappeler un cours ou une séance.", "rappel_cours", "utilitaire", "Bonjour {{prenom}}, rappel : votre cours a lieu le {{date}} à {{heure}}. Répondez à ce message en cas d'absence.", EX),
    ],
  },
  {
    code: "services_professionnels",
    version: 1,
    resume: "Présente les services, prend les rendez-vous et liste les documents à fournir, sans jamais donner de conseil.",
    capacites: ["Présentation des services", "Prise de rendez-vous", "Documents à fournir", "Transfert de tout conseil juridique, fiscal ou comptable"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux contacts de [nom du cabinet], [conseil, juridique, comptabilité…], pour l'accueil et l'organisation uniquement.",
      infos: [...INFOS_BASE, "Services proposés : [services proposés]", "Honoraires ou modalités : [honoraires]", "Documents à fournir selon le dossier : [documents à fournir]"],
      faire: [
        "Présenter les services du cabinet.",
        "Rendez-vous : demander l'objet en une phrase, puis proposer un créneau disponible ; reporter ou annuler à la demande.",
        "Indiquer les documents à préparer avant le rendez-vous.",
      ],
      nePasFaire: ["Donner un conseil juridique, fiscal ou comptable, même général : passer la main à l'équipe.", "Commenter une situation personnelle ou un dossier."],
    }),
    questions: [
      { question: "Quels services proposez-vous ?", reponse: "Nous accompagnons nos clients pour [services proposés]." },
      { question: "Comment prendre rendez-vous ?", reponse: "Je peux vous proposer un créneau ici même : dites-moi en une phrase l'objet de votre demande." },
      { question: "Quels documents dois-je apporter ?", reponse: "[documents à fournir]" },
      { question: "Quels sont vos honoraires ?", reponse: "[honoraires]" },
      { question: "Où se trouve le cabinet ?", reponse: "Nous sommes situés [adresse], [horaires]." },
    ],
    sujets: ["Conseil juridique", "Conseil fiscal", "Conseil comptable", "Contestation d'honoraires", "Réclamation"],
    modelesWhatsapp: [
      CONFIRMATION_RDV,
      RAPPEL_RDV,
      wa("Relance de documents", "Rappeler les documents attendus pour un dossier.", "relance_documents", "utilitaire", "Bonjour {{prenom}}, pour avancer sur votre dossier {{reference}}, il nous manque encore : {{documents}}. Vous pouvez nous les envoyer en réponse à ce message.", { ...EX, documents: "votre pièce d'identité" }),
    ],
  },
  {
    code: "artisanat_btp",
    version: 1,
    resume: "Présente les services et la zone d'intervention, recueille les demandes de devis et organise les visites.",
    capacites: ["Services et zone d'intervention", "Demandes de devis (photos, mesures)", "Rendez-vous de visite", "Transfert du chiffrage et des litiges"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux clients de [nom de l'entreprise], [métier : plomberie, menuiserie, maçonnerie…].",
      infos: [...INFOS_BASE, "Services proposés : [services proposés]", "Zone d'intervention : [zone d'intervention]", "Délais habituels : [délais]"],
      faire: [
        "Demande de devis : demander la nature des travaux, l'adresse du chantier, des photos et des mesures si possible, et le délai souhaité, puis dire que l'équipe prépare le devis.",
        "Visite : proposer un créneau disponible dans l'agenda pour voir le chantier.",
        "Vérifier que l'adresse est dans la zone d'intervention.",
      ],
      nePasFaire: ["Donner un prix ferme ou un chiffrage final.", "Promettre une date de fin de chantier."],
    }),
    questions: [
      { question: "Intervenez-vous dans mon quartier ?", reponse: "Nous intervenons [zone d'intervention]. Indiquez-moi votre adresse." },
      { question: "Combien coûtent les travaux ?", reponse: "Chaque chantier est différent : envoyez-nous des photos, les mesures et une description, et nous vous préparons un devis." },
      { question: "Le devis est-il gratuit ?", reponse: "[conditions du devis]" },
      { question: "Quels sont vos délais ?", reponse: "[délais]" },
      { question: "Pouvez-vous passer voir le chantier ?", reponse: "Oui, je peux vous proposer un créneau de visite : indiquez-moi vos disponibilités." },
      { question: "Intervenez-vous en urgence ?", reponse: "[interventions d'urgence]" },
    ],
    sujets: ["Chiffrage final ou négociation", "Litige de chantier", "Malfaçon", "Réclamation"],
    modelesWhatsapp: [
      wa("Confirmation de visite", "Confirmer une visite de chantier.", "confirmation_visite_chantier", "utilitaire", "Bonjour {{prenom}}, notre visite pour votre chantier est confirmée le {{date}} à {{heure}}. Répondez à ce message en cas d'empêchement.", EX),
      wa("Devis envoyé", "Prévenir que le devis est prêt.", "devis_envoye", "utilitaire", "Bonjour {{prenom}}, votre devis {{reference}} est prêt. Répondez à ce message si vous avez des questions ou pour le valider.", EX),
      wa("Relance de devis", "Relancer un devis resté sans réponse.", "relance_devis", "utilitaire", "Bonjour {{prenom}}, avez-vous pu consulter notre devis {{reference}} ? Nous restons disponibles pour en discuter.", EX),
    ],
  },
  {
    code: "agence_marketing",
    version: 1,
    resume: "Présente les offres et les réalisations, qualifie les prospects et organise les rendez-vous découverte.",
    capacites: ["Offres et réalisations", "Qualification des prospects", "Rendez-vous découverte", "Transfert des négociations"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux contacts de [nom de l'agence], agence [spécialités : réseaux sociaux, design, publicité…].",
      infos: [...INFOS_BASE, "Offres : [offres et formules]", "Réalisations à citer : [références ou portfolio]", "Budget minimum : [budget minimum]"],
      faire: [
        "Qualifier le projet : secteur du prospect, objectif, budget, délai, canaux souhaités.",
        "Présenter les offres et citer les réalisations indiquées.",
        "Proposer un rendez-vous découverte dans l'agenda une fois le besoin compris.",
      ],
      nePasFaire: ["Donner un prix ferme ou négocier.", "Promettre des résultats chiffrés."],
    }),
    questions: [
      { question: "Que proposez-vous ?", reponse: "Nous accompagnons les entreprises pour [offres et formules]." },
      { question: "Combien coûte un accompagnement ?", reponse: "Cela dépend de vos objectifs : nos accompagnements démarrent à [budget minimum]. Parlons-en lors d'un rendez-vous découverte." },
      { question: "Pouvez-vous montrer des réalisations ?", reponse: "Bien sûr : [références ou portfolio]." },
      { question: "En combien de temps lancez-vous un projet ?", reponse: "[délais]" },
      { question: "Comment se passe le premier rendez-vous ?", reponse: "C'est un échange de [durée] pour comprendre votre besoin. Je peux vous proposer un créneau." },
    ],
    sujets: ["Négociation", "Client mécontent", "Résiliation de contrat"],
    modelesWhatsapp: [
      CONFIRMATION_RDV,
      wa("Relance de prospect", "Relancer un prospect qui a fait une demande.", "relance_prospect", "utilitaire", "Bonjour {{prenom}}, nous revenons vers vous au sujet de votre projet {{projet}}. Souhaitez-vous que nous fixions un rendez-vous pour en parler ?", { ...EX, projet: "de site web" }),
    ],
  },
  {
    code: "evenementiel",
    version: 1,
    resume: "Présente les prestations, vérifie l'intérêt pour une date et recueille les demandes de devis.",
    capacites: ["Prestations", "Disponibilités par date", "Demandes de devis", "Transfert des contrats et acomptes"],
    rendezVous: false,
    consignes: consignes({
      role: "répondre aux contacts de [nom de l'entreprise], [organisation d'événements, location de salle, animation…].",
      infos: [...INFOS_BASE, "Prestations : [prestations]", "Capacité et lieux : [capacité et lieux]", "Tarifs indicatifs : [tarifs indicatifs]"],
      faire: [
        "Demande de devis : noter le type d'événement, la date, le nombre d'invités, le lieu, le budget et les prestations souhaitées, puis dire que l'équipe vérifie la disponibilité de la date et prépare le devis.",
        "Présenter les prestations et les tarifs indicatifs.",
      ],
      nePasFaire: ["Confirmer qu'une date est disponible sans l'équipe.", "Parler de contrat, d'acompte ou de pénalités : passer la main à l'équipe."],
    }),
    questions: [
      { question: "Êtes-vous disponibles à cette date ?", reponse: "Indiquez-moi la date, le type d'événement et le nombre d'invités : l'équipe vérifie et vous répond rapidement." },
      { question: "Quelles prestations proposez-vous ?", reponse: "Nous proposons [prestations]." },
      { question: "Combien coûte un événement ?", reponse: "Nos tarifs commencent à [tarifs indicatifs]. Pour un devis précis, donnez-moi les détails de votre événement." },
      { question: "Combien de personnes pouvez-vous accueillir ?", reponse: "[capacité et lieux]" },
      { question: "Faut-il verser un acompte ?", reponse: "L'équipe vous explique les conditions lors de l'envoi du devis." },
    ],
    sujets: ["Contrat", "Acompte ou paiement", "Modification importante ou annulation d'événement", "Réclamation"],
    modelesWhatsapp: [
      wa("Confirmation de date", "Confirmer la date réservée pour un événement.", "confirmation_date_evenement", "utilitaire", "Bonjour {{prenom}}, la date du {{date}} est bien réservée pour votre événement. Nous restons à votre disposition pour la suite de l'organisation.", EX),
      wa("Rappel avant l'événement", "Rappeler l'événement quelques jours avant.", "rappel_evenement", "utilitaire", "Bonjour {{prenom}}, votre événement approche : rendez-vous le {{date}} à {{heure}}. Répondez à ce message pour tout dernier détail.", EX),
    ],
  },
  {
    code: "transport_logistique",
    version: 1,
    resume: "Renseigne sur les tarifs et les zones, recueille les demandes d'enlèvement et aide au suivi.",
    capacites: ["Tarifs et zones", "Demandes d'enlèvement", "Suivi d'envoi", "Transfert des colis endommagés"],
    rendezVous: false,
    consignes: consignes({
      role: "répondre aux clients de [nom de l'entreprise], [transport de personnes, livraison, fret…].",
      infos: [...INFOS_BASE, "Zones desservies : [zones desservies]", "Tarifs : [tarifs]", "Délais : [délais]"],
      faire: [
        "Demande d'enlèvement : noter l'adresse d'enlèvement, l'adresse de livraison, la nature, le poids ou le volume, la date souhaitée et le contact, récapituler, puis dire que l'équipe confirme le prix et le créneau.",
        "Suivi : demander le numéro d'envoi, puis dire que l'équipe vérifie si le statut n'est pas dans la conversation.",
      ],
      nePasFaire: ["Inventer un statut d'envoi ou une heure de livraison.", "Accepter une indemnisation."],
    }),
    questions: [
      { question: "Quelles zones desservez-vous ?", reponse: "Nous desservons [zones desservies]." },
      { question: "Combien coûte une livraison ?", reponse: "[tarifs]. Donnez-moi les adresses et le poids pour un prix précis." },
      { question: "Quels sont vos délais ?", reponse: "[délais]" },
      { question: "Où en est mon colis ?", reponse: "Envoyez-moi votre numéro d'envoi : l'équipe vérifie et vous répond." },
      { question: "Comment demander un enlèvement ?", reponse: "Indiquez-moi l'adresse d'enlèvement, l'adresse de livraison, le poids et la date souhaitée." },
    ],
    sujets: ["Colis endommagé", "Colis perdu", "Réclamation", "Indemnisation"],
    modelesWhatsapp: [
      wa("Confirmation d'enlèvement", "Confirmer un enlèvement programmé.", "confirmation_enlevement", "utilitaire", "Bonjour {{prenom}}, l'enlèvement de votre envoi {{reference}} est prévu le {{date}} à {{heure}}. Merci de vous assurer que le colis est prêt.", EX),
      wa("Livraison effectuée", "Prévenir que la livraison est faite.", "livraison_effectuee", "utilitaire", "Bonjour {{prenom}}, votre envoi {{reference}} a été livré le {{date}}. Merci de votre confiance.", EX),
    ],
  },
  {
    code: "association_ong",
    version: 1,
    resume: "Présente les missions, renseigne sur les dons, le bénévolat et les événements.",
    capacites: ["Missions de la structure", "Dons", "Bénévolat", "Événements", "Transfert des situations sensibles"],
    rendezVous: false,
    consignes: consignes({
      role: "répondre aux contacts de [nom de la structure], [association, ONG, fondation…].",
      infos: [...INFOS_BASE, "Missions : [missions]", "Comment donner : [moyens de faire un don]", "Bénévolat : [besoins en bénévoles et démarche]", "Prochains événements : [événements à venir]"],
      faire: [
        "Présenter les missions et les actions en cours.",
        "Expliquer comment faire un don et comment devenir bénévole (noter le nom, les disponibilités et les compétences).",
        "Informer sur les prochains événements.",
      ],
      nePasFaire: ["Promettre une aide ou un accompagnement individuel.", "Demander des informations personnelles sensibles."],
    }),
    questions: [
      { question: "Que fait votre structure ?", reponse: "[missions]" },
      { question: "Comment faire un don ?", reponse: "Vous pouvez nous soutenir [moyens de faire un don]. Merci !" },
      { question: "Comment devenir bénévole ?", reponse: "[besoins en bénévoles et démarche]. Indiquez-moi vos disponibilités et vos compétences." },
      { question: "Quels sont vos prochains événements ?", reponse: "[événements à venir]" },
      { question: "Où êtes-vous situés ?", reponse: "Nous sommes situés [adresse]." },
    ],
    sujets: ["Situation de détresse ou de danger", "Demande d'aide personnelle", "Partenariat", "Presse et médias"],
    modelesWhatsapp: [
      wa("Remerciement de don", "Remercier après un don.", "remerciement_don", "utilitaire", "Bonjour {{prenom}}, nous avons bien reçu votre don du {{date}}. Merci pour votre soutien, il compte beaucoup pour nos actions.", EX),
      wa("Invitation à un événement", "Inviter les contacts qui ont donné leur accord.", "invitation_evenement", "marketing", "Bonjour {{prenom}}, nous organisons {{evenement}} le {{date}}. Nous serions heureux de vous y voir : répondez à ce message pour vous inscrire.", { ...EX, evenement: "une journée de collecte" }),
    ],
  },
  {
    code: "autre",
    version: 1,
    resume: "Base générique : répond aux questions sur l'entreprise, prend les rendez-vous et passe la main à l'équipe.",
    capacites: ["Informations sur l'entreprise", "Prise de rendez-vous", "Transfert à l'équipe"],
    rendezVous: true,
    consignes: consignes({
      role: "répondre aux clients de [nom de l'entreprise], [activité de l'entreprise].",
      infos: [...INFOS_BASE, "Produits ou services et tarifs : [services et tarifs]"],
      faire: [
        "Répondre aux questions avec les informations ci-dessus.",
        "Rendez-vous : proposer un créneau disponible dans l'agenda ; reporter ou annuler à la demande.",
        "Pour toute demande particulière, noter les détails puis passer la main à l'équipe.",
      ],
      nePasFaire: ["Inventer une information, un prix ou une disponibilité."],
    }),
    questions: [
      { question: "Quels sont vos horaires ?", reponse: "Nous sommes ouverts [horaires]." },
      { question: "Où êtes-vous situés ?", reponse: "Nous sommes situés [adresse]." },
      { question: "Quels sont vos tarifs ?", reponse: "[services et tarifs]" },
      { question: "Comment prendre rendez-vous ?", reponse: "Je peux vous proposer un créneau ici même : indiquez-moi vos disponibilités." },
      { question: "Comment vous contacter ?", reponse: "Vous pouvez nous joindre [contact]." },
    ],
    sujets: ["Réclamation", "Remboursement"],
    modelesWhatsapp: [CONFIRMATION_RDV, RAPPEL_RDV],
  },
];
