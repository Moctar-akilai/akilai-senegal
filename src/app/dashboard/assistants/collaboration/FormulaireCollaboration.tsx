"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bouton, Carte, Champ, EnTeteCarte, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { LIBELLES_CANAL_RECOMMANDATION, MAX_DESCRIPTION_COLLABORATION, type CanalRecommandation, type StatistiquesRecommandations } from "@/lib/assistant/collaboration-commun";

type AssistantVue = {
  id: string;
  nom: string;
  metier: string | null;
  actif: boolean;
  participe: boolean;
  description: string;
  canal: CanalRecommandation | null;
  exemple: string | null;
};

function Interrupteur({ actif, onChange, libelle }: { actif: boolean; onChange: (v: boolean) => void; libelle: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={actif}
      aria-label={libelle}
      onClick={() => onChange(!actif)}
      className={`relative h-6 w-11 shrink-0 rounded-full p-0 transition-colors ${actif ? "bg-encre" : "bg-bordure"}`}
    >
      <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-carte transition-transform ${actif ? "translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}

export function FormulaireCollaboration({ actifInitial, assistants, statistiques }: { actifInitial: boolean; assistants: AssistantVue[]; statistiques: StatistiquesRecommandations }) {
  const router = useRouter();
  const [actif, setActif] = useState(actifInitial);
  const [lignes, setLignes] = useState(assistants);
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);

  function maj(id: string, partiel: Partial<AssistantVue>) {
    setLignes((l) => l.map((a) => (a.id === id ? { ...a, ...partiel } : a)));
    setMessage(null);
  }

  async function enregistrer() {
    setEnvoi(true);
    setMessage(null);
    const res = await ecrireDashboard("collaboration.enregistrer", { actif, assistants: lignes.map((a) => ({ id: a.id, participe: a.participe, description: a.description })) });
    setEnvoi(false);
    if (!res.ok) {
      setMessage({ ok: false, texte: res.error });
      return;
    }
    setMessage({ ok: true, texte: "Enregistré." });
    router.refresh();
  }

  const participants = lignes.filter((a) => a.participe && a.actif && a.canal);
  return (
    <div className="space-y-5">
      <Carte>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-medium text-encre">Les assistants peuvent se recommander entre eux</p>
            <p className="mt-1 text-sm text-texte-secondaire">Désactivé par défaut. Le contact reste commun à votre entreprise : l&apos;assistant suivant voit sa fiche, sa mémoire et le résumé des échanges, avec la recommandation.</p>
          </div>
          <Interrupteur actif={actif} onChange={(v) => { setActif(v); setMessage(null); }} libelle="Activer la collaboration entre assistants" />
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Assistants" description="Choisissez ceux qui peuvent se recommander entre eux et décrivez en une phrase ce que chacun gère." />
        {lignes.length < 2 && <p className="text-sm text-texte-secondaire">Il faut au moins deux assistants pour qu&apos;ils se recommandent.</p>}
        <ul className="space-y-4">
          {lignes.map((a) => (
            <li key={a.id} className={`rounded-lg border border-bordure p-4 ${actif ? "" : "opacity-60"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-encre">{a.nom}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {a.metier && <Pastille ton="neutre">{a.metier}</Pastille>}
                    {!a.actif && <Pastille ton="attention">Inactif</Pastille>}
                    {a.canal ? <Pastille ton="succes">{LIBELLES_CANAL_RECOMMANDATION[a.canal]}</Pastille> : <Pastille ton="attention">Aucun canal en ligne</Pastille>}
                  </div>
                </div>
                <label className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-texte-secondaire">{a.participe ? "Participe" : "Ne participe pas"}</span>
                  <Interrupteur actif={a.participe} onChange={(v) => maj(a.id, { participe: v })} libelle={`${a.nom} participe à la collaboration`} />
                </label>
              </div>
              <div className="mt-3">
                <Champ
                  label="Ce qu'il gère"
                  value={a.description}
                  maxLength={MAX_DESCRIPTION_COLLABORATION}
                  onChange={(e) => maj(a.id, { description: e.target.value })}
                  placeholder="Exemple : réservations de chambres et informations sur l'hôtel"
                />
              </div>
              {a.exemple && (
                <p className="mt-2 break-all text-xs text-texte-secondaire">
                  Lien donné aux clients : {a.canal === "whatsapp" ? `${a.exemple.split("?")[0]} (message pré-rempli « Bonjour, je viens de la part de … »)` : `${a.exemple} (le client écrit lui-même)`}
                </p>
              )}
            </li>
          ))}
        </ul>
        {actif && lignes.length >= 2 && participants.length < 2 && (
          <p className="mt-3 text-sm text-attention-pastel-texte">Au moins deux assistants actifs, participants et reliés à un canal en ligne sont nécessaires.</p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Bouton onClick={enregistrer} disabled={envoi}>
            {envoi ? "Enregistrement…" : "Enregistrer"}
          </Bouton>
          {message && (
            <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-succes-pastel-texte" : "text-erreur"}`}>
              {message.texte}
            </p>
          )}
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Résultats des 30 derniers jours" />
        {statistiques.envoyees === 0 ? (
          <p className="text-sm text-texte-secondaire">Pas encore de recommandation.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-brume p-3">
                <p className="text-xs text-texte-secondaire">Recommandations envoyées</p>
                <p className="font-display text-2xl font-semibold text-encre">{statistiques.envoyees}</p>
              </div>
              <div className="rounded-lg bg-brume p-3">
                <p className="text-xs text-texte-secondaire">Conversations ouvertes grâce à elles</p>
                <p className="font-display text-2xl font-semibold text-encre">{statistiques.ouvertes}</p>
              </div>
            </div>
            <ul className="mt-3 divide-y divide-bordure text-sm">
              {statistiques.parAssistant.map((s) => (
                <li key={s.nom} className="flex justify-between gap-3 py-2">
                  <span className="text-encre">{s.nom}</span>
                  <span className="text-texte-secondaire">
                    {s.envoyees} envoyée{s.envoyees > 1 ? "s" : ""} · {s.ouvertes} ouverte{s.ouvertes > 1 ? "s" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Carte>
    </div>
  );
}
