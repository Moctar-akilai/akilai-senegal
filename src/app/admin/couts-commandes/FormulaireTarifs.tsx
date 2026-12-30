"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { afficherMessage } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import type { TarifsCoutsReels } from "@/lib/couts/couts-commandes-commun";

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";

type LigneModele = { nom: string; entree: string; sortie: string };

export function FormulaireTarifs({ tarifs }: { tarifs: TarifsCoutsReels }) {
  const router = useRouter();
  const [v, setV] = useState({
    twilio_entrant_usd: String(tarifs.twilio_entrant_usd),
    twilio_sortant_usd: String(tarifs.twilio_sortant_usd),
    taux_usd_eur: String(tarifs.taux_usd_eur),
    reference_commande_eur: String(tarifs.reference_commande_eur),
    reference_commande_xof: String(tarifs.reference_commande_xof),
  });
  const [modeles, setModeles] = useState<LigneModele[]>(
    Object.entries(tarifs.openai_usd_par_million).map(([nom, t]) => ({ nom, entree: String(t.entree), sortie: String(t.sortie) }))
  );
  const [enCours, setEnCours] = useState(false);

  const maj = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  async function enregistrer() {
    setEnCours(true);
    const openai = Object.fromEntries(modeles.filter((m) => m.nom.trim()).map((m) => [m.nom.trim(), { entree: m.entree, sortie: m.sortie }]));
    const r = await ecrireAdmin("coutsReels.tarifs", { tarifs: { ...v, openai_usd_par_million: openai } });
    setEnCours(false);
    afficherMessage(r.ok ? { ok: true, texte: "Tarifs enregistrés" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <section className="space-y-4 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Tarifs appliqués</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-texte-secondaire">
          Twilio, message reçu (USD)
          <input value={v.twilio_entrant_usd} onChange={maj("twilio_entrant_usd")} inputMode="decimal" className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Twilio, message envoyé (USD)
          <input value={v.twilio_sortant_usd} onChange={maj("twilio_sortant_usd")} inputMode="decimal" className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          1 USD = … EUR
          <input value={v.taux_usd_eur} onChange={maj("taux_usd_eur")} inputMode="decimal" className={`${champ} mt-1`} />
        </label>
      </div>

      <div className="space-y-2">
        <p className="text-xs text-texte-secondaire">OpenAI, USD par million de jetons</p>
        {modeles.map((m, i) => (
          <div key={i} className="grid grid-cols-[1fr_6rem_6rem_auto] items-end gap-2">
            <input aria-label="Modèle" value={m.nom} onChange={(e) => setModeles(modeles.map((x, j) => (j === i ? { ...x, nom: e.target.value } : x)))} className={champ} placeholder="gpt-4o" />
            <input aria-label="Entrée" value={m.entree} onChange={(e) => setModeles(modeles.map((x, j) => (j === i ? { ...x, entree: e.target.value } : x)))} inputMode="decimal" className={champ} placeholder="Entrée" />
            <input aria-label="Sortie" value={m.sortie} onChange={(e) => setModeles(modeles.map((x, j) => (j === i ? { ...x, sortie: e.target.value } : x)))} inputMode="decimal" className={champ} placeholder="Sortie" />
            <button type="button" onClick={() => setModeles(modeles.filter((_, j) => j !== i))} className="rounded-lg border border-bordure px-3 py-2 text-sm text-encre hover:bg-bordure/60" aria-label={`Retirer ${m.nom}`}>
              ×
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setModeles([...modeles, { nom: "", entree: "", sortie: "" }])} className="text-sm font-medium text-bleu-texte">
          + Ajouter un modèle
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-texte-secondaire">
          Prix de comparaison par commande (€ HT)
          <input value={v.reference_commande_eur} onChange={maj("reference_commande_eur")} inputMode="decimal" className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Prix de comparaison par commande (F CFA)
          <input value={v.reference_commande_xof} onChange={maj("reference_commande_xof")} inputMode="decimal" className={`${champ} mt-1`} />
        </label>
      </div>

      <button type="button" onClick={enregistrer} disabled={enCours} className="rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50">
        {enCours ? "Enregistrement…" : "Enregistrer les tarifs"}
      </button>
    </section>
  );
}
