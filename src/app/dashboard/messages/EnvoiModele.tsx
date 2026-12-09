"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileStack, Lock, X } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { messageHorsFenetre } from "@/lib/canaux/boite";
import { LIBELLE_CATEGORIE, remplirCorps, variablesDuCorps } from "@/lib/whatsapp/modeles-commun";
import { libelleCredits } from "@/lib/credits/credits-commun";
import { ApercuWhatsApp } from "../modeles/ModelesWhatsApp";
import type { ConversationDetail, ModeleEnvoyable } from "./types";

// Prénom probable du contact (premier mot du nom, sans « @ »).
function prenomDuContact(nom: string | null) {
  const premier = (nom ?? "").trim().split(/\s+/)[0] ?? "";
  return premier.startsWith("@") ? "" : premier;
}

function valeursInitiales(modele: ModeleEnvoyable, nomContact: string | null) {
  const prenom = prenomDuContact(nomContact);
  return Object.fromEntries(
    variablesDuCorps(modele.corps).map((n) => [n, n === "prenom" || n === "first_name" ? prenom : ""])
  ) as Record<string, string>;
}

// Fenêtre de 24 h fermée sur WhatsApp : seul un modèle approuvé peut partir.
export function EnvoiModele({ conversation }: { conversation: ConversationDetail }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [modeleId, setModeleId] = useState(conversation.modeles[0]?.id ?? "");
  const modele = conversation.modeles.find((m) => m.id === modeleId) ?? null;
  const [valeurs, setValeurs] = useState<Record<string, string>>(() =>
    modele ? valeursInitiales(modele, conversation.contact.nom) : {}
  );
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const noms = modele ? variablesDuCorps(modele.corps) : [];
  const marketingInterdit = modele?.categorie === "marketing" && conversation.consentementMarketing !== "oui";
  const incomplet = noms.some((n) => !valeurs[n]?.trim());

  function choisir(id: string) {
    setModeleId(id);
    const m = conversation.modeles.find((x) => x.id === id);
    setValeurs(m ? valeursInitiales(m, conversation.contact.nom) : {});
    setErreur(null);
  }

  async function envoyer() {
    if (!modele || envoi) return;
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard("conversation.envoyerModele", {
      conversationId: conversation.id,
      modeleId: modele.id,
      valeurs,
    });
    setEnvoi(false);
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    setOuvert(false);
    router.refresh();
  }

  const bandeau = (
    <div className="flex items-start gap-2 text-xs text-texte-secondaire">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <p className="flex-1">{messageHorsFenetre(conversation.canal)}</p>
    </div>
  );

  if (!ouvert) {
    return (
      <div className="shrink-0 space-y-2 border-t border-bordure bg-carte px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {bandeau}
        {conversation.modeles.length > 0 ? (
          <button
            type="button"
            onClick={() => setOuvert(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-argile-forte px-3 py-2 text-sm font-medium text-white hover:bg-argile"
          >
            <FileStack className="h-4 w-4" aria-hidden="true" /> Envoyer un modèle
          </button>
        ) : (
          <p className="text-xs text-texte-secondaire">
            Aucun modèle approuvé pour ce numéro.{" "}
            <Link href="/dashboard/modeles" className="font-medium text-encre underline">
              Créer un modèle
            </Link>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="max-h-[70dvh] shrink-0 overflow-y-auto border-t border-bordure bg-carte px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium text-encre">Envoyer un modèle</p>
        <button type="button" onClick={() => setOuvert(false)} className="rounded p-1 text-texte-secondaire hover:text-encre" aria-label="Fermer">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_280px]">
        <div className="space-y-3">
          <select
            value={modeleId}
            onChange={(e) => choisir(e.target.value)}
            className="w-full rounded-lg border border-bordure bg-white px-3 py-2 text-base sm:text-sm"
            aria-label="Modèle"
          >
            {conversation.modeles.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nom} · {LIBELLE_CATEGORIE[m.categorie]}
              </option>
            ))}
          </select>
          {noms.map((n) => (
            <div key={n}>
              <label className="mb-1 block text-xs font-medium text-encre">{n}</label>
              <input
                value={valeurs[n] ?? ""}
                maxLength={250}
                onChange={(e) => setValeurs((v) => ({ ...v, [n]: e.target.value }))}
                placeholder={modele?.variables.find((v) => v.nom === n)?.exemple}
                className="w-full rounded-lg border border-bordure bg-white px-3 py-2 text-base outline-none focus:border-argile-forte sm:text-sm"
              />
            </div>
          ))}
          {modele && (
            <p className="text-xs text-texte-secondaire">
              Catégorie : {LIBELLE_CATEGORIE[modele.categorie]}. Meta facture l&apos;envoi de ce message
              {typeof modele.credits === "number" ? ` (coût : ${libelleCredits(modele.credits)})` : ""}. Si le client répond, la
              conversation se rouvre normalement pendant 24 h.
            </p>
          )}
          {marketingInterdit && (
            <p className="rounded-lg bg-attention-pastel px-3 py-2 text-xs text-attention-pastel-texte">
              Modèle marketing : ce contact n&apos;a pas donné son accord. Enregistrez son accord sur sa fiche (CRM) ou choisissez un
              modèle utilitaire.
            </p>
          )}
        </div>
        {modele && (
          <ApercuWhatsApp
            entete={modele.entete}
            corps={remplirCorps(modele.corps, Object.fromEntries(noms.map((n) => [n, valeurs[n]?.trim() || `[${n}]`])))}
            pied={modele.pied}
            boutons={modele.boutons}
          />
        )}
      </div>

      {erreur && (
        <p className="mt-3 rounded-lg bg-erreur-pastel px-3 py-2 text-xs text-erreur-pastel-texte" role="alert">
          {erreur}
        </p>
      )}
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={envoyer}
          disabled={envoi || !modele || incomplet || marketingInterdit}
          className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
        >
          {envoi ? "Envoi…" : "Envoyer le modèle"}
        </button>
      </div>
    </div>
  );
}
