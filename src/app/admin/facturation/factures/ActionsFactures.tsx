"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { afficherMessage } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";

const champ = "rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";
const secondaire = "rounded-lg border border-bordure px-3 py-1.5 text-sm text-encre hover:bg-bordure/60 disabled:opacity-50";

export function ParametresFactures({ initial }: { initial: { generation_auto: boolean; relances_actives: boolean; delai_paiement_jours: number } }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [enCours, setEnCours] = useState(false);
  const [generation, setGeneration] = useState(false);

  async function enregistrer() {
    if (p.relances_actives && !initial.relances_actives && !window.confirm("Activer les relances et la restriction progressive ? Les comptes en retard verront le bandeau, puis les blocages (J+15, J+30).")) return;
    setEnCours(true);
    const r = await ecrireAdmin("factures.parametres", { generationAuto: p.generation_auto, relancesActives: p.relances_actives, delaiPaiementJours: p.delai_paiement_jours });
    setEnCours(false);
    afficherMessage(r.ok ? { ok: true, texte: "Réglages enregistrés" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  async function generer() {
    setGeneration(true);
    const r = await ecrireAdmin<{ brouillons: number; emises: number; relances: number }>("factures.generer", {});
    setGeneration(false);
    afficherMessage(r.ok ? { ok: true, texte: `Passage terminé : ${r.data.brouillons} brouillon(s), ${r.data.emises} émise(s), ${r.data.relances} relance(s)` } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Réglages</h2>
      <label className="flex items-start gap-2 text-sm text-encre">
        <input type="checkbox" className="mt-1" checked={p.generation_auto} onChange={(e) => setP({ ...p, generation_auto: e.target.checked })} />
        <span>Préparer la facture de chaque compte le 1er du mois (brouillon, ou émise si tout est rempli et la facturation du compte activée)</span>
      </label>
      <label className="flex items-start gap-2 text-sm text-encre">
        <input type="checkbox" className="mt-1" checked={p.relances_actives} onChange={(e) => setP({ ...p, relances_actives: e.target.checked })} />
        <span>
          Relances et restriction progressive : rappels J+3 et J+7, bandeau J+10, campagnes et publications suspendues J+15, prise de commande suspendue J+30 (alerte pour vous à J+27). <strong>Désactivé tant que le paiement en ligne n&apos;existe pas.</strong>
        </span>
      </label>
      <label className="flex flex-wrap items-center gap-2 text-sm text-encre">
        Délai de paiement après émission
        <input type="number" min={0} max={60} value={p.delai_paiement_jours} onChange={(e) => setP({ ...p, delai_paiement_jours: Number(e.target.value) })} className={`${champ} w-20`} />
        jours (0 = échéance le 1er)
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={enregistrer} disabled={enCours} className="rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50">
          {enCours ? "Enregistrement…" : "Enregistrer"}
        </button>
        <button type="button" onClick={generer} disabled={generation} className={secondaire}>
          {generation ? "Passage en cours…" : "Lancer le passage maintenant"}
        </button>
      </div>
    </section>
  );
}

export function ActionsFacture(props: {
  id: string;
  type: "facture" | "avoir";
  statut: string;
  aAvoir: boolean;
  suspensionSuspendue: boolean;
  retard: number | null;
  gestionnaireId: string;
  periode: string;
}) {
  const router = useRouter();
  const [enCours, setEnCours] = useState<string | null>(null);

  async function agir(action: string, payload: Record<string, unknown>, succes: string, confirmation?: string) {
    if (confirmation && !window.confirm(confirmation)) return;
    setEnCours(action);
    const r = await ecrireAdmin<{ numero?: string }>(action, payload);
    setEnCours(null);
    afficherMessage(r.ok ? { ok: true, texte: r.data?.numero ? `${succes} : ${r.data.numero}` : succes } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  function avoir() {
    const motif = window.prompt("Motif de l'avoir (imprimé sur l'avoir) :");
    if (!motif?.trim()) return;
    void agir("facture.avoir", { id: props.id, motif }, "Avoir émis");
  }

  const { statut, type } = props;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <a href={`/api/abonnements/factures/${props.id}/pdf`} target="_blank" rel="noopener noreferrer" className={secondaire}>
        {statut === "brouillon" ? "Aperçu PDF" : "PDF"}
      </a>
      {statut === "brouillon" && (
        <>
          <button type="button" disabled={!!enCours} onClick={() => agir("facture.recalculer", { id: props.id }, "Brouillon recalculé")} className={secondaire}>
            Recalculer
          </button>
          <button
            type="button"
            disabled={!!enCours}
            onClick={() => agir("facture.emettre", { id: props.id }, "Facture émise", "Émettre cette facture ? Elle recevra un numéro définitif et ne pourra plus être modifiée (avoir seulement).")}
            className={secondaire}
          >
            Émettre
          </button>
          <button type="button" disabled={!!enCours} onClick={() => agir("facture.supprimerBrouillon", { id: props.id }, "Brouillon supprimé", "Supprimer ce brouillon ?")} className={`${secondaire} text-erreur`}>
            Supprimer
          </button>
        </>
      )}
      {type === "facture" && statut === "emise" && (
        <button type="button" disabled={!!enCours} onClick={() => agir("facture.payee", { id: props.id }, "Facture marquée payée")} className={secondaire}>
          Marquer payée
        </button>
      )}
      {type === "facture" && statut === "payee" && (
        <button type="button" disabled={!!enCours} onClick={() => agir("facture.nonPayee", { id: props.id }, "Paiement retiré", "Retirer le paiement de cette facture ?")} className={secondaire}>
          Annuler le paiement
        </button>
      )}
      {type === "facture" && statut === "emise" &&
        (props.suspensionSuspendue ? (
          <button type="button" disabled={!!enCours} onClick={() => agir("facture.retablirSuspension", { id: props.id }, "Suspension rétablie")} className={secondaire}>
            Rétablir la suspension
          </button>
        ) : (
          <button type="button" disabled={!!enCours} onClick={() => agir("facture.suspendreSuspension", { id: props.id }, "Suspension suspendue : la prise de commande ne sera pas coupée")} className={secondaire}>
            Suspendre la suspension
          </button>
        ))}
      {type === "facture" && ["emise", "payee"].includes(statut) && !props.aAvoir && (
        <button type="button" disabled={!!enCours} onClick={avoir} className={secondaire}>
          Faire un avoir
        </button>
      )}
      {type === "facture" && statut === "annulee" && (
        <button type="button" disabled={!!enCours} onClick={() => agir("facture.brouillon", { gestionnaireId: props.gestionnaireId, periode: props.periode }, "Nouveau brouillon préparé")} className={secondaire}>
          Nouvelle facture du mois
        </button>
      )}
    </div>
  );
}
