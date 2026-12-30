"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { afficherMessage } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import type { Emetteur, RegleTva } from "@/lib/abonnements/fiscalite-commun";

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";
const bouton = "rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50";
const VIDE: Emetteur = { raison_sociale: "", forme_juridique: "", adresse: "", pays: "SN", identifiants: [], email: "", telephone: "", conditions_paiement: "", mentions_pied: "" };

export function FormulaireEmetteur({ initial }: { initial: Emetteur | null }) {
  const router = useRouter();
  const [e, setE] = useState<Emetteur>(initial ?? VIDE);
  const [enCours, setEnCours] = useState(false);
  const maj = (k: keyof Emetteur) => (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setE({ ...e, [k]: ev.target.value });

  async function enregistrer() {
    setEnCours(true);
    const r = await ecrireAdmin("fiscalite.emetteur", { emetteur: e });
    setEnCours(false);
    afficherMessage(r.ok ? { ok: true, texte: "Émetteur enregistré" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Émetteur des factures</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-texte-secondaire">
          Raison sociale
          <input value={e.raison_sociale} onChange={maj("raison_sociale")} className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Forme juridique
          <input value={e.forme_juridique} onChange={maj("forme_juridique")} className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Pays (code)
          <input value={e.pays} onChange={maj("pays")} maxLength={2} className={`${champ} mt-1 uppercase`} />
        </label>
      </div>
      <label className="block text-xs text-texte-secondaire">
        Adresse du siège
        <input value={e.adresse} onChange={maj("adresse")} className={`${champ} mt-1`} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-texte-secondaire">
          E-mail de facturation
          <input value={e.email} onChange={maj("email")} type="email" className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Téléphone
          <input value={e.telephone} onChange={maj("telephone")} className={`${champ} mt-1`} />
        </label>
      </div>
      <div className="space-y-2">
        <p className="text-xs text-texte-secondaire">Identifiants légaux (NINEA, RCCM…)</p>
        {e.identifiants.map((id, i) => (
          <div key={i} className="grid grid-cols-[1fr_2fr_auto] gap-2">
            <input aria-label="Libellé" value={id.libelle} onChange={(ev) => setE({ ...e, identifiants: e.identifiants.map((x, j) => (j === i ? { ...x, libelle: ev.target.value } : x)) })} className={champ} placeholder="NINEA" />
            <input aria-label="Valeur" value={id.valeur} onChange={(ev) => setE({ ...e, identifiants: e.identifiants.map((x, j) => (j === i ? { ...x, valeur: ev.target.value } : x)) })} className={champ} />
            <button type="button" aria-label={`Retirer ${id.libelle}`} onClick={() => setE({ ...e, identifiants: e.identifiants.filter((_, j) => j !== i) })} className="rounded-lg border border-bordure px-3 py-2 text-sm text-encre hover:bg-bordure/60">
              ×
            </button>
          </div>
        ))}
        {e.identifiants.length < 10 && (
          <button type="button" onClick={() => setE({ ...e, identifiants: [...e.identifiants, { libelle: "", valeur: "" }] })} className="text-sm font-medium text-bleu-texte">
            + Ajouter un identifiant
          </button>
        )}
      </div>
      <label className="block text-xs text-texte-secondaire">
        Conditions de paiement
        <textarea value={e.conditions_paiement} onChange={maj("conditions_paiement")} rows={2} maxLength={500} className={`${champ} mt-1`} />
      </label>
      <label className="block text-xs text-texte-secondaire">
        Mentions en bas de facture
        <textarea value={e.mentions_pied} onChange={maj("mentions_pied")} rows={3} maxLength={1000} className={`${champ} mt-1`} />
      </label>
      <button type="button" onClick={enregistrer} disabled={enCours} className={bouton}>
        {enCours ? "Enregistrement…" : "Enregistrer"}
      </button>
    </section>
  );
}

type Brouillon = { pays: string; type_client: string; libelle: string; taux: string; autoliquidation: boolean; exige_numero_tva: boolean; mention: string; actif: boolean };
const versBrouillon = (r?: RegleTva): Brouillon =>
  r
    ? { pays: r.pays, type_client: r.type_client, libelle: r.libelle, taux: String(r.taux).replace(".", ","), autoliquidation: r.autoliquidation, exige_numero_tva: r.exige_numero_tva, mention: r.mention, actif: r.actif }
    : { pays: "", type_client: "professionnel", libelle: "", taux: "", autoliquidation: false, exige_numero_tva: false, mention: "", actif: true };

function FicheRegle({ regle, onFini }: { regle?: RegleTva; onFini?: () => void }) {
  const router = useRouter();
  const [b, setB] = useState(versBrouillon(regle));
  const [enCours, setEnCours] = useState(false);
  const maj = (k: keyof Brouillon) => (ev: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setB({ ...b, [k]: ev.target.value });

  async function enregistrer() {
    setEnCours(true);
    const r = await ecrireAdmin("fiscalite.regle", { id: regle?.id ?? null, regle: b });
    setEnCours(false);
    afficherMessage(r.ok ? { ok: true, texte: "Règle enregistrée" } : { ok: false, texte: r.error });
    if (r.ok) {
      router.refresh();
      onFini?.();
    }
  }
  async function supprimer() {
    if (!regle?.id || !window.confirm(`Supprimer la règle « ${regle.libelle} » ?`)) return;
    const r = await ecrireAdmin("fiscalite.supprimerRegle", { id: regle.id });
    afficherMessage(r.ok ? { ok: true, texte: "Règle supprimée" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <div className="space-y-3 rounded-lg border border-bordure p-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-xs text-texte-secondaire">
          Pays (code, UE ou *)
          <input value={b.pays} onChange={maj("pays")} maxLength={2} className={`${champ} mt-1 uppercase`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Type de client
          <select value={b.type_client} onChange={maj("type_client")} className={`${champ} mt-1`}>
            <option value="professionnel">Professionnel</option>
            <option value="particulier">Particulier</option>
            <option value="*">Tous</option>
          </select>
        </label>
        <label className="text-xs text-texte-secondaire">
          Libellé (sur la facture)
          <input value={b.libelle} onChange={maj("libelle")} maxLength={60} className={`${champ} mt-1`} />
        </label>
        <label className="text-xs text-texte-secondaire">
          Taux (%)
          <input value={b.taux} onChange={maj("taux")} inputMode="decimal" className={`${champ} mt-1`} />
        </label>
      </div>
      <label className="block text-xs text-texte-secondaire">
        Mention imprimée (ex. autoliquidation)
        <input value={b.mention} onChange={maj("mention")} maxLength={500} className={`${champ} mt-1`} />
      </label>
      <div className="flex flex-wrap gap-4 text-sm text-encre">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={b.autoliquidation} onChange={(ev) => setB({ ...b, autoliquidation: ev.target.checked })} />
          Autoliquidation
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={b.exige_numero_tva} onChange={(ev) => setB({ ...b, exige_numero_tva: ev.target.checked })} />
          Exige le numéro de TVA du client
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={b.actif} onChange={(ev) => setB({ ...b, actif: ev.target.checked })} />
          Active
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={enregistrer} disabled={enCours} className={bouton}>
          {enCours ? "Enregistrement…" : regle ? "Enregistrer" : "Créer la règle"}
        </button>
        {regle ? (
          <button type="button" onClick={supprimer} className="rounded-lg border border-bordure px-4 py-2 text-sm text-erreur hover:bg-bordure/60">
            Supprimer
          </button>
        ) : (
          <button type="button" onClick={onFini} className="rounded-lg border border-bordure px-4 py-2 text-sm text-encre hover:bg-bordure/60">
            Annuler
          </button>
        )}
      </div>
    </div>
  );
}

export function ReglesTva({ regles }: { regles: RegleTva[] }) {
  const [ajout, setAjout] = useState(false);
  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Règles de TVA</h2>
      <p className="text-xs text-texte-secondaire">
        La règle la plus précise s&apos;applique : pays du client et type, puis pays et tous types, puis Union européenne (UE), puis tous pays (*). Une règle qui exige un numéro de TVA ne s&apos;applique qu&apos;aux clients qui en ont un.
      </p>
      {regles.length === 0 && !ajout && <p className="text-sm text-texte-secondaire">Aucune règle : aucune facture ne peut encore être émise.</p>}
      {regles.map((r) => (
        <FicheRegle key={r.id} regle={r} />
      ))}
      {ajout ? (
        <FicheRegle onFini={() => setAjout(false)} />
      ) : (
        <button type="button" onClick={() => setAjout(true)} className="rounded-lg border border-dashed border-bordure px-4 py-3 text-sm font-medium text-encre hover:bg-bordure/60">
          + Ajouter une règle
        </button>
      )}
    </section>
  );
}
