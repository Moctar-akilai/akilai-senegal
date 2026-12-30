"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { Bouton, Champ, demasquerElement, Masquable, masquerElement, Modale, notifier, PageVide, secoursDashboard, supprimerAvecAnnulation, useAction } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import type { Rayon } from "@/lib/commerce/catalogue-commun";

// Rayons : ordre d'affichage, nom et description. Supprimer un rayon garde ses produits (« Sans rayon »).
export function Rayons({ rayons, boutiqueId, suffixe }: { rayons: Rayon[]; boutiqueId: string; suffixe: string }) {
  const router = useRouter();
  const [saisie, setSaisie] = useState<{ id?: string; nom: string; description: string } | null>(null);
  const [occupe, setOccupe] = useState(false);
  const action = useAction();

  async function enregistrer() {
    if (!saisie) return;
    const r = await action.executer(() => ecrireDashboard("commerce.rayon.enregistrer", { boutiqueId, ...saisie }), { succes: saisie.id ? "Rayon enregistré" : "Rayon ajouté" });
    if (!r?.ok) return;
    setSaisie(null);
    router.refresh();
  }

  async function deplacer(i: number, sens: number) {
    const ids = rayons.map((r) => r.id);
    const [x] = ids.splice(i, 1);
    ids.splice(i + sens, 0, x);
    setOccupe(true);
    const r = await ecrireDashboard("commerce.rayons.ordonner", { boutiqueId, ids });
    setOccupe(false);
    if (!r.ok) notifier.erreur(r.error);
    router.refresh();
  }

  const supprimer = (r: Rayon) =>
    supprimerAvecAnnulation({
      message: `Rayon « ${r.nom} » supprimé, ses produits sont gardés`,
      masquer: () => masquerElement(r.id),
      restaurer: () => demasquerElement(r.id),
      executer: () => ecrireDashboard("commerce.rayon.supprimer", { id: r.id }),
      envoiDeSecours: secoursDashboard("commerce.rayon.supprimer", { id: r.id }),
      apres: () => router.refresh(),
    });

  const ajouter = (
    <Bouton icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => setSaisie({ nom: "", description: "" })}>
      Ajouter un rayon
    </Bouton>
  );
  return (
    <>
      {rayons.length === 0 ? (
        <PageVide titre="Aucun rayon" aide="Les rayons rangent vos produits (Robes, Chaussures, Accessoires…) et aideront vos clients à choisir." action={ajouter} />
      ) : (
        <>
          <ul className="mb-4 divide-y divide-bordure rounded-lg border border-bordure bg-carte">
            {rayons.map((r, i) => (
              <Masquable key={r.id} id={r.id}>
                <li className="flex items-center gap-1 px-3 py-2 sm:px-4">
                  <Link href={`/dashboard/commerce/catalogue?rayon=${r.id}${suffixe}`} className="min-w-0 flex-1 py-1">
                    <span className="block truncate text-sm font-medium text-encre">{r.nom}</span>
                    {r.description && <span className="block truncate text-xs text-texte-secondaire">{r.description}</span>}
                  </Link>
                  <Bouton variante="discret" className="!px-2" disabled={occupe || i === 0} onClick={() => deplacer(i, -1)} aria-label={`Monter ${r.nom}`}>
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  <Bouton variante="discret" className="!px-2" disabled={occupe || i === rayons.length - 1} onClick={() => deplacer(i, 1)} aria-label={`Descendre ${r.nom}`}>
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  <Bouton variante="discret" className="!px-2" onClick={() => setSaisie({ id: r.id, nom: r.nom, description: r.description ?? "" })} aria-label={`Modifier ${r.nom}`}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  <Bouton variante="discret" className="!px-2" onClick={() => supprimer(r)} aria-label={`Supprimer ${r.nom}`}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                </li>
              </Masquable>
            ))}
          </ul>
          {ajouter}
        </>
      )}
      <Modale
        ouvert={!!saisie}
        titre={saisie?.id ? "Modifier le rayon" : "Nouveau rayon"}
        onFermer={() => setSaisie(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setSaisie(null)}>
              Annuler
            </Bouton>
            <Bouton onClick={enregistrer} disabled={!saisie?.nom.trim()} etat={action.etat}>
              Enregistrer
            </Bouton>
          </>
        }
      >
        {saisie && (
          <div className="space-y-4">
            <Champ label="Nom" value={saisie.nom} maxLength={60} placeholder="Robes" onChange={(e) => setSaisie({ ...saisie, nom: e.target.value })} />
            <Champ label="Description (facultatif)" value={saisie.description} maxLength={300} onChange={(e) => setSaisie({ ...saisie, description: e.target.value })} />
          </div>
        )}
      </Modale>
    </>
  );
}
