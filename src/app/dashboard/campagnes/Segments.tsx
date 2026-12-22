"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Sparkles, Trash2, Users } from "lucide-react";
import { Bouton, Carte, CLASSES_CHAMP, EnTeteCarte, Modale, PageVide, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  CANAUX_SEGMENT,
  CONSENTEMENTS_SEGMENT,
  LIBELLE_CANAL_SEGMENT,
  LIBELLE_CONSENTEMENT_SEGMENT,
  LIBELLE_MOTIF_EXCLUSION,
  LIBELLE_RENDEZ_VOUS_SEGMENT,
  RENDEZ_VOUS_SEGMENT,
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
  exemplesExclus: { nom: string | null; telephone: string | null; motif: MotifExclusion }[];
};

type Proposition = { filtres: FiltresSegment; explication: string; nonPrisEnCompte: string[]; credits: number; apercu: Apercu };

const LIBELLE_STATUT: Record<string, string> = { prospect: "Prospect", contacte: "Contacté", client: "Client", inactif: "Inactif" };
const DESCRIPTION_TYPE = { dynamique: "Mis à jour automatiquement", statique: "Liste fixe de contacts" };

function basculer<T extends string>(liste: T[] | undefined, v: T): T[] | undefined {
  const l = liste ?? [];
  const r = l.includes(v) ? l.filter((x) => x !== v) : [...l, v];
  return r.length ? r : undefined;
}

function dateCourte(iso: string, fuseau: string) {
  return new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric", timeZone: fuseau });
}

