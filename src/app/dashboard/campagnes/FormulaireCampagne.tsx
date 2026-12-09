"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { LIBELLE_CATEGORIE, variablesDuCorps } from "@/lib/whatsapp/modeles-commun";
import {
  CHAMPS_CONTACT,
  correspondanceParDefaut,
  LIBELLE_CHAMP,
  type ChampContact,
  type Correspondances,
} from "@/lib/campagnes/campagnes-commun";
import { utcVersLocal } from "@/lib/fuseau";
import type { CampagneFormulaire, ModeleCampagne, NumeroCampagne, SegmentVue } from "./donnees";

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte";

export function FormulaireCampagne({
  numeros,
  modeles,
  segments,
  fuseau,
  campagne,
  onFermer,
}: {
  numeros: NumeroCampagne[];
  modeles: ModeleCampagne[];
  segments: SegmentVue[];
  fuseau: string;
  campagne: CampagneFormulaire | null;
  onFermer?: () => void;
}) {
  const router = useRouter();
  const local = campagne?.programmeeLe ? utcVersLocal(campagne.programmeeLe, fuseau) : null;
  const [nom, setNom] = useState(campagne?.nom ?? "");
  const [numeroId, setNumeroId] = useState(campagne?.channelAccountId ?? numeros.find((n) => n.enLigne)?.id ?? numeros[0]?.id ?? "");
  const [modeleId, setModeleId] = useState(campagne?.modeleId ?? "");
  const [segmentId, setSegmentId] = useState(campagne?.segmentId ?? "");
  const [variables, setVariables] = useState<Correspondances>(campagne?.variables ?? {});
  const [immediat, setImmediat] = useState(campagne ? !campagne.programmeeLe : false);
  const [date, setDate] = useState(local?.date ?? "");
  const [heure, setHeure] = useState(local?.heure ?? "10:00");
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const modelesNumero = useMemo(() => modeles.filter((m) => m.numeroId === numeroId), [modeles, numeroId]);
  const modele = modelesNumero.find((m) => m.id === modeleId) ?? null;
  const noms = modele ? variablesDuCorps(modele.corps) : [];
  const correspondance = (n: string) => variables[n] ?? correspondanceParDefaut(n);
  const majVariable = (n: string, patch: Partial<{ champ: ChampContact; defaut: string; texte: string }>) =>
    setVariables((v) => ({ ...v, [n]: { ...correspondance(n), ...patch } }));

  async function enregistrer() {
    setChargement(true);
    setErreur(null);
    const vars: Correspondances = {};
    for (const n of noms) vars[n] = correspondance(n);
    const r = await ecrireDashboard<{ id: string }>("campagne.enregistrer", {
      id: campagne?.id,
      nom,
      channelAccountId: numeroId,
      modeleId,
      segmentId,
      variables: vars,
      immediat,
      date,
      heure,
    });
    setChargement(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    if (campagne) {
      router.refresh();
      onFermer?.();
    } else router.push(`/dashboard/campagnes/${r.data.id}`);
  }

  return (
    <section className="space-y-4 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
      <h2 className="text-base font-semibold text-encre">{campagne ? "Modifier le brouillon" : "Nouvelle campagne"}</h2>

      <div>
        <label className="mb-1 block text-sm font-medium text-encre">Nom de la campagne</label>
        <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={120} className={champ} placeholder="Ex. Offre de fin d'année" />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Numéro d&apos;envoi</label>
          <select value={numeroId} onChange={(e) => { setNumeroId(e.target.value); setModeleId(""); }} className={champ}>
            {numeros.map((n) => (
              <option key={n.id} value={n.id} disabled={!n.enLigne}>
                {n.numero ?? "Numéro en cours de connexion"}
                {n.enLigne ? "" : " (hors ligne)"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Modèle approuvé</label>
          <select value={modeleId} onChange={(e) => setModeleId(e.target.value)} className={champ}>
            <option value="">Choisir un modèle</option>
            {modelesNumero.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nom} · {LIBELLE_CATEGORIE[m.categorie]}
              </option>
            ))}
          </select>
          {modelesNumero.length === 0 && (
            <p className="mt-1 text-xs text-texte-secondaire">
              Aucun modèle approuvé pour ce numéro.{" "}
              <Link href="/dashboard/modeles" className="underline">
                Créer un modèle
              </Link>
            </p>
          )}
        </div>
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-encre">Segment de contacts</label>
        <select value={segmentId} onChange={(e) => setSegmentId(e.target.value)} className={champ}>
          <option value="">Choisir un segment</option>
          {segments.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nom}
              {s.nbContacts !== null ? ` (${s.nbContacts} retenus)` : ""}
            </option>
          ))}
        </select>
        {segments.length === 0 && (
          <p className="mt-1 text-xs text-texte-secondaire">
            <Link href="/dashboard/campagnes?vue=segments" className="underline">
              Créez d&apos;abord un segment
            </Link>
            .
          </p>
        )}
      </div>

      {modele && (
        <div className="space-y-3 rounded-lg border border-bordure p-3">
          <p className="whitespace-pre-wrap text-sm text-encre">{modele.corps}</p>
          {noms.length === 0 && <p className="text-xs text-texte-secondaire">Ce modèle n&apos;a pas de variable.</p>}
          {noms.map((n) => {
            const c = correspondance(n);
            return (
              <div key={n} className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-texte-secondaire">{`{{${n}}}`}</label>
                  <select value={c.champ} onChange={(e) => majVariable(n, { champ: e.target.value as ChampContact })} className={champ}>
                    {CHAMPS_CONTACT.map((ch) => (
                      <option key={ch} value={ch}>
                        {LIBELLE_CHAMP[ch]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-texte-secondaire">{c.champ === "texte" ? "Texte" : "Valeur par défaut si vide"}</label>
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

      <div className="space-y-2">
        <p className="text-sm font-medium text-encre">Date d&apos;envoi</p>
        <label className="flex items-center gap-2 text-sm text-encre">
          <input type="radio" checked={immediat} onChange={() => setImmediat(true)} />
          Dès la confirmation
        </label>
        <label className="flex items-center gap-2 text-sm text-encre">
          <input type="radio" checked={!immediat} onChange={() => setImmediat(false)} />
          À une date et une heure précises ({fuseau})
        </label>
        {!immediat && (
          <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={champ} aria-label="Date" />
            <input type="time" value={heure} onChange={(e) => setHeure(e.target.value)} className={champ} aria-label="Heure" />
          </div>
        )}
      </div>

      {erreur && <p className="text-sm text-erreur">{erreur}</p>}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={enregistrer}
          disabled={chargement || !nom.trim() || !modeleId || !segmentId}
          className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
        >
          {campagne ? "Enregistrer" : "Continuer vers le récapitulatif"}
        </button>
        {onFermer && (
          <button type="button" onClick={onFermer} className="rounded-lg px-4 py-2 text-sm text-texte-secondaire hover:bg-bordure/60">
            Fermer
          </button>
        )}
      </div>
    </section>
  );
}
