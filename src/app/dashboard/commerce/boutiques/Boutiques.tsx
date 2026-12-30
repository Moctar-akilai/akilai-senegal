"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MapPin, Pencil, Plus, Store, Trash2 } from "lucide-react";
import { SelecteurFuseau } from "@/components/SelecteurFuseau";
import { Bouton, Carte, Champ, ListeDeroulante, Modale, Pastille, useAction } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { fuseauPropose, libelleFuseauIana } from "@/lib/fuseaux-iana";
import type { Boutique } from "@/lib/commerce/catalogue-commun";

type Adresse = { id: string; nom: string; adresse: string; latitude: number | null; longitude: number | null };
type Saisie = Omit<Boutique, "id"> & { id?: string };

export function Boutiques({ boutiques, adresses }: { boutiques: Boutique[]; adresses: Adresse[] }) {
  const router = useRouter();
  const action = useAction();
  const suppression = useAction();
  const [s, setS] = useState<Saisie | null>(null);
  const [aSupprimer, setASupprimer] = useState<Boutique | null>(null);
  const adresse = s ? adresses.find((a) => a.id === s.adresse_id) : undefined;

  function nouvelle() {
    const devise = boutiques[0]?.devise ?? "XOF";
    setS({ nom: "", adresse_id: null, devise, fuseau_horaire: boutiques[0]?.fuseau_horaire ?? fuseauPropose({ devise }) });
  }

  async function enregistrer() {
    if (!s) return;
    const r = await action.executer(() => ecrireDashboard("commerce.boutique.enregistrer", { ...s }), { succes: s.id ? "Boutique enregistrée" : "Boutique ajoutée" });
    if (!r?.ok) return;
    setS(null);
    router.refresh();
  }

  async function supprimer() {
    if (!aSupprimer) return;
    const r = await suppression.executer(() => ecrireDashboard("commerce.boutique.supprimer", { id: aSupprimer.id }), { succes: "Boutique supprimée" });
    setASupprimer(null);
    if (r?.ok) router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
        {boutiques.map((b) => (
          <Carte key={b.id}>
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brume text-encre">
                <Store className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-display text-base font-semibold text-encre">{b.nom}</h2>
                <p className="mt-0.5 flex items-center gap-1 text-sm text-texte-secondaire">
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{adresses.find((a) => a.id === b.adresse_id)?.adresse ?? "Aucune adresse"}</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Pastille>{b.devise === "XOF" ? "F CFA" : "Euro"}</Pastille>
                  <Pastille>{libelleFuseauIana(b.fuseau_horaire)}</Pastille>
                </div>
                <Link href={`/dashboard/commerce/catalogue?e=${b.id}`} className="mt-3 inline-block text-sm font-medium text-bleu-texte">
                  Voir le catalogue
                </Link>
              </div>
              <Bouton variante="discret" className="!px-2" aria-label={`Modifier ${b.nom}`} onClick={() => setS({ ...b })}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Bouton>
              {boutiques.length > 1 && (
                <Bouton variante="discret" className="!px-2" aria-label={`Supprimer ${b.nom}`} onClick={() => setASupprimer(b)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Bouton>
              )}
            </div>
          </Carte>
        ))}
      </div>
      <Bouton variante="secondaire" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={nouvelle}>
        Ajouter une boutique
      </Bouton>

      <Modale
        ouvert={!!s}
        titre={s?.id ? "Modifier la boutique" : "Nouvelle boutique"}
        onFermer={() => setS(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setS(null)}>
              Annuler
            </Bouton>
            <Bouton onClick={enregistrer} disabled={!s?.nom.trim()} etat={action.etat}>
              Enregistrer
            </Bouton>
          </>
        }
      >
        {s && (
          <div className="space-y-4">
            <Champ label="Nom" value={s.nom} maxLength={80} placeholder="Boutique Plateau" onChange={(e) => setS({ ...s, nom: e.target.value })} />
            <ListeDeroulante
              label="Adresse"
              value={s.adresse_id ?? ""}
              aide={<>Les adresses se gèrent dans <Link href="/dashboard/parametres/entreprise#adresses" className="text-bleu-texte">Profil de l&apos;entreprise</Link>.</>}
              onChange={(e) => {
                const a = adresses.find((x) => x.id === e.target.value);
                setS({ ...s, adresse_id: a?.id ?? null, ...(!s.id && a ? { fuseau_horaire: fuseauPropose({ ...a, devise: s.devise }) } : {}) });
              }}
            >
              <option value="">Aucune</option>
              {adresses.map((a) => (
                <option key={a.id} value={a.id}>{`${a.nom} · ${a.adresse}`}</option>
              ))}
            </ListeDeroulante>
            <ListeDeroulante label="Devise" value={s.devise} aide="Elle ne peut plus changer une fois des produits ajoutés." onChange={(e) => setS({ ...s, devise: e.target.value === "EUR" ? "EUR" : "XOF" })}>
              <option value="XOF">Franc CFA</option>
              <option value="EUR">Euro</option>
            </ListeDeroulante>
            <SelecteurFuseau valeur={s.fuseau_horaire} propose={adresse ? fuseauPropose({ ...adresse, devise: s.devise }) : null} onChange={(f) => setS({ ...s, fuseau_horaire: f })} />
          </div>
        )}
      </Modale>
      <Modale
        ouvert={!!aSupprimer}
        largeur="sm"
        titre={`Supprimer « ${aSupprimer?.nom ?? ""} » ?`}
        onFermer={() => setASupprimer(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setASupprimer(null)}>
              Garder
            </Bouton>
            <Bouton variante="danger" onClick={supprimer} etat={suppression.etat} libelleEncours="Suppression…">
              Supprimer la boutique
            </Bouton>
          </>
        }
      >
        Son catalogue, ses photos, son stock et son historique seront supprimés définitivement.
      </Modale>
    </div>
  );
}
