// ============================================================================
// Module Restaurant, R4 : fidélisation (sans dépendance serveur).
//  * réglages par établissement : avis Google (lien, délai), seuils des
//    segments automatiques (clients inactifs, gros paniers) ;
//  * critères des segments du Restaurant, évalués sur les vraies commandes ;
//  * règles d'envoi de la demande d'avis (une par commande, 30 jours entre
//    deux demandes au même client, jamais après un refus, une annulation ou
//    une réclamation) ;
//  * textes et modèles WhatsApp (avis : utilitaire ; relance : marketing) ;
//  * statistiques de fidélisation.
// Règles de Google : la demande est la même pour tous les clients (aucun
// filtre selon leur satisfaction) et n'offre aucune contrepartie.
// ============================================================================

import type { Devise } from "./menu-commun";
import type { StatutCommande } from "./commandes-commun";

export type ReglagesAvis = { actif: boolean; lien: string | null; delai_minutes: number };
// Message de bonne réception (migration 059) : remplace la demande d'avis
// seule quand il est activé ; le lien d'avis y est ajouté s'il est configuré.
export type ReglagesReception = { actif: boolean; delai_minutes: number };
export type ReglagesFidelisation = {
  avis: ReglagesAvis;
  reception: ReglagesReception;
  // Segment « clients inactifs » : aucune commande depuis N jours.
  inactif_jours: number;
  // Segment « gros paniers » : panier moyen d'au moins ce montant (0 = valeur
  // par défaut selon la devise).
  gros_panier: number;
};

export const DELAI_AVIS_DEFAUT = 60;
export const DELAI_RECEPTION_DEFAUT = 20;
export const LIMITES_RECEPTION = { delaiMin: 10, delaiMax: 24 * 60 };
// Réponse au message de bonne réception lue pendant 48 h.
export const FENETRE_REPONSE_RECEPTION_MS = 48 * 3600_000;
export const LIMITES_FIDELISATION = { delaiMin: 15, delaiMax: 24 * 60, inactifMin: 14, inactifMax: 365 };
export const JOURS_ENTRE_AVIS = 30;
export const JOURS_HABITUES = 60;
export const COMMANDES_HABITUES = 3;
export const JOURS_ATTRIBUTION_RELANCE = 7;
export const GROS_PANIER_DEFAUT: Record<Devise, number> = { XOF: 15000, EUR: 40 };

export const FIDELISATION_DEFAUT: ReglagesFidelisation = {
  avis: { actif: false, lien: null, delai_minutes: DELAI_AVIS_DEFAUT },
  reception: { actif: false, delai_minutes: DELAI_RECEPTION_DEFAUT },
  inactif_jours: 45,
  gros_panier: 0,
};

// Commandes qui comptent pour la fidélité : acceptées par l'établissement.
export const STATUTS_FIDELITE: StatutCommande[] = ["acceptee", "en_preparation", "prete", "en_livraison", "terminee"];
export const estCommandeValide = (statut: string) => (STATUTS_FIDELITE as string[]).includes(statut);

const objet = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

