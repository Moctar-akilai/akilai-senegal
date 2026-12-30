"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bouton } from "@/components/ui";
import { LIBELLE_BOUTON_DEMO } from "@/lib/restaurant/demo-commun";

// Paiement simulé du restaurant de démonstration (migration 081) : aucun
// fournisseur, rien n'est débité. Le serveur vérifie que la commande est
// bien celle d'un établissement de démonstration, puis la page relit l'état
// comme après un vrai paiement.
export function PaiementDemo({ code, total }: { code: string; total: string | null }) {
  const router = useRouter();
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function payer() {
    setEnCours(true);
    setErreur(null);
    try {
      const r = await fetch(`/api/restaurant/checkout/${code}/demo`, { method: "POST", cache: "no-store" });
      const j = (await r.json()) as { ok: boolean; error?: string };
      if (!j.ok) throw new Error(j.error ?? "Paiement impossible.");
      router.replace(`${window.location.pathname}?fin=1`);
      router.refresh();
    } catch (e) {
      setErreur((e as Error).message || "Paiement impossible.");
      setEnCours(false);
    }
  }

  return (
    <div className="space-y-2">
      <Bouton variante="principal" className="w-full min-h-12 text-base" onClick={payer} etat={enCours ? "encours" : "repos"} libelleEncours="Paiement…">
        {LIBELLE_BOUTON_DEMO}
        {total ? ` · ${total}` : ""}
      </Bouton>
      {erreur && (
        <p role="alert" className="text-center text-sm text-erreur">
          {erreur}
        </p>
      )}
    </div>
  );
}
