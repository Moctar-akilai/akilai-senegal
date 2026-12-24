"use client";

import Link from "next/link";
import { useState } from "react";
import { Layers, Plus } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherErreur, BoutonLien, Carte, PageVide, Pastille, useElementsMasques } from "@/components/ui";
import { formaterPrix, libelleService, STATUTS_VENTE, type StatutVente } from "@/lib/restaurant/menu-commun";
import type { MenuClient } from "../donnees";
import { BoutonRupture, Vignette } from "./commun";

// Formules : prix fixe, étapes (« 1 plat parmi… »), suppléments par choix.
export function ListeFormules({ menu }: { menu: MenuClient }) {
  const e = menu.etablissement;
  const [toutesFormules, setFormules] = useState(() => [...menu.formules].sort((a, b) => a.position - b.position));
  // Formules en cours de suppression (6 s pour annuler) : cachées de la liste.
  const masques = useElementsMasques();
  const formules = toutesFormules.filter((f) => !masques.has(f.id));
  const [source, setSource] = useState(menu);
  if (source !== menu) {
    setSource(menu);
    setFormules([...menu.formules].sort((a, b) => a.position - b.position));
  }
  const [occupe, setOccupe] = useState<string | null>(null);
  const setErreur = afficherErreur;
  const nomProduit = new Map(menu.produits.map((p) => [p.id, p.nom]));

  async function changerStatut(id: string, statut: StatutVente) {
    setOccupe(id);
    setErreur(null);
    const avant = formules.find((f) => f.id === id)?.statut;
    setFormules((l) => l.map((f) => (f.id === id ? { ...f, statut } : f)));
    const r = await ecrireDashboard("restaurant.statut", { type: "formule", id, statut });
    setOccupe(null);
    if (!r.ok) {
      setErreur(r.error);
      setFormules((l) => l.map((f) => (f.id === id && avant ? { ...f, statut: avant } : f)));
    }
  }

  if (menu.source === "hubrise") {
    return (
      <PageVide
        icone={<Layers className="h-6 w-6" aria-hidden="true" />}
        titre="Formules non proposées"
        aide="Le menu vient de votre caisse : les formules (deals) de la caisse ne sont pas encore importées, et les formules créées dans AkilAI ne sont pas proposées à vos clients tant que le menu est géré par la caisse."
      />
    );
  }

  if (menu.produits.length === 0) {
    return <PageVide icone={<Layers className="h-6 w-6" aria-hidden="true" />} titre="Ajoutez d'abord vos plats" aide="Une formule regroupe des plats existants : « 1 plat + 1 boisson », « entrée + plat + dessert »…" />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-texte-secondaire">Une formule a un prix fixe et des étapes : le client choisit un plat parmi ceux proposés à chaque étape, avec un supplément éventuel.</p>
        <BoutonLien href={`/dashboard/restaurant/menu/formule/nouvelle?e=${e.id}`} icone={<Plus className="h-4 w-4" aria-hidden="true" />}>
          Nouvelle formule
        </BoutonLien>
      </div>
      {formules.length === 0 ? (
        <PageVide
          icone={<Layers className="h-6 w-6" aria-hidden="true" />}
          titre="Aucune formule"
          aide="Exemple : « Menu du midi » à prix fixe, avec 1 plat parmi trois et 1 boisson parmi quatre."
          action={<BoutonLien href={`/dashboard/restaurant/menu/formule/nouvelle?e=${e.id}`}>Créer une formule</BoutonLien>}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {formules.map((f) => {
            const statut = STATUTS_VENTE.find((s) => s.code === f.statut);
            return (
              <Carte key={f.id} padding={false}>
                <div className="flex items-start gap-3 p-4">
                  <Link href={`/dashboard/restaurant/menu/formule/${f.id}?e=${e.id}`} className="flex min-w-0 flex-1 gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-bleu/40">
                    <Vignette url={f.photo_chemin ? menu.photos[f.photo_chemin] : null} nom={f.nom} taille="h-14 w-14" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-display text-base font-semibold text-encre">{f.nom}</span>
                        <span className="text-sm font-semibold text-encre tabular-nums">{formaterPrix(f.prix, e.devise)}</span>
                      </span>
                      <span className="mt-0.5 block text-xs text-texte-secondaire">
                        {libelleService(f.service)}
                        {f.jours.length < 7 ? ` · ${f.jours.length} jour${f.jours.length > 1 ? "s" : ""} sur 7` : ""}
                      </span>
                      {f.statut !== "en_vente" && statut && (
                        <Pastille ton={statut.ton} className="mt-1">
                          {statut.libelle}
                        </Pastille>
                      )}
                    </span>
                  </Link>
                  <BoutonRupture statut={f.statut} occupe={occupe === f.id} onChanger={(s) => changerStatut(f.id, s)} nom={f.nom} />
                </div>
                <ol className="space-y-1.5 border-t border-bordure px-4 py-3 text-sm">
                  {f.etapes.map((etape, i) => (
                    <li key={etape.id} className="flex gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brume text-[11px] font-semibold text-encre">{i + 1}</span>
                      <span className="min-w-0 text-texte-secondaire">
                        <span className="font-medium text-encre">
                          {etape.quantite} {etape.nom.toLowerCase()}
                        </span>{" "}
                        parmi {etape.produits.map((c) => `${nomProduit.get(c.produit_id) ?? "?"}${c.supplement ? ` (+${formaterPrix(c.supplement, e.devise)})` : ""}`).join(", ")}
                      </span>
                    </li>
                  ))}
                </ol>
              </Carte>
            );
          })}
        </div>
      )}
    </div>
  );
}
