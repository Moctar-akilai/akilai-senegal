"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Bouton, Carte, CLASSES_CHAMP, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { LIBELLE_CATEGORIE, remplirCorps, variablesDuCorps, type Categorie } from "@/lib/whatsapp/modeles-commun";
import {
  CHAMPS_CONTACT,
  correspondanceParDefaut,
  LIBELLE_CHAMP,
  valeursPourContact,
  type ChampContact,
  type Correspondances,
} from "@/lib/campagnes/campagnes-commun";
import { LIBELLE_MOTIF_EXCLUSION, type MotifExclusion } from "@/lib/campagnes/segments-commun";
import { libelleCredits, libelleMontant } from "@/lib/credits/credits-commun";
import { TelephoneWhatsApp } from "../modeles/TelephoneWhatsApp";
import type { ModeleCampagne, NumeroCampagne, SegmentVue } from "./donnees";

type Estimation = {
  retenus: number;
  exclus: Record<MotifExclusion, number>;
  tronque: boolean;
  categorie: Categorie | null;
  estimation: { credits: number; cout: number; devise: string; sansTarif: number } | null;
  parPays: { pays: string; destinataires: number; creditsUnitaires: number | null; credits: number; cout: number }[];
  credits: { mode: "mesure" | "actif"; solde: number; suffisant: boolean } | null;
  exemple: { nom: string | null; telephone: string | null; email: string | null } | null;
};

const ETAPES = ["Modèle", "Audience", "Variables", "Aperçu", "Envoi"] as const;
const LIBELLE_PAYS: Record<string, string> = { SN: "Sénégal", FR: "France", "*": "Autres pays" };

