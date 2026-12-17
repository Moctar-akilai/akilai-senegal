import type { Module } from "@/lib/publication/modules";
import { pageAutorisee, type ParcoursExamen } from "@/lib/auth/parcours-examen";

// Liens du menu du dashboard. Un lien rattaché à un module (modules à la
// carte, migration 033) n'apparaît que si le module est actif pour le compte.
export type LienNavigation = { href: string; label: string; icone: string; module?: Module };

export const LIENS_DASHBOARD: LienNavigation[] = [
  { href: "/dashboard", label: "Vue d'ensemble", icone: "LayoutDashboard" },
  { href: "/dashboard/automatisations", label: "Automatisations", icone: "Workflow" },
  { href: "/dashboard/messages", label: "Boîte de réception", icone: "MessageCircle" },
  { href: "/dashboard/publication", label: "Publications", icone: "CalendarDays", module: "publication" },
  { href: "/dashboard/publication/medias", label: "Médiathèque", icone: "Images", module: "publication" },
  { href: "/dashboard/modeles", label: "Modèles de messages", icone: "FileStack" },
  { href: "/dashboard/campagnes", label: "Campagnes", icone: "Megaphone" },
  { href: "/dashboard/assistants", label: "Assistants", icone: "Bot" },
  { href: "/dashboard/programmation", label: "Programmation", icone: "CalendarClock" },
  { href: "/dashboard/integrations", label: "Intégrations", icone: "Plug" },
  { href: "/dashboard/agenda", label: "Agenda", icone: "Calendar" },
  { href: "/dashboard/crm", label: "CRM", icone: "Users" },
  { href: "/dashboard/tickets", label: "Tickets", icone: "Ticket" },
  { href: "/dashboard/factures", label: "Mes factures", icone: "Receipt" },
  { href: "/dashboard/credits", label: "Crédits", icone: "Coins" },
  { href: "/dashboard/parametres", label: "Paramètres", icone: "Settings" },
];

// parcours : compte d'examen (parcours limité, voir parcours-examen.ts).
export function liensVisibles(modules: readonly string[], parcours: ParcoursExamen | null = null): LienNavigation[] {
  return LIENS_DASHBOARD.filter((l) => (!l.module || modules.includes(l.module)) && (!parcours || pageAutorisee(parcours, l.href)));
}

// Lien actif : le plus long préfixe correspondant (« Médiathèque » ne doit
// pas allumer aussi « Publications »).
export function lienActif(liens: LienNavigation[], pathname: string): string | null {
  const candidats = liens.filter((l) => (l.href === "/dashboard" ? pathname === l.href : pathname === l.href || pathname.startsWith(`${l.href}/`)));
  return candidats.sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
}
