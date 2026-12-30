"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LogOut, Settings, Coins } from "lucide-react";
import { Pastille } from "@/components/ui";
import { useT } from "@/lib/i18n/contexte";
import { ChoixLangue } from "@/components/ChoixLangue";

function initiales(nom: string) {
  const mots = nom.trim().split(/\s+/).filter(Boolean);
  if (mots.length === 0) return "?";
  return (mots[0][0] + (mots.length > 1 ? mots[mots.length - 1][0] : "")).toUpperCase();
}

// Menu du profil (barre du haut) : nom, offre, accès rapides, déconnexion.
export function MenuProfil({ nom, plan, avecCredits }: { nom: string; plan: string; avecCredits: boolean }) {
  const t = useT();
  const [ouvert, setOuvert] = useState(false);
  const zone = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: MouseEvent) => {
      if (!zone.current?.contains(e.target as Node)) setOuvert(false);
    };
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    document.addEventListener("mousedown", dehors);
    document.addEventListener("keydown", echap);
    return () => {
      document.removeEventListener("mousedown", dehors);
      document.removeEventListener("keydown", echap);
    };
  }, [ouvert]);

  const classeLien = "flex h-11 items-center gap-3 rounded-md px-3 text-sm text-encre transition-colors hover:bg-brume lg:h-10";

  return (
    <div ref={zone} className="relative">
      <button
        type="button"
        onClick={() => setOuvert((o) => !o)}
        aria-expanded={ouvert}
        aria-haspopup="menu"
        aria-label={t("Profil : {nom}", { nom: nom || t("mon compte") })}
        className="flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-brume lg:h-10 lg:w-10"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-nuit font-display text-xs font-semibold text-white">{initiales(nom)}</span>
      </button>

      {ouvert && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-64 rounded-lg border border-bordure bg-carte p-1.5 shadow-[var(--shadow-flottant)]">
          <div className="px-3 py-2.5">
            <p className="truncate text-sm font-medium text-encre">{nom || t("Mon compte")}</p>
            <Pastille ton="neutre" className="mt-1.5">
              {t("Offre {plan}", { plan })}
            </Pastille>
          </div>
          <div className="my-1 border-t border-bordure" />
          <Link role="menuitem" href="/dashboard/parametres" className={classeLien} onClick={() => setOuvert(false)}>
            <Settings className="h-4 w-4 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
            {t("Paramètres")}
          </Link>
          {avecCredits && (
            <Link role="menuitem" href="/dashboard/credits" className={classeLien} onClick={() => setOuvert(false)}>
              <Coins className="h-4 w-4 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
              {t("Crédits")}
            </Link>
          )}
          <div className="my-1 border-t border-bordure" />
          <ChoixLangue enregistrer className="px-2 py-1" />
          <div className="my-1 border-t border-bordure" />
          <form action="/api/auth/logout" method="post">
            <button type="submit" role="menuitem" className={`${classeLien} w-full`}>
              <LogOut className="h-4 w-4 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
              {t("Se déconnecter")}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
