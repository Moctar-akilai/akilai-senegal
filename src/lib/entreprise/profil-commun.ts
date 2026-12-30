import { paysCompte } from "@/lib/fuseaux-iana";
// ============================================================================
// Profil de l'entreprise (questionnaire d'accueil, migration 038). Module sans
// dépendance serveur : listes et validation partagées par le formulaire et la
// route d'écriture. Les codes sont STABLES (ils serviront à pré-configurer
// l'assistant par métier) : ne jamais renommer un code, seulement un libellé.
// ============================================================================

export const SECTEURS = [
  // Boutique physique et vente en ligne (« ecommerce » fusionné, migration 086).
  { code: "commerce", libelle: "Commerce" },
  { code: "restauration", libelle: "Restauration et traiteur" },
  { code: "beaute_bien_etre", libelle: "Beauté, coiffure et bien-être" },
  { code: "sante", libelle: "Santé (cabinet, clinique, pharmacie)" },
  { code: "immobilier", libelle: "Immobilier" },
  { code: "hotellerie_tourisme", libelle: "Hôtellerie et tourisme" },
  { code: "education_formation", libelle: "Éducation et formation" },
  { code: "services_professionnels", libelle: "Services professionnels (conseil, juridique, comptabilité)" },
  { code: "artisanat_btp", libelle: "Artisanat et BTP" },
  { code: "agence_marketing", libelle: "Agence marketing et communication" },
  { code: "evenementiel", libelle: "Événementiel" },
  { code: "transport_logistique", libelle: "Transport et logistique" },
  { code: "association_ong", libelle: "Association et ONG" },
  { code: "autre", libelle: "Autre" },
] as const;
export type CodeSecteur = (typeof SECTEURS)[number]["code"];

export const TAILLES = [
  { code: "1", libelle: "1 personne" },
  { code: "2_10", libelle: "2 à 10" },
  { code: "11_50", libelle: "11 à 50" },
  { code: "51_200", libelle: "51 à 200" },
  { code: "plus_200", libelle: "Plus de 200" },
] as const;
export type CodeTaille = (typeof TAILLES)[number]["code"];

export const OBJECTIFS = [
  { code: "repondre_vite", libelle: "Répondre plus vite aux clients" },
  { code: "rendez_vous", libelle: "Prendre des rendez-vous" },
  { code: "vendre_commandes", libelle: "Vendre et prendre des commandes" },
  { code: "publier_reseaux", libelle: "Publier régulièrement sur les réseaux" },
  { code: "relancer_fideliser", libelle: "Relancer et fidéliser les clients" },
] as const;
export type CodeObjectif = (typeof OBJECTIFS)[number]["code"];

export const LANGUES = [
  { code: "fr", libelle: "Français" },
  { code: "wo", libelle: "Wolof" },
  { code: "en", libelle: "Anglais" },
  { code: "autre", libelle: "Autre" },
] as const;
export type CodeLangue = (typeof LANGUES)[number]["code"];

export const MAX_SECTEUR_AUTRE = 80;
export const MAX_SITE_WEB = 300;
export const MAX_LANGUE_AUTRE = 60;

export type ProfilEntreprise = {
  secteur_code: CodeSecteur | null;
  secteur_libelle: string | null;
  taille: CodeTaille | null;
  site_web: string | null;
  objectifs: CodeObjectif[];
  langues: CodeLangue[];
  langue_autre: string | null;
  // Pays du compte (code ISO, migration 067) : base du fuseau proposé.
  pays: string | null;
};

export const PROFIL_VIDE: ProfilEntreprise = {
  secteur_code: null,
  secteur_libelle: null,
  taille: null,
  site_web: null,
  objectifs: [],
  langues: [],
  langue_autre: null,
  pays: null,
};

export function libelleSecteur(code: string | null | undefined) {
  return SECTEURS.find((s) => s.code === code)?.libelle ?? null;
}

function texte(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s+/g, " ");
  return t ? t.slice(0, max) : null;
}

function liste<T extends string>(v: unknown, codes: readonly { code: T }[]): T[] {
  if (!Array.isArray(v)) return [];
  const permis = new Set<string>(codes.map((c) => c.code));
  return [...new Set(v.filter((x): x is T => typeof x === "string" && permis.has(x)))];
}

// Adresse du site ou de la page : « exemple.sn » devient « https://exemple.sn ».
// Seules les adresses http(s) sont gardées.
export function normaliserSiteWeb(v: unknown): { ok: true; valeur: string | null } | { ok: false; erreur: string } {
  const brut = texte(v, MAX_SITE_WEB);
  if (!brut) return { ok: true, valeur: null };
  const avecSchema = /^https?:\/\//i.test(brut) ? brut : `https://${brut}`;
  try {
    const url = new URL(avecSchema);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".")) throw new Error();
    return { ok: true, valeur: url.toString().replace(/\/$/, "") };
  } catch {
    return { ok: false, erreur: "Adresse du site ou de la page invalide (exemple : monentreprise.sn)." };
  }
}

// Valide les réponses envoyées par le navigateur. Tout est facultatif (le
// questionnaire se remplit en partie), mais chaque valeur doit être connue.
export function validerProfil(corps: Record<string, unknown>): { ok: true; profil: ProfilEntreprise } | { ok: false; erreur: string } {
  const secteur = SECTEURS.find((s) => s.code === corps.secteur_code)?.code ?? null;
  if (corps.secteur_code && !secteur) return { ok: false, erreur: "Secteur d'activité inconnu." };
  let secteurLibelle: string | null = secteur ? libelleSecteur(secteur) : null;
  if (secteur === "autre") {
    secteurLibelle = texte(corps.secteur_autre, MAX_SECTEUR_AUTRE);
    if (!secteurLibelle) return { ok: false, erreur: "Précisez votre secteur d'activité." };
  }
  const taille = TAILLES.find((t) => t.code === corps.taille)?.code ?? null;
  if (corps.taille && !taille) return { ok: false, erreur: "Taille d'entreprise inconnue." };
  const site = normaliserSiteWeb(corps.site_web);
  if (!site.ok) return { ok: false, erreur: site.erreur };
  const langues = liste(corps.langues, LANGUES);
  const pays = typeof corps.pays === "string" && corps.pays ? corps.pays : null;
  if (pays && !paysCompte(pays)) return { ok: false, erreur: "Pays inconnu : choisissez-le dans la liste." };
  return {
    ok: true,
    profil: {
      secteur_code: secteur,
      secteur_libelle: secteurLibelle,
      taille,
      site_web: site.valeur,
      objectifs: liste(corps.objectifs, OBJECTIFS),
      langues,
      langue_autre: langues.includes("autre") ? texte(corps.langue_autre, MAX_LANGUE_AUTRE) : null,
      pays,
    },
  };
}
