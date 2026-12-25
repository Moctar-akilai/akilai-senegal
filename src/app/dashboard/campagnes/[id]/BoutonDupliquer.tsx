"use client";

import { useRouter } from "next/navigation";
import { Copy } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, useAction } from "@/components/ui";

// « Dupliquer » : copie en brouillon (« Copie de … »), même segment, modèle et
// réglages, sans date ni statistiques ; ouvre le brouillon créé.
export function BoutonDupliquer({ id }: { id: string }) {
  const router = useRouter();
  const action = useAction();
  async function dupliquer() {
    const r = await action.executer(() => ecrireDashboard<{ id: string }>("campagne.dupliquer", { id }), { succes: "Campagne dupliquée en brouillon" });
    if (r?.ok) router.push(`/dashboard/campagnes/${r.data.id}`);
  }
  return (
    <Bouton variante="secondaire" taille="petit" icone={<Copy className="h-4 w-4" aria-hidden="true" />} onClick={dupliquer} etat={action.etat} libelleEncours="Duplication…">
      Dupliquer
    </Bouton>
  );
}
