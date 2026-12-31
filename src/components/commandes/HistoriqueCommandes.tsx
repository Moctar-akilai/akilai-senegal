"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Bouton, Champ, ListeDeroulante, PageVide, Pastille } from "@/components/ui";
import { formaterPrix } from "@/lib/restaurant/menu-commun";
import { libelleMode, libellePaiement, MODES, numeroCourt, resumeArticles, STATUTS_COMMANDE, STATUTS_PAIEMENT, type Commande } from "@/lib/restaurant/commandes-commun";
import { nomFournisseur } from "@/lib/restaurant/paiements/paiements-commun";

const MODES_BOUTIQUE = [
  { code: "livraison", libelle: "Livraison" },
  { code: "a_emporter", libelle: "Retrait en boutique" },
];

type Filtres = { recherche?: string; statut?: string; mode?: string; jour?: string };

const TON: Record<string, "succes" | "attention" | "erreur" | "neutre" | "info"> = { nouvelle: "attention", acceptee: "info", en_preparation: "info", prete: "succes", en_livraison: "succes", terminee: "neutre", refusee: "erreur", annulee: "erreur", attente_paiement: "attention" };

const TON_PAIEMENT: Record<string, "succes" | "attention" | "neutre"> = { a_payer: "neutre", payee: "succes", a_rembourser: "attention", remboursee: "neutre" };

export function HistoriqueCommandes({ commandes, filtres, fuseau, etablissementId, module = "restaurant" }: { module?: "restaurant" | "commerce"; commandes: Commande[]; filtres: Filtres; fuseau: string; etablissementId: string | null }) {
  const router = useRouter();
  const [f, setF] = useState({ q: filtres.recherche ?? "", statut: filtres.statut ?? "", mode: filtres.mode ?? "", jour: filtres.jour ?? "" });
  const date = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: fuseau }).format(new Date(iso));

  function appliquer(e?: React.FormEvent) {
    e?.preventDefault();
    const p = new URLSearchParams({ vue: "historique" });
    if (etablissementId) p.set("e", etablissementId);
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    router.push(`/dashboard/${module}/commandes?${p.toString()}`);
  }

  return (
    <div className="space-y-4">
      <form onSubmit={appliquer} className="grid gap-3 rounded-lg border border-bordure bg-carte p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end [&>*]:min-w-0">
        <Champ label="Rechercher" placeholder="Numéro, nom ou téléphone" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <ListeDeroulante label="Statut" value={f.statut} onChange={(e) => setF({ ...f, statut: e.target.value })}>
          <option value="">Tous</option>
          {STATUTS_COMMANDE.map((s) => (
            <option key={s.code} value={s.code}>
              {s.libelle}
            </option>
          ))}
        </ListeDeroulante>
        <ListeDeroulante label="Mode" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>
          <option value="">Tous</option>
          {(module === "commerce" ? MODES_BOUTIQUE : MODES).map((m) => (
            <option key={m.code} value={m.code}>
              {m.libelle}
            </option>
          ))}
        </ListeDeroulante>
        <Champ label="Jour" type="date" value={f.jour} onChange={(e) => setF({ ...f, jour: e.target.value })} />
        <Bouton type="submit" icone={<Search className="h-4 w-4" aria-hidden="true" />}>
          Filtrer
        </Bouton>
      </form>

      {commandes.length === 0 ? (
        <PageVide titre="Aucune commande" aide="Aucune commande ne correspond à ces filtres." />
      ) : (
        <ul className="divide-y divide-bordure overflow-hidden rounded-lg border border-bordure bg-carte">
          {commandes.map((c) => (
            <li key={c.id} className="grid gap-1 p-3 sm:grid-cols-[5rem_1fr_auto] sm:items-center sm:gap-4">
              <span className="font-display text-base font-bold tabular-nums text-encre">{numeroCourt(c.numero)}</span>
              <div className="min-w-0">
                <p className="truncate text-sm text-encre">{resumeArticles(c.articles, 120)}</p>
                <p className="truncate text-xs text-texte-secondaire">
                  {date(c.created_at)} · {module === "commerce" && c.mode === "a_emporter" ? "Retrait en boutique" : libelleMode(c.mode)}
                  {c.table_nom ? ` · table ${c.table_nom}` : ""}
                  {c.nom_client ? ` · ${c.nom_client}` : ""}
                  {c.motif_refus ? ` · motif : ${c.motif_refus}${c.refus_automatique ? " (automatique)" : ""}` : ""}
                  {c.motif_annulation ? ` · ${c.motif_annulation}` : ""}
                  {c.paiement_fournisseur && c.paiement_statut !== "a_payer"
                    ? ` · ${c.paiement_moyen ?? nomFournisseur(c.paiement_fournisseur)}${c.paiement_reference ? ` réf. ${c.paiement_reference}` : ""}${c.paiement_mode_test ? " (mode test)" : ""}`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                <span className="text-sm font-semibold tabular-nums text-encre">{formaterPrix(c.total, c.devise)}</span>
                <Pastille ton={TON[c.statut]}>{STATUTS_COMMANDE.find((s) => s.code === c.statut)?.libelle}</Pastille>
                <Pastille ton={TON_PAIEMENT[c.paiement_statut]}>{c.paiement_statut === "a_payer" ? (module === "commerce" && c.paiement_mode === "sur_place" ? "En boutique" : libellePaiement(c.paiement_mode)) : STATUTS_PAIEMENT.find((s) => s.code === c.paiement_statut)?.libelle}</Pastille>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