// Création d'une campagne en cinq étapes. La dernière enregistre un
// brouillon puis ouvre la page de la campagne, où le test à un numéro et la
// confirmation restent obligatoires avant tout envoi.
export function AssistantCampagne({
  numeros,
  modeles,
  segments,
  fuseau,
  nomEntreprise,
}: {
  numeros: NumeroCampagne[];
  modeles: ModeleCampagne[];
  segments: SegmentVue[];
  fuseau: string;
  nomEntreprise: string;
}) {
  const router = useRouter();
  const [etape, setEtape] = useState(0);
  const [nom, setNom] = useState("");
  const [numeroId, setNumeroId] = useState(numeros.find((n) => n.enLigne)?.id ?? numeros[0]?.id ?? "");
  const [modeleId, setModeleId] = useState("");
  const [segmentId, setSegmentId] = useState("");
  const [variables, setVariables] = useState<Correspondances>({});
  const [immediat, setImmediat] = useState(true);
  const [date, setDate] = useState("");
  const [heure, setHeure] = useState("10:00");
  const [estimation, setEstimation] = useState<Estimation | null>(null);
  const [calcul, setCalcul] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const modelesNumero = useMemo(() => modeles.filter((m) => m.numeroId === numeroId), [modeles, numeroId]);
  const modele = modelesNumero.find((m) => m.id === modeleId) ?? null;
  const noms = modele ? variablesDuCorps(modele.corps) : [];
  const correspondance = (n: string) => variables[n] ?? correspondanceParDefaut(n);
  const majVariable = (n: string, patch: Partial<{ champ: ChampContact; defaut: string; texte: string }>) =>
    setVariables((v) => ({ ...v, [n]: { ...correspondance(n), ...patch } }));
  const toutes: Correspondances = Object.fromEntries(noms.map((n) => [n, correspondance(n)]));

  // Effectif et coût recalculés dès que le segment ou le modèle change
  // (la réponse la plus récente seule est gardée).
  const derniere = useRef(0);
  async function estimer(segment: string, modeleChoisi: string) {
    const id = ++derniere.current;
    if (!segment) {
      setEstimation(null);
      return;
    }
    setCalcul(true);
    const r = await ecrireDashboard<Estimation>("campagne.estimer", { segmentId: segment, modeleId: modeleChoisi || undefined });
    if (id !== derniere.current) return;
    setCalcul(false);
    if (r.ok) setEstimation(r.data);
    else setErreur(r.error);
  }

  const exemple = estimation?.exemple ?? { nom: "Awa Diop", telephone: "+221770000000", email: null };
  const valeurs = modele ? valeursPourContact(modele.corps, toutes, exemple) : null;
  const corpsApercu = modele ? remplirCorps(modele.corps, valeurs ?? Object.fromEntries(noms.map((n) => [n, `[${n}]`]))) : "";

  const variablesValides = noms.every((n) => {
    const c = correspondance(n);
    return c.champ === "texte" ? !!c.texte?.trim() : !!c.defaut.trim();
  });
  const peutContinuer = [
    !!nom.trim() && !!modele,
    !!segmentId && !!estimation && estimation.retenus > 0,
    variablesValides,
    true,
    immediat || (!!date && !!heure),
  ][etape];

  async function enregistrer() {
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard<{ id: string }>("campagne.enregistrer", {
      nom,
      channelAccountId: numeroId,
      modeleId,
      segmentId,
      variables: toutes,
      immediat,
      date,
      heure,
    });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    router.push(`/dashboard/campagnes/${r.data.id}`);
  }

  if (numeros.length === 0) {
    return (
      <Carte>
        <p className="text-sm text-texte-secondaire">
          Connectez d&apos;abord un numéro WhatsApp dans{" "}
          <Link href="/dashboard/parametres" className="font-medium text-bleu-texte hover:underline">
            Paramètres
          </Link>
          .
        </p>
      </Carte>
    );
  }

  return (
    <div className="space-y-4">
      {/* Étapes */}
      <ol className="flex gap-1 overflow-x-auto" aria-label="Étapes">
        {ETAPES.map((e, i) => (
          <li key={e} className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => i < etape && setEtape(i)}
              disabled={i > etape}
              aria-current={i === etape ? "step" : undefined}
              className={`flex w-full items-center gap-2 border-b-2 px-1 pb-2 text-left text-sm ${
                i === etape ? "border-encre font-medium text-encre" : i < etape ? "border-succes text-encre" : "border-bordure text-texte-secondaire"
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${
                  i < etape ? "bg-succes text-white" : i === etape ? "bg-encre text-white" : "bg-brume text-texte-secondaire"
                }`}
              >
                {i < etape ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
              </span>
              <span className={`truncate ${i === etape ? "" : "hidden sm:inline"}`}>{e}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Carte>
          {etape === 0 && (
            <div className="space-y-4">
              <h2 className="font-display text-lg font-semibold text-encre">Choisissez un modèle approuvé</h2>
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-encre">Nom de la campagne</span>
                <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={120} placeholder="Ex. : offre de fin d'année" className={`${CLASSES_CHAMP} h-10`} />
              </label>
              {numeros.length > 1 && (
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-encre">Numéro d&apos;envoi</span>
                  <select
                    value={numeroId}
                    onChange={(e) => {
                      setNumeroId(e.target.value);
                      setModeleId("");
                      if (segmentId) estimer(segmentId, "");
                    }}
                    className={`${CLASSES_CHAMP} h-10`}
                  >
                    {numeros.map((n) => (
                      <option key={n.id} value={n.id} disabled={!n.enLigne}>
                        {n.numero ?? "Numéro en cours de connexion"}
                        {n.enLigne ? "" : " (hors ligne)"}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {modelesNumero.length === 0 ? (
                <p className="rounded-lg border border-dashed border-bordure p-4 text-sm text-texte-secondaire">
                  Aucun modèle approuvé pour ce numéro.{" "}
                  <Link href="/dashboard/modeles" className="font-medium text-bleu-texte hover:underline">
                    Créer un modèle
                  </Link>{" "}
                  (Meta le valide en général en quelques minutes à quelques heures).
                </p>
              ) : (
                <fieldset>
                  <legend className="mb-2 text-sm font-medium text-encre">Modèle</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {modelesNumero.map((m) => (
                      <label
                        key={m.id}
                        className={`cursor-pointer rounded-lg border p-3 transition-colors ${modeleId === m.id ? "border-encre bg-brume" : "border-bordure hover:border-bordure-forte"}`}
                      >
                        <input
                          type="radio"
                          name="modele"
                          className="sr-only"
                          checked={modeleId === m.id}
                          onChange={() => {
                            setModeleId(m.id);
                            if (segmentId) estimer(segmentId, m.id);
                          }}
                        />
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-encre">{m.nom}</span>
                          <Pastille ton={m.categorie === "marketing" ? "info" : "neutre"}>{LIBELLE_CATEGORIE[m.categorie]}</Pastille>
                        </span>
                        <span className="mt-1 line-clamp-3 block text-xs text-texte-secondaire">{m.corps}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          )}

          {etape === 1 && (
            <div className="space-y-4">
              <h2 className="font-display text-lg font-semibold text-encre">À qui envoyer ?</h2>
              <p className="text-sm text-texte-secondaire">
                Seuls les contacts ayant accepté vos messages WhatsApp sont retenus ; les désinscrits (STOP) sont exclus, et c&apos;est revérifié au
                moment de chaque envoi.
              </p>
              {segments.length === 0 ? (
                <p className="rounded-lg border border-dashed border-bordure p-4 text-sm text-texte-secondaire">
                  <Link href="/dashboard/campagnes?vue=segments" className="font-medium text-bleu-texte hover:underline">
                    Créez d&apos;abord un segment
                  </Link>
                  .
                </p>
              ) : (
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-encre">Segment</span>
                  <select
                    value={segmentId}
                    onChange={(e) => {
                      setSegmentId(e.target.value);
                      estimer(e.target.value, modeleId);
                    }}
                    className={`${CLASSES_CHAMP} h-10`}
                  >
                    <option value="">Choisir un segment</option>
                    {segments.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nom} ({s.type === "statique" ? "statique" : "dynamique"})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {segmentId && (
                <div className="rounded-lg border border-bordure p-4" aria-live="polite">
                  {calcul || !estimation ? (
                    <p className="text-sm text-texte-secondaire">Calcul de l&apos;audience…</p>
                  ) : (
                    <>
                      <p className="text-sm text-encre">
                        <span className="font-display text-3xl font-semibold tabular-nums">{estimation.retenus}</span> contact{estimation.retenus > 1 ? "s" : ""} retenu
                        {estimation.retenus > 1 ? "s" : ""}
                        {estimation.tronque ? " (limité à 10 000)" : ""}
                      </p>
                      <ul className="mt-2 space-y-1 text-sm text-texte-secondaire">
                        {(Object.keys(estimation.exclus) as MotifExclusion[]).map((m) => (
                          <li key={m} className="flex justify-between gap-3">
                            <span>Exclus : {LIBELLE_MOTIF_EXCLUSION[m].charAt(0).toLowerCase() + LIBELLE_MOTIF_EXCLUSION[m].slice(1)}</span>
                            <span className="tabular-nums">{estimation.exclus[m]}</span>
                          </li>
                        ))}
                      </ul>
                      {estimation.retenus === 0 && <p className="mt-2 text-sm text-attention-pastel-texte">Aucun contact de ce segment n&apos;a donné son accord : choisissez un autre segment.</p>}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {etape === 2 && modele && (
            <div className="space-y-4">
              <h2 className="font-display text-lg font-semibold text-encre">Variables du message</h2>
              {noms.length === 0 ? (
                <p className="text-sm text-texte-secondaire">Ce modèle n&apos;a pas de variable : le même texte part à tout le monde.</p>
              ) : (
                noms.map((n) => {
                  const c = correspondance(n);
                  return (
                    <div key={n} className="grid gap-2 rounded-lg border border-bordure p-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-texte-secondaire">{`{{${n}}}`} : remplie avec</span>
                        <select value={c.champ} onChange={(e) => majVariable(n, { champ: e.target.value as ChampContact })} className={`${CLASSES_CHAMP} h-10`}>
                          {CHAMPS_CONTACT.map((ch) => (
                            <option key={ch} value={ch}>
                              {LIBELLE_CHAMP[ch]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-texte-secondaire">{c.champ === "texte" ? "Texte" : "Si le champ est vide"}</span>
                        <input
                          value={c.champ === "texte" ? (c.texte ?? "") : c.defaut}
                          onChange={(e) => majVariable(n, c.champ === "texte" ? { texte: e.target.value, defaut: e.target.value } : { defaut: e.target.value })}
                          maxLength={c.champ === "texte" ? 250 : 100}
                          className={`${CLASSES_CHAMP} h-10`}
                        />
                      </label>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {etape === 3 && modele && (
            <div className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-encre">Aperçu</h2>
              <p className="text-sm text-texte-secondaire">
                Message tel que le recevra {estimation?.exemple?.nom || "un contact du segment"}. Chaque contact reçoit ses propres valeurs.
              </p>
              <div className="lg:hidden">
                <TelephoneWhatsApp expediteur={nomEntreprise} entete={modele.entete} corps={corpsApercu} pied={modele.pied} boutons={modele.boutons} />
              </div>
              <p className="hidden text-sm text-texte-secondaire lg:block">L&apos;aperçu est affiché à droite.</p>
            </div>
          )}

          {etape === 4 && (
            <div className="space-y-4">
              <h2 className="font-display text-lg font-semibold text-encre">Quand envoyer ?</h2>
              <fieldset className="space-y-2">
                <legend className="sr-only">Moment de l&apos;envoi</legend>
                <label className="flex items-center gap-2 text-sm text-encre">
                  <input type="radio" checked={immediat} onChange={() => setImmediat(true)} className="accent-encre" />
                  Maintenant, dès la confirmation
                </label>
                <label className="flex items-center gap-2 text-sm text-encre">
                  <input type="radio" checked={!immediat} onChange={() => setImmediat(false)} className="accent-encre" />
                  À une date et une heure précises
                </label>
              </fieldset>
              {!immediat && (
                <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${CLASSES_CHAMP} h-10`} aria-label="Date" />
                  <input type="time" value={heure} onChange={(e) => setHeure(e.target.value)} className={`${CLASSES_CHAMP} h-10`} aria-label="Heure" />
                  <p className="col-span-2 text-xs text-texte-secondaire">Heure de votre entreprise ({fuseau}).</p>
                </div>
              )}

              {estimation && (
                <div className="rounded-lg border border-bordure">
                  <p className="border-b border-bordure px-4 py-2.5 text-sm font-medium text-encre">
                    Coût estimé{estimation.categorie ? ` · catégorie ${LIBELLE_CATEGORIE[estimation.categorie].toLowerCase()}` : ""}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-xs text-texte-secondaire">
                        <tr>
                          <th className="px-4 py-2 text-left font-medium">Pays</th>
                          <th className="px-4 py-2 text-right font-medium">Destinataires</th>
                          <th className="px-4 py-2 text-right font-medium">Par message</th>
                          <th className="px-4 py-2 text-right font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {estimation.parPays.map((p) => (
                          <tr key={p.pays} className="border-t border-bordure">
                            <td className="px-4 py-2 text-encre">{LIBELLE_PAYS[p.pays] ?? p.pays}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{p.destinataires}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{p.creditsUnitaires === null ? "—" : libelleCredits(p.creditsUnitaires)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{libelleCredits(p.credits)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {estimation.estimation && (
                    <p className="border-t border-bordure px-4 py-2.5 text-sm text-encre">
                      Total : <strong className="font-semibold">{libelleCredits(estimation.estimation.credits)}</strong>
                      <span className="text-texte-secondaire"> (environ {libelleMontant(estimation.estimation.cout, estimation.estimation.devise)} facturés par Meta)</span>
                    </p>
                  )}
                  {estimation.credits && (
                    <p className="border-t border-bordure px-4 py-2.5 text-xs text-texte-secondaire">
                      Solde : {libelleCredits(estimation.credits.solde)}
                      {estimation.credits.mode === "mesure" ? " · les crédits sont mesurés, l'envoi n'est jamais bloqué." : estimation.credits.suffisant ? "" : " · solde insuffisant : rechargez avant de confirmer."}
                    </p>
                  )}
                </div>
              )}
              <p className="rounded-lg bg-brume px-4 py-3 text-sm text-encre">
                Après cette étape, envoyez un test à votre numéro puis confirmez : rien ne part avant votre confirmation.
              </p>
            </div>
          )}

          {erreur && <p className="mt-4 text-sm text-erreur">{erreur}</p>}

          <div className="mt-6 flex flex-wrap justify-between gap-2 border-t border-bordure pt-4">
            {etape > 0 ? (
              <Bouton variante="secondaire" icone={<ChevronLeft className="h-4 w-4" />} onClick={() => setEtape((e) => e - 1)}>
                Retour
              </Bouton>
            ) : (
              <span />
            )}
            {etape < ETAPES.length - 1 ? (
              <Bouton
                onClick={() => {
                  setErreur(null);
                  setEtape((e) => e + 1);
                }}
                disabled={!peutContinuer}
              >
                Continuer
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Bouton>
            ) : (
              <Bouton onClick={enregistrer} disabled={!peutContinuer || envoi}>
                {envoi ? "Enregistrement…" : "Enregistrer et passer au test"}
              </Bouton>
            )}
          </div>
        </Carte>

        {/* Aperçu permanent sur ordinateur */}
        <div className="hidden lg:block">
          <div className="sticky top-4 space-y-3">
            {modele ? (
              <TelephoneWhatsApp expediteur={nomEntreprise} entete={modele.entete} corps={corpsApercu} pied={modele.pied} boutons={modele.boutons} />
            ) : (
              <p className="rounded-lg border border-dashed border-bordure p-6 text-center text-sm text-texte-secondaire">L&apos;aperçu du message apparaîtra ici.</p>
            )}
            {estimation && (
              <p className="text-center text-sm text-texte-secondaire">
                {estimation.retenus} destinataire{estimation.retenus > 1 ? "s" : ""}
                {estimation.estimation ? ` · ${libelleCredits(estimation.estimation.credits)}` : ""}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
