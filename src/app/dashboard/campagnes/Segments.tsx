"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  CANAUX_SEGMENT,
  CONSENTEMENTS_SEGMENT,
  LIBELLE_MOTIF_EXCLUSION,
  STATUTS_SEGMENT,
  resumeFiltres,
  type FiltresSegment,
  type MotifExclusion,
} from "@/lib/campagnes/segments-commun";
import type { SegmentVue } from "./donnees";

type Apercu = {
  retenus: number;
  exclus: Record<MotifExclusion, number>;
  total: number;
  tronque: boolean;
  inconnus: number;
  invalides?: number;
  exemplesRetenus: { nom: string | null; telephone: string | null }[];
  exemplesExclus: { nom: string | null; telephone: string | null; motif: MotifExclusion }[];
};

const LIBELLE_CANAL: Record<string, string> = { whatsapp: "WhatsApp", messenger: "Messenger", facebook: "Commentaires Facebook", instagram: "Instagram" };
const LIBELLE_STATUT: Record<string, string> = { prospect: "Prospect", contacte: "Contacté", client: "Client", inactif: "Inactif" };
const LIBELLE_ACCORD: Record<string, string> = { oui: "Accord donné", non: "Refus", inconnu: "Inconnu" };

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte";

function basculer<T extends string>(liste: T[] | undefined, v: T): T[] | undefined {
  const l = liste ?? [];
  const r = l.includes(v) ? l.filter((x) => x !== v) : [...l, v];
  return r.length ? r : undefined;
}

