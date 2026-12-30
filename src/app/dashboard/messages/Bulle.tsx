"use client";

import { AlertCircle, Bot, Check, CheckCheck, Clock, FileText, History, Lock, Smartphone, UserRound } from "lucide-react";
import { dateHeure, heureMessage, SOURCES_ECHO } from "./format";
import type { MessageVue, NoteVue } from "./types";
import { useLangue, useT } from "@/lib/i18n/contexte";

// Une bulle par message, distinguée par son auteur :
// - contact : à gauche, fond blanc bordé ;
// - assistant IA : à droite, fond bleu pâle, icône du robot ;
// - équipe (depuis AkilAI : boîte de réception, campagne, rappel) : à
//   droite, fond Encre ;
// - équipe depuis le téléphone (écho de l'app WhatsApp Business,
//   Messenger, Instagram) : à droite, fond blanc à bordure Encre ;
// - système : au centre, discret.
// Les notes internes s'affichent dans le fil, en jaune pâle, centrées :
// jamais envoyées au contact.

function StatutLivraison({ statut }: { statut: string | null }) {
  const t = useT();
  if (!statut) return null;
  if (statut === "lu") {
    return (
      <span className="inline-flex items-center gap-0.5 text-bleu-texte">
        <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
        {t("Lu")}
      </span>
    );
  }
  if (statut === "livre") {
    return (
      <span className="inline-flex items-center gap-0.5">
        <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
        {t("Distribué")}
      </span>
    );
  }
  if (statut === "envoye") {
    return (
      <span className="inline-flex items-center gap-0.5">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        {t("Envoyé")}
      </span>
    );
  }
  if (statut === "en_attente" || statut === "en_file") {
    return (
      <span className="inline-flex items-center gap-0.5">
        <Clock className="h-3 w-3" aria-hidden="true" />
        {t("En cours d'envoi")}
      </span>
    );
  }
  if (statut === "non_livre" || statut === "echec") {
    return (
      <span className="inline-flex items-center gap-0.5 font-medium text-erreur">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
        {t("Échec")}
      </span>
    );
  }
  return null;
}

