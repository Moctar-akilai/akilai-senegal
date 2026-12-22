"use client";

import { ChevronLeft } from "lucide-react";
import type { Bouton } from "@/lib/whatsapp/modeles-commun";
import { ApercuWhatsApp } from "./ModelesWhatsApp";

// Aperçu d'un message WhatsApp dans un cadre de téléphone (création de
// campagne, mes modèles). Purement visuel : rien n'est envoyé.
export function TelephoneWhatsApp({
  expediteur,
  entete,
  corps,
  pied,
  boutons,
}: {
  expediteur: string;
  entete?: string | null;
  corps: string;
  pied?: string | null;
  boutons?: Bouton[];
}) {
  return (
    <div className="mx-auto w-full max-w-[300px] rounded-[2.25rem] border-[10px] border-nuit bg-nuit shadow-[var(--shadow-carte)]" aria-label="Aperçu sur un téléphone">
      <div className="overflow-hidden rounded-[1.6rem] bg-[#efeae2]">
        <div className="flex items-center gap-2 bg-[#075e54] px-3 py-2.5 text-white">
          <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/20 text-xs font-semibold" aria-hidden="true">
            {expediteur.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 truncate text-sm font-medium">{expediteur}</span>
        </div>
        <div className="min-h-[320px] px-1 py-3">
          <ApercuWhatsApp entete={entete} corps={corps} pied={pied} boutons={boutons} />
        </div>
      </div>
    </div>
  );
}
