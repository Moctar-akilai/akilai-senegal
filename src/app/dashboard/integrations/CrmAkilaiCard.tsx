"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Users } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, BoutonLien, Pastille, useEtatAction } from "@/components/ui";

// CRM AkilAI est le CRM natif (/dashboard/crm), actif par défaut — pas une
// intégration au sens des autres cartes (pas de clé API, jamais
// "déconnecté"). Toujours cliquable vers le CRM, avec juste un badge
// Actif/Disponible et un bouton pour le redéfinir par défaut si un CRM
// externe a pris sa place. Voir integration.setCrmActif dans
// /api/dashboard/write.
export function CrmAkilaiCard({ estActifInitial }: { estActifInitial: boolean }) {
  const router = useRouter();
  const [estActif, setEstActif] = useState(estActifInitial);
  const [chargement, setChargement] = useState(false);
  const etatChargement = useEtatAction(chargement);

  async function reactiver() {
    setChargement(true);
    const resultat = await ecrireDashboard("integration.setCrmActif", { fournisseur: "crm_akilai" });
    if (resultat.ok) setEstActif(true);
    setChargement(false);
    router.refresh();
  }

  return (
    <div className="flex h-full flex-col gap-3 rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
      <div className="flex items-start gap-3">
        {/* Pas un logo externe : même icône (Users) que la rubrique « Contacts » du menu. */}
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-nuit">
          <Users className="h-4 w-4 text-white" strokeWidth={1.75} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-encre">CRM AkilAI</h3>
          <p className="text-xs text-texte-secondaire">Inclus</p>
        </div>
        <Pastille ton={estActif ? "succes" : "neutre"} point className="shrink-0">
          {estActif ? "Actif" : "Disponible"}
        </Pastille>
      </div>
      <p className="text-sm text-texte-secondaire">Vos contacts, leurs conversations et leur historique, directement dans AkilAI.</p>
      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        <BoutonLien href="/dashboard/crm" variante="secondaire" taille="petit">
          Ouvrir les contacts
        </BoutonLien>
        {!estActif && (
          <Bouton variante="discret" taille="petit" onClick={reactiver} etat={etatChargement} libelleEncours="Activation…" libelleSucces="Activé">
            Réactiver comme CRM par défaut
          </Bouton>
        )}
      </div>
    </div>
  );
}
