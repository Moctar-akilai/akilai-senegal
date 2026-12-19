import { AlertCircle, Bot, Check, CheckCheck, Clock, FileText, History, Lock, Smartphone, UserRound } from "lucide-react";
import { dateHeure, heureMessage, SOURCES_ECHO } from "./format";
import type { MessageVue, NoteVue } from "./types";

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
  if (!statut) return null;
  if (statut === "lu") {
    return (
      <span className="inline-flex items-center gap-0.5 text-bleu-texte">
        <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
        Lu
      </span>
    );
  }
  if (statut === "livre") {
    return (
      <span className="inline-flex items-center gap-0.5">
        <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
        Distribué
      </span>
    );
  }
  if (statut === "envoye") {
    return (
      <span className="inline-flex items-center gap-0.5">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        Envoyé
      </span>
    );
  }
  if (statut === "en_attente" || statut === "en_file") {
    return (
      <span className="inline-flex items-center gap-0.5">
        <Clock className="h-3 w-3" aria-hidden="true" />
        En cours d&apos;envoi
      </span>
    );
  }
  if (statut === "non_livre" || statut === "echec") {
    return (
      <span className="inline-flex items-center gap-0.5 font-medium text-erreur">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
        Échec
      </span>
    );
  }
  return null;
}

function Media({ message, clair }: { message: MessageVue; clair: boolean }) {
  if (message.type === "audio") {
    return (
      <div className="space-y-1.5">
        {message.mediaSigne ? (
          <audio controls preload="none" src={message.mediaSigne} className="h-10 w-60 max-w-full" />
        ) : (
          <p className="text-xs italic opacity-80">Message vocal (fichier indisponible)</p>
        )}
        {message.transcription && (
          <p className={`whitespace-pre-wrap text-xs ${clair ? "text-texte-secondaire" : "opacity-85"}`}>
            <span className="font-medium">Transcription : </span>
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
        <img src={message.mediaSigne} alt="Image envoyée dans la conversation" className="max-h-72 w-auto max-w-full rounded-lg object-contain" loading="lazy" />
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
        <span className="min-w-0 truncate">{message.nomFichier || "Document"}</span>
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
  if (message.auteur === "systeme") {
    return (
      <div className="flex justify-center">
        <p className="max-w-[85%] rounded-lg bg-bordure/60 px-3 py-1.5 text-center text-xs text-texte-secondaire">
          {message.contenu} · {heureMessage(message.date)}
        </p>
      </div>
    );
  }

  if (message.retire) {
    return (
      <div className={`flex flex-col ${message.direction === "entrant" ? "items-start" : "items-end"}`}>
        <p className="max-w-[85%] rounded-2xl border border-dashed border-bordure px-3.5 py-2 text-sm italic text-texte-secondaire sm:max-w-[70%]">
          Message retiré par le client
        </p>
        <p className="mt-1 px-1 text-[11px] text-texte-secondaire">{heureMessage(message.date)}</p>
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
  const detailSource = message.source && LIBELLES_SOURCE[message.source] ? LIBELLES_SOURCE[message.source] : null;
  const auteur = entrant
    ? null
    : ia
      ? { icone: Bot, texte: "Assistant IA" }
      : echo
        ? { icone: Smartphone, texte: `Depuis le téléphone${detailSource ? ` · ${detailSource}` : ""}` }
        : { icone: UserRound, texte: `Équipe${detailSource ? ` · ${detailSource}` : ""}` };
  const IconeAuteur = auteur?.icone;

  return (
    <div className={`flex flex-col ${entrant ? "items-start" : "items-end"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-[var(--shadow-carte)] sm:max-w-[70%] ${couleur} ${entrant ? "rounded-bl-md" : "rounded-br-md"}`}>
        {message.nature && (
          <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-70">{LIBELLES_NATURE[message.nature]}</p>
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
          <span className="inline-flex items-center gap-0.5" title="Message importé de l'historique WhatsApp Business">
            <History className="h-3 w-3" aria-hidden="true" />
            importé
          </span>
        )}
        {heureMessage(message.date)}
        {!entrant && <StatutLivraison statut={message.statutLivraison} />}
      </span>
    </div>
  );
}

export function BulleNote({ note }: { note: NoteVue }) {
  return (
    <div className="flex justify-center">
      <div className="w-full max-w-[85%] rounded-lg border border-dashed border-attention/60 bg-attention-pastel/60 px-3.5 py-2 text-sm text-encre sm:max-w-[70%]">
        <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold text-attention-pastel-texte">
          <Lock className="h-3 w-3" aria-hidden="true" />
          Note interne · visible par votre équipe seulement
        </p>
        <p className="whitespace-pre-wrap break-words">{note.contenu}</p>
        <p className="mt-1 text-[11px] text-texte-secondaire">{dateHeure(note.created_at)}</p>
      </div>
    </div>
  );
}
