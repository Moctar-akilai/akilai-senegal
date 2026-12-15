import { capacitesPublication } from "./capacites";
import { connecteurSimulation } from "./simulation";
import { connecteurLinkedIn } from "./reel/linkedin";
import { connecteurTiktok } from "./reel/tiktok";
import { connecteurYoutube } from "./reel/youtube";
import type { ConnecteurPublication, Reseau } from "./types";

// Registre des connecteurs de publication. Phase 2b : LinkedIn (Posts API),
// TikTok (Content Posting API) et YouTube (Data API v3) réels ; Facebook et
// Instagram restent en simulation (validation Meta en cours).
const CONNECTEURS_REELS: Partial<Record<Reseau, ConnecteurPublication>> = {
  linkedin: connecteurLinkedIn,
  tiktok: connecteurTiktok,
  youtube: connecteurYoutube,
};

export const MESSAGE_CONNECTEUR_INDISPONIBLE = (reseau: Reseau) =>
  `La publication sur ${capacitesPublication(reseau).libelle} n'est pas encore disponible.`;

function connecteurIndisponible(reseau: Reseau): ConnecteurPublication {
  return {
    reseau,
    simulation: false,
    capacites: capacitesPublication(reseau),
    async publier() {
      return { ok: false, code: "connecteur_indisponible", message: MESSAGE_CONNECTEUR_INDISPONIBLE(reseau), definitif: true };
    },
    async releverStatistiques() {
      return null;
    },
  };
}

export function connecteurReelDisponible(reseau: Reseau) {
  return !!CONNECTEURS_REELS[reseau];
}

export function connecteurPublication(reseau: Reseau, options: { simulation: boolean; attenteMs?: number }): ConnecteurPublication {
  if (options.simulation) return connecteurSimulation(reseau, { attenteMs: options.attenteMs });
  return CONNECTEURS_REELS[reseau] ?? connecteurIndisponible(reseau);
}

export * from "./types";
export { CAPACITES_PUBLICATION, capacitesPublication, FORMATS_IMAGE } from "./capacites";
