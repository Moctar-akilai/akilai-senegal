"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Users, LifeBuoy, Receipt, Handshake, LineChart, Megaphone, Coins, CalendarDays, Calculator, FlaskConical, type LucideIcon } from "lucide-react";

const LIENS: { href: string; label: string; icone: LucideIcon }[] = [
  { href: "/admin", label: "Vue d'ensemble", icone: LayoutDashboard },
  { href: "/admin/clients", label: "Clients", icone: Users },
  { href: "/admin/tickets", label: "Support", icone: LifeBuoy },
  { href: "/admin/crm", label: "CRM", icone: Handshake },
  { href: "/admin/campagnes", label: "Campagnes et modèles", icone: Megaphone },
  { href: "/admin/credits", label: "Crédits", icone: Coins },
  { href: "/admin/publication", label: "Modules et publication", icone: CalendarDays },
  { href: "/admin/finances", label: "Finances", icone: LineChart },
  { href: "/admin/couts-commandes", label: "Coût par commande", icone: Calculator },
  { href: "/admin/demonstration", label: "Démonstration", icone: FlaskConical },
  { href: "/admin/facturation", label: "Facturation & Paiements", icone: Receipt },
];

export function AdminNavLinks({ nbTicketsOuverts }: { nbTicketsOuverts: number }) {
  const pathname = usePathname();

  return (
    <ul className="space-y-0.5">
      {LIENS.map((lien) => {
        const actif = lien.href === "/admin" ? pathname === lien.href : pathname.startsWith(lien.href);
        const Icone = lien.icone;
        return (
          <li key={lien.href}>
            <Link
              href={lien.href}
              aria-current={actif ? "page" : undefined}
              className={`relative flex min-h-10 items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                actif ? "bg-white/10 text-white" : "text-white/70 hover:bg-white/5 hover:text-white"
              }`}
            >
              {actif && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-bleu" aria-hidden="true" />}
              <span className="flex min-w-0 items-center gap-3">
                <Icone className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">{lien.label}</span>
              </span>
              {lien.href === "/admin/tickets" && nbTicketsOuverts > 0 && (
                <span className="shrink-0 rounded-full bg-bleu px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">
                  {nbTicketsOuverts}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
