// ============================================================================
// Demandes qualifiées (migration 043) : formulaire défini par l'entreprise
// (champs, consignes), modèles de départ par métier, statuts et export.
// Module sans dépendance serveur (écran ET serveur).
// ============================================================================

export type TypeChamp = "texte" | "nombre" | "date" | "choix" | "telephone" | "email" | "adresse" | "photo";
export type StatutDemande = "nouvelle" | "en_cours" | "traitee" | "annulee";

export type ChampFormulaire = {
  cle: string;
  libelle: string;
  type: TypeChamp;
  obligatoire: boolean;
  consigne: string;
  choix: string[];
};

export type Formulaire = {
  nom: string;
  champs: ChampFormulaire[];
  message_confirmation: string | null;
  decrire_photos: boolean;
};

export type ValeurDemande = { cle: string; libelle: string; type: TypeChamp; valeur: string };

export const MAX_CHAMPS = 20;
export const MAX_CHOIX = 12;

export const TYPES_CHAMP: { code: TypeChamp; libelle: string }[] = [
  { code: "texte", libelle: "Texte" },
  { code: "nombre", libelle: "Nombre" },
  { code: "date", libelle: "Date" },
  { code: "choix", libelle: "Choix dans une liste" },
  { code: "telephone", libelle: "Téléphone" },
  { code: "email", libelle: "E-mail" },
  { code: "adresse", libelle: "Adresse" },
  { code: "photo", libelle: "Photo" },
];

export const STATUTS_DEMANDE: { code: StatutDemande; libelle: string; ton: "info" | "attention" | "succes" | "neutre" }[] = [
  { code: "nouvelle", libelle: "Nouvelle", ton: "info" },
  { code: "en_cours", libelle: "En cours", ton: "attention" },
  { code: "traitee", libelle: "Traitée", ton: "succes" },
  { code: "annulee", libelle: "Annulée", ton: "neutre" },
];

export function estStatutDemande(v: unknown): v is StatutDemande {
  return typeof v === "string" && STATUTS_DEMANDE.some((s) => s.code === v);
}

export const MESSAGE_CONFIRMATION_DEFAUT =
  "Merci, votre demande est bien enregistrée (référence {reference}). Notre équipe l'étudie et revient vers vous rapidement.";

export function messageConfirmation(formulaire: Pick<Formulaire, "message_confirmation"> | null, reference: string) {
  const modele = formulaire?.message_confirmation?.trim() || MESSAGE_CONFIRMATION_DEFAUT;
  return modele.includes("{reference}") ? modele.replaceAll("{reference}", reference) : `${modele} (référence ${reference})`;
}

// Clé stable d'un champ, d'après son libellé : « Adresse du chantier » → adresse_du_chantier.
export function cleDepuisLibelle(libelle: string) {
  return (
    libelle
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "champ"
  );
}

export function validerFormulaire(v: unknown): Formulaire | string {
  if (!v || typeof v !== "object") return "Formulaire invalide.";
  const f = v as Record<string, unknown>;
  const nom = typeof f.nom === "string" && f.nom.trim() ? f.nom.trim().slice(0, 80) : "Demande";
  if (!Array.isArray(f.champs)) return "Formulaire invalide.";
  if (f.champs.length > MAX_CHAMPS) return `${MAX_CHAMPS} champs au plus.`;
  const champs: ChampFormulaire[] = [];
  const cles = new Set<string>();
  for (const brut of f.champs) {
    const c = (brut ?? {}) as Record<string, unknown>;
    const libelle = typeof c.libelle === "string" ? c.libelle.trim() : "";
    if (!libelle || libelle.length > 80) return "Chaque champ a un libellé (80 caractères au plus).";
    const type = TYPES_CHAMP.find((t) => t.code === c.type)?.code;
    if (!type) return `Type de champ inconnu pour « ${libelle} ».`;
    let cle = typeof c.cle === "string" && /^[a-z0-9_]{1,40}$/.test(c.cle) ? c.cle : cleDepuisLibelle(libelle);
    let n = 2;
    while (cles.has(cle)) cle = `${cleDepuisLibelle(libelle).slice(0, 36)}_${n++}`;
    cles.add(cle);
    const choix =
      type === "choix" && Array.isArray(c.choix)
        ? [...new Set(c.choix.map((x) => (typeof x === "string" ? x.trim().slice(0, 60) : "")).filter(Boolean))].slice(0, MAX_CHOIX)
        : [];
    if (type === "choix" && choix.length < 2) return `« ${libelle} » : proposez au moins deux choix.`;
    champs.push({
      cle,
      libelle,
      type,
      obligatoire: c.obligatoire === true,
      consigne: typeof c.consigne === "string" ? c.consigne.trim().slice(0, 300) : "",
      choix,
    });
  }
  const message = typeof f.message_confirmation === "string" ? f.message_confirmation.trim().slice(0, 600) : "";
  return { nom, champs, message_confirmation: message || null, decrire_photos: f.decrire_photos === true };
}

