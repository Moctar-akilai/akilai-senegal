"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

export function SeuilAlerte({ seuilInitial }: { seuilInitial: number }) {
  const router = useRouter();
  const [seuil, setSeuil] = useState(String(seuilInitial));
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);

  async function enregistrer() {
    const r = await ecrireDashboard("credits.setSeuil", { seuil: Number(seuil) });
    setMessage(r.ok ? { ok: true, texte: "Seuil enregistré." } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
      <label className="text-xs text-texte-secondaire">
        Me prévenir sous
        <input
          type="number"
          min={0}
          step={1}
          value={seuil}
          onChange={(e) => setSeuil(e.target.value)}
          className="mt-1 block w-32 rounded-lg border border-bordure bg-carte px-3 py-2 text-sm text-encre outline-none focus:border-argile-forte"
        />
      </label>
      <button type="button" onClick={enregistrer} className="rounded-lg border border-bordure px-3 py-2 text-sm font-medium text-encre hover:bg-bordure/60">
        Enregistrer
      </button>
      {message && <p className={`text-xs ${message.ok ? "text-succes" : "text-erreur"}`}>{message.texte}</p>}
    </div>
  );
}
