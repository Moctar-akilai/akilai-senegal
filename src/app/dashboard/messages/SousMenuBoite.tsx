"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { CheckCircle2, Inbox, Mail, UserRoundCheck } from "lucide-react";
import { LIBELLES_CANAUX_BOITE, LIBELLES_VUES, VUES_BOITE, type CanalBoite, type FiltresBoite, type VueBoite } from "@/lib/canaux/boite";
import { IconeCanal } from "./IconeCanal";
import { useT } from "@/lib/i18n/contexte";

export type CompteursBoite = { canaux: Record<CanalBoite | "tous", number>; humain: number; nonlues: number };

const ICONES_VUES: Record<VueBoite, typeof Inbox> = { toutes: Inbox, humain: UserRoundCheck, nonlues: Mail, traitees: CheckCircle2 };

function Compte({ n, actif }: { n: number; actif: boolean }) {
  if (n <= 0) return null;
  return (
    <span className={`ml-auto min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold leading-5 ${actif ? "bg-encre text-white" : "bg-bordure text-encre"}`}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

// Canaux connectés et vues de la boîte de réception. Colonne à gauche sur
// ordinateur, rangée de puces au-dessus de la liste sur téléphone.
export function SousMenuBoite({
  canaux,
  compteurs,
  filtres,
  variante,
}: {
  canaux: CanalBoite[];
  compteurs: CompteursBoite;
  filtres: FiltresBoite;
  variante: "colonne" | "puces";
}) {
  const t = useT();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function lien(modifs: Record<string, string>) {
    const p = new URLSearchParams(searchParams.toString());
    for (const cle of ["pause", "nonlus", "statut", "n", "c"]) p.delete(cle);
    for (const [cle, valeur] of Object.entries(modifs)) {
      if (valeur) p.set(cle, valeur);
      else p.delete(cle);
    }
    const qs = p.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  const entreesCanaux: { valeur: string; libelle: string; n: number; canal?: CanalBoite }[] = [
    { valeur: "", libelle: t("Tous"), n: compteurs.canaux.tous },
    ...canaux.map((c) => ({ valeur: c, libelle: t(LIBELLES_CANAUX_BOITE[c]), n: compteurs.canaux[c], canal: c })),
  ];
  const nombreVue = (v: VueBoite) => (v === "humain" ? compteurs.humain : v === "nonlues" ? compteurs.nonlues : 0);

  if (variante === "puces") {
    const puce = (actif: boolean) =>
      `inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
        actif ? "border-encre bg-encre text-white" : "border-bordure bg-carte text-encre hover:bg-brume"
      }`;
    return (
      <div className="space-y-2">
        <nav aria-label={t("Canaux")} className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
          {entreesCanaux.map((e) => {
            const actif = filtres.canal === e.valeur;
            return (
              <Link key={e.valeur || "tous"} href={lien({ canal: e.valeur })} scroll={false} aria-current={actif ? "page" : undefined} className={puce(actif)}>
                {e.libelle}
                {e.n > 0 && <span className={`rounded-full px-1.5 text-[10px] leading-4 ${actif ? "bg-white/20" : "bg-bordure"}`}>{e.n > 99 ? "99+" : e.n}</span>}
              </Link>
            );
          })}
        </nav>
        <nav aria-label={t("Vues")} className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
          {VUES_BOITE.map((v) => {
            const actif = filtres.vue === v;
            const n = nombreVue(v);
            return (
              <Link key={v} href={lien({ vue: v === "toutes" ? "" : v })} scroll={false} aria-current={actif ? "page" : undefined} className={puce(actif)}>
                {t(LIBELLES_VUES[v])}
                {n > 0 && <span className={`rounded-full px-1.5 text-[10px] leading-4 ${actif ? "bg-white/20" : "bg-bordure"}`}>{n > 99 ? "99+" : n}</span>}
              </Link>
            );
          })}
        </nav>
      </div>
    );
  }

  const classe = (actif: boolean) =>
    `flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors ${
      actif ? "bg-bleu-pale font-medium text-encre" : "text-texte-secondaire hover:bg-brume hover:text-encre"
    }`;

  return (
    <nav aria-label={t("Canaux et vues")} className="flex h-full flex-col overflow-y-auto p-3">
      <p className="px-2.5 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-texte-secondaire">{t("Canaux")}</p>
      <ul className="space-y-0.5">
        {entreesCanaux.map((e) => {
          const actif = filtres.canal === e.valeur;
          return (
            <li key={e.valeur || "tous"}>
              <Link href={lien({ canal: e.valeur })} scroll={false} aria-current={actif ? "page" : undefined} className={classe(actif)}>
                {e.canal ? <IconeCanal canal={e.canal} taille="petite" /> : <Inbox className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />}
                <span className="truncate">{e.libelle}</span>
                <Compte n={e.n} actif={actif} />
                {e.n > 0 && <span className="sr-only"> {t("non lus")}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="px-2.5 pb-1.5 pt-5 text-[11px] font-semibold uppercase tracking-wide text-texte-secondaire">{t("Vues")}</p>
      <ul className="space-y-0.5">
        {VUES_BOITE.map((v) => {
          const actif = filtres.vue === v;
          const Icone = ICONES_VUES[v];
          return (
            <li key={v}>
              <Link href={lien({ vue: v === "toutes" ? "" : v })} scroll={false} aria-current={actif ? "page" : undefined} className={classe(actif)}>
                <Icone className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">{t(LIBELLES_VUES[v])}</span>
                <Compte n={nombreVue(v)} actif={actif} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
