"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { FUSEAUX, LIBELLE_FUSEAU, type Fuseau } from "@/lib/fuseau";

// Fuseau horaire de l'entreprise : heures des campagnes programmées et des
// rappels de rendez-vous.
export function FuseauForm({ fuseauInitial }: { fuseauInitial: Fuseau }) {
  const router = useRouter();
  const [fuseau, setFuseau] = useState<Fuseau>(fuseauInitial);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);

  async function changer(valeur: Fuseau) {
    setFuseau(valeur);
    setMessage(null);
    const r = await ecrireDashboard("parametres.setFuseau", { fuseau: valeur });
    if (!r.ok) {
      setMessage({ ok: false, texte: r.error });
      setFuseau(fuseauInitial);
      return;
    }
    setMessage({ ok: true, texte: "Fuseau horaire enregistré." });
    router.refresh();
  }

  return (
    <div className="max-w-md space-y-2 rounded-lg border border-bordure bg-carte p-4">
      <label className="block text-sm font-medium text-encre" htmlFor="fuseau">
        Fuseau horaire de votre entreprise
      </label>
      <select
        id="fuseau"
        value={fuseau}
        onChange={(e) => changer(e.target.value as Fuseau)}
        className="w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte"
      >
        {FUSEAUX.map((f) => (
          <option key={f} value={f}>
            {LIBELLE_FUSEAU[f]}
          </option>
        ))}
      </select>
      <p className="text-xs text-texte-secondaire">Utilisé pour programmer les campagnes et les rappels de rendez-vous.</p>
      {message && <p className={`text-sm ${message.ok ? "text-succes" : "text-erreur"}`}>{message.texte}</p>}
    </div>
  );
}
