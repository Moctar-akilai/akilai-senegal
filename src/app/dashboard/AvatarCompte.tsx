"use client";

import { useState } from "react";

// Photo de profil d'un compte connecté (Facebook, Instagram, LinkedIn,
// TikTok, YouTube). L'image vient TOUJOURS de notre stockage
// (bucket privé « avatars-comptes », URL signée côté serveur), jamais de
// l'URL du réseau, qui expire. Sans image (ou si elle ne se charge pas) :
// initiales sur un fond de la couleur du réseau.

const FONDS: Record<string, string> = {
  facebook: "#1877F2",
  messenger: "#1877F2",
  instagram: "#C13584",
  linkedin: "#0A66C2",
  tiktok: "#1C1A17",
  youtube: "#CC0000",
};

export function initialesCompte(nom: string | null | undefined) {
  const mots = (nom ?? "")
    .replace(/^@/, "")
    .replace(/\(.*?\)/g, "")
    .split(/[\s._-]+/)
    .filter((m) => /[\p{L}\p{N}]/u.test(m));
  if (mots.length === 0) return "?";
  const lettres = mots.length === 1 ? mots[0].slice(0, 2) : mots[0].charAt(0) + mots[1].charAt(0);
  return lettres.toUpperCase();
}

export function AvatarCompte({
  url,
  nom,
  canal,
  taille = 36,
  className = "",
}: {
  url: string | null | undefined;
  nom: string | null | undefined;
  canal: string;
  taille?: number;
  className?: string;
}) {
  const [echec, setEchec] = useState<string | null>(null);
  const style = { width: taille, height: taille };
  if (url && echec !== url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- URL signée de notre stockage (1 h)
      <img
        src={url}
        alt=""
        width={taille}
        height={taille}
        style={style}
        onError={() => setEchec(url)}
        className={`shrink-0 rounded-full bg-bordure object-cover ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ ...style, backgroundColor: FONDS[canal] ?? "#A45628", fontSize: Math.max(10, Math.round(taille * 0.38)) }}
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${className}`}
    >
      {initialesCompte(nom)}
    </span>
  );
}