function Puce({ actif, onClick, children }: { actif: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={actif}
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-sm transition-colors ${actif ? "border-encre bg-encre text-white" : "border-bordure-forte bg-carte text-encre hover:bg-brume"}`}
    >
      {children}
    </button>
  );
}

function Groupe({ titre, aide, children }: { titre: string; aide?: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-encre">{titre}</legend>
      {children}
      {aide && <p className="mt-1.5 text-xs text-texte-secondaire">{aide}</p>}
    </fieldset>
  );
}

export function Segments({ segments, etiquettes, fuseau, coutIa }: { segments: SegmentVue[]; etiquettes: string[]; fuseau: string; coutIa: string | null }) {
  const [edition, setEdition] = useState<SegmentVue | "nouveau" | null>(null);
  const [suppression, setSuppression] = useState<SegmentVue | null>(null);

  if (edition) {
    const segment = edition === "nouveau" ? null : edition;
    return segment?.type === "statique" ? (
      <EditeurStatique segment={segment} onFermer={() => setEdition(null)} />
    ) : (
      <EditeurSegment key={segment?.id ?? "nouveau"} segment={segment} etiquettes={etiquettes} coutIa={coutIa} onFermer={() => setEdition(null)} />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-texte-secondaire">
          Un segment <strong className="font-medium text-encre">dynamique</strong> se recalcule à chaque utilisation ; un segment{" "}
          <strong className="font-medium text-encre">statique</strong> garde les contacts choisis dans la liste des contacts.
        </p>
        <Bouton icone={<Plus className="h-4 w-4" />} onClick={() => setEdition("nouveau")}>
          Nouveau segment
        </Bouton>
      </div>

      {segments.length === 0 ? (
        <PageVide
          icone={<Users className="h-6 w-6" />}
          titre="Aucun segment pour le moment"
          aide="Créez un segment par conditions, ou décrivez votre audience en une phrase. Pour une liste fixe, sélectionnez des contacts puis « Ajouter à un segment »."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-bordure bg-carte md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-brume/60">
                <tr className="border-b border-bordure text-xs font-medium text-texte-secondaire">
                  <th scope="col" className="px-4 py-2.5">Nom</th>
                  <th scope="col" className="px-4 py-2.5">Type</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Contacts joignables</th>
                  <th scope="col" className="px-4 py-2.5">Créé le</th>
                  <th scope="col" className="px-4 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {segments.map((s) => (
                  <tr key={s.id} className="border-b border-bordure last:border-0 hover:bg-brume/50">
                    <td className="max-w-md px-4 py-3">
                      <Link href={`/dashboard/crm?segment=${s.id}`} className="font-medium text-encre hover:underline">
                        {s.nom}
                      </Link>
                      <p className="truncate text-xs text-texte-secondaire">{s.description || (s.type === "statique" ? "Contacts ajoutés depuis la liste" : resumeFiltres(s.filtres))}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span title={DESCRIPTION_TYPE[s.type]}>
                        <Pastille ton={s.type === "dynamique" ? "info" : "neutre"}>{s.type === "dynamique" ? "Dynamique" : "Statique"}</Pastille>
                      </span>
                      <span className="mt-0.5 block text-xs text-texte-secondaire">{DESCRIPTION_TYPE[s.type]}</span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-encre">{s.nbContacts ?? "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-texte-secondaire">{dateCourte(s.creeLe, fuseau)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Bouton variante="discret" taille="petit" icone={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdition(s)}>
                          Modifier
                        </Bouton>
                        <Bouton variante="discret" taille="petit" aria-label={`Supprimer ${s.nom}`} onClick={() => setSuppression(s)}>
                          <Trash2 className="h-4 w-4 text-erreur" aria-hidden="true" />
                        </Bouton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 md:hidden">
            {segments.map((s) => (
              <li key={s.id} className="rounded-lg border border-bordure bg-carte p-3">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/dashboard/crm?segment=${s.id}`} className="min-w-0 font-medium text-encre">
                    {s.nom}
                  </Link>
                  <Pastille ton={s.type === "dynamique" ? "info" : "neutre"}>{s.type === "dynamique" ? "Dynamique" : "Statique"}</Pastille>
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-texte-secondaire">{s.description || (s.type === "statique" ? "Contacts ajoutés depuis la liste" : resumeFiltres(s.filtres))}</p>
                <p className="mt-2 text-xs text-texte-secondaire">
                  <span className="font-medium tabular-nums text-encre">{s.nbContacts ?? "—"}</span> joignable{(s.nbContacts ?? 0) > 1 ? "s" : ""} · créé le {dateCourte(s.creeLe, fuseau)}
                </p>
                <div className="mt-2 flex gap-2">
                  <Bouton variante="secondaire" taille="petit" onClick={() => setEdition(s)}>
                    Modifier
                  </Bouton>
                  <Bouton variante="discret" taille="petit" className="text-erreur" onClick={() => setSuppression(s)}>
                    Supprimer
                  </Bouton>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <ConfirmerSuppression segment={suppression} onFermer={() => setSuppression(null)} />
    </div>
  );
}

function ConfirmerSuppression({ segment, onFermer }: { segment: SegmentVue | null; onFermer: () => void }) {
  const router = useRouter();
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  return (
    <Modale
      ouvert={!!segment}
      titre="Supprimer ce segment ?"
      description={segment ? `« ${segment.nom} » sera supprimé. Les contacts ne sont pas supprimés.` : undefined}
      largeur="sm"
      onFermer={() => {
        setErreur(null);
        onFermer();
      }}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer}>
            Annuler
          </Bouton>
          <Bouton
            variante="danger"
            disabled={envoi}
            onClick={async () => {
              setEnvoi(true);
              const r = await ecrireDashboard("segment.supprimer", { id: segment!.id });
              setEnvoi(false);
              if (!r.ok) return setErreur(r.error);
              onFermer();
              router.refresh();
            }}
          >
            Supprimer
          </Bouton>
        </>
      }
    >
      {erreur && <p className="text-sm text-erreur">{erreur}</p>}
    </Modale>
  );
}

