// ============================================================================
// Modèles WhatsApp : types, libellés et calcul des variables, sans
// dépendance serveur (utilisables par les composants du dashboard).
// Le reste (API Content, suivi des statuts) est dans modeles.ts.
// ============================================================================

export type Categorie = "utilitaire" | "marketing" | "authentification";
export type StatutModele = "brouillon" | "soumis" | "en_attente" | "approuve" | "refuse" | "en_pause" | "desactive" | "erreur";
export type Bouton = { type: "reponse_rapide"; titre: string } | { type: "url"; titre: string; url: string };
export type VariableModele = { nom: string; exemple: string };

export type DefinitionModele = {
  nom: string;
  langue: "fr" | "en";
  categorie: Categorie;
  corps: string;
  variables: VariableModele[];
  entete: string | null;
  pied: string | null;
  boutons: Bouton[];
};

// Bouton de désinscription proposé pour les modèles marketing (Meta ne
// l'impose pas, mais il réduit les signalements) : un appui renvoie ce texte,
// traité comme STOP (consentement.ts).
export const BOUTON_DESINSCRIPTION: Bouton = { type: "reponse_rapide", titre: "Arrêter les promos" };
export const ID_BOUTON_DESINSCRIPTION = "akilai_stop";

export function aBoutonDesinscription(boutons: Bouton[]) {
  return boutons.some((b) => b.type === "reponse_rapide" && b.titre.trim().toLowerCase() === BOUTON_DESINSCRIPTION.titre.toLowerCase());
}

export const LIBELLE_CATEGORIE: Record<Categorie, string> = {
  utilitaire: "Utilitaire",
  marketing: "Marketing",
  authentification: "Authentification",
};

export const LIBELLE_STATUT: Record<StatutModele, string> = {
  brouillon: "Brouillon",
  soumis: "Envoyé à Meta",
  en_attente: "En attente (examen Meta)",
  approuve: "Approuvé",
  refuse: "Refusé",
  en_pause: "En pause",
  desactive: "Désactivé",
  erreur: "Erreur",
};

// Catégorie qui compte pour l'envoi : celle retenue par Meta si elle diffère.
export function categorieEffective(modele: { categorie: Categorie; categorie_meta: Categorie | null }): Categorie {
  return modele.categorie_meta ?? modele.categorie;
}

const MOTIF_VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;

// Noms des variables du corps, dans l'ordre de première apparition.
export function variablesDuCorps(corps: string): string[] {
  const noms: string[] = [];
  for (const m of corps.matchAll(MOTIF_VARIABLE)) {
    if (!noms.includes(m[1])) noms.push(m[1]);
  }
  return noms;
}

// {{prenom}} → {{1}}, dans l'ordre de première apparition.
export function corpsNumerote(corps: string, noms: string[] = variablesDuCorps(corps)): string {
  return corps.replace(MOTIF_VARIABLE, (_, nom: string) => `{{${noms.indexOf(nom) + 1}}}`);
}

// Remplace les variables par leurs valeurs (aperçu, contenu enregistré).
export function remplirCorps(corps: string, valeurs: Record<string, string>): string {
  return corps.replace(MOTIF_VARIABLE, (tout, nom: string) => valeurs[nom] ?? tout);
}

// ContentVariables pour Twilio : { "1": "Awa", "2": "12 mars" }.
export function variablesTwilio(corps: string, valeurs: Record<string, string>): Record<string, string> {
  const resultat: Record<string, string> = {};
  variablesDuCorps(corps).forEach((nom, i) => {
    resultat[String(i + 1)] = valeurs[nom] ?? "";
  });
  return resultat;
}

// Une valeur de variable : pas de retour à la ligne, pas de tabulation ni
// plus de 4 espaces de suite (règles WhatsApp), 250 caractères au plus.
export function nettoyerValeurVariable(valeur: unknown, max = 250): string {
  const texte = typeof valeur === "string" ? valeur : "";
  return texte
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {4,}/g, "   ")
    .trim()
    .slice(0, max);
}

// ---------------------------------------------------------------------------
// Modèles de départ proposés pour chaque nouveau numéro
// ---------------------------------------------------------------------------

export const MODELES_DE_DEPART: (DefinitionModele & { titre: string; description: string })[] = [
  {
    titre: "Relance d'une demande",
    description: "Reprendre contact avec un client dont la demande est restée sans suite.",
    nom: "relance_demande",
    langue: "fr",
    categorie: "utilitaire",
    corps:
      "Bonjour {{prenom}}, nous revenons vers vous au sujet de votre demande. Souhaitez-vous que nous poursuivions l'échange ? Répondez simplement à ce message.",
    variables: [{ nom: "prenom", exemple: "Awa" }],
    entete: null,
    pied: null,
    boutons: [],
  },
  {
    titre: "Confirmation de rendez-vous",
    description: "Confirmer la date et l'heure d'un rendez-vous pris avec votre équipe.",
    nom: "confirmation_rendez_vous",
    langue: "fr",
    categorie: "utilitaire",
    corps:
      "Bonjour {{prenom}}, votre rendez-vous est confirmé le {{date}} à {{heure}}. Répondez à ce message si vous souhaitez le modifier.",
    variables: [
      { nom: "prenom", exemple: "Awa" },
      { nom: "date", exemple: "12 mars" },
      { nom: "heure", exemple: "10 h 30" },
    ],
    entete: null,
    pied: null,
    boutons: [],
  },
  {
    titre: "Commande ou dossier prêt",
    description: "Prévenir un client que sa commande ou son dossier est prêt.",
    nom: "commande_dossier_pret",
    langue: "fr",
    categorie: "utilitaire",
    corps:
      "Bonjour {{prenom}}, votre commande ou dossier {{reference}} est prêt. Répondez à ce message pour convenir de la suite.",
    variables: [
      { nom: "prenom", exemple: "Awa" },
      { nom: "reference", exemple: "A-1042" },
    ],
    entete: null,
    pied: null,
    boutons: [],
  },
];
