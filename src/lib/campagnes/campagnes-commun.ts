// Campagnes WhatsApp : types, libellés et calcul des variables, sans
// dépendance serveur (utilisables dans les composants client).

import { variablesDuCorps } from "@/lib/whatsapp/modeles-commun";

export type StatutCampagne = "brouillon" | "programmee" | "en_cours" | "en_pause" | "terminee" | "annulee" | "echec";
export type RaisonPause = "manuelle" | "modele_en_pause" | "qualite_numero" | "taux_echec" | "numero_hors_ligne" | "solde_insuffisant";

export const LIBELLE_STATUT_CAMPAGNE: Record<StatutCampagne, string> = {
  brouillon: "Brouillon",
  programmee: "Programmée",
  en_cours: "En cours d'envoi",
  en_pause: "En pause",
  terminee: "Terminée",
  annulee: "Annulée",
  echec: "Échec",
};

// Pastille du statut d'une campagne (charte : succes, attention, erreur,
// neutre, info).
export const TON_STATUT_CAMPAGNE: Record<StatutCampagne, "succes" | "attention" | "erreur" | "neutre" | "info"> = {
  brouillon: "neutre",
  programmee: "info",
  en_cours: "info",
  en_pause: "attention",
  terminee: "succes",
  annulee: "neutre",
  echec: "erreur",
};

// Statut d'un envoi de campagne à un contact (fiche contact).
export type StatutEnvoiCampagne = "en_attente" | "envoi" | "exclu" | "envoye" | "livre" | "lu" | "echec" | "repondu" | "annule";
export const LIBELLE_STATUT_ENVOI: Record<StatutEnvoiCampagne, string> = {
  en_attente: "En attente",
  envoi: "En cours d'envoi",
  exclu: "Exclu",
  envoye: "Envoyé",
  livre: "Distribué",
  lu: "Lu",
  echec: "Échec",
  repondu: "A répondu",
  annule: "Annulé",
};
export const TON_STATUT_ENVOI: Record<StatutEnvoiCampagne, "succes" | "attention" | "erreur" | "neutre" | "info"> = {
  en_attente: "neutre",
  envoi: "info",
  exclu: "attention",
  envoye: "info",
  livre: "succes",
  lu: "succes",
  echec: "erreur",
  repondu: "succes",
  annule: "neutre",
};

export const LIBELLE_RAISON_PAUSE: Record<RaisonPause, string> = {
  manuelle: "Mise en pause par votre équipe",
  modele_en_pause: "Arrêt automatique : Meta a mis le modèle en pause ou l'a désactivé",
  qualite_numero: "Arrêt automatique : la note de qualité du numéro a baissé",
  taux_echec: "Arrêt automatique : trop de messages en échec",
  numero_hors_ligne: "Arrêt automatique : le numéro WhatsApp n'est plus en ligne",
  solde_insuffisant: "Arrêt automatique : solde de crédits insuffisant",
};

// Champs du contact utilisables dans les variables du modèle.
export const CHAMPS_CONTACT = ["prenom", "nom", "telephone", "email", "texte"] as const;
export type ChampContact = (typeof CHAMPS_CONTACT)[number];

export const LIBELLE_CHAMP: Record<ChampContact, string> = {
  prenom: "Prénom du contact",
  nom: "Nom complet du contact",
  telephone: "Numéro du contact",
  email: "E-mail du contact",
  texte: "Texte identique pour tous",
};

export type Correspondance = { champ: ChampContact; defaut: string; texte?: string };
export type Correspondances = Record<string, Correspondance>;

export type ContactVariables = { nom: string | null; telephone: string | null; email: string | null };