function EditeurStatique({ segment, onFermer }: { segment: SegmentVue; onFermer: () => void }) {
  const router = useRouter();
  const [nom, setNom] = useState(segment.nom);
  const [description, setDescription] = useState(segment.description ?? "");
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  return (
    <Carte>
      <EnTeteCarte titre="Segment statique" description="Ses contacts s'ajoutent depuis la liste des contacts : sélectionnez-les puis « Ajouter à un segment »." />
      <div className="max-w-xl space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-encre">Nom</span>
          <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={80} className={`${CLASSES_CHAMP} h-10`} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-encre">Description (facultatif)</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} className={`${CLASSES_CHAMP} h-10`} />
        </label>
        <p className="text-sm text-texte-secondaire">
          {segment.nbContacts ?? 0} contact{(segment.nbContacts ?? 0) > 1 ? "s" : ""} joignable{(segment.nbContacts ?? 0) > 1 ? "s" : ""} (accord donné, sans STOP).{" "}
          <Link href={`/dashboard/crm?segment=${segment.id}`} className="font-medium text-bleu-texte hover:underline">
            Voir les contacts
          </Link>
        </p>
        {erreur && <p className="text-sm text-erreur">{erreur}</p>}
        <div className="flex gap-2">
          <Bouton
            disabled={envoi || !nom.trim()}
            onClick={async () => {
              setEnvoi(true);
              const r = await ecrireDashboard("segment.enregistrer", { id: segment.id, nom, description });
              setEnvoi(false);
              if (!r.ok) return setErreur(r.error);
              router.refresh();
              onFermer();
            }}
          >
            Enregistrer
          </Bouton>
          <Bouton variante="secondaire" onClick={onFermer}>
            Annuler
          </Bouton>
        </div>
      </div>
    </Carte>
  );
}

