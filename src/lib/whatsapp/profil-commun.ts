// ============================================================================
// Profil WhatsApp Business d'un numéro (sans dépendance serveur : partagé par
// l'écran et le serveur). Contraintes de Meta vérifiées AVANT l'envoi :
// https://developers.facebook.com/docs/whatsapp/cloud-api/reference/business-profiles
// - about (« À propos ») : 1 à 139 caractères (jamais vide une fois défini) ;
// - address : 256 ; description : 512 ; email : 128 ;
// - websites : 2 au plus, 256 caractères chacun, http:// ou https:// ;
// - vertical : liste fermée (21 valeurs) ou vide.
// Photo : la doc ne donne pas de règle ; on applique celles de WhatsApp
// Business (JPEG ou PNG, 5 Mo au plus, 192 × 192 px au moins), puis le
// serveur envoie un carré JPEG de 640 px (Resumable Upload → handle).
// ============================================================================

export const LIMITES_PROFIL = { about: 139, address: 256, description: 512, email: 128, website: 256, websites: 2 } as const;

export const PHOTO_PROFIL = {
  types: ["image/jpeg", "image/png"] as readonly string[],
  octetsMax: 5 * 1024 * 1024,
  coteMin: 192,
  // Côté du carré envoyé à Meta (recadrage centré).
  coteEnvoye: 640,
  // Image déjà réduite par le navigateur avant l'envoi au serveur.
  octetsEnvoyesMax: 2 * 1024 * 1024,
} as const;

// Catégories acceptées par Meta, libellés de l'application WhatsApp Business.
export const CATEGORIES_PROFIL: { code: string; libelle: string }[] = [
  { code: "RESTAURANT", libelle: "Restaurant" },
  { code: "GROCERY", libelle: "Alimentation, épicerie" },
  { code: "RETAIL", libelle: "Commerce de détail" },
  { code: "APPAREL", libelle: "Vêtements et accessoires" },
  { code: "BEAUTY", libelle: "Beauté, cosmétiques et soins" },
  { code: "HEALTH", libelle: "Médecine et santé" },
  { code: "PROF_SERVICES", libelle: "Services professionnels" },
  { code: "EDU", libelle: "Éducation" },
  { code: "HOTEL", libelle: "Hôtel et hébergement" },
  { code: "TRAVEL", libelle: "Voyages et transports" },
  { code: "EVENT_PLAN", libelle: "Organisation d'événements" },
  { code: "ENTERTAIN", libelle: "Loisirs et divertissement" },
  { code: "AUTO", libelle: "Automobile" },
  { code: "FINANCE", libelle: "Finance et banque" },
  { code: "NONPROFIT", libelle: "Association à but non lucratif" },
  { code: "GOVT", libelle: "Administration publique" },
  { code: "ALCOHOL", libelle: "Boissons alcoolisées" },
  { code: "OTC_DRUGS", libelle: "Médicaments sans ordonnance" },
  { code: "ONLINE_GAMBLING", libelle: "Jeux d'argent en ligne" },
  { code: "PHYSICAL_GAMBLING", libelle: "Jeux d'argent (établissement)" },
  { code: "OTHER", libelle: "Autre" },
];

export type ProfilWhatsapp = {
  about: string;
  address: string;
  description: string;
  email: string;
  websites: string[];
  vertical: string;
};

export const PROFIL_WHATSAPP_VIDE: ProfilWhatsapp = { about: "", address: "", description: "", email: "", websites: [], vertical: "" };

const nettoyer = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");

