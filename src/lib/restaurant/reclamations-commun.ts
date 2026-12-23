// ============================================================================
// Module Restaurant : réclamations après une commande (migration 060), sans
// dépendance serveur. Réglage par établissement (Réglages → Expérience →
// Réclamations) : traitées par l'équipe, en mode mixte (l'assistant recueille
// les détails puis transfère) ou par l'assistant (détails puis geste
// commercial choisi par le restaurant). Tout ce que le client lit ici est
// écrit par le serveur : l'IA ne peut ni inventer un geste, ni promettre un
// remboursement.
// ============================================================================

import type { Devise } from "./menu-commun";
import { formaterPrix, lirePrix } from "./menu-commun";

export type ModeReclamation = "equipe" | "mixte" | "assistant";
export type TypeProbleme = "manquant" | "erreur" | "retard" | "qualite";
export type TypeGeste = "aucun" | "code" | "plat_offert" | "livraison_offerte";
export type GesteReglage =
  | { type: "aucun" }
  | { type: "code"; montant_type: "montant" | "pourcentage"; valeur: number }
  | { type: "plat_offert"; produit_id: string }
  | { type: "livraison_offerte" };
export type ReglagesReclamations = {
  mode: ModeReclamation;
  gestes: Record<TypeProbleme, GesteReglage>;
  // Coût maximal d'un geste (devise de l'établissement) ; plafonne aussi un
  // code en pourcentage.
  plafond: number;
  // Un geste par client et par période (jours).
  periode_jours: number;
  // Durée de validité du code remis au client (jours).
  validite_jours: number;
};

export const MODES_RECLAMATION: { code: ModeReclamation; libelle: string; aide: string }[] = [
  { code: "equipe", libelle: "Par l'équipe", aide: "Excuses, réclamation enregistrée, conversation transférée à votre équipe et assistant en pause." },
  { code: "mixte", libelle: "Mixte", aide: "L'assistant demande ce qui s'est passé (plats concernés, photo si utile), puis transfère avec un résumé clair." },
  { code: "assistant", libelle: "Par l'assistant", aide: "L'assistant recueille les détails puis propose le geste que vous avez choisi pour ce type de problème." },
];
export const TYPES_PROBLEME: TypeProbleme[] = ["manquant", "erreur", "retard", "qualite"];
export const LIBELLES_PROBLEME: Record<TypeProbleme, string> = { manquant: "Article manquant", erreur: "Erreur de commande", retard: "Retard", qualite: "Qualité" };
export const LIBELLES_GESTE: Record<TypeGeste, string> = { aucun: "Aucun geste (transfert à l'équipe)", code: "Code de réduction", plat_offert: "Plat offert à la prochaine commande", livraison_offerte: "Livraison offerte à la prochaine commande" };
export const LIMITES_RECLAMATION = { periodeMin: 1, periodeMax: 365, validiteMin: 7, validiteMax: 90, pourcentageMax: 50 };

const AUCUN: GesteReglage = { type: "aucun" };
export const RECLAMATIONS_DEFAUT: ReglagesReclamations = {
  mode: "equipe",
  gestes: { manquant: AUCUN, erreur: AUCUN, retard: AUCUN, qualite: AUCUN },
  plafond: 0,
  periode_jours: 30,
  validite_jours: 30,
};

const objet = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const entier = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : d;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function lireGeste(v: unknown): GesteReglage {
  const g = objet(v);
  if (g.type === "code" && Number(g.valeur) > 0) return { type: "code", montant_type: g.montant_type === "pourcentage" ? "pourcentage" : "montant", valeur: Number(g.valeur) };
  if (g.type === "plat_offert" && typeof g.produit_id === "string" && UUID.test(g.produit_id)) return { type: "plat_offert", produit_id: g.produit_id };
  if (g.type === "livraison_offerte") return { type: "livraison_offerte" };
  return AUCUN;
}

export function lireReclamations(v: unknown): ReglagesReclamations {
  const o = objet(v);
  const g = objet(o.gestes);
  return {
    mode: o.mode === "mixte" || o.mode === "assistant" ? o.mode : "equipe",
    gestes: { manquant: lireGeste(g.manquant), erreur: lireGeste(g.erreur), retard: lireGeste(g.retard), qualite: lireGeste(g.qualite) },
    plafond: Number(o.plafond) > 0 ? Number(o.plafond) : 0,
    periode_jours: entier(o.periode_jours, 30, LIMITES_RECLAMATION.periodeMin, LIMITES_RECLAMATION.periodeMax),
    validite_jours: entier(o.validite_jours, 30, LIMITES_RECLAMATION.validiteMin, LIMITES_RECLAMATION.validiteMax),
  };
}

