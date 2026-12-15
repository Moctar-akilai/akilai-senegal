import { capacitesPublication } from "./capacites";
import { connecteurSimulation } from "./simulation";
import type { ConnecteurPublication, Reseau } from "./types";

// Registre des connecteurs de publication. Phase 2a : simulation seulement ;
// les vrais connecteurs (Graph API Facebook / Instagram, TikTok Content
// Posting API, LinkedIn Posts API, YouTube Data API v3) arrivent en phase 2b.
const CONNECTEURS_REELS: Partial<Record<Reseau, ConnecteurPublication>> = {};

export const MESSAGE_CONNECTEUR_INDISPONIBLE = (reseau: Reseau) =>
  `La publication sur ${capacitesPublication(reseau).libelle} n'est pas encore disponible : elle arrivera avec la connexion de vos comptes.`;

function connecteurIndisponible(reseau: Reseau): ConnecteurPublication {
  return {
    reseau,
    simulation: false,
    capacites: capacitesPublication(reseau),
    async publier() {
      return { ok: false, code: "connecteur_indisponible", message: MESSAGE_CONNECTEUR_INDISPONIBLE(reseau), definitif: true };
    },
    async releverStatistiques() {
      return { portee: null, reactions: null, commentaires: null, vues: null, partages: null };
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
