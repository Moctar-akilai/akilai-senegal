"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Download, Search } from "lucide-react";
import { BoutonLien, Bouton, CLASSES_CHAMP, PageVide, Pastille, Tableau, TableauCellule, TableauEnTete, TableauLigne } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { STATUTS_DEMANDE, type StatutDemande, type ValeurDemande } from "@/lib/demandes/demandes-commun";

export type DemandeLigne = {
  id: string;
  reference: string;
  statut: StatutDemande;
  resume: string | null;
  canal: string | null;
  valeurs: ValeurDemande[];
  created_at: string;
  conversation_id: string | null;
  contact: string;
};

const LIBELLES_CANAL: Record<string, string> = { whatsapp: "WhatsApp", messenger: "Messenger", instagram: "Instagram" };

export function PastilleStatut({ statut }: { statut: string }) {
  const s = STATUTS_DEMANDE.find((x) => x.code === statut);
  return (
    <Pastille ton={s?.ton ?? "neutre"} point>
      {s?.libelle ?? statut}
    </Pastille>
  );
}

function resumeDe(d: DemandeLigne) {
  return d.resume || d.valeurs.filter((v) => v.type !== "photo").slice(0, 2).map((v) => v.valeur).join(" · ") || "—";
}

export function ListeDemandes({
  lignes,
  total,
  compteurs,
  statut,
  recherche,
  limite,
  formulaireConfigure,
  fuseau,
}: {
  lignes: DemandeLigne[];
  total: number;
  compteurs: Record<string, number>;
  statut: StatutDemande | null;
  recherche: string;
  limite: number;
  formulaireConfigure: boolean;
  fuseau: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(recherche);
  const [export_, setExport] = useState(false);
  const formatDate = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: fuseau }).format(new Date(iso));
  const tous = Object.values(compteurs).reduce((a, b) => a + b, 0);

  const lien = (p: { statut?: string | null; q?: string; n?: number }) => {
    const u = new URLSearchParams();
    const s = p.statut === undefined ? statut : p.statut;
    if (s) u.set("statut", s);
    const r = p.q ?? recherche;
    if (r) u.set("q", r);
    if (p.n) u.set("n", String(p.n));
    const t = u.toString();
    return `/dashboard/demandes${t ? `?${t}` : ""}`;
  };

  async function exporter() {
    setExport(true);
    const r = await ecrireDashboard<{ csv: string; nom: string }>("demandes.exporter", { statut });
    setExport(false);
    if (!r.ok) return;
    const url = URL.createObjectURL(new Blob([r.data.csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = r.data.nom;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (tous === 0) {
    return (
      <PageVide
        icone={<ClipboardList className="h-6 w-6" />}
        titre="Aucune demande pour le moment"
        aide={
          formulaireConfigure
            ? "Activez « Demandes qualifiées » dans la configuration de votre assistant : chaque demande confirmée par un contact apparaîtra ici."
            : "Définissez d'abord les informations à recueillir (description, adresse, photos…), puis activez « Demandes qualifiées » dans votre assistant."
        }
        action={<BoutonLien href="/dashboard/assistants/formulaire">{formulaireConfigure ? "Voir le formulaire" : "Configurer le formulaire"}</BoutonLien>}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <nav aria-label="Statut" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {[{ code: null, libelle: "Toutes", n: tous }, ...STATUTS_DEMANDE.map((s) => ({ code: s.code, libelle: s.libelle, n: compteurs[s.code] ?? 0 }))].map((s) => (
            <Link
              key={s.code ?? "toutes"}
              href={lien({ statut: s.code })}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${statut === s.code ? "border-encre bg-encre text-white" : "border-bordure bg-carte text-encre hover:bg-brume"}`}
            >
              {s.libelle} <span className={`tabular-nums ${statut === s.code ? "text-white/80" : "text-texte-secondaire"}`}>{s.n}</span>
            </Link>
          ))}
        </nav>
        <div className="flex gap-2">
          <form
            className="relative flex-1 lg:w-64 lg:flex-none"
            onSubmit={(e) => {
              e.preventDefault();
              router.push(lien({ q }));
            }}
          >
            <label htmlFor="recherche-demandes" className="sr-only">
              Rechercher
            </label>
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-texte-secondaire" aria-hidden />
            <input id="recherche-demandes" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Résumé ou référence" className={`${CLASSES_CHAMP} h-11 pl-9 lg:h-10`} />
          </form>
          <Bouton variante="secondaire" icone={<Download className="h-4 w-4" />} onClick={exporter} disabled={export_}>
            <span className="hidden sm:inline">Exporter</span>
            <span className="sm:hidden">CSV</span>
          </Bouton>
        </div>
      </div>

      {lignes.length === 0 ? (
        <p className="rounded-lg border border-bordure bg-carte p-6 text-center text-sm text-texte-secondaire">Aucune demande ne correspond à ces filtres.</p>
      ) : (
        <>
          <div className="hidden md:block">
            <Tableau>
              <TableauEnTete colonnes={["Contact", "Résumé", "Statut", "Canal", "Date"]} />
              <tbody>
                {lignes.map((d) => (
                  <TableauLigne key={d.id} className="cursor-pointer">
                    <TableauCellule className="whitespace-nowrap">
                      <Link href={`/dashboard/demandes/${d.id}`} className="font-medium text-encre hover:underline">
                        {d.contact}
                      </Link>
                      <span className="block text-xs text-texte-secondaire">#{d.reference}</span>
                    </TableauCellule>
                    <TableauCellule className="max-w-md">
                      <Link href={`/dashboard/demandes/${d.id}`} className="line-clamp-2 text-texte-secondaire">
                        {resumeDe(d)}
                      </Link>
                    </TableauCellule>
                    <TableauCellule>
                      <PastilleStatut statut={d.statut} />
                    </TableauCellule>
                    <TableauCellule className="text-texte-secondaire">{LIBELLES_CANAL[d.canal ?? ""] ?? "—"}</TableauCellule>
                    <TableauCellule className="whitespace-nowrap text-texte-secondaire">{formatDate(d.created_at)}</TableauCellule>
                  </TableauLigne>
                ))}
              </tbody>
            </Tableau>
          </div>
          <ul className="space-y-2 md:hidden">
            {lignes.map((d) => (
              <li key={d.id}>
                <Link href={`/dashboard/demandes/${d.id}`} className="block rounded-lg border border-bordure bg-carte p-3 active:bg-brume">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-encre">{d.contact}</p>
                      <p className="text-xs text-texte-secondaire">
                        #{d.reference} · {LIBELLES_CANAL[d.canal ?? ""] ?? "—"} · {formatDate(d.created_at)}
                      </p>
                    </div>
                    <PastilleStatut statut={d.statut} />
                  </div>
                  <p className="mt-2 line-clamp-2 text-sm text-texte-secondaire">{resumeDe(d)}</p>
                </Link>
              </li>
            ))}
          </ul>
          {total > lignes.length && (
            <div className="text-center">
              <BoutonLien variante="secondaire" href={lien({ n: limite + 50 })}>
                Afficher plus ({total - lignes.length} restantes)
              </BoutonLien>
            </div>
          )}
        </>
      )}
    </div>
  );
}
