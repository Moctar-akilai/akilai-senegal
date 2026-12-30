"use client";

import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { Bookmark, Globe2, Heart, MessageCircle, Music2, Play, Repeat2, Send, Share2, ThumbsUp } from "lucide-react";
import type { FormatPublication, Reseau } from "@/lib/canaux/publication/types";
import { useT } from "@/lib/i18n/contexte";

// Aperçu approché d'une publication telle qu'elle apparaîtra sur chaque
// réseau (fil Instagram, story, Reel, post Facebook ou LinkedIn, vidéo ou
// Short YouTube, TikTok). Rendu indicatif : chaque application a ses propres
// marges et coupures de texte.

export type MediaApercu = { type: "image" | "video"; url: string | null };

function Media({ media, className }: { media: MediaApercu | undefined; className: string }) {
  if (!media?.url) return <div className={`flex items-center justify-center bg-bordure text-xs text-texte-secondaire ${className}`}>Aucun média</div>;
  if (media.type === "video") return <video src={`${media.url}#t=0.5`} preload="metadata" muted playsInline className={`bg-encre object-cover ${className}`} />;
  // eslint-disable-next-line @next/next/no-img-element -- URL signée temporaire
  return <img src={media.url} alt="" className={`object-cover ${className}`} />;
}

// Avatar stocké du compte choisi (URL signée), transmis sans le passer à
// chaque gabarit de réseau.
const AvatarApercu = createContext<string | null>(null);

