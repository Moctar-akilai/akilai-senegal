"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { afficherMessage } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import type { BilanPurgeDemo } from "@/lib/restaurant/demo";
import type { ReglagesDemo } from "@/lib/restaurant/demo-commun";

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";
const bouton = "inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-medium disabled:opacity-50";

type Etab = { id: string; nom: string; compte: string; demonstration: boolean; commandesActives: boolean };

export function EtablissementsDemo({ etablissements }: { etablissements: Etab[] }) {
  const router = useRouter();
  const [enCours, setEnCours] = useState<string | null>(null);

  async function basculer(e: Etab) {
    if (!e.demonstration && !window.confirm(`Mettre « ${e.nom} » en démonstration ? Ses commandes seront acceptées automatiquement et ses étapes simulées, sans caisse, sans livreur et sans paiement réel.`)) return;
    setEnCours(e.id);
    const r = await ecrireAdmin("demo.etablissement", { etablissementId: e.id, actif: !e.demonstration });
    setEnCours(null);
    afficherMessage(r.ok ? { ok: true, texte: !e.demonstration ? "Démonstration activée" : "Démonstration désactivée" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Établissements de démonstration</h2>
      <p className="text-sm text-texte-secondaire">Désactivé par défaut. Visiteurs vouvoyés et prévenus dès leur premier message (« aucun repas livré, aucun montant débité »).</p>
      <ul className="divide-y divide-bordure">
        {etablissements.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-encre">{e.nom}</p>
              <p className="text-xs text-texte-secondaire">
                {e.compte}
                {e.commandesActives ? "" : " · prise de commande désactivée"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => basculer(e)}
              disabled={enCours === e.id}
              aria-pressed={e.demonstration}
              className={`${bouton} ${e.demonstration ? "bg-succes-pastel text-succes-pastel-texte" : "border border-bordure text-encre hover:bg-brume"}`}
            >
              {e.demonstration ? "En démonstration · désactiver" : "Activer la démonstration"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReglagesDemoFormulaire({ reglages, estimation }: { reglages: ReglagesDemo; estimation: { parMessageEur: number; jourEur: number; moisEur: number } }) {
  const router = useRouter();
  const [v, setV] = useState({
    commandes_par_numero: String(reglages.commandes_par_numero),
    messages_par_numero: String(reglages.messages_par_numero),
    messages_par_jour: String(reglages.messages_par_jour),
    commandes_par_jour: String(reglages.commandes_par_jour),
    conservation_jours: String(reglages.conservation_jours),
  });
  const [purge, setPurge] = useState(reglages.purge_active);
  const [enCours, setEnCours] = useState(false);
  const maj = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  async function enregistrer() {
    setEnCours(true);
    const r = await ecrireAdmin("demo.reglages", { reglages: { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)])), purge_active: purge } });
    setEnCours(false);
    afficherMessage(r.ok ? { ok: true, texte: "Réglages enregistrés" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  const libelles: [keyof typeof v, string][] = [
    ["commandes_par_numero", "Commandes par numéro et par jour"],
    ["messages_par_numero", "Messages reçus par numéro et par jour"],
    ["messages_par_jour", "Plafond global : messages reçus par jour"],
    ["commandes_par_jour", "Plafond global : commandes par jour"],
    ["conservation_jours", "Conservation des données (jours)"],
  ];
  const euros = (x: number) => x.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });

  return (
    <section className="space-y-4 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Limites</h2>
      <p className="text-sm text-texte-secondaire">
        Seuls les messages reçus des visiteurs comptent (heure de Paris). Au-delà, le visiteur reçoit une fois « Vous avez atteint la limite de la démonstration pour aujourd&apos;hui… », puis plus de réponse ; le suivi d&apos;une commande en cours continue. Les numéros de votre équipe ne sont jamais limités. Alerte aux administrateurs à 80 % puis à 100 % du plafond global.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {libelles.map(([k, l]) => (
          <label key={k} className="text-xs text-texte-secondaire">
            {l}
            <input value={v[k]} onChange={maj(k)} inputMode="numeric" className={`${champ} mt-1`} />
          </label>
        ))}
      </div>
      <p className="rounded-lg bg-brume p-3 text-xs text-texte-secondaire">
        Estimation au plafond global : environ {euros(estimation.parMessageEur)} par message reçu (Twilio entrant, réponses, IA), soit {euros(estimation.jourEur)} par jour et {euros(estimation.moisEur)} par mois si le plafond était atteint tous les jours.
      </p>
      <label className="flex items-start gap-2 text-sm text-encre">
        <input type="checkbox" checked={purge} onChange={(e) => setPurge(e.target.checked)} className="mt-1" />
        <span>
          Suppression automatique active
          <span className="block text-xs text-texte-secondaire">Décochée : la tâche quotidienne fait seulement une exécution à blanc (rien n&apos;est supprimé).</span>
        </span>
      </label>
      <button type="button" onClick={enregistrer} disabled={enCours} className={`${bouton} bg-encre text-white hover:bg-encre-survol`}>
        {enCours ? "Enregistrement…" : "Enregistrer"}
      </button>
    </section>
  );
}

type Purge = { a_blanc: boolean; avant: string; bilan: Record<string, unknown>; erreur: string | null; created_at: string };

export function PurgeDemo({ purgeActive, conservation, historique, etablissements }: { purgeActive: boolean; conservation: number; historique: Purge[]; etablissements: { id: string; nom: string; demonstration: boolean }[] }) {
  const actifs = etablissements.filter((e) => e.demonstration);
  const [choix, setChoix] = useState<string[]>(actifs.map((e) => e.id));
  const [bilan, setBilan] = useState<BilanPurgeDemo | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function aBlanc() {
    setEnCours(true);
    const r = await ecrireAdmin<BilanPurgeDemo>("demo.purgeABlanc", { etablissements: actifs.length ? [] : choix });
    setEnCours(false);
    if (r.ok) setBilan(r.data);
    else afficherMessage({ ok: false, texte: r.error });
  }

  const lignes = (b: Record<string, unknown>) =>
    [
      ["Conversations", b.conversations],
      ["Messages", b.messages],
      ["Contacts", b.contacts],
      ["Commandes", b.commandes],
      ["Paniers", b.paniers],
      ["Fichiers (Storage)", b.fichiers],
      ["Événements de webhook", b.evenements],
    ] as [string, unknown][];

  return (
    <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="text-base font-semibold text-encre">Suppression des données des visiteurs</h2>
      <p className="text-sm text-texte-secondaire">
        Chaque nuit : conversations du numéro de démonstration sans message depuis {conservation} jours, leurs messages et fichiers (supprimés par l&apos;API Storage), commandes et paniers de démonstration, contacts absents ailleurs. Jamais les numéros de l&apos;équipe, une conversation portant une commande d&apos;un établissement normal, ni un contact présent ailleurs. {purgeActive ? "Suppression active." : "Actuellement à blanc."}
      </p>
      {!actifs.length && (
        <fieldset className="space-y-1">
          <legend className="text-xs text-texte-secondaire">Aucun établissement en démonstration : exécution à blanc comme si ceux-ci l&apos;étaient.</legend>
          {etablissements.map((e) => (
            <label key={e.id} className="flex items-center gap-2 text-sm text-encre">
              <input type="checkbox" checked={choix.includes(e.id)} onChange={(x) => setChoix(x.target.checked ? [...choix, e.id] : choix.filter((i) => i !== e.id))} />
              {e.nom}
            </label>
          ))}
        </fieldset>
      )}
      <button type="button" onClick={aBlanc} disabled={enCours || (!actifs.length && !choix.length)} className={`${bouton} border border-bordure text-encre hover:bg-brume`}>
        {enCours ? "Calcul…" : "Exécution à blanc"}
      </button>
      {bilan && (
        <div className="rounded-lg bg-brume p-3 text-sm">
          <p className="font-medium text-encre">Serait supprimé (données d&apos;avant le {new Date(bilan.avant).toLocaleString("fr-FR")}) :</p>
          <ul className="mt-1 grid gap-1 sm:grid-cols-2">
            {lignes(bilan as unknown as Record<string, unknown>).map(([l, n]) => (
              <li key={l} className="text-texte-secondaire">
                {l} : <span className="font-medium text-encre">{String(n)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {historique.length > 0 && (
        <div>
          <p className="text-xs font-medium text-texte-secondaire">Derniers passages</p>
          <ul className="mt-1 space-y-1 text-xs text-texte-secondaire">
            {historique.map((h) => (
              <li key={h.created_at}>
                {new Date(h.created_at).toLocaleString("fr-FR")} · {h.a_blanc ? "à blanc" : "supprimé"} · {h.erreur ? `erreur ${h.erreur}` : `${String(h.bilan.conversations ?? 0)} conversations, ${String(h.bilan.contacts ?? 0)} contacts, ${String(h.bilan.fichiers ?? 0)} fichiers`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
