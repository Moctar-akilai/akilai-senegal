import { Camera, MessageCircle, MessagesSquare, MessageSquareQuote, type LucideIcon } from "lucide-react";

const FUSEAU = "Africa/Dakar";

function jourDakar(d: Date) {
  return d.toLocaleDateString("fr-FR", { timeZone: FUSEAU });
}

// Liste : l'heure aujourd'hui, « Hier », le jour de la semaine, sinon la date.
export function heureListe(date: string | null) {
  if (!date) return "";
  const d = new Date(date);
  const maintenant = new Date();
  if (jourDakar(d) === jourDakar(maintenant)) {
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: FUSEAU });
  }
  const hier = new Date(maintenant.getTime() - 24 * 3600 * 1000);
  if (jourDakar(d) === jourDakar(hier)) return "Hier";
  if (maintenant.getTime() - d.getTime() < 6 * 24 * 3600 * 1000) {
    return d.toLocaleDateString("fr-FR", { weekday: "short", timeZone: FUSEAU });
  }
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: FUSEAU });
}

export function heureMessage(date: string) {
  return new Date(date).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: FUSEAU });
}

export function jourMessage(date: string) {
  const d = new Date(date);
  const maintenant = new Date();
  if (jourDakar(d) === jourDakar(maintenant)) return "Aujourd'hui";
  if (jourDakar(d) === jourDakar(new Date(maintenant.getTime() - 24 * 3600 * 1000))) return "Hier";
  return d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: FUSEAU });
}

export function dateHeure(date: string) {
  return new Date(date).toLocaleString("fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: FUSEAU,
  });
}

export const CANAUX: Record<string, { libelle: string; icone: LucideIcon; couleur: string }> = {
  whatsapp: { libelle: "WhatsApp", icone: MessageCircle, couleur: "bg-succes text-white" },
  messenger: { libelle: "Messenger", icone: MessagesSquare, couleur: "bg-nuit text-white" },
  facebook: { libelle: "Commentaires Facebook", icone: MessageSquareQuote, couleur: "bg-nuit text-white" },
  instagram: { libelle: "Instagram", icone: Camera, couleur: "bg-encre text-white" },
};

// Un fil de commentaires Instagram partage le canal « instagram » avec les
// messages Direct : il est signalé par sa publication.
export function infosCanal(canal: string, commentaires = false) {
  const infos = CANAUX[canal] ?? { libelle: canal, icone: MessageCircle, couleur: "bg-nuit text-white" };
  if (commentaires && canal === "instagram") return { ...infos, libelle: "Commentaires Instagram", icone: MessageSquareQuote };
  return infos;
}

export const LIBELLES_STATUT: Record<string, string> = {
  ouvert: "Ouverte",
  en_attente: "En attente",
  resolu: "Traitée",
};

export const LIBELLES_PAUSE: Record<string, string> = {
  echo_humain: "un membre de l'équipe a répondu",
  transfert_outil: "transférée à l'équipe par l'assistant",
  manuel: "mise en pause manuelle",
};

export function nomContact(contact: { nom: string | null; telephone: string | null; nom_utilisateur?: string | null } | null) {
  return contact?.nom || (contact?.nom_utilisateur ? `@${contact.nom_utilisateur}` : null) || contact?.telephone || "Contact inconnu";
}

// Initiales d'un nom (« Awa Ndiaye » → « AN ») ; rien si pas de lettre.
export function initiales(nom: string | null) {
  const mots = (nom ?? "").replace(/^@/, "").trim().split(/\s+/).filter((m) => /\p{L}/u.test(m));
  return mots
    .slice(0, 2)
    .map((m) => m.match(/\p{L}/u)?.[0] ?? "")
    .join("")
    .toUpperCase();
}

export const LIBELLES_ETAT_ASSISTANT = {
  active: "IA active",
  pause: "IA en pause",
  transferee: "Transférée",
} as const;

// Messages envoyés depuis le téléphone ou l'app du réseau (écho), et non
// depuis AkilAI.
export const SOURCES_ECHO = ["app_whatsapp_business", "meta_business_suite", "app_instagram", "facebook"];
