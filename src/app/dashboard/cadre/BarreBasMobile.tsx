"use client";

import Link from "next/link";
import { useState } from "react";
import { Ellipsis, LogOut } from "lucide-react";
import { Modale } from "@/components/ui";
import { RUBRIQUES_BARRE_MOBILE, arriveeRubrique } from "@/lib/dashboard/navigation";
import type { ParcoursExamen } from "@/lib/auth/parcours-examen";
import { iconeRubrique } from "./icones";
import { useNavigation } from "./useNavigation";
import { useT } from "@/lib/i18n/contexte";

// ============================================================================
// Barre de navigation du bas (téléphone et tablette, sous 1024 px) : Accueil,
// Boîte de réception, Publications, Agenda (selon les rubriques visibles du
// compte) et « Plus » pour tout le reste. Zones tactiles de 44 px au moins.
// ============================================================================
export function BarreBasMobile({ modules, parcours }: { modules: string[]; parcours: ParcoursExamen | null }) {
  const [plusOuvert, setPlusOuvert] = useState(false);
  const t = useT();
  const { rubriques, rubrique: active, href: lienActif } = useNavigation(modules, parcours);

  const principales = rubriques.filter((r) => RUBRIQUES_BARRE_MOBILE.includes(r.id));
  const autres = rubriques.filter((r) => !RUBRIQUES_BARRE_MOBILE.includes(r.id));
  const plusActif = !!active && !RUBRIQUES_BARRE_MOBILE.includes(active.id);

  const classeEntree = (actif: boolean) =>
    `relative flex min-h-11 flex-1 flex-col items-center justify-center gap-1 px-1 text-center text-[11px] font-medium leading-tight transition-colors ${
      actif ? "text-encre" : "text-texte-secondaire"
    }`;

  return (
    <>
      <nav
        data-barre-basse
        aria-label={t("Navigation principale")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-bordure bg-carte pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="flex h-16 items-stretch">
          {principales.map((r) => {
            const Icone = iconeRubrique(r.icone);
            const actif = active?.id === r.id;
            return (
              <li key={r.id} className="flex flex-1">
                <Link href={arriveeRubrique(r)} aria-current={actif ? "page" : undefined} className={classeEntree(actif)}>
                  {actif && <span className="absolute inset-x-5 top-0 h-[3px] rounded-b-full bg-bleu" aria-hidden="true" />}
                  <Icone className="h-5 w-5" strokeWidth={actif ? 2 : 1.75} aria-hidden="true" />
                  <span className="line-clamp-2">{r.label}</span>
                </Link>
              </li>
            );
          })}
          {autres.length > 0 && (
            <li className="flex flex-1">
              <button type="button" onClick={() => setPlusOuvert(true)} aria-haspopup="dialog" className={classeEntree(plusActif)}>
                {plusActif && <span className="absolute inset-x-5 top-0 h-[3px] rounded-b-full bg-bleu" aria-hidden="true" />}
                <Ellipsis className="h-5 w-5" strokeWidth={plusActif ? 2 : 1.75} aria-hidden="true" />
                <span>{t("Plus")}</span>
              </button>
            </li>
          )}
        </ul>
      </nav>

      <Modale ouvert={plusOuvert} titre={t("Toutes les rubriques")} onFermer={() => setPlusOuvert(false)}>
        {/* Un clic sur un lien ferme la fenêtre. */}
        <div
          className="-mx-2 space-y-2"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a")) setPlusOuvert(false);
          }}
        >
          {autres.map((r) => {
            const Icone = iconeRubrique(r.icone);
            if (r.liens.length === 1) {
              const l = r.liens[0];
              return (
                <Link
                  key={r.id}
                  href={l.href}
                  aria-current={lienActif === l.href ? "page" : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-lg px-2 font-display text-sm font-semibold transition-colors ${
                    lienActif === l.href ? "bg-bleu-pale text-encre" : "text-encre hover:bg-brume"
                  }`}
                >
                  <Icone className="h-4 w-4 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
                  {r.label}
                </Link>
              );
            }
            return (
              <section key={r.id}>
                <h3 className="mb-1 flex items-center gap-2 px-2 font-display text-sm font-semibold text-encre">
                  <Icone className="h-4 w-4 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
                  {r.label}
                </h3>
                <ul>
                  {r.liens.map((l) => (
                    <li key={l.href}>
                      <Link
                        href={l.href}
                        aria-current={lienActif === l.href ? "page" : undefined}
                        className={`flex min-h-11 items-center rounded-lg px-2 pl-8 text-sm transition-colors ${
                          lienActif === l.href ? "bg-bleu-pale font-medium text-encre" : "text-texte-secondaire hover:bg-brume hover:text-encre"
                        }`}
                      >
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <form action="/api/auth/logout" method="post" className="border-t border-bordure pt-3">
            <button type="submit" className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-sm text-texte-secondaire hover:bg-brume hover:text-encre">
              <LogOut className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              Se déconnecter
            </button>
          </form>
        </div>
      </Modale>
    </>
  );
}