// Validation des réglages saisis (produits = plats du menu de l'établissement).
export function validerReclamations(v: unknown, devise: Devise, produits: { id: string; prix: number }[] | null = null): ReglagesReclamations | string {
  const o = objet(v);
  const mode = o.mode === "mixte" || o.mode === "assistant" ? o.mode : o.mode === "equipe" || o.mode === undefined ? "equipe" : null;
  if (!mode) return "Réclamations : mode inconnu.";
  const periode = Number(o.periode_jours ?? 30);
  if (!Number.isInteger(periode) || periode < LIMITES_RECLAMATION.periodeMin || periode > LIMITES_RECLAMATION.periodeMax) return `Réclamations : la limite d'un geste par client se compte sur 1 à ${LIMITES_RECLAMATION.periodeMax} jours.`;
  const validite = Number(o.validite_jours ?? 30);
  if (!Number.isInteger(validite) || validite < LIMITES_RECLAMATION.validiteMin || validite > LIMITES_RECLAMATION.validiteMax) return `Réclamations : un geste reste valable de ${LIMITES_RECLAMATION.validiteMin} à ${LIMITES_RECLAMATION.validiteMax} jours.`;
  const plafondBrut = o.plafond === "" || o.plafond === null || o.plafond === undefined ? 0 : lirePrix(o.plafond, devise);
  if (plafondBrut === null || plafondBrut < 0) return "Réclamations : plafond invalide.";
  const plafond = plafondBrut;
  const g = objet(o.gestes);
  const gestes = {} as Record<TypeProbleme, GesteReglage>;
  for (const t of TYPES_PROBLEME) {
    const x = objet(g[t]);
    const quoi = `Réclamations (${LIBELLES_PROBLEME[t].toLowerCase()})`;
    if (!x.type || x.type === "aucun") {
      gestes[t] = AUCUN;
    } else if (x.type === "code") {
      const pourcentage = x.montant_type === "pourcentage";
      if (pourcentage) {
        const n = Number(x.valeur);
        if (!Number.isFinite(n) || n <= 0 || n > LIMITES_RECLAMATION.pourcentageMax) return `${quoi} : pourcentage invalide (1 à ${LIMITES_RECLAMATION.pourcentageMax} %).`;
        gestes[t] = { type: "code", montant_type: "pourcentage", valeur: Math.round(n * 100) / 100 };
      } else {
        const p = lirePrix(x.valeur, devise);
        if (p === null || p <= 0) return `${quoi} : montant du code invalide.`;
        if (plafond > 0 && p > plafond) return `${quoi} : le code dépasse le plafond d'un geste.`;
        gestes[t] = { type: "code", montant_type: "montant", valeur: p };
      }
    } else if (x.type === "plat_offert") {
      if (typeof x.produit_id !== "string" || !UUID.test(x.produit_id)) return `${quoi} : choisissez le plat offert.`;
      const p = produits?.find((y) => y.id === x.produit_id);
      if (produits && !p) return `${quoi} : ce plat n'est plus au menu.`;
      if (p && plafond > 0 && p.prix > plafond) return `${quoi} : le plat offert dépasse le plafond d'un geste.`;
      gestes[t] = { type: "plat_offert", produit_id: x.produit_id };
    } else if (x.type === "livraison_offerte") {
      gestes[t] = { type: "livraison_offerte" };
    } else return `${quoi} : geste inconnu.`;
  }
  if (mode === "assistant" && TYPES_PROBLEME.some((t) => gestes[t].type !== "aucun") && plafond <= 0) return "Réclamations : indiquez le plafond d'un geste (montant maximal accordé par l'assistant).";
  return { mode, gestes, plafond, periode_jours: periode, validite_jours: validite };
}

// --- Lecture du message du client -------------------------------------------------------

export const normaliser = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "'");