// Lien d'avis Google : https sur un domaine de Google seulement (lien
// « Obtenir plus d'avis » de la fiche d'établissement, ou lien court).
const HOTES_AVIS = /^(?:(?:www\.)?google\.[a-z.]{2,6}|search\.google\.com|maps\.google\.[a-z.]{2,6}|g\.page|maps\.app\.goo\.gl|goo\.gl|g\.co)$/i;
export function lienAvisValide(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t || t.length > 500) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== "https:" || u.username || u.password || !HOTES_AVIS.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function lireFidelisation(v: unknown): ReglagesFidelisation {
  const o = objet(v);
  const a = objet(o.avis);
  const delai = Number(a.delai_minutes);
  const inactif = Number(o.inactif_jours);
  const gros = Number(o.gros_panier);
  const lien = lienAvisValide(a.lien);
  const rc = objet(o.reception);
  const delaiR = Number(rc.delai_minutes);
  return {
    avis: {
      actif: a.actif === true && !!lien,
      lien,
      delai_minutes: Number.isInteger(delai) && delai >= LIMITES_FIDELISATION.delaiMin && delai <= LIMITES_FIDELISATION.delaiMax ? delai : DELAI_AVIS_DEFAUT,
    },
    reception: {
      actif: rc.actif === true,
      delai_minutes: Number.isInteger(delaiR) && delaiR >= LIMITES_RECEPTION.delaiMin && delaiR <= LIMITES_RECEPTION.delaiMax ? delaiR : DELAI_RECEPTION_DEFAUT,
    },
    inactif_jours: Number.isInteger(inactif) && inactif >= LIMITES_FIDELISATION.inactifMin && inactif <= LIMITES_FIDELISATION.inactifMax ? inactif : FIDELISATION_DEFAUT.inactif_jours,
    gros_panier: Number.isFinite(gros) && gros > 0 ? gros : 0,
  };
}

export const seuilGrosPanier = (f: ReglagesFidelisation, devise: Devise) => (f.gros_panier > 0 ? f.gros_panier : GROS_PANIER_DEFAUT[devise]);

// Validation des réglages saisis (Restaurant → Fidélisation).
export function validerFidelisation(v: unknown, devise: Devise): ReglagesFidelisation | string {
  const o = objet(v);
  const a = objet(o.avis);
  const actif = a.actif === true;
  const lienBrut = typeof a.lien === "string" ? a.lien.trim() : "";
  const lien = lienBrut ? lienAvisValide(lienBrut) : null;
  if (lienBrut && !lien) return "Lien d'avis Google : collez le lien https de votre fiche Google (bouton « Demander des avis » ou « Obtenir plus d'avis »).";
  if (actif && !lien) return "Pour demander des avis, collez d'abord le lien d'avis Google de l'établissement.";
  const delai = Number(a.delai_minutes ?? DELAI_AVIS_DEFAUT);
  if (!Number.isInteger(delai) || delai < LIMITES_FIDELISATION.delaiMin || delai > LIMITES_FIDELISATION.delaiMax) return "Délai de la demande d'avis : entre 15 minutes et 24 heures.";
  const rc = objet(o.reception);
  const delaiR = Number(rc.delai_minutes ?? DELAI_RECEPTION_DEFAUT);
  if (!Number.isInteger(delaiR) || delaiR < LIMITES_RECEPTION.delaiMin || delaiR > LIMITES_RECEPTION.delaiMax) return "Délai du message de bonne réception : entre 10 minutes et 24 heures.";
  const inactif = Number(o.inactif_jours ?? FIDELISATION_DEFAUT.inactif_jours);
  if (!Number.isInteger(inactif) || inactif < LIMITES_FIDELISATION.inactifMin || inactif > LIMITES_FIDELISATION.inactifMax) return "Clients inactifs : entre 14 et 365 jours sans commande.";
  const grosBrut = o.gros_panier === "" || o.gros_panier === null || o.gros_panier === undefined ? 0 : Number(String(o.gros_panier).replace(",", "."));
  if (!Number.isFinite(grosBrut) || grosBrut < 0 || grosBrut > 10_000_000) return "Gros paniers : montant invalide.";
  const gros = devise === "XOF" ? Math.round(grosBrut) : Math.round(grosBrut * 100) / 100;
  return { avis: { actif, lien, delai_minutes: delai }, reception: { actif: rc.actif === true, delai_minutes: delaiR }, inactif_jours: inactif, gros_panier: gros };
}

// --- Segments automatiques -----------------------------------------------------------

export const CRITERES_RESTAURANT = ["nouveaux", "habitues", "inactifs", "gros_paniers"] as const;
export type CritereRestaurant = (typeof CRITERES_RESTAURANT)[number];
export type FiltreRestaurant = { critere: CritereRestaurant; etablissementId: string; jours?: number; montant?: number };

