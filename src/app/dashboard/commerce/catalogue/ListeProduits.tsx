"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { Bouton, Masquable, notifier, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { formaterPrix, type Devise } from "@/lib/commandes/prix-commun";
import { etatPromotion, etatStockProduit, fourchettePrix, type Produit, type Rayon } from "@/lib/commerce/catalogue-commun";
import { PastilleStock, VignetteProduit } from "../commun";

export function ListeProduits({ produits, photos, rayons, devise, jour, boutiqueId }: { produits: Produit[]; photos: Record<string, string>; rayons: Rayon[]; devise: Devise; jour: string; boutiqueId: string }) {
  const router = useRouter();
  const [occupe, setOccupe] = useState<string | null>(null);

  async function basculer(p: Produit) {
    setOccupe(p.id);
    const statut = p.statut === "masque" ? "en_vente" : "masque";
    const r = await ecrireDashboard("commerce.produit.statut", { id: p.id, statut });
    setOccupe(null);
    if (!r.ok) return void notifier.erreur(r.error);
    notifier.succes(statut === "masque" ? "Produit masqué" : "Produit remis en vente");
    router.refresh();
  }

  return (
    <ul className="divide-y divide-bordure rounded-lg border border-bordure bg-carte">
      {produits.map((p) => {
        const prix = fourchettePrix(p, jour, devise);
        const stock = etatStockProduit(p);
        const nb = p.variantes.filter((v) => v.actif).length;
        return (
          <Masquable key={p.id} id={p.id}>
            <li className="flex items-center gap-3 px-3 py-3 sm:px-4">
              <Link href={`/dashboard/commerce/catalogue/produit/${p.id}?e=${boutiqueId}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg">
                <VignetteProduit url={p.photos[0] ? photos[p.photos[0].chemin] : null} taille="h-14 w-14" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-encre">{p.nom}</span>
                  <span className="block truncate text-xs text-texte-secondaire">
                    {[rayons.find((r) => r.id === p.rayon_id)?.nom ?? "Sans rayon", p.axes.length ? `${nb} variante${nb > 1 ? "s" : ""}` : p.variantes[0]?.sku].filter(Boolean).join(" · ")}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium tabular-nums text-encre">{prix.min === prix.max ? formaterPrix(prix.min, devise) : `${formaterPrix(prix.min, devise)} à ${formaterPrix(prix.max, devise)}`}</span>
                    {prix.barre !== null && <s className="text-xs tabular-nums text-texte-secondaire">{formaterPrix(prix.barre, devise)}</s>}
                    {etatPromotion(p.promotion, jour) === "active" && <Pastille ton="info">Promotion</Pastille>}
                    <PastilleStock {...stock} />
                    {p.statut === "masque" && <Pastille>Masqué</Pastille>}
                  </span>
                </span>
              </Link>
              <Bouton
                variante="discret"
                className="!px-2.5"
                disabled={occupe === p.id}
                onClick={() => basculer(p)}
                aria-label={p.statut === "masque" ? `Remettre ${p.nom} en vente` : `Masquer ${p.nom}`}
                title={p.statut === "masque" ? "Remettre en vente" : "Masquer"}
              >
                {p.statut === "masque" ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </Bouton>
            </li>
          </Masquable>
        );
      })}
    </ul>
  );
}
