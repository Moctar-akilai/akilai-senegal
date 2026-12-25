"use client";

import { usePathname } from "next/navigation";
import { Onglets } from "@/components/ui";

// Sections de la rubrique Assistants (fusion avec l'ancienne page
// Automatisations). Affichées seulement sur les pages de premier niveau :
// la fiche d'un assistant et la création gardent leur propre en-tête.
const ONGLETS = [
  { id: "assistants", href: "/dashboard/assistants", label: "Assistants" },
  { id: "connaissances", href: "/dashboard/assistants/connaissances", label: "Connaissances" },
  { id: "formulaire", href: "/dashboard/assistants/formulaire", label: "Formulaire" },
  { id: "horaires", href: "/dashboard/assistants/horaires", label: "Horaires" },
  { id: "collaboration", href: "/dashboard/assistants/collaboration", label: "Collaboration" },
];

export function OngletsAssistants() {
  const pathname = usePathname();
  const actif = ONGLETS.find((o) => o.href === pathname);
  if (!actif) return null;
  return (
    <div className="mb-6">
      <Onglets onglets={ONGLETS} actif={actif.id} label="Sections des assistants" />
    </div>
  );
}
