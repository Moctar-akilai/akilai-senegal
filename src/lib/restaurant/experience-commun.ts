// ============================================================================
// Module Restaurant, R1-d : expérience de commande (sans dépendance serveur).
// Ton de l'assistant, frais de service par mode, offres (remise de bienvenue,
// produit offert dès un montant, codes promo). Tous les montants sont
// calculés ici, par le serveur, jamais par l'IA.
// ============================================================================

import type { Devise } from "./menu-commun";
import { lirePrix } from "./menu-commun";
import { lireMessagesSuivi, validerMessagesSuivi, type MessagesSuiviPerso } from "./suivi-messages-commun";
import { lireReclamations, RECLAMATIONS_DEFAUT, validerReclamations, type GesteAccorde, type ReglagesReclamations } from "./reclamations-commun";

export type ModeExperience = "sur_place" | "a_emporter" | "livraison";
export type Ton = "tutoiement" | "vouvoiement";
export type TypeMontant = "montant" | "pourcentage";
export type FraisService = { type: TypeMontant; valeur: number } | null;
// R4 : usage_unique = une seule fois par client ; expire_le = dernier
// instant de validité ; relance = code créé pour une campagne de relance.
export type CodePromo = { code: string; type: TypeMontant; valeur: number; minimum: number; actif: boolean; usage_unique?: boolean; expire_le?: string | null; relance?: boolean };
export type ReglagesExperience = {
  ton: Ton;
  frais_service: Record<ModeExperience, FraisService>;
  offres: {
    bienvenue: { actif: boolean; type: TypeMontant; valeur: number; minimum: number };
    produit_offert: { actif: boolean; seuil: number; produit_id: string | null };
    codes: CodePromo[];
  };
  // Textes des messages de suivi de commande (vide = texte par défaut).
  messages: MessagesSuiviPerso;
  // Réclamations après une commande (migration 060).
  reclamations: ReglagesReclamations;
  // Ventes additionnelles : dans le menu (groupe « Un petit extra ? » sur la
  // fiche d'un plat), après le récapitulatif (une proposition avant la
  // confirmation), les deux, ou aucune ; suggestion générale proposée après
  // le récapitulatif.
  ventes: ReglagesVentes;
  // Message d'accueil : envoyé au premier contact ou après une longue
  // absence (ABSENCE_ACCUEIL_JOURS), jamais à chaque commande.
  accueil: ReglagesAccueil;
};
export type ReglagesAccueil = { actif: boolean; texte: string | null };
export const ACCUEIL_DEFAUT: ReglagesAccueil = { actif: false, texte: null };
export const ABSENCE_ACCUEIL_JOURS = 30;
export const LONGUEUR_ACCUEIL = 400;
export const VARIABLES_ACCUEIL = ["{prenom}", "{nom}"] as const;
export const TEXTE_ACCUEIL_DEFAUT = {
  tu: "Bonjour {prenom}, bienvenue chez {nom} ! Ici, tu commandes directement dans le chat : tu choisis, tu paies, je prépare et je te livre.",
  vous: "Bonjour {prenom}, bienvenue chez {nom} ! Ici, vous commandez directement dans le chat : vous choisissez, vous payez, je prépare et je vous livre.",
};
export function lireAccueil(v: unknown): ReglagesAccueil {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const texte = typeof o.texte === "string" && o.texte.trim() ? o.texte.trim().slice(0, LONGUEUR_ACCUEIL) : null;
  return { actif: o.actif === true, texte };
}
// Texte final : variables remplacées ; prénom inconnu → « Bonjour, … »
// (virgule et espace retirés proprement).
export function texteAccueil(r: ReglagesAccueil, opts: { tutoiement: boolean; prenom: string | null; nom: string }): string | null {
  if (!r.actif) return null;
  const base = r.texte ?? (opts.tutoiement ? TEXTE_ACCUEIL_DEFAUT.tu : TEXTE_ACCUEIL_DEFAUT.vous);
  let t = base.replace(/\{nom\}/g, opts.nom);
  t = opts.prenom ? t.replace(/\{prenom\}/g, opts.prenom) : t.replace(/\s*\{prenom\}\s*(?=[,!.?])/g, "").replace(/\s*\{prenom\}/g, "");
  return t.replace(/\s{2,}/g, " ").trim() || null;
}
// Premier contact ou longue absence : aucun message avant celui-ci, ou le
// précédent date de plus de ABSENCE_ACCUEIL_JOURS jours.
export function accueilDu(precedentLe: string | null | undefined, maintenant: Date): boolean {
  if (!precedentLe) return true;
  const t = Date.parse(precedentLe);
  return Number.isFinite(t) && maintenant.getTime() - t >= ABSENCE_ACCUEIL_JOURS * 86_400_000;
}
export type ModeVentes = "menu" | "apres" | "les_deux" | "aucune";
export type ReglagesVentes = { mode: ModeVentes; suggestion_generale: string | null };
export const MODES_VENTES: ModeVentes[] = ["apres", "menu", "les_deux", "aucune"];
export const LIBELLES_MODES_VENTES: Record<ModeVentes, { titre: string; detail: string }> = {
  apres: { titre: "Après le récapitulatif", detail: "Une seule proposition dans le récapitulatif, avec un bouton « Ajouter » : « Une boisson avec ça ? »." },
  menu: { titre: "Dans le menu", detail: "Groupe facultatif « Un petit extra ? » sur la fiche d'un plat (suggestions du plat) ; aucune relance après." },
  les_deux: { titre: "Les deux", detail: "Le groupe « Un petit extra ? » dans le menu, puis une proposition après le récapitulatif." },
  aucune: { titre: "Aucune", detail: "Aucune vente additionnelle." },
};
export const VENTES_DEFAUT: ReglagesVentes = { mode: "apres", suggestion_generale: null };
export const ventesDansMenu = (v: ReglagesVentes) => v.mode === "menu" || v.mode === "les_deux";
export const ventesApresRecap = (v: ReglagesVentes) => v.mode === "apres" || v.mode === "les_deux";
export function lireVentes(v: unknown): ReglagesVentes {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  return {
    mode: MODES_VENTES.includes(o.mode as ModeVentes) ? (o.mode as ModeVentes) : "apres",
    suggestion_generale: typeof o.suggestion_generale === "string" && /^[0-9a-f-]{36}$/i.test(o.suggestion_generale) ? o.suggestion_generale : null,
  };
}
export type Remise = { type: "bienvenue" | "code" | "produit_offert" | "geste"; libelle: string; montant: number; code?: string };
// Geste accordé après une réclamation, encore valable pour ce client.
export type GesteValable = Pick<GesteAccorde, "type" | "code" | "montant_type" | "valeur" | "plafond" | "produit_id" | "produit_nom" | "expire_le">;