export const LIBELLE_CRITERE: Record<CritereRestaurant, { titre: string; description: (f: FiltreRestaurant) => string }> = {
  nouveaux: { titre: "Nouveaux clients", description: () => "Une seule commande jusqu'ici" },
  habitues: { titre: "Habitués", description: () => `${COMMANDES_HABITUES} commandes ou plus sur ${JOURS_HABITUES} jours` },
  inactifs: { titre: "Clients inactifs", description: (f) => `Aucune commande depuis ${f.jours ?? FIDELISATION_DEFAUT.inactif_jours} jours` },
  gros_paniers: { titre: "Gros paniers", description: (f) => `Panier moyen d'au moins ${f.montant ?? 0}` },
};

export const codeSegmentAutomatique = (critere: CritereRestaurant, etablissementId: string) => `restaurant:${critere}:${etablissementId}`;

export function validerFiltreRestaurant(v: unknown): FiltreRestaurant | undefined {
  const o = objet(v);
  if (!(CRITERES_RESTAURANT as readonly string[]).includes(o.critere as string)) return undefined;
  if (typeof o.etablissementId !== "string" || !/^[0-9a-f-]{36}$/i.test(o.etablissementId)) return undefined;
  const f: FiltreRestaurant = { critere: o.critere as CritereRestaurant, etablissementId: o.etablissementId };
  const jours = Number(o.jours);
  if (f.critere === "inactifs") f.jours = Number.isInteger(jours) && jours >= 1 && jours <= 3650 ? jours : FIDELISATION_DEFAUT.inactif_jours;
  const montant = Number(o.montant);
  if (f.critere === "gros_paniers") f.montant = Number.isFinite(montant) && montant > 0 ? montant : 1;
  return f;
}

export type CommandeFidelite = { contact_id: string | null; etablissement_id: string; statut: string; total: number; created_at: string };

// Un client (ses commandes valides dans l'établissement) répond-il au critère ?
export function correspondCritere(commandes: Omit<CommandeFidelite, "contact_id">[], f: FiltreRestaurant, maintenant: Date): boolean {
  const valides = commandes.filter((c) => c.etablissement_id === f.etablissementId && estCommandeValide(c.statut));
  if (!valides.length) return false;
  const t = (c: { created_at: string }) => new Date(c.created_at).getTime();
  const jour = 86_400_000;
  switch (f.critere) {
    case "nouveaux":
      return valides.length === 1;
    case "habitues":
      return valides.filter((c) => t(c) >= maintenant.getTime() - JOURS_HABITUES * jour).length >= COMMANDES_HABITUES;
    case "inactifs":
      return Math.max(...valides.map(t)) < maintenant.getTime() - (f.jours ?? FIDELISATION_DEFAUT.inactif_jours) * jour;
    case "gros_paniers":
      return valides.reduce((s, c) => s + Number(c.total), 0) / valides.length >= (f.montant ?? 0);
  }
}

// Contacts répondant au critère, d'après toutes les commandes lues.
export function contactsDuCritere(commandes: CommandeFidelite[], f: FiltreRestaurant, maintenant: Date): Set<string> {
  const parContact = new Map<string, CommandeFidelite[]>();
  for (const c of commandes) {
    if (!c.contact_id) continue;
    parContact.set(c.contact_id, [...(parContact.get(c.contact_id) ?? []), c]);
  }
  const r = new Set<string>();
  for (const [id, liste] of parContact) if (correspondCritere(liste, f, maintenant)) r.add(id);
  return r;
}

// Filtres des quatre segments automatiques d'un établissement.
export function filtresAutomatiques(etablissementId: string, f: ReglagesFidelisation, devise: Devise): Record<CritereRestaurant, FiltreRestaurant> {
  return {
    nouveaux: { critere: "nouveaux", etablissementId },
    habitues: { critere: "habitues", etablissementId },
    inactifs: { critere: "inactifs", etablissementId, jours: f.inactif_jours },
    gros_paniers: { critere: "gros_paniers", etablissementId, montant: seuilGrosPanier(f, devise) },
  };
}

