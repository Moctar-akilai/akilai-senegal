"use client";

import type { ReactNode } from "react";
import { useElementsMasques } from "./Notifications";

// Cache un élément d'une liste rendue côté serveur pendant les 6 s où sa
// suppression peut encore être annulée (voir supprimerAvecAnnulation).
export function Masquable({ id, children }: { id: string; children: ReactNode }) {
  const masques = useElementsMasques();
  return masques.has(id) ? null : <>{children}</>;
}