function Puce({ actif, onClick, children }: { actif: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs font-medium ${actif ? "border-encre bg-encre text-blanc-casse" : "border-bordure text-encre hover:bg-bordure/60"}`}
    >
      {children}
    </button>
  );
}

export function Segments({ segments, etiquettes }: { segments: SegmentVue[]; etiquettes: string[] }) {
  const [edition, setEdition] = useState<SegmentVue | "nouveau" | null>(segments.length === 0 ? "nouveau" : null);
  return (
    <div className="space-y-4">
      {edition ? (
        <EditeurSegment key={edition === "nouveau" ? "nouveau" : edition.id} segment={edition === "nouveau" ? null : edition} etiquettes={etiquettes} onFermer={() => setEdition(null)} />
      ) : (
        <button type="button" onClick={() => setEdition("nouveau")} className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile">
          Nouveau segment
        </button>
      )}
      {segments.length > 0 && (
        <ul className="divide-y divide-bordure rounded-lg border border-bordure bg-carte">
          {segments.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-medium text-encre">{s.nom}</p>
                <p className="text-xs text-texte-secondaire">{resumeFiltres(s.filtres)}</p>
                {s.nbContacts !== null && <p className="text-xs text-texte-secondaire">{s.nbContacts} contact(s) retenu(s) au dernier calcul</p>}
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEdition(s)} className="rounded-lg border border-bordure px-3 py-1.5 text-sm text-encre hover:bg-bordure/60">
                  Modifier
                </button>
                <BoutonSupprimer id={s.id} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BoutonSupprimer({ id }: { id: string }) {
  const router = useRouter();
  const [erreur, setErreur] = useState<string | null>(null);
  return (
    <div>
      <button
        type="button"
        onClick={async () => {
          if (!window.confirm("Supprimer ce segment ?")) return;
          const r = await ecrireDashboard("segment.supprimer", { id });
          if (!r.ok) setErreur(r.error);
          else router.refresh();
        }}
        className="rounded-lg border border-bordure px-3 py-1.5 text-sm text-erreur hover:bg-erreur-pastel"
      >
        Supprimer
      </button>
      {erreur && <p className="mt-1 text-xs text-erreur">{erreur}</p>}
    </div>
  );
}

function EditeurSegment({ segment, etiquettes, onFermer }: { segment: SegmentVue | null; etiquettes: string[]; onFermer: () => void }) {
  const router = useRouter();
  const [nom, setNom] = useState(segment?.nom ?? "");
  const [filtres, setFiltres] = useState<FiltresSegment>(() => {
    const f = { ...(segment?.filtres ?? { consentement: ["oui"] as FiltresSegment["consentement"] }) };
    delete f.telephones;
    return f;
  });
  const listeExistante = segment?.filtres.telephones?.length ?? 0;
  const [listeTexte, setListeTexte] = useState("");
  const [apercu, setApercu] = useState<Apercu | null>(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const maj = (patch: Partial<FiltresSegment>) => {
    setFiltres((f) => ({ ...f, ...patch }));
    setApercu(null);
  };

  async function lireFichier(fichier: File | undefined) {
    if (!fichier) return;
    if (fichier.size > 200_000) {
      setErreur("Fichier trop lourd (200 Ko au plus).");
      return;
    }
    setListeTexte(await fichier.text());
    setApercu(null);
  }

  function charge() {
    return { filtres, listeTexte: listeTexte || undefined, garderListe: !listeTexte && listeExistante > 0 };
  }

  async function calculer() {
    setChargement(true);
    setErreur(null);
    const payload = charge();
    // Liste existante gardée : l'aperçu la reprend.
    const r = await ecrireDashboard<Apercu>("segment.apercu", {
      ...payload,
      filtres: payload.garderListe ? { ...filtres, telephones: segment?.filtres.telephones } : filtres,
    });
    setChargement(false);
    if (!r.ok) setErreur(r.error);
    else setApercu(r.data);
  }

  async function enregistrer() {
    setChargement(true);
    setErreur(null);
    const r = await ecrireDashboard<{ id: string; apercu: Apercu }>("segment.enregistrer", { id: segment?.id, nom, ...charge() });
    setChargement(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    setApercu(r.data.apercu);
    router.refresh();
    onFermer();
  }

  return (
    <section className="space-y-4 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
      <h2 className="text-base font-semibold text-encre">{segment ? "Modifier le segment" : "Nouveau segment"}</h2>
      <div>
        <label className="mb-1 block text-sm font-medium text-encre">Nom</label>
        <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={80} className={champ} placeholder="Ex. Clients fidèles" />
      </div>

      <div>
        <p className="mb-1 text-sm font-medium text-encre">Accord marketing</p>
        <div className="flex flex-wrap gap-2">
          {CONSENTEMENTS_SEGMENT.map((c) => (
            <Puce key={c} actif={!!filtres.consentement?.includes(c)} onClick={() => maj({ consentement: basculer(filtres.consentement, c) })}>
              {LIBELLE_ACCORD[c]}
            </Puce>
          ))}
        </div>
        <p className="mt-1 text-xs text-texte-secondaire">Quel que soit ce filtre, seuls les contacts avec un accord donné recevront la campagne.</p>
      </div>

      {etiquettes.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-encre">Étiquettes (au moins une)</p>
          <div className="flex flex-wrap gap-2">
            {etiquettes.map((e) => (
              <Puce key={e} actif={!!filtres.etiquettes?.includes(e)} onClick={() => maj({ etiquettes: basculer(filtres.etiquettes, e) })}>
                {e}
              </Puce>
            ))}
          </div>
        </div>
      )}

      <div>
        <p className="mb-1 text-sm font-medium text-encre">Canal d&apos;origine</p>
        <div className="flex flex-wrap gap-2">
          {CANAUX_SEGMENT.map((c) => (
            <Puce key={c} actif={!!filtres.canaux?.includes(c)} onClick={() => maj({ canaux: basculer(filtres.canaux, c) })}>
              {LIBELLE_CANAL[c]}
            </Puce>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-1 text-sm font-medium text-encre">Statut dans le CRM</p>
        <div className="flex flex-wrap gap-2">
          {STATUTS_SEGMENT.map((s) => (
            <Puce key={s} actif={!!filtres.statuts?.includes(s)} onClick={() => maj({ statuts: basculer(filtres.statuts, s) })}>
              {LIBELLE_STATUT[s]}
            </Puce>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Dernier message</label>
          <div className="flex gap-2">
            <select
              value={filtres.dernierMessage?.mode ?? ""}
              onChange={(e) =>
                maj({ dernierMessage: e.target.value ? { mode: e.target.value as "moins_de" | "plus_de", jours: filtres.dernierMessage?.jours ?? 30 } : null })
              }
              className={champ}
            >
              <option value="">Peu importe</option>
              <option value="moins_de">Il y a moins de</option>
              <option value="plus_de">Il y a plus de</option>
            </select>
            {filtres.dernierMessage && (
              <input
                type="number"
                min={1}
                max={3650}
                value={filtres.dernierMessage.jours}
                onChange={(e) => maj({ dernierMessage: { mode: filtres.dernierMessage!.mode, jours: Number(e.target.value) || 1 } })}
                className={`${champ} w-24`}
                aria-label="Nombre de jours"
              />
            )}
          </div>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Le nom contient</label>
          <input value={filtres.nomContient ?? ""} onChange={(e) => maj({ nomContient: e.target.value || undefined })} className={champ} maxLength={60} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Contacts importés</label>
          <select
            value={filtres.importe === true ? "oui" : filtres.importe === false ? "non" : ""}
            onChange={(e) => maj({ importe: e.target.value === "oui" ? true : e.target.value === "non" ? false : null })}
            className={champ}
          >
            <option value="">Tous</option>
            <option value="oui">Importés seulement</option>
            <option value="non">Non importés seulement</option>
          </select>
        </div>
        <label className="flex items-center gap-2 self-end text-sm text-encre">
          <input type="checkbox" checked={!!filtres.avecEmail} onChange={(e) => maj({ avecEmail: e.target.checked || undefined })} />
          Avec une adresse e-mail
        </label>
      </div>

      <div>
        <p className="mb-1 text-sm font-medium text-encre">Liste de numéros (facultatif)</p>
        <p className="mb-2 text-xs text-texte-secondaire">
          Fichier CSV ou liste collée, un numéro par ligne au format international. Seuls les numéros déjà présents dans votre CRM sont
          retenus : importez d&apos;abord les nouveaux contacts (avec leur accord) depuis le CRM.
          {listeExistante > 0 && !listeTexte ? ` Liste actuelle : ${listeExistante} numéro(s), gardée si vous n'en fournissez pas une nouvelle.` : ""}
        </p>
        <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => lireFichier(e.target.files?.[0])} className="mb-2 block w-full text-sm" />
        <textarea
          value={listeTexte}
          onChange={(e) => {
            setListeTexte(e.target.value);
            setApercu(null);
          }}
          rows={3}
          className={champ}
          placeholder="+221771234567"
        />
      </div>

      {apercu && (
        <div className="space-y-2 rounded-lg bg-sable p-3 text-sm">
          <p className="font-medium text-encre">
            {apercu.retenus} contact(s) retenu(s) sur {apercu.total}
            {apercu.tronque ? " (limité à 10 000)" : ""}
          </p>
          <ul className="text-texte-secondaire">
            {(Object.keys(apercu.exclus) as MotifExclusion[]).map((m) =>
              apercu.exclus[m] > 0 ? (
                <li key={m}>
                  Exclus — {LIBELLE_MOTIF_EXCLUSION[m]} : {apercu.exclus[m]}
                </li>
              ) : null
            )}
            {apercu.inconnus > 0 && <li>Numéros de la liste absents du CRM : {apercu.inconnus}</li>}
            {!!apercu.invalides && <li>Lignes illisibles dans la liste : {apercu.invalides}</li>}
          </ul>
          {apercu.exemplesExclus.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs text-texte-secondaire">Voir des exemples d&apos;exclus</summary>
              <ul className="mt-1 text-xs text-texte-secondaire">
                {apercu.exemplesExclus.map((e, i) => (
                  <li key={i}>
                    {e.nom || "Sans nom"} {e.telephone ? `· ${e.telephone}` : ""} — {LIBELLE_MOTIF_EXCLUSION[e.motif]}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {erreur && <p className="text-sm text-erreur">{erreur}</p>}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={calculer} disabled={chargement} className="rounded-lg border border-bordure px-4 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50">
          Calculer l&apos;aperçu
        </button>
        <button type="button" onClick={enregistrer} disabled={chargement || !nom.trim()} className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50">
          Enregistrer le segment
        </button>
        <button type="button" onClick={onFermer} className="rounded-lg px-4 py-2 text-sm text-texte-secondaire hover:bg-bordure/60">
          Fermer
        </button>
      </div>
    </section>
  );
}