// --- Demande d'avis Google ---------------------------------------------------------------

export type CommandeAvis = { statut: string; terminee_le: string | null; reclamation_le: string | null; paiement_statut?: string | null; contact_id: string | null };

// Motif pour lequel aucune demande n'est envoyée pour cette commande (null :
// la demande peut partir). dernierAvisContact : dernière demande envoyée au
// même client ; transfert : conversation passée à l'équipe après la commande.
export function motifSansAvis(
  c: CommandeAvis,
  e: { reglages: ReglagesAvis; dernierAvisContact: string | null; transfertApresCommande: boolean; maintenant: Date }
): string | null {
  if (!e.reglages.actif || !e.reglages.lien) return "Demande d'avis désactivée";
  if (c.statut === "refusee" || c.statut === "annulee") return "Commande refusée ou annulée";
  if (c.statut !== "terminee" || !c.terminee_le) return "Commande pas encore terminée";
  if (c.reclamation_le) return "Réclamation signalée sur la commande";
  if (c.paiement_statut === "a_rembourser" || c.paiement_statut === "remboursee") return "Commande remboursée";
  if (e.transfertApresCommande) return "Conversation transférée à l'équipe après la commande (réclamation possible)";
  if (!c.contact_id) return "Client inconnu";
  if (e.dernierAvisContact && new Date(e.dernierAvisContact).getTime() > e.maintenant.getTime() - JOURS_ENTRE_AVIS * 86_400_000) return `Avis déjà demandé à ce client il y a moins de ${JOURS_ENTRE_AVIS} jours`;
  return null;
}

// La demande est due : délai écoulé depuis « terminée » (au plus 3 jours).
export function avisDu(c: { terminee_le: string | null }, reglages: ReglagesAvis, maintenant: Date) {
  if (!c.terminee_le) return false;
  const t = new Date(c.terminee_le).getTime();
  return t <= maintenant.getTime() - reglages.delai_minutes * 60_000 && t > maintenant.getTime() - 3 * 86_400_000;
}

// --- Message de bonne réception (migration 059) ---------------------------------------

export type CommandeReception = CommandeAvis & {
  mode: string;
  created_at: string;
  pret_estime_le: string | null;
  livraison_arrivee_eta: string | null;
};

export const STATUTS_RECEPTION_SANS_TERMINEE = ["acceptee", "en_preparation", "prete", "en_livraison"];

// Instant du message : délai après « terminée » (livrée) ; si la commande n'a
// jamais été passée en terminée, délai après l'heure d'arrivée estimée
// (prestataire, ou prête + délai de livraison). null : pas encore dû ou
// jamais (commande de plus de 3 jours, sans heure estimée).
export function instantReception(c: CommandeReception, reglages: ReglagesReception, delaiLivraisonMinutes: number): number | null {
  const delai = reglages.delai_minutes * 60_000;
  if (c.statut === "terminee" && c.terminee_le) return Date.parse(c.terminee_le) + delai;
  if (!STATUTS_RECEPTION_SANS_TERMINEE.includes(c.statut)) return null;
  const arrivee = c.livraison_arrivee_eta
    ? Date.parse(c.livraison_arrivee_eta)
    : c.pret_estime_le
      ? Date.parse(c.pret_estime_le) + (c.mode === "livraison" ? delaiLivraisonMinutes * 60_000 : 0)
      : null;
  return arrivee === null ? null : arrivee + delai;
}

export function receptionDue(c: CommandeReception, reglages: ReglagesReception, delaiLivraisonMinutes: number, maintenant: Date): boolean {
  if (!reglages.actif) return false;
  if (Date.parse(c.created_at) < maintenant.getTime() - 3 * 86_400_000) return false;
  const t = instantReception(c, reglages, delaiLivraisonMinutes);
  return t !== null && t <= maintenant.getTime();
}