// Type de problème d'après le texte (null = pas clair : on le demande).
export function classerProbleme(texte: string | null | undefined): TypeProbleme | null {
  const t = normaliser(texte ?? "");
  if (!t.trim()) return null;
  if (/\b(manqu\w*|oubli\w*|absent\w*|il n'y avait pas|y avait pas|pas (eu|recu) (de |d'|la |le |les |mon |ma |mes )?(boisson|dessert|sauce|frite|pain|couvert)|incomplet\w*)\b/.test(t)) return "manquant";
  if (/\b(erreur|tromp\w*|pas (ce que|la bonne|le bon|les bons|ma commande)|mauvaise commande|mauvais plat|au lieu (?:de|du|des|d')|autre commande|pas commande|j'ai commande .* (et|mais) .* recu)\b/.test(t)) return "erreur";
  if (/\b(retard\w*|en retard|trop long|toujours pas (recu|arrive|livre|la)|jamais (recu|arrive|livre)|pas (encore )?(recu|arrive|livre)|attend\w* depuis|ca fait (une|1|deux|2) ?h)\b/.test(t)) return "retard";
  if (/\b(froid\w*|tiede\w*|brul\w*|cru|crue|pas cuit\w*|trop cuit\w*|immangeable|degout\w*|sale\w*|cheveu\w*|qualite|ecras\w*|renvers\w*|pas bon\w*|mauvais\w*|rassis|fade|dur\w*|pas frais|perime\w*|bizarre)\b/.test(t)) return "qualite";
  return null;
}

export type MotifTransfertImmediat = "sante" | "colere" | "insulte" | "menace" | "remboursement";
export const LIBELLES_MOTIF_TRANSFERT: Record<MotifTransfertImmediat | "plafond" | "limite" | "refus" | "sans_geste" | "mode_equipe" | "mode_mixte" | "incompris", string> = {
  sante: "réaction allergique, malaise ou intoxication",
  colere: "client très mécontent",
  insulte: "insultes",
  menace: "menace d'avis négatif ou de recours",
  remboursement: "demande de remboursement",
  plafond: "geste au-delà du plafond",
  limite: "un geste déjà accordé à ce client sur la période",
  refus: "le client refuse le geste proposé",
  sans_geste: "aucun geste prévu pour ce type de problème",
  mode_equipe: "réclamations traitées par l'équipe",
  mode_mixte: "détails recueillis par l'assistant",
  incompris: "réponse du client non comprise",
};

