"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherErreur } from "@/components/ui";
import { useT } from "@/lib/i18n/contexte";

// Validation post par post (active par défaut, règle de conformité).
export function ReglageValidation({ actif }: { actif: boolean }) {
  const router = useRouter();
  const tr = useT();
  const [valeur, setValeur] = useState(actif);
  const setErreur = afficherErreur;

  async function changer(v: boolean) {
    if (!v && !confirm(tr("Sans validation, une publication programmée partira sans relecture. Désactiver la validation ?"))) return;
    setValeur(v);
    setErreur(null);
    const r = await ecrireDashboard("parametres.setValidationPublication", { actif: v });
    if (!r.ok) {
      setValeur(!v);
      setErreur(r.error);
      return;
    }
    router.refresh();
  }

  return (
    <label className="flex items-start gap-3 rounded-lg border border-bordure bg-carte p-3 text-sm">
      <input type="checkbox" checked={valeur} onChange={(e) => changer(e.target.checked)} className="mt-0.5 h-4 w-4 accent-encre" />
      <span>
        <span className="font-medium text-encre">{tr("Validation de chaque publication avant envoi")}</span>
        <span className="block text-xs text-texte-secondaire">
          {tr("Recommandé : une publication part seulement après avoir été validée. Désactivée, « Programmer » suffit.")}
        </span>
      </span>
    </label>
  );
}