export const MODES_EXPERIENCE: ModeExperience[] = ["sur_place", "a_emporter", "livraison"];
export const LIMITES_EXPERIENCE = { codes: 20, longueurCode: 20, pourcentage: 90 };

export const EXPERIENCE_DEFAUT: ReglagesExperience = {
  ton: "tutoiement",
  frais_service: { sur_place: null, a_emporter: null, livraison: null },
  offres: {
    bienvenue: { actif: false, type: "pourcentage", valeur: 10, minimum: 0 },
    produit_offert: { actif: false, seuil: 0, produit_id: null },
    codes: [],
  },
  messages: {},
  reclamations: RECLAMATIONS_DEFAUT,
  ventes: VENTES_DEFAUT,
  accueil: ACCUEIL_DEFAUT,
};

const objet = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const nombre = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const typeMontant = (v: unknown): TypeMontant => (v === "montant" ? "montant" : "pourcentage");

export function lireExperience(v: unknown): ReglagesExperience {
  const o = objet(v);
  const fs = objet(o.frais_service);
  const of = objet(o.offres);
  const b = objet(of.bienvenue);
  const po = objet(of.produit_offert);
  const frais = (x: unknown): FraisService => {
    const f = objet(x);
    const valeur = nombre(f.valeur);
    return valeur > 0 ? { type: typeMontant(f.type), valeur } : null;
  };
  return {
    ton: o.ton === "vouvoiement" ? "vouvoiement" : "tutoiement",
    frais_service: { sur_place: frais(fs.sur_place), a_emporter: frais(fs.a_emporter), livraison: frais(fs.livraison) },
    offres: {
      bienvenue: { actif: b.actif === true, type: typeMontant(b.type), valeur: nombre(b.valeur, 10), minimum: nombre(b.minimum) },
      produit_offert: { actif: po.actif === true, seuil: nombre(po.seuil), produit_id: typeof po.produit_id === "string" ? po.produit_id : null },
      codes: (Array.isArray(of.codes) ? of.codes : []).map((c) => {
        const x = objet(c);
        return { code: String(x.code ?? ""), type: typeMontant(x.type), valeur: nombre(x.valeur), minimum: nombre(x.minimum), actif: x.actif !== false, ...optionsCode(x) };
      }).filter((c) => c.code && c.valeur > 0),
    },
    messages: lireMessagesSuivi(o.messages),
    reclamations: lireReclamations(o.reclamations),
    ventes: lireVentes(o.ventes),
    accueil: lireAccueil(o.accueil),
  };
}

