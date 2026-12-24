"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// ============================================================================
// Formulaires : avertissement si l'utilisateur quitte la page avec des
// modifications non enregistrées (fermeture ou rechargement de l'onglet,
// lien interne, menu), et défilement jusqu'au premier champ en erreur.
//
// `useModificationsNonEnregistrees(valeur)` compare la valeur du formulaire à
// la dernière version enregistrée ; `marquerEnregistre()` après un
// enregistrement réussi (ou `marquerEnregistre(nouvelleValeur)`).
// ============================================================================

export const MESSAGE_QUITTER = "Vous avez des modifications non enregistrées. Quitter la page sans les enregistrer ?";

const serialiser = (v: unknown) => {
  try {
    return JSON.stringify(v);
  } catch {
    return "";
  }
};

export function useModificationsNonEnregistrees<T>(valeur: T, { actif = true }: { actif?: boolean } = {}) {
  const [reference, setReference] = useState(() => serialiser(valeur));
  const modifie = actif && serialiser(valeur) !== reference;

  // Dernière valeur rendue, lue par marquerEnregistre() (mise à jour après le
  // rendu, comme le veut React).
  const valeurRef = useRef(valeur);
  useEffect(() => {
    valeurRef.current = valeur;
  });
  const marquerEnregistre = useCallback((nouvelle?: T) => {
    setReference(serialiser(nouvelle === undefined ? valeurRef.current : nouvelle));
  }, []);

  useAvertissementSortie(modifie);

  return { modifie, marquerEnregistre };
}

// Avertissement seul, pour un formulaire qui calcule lui-même `modifie`.
export function useAvertissementSortie(modifie: boolean) {
  useEffect(() => {
    if (!modifie) return;

    // Fermeture, rechargement, adresse tapée : boîte du navigateur.
    const avantDechargement = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    // Lien interne (Next.js navigue sans recharger) : confirmation.
    const surClic = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const lien = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!lien || lien.target === "_blank" || lien.hasAttribute("download") || lien.dataset.sansAvertissement !== undefined) return;
      const url = new URL(lien.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!window.confirm(MESSAGE_QUITTER)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener("beforeunload", avantDechargement);
    document.addEventListener("click", surClic, true);
    return () => {
      window.removeEventListener("beforeunload", avantDechargement);
      document.removeEventListener("click", surClic, true);
    };
  }, [modifie]);
}

// Défile jusqu'au premier champ en erreur (aria-invalid) et lui donne le
// focus, après le rendu des messages d'erreur.
export function allerAuPremierChampEnErreur(racine?: HTMLElement | null) {
  requestAnimationFrame(() => {
    const champ = (racine ?? document).querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!champ) return;
    champ.scrollIntoView({ behavior: "smooth", block: "center" });
    champ.focus({ preventScroll: true });
  });
}
