"use client";

import { Download } from "lucide-react";
import { Bouton, useAction } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { telecharger } from "../commun";

export function BoutonExport({ boutiqueId }: { boutiqueId: string }) {
  const action = useAction();
  async function exporter() {
    const r = await action.executer(() => ecrireDashboard<{ csv: string }>("commerce.exporter", { boutiqueId }), { succes: "Catalogue exporté" });
    if (r?.ok) telecharger(r.data.csv, "catalogue.csv");
  }
  return (
    <Bouton variante="secondaire" icone={<Download className="h-4 w-4" aria-hidden="true" />} onClick={exporter} etat={action.etat} libelleEncours="Export…" libelleSucces="Exporté">
      Exporter
    </Bouton>
  );
}
