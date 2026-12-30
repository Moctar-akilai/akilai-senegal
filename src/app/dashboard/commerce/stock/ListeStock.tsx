"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bouton, Champ, Modale, useAction } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { disponible, etatStockVariante, libelleVariante, lireQuantite, TYPES_AJUSTEMENT, type Produit, type TypeAjustement, type Variante } from "@/lib/commerce/catalogue-commun";
import { PastilleStock, VignetteProduit } from "../commun";

type Saisie = { produit: Produit; variante: Variante; type: TypeAjustement; quantite: string; motif: string };

export function ListeStock({ produits, photos, boutiqueId }: { produits: Produit[]; photos: Record<string, string>; boutiqueId: string }) {
  const router = useRouter();
  const action = useAction();
  const [s, setS] = useState<Saisie | null>(null);
  const q = s ? lireQuantite(s.quantite) : null;
  const apres = s && q !== null ? (s.type === "entree" ? s.variante.stock + q : s.type === "sortie" ? s.variante.stock - q : q) : null;
  const refuse = !!s && apres !== null && apres < s.variante.reserve;

  async function enregistrer() {
    if (!s) return;
    const r = await action.executer(() => ecrireDashboard("commerce.stock.ajuster", { varianteId: s.variante.id, type: s.type, quantite: s.quantite, motif: s.motif }), { succes: "Stock mis à jour" });
    if (!r?.ok) return;
    setS(null);
    router.refresh();
  }

  return (
    <>
      <ul className="space-y-3">
        {produits.map((p) => (
          <li key={p.id} className="rounded-lg border border-bordure bg-carte">
            <Link href={`/dashboard/commerce/catalogue/produit/${p.id}?e=${boutiqueId}`} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
              <VignetteProduit url={p.photos[0] ? photos[p.photos[0].chemin] : null} taille="h-10 w-10" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-encre">{p.nom}</span>
              {!p.suivi_stock && <PastilleStock etat="non_suivi" total={0} />}
            </Link>
            {p.suivi_stock && (
              <ul className="divide-y divide-bordure border-t border-bordure">
                {p.variantes.map((v) => (
                  <li key={v.id} className="flex items-center gap-3 px-3 py-2 sm:px-4">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-encre">{`${libelleVariante(v.valeurs) || "Article unique"}${v.actif ? "" : " (non proposé)"}`}</span>
                      <span className="block truncate text-xs text-texte-secondaire">{[v.sku, v.reserve > 0 ? `${v.reserve} réservé${v.reserve > 1 ? "s" : ""}` : null].filter(Boolean).join(" · ")}</span>
                    </span>
                    <PastilleStock etat={etatStockVariante(v, p)} total={disponible(v)} />
                    <Bouton variante="secondaire" className="!px-3" onClick={() => setS({ produit: p, variante: v, type: "entree", quantite: "", motif: "" })} aria-label={`Modifier le stock de ${p.nom} ${libelleVariante(v.valeurs)}`}>
                      Modifier
                    </Bouton>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <Modale
        ouvert={!!s}
        titre="Modifier le stock"
        description={s ? `${s.produit.nom}${s.variante.valeurs.length ? ` – ${libelleVariante(s.variante.valeurs)}` : ""} : ${s.variante.stock} en stock${s.variante.reserve ? `, dont ${s.variante.reserve} réservé${s.variante.reserve > 1 ? "s" : ""}` : ""}` : undefined}
        onFermer={() => setS(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setS(null)}>
              Annuler
            </Bouton>
            <Bouton onClick={enregistrer} etat={action.etat} disabled={q === null || refuse || (s?.type !== "inventaire" && q === 0)}>
              Enregistrer
            </Bouton>
          </>
        }
      >
        {s && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Type de changement">
              {TYPES_AJUSTEMENT.map((t) => (
                <button key={t.code} type="button" aria-pressed={s.type === t.code} onClick={() => setS({ ...s, type: t.code })} className={`min-h-11 rounded-lg border px-2 text-sm transition-colors ${s.type === t.code ? "border-encre bg-encre text-white" : "border-bordure-forte bg-carte text-encre hover:bg-brume"}`}>
                  {t.libelle}
                </button>
              ))}
            </div>
            <Champ
              label={TYPES_AJUSTEMENT.find((t) => t.code === s.type)!.aide}
              value={s.quantite}
              inputMode="numeric"
              aide={apres !== null ? `Nouveau stock : ${apres.toLocaleString("fr-FR")}` : undefined}
              erreur={refuse ? "Le stock ne peut pas descendre sous 0, ni sous les pièces réservées." : null}
              onChange={(e) => setS({ ...s, quantite: e.target.value })}
            />
            <Champ label="Motif (facultatif)" value={s.motif} maxLength={200} placeholder="Livraison fournisseur" onChange={(e) => setS({ ...s, motif: e.target.value })} />
          </div>
        )}
      </Modale>
    </>
  );
}