// Options R4 d'un code (usage unique, date de fin, code de relance).
function optionsCode(x: Record<string, unknown>): Pick<CodePromo, "usage_unique" | "expire_le" | "relance"> {
  const r: Pick<CodePromo, "usage_unique" | "expire_le" | "relance"> = {};
  if (x.usage_unique === true) r.usage_unique = true;
  if (typeof x.expire_le === "string" && !Number.isNaN(new Date(x.expire_le).getTime())) r.expire_le = new Date(x.expire_le).toISOString();
  if (x.relance === true) r.relance = true;
  return r;
}

export const codeExpire = (c: Pick<CodePromo, "expire_le">, maintenant: Date) => !!c.expire_le && new Date(c.expire_le).getTime() < maintenant.getTime();

export const normaliserCode = (c: string) => c.trim().toUpperCase().replace(/\s+/g, "");

// Validation des réglages saisis dans Restaurant → Réglages → Expérience.
export function validerExperience(v: unknown, devise: Devise): ReglagesExperience | string {
  const o = objet(v);
  const prix = (x: unknown) => (x === "" || x === null || x === undefined ? 0 : lirePrix(x, devise));
  const valeurType = (type: TypeMontant, x: unknown, quoi: string): number | string => {
    if (type === "pourcentage") {
      const n = Number(x);
      if (!Number.isFinite(n) || n <= 0 || n > LIMITES_EXPERIENCE.pourcentage) return `${quoi} : pourcentage invalide (1 à ${LIMITES_EXPERIENCE.pourcentage} %).`;
      return Math.round(n * 100) / 100;
    }
    const p = prix(x);
    if (p === null || p <= 0) return `${quoi} : montant invalide.`;
    return p;
  };
  const fs = objet(o.frais_service);
  const frais: Record<ModeExperience, FraisService> = { sur_place: null, a_emporter: null, livraison: null };
  for (const m of MODES_EXPERIENCE) {
    const f = objet(fs[m]);
    if (f.valeur === "" || f.valeur === null || f.valeur === undefined || Number(f.valeur) === 0) continue;
    const t = typeMontant(f.type);
    const val = valeurType(t, f.valeur, "Frais de service");
    if (typeof val === "string") return val;
    frais[m] = { type: t, valeur: val };
  }
  const of = objet(o.offres);
  const b = objet(of.bienvenue);
  const bType = typeMontant(b.type);
  let bienvenue = { ...EXPERIENCE_DEFAUT.offres.bienvenue, actif: false, type: bType };
  if (b.actif === true) {
    const val = valeurType(bType, b.valeur, "Remise de bienvenue");
    if (typeof val === "string") return val;
    const min = prix(b.minimum);
    if (min === null) return "Remise de bienvenue : minimum invalide.";
    bienvenue = { actif: true, type: bType, valeur: val, minimum: min };
  }
  const po = objet(of.produit_offert);
  let produit_offert = { actif: false, seuil: 0, produit_id: null as string | null };
  if (po.actif === true) {
    const seuil = prix(po.seuil);
    if (seuil === null || seuil <= 0) return "Produit offert : montant à partir duquel il est offert invalide.";
    if (typeof po.produit_id !== "string" || !/^[0-9a-f-]{36}$/i.test(po.produit_id)) return "Produit offert : choisissez le plat offert.";
    produit_offert = { actif: true, seuil, produit_id: po.produit_id };
  }
  const codes: CodePromo[] = [];
  const brut = Array.isArray(of.codes) ? of.codes : [];
  if (brut.length > LIMITES_EXPERIENCE.codes) return `${LIMITES_EXPERIENCE.codes} codes promo au plus.`;
  for (const c of brut) {
    const x = objet(c);
    const code = normaliserCode(String(x.code ?? ""));
    if (!code) continue;
    if (!/^[A-Z0-9_-]{2,20}$/.test(code)) return `Code promo « ${code.slice(0, 20)} » invalide (2 à 20 lettres, chiffres, - ou _).`;
    if (codes.some((k) => k.code === code)) return `Le code promo « ${code} » est en double.`;
    const t = typeMontant(x.type);
    const val = valeurType(t, x.valeur, `Code ${code}`);
    if (typeof val === "string") return val;
    const min = prix(x.minimum);
    if (min === null) return `Code ${code} : minimum invalide.`;
    codes.push({ code, type: t, valeur: val, minimum: min, actif: x.actif !== false, ...optionsCode(x) });
  }
  const messages = validerMessagesSuivi(o.messages, true);
  if (typeof messages === "string") return messages;
  const reclamations = validerReclamations(o.reclamations ?? RECLAMATIONS_DEFAUT, devise);
  if (typeof reclamations === "string") return reclamations;
  const vb = objet(o.ventes);
  if (vb.mode !== undefined && !MODES_VENTES.includes(vb.mode as ModeVentes)) return "Ventes additionnelles : choix invalide.";
  if (vb.suggestion_generale && (typeof vb.suggestion_generale !== "string" || !/^[0-9a-f-]{36}$/i.test(vb.suggestion_generale))) return "Ventes additionnelles : suggestion générale invalide.";
  const ventes = lireVentes(vb);
  const ab = objet(o.accueil);
  if (typeof ab.texte === "string" && ab.texte.trim().length > LONGUEUR_ACCUEIL) return `Message d'accueil : ${LONGUEUR_ACCUEIL} caractères au plus.`;
  if (typeof ab.texte === "string") {
    const inconnue = (ab.texte.match(/\{[^}]*\}/g) ?? []).find((v) => !(VARIABLES_ACCUEIL as readonly string[]).includes(v));
    if (inconnue) return `Message d'accueil : variable ${inconnue} inconnue (variables possibles : ${VARIABLES_ACCUEIL.join(", ")}).`;
  }
  const accueil = lireAccueil(ab);
  return { ton: o.ton === "vouvoiement" ? "vouvoiement" : "tutoiement", frais_service: frais, offres: { bienvenue, produit_offert, codes }, messages, reclamations, ventes, accueil };
}

