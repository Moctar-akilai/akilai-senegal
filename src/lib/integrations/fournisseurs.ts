export type Fournisseur =
  | "google_calendar"
  | "calendly"
  | "crm_akilai"
  | "hubspot"
  | "shopify"
  | "notion"
  | "airtable"
  | "google_sheets"
  | "excel"
  | "slack"
  | "teams"
  | "outlook"
  | "brevo"
  | "resend";

export type StatutIntegration = "non_connecte" | "connecte" | "erreur";

// "cle_api" : connexion par clé API, gérée par ConnexionCleApiModal +
// /api/integrations/connecter. "oauth" : vrai flux OAuth implémenté, le
// bouton "Connecter" navigue vers `urlAutorisation` (voir google_calendar
// ci-dessous). "oauth_bientot" : nécessite un vrai flux OAuth pas encore
// implémenté, garde la modale "Bientôt disponible".
export type MethodeConnexion = "cle_api" | "oauth" | "oauth_bientot";

type DefinitionFournisseur = {
  id: Fournisseur;
  nom: string;
  initiales: string;
  // Chemin attendu dans public/logos/ (voir README de ce dossier). Si le
  // fichier n'existe pas, IntegrationCard retombe automatiquement sur le
  // badge à initiales (onError sur l'<img>) — aucun changement de code
  // n'est nécessaire quand le vrai logo est ajouté plus tard, il suffit de
  // déposer le fichier au bon chemin.
  logo: string;
  methode: MethodeConnexion;
  // Une ligne affichée sur la carte (refonte, étape 7).
  description: string;
  // Nom du produit chez le fournisseur quand il diffère du nom affiché.
  nomOfficiel?: string;
  // Texte + lien affichés dans la modale de connexion par clé API, propres
  // à chaque fournisseur compatible.
  aide?: { texte: string; url: string };
  // Route qui lance le flux OAuth (méthode "oauth" uniquement) — une
  // navigation complète du navigateur, pas un fetch, voir IntegrationCard.
  urlAutorisation?: string;
};

type Categorie = {
  titre: string;
  fournisseurs: DefinitionFournisseur[];
};

