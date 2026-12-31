"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, EnTeteCarte, Pastille, useAction } from "@/components/ui";
import type { EtatMenuBoutique } from "@/lib/commerce/flow";

// Catalogue WhatsApp (Flow) de la boutique : publier, republier, aperçu de Meta.
export function MenuBoutique({ boutiqueId, numero, etat }: { boutiqueId: string; numero: string | null; etat: EtatMenuBoutique | null }) {
  const router = useRouter();
  const publication = useAction();
  const apercu = useAction();
  const [lien, setLien] = useState<string | null>(null);
  if (!numero || !etat) {
    return (
      <Carte>
        <EnTeteCarte titre="Catalogue WhatsApp" description="Choisissez d'abord le numéro WhatsApp de cette boutique (onglet Commandes)." />
      </Carte>
    );
  }
  const occupe = publication.enCours || apercu.enCours;
  const publier = async () => {
    await publication.executer(() => ecrireDashboard("commerce.flow.publier", { etablissement_id: boutiqueId }), { succes: "Catalogue WhatsApp publié" });
    setLien(null);
    router.refresh();
  };
  const ouvrirApercu = async () => {
    const r = await apercu.executer(() => ecrireDashboard<{ url: string }>("commerce.flow.apercu", { etablissement_id: boutiqueId }), { succes: "Lien d'aperçu prêt" });
    if (r?.ok && r.data) setLien(r.data.url);
  };
  return (
    <Carte>
      <EnTeteCarte
        titre="Catalogue WhatsApp"
        description={`Sur ${numero} : un bouton « Voir les articles » ouvre votre boutique dans WhatsApp (rayons, articles avec photo, taille ou couleur, quantité, panier). Prix, promotions et disponibilités sont lus en direct. Vos clients peuvent toujours écrire leur commande librement.`}
        action={
          <Pastille ton={etat.statut === "actif" && etat.enLigne ? "succes" : etat.statut === "non_configure" ? "neutre" : "attention"} point>
            {etat.statut === "actif" ? (etat.enLigne ? "Publié" : "À republier") : etat.statut === "non_configure" ? "Non publié" : etat.statut === "en_cours" ? "En cours" : etat.enLigne ? "Dernière publication refusée" : "Non publié"}
          </Pastille>
        }
      />
      <div className="space-y-3">
        {!etat.metaDisponible && <p className="rounded-md bg-attention-pastel p-3 text-sm text-attention-pastel-texte">La configuration Meta d&apos;AkilAI est en cours : en attendant, l&apos;assistant envoie vos articles sous forme de liste WhatsApp.</p>}
        {etat.aRepublier && (
          <p className="rounded-md bg-bleu-pale p-3 text-sm text-bleu-texte">
            {etat.enLigne ? "Vos rayons ont changé depuis la publication : republiez le catalogue pour mettre à jour son premier écran. En attendant, vos articles restent accessibles." : "Une nouvelle version du catalogue est disponible : republiez-le. En attendant, l'assistant envoie vos articles sous forme de liste."}
          </p>
        )}
        {etat.erreur && (
          <div className="rounded-md bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
            <p>{etat.erreur}</p>
            {etat.detail.length > 0 && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-medium">Message complet de Meta</summary>
                <ul className="mt-2 max-h-64 list-disc space-y-1 overflow-y-auto break-words pl-5 text-xs">
                  {etat.detail.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
        <p className="text-sm text-texte-secondaire">Republiez seulement quand vous ajoutez, renommez, déplacez ou retirez un rayon. Un nouvel article ou un changement de prix apparaît tout seul.</p>
        <div className="flex flex-wrap gap-2">
          <Bouton onClick={publier} disabled={!etat.metaDisponible || occupe} etat={publication.etat} libelleEncours="Publication…" libelleSucces="Publié">
            {etat.publie_le ? "Republier le catalogue WhatsApp" : "Publier le catalogue WhatsApp"}
          </Bouton>
          {etat.publie_le && (
            <Bouton variante="discret" onClick={ouvrirApercu} disabled={!etat.metaDisponible || occupe} etat={apercu.etat} libelleEncours="Préparation…">
              Aperçu Meta
            </Bouton>
          )}
        </div>
        {lien && (
          <a href={lien} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-medium text-bleu-texte underline">
            Ouvrir l&apos;aperçu du catalogue dans le navigateur
          </a>
        )}
      </div>
    </Carte>
  );
}
