"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bouton, ListeDeroulante, Modale, Pastille } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import { SECTEURS } from "@/lib/entreprise/profil-commun";
import { libelleMetier, metiersDesModules } from "@/lib/metiers/metiers";

type AssistantMetier = { id: string; nom: string; metier: string | null; statut: string };

// Métiers ouverts sur le compte et métier de chaque assistant (migration
// 069). Seul un administrateur les change ; chaque changement est inscrit
// dans le journal d'activité du compte. Les modules et les consignes ne sont
// jamais modifiés.
export function MetiersCompteAdmin({
  gestionnaireId,
  principal,
  supplementaires,
  modules,
  assistants,
}: {
  gestionnaireId: string;
  principal: string | null;
  supplementaires: string[];
  modules: string[];
  assistants: AssistantMetier[];
}) {
  const router = useRouter();
  const [ajout, setAjout] = useState("");
  const [envoi, setEnvoi] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [cible, setCible] = useState<AssistantMetier | null>(null);
  const [nouveau, setNouveau] = useState("");
  const [proposer, setProposer] = useState(true);
  const ouverts = [...(principal ? [principal] : []), ...supplementaires.filter((m) => m !== principal)];
  // Ouverts par un module actif, sans ajout manuel.
  const parModule = metiersDesModules(modules).filter((m) => !ouverts.includes(m));

  async function modifier(operation: "ajouter" | "retirer", metier: string) {
    setErreur(null);
    setEnvoi(`${operation}:${metier}`);
    const res = await ecrireAdmin("client.modifierMetiers", { gestionnaireId, operation, metier });
    setEnvoi(null);
    if (!res.ok) {
      setErreur(res.error);
      return;
    }
    setAjout("");
    router.refresh();
  }

  async function changerMetier() {
    if (!cible) return;
    setErreur(null);
    setEnvoi("assistant");
    const res = await ecrireAdmin("client.changerMetierAssistant", { gestionnaireId, assistantId: cible.id, metier: nouveau, proposerModele: proposer });
    setEnvoi(null);
    if (!res.ok) {
      setErreur(res.error);
      return;
    }
    setCible(null);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs text-texte-secondaire">Métiers ouverts (un nouvel assistant se crée dans l&apos;un d&apos;eux)</p>
        <ul className="mt-1.5 flex flex-wrap gap-2">
          {ouverts.length + parModule.length === 0 && <li className="text-sm text-texte-secondaire">Aucun (secteur non choisi)</li>}
          {ouverts.map((m) => {
            const utilise = assistants.filter((a) => a.metier === m).length;
            return (
              <li key={m} className="flex items-center gap-2 rounded-lg border border-bordure px-2.5 py-1 text-sm text-encre">
                {libelleMetier(m)}
                {m === principal ? (
                  <Pastille ton="neutre">principal</Pastille>
                ) : (
                  <button
                    type="button"
                    onClick={() => modifier("retirer", m)}
                    disabled={envoi !== null || utilise > 0}
                    title={utilise > 0 ? `Utilisé par ${utilise} assistant${utilise > 1 ? "s" : ""}` : "Retirer ce métier"}
                    className="text-xs text-texte-secondaire underline hover:text-erreur disabled:no-underline disabled:opacity-50"
                  >
                    Retirer
                  </button>
                )}
              </li>
            );
          })}
          {parModule.map((m) => (
            <li key={m} className="flex items-center gap-2 rounded-lg border border-bordure px-2.5 py-1 text-sm text-encre">
              {libelleMetier(m)}
              <Pastille ton="neutre">module actif</Pastille>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="sm:w-64">
            <ListeDeroulante label="Ajouter un métier" value={ajout} onChange={(e) => setAjout(e.target.value)}>
              <option value="">Choisir</option>
              {SECTEURS.filter((s) => !ouverts.includes(s.code) && !parModule.includes(s.code)).map((s) => (
                <option key={s.code} value={s.code}>
                  {s.libelle}
                </option>
              ))}
            </ListeDeroulante>
          </div>
          <Bouton taille="petit" variante="secondaire" disabled={!ajout || envoi !== null} onClick={() => modifier("ajouter", ajout)}>
            Ajouter
          </Bouton>
        </div>
      </div>

      {assistants.length > 0 && (
        <div>
          <p className="text-xs text-texte-secondaire">Métier de chaque assistant (verrouillé côté client)</p>
          <ul className="mt-1.5 divide-y divide-bordure rounded-lg border border-bordure">
            {assistants.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 text-encre">
                  {a.nom} <span className="text-texte-secondaire">· {a.metier ? libelleMetier(a.metier) : "sans métier"}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCible(a);
                    setNouveau("");
                    setProposer(true);
                    setErreur(null);
                  }}
                  className="rounded-lg border border-bordure px-3 py-1 text-xs font-medium text-encre hover:bg-brume"
                >
                  Changer le métier
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {erreur && !cible && (
        <p role="alert" className="text-sm text-erreur">
          {erreur}
        </p>
      )}

      <Modale
        ouvert={!!cible}
        onFermer={() => envoi === null && setCible(null)}
        titre={`Changer le métier de « ${cible?.nom ?? ""} »`}
        description={`Métier actuel : ${cible?.metier ? libelleMetier(cible.metier) : "aucun"}. Le client ne peut pas le changer lui-même.`}
        largeur="lg"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setCible(null)} disabled={envoi !== null}>
              Annuler
            </Bouton>
            <Bouton onClick={changerMetier} disabled={envoi !== null || !nouveau}>
              {envoi ? "Changement…" : "Confirmer le changement"}
            </Bouton>
          </>
        }
      >
        <div className="space-y-4">
          <ListeDeroulante label="Nouveau métier" value={nouveau} onChange={(e) => setNouveau(e.target.value)}>
            <option value="">Choisir un métier</option>
            {SECTEURS.filter((s) => s.code !== cible?.metier).map((s) => (
              <option key={s.code} value={s.code}>
                {s.libelle}
                {ouverts.includes(s.code) ? "" : " (sera ouvert sur le compte)"}
              </option>
            ))}
          </ListeDeroulante>
          {nouveau && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-bordure p-3">
                <p className="text-sm font-medium text-encre">Ce qui change</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-texte-secondaire">
                  <li>Le métier de l&apos;assistant devient « {libelleMetier(nouveau)} ».</li>
                  <li>« Appliquer un modèle de métier » propose désormais ce modèle.</li>
                  {!ouverts.includes(nouveau) && <li>Ce métier est ouvert sur le compte.</li>}
                  {proposer && <li>Un bandeau et une notification invitent le client à appliquer le nouveau modèle.</li>}
                </ul>
              </div>
              <div className="rounded-lg border border-bordure p-3">
                <p className="text-sm font-medium text-encre">Ce qui est conservé</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-texte-secondaire">
                  <li>Consignes, questions, sujets et outils de l&apos;assistant (rien n&apos;est appliqué sans le client).</li>
                  <li>Canaux reliés, conversations, contacts.</li>
                  <li>Modules du compte : jamais modifiés automatiquement.</li>
                </ul>
              </div>
            </div>
          )}
          <label className="flex items-start gap-2 text-sm text-encre">
            <input type="checkbox" checked={proposer} onChange={(e) => setProposer(e.target.checked)} className="mt-0.5 h-4 w-4 accent-encre" />
            <span>
              Proposer le nouveau modèle à cet assistant
              <span className="block text-xs text-texte-secondaire">Le client choisit ce qu&apos;il reprend ; rien n&apos;est retiré.</span>
            </span>
          </label>
          {erreur && (
            <p role="alert" className="text-sm text-erreur">
              {erreur}
            </p>
          )}
        </div>
      </Modale>
    </div>
  );
}
