"use client";

import { Pastille } from "@/components/ui/Pastille";
import type { EtatAssistant } from "@/lib/canaux/boite";
import { LIBELLES_ETAT_ASSISTANT } from "./format";
import { useT } from "@/lib/i18n/contexte";

// État de l'assistant sur une conversation : IA active, en pause, ou
// transférée à l'équipe (non traitée).
export function PastilleEtat({ etat, className = "" }: { etat: EtatAssistant; className?: string }) {
  const t = useT();
  const ton = etat === "active" ? "succes" : etat === "transferee" ? "attention" : "neutre";
  return (
    <Pastille ton={ton} point className={`shrink-0 whitespace-nowrap ${className}`}>
      {t(LIBELLES_ETAT_ASSISTANT[etat])}
    </Pastille>
  );
}
