"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { variablesDuCorps } from "@/lib/whatsapp/modeles-commun";
import {
  CHAMPS_RAPPEL,
  CHOIX_DELAI,
  correspondanceRappelParDefaut,
  LIBELLE_CHAMP_RAPPEL,
  LIBELLE_STATUT_ENVOI_AUTO,
  valeurDuDelai,
  type ChampRappel,
  type CorrespondancesRappel,
  type DelaiRappel,
  type StatutEnvoiAuto,
} from "@/lib/automatiques/rappels-commun";

export type NumeroRappel = { id: string; numero: string | null; enLigne: boolean };
export type ModeleRappel = { id: string; numeroId: string; nom: string; corps: string; utilitaire: boolean; approuve: boolean };
export type ConfigRappelVue = {
  actif: boolean;
  channelAccountId: string | null;
  modeleId: string | null;
  delai: DelaiRappel;
  variables: CorrespondancesRappel;
} | null;
export type EnvoiRappelVue = { id: string; statut: StatutEnvoiAuto; prevuLe: string; motif: string | null; titre: string | null; contact: string | null };

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte";

export function RappelRendezVous({
  numeros,
  modeles,
  config,
  envois,
  fuseau,
  coutCredits,
}: {
  numeros: NumeroRappel[];
  modeles: ModeleRappel[];
  config: ConfigRappelVue;
  envois: EnvoiRappelVue[];
  fuseau: string;
  coutCredits: string | null;
}) {
  const router = useRouter();
  const [actif, setActif] = useState(config?.actif ?? false);
  const [numeroId, setNumeroId] = useState(config?.channelAccountId ?? numeros[0]?.id ?? "");
  const [modeleId, setModeleId] = useState(config?.modeleId ?? "");
  const [delai, setDelai] = useState(valeurDuDelai(config?.delai ?? { mode: "veille", heure: "18:00" }));
  const [variables, setVariables] = useState<CorrespondancesRappel>(config?.variables ?? {});
  const [chargement, setChargement] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);

  const modelesNumero = useMemo(() => modeles.filter((m) => m.numeroId === numeroId && m.utilitaire), [modeles, numeroId]);
  const modele = modelesNumero.find((m) => m.id === modeleId) ?? null;
  const noms = modele ? variablesDuCorps(modele.corps) : [];

  function correspondance(nom: string) {
    return variables[nom] ?? correspondanceRappelParDefaut(nom);
  }

  function majVariable(nom: string, patch: Partial<{ champ: ChampRappel; defaut: string; texte: string }>) {
    setVariables((v) => ({ ...v, [nom]: { ...correspondance(nom), ...patch } }));
  }

  async function enregistrer(nouvelActif = actif) {
    setChargement(true);
    setMessage(null);
    const choix = CHOIX_DELAI.find((c) => c.valeur === delai) ?? CHOIX_DELAI[0];
    const vars: CorrespondancesRappel = {};
    for (const n of noms) {
      const c = correspondance(n);
      vars[n] = c.champ === "texte" ? { champ: c.champ, defaut: c.texte ?? c.defaut, texte: c.texte ?? c.defaut } : c;
    }
    const r = await ecrireDashboard<{ actif: boolean }>("rappel.enregistrer", {
      actif: nouvelActif,
      channelAccountId: numeroId || null,
      modeleId: modeleId || null,
      delai: choix.delai,
      variables: vars,
    });
    setChargement(false);
    if (!r.ok) {
      setMessage({ ok: false, texte: r.error });
      return;
    }
    setActif(r.data.actif);
    setMessage({ ok: true, texte: r.data.actif ? "Rappels activés." : "Réglage enregistré (rappels désactivés)." });
    router.refresh();
  }

  if (numeros.length === 0) {
    return (
      <section className="rounded-lg border border-bordure bg-carte p-4 sm:p-6">
        <h2 className="text-base font-semibold text-encre">Rappel de rendez-vous sur WhatsApp</h2>
        <p className="mt-2 text-sm text-texte-secondaire">
          Connectez d&apos;abord un numéro WhatsApp dans{" "}
          <Link href="/dashboard/parametres" className="font-medium text-encre underline">
            Paramètres
          </Link>{" "}
          pour envoyer des rappels à vos clients.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-encre">Rappel de rendez-vous sur WhatsApp</h2>
          <p className="mt-1 max-w-2xl text-sm text-texte-secondaire">
            Un message automatique est envoyé une seule fois avant chaque rendez-vous pris par votre assistant ou ajouté ici avec un contact. Il est
            annulé si le rendez-vous est annulé, et recalculé s&apos;il est déplacé. Heures du fuseau de votre entreprise ({fuseau}).
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-medium ${actif ? "bg-succes-pastel text-succes-pastel-texte" : "bg-bordure text-texte-secondaire"}`}>
          {actif ? "Activé" : "Désactivé"}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Numéro d&apos;envoi</label>
          <select value={numeroId} onChange={(e) => { setNumeroId(e.target.value); setModeleId(""); }} className={champ}>
            {numeros.map((n) => (
              <option key={n.id} value={n.id}>
                {n.numero ?? "Numéro en cours de connexion"}
                {n.enLigne ? "" : " (hors ligne)"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Modèle (utilitaire)</label>
          <select value={modeleId} onChange={(e) => setModeleId(e.target.value)} className={champ}>
            <option value="">Choisir un modèle</option>
            {modelesNumero.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nom}
                {m.approuve ? "" : " (pas encore approuvé)"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Moment de l&apos;envoi</label>
          <select value={delai} onChange={(e) => setDelai(e.target.value)} className={champ}>
            {CHOIX_DELAI.map((c) => (
              <option key={c.valeur} value={c.valeur}>
                {c.libelle}
              </option>
            ))}
          </select>
        </div>
      </div>

      {modelesNumero.length === 0 && (
        <p className="text-sm text-texte-secondaire">
          Aucun modèle utilitaire pour ce numéro.{" "}
          <Link href="/dashboard/modeles" className="font-medium text-encre underline">
            Créez un modèle « Rappel de rendez-vous »
          </Link>{" "}
          et attendez l&apos;approbation de Meta.
        </p>
      )}

      {modele && (
        <div className="space-y-3 rounded-lg border border-bordure p-3">
          <p className="whitespace-pre-wrap text-sm text-encre">{modele.corps}</p>
          {noms.map((n) => {
            const c = correspondance(n);
            return (
              <div key={n} className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-texte-secondaire">{`{{${n}}}`}</label>
                  <select value={c.champ} onChange={(e) => majVariable(n, { champ: e.target.value as ChampRappel })} className={champ}>
                    {CHAMPS_RAPPEL.map((ch) => (
                      <option key={ch} value={ch}>
                        {LIBELLE_CHAMP_RAPPEL[ch]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-texte-secondaire">
                    {c.champ === "texte" ? "Texte" : "Valeur si vide"}
                  </label>
                  <input
                    value={c.champ === "texte" ? (c.texte ?? "") : c.defaut}
                    onChange={(e) => majVariable(n, c.champ === "texte" ? { texte: e.target.value, defaut: e.target.value } : { defaut: e.target.value })}
                    className={champ}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {coutCredits && <p className="text-xs text-texte-secondaire">Coût d&apos;un rappel : {coutCredits}.</p>}
      {message && <p className={`text-sm ${message.ok ? "text-succes" : "text-erreur"}`}>{message.texte}</p>}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={chargement}
          onClick={() => enregistrer(true)}
          className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
        >
          {actif ? "Enregistrer" : "Activer les rappels"}
        </button>
        {actif && (
          <button
            type="button"
            disabled={chargement}
            onClick={() => enregistrer(false)}
            className="rounded-lg border border-bordure px-4 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50"
          >
            Désactiver
          </button>
        )}
      </div>

      {envois.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-encre">Derniers rappels</h3>
          <ul className="divide-y divide-bordure rounded-lg border border-bordure">
            {envois.map((e) => (
              <li key={e.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-encre">
                    {e.contact ?? "Contact"} · {e.titre ?? "Rendez-vous"}
                  </p>
                  <p className="text-xs text-texte-secondaire">
                    {new Intl.DateTimeFormat("fr-FR", { timeZone: fuseau, dateStyle: "medium", timeStyle: "short" }).format(new Date(e.prevuLe))}
                    {e.motif ? ` · ${e.motif}` : ""}
                  </p>
                </div>
                <span className="text-xs font-medium text-texte-secondaire">{LIBELLE_STATUT_ENVOI_AUTO[e.statut]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
