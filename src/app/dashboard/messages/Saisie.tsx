"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Lock, Paperclip, SendHorizontal, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { messageHorsFenetre } from "@/lib/canaux/boite";
import type { ConversationDetail } from "./types";
import { EnvoiModele } from "./EnvoiModele";
import { BoutonReponsesRapides, useReponsesRapidesSaisie } from "./ReponsesRapides";
import { afficherErreur } from "@/components/ui";
import { useT } from "@/lib/i18n/contexte";


function taille(octets: number) {
  return octets >= 1024 * 1024 ? `${(octets / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(octets / 1024))} Ko`;
}

export function Saisie({ conversation }: { conversation: ConversationDetail }) {
  const tr = useT();
  const router = useRouter();
  const [texte, setTexte] = useState("");
  const [fichier, setFichier] = useState<File | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const setErreur = afficherErreur;
  const champ = useRef<HTMLTextAreaElement>(null);
  const selecteur = useRef<HTMLInputElement>(null);
  const rapides = useReponsesRapidesSaisie(texte, setTexte, champ);

  // La fenêtre se referme d'elle-même à son échéance, sans recharger.
  // (Le texte en cours de saisie est conservé si un nouveau message arrive.)
  const [echeanceDepassee, setEcheanceDepassee] = useState<string | null>(null);
  useEffect(() => {
    const fin = conversation.finFenetre;
    if (!conversation.dansFenetre || !fin) return;
    const reste = new Date(fin).getTime() - Date.now();
    const t = setTimeout(() => setEcheanceDepassee(fin), Math.max(0, Math.min(reste, 2 ** 31 - 1)));
    return () => clearTimeout(t);
  }, [conversation.dansFenetre, conversation.finFenetre]);
  const fenetreOuverte = conversation.dansFenetre && echeanceDepassee !== conversation.finFenetre;

  if (!conversation.peutRepondre) {
    return (
      <p className="shrink-0 border-t border-bordure bg-carte px-4 py-3 text-xs text-texte-secondaire">
        {conversation.canal === "whatsapp"
          ? tr("Le numéro de cette conversation n'est plus connecté : impossible de répondre d'ici.")
          : tr("Ce compte n'est plus connecté (ou doit être reconnecté dans les Paramètres) : impossible de répondre d'ici.")}
      </p>
    );
  }
  if (!fenetreOuverte && conversation.canal === "whatsapp") {
    return <EnvoiModele key={conversation.id} conversation={conversation} />;
  }
  if (!fenetreOuverte) {
    return (
      <div className="flex shrink-0 items-start gap-2 border-t border-bordure bg-carte px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-xs text-texte-secondaire">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <p>{tr(messageHorsFenetre(conversation.canal))}</p>
      </div>
    );
  }

  const typesAcceptes = conversation.mediasSortants.flatMap((m) => m.typesMime);

  function choisir(f: File | undefined) {
    setErreur(null);
    if (!f) return;
    const regle = conversation.mediasSortants.find((m) => m.typesMime.includes(f.type));
    if (!regle) {
      setErreur(tr(
        conversation.canal === "whatsapp"
          ? "Type de fichier non accepté : image JPEG ou PNG, PDF, Word, Excel, PowerPoint ou texte."
          : conversation.canal === "instagram"
            ? "Type de fichier non accepté : image JPEG ou PNG seulement."
            : "Type de fichier non accepté : image JPEG, PNG ou GIF, ou PDF."
      ));
      return;
    }
    if (f.size > regle.tailleMaxOctets) {
      setErreur(tr("Fichier trop lourd ({taille}) : {max} au plus pour ce type.", { taille: taille(f.size), max: taille(regle.tailleMaxOctets) }));
      return;
    }
    setFichier(f);
  }

  async function envoyer() {
    const corps = texte.trim();
    if ((!corps && !fichier) || envoi) return;
    setEnvoi(true);
    setErreur(null);
    try {
      let pieceJointe: { chemin: string; nomFichier: string } | null = null;
      if (fichier) {
        // 1. URL d'envoi signée (le serveur vérifie type, taille et
        //    conversation) ; 2. envoi direct du fichier au stockage privé.
        const prep = await ecrireDashboard<{ bucket: string; chemin: string; jeton: string }>(
          "conversation.preparerPieceJointe",
          { conversationId: conversation.id, typeMime: fichier.type, taille: fichier.size }
        );
        if (!prep.ok) throw new Error(prep.error);
        const { error } = await createClient()
          .storage.from(prep.data.bucket)
          .uploadToSignedUrl(prep.data.chemin, prep.data.jeton, fichier, { contentType: fichier.type });
        if (error) throw new Error(tr("L'envoi du fichier a échoué. Réessayez."));
        pieceJointe = { chemin: prep.data.chemin, nomFichier: fichier.name };
      }
      const r = await ecrireDashboard("conversation.repondre", { conversationId: conversation.id, texte: corps, pieceJointe });
      if (!r.ok) throw new Error(r.error);
      setTexte("");
      setFichier(null);
      if (selecteur.current) selecteur.current.value = "";
      router.refresh();
      champ.current?.focus();
    } catch (e) {
      setErreur(e instanceof Error ? tr(e.message) : tr("Le message n'a pas pu être envoyé."));
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div className="shrink-0 border-t border-bordure bg-carte px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 sm:px-4">
      {fichier && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-bordure bg-brume px-3 py-2 text-xs text-encre">
          <FileText className="h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{fichier.name}</span>
          <span className="shrink-0 text-texte-secondaire">{taille(fichier.size)}</span>
          <button
            type="button"
            onClick={() => {
              setFichier(null);
              if (selecteur.current) selecteur.current.value = "";
            }}
            className="rounded p-0.5 text-texte-secondaire hover:text-encre"
            aria-label={tr("Retirer la pièce jointe")}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      <form
        className="relative flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          envoyer();
        }}
      >
        <input
          ref={selecteur}
          type="file"
          accept={typesAcceptes.join(",")}
          className="hidden"
          onChange={(e) => choisir(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => selecteur.current?.click()}
          disabled={envoi || typesAcceptes.length === 0}
          className="mb-0.5 rounded-lg p-2 text-texte-secondaire transition-colors hover:bg-bordure/60 hover:text-encre disabled:opacity-50"
          aria-label={tr("Joindre une image ou un document")}
          title={tr("Joindre une image ou un document")}
        >
          <Paperclip className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
        </button>
        <BoutonReponsesRapides desactive={envoi} onChoisir={(r) => rapides.inserer(r, false)} />
        {rapides.menu}
        <textarea
          ref={champ}
          {...rapides.proprietesChamp}
          value={texte}
          onChange={(e) => {
            setTexte(e.target.value);
            rapides.lireCurseur();
          }}
          onKeyDown={(e) => {
            if (rapides.gererTouche(e)) return;
            // Entrée envoie sur ordinateur ; Maj+Entrée va à la ligne.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
              e.preventDefault();
              envoyer();
            }
          }}
          rows={1}
          maxLength={conversation.longueurMax}
          placeholder={tr("Écrire au client… (« / » : réponses rapides)")}
          aria-label={tr("Votre réponse")}
          className="field-sizing-content max-h-36 min-h-10 flex-1 resize-none rounded-lg border border-bordure bg-brume px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
        />
        <button
          type="submit"
          disabled={envoi || (!texte.trim() && !fichier)}
          className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-encre text-white transition-colors hover:bg-encre-survol disabled:opacity-40"
          aria-label={tr("Envoyer")}
        >
          <SendHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
      <p className="mt-1 px-1 text-[11px] text-texte-secondaire">
        {envoi ? tr("Envoi…") : conversation.iaActive ? tr("Votre réponse mettra l'assistant en pause sur cette conversation.") : " "}
      </p>
    </div>
  );
}