// Aucun message de bonne réception pour cette commande (mêmes règles que
// la R4, sauf le délai de 30 jours, qui ne retire que le lien d'avis).
export function motifSansReception(c: CommandeAvis, e: { transfertApresCommande: boolean }): string | null {
  if (c.statut === "refusee" || c.statut === "annulee") return "Commande refusée ou annulée";
  if (c.reclamation_le) return "Réclamation signalée sur la commande";
  if (c.paiement_statut === "a_rembourser" || c.paiement_statut === "remboursee") return "Commande remboursée";
  if (e.transfertApresCommande) return "Conversation transférée à l'équipe après la commande";
  if (!c.contact_id) return "Client inconnu";
  return null;
}

// Le lien d'avis peut-il accompagner le message ? (configuré, et aucun avis
// demandé à ce client depuis 30 jours)
export function lienAvisPermis(avis: ReglagesAvis, dernierAvisContact: string | null, maintenant: Date): boolean {
  if (!avis.lien) return false;
  return !dernierAvisContact || new Date(dernierAvisContact).getTime() <= maintenant.getTime() - JOURS_ENTRE_AVIS * 86_400_000;
}

const sansAccents = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// La réponse du client signale-t-elle un problème ? (« il manque la
// boisson », « c'était froid », « pas reçu »…). « Pas de souci », « aucun
// problème », « tout est parfait » ne sont pas des problèmes.
export function signaleProbleme(texte: string | null | undefined): boolean {
  if (!texte) return false;
  const t = sansAccents(texte.toLowerCase()).replace(/[’']/g, "'");
  const neutre = t.replace(/\b(pas de|aucun|sans|zero|0|y a pas de|il n'y a pas de|pas le moindre|no)\s+(souci|soucis|probleme|problemes|probleme|plainte|reclamation|problem|issue)s?\b/g, " ");
  if (/\b(tout (est|etait) (bon|parfait|nickel|top)|parfait|delicieux|super bon|tres bon|un regal|regale)\b/.test(neutre) && !/\b(mais|sauf|par contre|cependant)\b/.test(neutre)) return false;
  return /\b(souci|soucis|probleme|problemes|plainte|reclamation|manque|manquait|manquant|oubli|oublie|oubliee|pas (recu|eu|arrive|arrivee|livre|livree|bon|cuit|chaud)|jamais (recu|arrive|arrivee|eu)|toujours pas|froid|froide|tiede|brule|brulee|cru|crue|renverse|renversee|casse|cassee|abime|abimee|erreur|mauvais|mauvaise|pas la bonne|pas le bon|retard|en retard|decu|decue|degueu|immangeable|malade|cheveu|insecte|rembours|wrong|missing|cold|late|never (arrived|received)|not (received|arrived))\b/.test(neutre);
}

// Texte identique pour tous les clients, sans contrepartie.
export function texteDemandeAvis(nomEtablissement: string, lien: string, tutoiement: boolean): string {
  return tutoiement
    ? `Merci d'avoir commandé chez ${nomEtablissement} ! Si tu as un moment, ton avis sur Google m'aiderait beaucoup : ${lien}`
    : `Merci d'avoir commandé chez ${nomEtablissement} ! Si vous avez un moment, votre avis sur Google m'aiderait beaucoup : ${lien}`;
}

// --- Modèles WhatsApp ---------------------------------------------------------------------

// Bouton de la relance : 20 caractères au plus chez Meta (« Recommander comme
// la dernière fois » n'y tient pas).
export const BOUTON_RECOMMANDER = "Recommander pareil";
export const ID_BOUTON_RECOMMANDER = "recommander_pareil";
export const estChoixRecommander = (choix: string | null | undefined) => !!choix && choix.trim().toLowerCase() === ID_BOUTON_RECOMMANDER;

export type DefinitionFidelisation = {
  nom: string;
  categorie: "utilitaire" | "marketing";
  corps: string;
  exemples: Record<string, string>;
  boutons: { type: "reponse_rapide"; titre: string }[];
  defautPrenom?: string;
};

export function modeleAvis(tutoiement: boolean): DefinitionFidelisation {
  return {
    nom: tutoiement ? "avis_google_tu" : "avis_google_vous",
    categorie: "utilitaire",
    corps: tutoiement
      ? "Merci pour ta commande {{numero}} chez {{restaurant}} ! Si tu as un moment, tu peux laisser ton avis sur Google : {{lien_avis}} . Merci beaucoup !"
      : "Merci pour votre commande {{numero}} chez {{restaurant}} ! Si vous avez un moment, vous pouvez laisser votre avis sur Google : {{lien_avis}} . Merci beaucoup !",
    exemples: { numero: "#012", restaurant: "Chez Awa", lien_avis: "https://app.akilai.sn/api/restaurant/avis/exemple123456789" },
    boutons: [],
  };
}

export function modeleRelance(tutoiement: boolean): DefinitionFidelisation {
  return {
    // v2 : texte à la première personne (le premier parlait de « toute l'équipe »).
    nom: tutoiement ? "relance_ca_fait_longtemps_v2_tu" : "relance_ca_fait_longtemps_v2_vous",
    categorie: "marketing",
    corps: tutoiement
      ? "Bonjour {{prenom}}, ça fait longtemps ! Je serais ravi de te revoir chez {{restaurant}} très vite. {{offre}} Appuie sur « Recommander pareil » pour retrouver ta dernière commande."
      : "Bonjour {{prenom}}, cela fait longtemps ! Je serais ravi de vous revoir chez {{restaurant}} très vite. {{offre}} Appuyez sur « Recommander pareil » pour retrouver votre dernière commande.",
    // Prénom absent de la fiche : « Bonjour à toi » / « Bonjour à vous ».
    defautPrenom: tutoiement ? "à toi" : "à vous",
    exemples: { prenom: "Awa", restaurant: "Chez Awa", offre: "Avec le code RETOUR10, -10 % sur ta commande jusqu'au 15/01." },
    boutons: [
      { type: "reponse_rapide", titre: BOUTON_RECOMMANDER },
      { type: "reponse_rapide", titre: "Arrêter les promos" },
    ],
  };
}

// Phrase de l'offre insérée dans la relance (variable {{offre}}, jamais vide).
export function texteOffreRelance(o: { code: string; type: "montant" | "pourcentage"; valeur: number; expireLe: string } | null, devise: Devise, tutoiement: boolean, dateFin: string): string {
  if (!o) return tutoiement ? "Tes plats préférés t'attendent." : "Vos plats préférés vous attendent.";
  const remise = o.type === "pourcentage" ? `-${o.valeur} %` : `-${o.valeur} ${devise === "XOF" ? "F CFA" : "€"}`;
  return tutoiement
    ? `Avec le code ${o.code}, ${remise} sur ta prochaine commande jusqu'au ${dateFin} (une fois par client).`
    : `Avec le code ${o.code}, ${remise} sur votre prochaine commande jusqu'au ${dateFin} (une fois par client).`;
}

// Code promo de relance : lettres et chiffres lisibles, sans 0/O ni 1/I.
export function codeRelance(aleatoire: () => number = Math.random): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 4; i++) s += alphabet[Math.floor(aleatoire() * alphabet.length)];
  return `RETOUR${s}`;
}

// --- Statistiques -----------------------------------------------------------------------

export type LigneFidelite = CommandeFidelite & { campagne_id: string | null; remises: { type: string; code?: string }[] | null };
export type AvisStat = { statut: string; envoye_le: string | null; clic_le: string | null; created_at: string };
export type StatistiquesFidelisation = {
  clients: number;
  revenants: number;
  // Part des clients de la période qui avaient déjà commandé (ou ont commandé
  // plusieurs fois sur la période), en %.
  tauxRetour: number | null;
  commandesRelance: number;
  codes: { code: string; nombre: number }[];
  codesUtilises: number;
  avisDemandes: number;
  avisClics: number;
};

// historique : commandes valides de toutes dates (avant et pendant la
// période) des contacts de la période.
export function calculerFidelisation(lignes: LigneFidelite[], avis: AvisStat[], debut: Date, fin: Date): StatistiquesFidelisation {
  const dans = (iso: string | null) => !!iso && new Date(iso) >= debut && new Date(iso) < fin;
  const valides = lignes.filter((l) => estCommandeValide(l.statut));
  const periode = valides.filter((l) => dans(l.created_at));
  const clients = new Set(periode.map((l) => l.contact_id).filter((x): x is string => !!x));
  let revenants = 0;
  for (const id of clients) {
    const toutes = valides.filter((l) => l.contact_id === id);
    const avant = toutes.some((l) => new Date(l.created_at) < debut);
    const pendant = toutes.filter((l) => dans(l.created_at)).length;
    if (avant || pendant >= 2) revenants++;
  }
  const codes = new Map<string, number>();
  for (const l of periode) for (const r of l.remises ?? []) if (r.type === "code" && r.code) codes.set(r.code, (codes.get(r.code) ?? 0) + 1);
  const avisPeriode = avis.filter((a) => a.statut === "envoye" && dans(a.envoye_le));
  return {
    clients: clients.size,
    revenants,
    tauxRetour: clients.size ? Math.round((revenants / clients.size) * 100) : null,
    commandesRelance: periode.filter((l) => !!l.campagne_id).length,
    codes: [...codes].map(([code, nombre]) => ({ code, nombre })).sort((a, b) => b.nombre - a.nombre),
    codesUtilises: [...codes.values()].reduce((s, n) => s + n, 0),
    avisDemandes: avisPeriode.length,
    avisClics: avisPeriode.filter((a) => !!a.clic_le).length,
  };
}

// « Une de tes dernières commandes ? » : identifiant de ligne de la liste
// (RECOMMANDER:<id de la commande>).
export const PREFIXE_RECOMMANDER = "RECOMMANDER:";
export const commandeDuChoixRecommander = (choix: string | null | undefined): string | null => {
  const m = /^RECOMMANDER:([0-9a-f-]{36})$/i.exec((choix ?? "").trim());
  return m ? m[1].toLowerCase() : null;
};

type ArticleSignature = { ref_id: string; type?: string; quantite: number; nom?: string; prix_unitaire?: number; options?: { nom: string }[]; choix?: { produit_id: string }[] };

// Signature du contenu d'une commande (plats, quantités, options, choix de
// formule ; plats offerts ignorés) : deux commandes identiques n'en font
// qu'une dans la liste.
export function signatureCommande(articles: unknown): string {
  const lignes = (Array.isArray(articles) ? (articles as ArticleSignature[]) : [])
    .filter((a) => !(a.prix_unitaire === 0 && / \(offert\)$/.test(a.nom ?? "")))
    .map((a) => `${a.type ?? "produit"}:${a.ref_id}:${(a.options ?? []).map((o) => o.nom).sort().join("+")}:${(a.choix ?? []).map((c) => c.produit_id).sort().join("+")}`);
  const quantites = new Map<string, number>();
  (Array.isArray(articles) ? (articles as ArticleSignature[]) : [])
    .filter((a) => !(a.prix_unitaire === 0 && / \(offert\)$/.test(a.nom ?? "")))
    .forEach((a, i) => quantites.set(lignes[i], (quantites.get(lignes[i]) ?? 0) + (a.quantite || 1)));
  return [...quantites.entries()].map(([l, q]) => `${q}x${l}`).sort().join("|");
}

// Commandes différentes, de la plus récente à la plus ancienne (n au plus).
export function commandesDistinctes<T extends { articles: unknown }>(commandes: T[], n = 3): T[] {
  const vues = new Set<string>();
  const res: T[] = [];
  for (const c of commandes) {
    const s = signatureCommande(c.articles);
    if (!s || vues.has(s)) continue;
    vues.add(s);
    res.push(c);
    if (res.length >= n) break;
  }
  return res;
}