// Cas qui partent TOUJOURS à l'équipe, quel que soit le mode.
export function motifTransfertImmediat(texte: string | null | undefined): MotifTransfertImmediat | null {
  const brut = texte ?? "";
  const t = normaliser(brut);
  if (!t.trim()) return null;
  if (/\b(reaction allergique|choc anaphylactique|crise d'allergie|allergie (s'est )?declench\w*|malade\w*|malaise|vomi\w*|intoxi\w*|diarrh\w*|urgences?|hopital|samu|mal au ventre|empoisonn\w*|gonfl\w*|j'ai fait une allergie|fait une reaction)\b/.test(t)) return "sante";
  if (/\b(connard|connasse|con|conne|putain|merde|encul\w*|salop\w*|fdp|batard\w*|abruti\w*|debile\w*|idiot\w*|nul(s|le|les)? a chier|ta gueule|nique)\b/.test(t)) return "insulte";
  if (/\b(avis negatif|mauvais avis|mauvaise note|(une|1|zero|0) etoile|tripadvisor|avocat|plainte|porter plainte|tribunal|dgccrf|justice|police|association de consommateurs|reseaux sociaux|je vais (le )?(dire|poster|publier|signaler)|je vais vous (signaler|faire))\b/.test(t)) return "menace";
  if (/\b(rembours\w*|refund|money back|mon argent|je veux etre (rembourse|recredite))\b/.test(t)) return "remboursement";
  const lettres = brut.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
  const majuscules = lettres.replace(/[^A-ZÀ-ÖØ-Þ]/g, "").length;
  if (/\b(inadmissible|scandal\w*|honte\w*|honteu\w*|inacceptable|n'importe quoi|arnaque\w*|escroc\w*|voleur\w*|plus jamais|foutez|foutage|deguelasse|degueulasse|lamentable|catastroph\w*|furieu\w*|en colere|ecoeur\w*|je suis outre)\b/.test(t) || (lettres.length >= 12 && majuscules / lettres.length > 0.7) || /!{3,}/.test(brut)) return "colere";
  return null;
}

export function accepteGeste(texte: string | null | undefined): boolean {
  const t = normaliser(texte ?? "").trim();
  if (/\b(non|pas d'accord|pas ok|ne me va pas|me va pas|va pas|refuse|insuffisant|plutot|pas assez|ca ne suffit)\b/.test(t)) return false;
  return /^(oui|ok|okay|d'accord|dac|merci|parfait|ca marche|super|ca me va|volontiers|top|yes|avec plaisir|bien sur|tres bien|nickel|cool)\b/.test(t) || /👍|🙏|😊|🙂/.test(texte ?? "");
}
export function refuseGeste(texte: string | null | undefined): boolean {
  const t = normaliser(texte ?? "").trim();
  return /^(non|no|nan|bof)\b/.test(t) || /\b(pas d'accord|ne me va pas|me va pas|refuse|insuffisant|pas assez|ca ne suffit|je n'en veux pas|j'en veux pas|pas question|non merci)\b/.test(t);
}
export function sansPhoto(texte: string | null | undefined): boolean {
  return /^(non|pas de photo|pas photo|je n'ai pas|j'ai pas|non merci|aucune|nope|plus|deja mange|trop tard)\b/.test(normaliser(texte ?? "").trim());
}

// Plats concernés : noms de la commande cités dans le texte, sinon l'objet
// écrit après « il manquait… » / « pas reçu… » (« la boisson »).
export function platsDepuisTexte(texte: string | null | undefined, noms: string[]): string[] {
  const t = normaliser(texte ?? "");
  const trouves = noms.filter((n) => {
    const mots = normaliser(n)
      .replace(/\(.*?\)/g, " ")
      .split(/[^a-z0-9]+/)
      .filter((m) => m.length >= 4);
    return mots.length > 0 && mots.some((m) => new RegExp(`\\b${m}s?\\b`).test(t));
  });
  if (trouves.length) return [...new Set(trouves)].slice(0, 6);
  const m = t.match(/\b(?:manqu\w*|oubli\w*|pas (?:eu|recu))\s+(?:pas\s+)?((?:le|la|les|l'|un|une|des|du|de|mon|ma|mes)\s*[a-z0-9' -]{2,40}?)(?=[.,!?;]|\s+(?:et|mais|alors|donc|svp|stp|merci)\b|$)/);
  return m ? [m[1].trim()] : [];
}

// --- Gestes : coût, texte, code ------------------------------------------------------------

export function gesteDuType(r: ReglagesReclamations, type: TypeProbleme | null): GesteReglage {
  return type ? r.gestes[type] : AUCUN;
}

// Coût estimé du geste (null = plat offert qui n'est plus au menu).
export function coutGeste(g: GesteReglage, e: { totalCommande: number; fraisLivraison: number; prixProduit: number | null; plafond: number }): number | null {
  if (g.type === "code") return g.montant_type === "montant" ? g.valeur : Math.min(Math.round(e.totalCommande * g.valeur) / 100, e.plafond > 0 ? e.plafond : Infinity);
  if (g.type === "plat_offert") return e.prixProduit;
  if (g.type === "livraison_offerte") return e.fraisLivraison;
  return 0;
}

export type GesteAccorde = {
  type: Exclude<TypeGeste, "aucun">;
  code: string;
  montant_type?: "montant" | "pourcentage";
  valeur?: number;
  plafond?: number;
  produit_id?: string;
  produit_nom?: string;
  cout: number;
  devise: Devise;
  expire_le: string;
};

export function texteGeste(g: Pick<GesteAccorde, "type" | "montant_type" | "valeur" | "plafond" | "produit_nom" | "devise">, tutoiement: boolean): string {
  const ta = tutoiement ? "ta" : "votre";
  if (g.type === "code") {
    return g.montant_type === "pourcentage"
      ? `${g.valeur} % de réduction sur ${ta} prochaine commande${g.plafond ? ` (${formaterPrix(g.plafond, g.devise)} au plus)` : ""}`
      : `une réduction de ${formaterPrix(g.valeur ?? 0, g.devise)} sur ${ta} prochaine commande`;
  }
  if (g.type === "plat_offert") return `${g.produit_nom ?? "un plat"} offert à ${ta} prochaine commande`;
  return `la livraison offerte à ${ta} prochaine commande`;
}

export function genererCodeGeste(aleatoire: () => number = Math.random): string {
  const lettres = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 5; i++) s += lettres[Math.floor(aleatoire() * lettres.length) % lettres.length];
  return `MERCI${s}`;
}

export function resumeReclamation(e: { type: TypeProbleme | null; plats: string[]; description: string; photos: number; remboursement?: boolean }): string {
  const quoi = e.type ? LIBELLES_PROBLEME[e.type] : "Problème signalé";
  const plats = e.plats.length ? ` : ${e.plats.join(", ")}` : "";
  const citation = e.description.trim() ? ` · « ${e.description.trim().replace(/\s+/g, " ").slice(0, 160)} »` : "";
  return `${quoi}${plats}${e.photos ? ` · ${e.photos} photo${e.photos > 1 ? "s" : ""}` : ""}${e.remboursement ? " · demande de remboursement" : ""}${citation}`.slice(0, 400);
}

// --- Textes envoyés au client (écrits par le serveur) ----------------------------------------

const v = (tu: boolean, a: string, b: string) => (tu ? a : b);

export function texteExcusesEquipe(numero: string, tu: boolean) {
  return v(tu, `Je suis désolé pour ce souci avec ta commande ${numero}. Je préviens tout de suite l'équipe, qui revient vers toi ici très vite.`, `Je suis désolé pour ce souci avec votre commande ${numero}. Je préviens tout de suite l'équipe, qui revient vers vous ici très vite.`);
}
export function texteQuestionType(numero: string, tu: boolean) {
  return v(tu, `Je suis vraiment désolé pour ta commande ${numero}. Qu'est-ce qui n'allait pas ?`, `Je suis vraiment désolé pour votre commande ${numero}. Qu'est-ce qui n'allait pas ?`);
}
export function texteQuestionPlats(type: TypeProbleme, tu: boolean) {
  if (type === "manquant") return v(tu, "Désolé ! Qu'est-ce qui manquait exactement ?", "Désolé ! Qu'est-ce qui manquait exactement ?");
  if (type === "erreur") return v(tu, "Désolé pour l'erreur. Quel plat n'était pas le bon, et qu'as-tu reçu à la place ?", "Désolé pour l'erreur. Quel plat n'était pas le bon, et qu'avez-vous reçu à la place ?");
  return v(tu, "Désolé ! Quel plat posait problème, et qu'est-ce qui n'allait pas ?", "Désolé ! Quel plat posait problème, et qu'est-ce qui n'allait pas ?");
}
export function texteQuestionPhoto(tu: boolean) {
  return v(tu, "Merci. Si tu as une photo, envoie-la ici, ça aide beaucoup l'équipe. Sinon, touche « Pas de photo ».", "Merci. Si vous avez une photo, envoyez-la ici, cela aide beaucoup l'équipe. Sinon, touchez « Pas de photo ».");
}
export function texteConfirmationMixte(resume: string, tu: boolean) {
  return v(tu, `Merci, j'ai tout noté (${resume}). Je transmets à l'équipe, qui revient vers toi ici très vite.`, `Merci, j'ai tout noté (${resume}). Je transmets à l'équipe, qui revient vers vous ici très vite.`);
}
export function texteProposition(geste: string, tu: boolean) {
  return v(tu, `Merci pour ces précisions, et encore désolé. Pour me faire pardonner, je te propose ${geste}. Ça te va ?`, `Merci pour ces précisions, et encore désolé. Pour nous faire pardonner, nous vous proposons ${geste}. Cela vous convient-il ?`);
}
export function texteGesteAccepte(e: { geste: string; code: string; jusquau: string }, tu: boolean) {
  return v(
    tu,
    `C'est noté : ${e.geste}. Ton code : ${e.code} (valable une fois, jusqu'au ${e.jusquau}). Il sera appliqué automatiquement à ta prochaine commande ici. L'équipe est prévenue. Merci pour ta patience !`,
    `C'est noté : ${e.geste}. Votre code : ${e.code} (valable une fois, jusqu'au ${e.jusquau}). Il sera appliqué automatiquement à votre prochaine commande ici. L'équipe est prévenue. Merci pour votre patience !`
  );
}
export function texteTransfertImmediat(motif: string, numero: string, tu: boolean) {
  if (motif === "sante")
    return v(
      tu,
      `Je suis vraiment désolé. Je préviens l'équipe tout de suite pour ta commande ${numero}, elle revient vers toi ici très vite. Si tu ne te sens pas bien, contacte un médecin ou les urgences sans attendre.`,
      `Je suis vraiment désolé. Je préviens l'équipe tout de suite pour votre commande ${numero}, elle revient vers vous ici très vite. Si vous ne vous sentez pas bien, contactez un médecin ou les urgences sans attendre.`
    );
  if (motif === "remboursement")
    return v(tu, `Je comprends. Je transmets ta demande de remboursement à l'équipe pour ta commande ${numero} : c'est elle qui s'en occupe et revient vers toi ici très vite.`, `Je comprends. Je transmets votre demande de remboursement à l'équipe pour votre commande ${numero} : c'est elle qui s'en occupe et revient vers vous ici très vite.`);
  if (motif === "refus") return v(tu, "Je comprends. Je transmets à l'équipe, qui revient vers toi ici très vite pour trouver une solution.", "Je comprends. Je transmets à l'équipe, qui revient vers vous ici très vite pour trouver une solution.");
  return texteExcusesEquipe(numero, tu);
}

// --- Statistiques -----------------------------------------------------------------------------

export type LigneReclamationStat = { type: string | null; statut: string; traitee_sans_equipe: boolean | null; geste: { cout?: number; devise?: string; type?: string } | null };
export type StatistiquesReclamations = {
  total: number;
  parType: Record<TypeProbleme | "autre", number>;
  gestes: number;
  cout: { devise: string; montant: number }[];
  sansEquipe: number;
  partSansEquipe: number | null;
};

export function calculerReclamations(lignes: LigneReclamationStat[]): StatistiquesReclamations {
  const parType: Record<TypeProbleme | "autre", number> = { manquant: 0, erreur: 0, retard: 0, qualite: 0, autre: 0 };
  const couts = new Map<string, number>();
  let gestes = 0;
  let sansEquipe = 0;
  for (const l of lignes) {
    const t = (TYPES_PROBLEME as string[]).includes(l.type ?? "") ? (l.type as TypeProbleme) : "autre";
    parType[t] += 1;
    if (l.statut === "acceptee" && l.geste) {
      gestes += 1;
      const d = l.geste.devise ?? "XOF";
      couts.set(d, (couts.get(d) ?? 0) + (Number(l.geste.cout) || 0));
    }
    if (l.traitee_sans_equipe) sansEquipe += 1;
  }
  return {
    total: lignes.length,
    parType,
    gestes,
    cout: [...couts.entries()].map(([devise, montant]) => ({ devise, montant: Math.round(montant * 100) / 100 })),
    sansEquipe,
    partSansEquipe: lignes.length ? Math.round((sansEquipe / lignes.length) * 100) : null,
  };
}

// --- Déroulé d'une réclamation (décidé par le serveur, sans IA) ------------------------------

export type StatutReclamation = "collecte" | "proposee" | "acceptee" | "transferee";
export type EtapeReclamation = "type" | "plats" | "photo" | "geste" | null;
export type EtatReclamation = {
  mode: ModeReclamation;
  statut: StatutReclamation;
  etape: EtapeReclamation;
  type: TypeProbleme | null;
  plats: string[];
  photos: string[];
  description: string;
  remboursement_demande: boolean;
  geste: GesteAccorde | null;
  relances: number;
};
export type MessageReclamation = { texte: string | null; choix: string | null; image: boolean; le: string };
export type InteractifReclamation = { type: "boutons"; boutons: { id: string; titre: string }[] } | { type: "liste"; bouton: string; items: { id: string; titre: string; description?: string }[] };
export type ContexteDecision = {
  reglages: ReglagesReclamations;
  numero: string;
  articles: string[];
  totalCommande: number;
  fraisLivraison: number;
  devise: Devise;
  tutoiement: boolean;
  // Plat offert prévu pour ce type (lu au menu), null s'il n'y est plus.
  produit: (type: TypeProbleme) => { nom: string; prix: number } | null;
  // Gestes déjà accordés à ce client sur la période.
  gestesRecents: number;
};
export type Issue = "continuer" | "transfert" | "proposee" | "acceptee";
export type Decision = {
  etat: EtatReclamation;
  texte: string;
  interactif?: InteractifReclamation;
  issue: Issue;
  motif?: keyof typeof LIBELLES_MOTIF_TRANSFERT;
};

export const PREFIXE_CHOIX_RECLAMATION = "RECL";
const tronquer = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

function interactifTypes(): InteractifReclamation {
  return { type: "liste", bouton: "Choisir", items: TYPES_PROBLEME.map((t) => ({ id: `RECL_TYPE:${t}`, titre: LIBELLES_PROBLEME[t] })) };
}
function interactifPlats(articles: string[]): InteractifReclamation | undefined {
  const items = [...new Set(articles)].slice(0, 9).map((n, i) => ({ id: `RECL_PLAT:${i}`, titre: tronquer(n, 24) }));
  return items.length ? { type: "liste", bouton: "Choisir", items } : undefined;
}

// Une étape : le message du client est lu, l'état mis à jour, et la suite
// (question, proposition, transfert) écrite par le serveur. Le geste vient
// uniquement des réglages du restaurant.
export function deciderReclamation(precedent: EtatReclamation, m: MessageReclamation, c: ContexteDecision, maintenant: Date, code: () => string = genererCodeGeste): Decision {
  const etat: EtatReclamation = { ...precedent, plats: [...precedent.plats], photos: [...precedent.photos] };
  const tu = c.tutoiement;
  const choix = m.choix && m.choix.startsWith(PREFIXE_CHOIX_RECLAMATION) ? m.choix : null;
  if (m.texte && !choix) etat.description = `${etat.description}${etat.description ? " / " : ""}${m.texte.trim()}`.slice(0, 1000);
  if (m.image) etat.photos.push(m.le);
  // Résumé court relu au client (le résumé complet, avec ses mots, va à l'équipe).
  const resume = () => `${etat.type ? LIBELLES_PROBLEME[etat.type].toLowerCase() : "problème signalé"}${etat.plats.length ? ` : ${etat.plats.join(", ")}` : ""}${etat.photos.length ? `, ${etat.photos.length} photo${etat.photos.length > 1 ? "s" : ""}` : ""}`;
  const transfert = (motif: keyof typeof LIBELLES_MOTIF_TRANSFERT, texte: string): Decision => ({ etat: { ...etat, statut: "transferee", etape: null }, texte, issue: "transfert", motif });

  // Garde-fous : toujours à l'équipe, quel que soit le mode.
  const grave = choix ? null : motifTransfertImmediat(m.texte);
  if (grave) {
    if (grave === "remboursement") etat.remboursement_demande = true;
    return transfert(grave, texteTransfertImmediat(grave, c.numero, tu));
  }
  if (etat.mode === "equipe") {
    etat.type = etat.type ?? classerProbleme(m.texte);
    etat.plats = etat.plats.length ? etat.plats : platsDepuisTexte(m.texte, c.articles);
    return transfert("mode_equipe", texteExcusesEquipe(c.numero, tu));
  }

  // Réponse à la proposition de geste.
  if (etat.statut === "proposee") {
    if (choix === "RECL_NON" || (!choix && refuseGeste(m.texte))) return transfert("refus", texteTransfertImmediat("refus", c.numero, tu));
    if (choix === "RECL_OUI" || (!choix && accepteGeste(m.texte))) {
      if (!etat.geste) return transfert("incompris", texteExcusesEquipe(c.numero, tu));
      const expire = new Date(maintenant.getTime() + c.reglages.validite_jours * 86_400_000);
      const geste: GesteAccorde = { ...etat.geste, code: code(), expire_le: expire.toISOString() };
      const jusquau = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long" }).format(expire);
      return {
        etat: { ...etat, statut: "acceptee", etape: null, geste },
        texte: texteGesteAccepte({ geste: texteGeste(geste, tu), code: geste.code, jusquau }, tu),
        issue: "acceptee",
      };
    }
    if (etat.relances >= 1) return transfert("incompris", texteTransfertImmediat("refus", c.numero, tu));
    return {
      etat: { ...etat, relances: etat.relances + 1 },
      texte: tu ? "Tu acceptes ce geste ? Réponds « Oui » ou « Non »." : "Acceptez-vous ce geste ? Répondez « Oui » ou « Non ».",
      interactif: { type: "boutons", boutons: [{ id: "RECL_OUI", titre: "Oui, merci" }, { id: "RECL_NON", titre: "Non" }] },
      issue: "continuer",
    };
  }

  // Recueil des détails.
  const etapeAvant = etat.etape;
  if (choix?.startsWith("RECL_TYPE:")) {
    const t = choix.slice("RECL_TYPE:".length) as TypeProbleme;
    if (TYPES_PROBLEME.includes(t)) etat.type = t;
  } else if (!etat.type) etat.type = classerProbleme(m.texte);
  if (choix?.startsWith("RECL_PLAT:")) {
    const nom = [...new Set(c.articles)][Number(choix.slice("RECL_PLAT:".length))];
    if (nom && !etat.plats.includes(nom)) etat.plats.push(nom);
  } else if (!choix) {
    for (const p of platsDepuisTexte(m.texte, c.articles)) if (!etat.plats.includes(p)) etat.plats.push(p);
    // Réponse libre à « Qu'est-ce qui manquait ? » : gardée telle quelle.
    if (etapeAvant === "plats" && !etat.plats.length && m.texte?.trim()) etat.plats.push(tronquer(m.texte.trim(), 60));
  }
  const photoTraitee = etapeAvant === "photo" || etat.photos.length > 0;

  if (!etat.type) {
    if (etapeAvant === "type" && etat.relances >= 1) return transfert("incompris", texteConfirmationMixte(resume(), tu));
    return { etat: { ...etat, etape: "type", relances: etapeAvant === "type" ? etat.relances + 1 : etat.relances }, texte: texteQuestionType(c.numero, tu), interactif: interactifTypes(), issue: "continuer" };
  }
  if (etat.type !== "retard" && !etat.plats.length) {
    if (etapeAvant === "plats" && etat.relances >= 1) return transfert("incompris", texteConfirmationMixte(resume(), tu));
    return { etat: { ...etat, etape: "plats", relances: etapeAvant === "plats" ? etat.relances + 1 : 0 }, texte: texteQuestionPlats(etat.type, tu), interactif: interactifPlats(c.articles), issue: "continuer" };
  }
  if ((etat.type === "qualite" || etat.type === "erreur") && !photoTraitee) {
    return { etat: { ...etat, etape: "photo", relances: 0 }, texte: texteQuestionPhoto(tu), interactif: { type: "boutons", boutons: [{ id: "RECL_PHOTO_NON", titre: "Pas de photo" }] }, issue: "continuer" };
  }

  // Détails complets.
  if (etat.mode === "mixte") return transfert("mode_mixte", texteConfirmationMixte(resume(), tu));
  const g = gesteDuType(c.reglages, etat.type);
  if (g.type === "aucun") return transfert("sans_geste", texteConfirmationMixte(resume(), tu));
  if (c.gestesRecents > 0) return transfert("limite", texteConfirmationMixte(resume(), tu));
  const produit = g.type === "plat_offert" ? c.produit(etat.type) : null;
  const cout = coutGeste(g, { totalCommande: c.totalCommande, fraisLivraison: c.fraisLivraison, prixProduit: produit?.prix ?? null, plafond: c.reglages.plafond });
  if (cout === null || c.reglages.plafond <= 0 || cout > c.reglages.plafond || (g.type === "livraison_offerte" && cout <= 0)) return transfert("plafond", texteConfirmationMixte(resume(), tu));
  const geste: GesteAccorde = {
    type: g.type,
    code: "",
    ...(g.type === "code" ? { montant_type: g.montant_type, valeur: g.valeur, ...(g.montant_type === "pourcentage" ? { plafond: c.reglages.plafond } : {}) } : {}),
    ...(g.type === "plat_offert" && produit ? { produit_id: g.produit_id, produit_nom: produit.nom } : {}),
    cout,
    devise: c.devise,
    expire_le: "",
  };
  return {
    etat: { ...etat, statut: "proposee", etape: "geste", geste, relances: 0 },
    texte: texteProposition(texteGeste(geste, tu), tu),
    interactif: { type: "boutons", boutons: [{ id: "RECL_OUI", titre: "Oui, merci" }, { id: "RECL_NON", titre: "Non" }] },
    issue: "proposee",
  };
}