function nettoyer(v: string | null | undefined, max = 250) {
  return (v ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

export function prenomDepuisNom(nom: string | null | undefined) {
  return nettoyer(nom).split(" ")[0] ?? "";
}

// Correspondance proposée par défaut selon le nom de la variable.
export function correspondanceParDefaut(nomVariable: string): Correspondance {
  if (/prenom|first/.test(nomVariable)) return { champ: "prenom", defaut: "cher client" };
  if (/^nom$|name/.test(nomVariable)) return { champ: "nom", defaut: "cher client" };
  if (/mail/.test(nomVariable)) return { champ: "email", defaut: "" };
  return { champ: "texte", defaut: "", texte: "" };
}

// Valeurs des variables du modèle pour un contact ; une valeur vide prend la
// valeur par défaut. Null si une variable reste vide (envoi impossible).
export function valeursPourContact(corps: string, correspondances: Correspondances, contact: ContactVariables): Record<string, string> | null {
  const valeurs: Record<string, string> = {};
  for (const nom of variablesDuCorps(corps)) {
    const c = correspondances[nom] ?? correspondanceParDefaut(nom);
    let v = "";
    if (c.champ === "prenom") v = prenomDepuisNom(contact.nom);
    else if (c.champ === "nom") v = nettoyer(contact.nom);
    else if (c.champ === "telephone") v = nettoyer(contact.telephone);
    else if (c.champ === "email") v = nettoyer(contact.email);
    else v = nettoyer(c.texte);
    if (!v) v = nettoyer(c.defaut);
    if (!v) return null;
    valeurs[nom] = v;
  }
  return valeurs;
}

// Vérifie les correspondances saisies pour un corps de modèle.
export function validerCorrespondances(corps: string, entree: unknown): Correspondances {
  const brutes = (entree && typeof entree === "object" ? entree : {}) as Record<string, unknown>;
  const r: Correspondances = {};
  for (const nom of variablesDuCorps(corps)) {
    const b = (brutes[nom] ?? {}) as { champ?: unknown; defaut?: unknown; texte?: unknown };
    const champ = (CHAMPS_CONTACT as readonly string[]).includes(String(b.champ)) ? (b.champ as ChampContact) : null;
    if (!champ) throw new Error(`Variable {{${nom}}} : choisissez le champ du contact à utiliser.`);
    const defaut = nettoyer(typeof b.defaut === "string" ? b.defaut : "", 100);
    const texte = nettoyer(typeof b.texte === "string" ? b.texte : "", 250);
    if (champ === "texte" && !texte) throw new Error(`Variable {{${nom}}} : saisissez le texte à envoyer.`);
    if (champ !== "texte" && !defaut) throw new Error(`Variable {{${nom}}} : indiquez une valeur par défaut si le champ est vide.`);
    r[nom] = champ === "texte" ? { champ, defaut: texte, texte } : { champ, defaut };
  }
  return r;
}

export type StatistiquesCampagne = {
  cibles: number;
  exclus: number;
  en_attente: number;
  envoyes: number;
  livres: number;
  lus: number;
  echecs: number;
  annules: number;
  reponses: number;
  desinscriptions: number;
  exclus_a_l_envoi: number;
  motifs_exclusion: Record<string, number>;
  codes_erreur: Record<string, number>;
  cout_reel: number | null;
  cout_definitif: boolean | null;
};

// Motifs d'échec les plus courants, en clair.
export const LIBELLE_CODE_ERREUR: Record<string, string> = {
  "63049": "Meta a choisi de ne pas livrer ce message marketing (limite par destinataire)",
  "131049": "Meta a choisi de ne pas livrer ce message marketing (limite par destinataire)",
  "131050": "Le destinataire a désactivé les messages marketing de votre entreprise",
  "63032": "Destinataire injoignable (limitation WhatsApp)",
  "63016": "Hors fenêtre de 24 h sans modèle",
  "63018": "Débit trop élevé (limite de Twilio)",
  "63024": "Destinataire invalide",
  "63003": "Numéro WhatsApp invalide ou inexistant",
  "63112": "Compte WhatsApp Business restreint par Meta",
  "30008": "Erreur inconnue de l'opérateur",
  interrompu: "Envoi interrompu (non renvoyé pour éviter un doublon)",
  inconnu: "Motif inconnu",
};

export function libelleCodeErreur(code: string) {
  return LIBELLE_CODE_ERREUR[code] ?? `Erreur ${code}`;
}