export function arrondir(v: number, devise: Devise) {
  return devise === "XOF" ? Math.round(v) : Math.round(v * 100) / 100;
}

const appliquer = (base: number, type: TypeMontant, valeur: number, devise: Devise) =>
  arrondir(type === "pourcentage" ? (base * valeur) / 100 : valeur, devise);

export function calculerFraisService(sousTotal: number, mode: ModeExperience | null, exp: ReglagesExperience, devise: Devise): number {
  if (!mode) return 0;
  const f = exp.frais_service[mode];
  return f ? appliquer(sousTotal, f.type, f.valeur, devise) : 0;
}

export type ResultatOffres = { remises: Remise[]; remise: number; produitOffert: { id: string; nom: string } | null; erreurCode: string | null };

// Remises : bienvenue (première commande du contact) et code promo ne se
// cumulent pas : la plus avantageuse est retenue. Le produit offert s'ajoute.
export function calculerOffres(entree: {
  sousTotal: number;
  exp: ReglagesExperience;
  devise: Devise;
  premiereCommande: boolean;
  code: string | null;
  produits: { id: string; nom: string; disponible: boolean }[];
  // R4 : codes déjà utilisés par ce client (commandes valides), instant.
  codesUtilises?: string[];
  maintenant?: Date;
  // Migration 060 : geste accordé après une réclamation (appliqué tout seul
  // à la commande suivante, une fois), et frais de livraison de la commande.
  gestes?: GesteValable[];
  fraisLivraison?: number;
  livraison?: boolean;
}): ResultatOffres {
  const { sousTotal: st, exp, devise } = entree;
  const candidates: Remise[] = [];
  let erreurCode: string | null = null;
  const b = exp.offres.bienvenue;
  if (b.actif && entree.premiereCommande && st >= b.minimum) {
    candidates.push({ type: "bienvenue", libelle: b.type === "pourcentage" ? `Bienvenue (-${b.valeur} %)` : "Bienvenue", montant: Math.min(st, appliquer(st, b.type, b.valeur, devise)) });
  }
  if (entree.code) {
    const code = normaliserCode(entree.code);
    const c = exp.offres.codes.find((k) => k.code === code && k.actif);
    // Code d'un geste de réclamation : appliqué plus bas, tout seul.
    if (!c && (entree.gestes ?? []).some((g) => normaliserCode(g.code) === code)) erreurCode = null;
    else if (!c) erreurCode = `Le code « ${code} » n'est pas valable.`;
    else if (codeExpire(c, entree.maintenant ?? new Date())) erreurCode = `Le code ${code} n'est plus valable.`;
    else if (c.usage_unique && (entree.codesUtilises ?? []).map(normaliserCode).includes(code)) erreurCode = `Le code ${code} a déjà été utilisé : il est valable une seule fois.`;
    else if (st < c.minimum) erreurCode = `Le code ${code} est valable à partir de ${c.minimum} ${devise === "XOF" ? "F CFA" : "€"} de commande.`;
    else candidates.push({ type: "code", code, libelle: c.type === "pourcentage" ? `Code ${code} (-${c.valeur} %)` : `Code ${code}`, montant: Math.min(st, appliquer(st, c.type, c.valeur, devise)) });
  }
  // Geste valable : le premier qui s'applique à cette commande. Un code de
  // réduction se compare aux autres remises (pas de cumul) ; livraison et
  // plat offerts s'ajoutent.
  const maintenantOffres = entree.maintenant ?? new Date();
  const utilises = (entree.codesUtilises ?? []).map(normaliserCode);
  const gestes = (entree.gestes ?? []).filter((g) => !utilises.includes(normaliserCode(g.code)) && new Date(g.expire_le).getTime() >= maintenantOffres.getTime());
  let gesteAjoute: Remise | null = null;
  let platGeste: ResultatOffres["produitOffert"] = null;
  for (const g of gestes) {
    if (g.type === "code" && g.valeur) {
      let m = Math.min(st, appliquer(st, g.montant_type === "pourcentage" ? "pourcentage" : "montant", g.valeur, devise));
      if (g.montant_type === "pourcentage" && g.plafond) m = Math.min(m, g.plafond);
      if (m > 0) {
        candidates.push({ type: "geste", code: g.code, libelle: `Geste ${g.code}`, montant: m });
        break;
      }
    } else if (g.type === "livraison_offerte" && entree.livraison && (entree.fraisLivraison ?? 0) > 0) {
      gesteAjoute = { type: "geste", code: g.code, libelle: `Livraison offerte (${g.code})`, montant: entree.fraisLivraison ?? 0 };
      break;
    } else if (g.type === "plat_offert" && g.produit_id) {
      const p = entree.produits.find((x) => x.id === g.produit_id && x.disponible);
      if (p) {
        platGeste = { id: p.id, nom: p.nom };
        gesteAjoute = { type: "geste", code: g.code, libelle: `${p.nom} offert (${g.code})`, montant: 0 };
        break;
      }
    }
  }
  const meilleure = candidates.sort((x, y) => y.montant - x.montant)[0];
  const remises = meilleure && meilleure.montant > 0 ? [meilleure] : [];
  if (gesteAjoute) remises.push(gesteAjoute);
  let produitOffert: ResultatOffres["produitOffert"] = platGeste;
  const po = exp.offres.produit_offert;
  if (!produitOffert && po.actif && po.produit_id && st >= po.seuil) {
    const p = entree.produits.find((x) => x.id === po.produit_id && x.disponible);
    if (p) {
      produitOffert = { id: p.id, nom: p.nom };
      remises.push({ type: "produit_offert", libelle: `${p.nom} offert`, montant: 0 });
    }
  }
  return { remises, remise: arrondir(remises.reduce((s, r) => s + r.montant, 0), devise), produitOffert, erreurCode };
}

export function totalCommande(e: { sousTotal: number; fraisLivraison: number; fraisService: number; remise: number }, devise: Devise) {
  return Math.max(0, arrondir(e.sousTotal + e.fraisLivraison + e.fraisService - e.remise, devise));
}

// Seuil du produit offert pas encore atteint : montant manquant (pour la
// proposition de vente additionnelle).
export function manquePourProduitOffert(st: number, exp: ReglagesExperience): number | null {
  const po = exp.offres.produit_offert;
  return po.actif && po.produit_id && st < po.seuil ? po.seuil - st : null;
}