function EditeurSegment({ segment, etiquettes, coutIa, onFermer }: { segment: SegmentVue | null; etiquettes: string[]; coutIa: string | null; onFermer: () => void }) {
  const router = useRouter();
  const [nom, setNom] = useState(segment?.nom ?? "");
  const [description, setDescription] = useState(segment?.description ?? "");
  const [filtres, setFiltres] = useState<FiltresSegment>(() => {
    const f = { ...(segment?.filtres ?? { consentement: ["oui"] as FiltresSegment["consentement"] }) };
    delete f.telephones;
    delete f.membresSegment;
    return f;
  });
  const listeExistante = segment?.filtres.telephones ?? [];
  const [listeTexte, setListeTexte] = useState("");
  const [apercu, setApercu] = useState<Apercu | null>(null);
  const [calcul, setCalcul] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  // Langage naturel
  const [demande, setDemande] = useState("");
  const [proposition, setProposition] = useState<Proposition | null>(null);
  const [reflexion, setReflexion] = useState(false);
  const [erreurIa, setErreurIa] = useState<string | null>(null);

  const maj = (patch: Partial<FiltresSegment>) => setFiltres((f) => ({ ...f, ...patch }));

  // Nombre de contacts en direct : recalculé 500 ms après la dernière
  // modification (la réponse la plus récente seule est gardée).
  const requete = useRef(0);
  useEffect(() => {
    const id = ++requete.current;
    const minuteur = setTimeout(async () => {
      setCalcul(true);
      const r = await ecrireDashboard<Apercu>("segment.apercu", {
        filtres: !listeTexte && listeExistante.length ? { ...filtres, telephones: listeExistante } : filtres,
        listeTexte: listeTexte || undefined,
      });
      if (id !== requete.current) return;
      setCalcul(false);
      if (r.ok) {
        setApercu(r.data);
        setErreur(null);
      } else setErreur(r.error);
    }, 500);
    return () => clearTimeout(minuteur);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(filtres), listeTexte]);

  async function proposer() {
    setReflexion(true);
    setErreurIa(null);
    setProposition(null);
    const r = await ecrireDashboard<Proposition>("segment.decrire", { description: demande });
    setReflexion(false);
    if (!r.ok) return setErreurIa(r.error);
    setProposition(r.data);
  }

  function utiliserProposition() {
    if (!proposition) return;
    setFiltres(proposition.filtres);
    if (!description.trim()) setDescription(demande.trim().slice(0, 500));
    setProposition(null);
  }

  async function enregistrer() {
    setEnregistrement(true);
    setErreur(null);
    const r = await ecrireDashboard<{ id: string }>("segment.enregistrer", {
      id: segment?.id,
      nom,
      description,
      filtres,
      listeTexte: listeTexte || undefined,
      garderListe: !listeTexte && listeExistante.length > 0,
    });
    setEnregistrement(false);
    if (!r.ok) return setErreur(r.error);
    router.refresh();
    onFermer();
  }

  async function lireFichier(fichier: File | undefined) {
    if (!fichier) return;
    if (fichier.size > 200_000) return setErreur("Fichier trop lourd (200 Ko au plus).");
    setListeTexte(await fichier.text());
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Carte>
          <EnTeteCarte titre={segment ? "Modifier le segment" : "Nouveau segment"} description="Segment dynamique : mis à jour automatiquement à chaque utilisation." />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-encre">Nom</span>
              <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={80} placeholder="Ex. : clients fidèles" className={`${CLASSES_CHAMP} h-10`} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-encre">Description (facultatif)</span>
              <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} className={`${CLASSES_CHAMP} h-10`} />
            </label>
          </div>
        </Carte>

        <Carte>
          <EnTeteCarte
            titre="Décrire votre audience"
            description="Écrivez en une phrase qui vous voulez joindre : l'IA propose des conditions, que vous vérifiez avant d'enregistrer."
          />
          <label htmlFor="audience-ia" className="sr-only">
            Description de l&apos;audience
          </label>
          <textarea
            id="audience-ia"
            value={demande}
            onChange={(e) => setDemande(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="Ex. : les clients qui ont accepté nos messages et n'ont pas écrit depuis 2 mois"
            className={`${CLASSES_CHAMP} py-2`}
          />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Bouton variante="secondaire" icone={<Sparkles className="h-4 w-4" />} onClick={proposer} disabled={reflexion || demande.trim().length < 5}>
              {reflexion ? "Analyse…" : "Proposer des conditions"}
            </Bouton>
            {coutIa && <span className="text-xs text-texte-secondaire">{coutIa} par proposition</span>}
          </div>
          {erreurIa && <p className="mt-2 text-sm text-erreur">{erreurIa}</p>}
          {proposition && (
            <div className="mt-4 rounded-lg border border-bordure bg-brume/60 p-4" aria-live="polite">
              <p className="text-sm font-medium text-encre">Conditions proposées</p>
              <p className="mt-1 text-sm text-encre">{resumeFiltres(proposition.filtres)}</p>
              {proposition.explication && <p className="mt-1 text-xs text-texte-secondaire">{proposition.explication}</p>}
              {proposition.nonPrisEnCompte.length > 0 && (
                <p className="mt-1 text-xs text-attention-pastel-texte">Non pris en compte : {proposition.nonPrisEnCompte.join(", ")}</p>
              )}
              <p className="mt-2 text-sm text-encre">
                <span className="font-semibold tabular-nums">{proposition.apercu.retenus}</span> contact{proposition.apercu.retenus > 1 ? "s" : ""} joignable
                {proposition.apercu.retenus > 1 ? "s" : ""} sur {proposition.apercu.total}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Bouton taille="petit" onClick={utiliserProposition}>
                  Utiliser ces conditions
                </Bouton>
                <Bouton variante="discret" taille="petit" onClick={() => setProposition(null)}>
                  Ignorer
                </Bouton>
              </div>
            </div>
          )}
        </Carte>

        <Carte>
          <EnTeteCarte titre="Conditions" description="Toutes les conditions choisies doivent être remplies." />
          <div className="space-y-5">
            <Groupe titre="Accord WhatsApp" aide="Quel que soit ce choix, seuls les contacts ayant accepté vos messages recevront une campagne.">
              <div className="flex flex-wrap gap-2">
                {CONSENTEMENTS_SEGMENT.map((c) => (
                  <Puce key={c} actif={!!filtres.consentement?.includes(c)} onClick={() => maj({ consentement: basculer(filtres.consentement, c) })}>
                    {LIBELLE_CONSENTEMENT_SEGMENT[c]}
                  </Puce>
                ))}
              </div>
            </Groupe>

            {etiquettes.length > 0 && (
              <Groupe titre="Étiquettes (au moins une)">
                <div className="flex flex-wrap gap-2">
                  {etiquettes.map((e) => (
                    <Puce key={e} actif={!!filtres.etiquettes?.includes(e)} onClick={() => maj({ etiquettes: basculer(filtres.etiquettes, e) })}>
                      {e}
                    </Puce>
                  ))}
                </div>
              </Groupe>
            )}

            <Groupe titre="Canal">
              <div className="flex flex-wrap gap-2">
                {CANAUX_SEGMENT.map((c) => (
                  <Puce key={c} actif={!!filtres.canaux?.includes(c)} onClick={() => maj({ canaux: basculer(filtres.canaux, c) })}>
                    {LIBELLE_CANAL_SEGMENT[c]}
                  </Puce>
                ))}
              </div>
            </Groupe>

            <div className="grid gap-4 sm:grid-cols-2">
              <Groupe titre="Dernière interaction">
                <div className="flex gap-2">
                  <select
                    aria-label="Dernière interaction"
                    value={filtres.dernierMessage?.mode ?? ""}
                    onChange={(e) => maj({ dernierMessage: e.target.value ? { mode: e.target.value as "moins_de" | "plus_de", jours: filtres.dernierMessage?.jours ?? 30 } : null })}
                    className={`${CLASSES_CHAMP} h-10`}
                  >
                    <option value="">Peu importe</option>
                    <option value="moins_de">Il y a moins de</option>
                    <option value="plus_de">Il y a plus de</option>
                  </select>
                  {filtres.dernierMessage && (
                    <span className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={filtres.dernierMessage.jours}
                        onChange={(e) => maj({ dernierMessage: { mode: filtres.dernierMessage!.mode, jours: Math.min(3650, Math.max(1, Number(e.target.value) || 1)) } })}
                        className={`${CLASSES_CHAMP} h-10 w-20`}
                        aria-label="Nombre de jours"
                      />
                      <span className="text-sm text-texte-secondaire">jours</span>
                    </span>
                  )}
                </div>
              </Groupe>
              <Groupe titre="Rendez-vous">
                <select
                  aria-label="Rendez-vous"
                  value={filtres.rendezVous ?? ""}
                  onChange={(e) => maj({ rendezVous: (e.target.value || undefined) as FiltresSegment["rendezVous"] })}
                  className={`${CLASSES_CHAMP} h-10`}
                >
                  <option value="">Peu importe</option>
                  {RENDEZ_VOUS_SEGMENT.map((r) => (
                    <option key={r} value={r}>
                      {LIBELLE_RENDEZ_VOUS_SEGMENT[r]}
                    </option>
                  ))}
                </select>
              </Groupe>
              <Groupe titre="Source">
                <select
                  aria-label="Source"
                  value={filtres.importe === true ? "oui" : filtres.importe === false ? "non" : ""}
                  onChange={(e) => maj({ importe: e.target.value === "oui" ? true : e.target.value === "non" ? false : null })}
                  className={`${CLASSES_CHAMP} h-10`}
                >
                  <option value="">Toutes</option>
                  <option value="oui">Contacts importés</option>
                  <option value="non">Venus d&apos;une conversation</option>
                </select>
              </Groupe>
              <Groupe titre="Le nom contient">
                <input aria-label="Le nom contient" value={filtres.nomContient ?? ""} onChange={(e) => maj({ nomContient: e.target.value || undefined })} className={`${CLASSES_CHAMP} h-10`} maxLength={60} />
              </Groupe>
            </div>

            <details className="group">
              <summary className="cursor-pointer text-sm font-medium text-bleu-texte">Plus de conditions</summary>
              <div className="mt-4 space-y-5">
                <Groupe titre="Statut dans la fiche">
                  <div className="flex flex-wrap gap-2">
                    {STATUTS_SEGMENT.map((s) => (
                      <Puce key={s} actif={!!filtres.statuts?.includes(s)} onClick={() => maj({ statuts: basculer(filtres.statuts, s) })}>
                        {LIBELLE_STATUT[s]}
                      </Puce>
                    ))}
                  </div>
                </Groupe>
                <label className="flex items-center gap-2 text-sm text-encre">
                  <input type="checkbox" checked={!!filtres.avecEmail} onChange={(e) => maj({ avecEmail: e.target.checked || undefined })} className="h-4 w-4 accent-encre" />
                  Avec une adresse e-mail
                </label>
                <Groupe
                  titre="Liste de numéros"
                  aide={`Fichier CSV ou liste collée, un numéro par ligne au format international. Seuls les numéros déjà dans vos contacts sont retenus.${
                    listeExistante.length && !listeTexte ? ` Liste actuelle : ${listeExistante.length} numéro(s), gardée si vous n'en fournissez pas une nouvelle.` : ""
                  }`}
                >
                  <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => lireFichier(e.target.files?.[0])} className="mb-2 block w-full text-sm" aria-label="Fichier de numéros" />
                  <textarea aria-label="Numéros" value={listeTexte} onChange={(e) => setListeTexte(e.target.value)} rows={3} className={`${CLASSES_CHAMP} py-2`} placeholder="+221771234567" />
                </Groupe>
              </div>
            </details>
          </div>
        </Carte>
      </div>

      <div className="lg:sticky lg:top-4 lg:self-start">
        <Carte>
          <p className="text-sm text-texte-secondaire">Contacts joignables</p>
          <p className="mt-1 font-display text-4xl font-semibold tabular-nums text-encre" aria-live="polite">
            {apercu ? apercu.retenus : "…"}
            {calcul && <span className="ml-2 align-middle text-xs font-normal text-texte-secondaire">calcul…</span>}
          </p>
          {apercu && (
            <>
              <p className="mt-1 text-xs text-texte-secondaire">
                sur {apercu.total} contact{apercu.total > 1 ? "s" : ""} correspondant{apercu.total > 1 ? "s" : ""}
                {apercu.tronque ? " (limité à 10 000)" : ""}
              </p>
              <ul className="mt-3 space-y-1 text-sm text-texte-secondaire">
                {(Object.keys(apercu.exclus) as MotifExclusion[]).map((m) =>
                  apercu.exclus[m] > 0 ? (
                    <li key={m} className="flex justify-between gap-2">
                      <span>Exclus : {LIBELLE_MOTIF_EXCLUSION[m].charAt(0).toLowerCase() + LIBELLE_MOTIF_EXCLUSION[m].slice(1)}</span>
                      <span className="tabular-nums">{apercu.exclus[m]}</span>
                    </li>
                  ) : null
                )}
                {apercu.inconnus > 0 && <li>Numéros absents de vos contacts : {apercu.inconnus}</li>}
              </ul>
            </>
          )}
          <p className="mt-3 border-t border-bordure pt-3 text-xs text-texte-secondaire">{resumeFiltres(filtres)}</p>
          {erreur && <p className="mt-2 text-sm text-erreur">{erreur}</p>}
          <div className="mt-4 flex flex-col gap-2">
            <Bouton onClick={enregistrer} disabled={enregistrement || !nom.trim()}>
              {enregistrement ? "Enregistrement…" : "Enregistrer le segment"}
            </Bouton>
            <Bouton variante="secondaire" onClick={onFermer}>
              Annuler
            </Bouton>
          </div>
        </Carte>
      </div>
    </div>
  );
}