// Validation d'une saisie (même règle à l'écran et au serveur).
export function validerProfilWhatsapp(corps: Record<string, unknown>): { ok: true; profil: ProfilWhatsapp } | { ok: false; erreur: string } {
  const about = nettoyer(corps.about);
  const address = nettoyer(corps.address);
  const description = nettoyer(corps.description);
  const email = nettoyer(corps.email);
  const vertical = nettoyer(corps.vertical);
  const brut = Array.isArray(corps.websites) ? corps.websites : [];
  const websites = brut.map(nettoyer).filter(Boolean);
  if (!about) return { ok: false, erreur: "Le texte « À propos » est obligatoire (1 à 139 caractères)." };
  if ([...about].length > LIMITES_PROFIL.about) return { ok: false, erreur: `« À propos » : ${LIMITES_PROFIL.about} caractères au plus.` };
  if ([...address].length > LIMITES_PROFIL.address) return { ok: false, erreur: `Adresse : ${LIMITES_PROFIL.address} caractères au plus.` };
  if ([...description].length > LIMITES_PROFIL.description) return { ok: false, erreur: `Description : ${LIMITES_PROFIL.description} caractères au plus.` };
  if (email) {
    if (email.length > LIMITES_PROFIL.email) return { ok: false, erreur: `E-mail : ${LIMITES_PROFIL.email} caractères au plus.` };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, erreur: "Adresse e-mail invalide." };
  }
  if (websites.length > LIMITES_PROFIL.websites) return { ok: false, erreur: "Deux sites web au plus." };
  for (const w of websites) {
    if (w.length > LIMITES_PROFIL.website) return { ok: false, erreur: `Site web : ${LIMITES_PROFIL.website} caractères au plus.` };
    let url: URL | null = null;
    try {
      url = new URL(w);
    } catch {
      url = null;
    }
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".")) {
      return { ok: false, erreur: `Site web invalide : « ${w.slice(0, 60)} » (il doit commencer par https://).` };
    }
  }
  if (vertical && !CATEGORIES_PROFIL.some((c) => c.code === vertical)) return { ok: false, erreur: "Catégorie inconnue." };
  return { ok: true, profil: { about, address, description, email, websites, vertical } };
}

// Contrôle d'une photo choisie (avant tout envoi).
export function controlePhotoProfil(f: { type: string; taille: number; largeur?: number; hauteur?: number }): string | null {
  if (!PHOTO_PROFIL.types.includes(f.type)) return "La photo doit être au format JPEG ou PNG.";
  if (f.taille > PHOTO_PROFIL.octetsMax) return "La photo dépasse 5 Mo.";
  if (f.largeur !== undefined && f.hauteur !== undefined && Math.min(f.largeur, f.hauteur) < PHOTO_PROFIL.coteMin) {
    return `La photo doit mesurer au moins ${PHOTO_PROFIL.coteMin} × ${PHOTO_PROFIL.coteMin} pixels.`;
  }
  return null;
}

// --- Nom d'affichage et vérification de l'entreprise ------------------------

export type Ton = "succes" | "attention" | "erreur" | "neutre";

const STATUTS_NOM: Record<string, { libelle: string; ton: Ton }> = {
  APPROVED: { libelle: "Approuvé", ton: "succes" },
  AVAILABLE_WITHOUT_REVIEW: { libelle: "Utilisable, en attente d'examen", ton: "attention" },
  PENDING_REVIEW: { libelle: "En cours d'examen par Meta", ton: "attention" },
  DECLINED: { libelle: "Refusé par Meta", ton: "erreur" },
  EXPIRED: { libelle: "Expiré", ton: "erreur" },
  NONE: { libelle: "Aucun nom validé", ton: "neutre" },
};

export function statutNomAffichage(s: string | null | undefined): { libelle: string; ton: Ton } {
  if (!s) return { libelle: "Inconnu", ton: "neutre" };
  return STATUTS_NOM[s.toUpperCase()] ?? { libelle: s, ton: "neutre" };
}

const STATUTS_VERIFICATION: Record<string, { libelle: string; ton: Ton }> = {
  verified: { libelle: "Entreprise vérifiée", ton: "succes" },
  pending: { libelle: "Vérification en cours", ton: "attention" },
  pending_submission: { libelle: "Vérification à envoyer", ton: "attention" },
  pending_need_more_info: { libelle: "Meta demande des informations", ton: "attention" },
  not_verified: { libelle: "Entreprise non vérifiée", ton: "neutre" },
  unverified: { libelle: "Entreprise non vérifiée", ton: "neutre" },
  rejected: { libelle: "Vérification refusée", ton: "erreur" },
  failed: { libelle: "Vérification échouée", ton: "erreur" },
  revoked: { libelle: "Vérification retirée", ton: "erreur" },
  expired: { libelle: "Vérification expirée", ton: "erreur" },
};

export function statutVerification(s: string | null | undefined): { libelle: string; ton: Ton } {
  if (!s) return { libelle: "Inconnu", ton: "neutre" };
  return STATUTS_VERIFICATION[s.toLowerCase()] ?? { libelle: s, ton: "neutre" };
}

// Liens d'aide de Meta (marche à suivre).
export const LIENS_PROFIL = {
  verification: "https://www.facebook.com/business/help/2058515294227817",
  nomAffichage: "https://www.facebook.com/business/help/757569725593362",
  gestionnaire: "https://business.facebook.com/wa/manage/phone-numbers/",
} as const;