function Avatar({ nom, sombre = false }: { nom: string; sombre?: boolean }) {
  const url = useContext(AvatarApercu);
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- URL signée de notre stockage
    return <img src={url} alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-full bg-bordure object-cover" />;
  }
  return (
    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${sombre ? "bg-white/20 text-white" : "bg-encre text-white"}`}>
      {nom.slice(0, 1).toUpperCase()}
    </span>
  );
}

// Texte coupé comme dans les fils (« … plus »).
function Coupe({ texte, lignes, suite }: { texte: string; lignes: number; suite: string }) {
  const morceaux = texte.split("\n");
  const court = morceaux.slice(0, lignes).join("\n");
  const coupe = morceaux.length > lignes || court.length > lignes * 60;
  return (
    <span className="whitespace-pre-line">
      {coupe ? `${court.slice(0, lignes * 60)}… ` : court}
      {coupe && <span className="text-texte-secondaire">{suite}</span>}
    </span>
  );
}

// Cadre de téléphone pour les formats verticaux (story, Reel, Short, TikTok).
function Telephone({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[272px] rounded-[2.25rem] border-[7px] border-nuit bg-nuit p-0 shadow-[var(--shadow-flottant)]">
      <div className="relative overflow-hidden rounded-[1.75rem]">
        <span className="absolute left-1/2 top-2 z-10 h-4 w-20 -translate-x-1/2 rounded-full bg-nuit" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

function Vertical({ media, nom, texte, reseau, titre, format }: { media: MediaApercu | undefined; nom: string; texte: string; reseau: Reseau; titre?: string; format: FormatPublication }) {
  return (
    <Telephone>
      <div className="relative aspect-[9/19.5] w-full bg-encre text-white">
        <Media media={media} className="absolute inset-0 h-full w-full" />
        {format === "story" ? (
          <div className="absolute inset-x-0 top-0 p-3 pt-8">
            <div className="mb-2 h-0.5 rounded bg-white/60" />
            <p className="flex items-center gap-2 text-xs font-semibold">
              <Avatar nom={nom} sombre /> {nom}
            </p>
          </div>
        ) : (
          <div className="absolute inset-x-0 bottom-0 bg-black/45 p-3 pr-12">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Avatar nom={nom} sombre /> {reseau === "youtube" || reseau === "tiktok" ? `@${nom.toLowerCase().replace(/\s+/g, "")}` : nom}
            </p>
            {titre && <p className="mt-1 line-clamp-2 text-sm font-semibold">{titre}</p>}
            {texte && <p className="mt-1 line-clamp-3 whitespace-pre-line text-xs">{texte}</p>}
            {reseau === "tiktok" && (
              <p className="mt-1 flex items-center gap-1 text-[11px]">
                <Music2 className="h-3 w-3" aria-hidden="true" /> son original
              </p>
            )}
          </div>
        )}
        {format !== "story" && (
          <div className="absolute bottom-24 right-2 flex flex-col items-center gap-4">
            <Heart className="h-6 w-6" aria-hidden="true" />
            <MessageCircle className="h-6 w-6" aria-hidden="true" />
            <Share2 className="h-6 w-6" aria-hidden="true" />
          </div>
        )}
      </div>
    </Telephone>
  );
}

export function Apercu({ avatarUrl = null, ...props }: ComponentProps<typeof ApercuReseau> & { avatarUrl?: string | null }) {
  return (
    <AvatarApercu.Provider value={avatarUrl}>
      <ApercuReseau {...props} />
    </AvatarApercu.Provider>
  );
}

function ApercuReseau({
  reseau,
  format,
  texte,
  medias,
  nom,
  titre,
  miniature,
  profil = false,
}: {
  // Compte LinkedIn personnel (profil) plutôt qu'une page.
  profil?: boolean;
  reseau: Reseau;
  format: FormatPublication;
  texte: string;
  medias: MediaApercu[];
  nom: string;
  titre?: string;
  miniature?: MediaApercu;
}) {
  const tr = useT();
  const premier = medias[0];

  if (format === "story" || format === "reel" || format === "short" || reseau === "tiktok") {
    return <Vertical media={premier} nom={nom} texte={format === "story" ? "" : texte} reseau={reseau} titre={reseau === "youtube" || reseau === "tiktok" ? titre : undefined} format={format} />;
  }

  if (reseau === "instagram") {
    return (
      <div className="mx-auto w-full max-w-[340px] overflow-hidden rounded-lg border border-bordure bg-white text-[13px] text-encre">
        <p className="flex items-center gap-2 p-2 font-semibold">
          <Avatar nom={nom} /> {nom}
        </p>
        <div className="relative">
          <Media media={premier} className="aspect-[4/5] w-full" />
          {medias.length > 1 && <span className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">1/{medias.length}</span>}
        </div>
        <div className="flex items-center gap-3 p-2">
          <Heart className="h-5 w-5" aria-hidden="true" />
          <MessageCircle className="h-5 w-5" aria-hidden="true" />
          <Send className="h-5 w-5" aria-hidden="true" />
          <Bookmark className="ml-auto h-5 w-5" aria-hidden="true" />
        </div>
        <p className="px-2 pb-3">
          <span className="font-semibold">{nom} </span>
          <Coupe texte={texte} lignes={2} suite="plus" />
        </p>
      </div>
    );
  }

  if (reseau === "facebook" || reseau === "linkedin") {
    const linkedin = reseau === "linkedin";
    return (
      <div className="mx-auto w-full max-w-[380px] overflow-hidden rounded-lg border border-bordure bg-white text-[13px] text-encre">
        <div className="flex items-center gap-2 p-3">
          <Avatar nom={nom} />
          <div>
            <p className="font-semibold">{nom}</p>
            <p className="flex items-center gap-1 text-[11px] text-texte-secondaire">
              {linkedin ? (profil ? tr("Votre titre · À l'instant") : tr("Abonnés · À l'instant")) : tr("À l'instant")} · <Globe2 className="h-3 w-3" aria-hidden="true" />
            </p>
          </div>
        </div>
        {texte && (
          <p className="px-3 pb-2">
            <Coupe texte={texte} lignes={linkedin ? 3 : 5} suite={linkedin ? tr("…voir plus") : tr("Voir plus")} />
          </p>
        )}
        {medias.length > 0 && (
          <div className={`grid gap-0.5 ${medias.length > 1 ? "grid-cols-2" : ""}`}>
            {medias.slice(0, 4).map((m, i) => (
              <Media key={i} media={m} className={medias.length > 1 ? "aspect-square w-full" : linkedin ? "aspect-[1.91/1] w-full" : "aspect-[4/5] w-full"} />
            ))}
          </div>
        )}
        <div className="flex justify-around border-t border-bordure p-2 text-xs text-texte-secondaire">
          <span className="flex items-center gap-1">
            <ThumbsUp className="h-4 w-4" aria-hidden="true" /> {tr("J'aime")}
          </span>
          <span className="flex items-center gap-1">
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> {tr("Commenter")}
          </span>
          <span className="flex items-center gap-1">
            {linkedin ? <Repeat2 className="h-4 w-4" aria-hidden="true" /> : <Share2 className="h-4 w-4" aria-hidden="true" />} {linkedin ? tr("Republier") : tr("Partager")}
          </span>
        </div>
      </div>
    );
  }

  // Vidéo YouTube.
  return (
    <div className="mx-auto w-full max-w-[380px] text-[13px] text-encre">
      <div className="relative overflow-hidden rounded-lg">
        <Media media={miniature?.url ? miniature : premier} className="aspect-video w-full" />
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="rounded-xl bg-[#ff0000] px-3 py-1.5 text-white">
            <Play className="h-5 w-5" fill="currentColor" aria-hidden="true" />
          </span>
        </span>
      </div>
      <div className="mt-2 flex gap-2">
        <Avatar nom={nom} />
        <div className="min-w-0">
          <p className="line-clamp-2 font-semibold">{titre || tr("Titre de la vidéo")}</p>
          <p className="text-[11px] text-texte-secondaire">{nom} · {tr("0 vue · à l'instant")}</p>
        </div>
      </div>
    </div>
  );
}
