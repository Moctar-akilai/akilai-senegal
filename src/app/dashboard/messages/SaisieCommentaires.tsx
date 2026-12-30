"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Globe, Lock, Mail } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { dateHeure } from "./format";
import type { ConversationDetail } from "./types";
import { BoutonReponsesRapides, useReponsesRapidesSaisie } from "./ReponsesRapides";
import { afficherErreur } from "@/components/ui";
import { useLangue, useT } from "@/lib/i18n/contexte";

// Réponse à un commentaire Facebook ou Instagram : publique (sous le
// commentaire) ou privée (Messenger / Direct). Meta n'autorise qu'UNE
// réponse privée par commentaire, dans les 7 jours : le bouton se bloque
// ensuite (le serveur et la base le vérifient aussi).
export function SaisieCommentaires({ conversation }: { conversation: ConversationDetail }) {
  const t = useT();
  const langue = useLangue();
  const router = useRouter();
  const commentaires = conversation.commentaires;
  const [choisi, setChoisi] = useState<string | null>(null);
  const [texte, setTexte] = useState("");
  const [envoi, setEnvoi] = useState<"public" | "prive" | null>(null);
  const setErreur = afficherErreur;
  const [maintenant] = useState(() => Date.now());
  const champ = useRef<HTMLTextAreaElement>(null);
  const rapides = useReponsesRapidesSaisie(texte, setTexte, champ);

  if (!conversation.peutRepondre) {
    return (
      <p className="shrink-0 border-t border-bordure bg-carte px-4 py-3 text-xs text-texte-secondaire">
        {t("Ce compte n'est plus connecté (ou doit être reconnecté dans les Paramètres) : impossible de répondre d'ici.")}
      </p>
    );
  }
  if (commentaires.length === 0) return null;

  const cible = commentaires.find((c) => c.id === choisi) ?? commentaires[commentaires.length - 1];
  const priveeExpiree = new Date(cible.limitePrivee).getTime() <= maintenant;
  const priveeImpossible = cible.reponsePriveeEnvoyee || priveeExpiree;
  const raisonPrivee = cible.reponsePriveeEnvoyee
    ? t("Réponse privée déjà envoyée pour ce commentaire (une seule autorisée).")
    : priveeExpiree
      ? t("Plus de 7 jours : la réponse privée n'est plus possible.")
      : t("Réponse privée possible jusqu'au {date} (une seule).", { date: dateHeure(cible.limitePrivee, langue) });

  async function envoyer(mode: "public" | "prive") {
    const corps = texte.trim();
    if (!corps || envoi) return;
    setEnvoi(mode);
    setErreur(null);
    const r = await ecrireDashboard(mode === "public" ? "commentaire.repondrePublic" : "commentaire.repondrePrive", {
      commentaireId: cible.id,
      texte: corps,
    });
    setEnvoi(null);
    if (!r.ok) {
      setErreur(t(r.error));
      router.refresh();
      return;
    }
    setTexte("");
    router.refresh();
  }

  return (
    <div className="shrink-0 border-t border-bordure bg-carte px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 sm:px-4">
      {commentaires.length > 1 && (
        <label className="mb-2 block text-xs text-texte-secondaire">
          {t("Répondre au commentaire")}
          <select
            value={cible.id}
            onChange={(e) => setChoisi(e.target.value)}
            className="mt-1 w-full rounded-lg border border-bordure bg-white px-3 py-2 text-base text-encre outline-none focus:border-bleu sm:text-sm"
          >
            {commentaires.map((c) => (
              <option key={c.id} value={c.id}>
                {dateHeure(c.date, langue)} — {(c.texte ?? t("(sans texte)")).slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="relative flex items-end gap-2">
      <BoutonReponsesRapides desactive={envoi !== null} onChoisir={(r) => rapides.inserer(r, false)} />
      {rapides.menu}
      <textarea
        ref={champ}
        {...rapides.proprietesChamp}
        value={texte}
        onKeyDown={(e) => {
          rapides.gererTouche(e);
        }}
        onChange={(e) => {
          setTexte(e.target.value);
          rapides.lireCurseur();
        }}
        rows={2}
        maxLength={1000}
        placeholder={t("Votre réponse… (« / » : réponses rapides)")}
        aria-label={t("Votre réponse au commentaire")}
        className="field-sizing-content max-h-36 min-h-16 min-w-0 flex-1 resize-none rounded-lg border border-bordure bg-brume px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
      />
      </div>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={() => envoyer("public")}
          disabled={!texte.trim() || envoi !== null}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-encre px-3 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50 sm:w-auto"
        >
          <Globe className="h-4 w-4" aria-hidden="true" />
          {envoi === "public" ? t("Publication…") : t("Répondre publiquement")}
        </button>
        <button
          type="button"
          onClick={() => envoyer("prive")}
          disabled={!texte.trim() || envoi !== null || priveeImpossible}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-bordure px-3 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50 sm:w-auto"
        >
          {priveeImpossible ? <Lock className="h-4 w-4" aria-hidden="true" /> : <Mail className="h-4 w-4" aria-hidden="true" />}
          {envoi === "prive" ? t("Envoi…") : t("Répondre en privé")}
        </button>
      </div>
      <p className="mt-1 px-1 text-[11px] text-texte-secondaire">
        {raisonPrivee}
        {conversation.iaActive ? ` ${t("Votre réponse mettra l'assistant en pause sur ce fil.")}` : ""}
      </p>
    </div>
  );
}
