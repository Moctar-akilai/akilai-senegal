import type { CapacitesCanal, Canal, Connecteur } from "./types";
import { connecteurWhatsApp } from "./whatsapp";
import { connecteurFacebookCommentaires, connecteurMessenger } from "./facebook";
import { connecteurInstagram } from "./instagram";

// Registre des connecteurs. Un nouveau canal = un nouveau connecteur ici.
const CONNECTEURS: Partial<Record<Canal, Connecteur>> = {
  whatsapp: connecteurWhatsApp as Connecteur,
  messenger: connecteurMessenger as Connecteur,
  facebook: connecteurFacebookCommentaires as Connecteur,
  instagram: connecteurInstagram as Connecteur,
};

export function connecteurPour(canal: Canal): Connecteur {
  const connecteur = CONNECTEURS[canal];
  if (!connecteur) throw new Error(`Canal non pris en charge : ${canal}`);
  return connecteur;
}

export function capacitesCanal(canal: Canal): CapacitesCanal {
  return connecteurPour(canal).capacites;
}

export * from "./types";
