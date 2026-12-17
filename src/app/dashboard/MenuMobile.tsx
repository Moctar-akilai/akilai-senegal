"use client";

import type { ParcoursExamen } from "@/lib/auth/parcours-examen";
import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Menu, X } from "lucide-react";
import { NavLinks } from "./NavLinks";

// Menu du dashboard sur téléphone et tablette (sous 1024 px) : la barre
// latérale fixe est cachée et remplacée par ce tiroir.
export function MenuMobile({ nom, plan, modules = [], parcours = null }: { nom: string; plan: string; modules?: string[]; parcours?: ParcoursExamen | null }) {
  const [ouvert, setOuvert] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOuvert(true)}
        className="-ml-2 rounded-lg p-2 text-encre transition-colors hover:bg-bordure/60 lg:hidden"
        aria-label="Ouvrir le menu"
      >
        <Menu className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
      </button>

      {ouvert && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-indigo-profond/40" onClick={() => setOuvert(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-indigo-profond">
            <div className="flex items-center justify-between px-5 py-5">
              <Link href="/dashboard" className="block">
                <Image src="/logo-akilai-clair.png" alt="AkilAI" width={400} height={100} quality={100} className="h-9 w-auto" />
              </Link>
              <button
                type="button"
                onClick={() => setOuvert(false)}
                className="rounded-lg p-2 text-nav-inactif hover:bg-white/5 hover:text-blanc-casse"
                aria-label="Fermer le menu"
              >
                <X className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
            {/* Un clic sur un lien ferme le tiroir. */}
            <nav
              className="nav-scroll flex-1 overflow-y-auto px-3 pb-4"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("a")) setOuvert(false);
              }}
            >
              <NavLinks modules={modules} parcours={parcours} />
            </nav>
            <div className="shrink-0 border-t border-white/10 px-4 py-4">
              <p className="truncate text-sm font-medium text-blanc-casse">{nom || "—"}</p>
              <span className="mt-1 inline-block rounded-full bg-indigo-moyen/40 px-2 py-0.5 text-[11px] font-medium text-blanc-casse">
                {plan}
              </span>
              <form action="/api/auth/logout" method="post" className="mt-3">
                <button
                  type="submit"
                  className="w-full rounded-lg border border-white/10 py-2 text-sm font-medium text-nav-inactif transition-colors hover:bg-white/5 hover:text-blanc-casse"
                >
                  Se déconnecter
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