export const CATEGORIES_INTEGRATIONS: Categorie[] = [
  {
    titre: "Agenda et rendez-vous",
    fournisseurs: [
      {
        id: "google_calendar",
        description: "Votre assistant propose des créneaux libres et prend vos rendez-vous dans votre agenda.",
        nom: "Google Agenda",
        nomOfficiel: "Google Calendar",
        initiales: "GC",
        logo: "/logos/google-calendar.png",
        methode: "oauth",
        urlAutorisation: "/api/integrations/google-calendar/autoriser",
      },
      {
        id: "calendly",
        description: "Rendez-vous Calendly, bientôt disponible.",
        nom: "Calendly",
        initiales: "CA",
        logo: "/logos/calendly.png",
        methode: "oauth_bientot",
      },
    ],
  },
  {
    titre: "Données et CRM",
    fournisseurs: [
      {
        id: "crm_akilai",
        description: "",
        nom: "CRM AkilAI",
        initiales: "AI",
        // Jamais lu : page.tsx rend crm_akilai via <CrmAkilaiCard>, qui a
        // sa propre icône (Users de lucide-react), pas un fichier logo.
        logo: "",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé API CRM AkilAI",
          url: "https://akilai.example.com/docs/api-keys",
        },
      },
      {
        id: "hubspot",
        description: "Connexion par clé API, vérifiée à l'enregistrement. Synchronisation des contacts à venir.",
        nom: "HubSpot",
        initiales: "HS",
        logo: "/logos/hubspot.png",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé API HubSpot",
          url: "https://developers.hubspot.com/docs/api/private-apps",
        },
      },
      {
        id: "shopify",
        description: "Connexion par clé API. Utilisation par l'assistant à venir.",
        nom: "Shopify",
        initiales: "SH",
        logo: "/logos/shopify.png",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé API Shopify",
          url: "https://help.shopify.com/en/manual/apps/app-types/custom-apps",
        },
      },
      {
        id: "notion",
        description: "Vos contacts dans une base Notion de votre choix, utilisée comme CRM.",
        nom: "Notion",
        initiales: "NO",
        logo: "/logos/notion.png",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé API Notion",
          url: "https://www.notion.so/my-integrations",
        },
      },
      {
        id: "airtable",
        description: "Connexion par clé API, vérifiée à l'enregistrement. Synchronisation des contacts à venir.",
        nom: "Airtable",
        initiales: "AT",
        logo: "/logos/airtable.png",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé API Airtable",
          url: "https://airtable.com/create/tokens",
        },
      },
    ],
  },
  {
    titre: "Tableurs",
    fournisseurs: [
      {
        id: "google_sheets",
        description: "Connexion par clé de compte de service. Export des contacts à venir.",
        nom: "Google Sheets",
        initiales: "GS",
        logo: "/logos/google-sheet.png",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé de compte de service Google Sheets",
          url: "https://developers.google.com/workspace/sheets/api/guides/authorizing",
        },
      },
      {
        id: "excel",
        description: "Export des contacts vers Excel, bientôt disponible.",
        nom: "Excel",
        initiales: "XL",
        logo: "/logos/excel.png",
        methode: "oauth_bientot",
      },
    ],
  },
  {
    titre: "Communication",
    fournisseurs: [
      {
        id: "slack",
        description: "Alertes de transfert dans Slack, bientôt disponible.",
        nom: "Slack",
        initiales: "SL",
        logo: "/logos/slack.png",
        methode: "oauth_bientot",
      },
      {
        id: "teams",
        description: "Alertes de transfert dans Teams, bientôt disponible.",
        nom: "Teams",
        initiales: "TE",
        logo: "/logos/microsoft-teams.png",
        methode: "oauth_bientot",
      },
      {
        id: "outlook",
        description: "Agenda Outlook, bientôt disponible.",
        nom: "Outlook",
        initiales: "OU",
        logo: "/logos/outlook.png",
        methode: "oauth_bientot",
      },
    ],
  },
  {
    titre: "E-mails",
    fournisseurs: [
      {
        id: "brevo",
        description: "Connexion par clé API, vérifiée à l'enregistrement. Synchronisation des listes à venir.",
        nom: "Brevo",
        initiales: "BR",
        logo: "/logos/brevo.png",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé API Brevo",
          url: "https://app.brevo.com/settings/keys/api",
        },
      },
      {
        id: "resend",
        description: "Connexion par clé API. Envoi d'e-mails à venir.",
        nom: "Resend",
        initiales: "RE",
        logo: "/logos/resend.png",
        methode: "cle_api",
        aide: {
          texte: "Où trouver ma clé API Resend",
          url: "https://resend.com/api-keys",
        },
      },
    ],
  },
];

export const TOUS_LES_FOURNISSEURS: DefinitionFournisseur[] = CATEGORIES_INTEGRATIONS.flatMap(
  (c) => c.fournisseurs
);

export function nomFournisseur(id: Fournisseur): string {
  return TOUS_LES_FOURNISSEURS.find((f) => f.id === id)?.nom ?? id;
}

export function definitionFournisseur(id: Fournisseur): DefinitionFournisseur | undefined {
  return TOUS_LES_FOURNISSEURS.find((f) => f.id === id);
}

export const FOURNISSEURS_CLE_API: Fournisseur[] = TOUS_LES_FOURNISSEURS.filter(
  (f) => f.methode === "cle_api"
).map((f) => f.id);

// CRM AkilAI (natif, /dashboard/crm) est le CRM actif par défaut ; ces
// fournisseurs externes peuvent le remplacer une fois connectés (clé API
// valide) — voir parametres_compte.crm_actif (migration_008_crm_actif.sql)
// et src/app/dashboard/integrations/page.tsx.
export type CrmActif = "crm_akilai" | "hubspot" | "notion" | "airtable";
export const FOURNISSEURS_CRM_EXTERNES: Fournisseur[] = ["hubspot", "notion", "airtable"];

// Fournisseurs dont la connexion par clé API ne suffit pas : il faut aussi
// pointer vers une ressource précise (une base) et faire correspondre ses
// colonnes à nos champs internes — voir ConfigurerBaseNotionModal et
// integrations.config (migration_011_integrations_config.sql). Notion pour
// l'instant, structure réutilisable pour Airtable plus tard.
export const FOURNISSEURS_NECESSITANT_CONFIG: Fournisseur[] = ["notion"];

export type MappingIntegration = {
  nom: string;
  telephone: string;
  email: string | null;
  statut: string | null;
};

export type ConfigIntegration = {
  database_id: string;
  mapping: MappingIntegration;
};
