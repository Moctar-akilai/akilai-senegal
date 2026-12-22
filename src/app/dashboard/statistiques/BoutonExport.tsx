"use client";

import { Download } from "lucide-react";
import { Bouton } from "@/components/ui";

// Télécharge le CSV d'une section (préparé côté serveur, données du compte).
export function BoutonExport({ contenu, nomFichier }: { contenu: string; nomFichier: string }) {
  function telecharger() {
    const url = URL.createObjectURL(new Blob([contenu], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nomFichier;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  return (
    <Bouton variante="discret" taille="petit" icone={<Download className="h-4 w-4" aria-hidden="true" />} onClick={telecharger}>
      Exporter en CSV
    </Bouton>
  );
}
