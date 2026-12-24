"use client";

import { useState } from "react";
import { afficherMessage, demasquerElement, masquerElement, secoursAdmin, supprimerAvecAnnulation, useElementsMasques } from "@/components/ui";
import { useRouter } from "next/navigation";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import { libelleCredits } from "@/lib/credits/credits-commun";

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";
const bouton = "rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50";


export function ReglagesCredits({ mode, seuilDefaut }: { mode: "mesure" | "actif"; seuilDefaut: number }) {
  const router = useRouter();
  const [seuil, setSeuil] = useState(String(seuilDefaut));
  const setMessage = afficherMessage;

  async function changerMode(nouveau: "mesure" | "actif") {
    if (nouveau === "actif" && !window.confirm("Passer en mode actif ? Les envois payants seront refusés aux comptes dont le solde ne suffit pas.")) return;
    const r = await ecrireAdmin("credits.setMode", { mode: nouveau });
    setMessage(r.ok ? { ok: true, texte: "Mode des crédits enregistré" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  async function enregistrerSeuil() {
    const r = await ecrireAdmin("credits.setSeuilDefaut", { seuil: Number(seuil) });
    setMessage(r.ok ? { ok: true, texte: "Seuil d'alerte enregistré" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Mode global</h2>
      <div className="flex flex-col gap-2 sm:flex-row">
        {(["mesure", "actif"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => changerMode(m)}
            className={`rounded-lg border px-4 py-2 text-left text-sm ${mode === m ? "border-encre bg-encre text-white" : "border-bordure text-encre hover:bg-bordure/60"}`}
          >
            <span className="font-medium">{m === "mesure" ? "Mesure seulement" : "Actif"}</span>
            <span className="block text-xs opacity-80">
              {m === "mesure" ? "Débits enregistrés, jamais de blocage." : "Refus propre si le solde ne suffit pas."}
            </span>
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="text-xs text-texte-secondaire">
          Seuil d&apos;alerte par défaut (crédits)
          <input value={seuil} onChange={(e) => setSeuil(e.target.value)} inputMode="decimal" className={`${champ} mt-1 w-40`} />
        </label>
        <button type="button" onClick={enregistrerSeuil} className="rounded-lg border border-bordure px-3 py-2 text-sm text-encre hover:bg-bordure/60">
          Enregistrer
        </button>
      </div>
    </section>
  );
}

export type TarifVue = {
  id: string;
  action: string;
  categorie: string | null;
  pays: string;
  credits: number;
  cout: number | null;
  devise: string;
  libelle: string | null;
  actif: boolean;
};

function LigneTarif({ tarif, onFini }: { tarif: TarifVue | null; onFini?: () => void }) {
  const router = useRouter();
  const [v, setV] = useState({
    tarifAction: tarif?.action ?? "message_modele",
    categorie: tarif?.categorie ?? "",
    pays: tarif?.pays ?? "",
    credits: tarif ? String(tarif.credits) : "",
    cout: tarif?.cout === null || tarif?.cout === undefined ? "" : String(tarif.cout),
    libelle: tarif?.libelle ?? "",
    actif: tarif?.actif ?? true,
  });
  const setMessage = afficherMessage;
  const set = (k: keyof typeof v, val: string | boolean) => setV((x) => ({ ...x, [k]: val }));

  async function enregistrer() {
    const r = await ecrireAdmin("tarif.enregistrer", { id: tarif?.id, ...v, credits: Number(v.credits), cout: v.cout === "" ? null : Number(v.cout) });
    setMessage(r.ok ? { ok: true, texte: tarif ? "Tarif enregistré" : "Tarif ajouté" } : { ok: false, texte: r.error });
    if (r.ok) {
      router.refresh();
      onFini?.();
    }
  }

  // Tarif retiré tout de suite, supprimé au bout de 6 s sauf « Annuler ».
  function supprimer() {
    if (!tarif) return;
    supprimerAvecAnnulation({
      message: `Tarif « ${tarif.action} » supprimé`,
      masquer: () => masquerElement(tarif.id),
      restaurer: () => demasquerElement(tarif.id),
      executer: () => ecrireAdmin("tarif.supprimer", { id: tarif.id }),
      envoiDeSecours: secoursAdmin("tarif.supprimer", { id: tarif.id }),
      apres: () => {
        router.refresh();
        setTimeout(() => demasquerElement(tarif.id), 1500);
      },
    });
  }

  return (
    <div className="grid grid-cols-2 gap-2 border-b border-bordure py-3 sm:grid-cols-8 sm:items-end">
      <input aria-label="Action" value={v.tarifAction} onChange={(e) => set("tarifAction", e.target.value)} className={`${champ} sm:col-span-2`} />
      <input aria-label="Catégorie" value={v.categorie} onChange={(e) => set("categorie", e.target.value)} placeholder="catégorie" className={champ} />
      <input aria-label="Pays" value={v.pays} onChange={(e) => set("pays", e.target.value)} placeholder="SN, FR ou *" className={champ} />
      <input aria-label="Crédits" value={v.credits} onChange={(e) => set("credits", e.target.value)} placeholder="crédits" inputMode="decimal" className={champ} />
      <input aria-label="Coût fournisseur (USD)" value={v.cout} onChange={(e) => set("cout", e.target.value)} placeholder="coût USD" inputMode="decimal" className={champ} />
      <label className="flex items-center gap-1 text-xs text-encre">
        <input type="checkbox" checked={v.actif} onChange={(e) => set("actif", e.target.checked)} /> Actif
      </label>
      <div className="flex gap-1">
        <button type="button" onClick={enregistrer} className="rounded-lg border border-bordure px-2 py-1.5 text-xs text-encre hover:bg-bordure/60">
          {tarif ? "Enregistrer" : "Ajouter"}
        </button>
        {tarif && (
          <button type="button" onClick={supprimer} className="rounded-lg px-2 py-1.5 text-xs text-erreur hover:bg-erreur-pastel">
            Suppr.
          </button>
        )}
      </div>
      <input aria-label="Libellé" value={v.libelle} onChange={(e) => set("libelle", e.target.value)} placeholder="libellé" className={`${champ} col-span-2 sm:col-span-8`} />
      <div className="col-span-2 sm:col-span-8">
      </div>
    </div>
  );
}

export function TableTarifs({ tarifs: tousTarifs }: { tarifs: TarifVue[] }) {
  const [ajout, setAjout] = useState(false);
  const masques = useElementsMasques();
  const tarifs = tousTarifs.filter((t) => !masques.has(t.id));
  return (
    <section className="rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Coûts en crédits</h2>
      <p className="mb-2 text-xs text-texte-secondaire">
        Par action (message_modele pour l&apos;instant), catégorie et pays du destinataire (« * » pour les autres pays). Aucune valeur n&apos;est
        figée dans le code.
      </p>
      <div className="hidden grid-cols-8 gap-2 text-xs text-texte-secondaire sm:grid">
        <span className="col-span-2">Action</span>
        <span>Catégorie</span>
        <span>Pays</span>
        <span>Crédits</span>
        <span>Coût USD</span>
      </div>
      {tarifs.map((t) => (
        <LigneTarif key={t.id} tarif={t} />
      ))}
      {ajout ? (
        <LigneTarif tarif={null} onFini={() => setAjout(false)} />
      ) : (
        <button type="button" onClick={() => setAjout(true)} className="mt-3 rounded-lg border border-bordure px-3 py-1.5 text-sm text-encre hover:bg-bordure/60">
          + Nouveau tarif
        </button>
      )}
    </section>
  );
}

export function AjoutManuel({ comptes }: { comptes: { id: string; nom: string; solde: number }[] }) {
  const router = useRouter();
  const [compte, setCompte] = useState("");
  const [montant, setMontant] = useState("");
  const [motif, setMotif] = useState("");
  const [chargement, setChargement] = useState(false);
  const setMessage = afficherMessage;
  const choisi = comptes.find((c) => c.id === compte);

  async function valider() {
    setChargement(true);
    const r = await ecrireAdmin<{ solde: number }>("credits.crediter", { gestionnaireId: compte, montant: Number(montant), motif });
    setChargement(false);
    if (!r.ok) {
      setMessage({ ok: false, texte: r.error });
      return;
    }
    setMessage({ ok: true, texte: `Nouveau solde : ${libelleCredits(r.data.solde)}.` });
    setMontant("");
    setMotif("");
    router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Ajout ou retrait manuel</h2>
      <div className="grid gap-2 sm:grid-cols-3">
        <select value={compte} onChange={(e) => setCompte(e.target.value)} className={champ}>
          <option value="">Choisir un compte</option>
          {comptes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nom} ({libelleCredits(c.solde)})
            </option>
          ))}
        </select>
        <input value={montant} onChange={(e) => setMontant(e.target.value)} placeholder="Crédits (négatif pour retirer)" inputMode="decimal" className={champ} />
        <input value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif (obligatoire)" maxLength={200} className={champ} />
      </div>
      {choisi && <p className="text-xs text-texte-secondaire">Solde actuel de {choisi.nom} : {libelleCredits(choisi.solde)}</p>}
      <button type="button" onClick={valider} disabled={chargement || !compte || !montant || motif.trim().length < 3} className={bouton}>
        Valider
      </button>
    </section>
  );
}