export function lireFormulaire(ligne: Record<string, unknown> | null | undefined): Formulaire | null {
  if (!ligne) return null;
  const f = validerFormulaire(ligne);
  return typeof f === "string" ? null : f;
}

// Validation d'une valeur recueillie par l'assistant. Renvoie la valeur
// normalisée, ou un message d'erreur pour l'assistant.
export function validerValeur(champ: ChampFormulaire, brut: unknown): { valeur: string } | { erreur: string } {
  const v = typeof brut === "number" ? String(brut) : typeof brut === "string" ? brut.trim() : "";
  if (!v) return { erreur: `${champ.libelle} manquant` };
  if (v.length > 1000) return { erreur: `${champ.libelle} trop long` };
  switch (champ.type) {
    case "nombre": {
      const n = Number(v.replace(/\s/g, "").replace(",", "."));
      return Number.isFinite(n) ? { valeur: v } : { erreur: `${champ.libelle} : un nombre est attendu` };
    }
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? { valeur: v.toLowerCase() } : { erreur: `${champ.libelle} : e-mail invalide` };
    case "telephone":
      return /^\+?[\d\s().-]{6,20}$/.test(v) ? { valeur: v } : { erreur: `${champ.libelle} : numéro invalide` };
    case "choix": {
      const trouve = champ.choix.find((c) => c.toLowerCase() === v.toLowerCase());
      return trouve ? { valeur: trouve } : { erreur: `${champ.libelle} : choisir parmi ${champ.choix.join(", ")}` };
    }
    default:
      return { valeur: v };
  }
}

// Modèles de départ selon le métier du profil de l'entreprise.
type ModeleChamp = Omit<ChampFormulaire, "cle" | "choix"> & { choix?: string[] };
const c = (libelle: string, type: TypeChamp, obligatoire: boolean, consigne = "", choix?: string[]): ModeleChamp => ({ libelle, type, obligatoire, consigne, choix });

const DELAI = c("Délai souhaité", "choix", false, "", ["Urgent", "Dans la semaine", "Dans le mois", "Pas pressé"]);
const BUDGET = c("Budget", "nombre", false, "Montant approximatif, dans la devise du contact.");
const NOM = c("Nom", "texte", true, "Prénom et nom du contact.");
const TELEPHONE = c("Téléphone", "telephone", false, "Seulement si le contact souhaite être rappelé sur un autre numéro.");