function Media({ message, clair }: { message: MessageVue; clair: boolean }) {
  const t = useT();
  if (message.type === "audio") {
    return (
      <div className="space-y-1.5">
        {message.mediaSigne ? (
          <audio controls preload="none" src={message.mediaSigne} className="h-10 w-60 max-w-full" />
        ) : (
          <p className="text-xs italic opacity-80">{t("Message vocal (fichier indisponible)")}</p>
        )}
        {message.transcription && (
          <p className={`whitespace-pre-wrap text-xs ${clair ? "text-texte-secondaire" : "opacity-85"}`}>
            <span className="font-medium">{t("Transcription : ")}</span>
            {message.transcription}
          </p>
        )}
      </div>
    );
  }
  if (message.type === "image" && message.mediaSigne) {
    return (
      <a href={message.mediaSigne} target="_blank" rel="noopener noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element -- URL signée temporaire du stockage privé */}
        <img src={message.mediaSigne} alt={t("Image envoyée dans la conversation")} className="max-h-72 w-auto max-w-full rounded-lg object-contain" loading="lazy" />
      </a>
    );
  }
  if (message.type === "document" && message.mediaSigne) {
    return (
      <a
        href={message.mediaSigne}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${clair ? "bg-brume text-encre" : "bg-black/10"}`}
      >
        <FileText className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{message.nomFichier || t("Document")}</span>
      </a>
    );
  }
  return null;
}

const LIBELLES_SOURCE: Record<string, string> = {
  dashboard: "boîte de réception",
  app_whatsapp_business: "app WhatsApp Business",
  meta_business_suite: "Messenger / Meta Business Suite",
  app_instagram: "app Instagram",
  facebook: "Facebook",
  campagne: "campagne",
  campagne_test: "test de campagne",
  rappel_rendez_vous: "rappel de rendez-vous automatique",
};

const LIBELLES_NATURE: Record<string, string> = {
  commentaire: "Commentaire public",
  reponse_publique: "Réponse publique",
  reponse_privee: "Réponse privée",
  modele: "Modèle",
};

export function Bulle({ message }: { message: MessageVue }) {
  const t = useT();
  const langue = useLangue();
  if (message.auteur === "systeme") {
    return (
      <div className="flex justify-center">
        <p className="max-w-[85%] rounded-lg bg-bordure/60 px-3 py-1.5 text-center text-xs text-texte-secondaire">
          {message.contenu} · {heureMessage(message.date, langue)}
        </p>
      </div>
    );
  }

  if (message.retire) {
    return (
      <div className={`flex flex-col ${message.direction === "entrant" ? "items-start" : "items-end"}`}>
        <p className="max-w-[85%] rounded-2xl border border-dashed border-bordure px-3.5 py-2 text-sm italic text-texte-secondaire sm:max-w-[70%]">
          {t("Message retiré par le client")}
        </p>
        <p className="mt-1 px-1 text-[11px] text-texte-secondaire">{heureMessage(message.date, langue)}</p>
      </div>
    );
  }

  const entrant = message.direction === "entrant";
  const ia = message.auteur === "ia";
  const aMedia = message.type !== "texte" && Boolean(message.mediaSigne || message.type === "audio");
  // Texte affiché à côté d'un média : la légende, pas le libellé
  // « (image reçue) » ni la transcription déjà montrée sous le vocal.
  const texte =
    message.type === "audio"
      ? message.contenu && message.contenu !== message.transcription && !message.contenu.startsWith("(")
        ? message.contenu
        : null
      : aMedia && message.contenu?.startsWith("(")
        ? null
        : message.contenu;

  const echo = !entrant && !ia && Boolean(message.source && SOURCES_ECHO.includes(message.source));
  const couleur = entrant
    ? "bg-carte text-encre border border-bordure"
    : ia
      ? "bg-bleu-pale text-encre"
      : echo
        ? "bg-carte text-encre border border-encre/60"
        : "bg-encre text-white";
  const detailSource = message.source && LIBELLES_SOURCE[message.source] ? t(LIBELLES_SOURCE[message.source]) : null;
  const auteur = entrant
    ? null
    : ia
      ? { icone: Bot, texte: t("Assistant IA") }
      : echo
        ? { icone: Smartphone, texte: `${t("Depuis le téléphone")}${detailSource ? ` · ${detailSource}` : ""}` }
        : { icone: UserRound, texte: `${t("Équipe")}${detailSource ? ` · ${detailSource}` : ""}` };
  const IconeAuteur = auteur?.icone;

  return (
    <div className={`flex flex-col ${entrant ? "items-start" : "items-end"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-[var(--shadow-carte)] sm:max-w-[70%] ${couleur} ${entrant ? "rounded-bl-md" : "rounded-br-md"}`}>
        {message.nature && (
          <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-70">{t(LIBELLES_NATURE[message.nature] ?? message.nature)}</p>
        )}
        {auteur && IconeAuteur && (
          <p className={`mb-0.5 flex items-center gap-1 text-[11px] font-medium ${ia ? "text-bleu-texte" : echo ? "text-texte-secondaire" : "opacity-85"}`}>
            <IconeAuteur className="h-3 w-3 shrink-0" aria-hidden="true" />
            {auteur.texte}
          </p>
        )}
        <div className="space-y-1.5">
          <Media message={message} clair={entrant || echo || ia} />
          {texte && <p className="whitespace-pre-wrap break-words">{texte}</p>}
        </div>
      </div>
      <span className="mt-1 flex items-center gap-1.5 px-1 text-[11px] text-texte-secondaire">
        {message.importe && (
          <span className="inline-flex items-center gap-0.5" title={t("Message importé de l'historique WhatsApp Business")}>
            <History className="h-3 w-3" aria-hidden="true" />
            {t("importé")}
          </span>
        )}
        {heureMessage(message.date, langue)}
        {!entrant && <StatutLivraison statut={message.statutLivraison} />}
      </span>
    </div>
  );
}

export function BulleNote({ note }: { note: NoteVue }) {
  const t = useT();
  const langue = useLangue();
  return (
    <div className="flex justify-center">
      <div className="w-full max-w-[85%] rounded-lg border border-dashed border-attention/60 bg-attention-pastel/60 px-3.5 py-2 text-sm text-encre sm:max-w-[70%]">
        <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold text-attention-pastel-texte">
          <Lock className="h-3 w-3" aria-hidden="true" />
          {t("Note interne · visible par votre équipe seulement")}
        </p>
        <p className="whitespace-pre-wrap break-words">{note.contenu}</p>
        <p className="mt-1 text-[11px] text-texte-secondaire">{dateHeure(note.created_at, langue)}</p>
      </div>
    </div>
  );
}
