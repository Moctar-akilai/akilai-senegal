"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { afficherMessage } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import { LIBELLE_FAMILLE, type FamilleOffre, type Offre } from "@/lib/abonnements/offres-commun";

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";

type Brouillon = {
  code: string;
  nom: string;
  famille: FamilleOffre;
  description: string;
  prix_mensuel_xof: string;
  prix_mensuel_eur: string;
  prix_commande_xof: string;
  prix_commande_eur: string;
  actif: boolean;
  ordre: string;
};

const versBrouillon = (o: Offre): Brouillon => ({
  code: o.code,
  nom: o.nom,
  famille: o.famille,
  description: o.description ?? "",
  prix_mensuel_xof: o.prix_mensuel_xof === null ? "" : String(o.prix_mensuel_xof),
  prix_mensuel_eur: o.prix_mensuel_eur === null ? "" : String(o.prix_mensuel_eur).replace(".", ","),
  prix_commande_xof: String(o.prix_commande_xof),
  prix_commande_eur: String(o.prix_commande_eur).replace(".", ","),
  actif: o.actif,
  ordre: String(o.ordre),
});

const VIDE: Brouillon = { code: "", nom: "", famille: "assistant", description: "", prix_mensuel_xof: "", prix_mensuel_eur: "", prix_commande_xof: "0", prix_commande_eur: "0", actif: true, ordre: "50" };

function FicheOffre({ initial, nouvelle, utilisation, onFini }: { initial: Brouillon; nouvelle: boolean; utilisation?: { XOF: number; EUR: number }; onFini?: () => void }) {
  const router = useRouter();
  const [b, setB] = useState(initial);
  const [enCours, setEnCours] = useState(false);
  const maj = (k: keyof Brouillon) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setB({ ...b, [k]: e.target.value });
  const nb = (utilisation?.XOF ?? 0) + (utilisation?.EUR ?? 0);

  async function enregistrer() {
    setEnCours(true);
    const r = await ecrireAdmin("offre.enregistrer", { nouvelle, offre: { ...b, ordre: Number(b.ordre) } });
    setEnCours(false);
    afficherMessage(r.ok ? { ok: true, texte: nouvelle ? "Formule créée" : "Formule enregistrée" } : { ok: false, texte: r.error });
    if (r.ok) {
      router.refresh();
      onFini?.();
    }
  }

  async function supprimer() {
    if (!window.confirm(`Supprimer la formule « ${b.nom} » ?`)) return;
    const r = await ecrireAdmin("offre.supprimer", { code: b.code });
    afficherMessage(r.ok ? { ok: true, texte: "Formule supprimée" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-encre">{nouvelle ? "Nouvelle formule" : b.nom || b.code}</h2>
        {!nouvelle && (
          <span className="text-xs text-texte-secondaire">
            {nb === 0 ? "Aucun compte" : `${nb} compte${nb > 1 ? "s" : ""} (${utilisation?.XOF ?? 0} en F CFA, ${utilisation?.EUR ?? 0} en euros)`}
          </span>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-texte-secondaire">
          Code {nouvelle ? "" : "(fixe)"}
          <input value={b.code} onChange={maj("code")} disabled={!nouvelle} className={`${champ} mt-1 disabled:opacity-60`} placeholder="Essentiel" />
        </label>
        <label className="text-xs text-texte-secondaire">
          Nom affiché
          <input value={b.nom} onChange={maj("nom")} className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Famille
          <select value={b.famille} onChange={maj("famille")} className={`${champ} mt-1`}>
            {(Object.keys(LIBELLE_FAMILLE) as FamilleOffre[]).map((f) => (
              <option key={f} value={f}>
                {LIBELLE_FAMILLE[f]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block text-xs text-texte-secondaire">
        Description (inclus, limites)
        <input value={b.description} onChange={maj("description")} maxLength={300} className={`${champ} mt-1`} />
      </label>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-xs text-texte-secondaire">
          Par mois, F CFA HT
          <input value={b.prix_mensuel_xof} onChange={maj("prix_mensuel_xof")} inputMode="decimal" className={`${champ} mt-1`} placeholder="Non proposé" />
        </label>
        <label className="text-xs text-texte-secondaire">
          Par mois, € HT
          <input value={b.prix_mensuel_eur} onChange={maj("prix_mensuel_eur")} inputMode="decimal" className={`${champ} mt-1`} placeholder="Non proposé" />
        </label>
        <label className="text-xs text-texte-secondaire">
          Par commande, F CFA HT
          <input value={b.prix_commande_xof} onChange={maj("prix_commande_xof")} inputMode="decimal" disabled={b.famille !== "restaurant"} className={`${champ} mt-1 disabled:opacity-60`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Par commande, € HT
          <input value={b.prix_commande_eur} onChange={maj("prix_commande_eur")} inputMode="decimal" disabled={b.famille !== "restaurant"} className={`${champ} mt-1 disabled:opacity-60`} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-texte-secondaire">
          Ordre
          <input value={b.ordre} onChange={maj("ordre")} inputMode="numeric" className={`${champ} mt-1 w-24`} />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm text-encre">
          <input type="checkbox" checked={b.actif} onChange={(e) => setB({ ...b, actif: e.target.checked })} />
          Proposée aux nouveaux clients
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={enregistrer} disabled={enCours} className="rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50">
          {enCours ? "Enregistrement…" : nouvelle ? "Créer la formule" : "Enregistrer"}
        </button>
        {nouvelle ? (
          <button type="button" onClick={onFini} className="rounded-lg border border-bordure px-4 py-2 text-sm text-encre hover:bg-bordure/60">
            Annuler
          </button>
        ) : (
          nb === 0 && (
            <button type="button" onClick={supprimer} className="rounded-lg border border-bordure px-4 py-2 text-sm text-erreur hover:bg-bordure/60">
              Supprimer
            </button>
          )
        )}
      </div>
    </section>
  );
}

export function EditeurOffres({ offres, utilisations }: { offres: Offre[]; utilisations: Record<string, { XOF: number; EUR: number }> }) {
  const [ajout, setAjout] = useState(false);
  return (
    <div className="space-y-4">
      {offres.map((o) => (
        <FicheOffre key={o.code} initial={versBrouillon(o)} nouvelle={false} utilisation={utilisations[o.code]} />
      ))}
      {ajout ? (
        <FicheOffre initial={VIDE} nouvelle onFini={() => setAjout(false)} />
      ) : (
        <button type="button" onClick={() => setAjout(true)} className="rounded-lg border border-dashed border-bordure px-4 py-3 text-sm font-medium text-encre hover:bg-bordure/60">
          + Ajouter une formule
        </button>
      )}
    </div>
  );
}
