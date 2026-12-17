"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Workflow,
  MessageCircle,
  Bot,
  CalendarClock,
  CalendarDays,
  Images,
  Plug,
  Calendar,
  Users,
  Ticket,
  Receipt,
  Settings,
  FileStack,
  Megaphone,
  Coins,
  type LucideIcon,
} from "lucide-react";
import { lienActif, liensVisibles } from "@/lib/dashboard/navigation";
import type { ParcoursExamen } from "@/lib/auth/parcours-examen";

const ICONES: Record<string, LucideIcon> = {
  LayoutDashboard,
  Workflow,
  MessageCircle,
  Bot,
  CalendarClock,
  CalendarDays,
  Images,
  Plug,
  Calendar,
  Users,
  Ticket,
  Receipt,
  Settings,
  FileStack,
  Megaphone,
  Coins,
};

// modules : modules à la carte actifs pour le compte (lus côté serveur par
// le layout) ; les liens d'un module inactif ne sont pas affichés.
export function NavLinks({ modules = [], parcours = null }: { modules?: string[]; parcours?: ParcoursExamen | null }) {
  const pathname = usePathname();
  const liens = liensVisibles(modules, parcours);
  const actif = lienActif(liens, pathname);

  return (
    <ul className="space-y-0.5">
      {liens.map((lien) => {
        const Icone = ICONES[lien.icone] ?? LayoutDashboard;
        return (
          <li key={lien.href}>
            <Link
              href={lien.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                actif === lien.href
                  ? "bg-indigo-moyen text-blanc-casse"
                  : "text-nav-inactif hover:bg-white/5 hover:text-blanc-casse"
              }`}
            >
              <Icone className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{lien.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
