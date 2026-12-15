import { randomUUID } from "node:crypto";
import { verifierVersion } from "@/lib/publication/regles";
import { capacitesPublication } from "./capacites";
import type { ConnecteurPublication, MediaPublication, Reseau, ResultatPublication, VersionAPublier } from "./types";

// ============================================================================
// Connecteur de SIMULATION (phase 2a) : applique les vraies règles de format
// du réseau, attend quelques secondes, puis renvoie un faux identifiant et un
// faux lien (domaine réservé « .invalid »), ou un échec si la version le
// demande (simulation_echec). TikTok passe par « en attente de
// confirmation », comme en vrai.
//
// Réservé aux comptes admin et de test (voir @/lib/publication/modules) : le
// planificateur ne l'utilise que si les deux conditions sont réunies.
// ============================================================================

export const ATTENTE_SIMULATION_MS = 3000;
export const DOMAINE_SIMULATION = "https://simulation.akilai.invalid";

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

function nombre(graine: string, max: number) {
  let h = 2166136261;
  for (const c of graine) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h % max;
}

export function connecteurSimulation(reseau: Reseau, options: { attenteMs?: number } = {}): ConnecteurPublication {
  const capacites = capacitesPublication(reseau);
  const attente = options.attenteMs ?? ATTENTE_SIMULATION_MS;

  return {
    reseau,
    simulation: true,
    capacites,
    async publier(version: VersionAPublier, medias: MediaPublication[]): Promise<ResultatPublication> {
      const verification = verifierVersion(version, new Map(medias.map((m) => [m.id, m])));
      if (verification.erreurs.length > 0) {
        return { ok: false, code: "format_refuse", message: verification.erreurs[0], definitif: true };
      }
      await attendre(attente);
      if (version.simulationEchec) {
        return {
          ok: false,
          code: "echec_simule",
          message: `Échec simulé : ${capacites.libelle} n'a pas répondu (simulation demandée).`,
          definitif: false,
        };
      }
      const identifiant = `sim_${reseau}_${randomUUID().slice(0, 8)}`;
      return {
        ok: true,
        identifiantExterne: identifiant,
        lien: capacites.confirmationManuelle ? null : `${DOMAINE_SIMULATION}/${reseau}/${identifiant}`,
        attenteConfirmation: capacites.confirmationManuelle,
      };
    },
    async verifierConfirmation(version) {
      return { ok: true, identifiantExterne: version.identifiantExterne, lien: `${DOMAINE_SIMULATION}/${reseau}/${version.identifiantExterne}` };
    },
    async releverStatistiques(version) {
      const g = version.identifiantExterne;
      const vues = 50 + nombre(`${g}v`, 950);
      return {
        portee: Math.round(vues * 0.8),
        reactions: nombre(`${g}r`, Math.max(1, Math.round(vues / 8))),
        commentaires: nombre(`${g}c`, 12),
        vues,
        partages: nombre(`${g}p`, 8),
      };
    },
  };
}