const MODELES_FORMULAIRE: Record<string, { nom: string; champs: ModeleChamp[] }> = {
  artisanat_btp: {
    nom: "Demande de devis",
    champs: [NOM, c("Description des travaux", "texte", true, "Nature des travaux, surfaces ou quantités si le contact les connaît."), c("Adresse du chantier", "adresse", true), c("Photos", "photo", false, "Invitez le contact à envoyer une ou plusieurs photos."), DELAI, BUDGET],
  },
  restauration: {
    nom: "Commande ou réservation",
    champs: [NOM, c("Type de demande", "choix", true, "", ["Réservation", "Commande à emporter", "Livraison", "Traiteur"]), c("Date", "date", true), c("Nombre de personnes ou détail de la commande", "texte", true), c("Adresse de livraison", "adresse", false, "Seulement pour une livraison.")],
  },
  immobilier: {
    nom: "Recherche de bien",
    champs: [NOM, c("Projet", "choix", true, "", ["Achat", "Location", "Vente", "Gestion"]), c("Type de bien", "texte", true, "Appartement, villa, terrain, bureau…"), c("Quartier ou ville", "texte", true), BUDGET, c("Date d'emménagement souhaitée", "date", false)],
  },
  evenementiel: {
    nom: "Demande de devis",
    champs: [NOM, c("Type d'événement", "texte", true), c("Date de l'événement", "date", true), c("Nombre d'invités", "nombre", true), c("Lieu", "adresse", false), BUDGET],
  },
  hotellerie_tourisme: {
    nom: "Demande de réservation",
    champs: [NOM, c("Date d'arrivée", "date", true), c("Date de départ", "date", true), c("Nombre de personnes", "nombre", true), c("Demandes particulières", "texte", false), c("E-mail", "email", false)],
  },
  ecommerce: {
    nom: "Commande",
    champs: [NOM, c("Produits et quantités", "texte", true), c("Adresse de livraison", "adresse", true), TELEPHONE],
  },
  commerce: {
    nom: "Commande ou réservation de produit",
    champs: [NOM, c("Produits et quantités", "texte", true), c("Retrait ou livraison", "choix", true, "", ["Retrait en boutique", "Livraison"]), c("Adresse de livraison", "adresse", false, "Seulement pour une livraison.")],
  },
  transport_logistique: {
    nom: "Demande de transport",
    champs: [NOM, c("Lieu de départ", "adresse", true), c("Lieu d'arrivée", "adresse", true), c("Date", "date", true), c("Marchandise ou volume", "texte", true), c("Photos", "photo", false)],
  },
  education_formation: {
    nom: "Demande d'inscription",
    champs: [NOM, c("Formation souhaitée", "texte", true), c("Niveau actuel", "texte", false), c("E-mail", "email", false)],
  },
  services_professionnels: {
    nom: "Demande de prestation",
    champs: [NOM, c("Entreprise", "texte", false), c("Besoin", "texte", true), c("E-mail", "email", true), DELAI],
  },
  agence_marketing: {
    nom: "Brief de projet",
    champs: [NOM, c("Entreprise", "texte", true), c("Besoin", "texte", true, "Site, réseaux sociaux, campagne, identité visuelle…"), BUDGET, DELAI, c("E-mail", "email", true)],
  },
  beaute_bien_etre: {
    nom: "Demande de prestation",
    champs: [NOM, c("Prestation souhaitée", "texte", true), c("Date souhaitée", "date", false), c("Photo d'inspiration", "photo", false)],
  },
  sante: {
    nom: "Demande d'information",
    champs: [NOM, c("Motif (sans détail médical)", "texte", true, "Ne demandez jamais d'information médicale détaillée."), TELEPHONE],
  },
  association_ong: {
    nom: "Demande",
    champs: [NOM, c("Objet de la demande", "choix", true, "", ["Bénévolat", "Don", "Partenariat", "Aide", "Autre"]), c("Détails", "texte", true), c("E-mail", "email", false)],
  },
  autre: {
    nom: "Demande",
    champs: [NOM, c("Objet de la demande", "texte", true), c("Détails", "texte", false), TELEPHONE],
  },
};

export function formulaireDepuisMetier(code: string | null | undefined): Formulaire {
  const modele = MODELES_FORMULAIRE[code ?? ""] ?? MODELES_FORMULAIRE.autre;
  const f = validerFormulaire({ nom: modele.nom, champs: modele.champs.map((ch) => ({ ...ch, choix: ch.choix ?? [] })) });
  if (typeof f === "string") throw new Error(f);
  return f;
}

export function libelleStatutDemande(s: string) {
  return STATUTS_DEMANDE.find((x) => x.code === s)?.libelle ?? s;
}

// Export CSV : « ; » + BOM, cellules neutralisées contre les formules.
function cellule(v: string) {
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export type LigneExportDemande = { reference: string; created_at: string; statut: string; contact: string; canal: string | null; resume: string | null; valeurs: ValeurDemande[]; notes: string | null };

export function csvDemandes(lignes: LigneExportDemande[], formatDate: (iso: string) => string) {
  const libelles: string[] = [];
  for (const l of lignes) for (const v of l.valeurs) if (!libelles.includes(v.libelle)) libelles.push(v.libelle);
  const entete = ["Référence", "Date", "Statut", "Contact", "Canal", "Résumé", ...libelles, "Notes"];
  const corps = lignes.map((l) =>
    [l.reference, formatDate(l.created_at), libelleStatutDemande(l.statut), l.contact, l.canal ?? "", l.resume ?? "", ...libelles.map((lib) => l.valeurs.find((v) => v.libelle === lib)?.valeur ?? ""), l.notes ?? ""]
      .map((x) => cellule(String(x)))
      .join(";")
  );
  return `\ufeff${[entete.map(cellule).join(";"), ...corps].join("\r\n")}`;
}
