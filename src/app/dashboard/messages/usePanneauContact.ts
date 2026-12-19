"use client";

import { useState, useSyncExternalStore } from "react";

// Le panneau du contact est ancré à droite au-delà de 1440 px (préférence
// gardée dans le navigateur) et s'ouvre en tiroir en dessous.
const REQUETE_LARGE = "(min-width: 1440px)";
const CLE = "boite_panneau_contact";
const EVENEMENT = "boite-panneau-contact";

function abonnerLarge(rappel: () => void) {
  const m = window.matchMedia(REQUETE_LARGE);
  m.addEventListener("change", rappel);
  return () => m.removeEventListener("change", rappel);
}

function abonnerPreference(rappel: () => void) {
  window.addEventListener(EVENEMENT, rappel);
  window.addEventListener("storage", rappel);
  return () => {
    window.removeEventListener(EVENEMENT, rappel);
    window.removeEventListener("storage", rappel);
  };
}

function lirePreference() {
  try {
    return window.localStorage.getItem(CLE) !== "ferme";
  } catch {
    return true;
  }
}

export function usePanneauContact() {
  const large = useSyncExternalStore(abonnerLarge, () => window.matchMedia(REQUETE_LARGE).matches, () => false);
  const ancre = useSyncExternalStore(abonnerPreference, lirePreference, () => false);
  const [tiroir, setTiroir] = useState(false);

  function changer(ouvert: boolean) {
    if (large) {
      try {
        window.localStorage.setItem(CLE, ouvert ? "ouvert" : "ferme");
      } catch {
        // Stockage indisponible : la préférence n'est pas gardée.
      }
      window.dispatchEvent(new Event(EVENEMENT));
    } else setTiroir(ouvert);
  }

  const ouvert = large ? ancre : tiroir;
  return { large, ouvert, basculer: () => changer(!ouvert), fermer: () => changer(false) };
}
